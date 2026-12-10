/**
 * Direct UPI for platform charges, against the Firestore emulator. Bank alerts
 * are signed with a real DKIM key whose DNS record the test resolver serves.
 */
import { generateKeyPairSync } from 'node:crypto';
import { dkimSign } from 'mailauth';
import { CONSENT, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError } from './helpers/emulator';
import { recordPaymentAction, syncDutyBookingOrder } from '../src/payments/paymentFunctions';
import {
  bankAlertInbound, getBookingFees, isGenuineBankEmail, listUnmatchedUpiCredits, parseCreditAlert, setDkimResolverForTests, startUpiPayment, upiLink,
} from '../src/payments/upi';

const db = () => adminDb();
const now = () => Math.floor(Date.now() / 1000);
const staffToken = () => ({ isSupportAdmin: true, auth_time: now(), ...MFA });
const orderOf = async (id: string) => (await db().doc(`paymentOrders/${id}`).get()).data()!;

const BOOKING = { status: 'confirmed', organizationId: 'o1', doctorId: 'doc1', dutyId: 'd1', termsSnapshot: { amount: 5000 }, specialtyName: 'EM', facilityName: 'Main' };
const runSync = (before: Record<string, unknown>, after: Record<string, unknown>, assignmentId = 'a1') =>
  (syncDutyBookingOrder as unknown as { run: (e: unknown) => Promise<void> }).run({
    params: { assignmentId }, data: { before: { data: () => before }, after: { data: () => after } },
  });

const bankKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const attackerKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicTxt = (key: typeof bankKey) =>
  `v=DKIM1; k=rsa; p=${key.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`;
const DNS: Record<string, string> = {
  'alerts._domainkey.icicibank.com': publicTxt(bankKey),
  'alerts._domainkey.evil.example': publicTxt(attackerKey),
};

const alertText = (amount: string, utr: string, account = 'XX1234') =>
  `Dear Customer, your account ${account} has been credited with INR ${amount} on 10-Dec-26. Info: UPI/${utr}/healthforce. Available balance applies.`;

const email = async (body: string, opts: { from?: string; domain?: string; key?: typeof bankKey; tamper?: boolean } = {}) => {
  const domain = opts.domain ?? 'icicibank.com';
  const message = [
    `From: ICICI Bank <${opts.from ?? 'alerts@icicibank.com'}>`,
    'To: payments@healthforce.example',
    'Subject: Transaction alert',
    `Date: ${new Date().toUTCString()}`,
    'Message-ID: <t1@icicibank.com>',
    'Content-Type: text/plain; charset=utf-8',
    '',
    body,
    '',
  ].join('\r\n');
  const signed = await dkimSign(message, {
    signatureData: [{ signingDomain: domain, selector: 'alerts', privateKey: (opts.key ?? bankKey).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string }],
  });
  const raw = signed.signatures + message;
  return Buffer.from(opts.tamper ? raw.replace('INR 57.', 'INR 58.') : raw);
};

const post = (raw: Buffer, secret = 'inbound_test') => new Promise<{ code: number; body: string }>(resolve => {
  const res = { code: 0, status(c: number) { this.code = c; return this; }, send(b: string) { resolve({ code: this.code, body: b }); return this; } };
  const headers: Record<string, string> = { 'x-inbound-secret': secret };
  (bankAlertInbound as unknown as (req: unknown, res: unknown) => void)(
    { method: 'POST', rawBody: raw, get: (h: string) => headers[h.toLowerCase()] }, res);
});

describeWithEmulator('direct UPI payments', () => {
  beforeAll(() => {
    process.env.UPI_INBOUND_SECRET = 'inbound_test';
    setDkimResolverForTests(async (name, rrtype) => {
      if (rrtype === 'TXT' && DNS[name]) return [[DNS[name]]];
      throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    });
  });
  afterAll(() => { delete process.env.UPI_INBOUND_SECRET; setDkimResolverForTests(undefined); });

  beforeEach(async () => {
    await clearFirestore();
    await Promise.all(['staff1', 'doc1', 'other1'].map(uid => db().doc(`users/${uid}`).set(CONSENT)));
    await db().doc('organizations/o1/members/staff1').set({ userId: 'staff1', role: 'owner', status: 'active' });
    await db().doc('featureFlags/payments_enabled').set({ enabled: true });
    await db().doc('configuration/payment_policy').set({
      provider: 'upi', platformFeeInr: 49, doctorFeeInr: 49, listFeeInr: 49, gstRatePercent: 18, manualInstructions: '',
      upiId: 'healthforce@icici', upiPayeeName: 'HealthForce', bankAlertDomains: ['icicibank.com'], bankAccountLast4: '1234',
    });
    await runSync({ ...BOOKING, status: 'selected' }, BOOKING);
  });

  test('both sides get a fee-only order; the doctor pays their own', async () => {
    expect(await orderOf('duty_a1')).toMatchObject({ provider: 'upi', totalPaise: 5782, organizationId: 'o1', payerUid: null, breakdown: { passThroughPaise: 0 } });
    expect(await orderOf('dutydoc_a1')).toMatchObject({ provider: 'upi', totalPaise: 5782, organizationId: null, payerUid: 'doc1' });
  });

  test('free period: fees at 0 create no orders, and the app shows the usual fee struck out', async () => {
    await db().doc('configuration/payment_policy').set({ platformFeeInr: 0, doctorFeeInr: 0 }, { merge: true });
    await runSync({ ...BOOKING, status: 'selected' }, BOOKING, 'a2');
    expect((await db().doc('paymentOrders/duty_a2').get()).exists).toBe(false);
    expect((await db().doc('paymentOrders/dutydoc_a2').get()).exists).toBe(false);
    expect(await call(getBookingFees, 'doc1', {})).toMatchObject({ listFeeInr: 49, hospitalFeeInr: 0, doctorFeeInr: 0 });
  });

  test('each unpaid order gets its own amount; a retry keeps it; only the payer may start', async () => {
    await expectDomainError(call(startUpiPayment, 'other1', { orderId: 'duty_a1' }), 'PERMISSION_DENIED');
    const hospital = await call<{ amountPaise: number; upiLink: string }>(startUpiPayment, 'staff1', { orderId: 'duty_a1' });
    const doctor = await call<{ amountPaise: number }>(startUpiPayment, 'doc1', { orderId: 'dutydoc_a1' });
    expect(hospital.amountPaise).toBe(5782);
    expect(doctor.amountPaise).toBe(5783);
    expect(hospital.upiLink).toBe('upi://pay?pa=healthforce%40icici&pn=HealthForce&am=57.82&cu=INR&tn=HealthForce+duty_a1&tr=duty_a1');
    expect((await call<{ amountPaise: number }>(startUpiPayment, 'staff1', { orderId: 'duty_a1' })).amountPaise).toBe(5782);
  });

  test('a genuine bank alert marks the matching order paid, once', async () => {
    await call(startUpiPayment, 'staff1', { orderId: 'duty_a1' });
    await call(startUpiPayment, 'doc1', { orderId: 'dutydoc_a1' });
    expect((await post(await email(alertText('57.83', '412345678901')))).body).toBe('paid');
    expect(await orderOf('dutydoc_a1')).toMatchObject({ status: 'paid', payment: { reference: '412345678901', method: 'upi', recordedBy: 'system:upi' } });
    expect((await orderOf('duty_a1')).status).toBe('awaiting_payment');
    // The same alert again (a retry, or replayed) changes nothing.
    expect((await post(await email(alertText('57.83', '412345678901')))).body).toBe('duplicate');
    const ledger = await db().collection('ledgerEntries').where('orderId', '==', 'dutydoc_a1').where('kind', '==', 'payment_received').get();
    expect(ledger.size).toBe(1);
  });

  test('forged, tampered, foreign-account and unsigned alerts never mark anything paid', async () => {
    await call(startUpiPayment, 'staff1', { orderId: 'duty_a1' });
    const text = alertText('57.82', '412345678902');
    expect((await post(await email(text), 'wrong')).code).toBe(401);
    expect((await post(await email(text, { tamper: true }))).body).toBe('ignored');
    expect((await post(await email(text, { domain: 'evil.example', key: attackerKey, from: 'alerts@evil.example' }))).body).toBe('ignored');
    // Signed by an attacker's domain but claiming the bank in From.
    expect((await post(await email(text, { domain: 'evil.example', key: attackerKey }))).body).toBe('ignored');
    // Genuine bank email about someone else's account.
    expect((await post(await email(alertText('57.82', '412345678902', 'XX9999')))).body).toBe('ignored');
    expect((await orderOf('duty_a1')).status).toBe('awaiting_payment');
  });

  test('a credit that matches nothing waits for staff, who record it on the order', async () => {
    expect((await post(await email(alertText('57.82', '412345678903')))).body).toBe('unmatched');
    const queue = await call<{ credits: { reference: string; amountPaise: number }[] }>(listUnmatchedUpiCredits, 'admin1', {}, staffToken());
    expect(queue.credits).toEqual([expect.objectContaining({ reference: '412345678903', amountPaise: 5782 })]);
    await call(recordPaymentAction, 'admin1', { orderId: 'duty_a1', action: 'payment_received', reference: '412345678903', method: 'upi' }, staffToken());
    expect((await orderOf('duty_a1')).status).toBe('paid');
  });
});

// No database needed: these run without the emulator too.
describe('bank alert checks', () => {
  beforeAll(() => setDkimResolverForTests(async (name, rrtype) => {
    if (rrtype === 'TXT' && DNS[name]) return [[DNS[name]]];
    throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
  }));
  afterAll(() => setDkimResolverForTests(undefined));

  test('only a whole, bank-signed email from the bank counts', async () => {
    const text = alertText('57.82', '412345678901');
    expect(await isGenuineBankEmail(await email(text), ['icicibank.com'])).toBe(true);
    expect(await isGenuineBankEmail(await email(text), [])).toBe(false);
    expect(await isGenuineBankEmail(await email(text, { tamper: true }), ['icicibank.com'])).toBe(false);
    expect(await isGenuineBankEmail(await email(text, { domain: 'evil.example', key: attackerKey }), ['icicibank.com'])).toBe(false);
    expect(await isGenuineBankEmail(await email(text, { domain: 'evil.example', key: attackerKey, from: 'alerts@evil.example' }), ['icicibank.com'])).toBe(false);
    // Bank key, but signed for a look-alike domain.
    expect(await isGenuineBankEmail(await email(text, { from: 'alerts@icicibank.com.evil.example' }), ['icicibank.com'])).toBe(false);
  });

  test('alert parsing and link building', () => {
    expect(parseCreditAlert(alertText('1,057.82', '412345678901'), '1234')).toEqual({ amountPaise: 105782, reference: '412345678901' });
    expect(parseCreditAlert('Rs.57.82 has been credited to account **1234 by VPA a@b. UPI Ref No 412345678901.', '1234'))
      .toEqual({ amountPaise: 5782, reference: '412345678901' });
    expect(parseCreditAlert('INR 57.82 debited from XX1234. UPI/412345678901', '1234')).toBeNull();
    expect(parseCreditAlert(alertText('57.82', '412345678901'), '')).toBeNull();
    expect(upiLink({ upiId: 'a@b', upiPayeeName: '' }, 100, 'x')).toContain('am=1.00');
  });
});
