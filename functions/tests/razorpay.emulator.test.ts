/**
 * Razorpay Checkout for platform charges, against the Firestore emulator.
 * The Razorpay REST API is replaced by a recorder; signatures are real HMACs.
 */
import { createHmac } from 'node:crypto';
import { CONSENT, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError } from './helpers/emulator';
import { syncDutyBookingOrder } from '../src/payments/paymentFunctions';
import {
  confirmRazorpayPayment, hmacMatches, razorpayWebhook, refundRazorpayOrder, setRazorpayApiForTests, startRazorpayPayment,
} from '../src/payments/razorpay';

const db = () => adminDb();
const now = () => Math.floor(Date.now() / 1000);
const staffToken = () => ({ isSupportAdmin: true, auth_time: now(), ...MFA });
const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest('hex');
const orderOf = async (id = 'duty_a1') => (await db().doc(`paymentOrders/${id}`).get()).data()!;

const BOOKING = { status: 'confirmed', organizationId: 'o1', doctorId: 'doc1', dutyId: 'd1', termsSnapshot: { amount: 5000 }, specialtyName: 'EM', facilityName: 'Main' };
const runSync = (before: Record<string, unknown>, after: Record<string, unknown>, assignmentId = 'a1') =>
  (syncDutyBookingOrder as unknown as { run: (e: unknown) => Promise<void> }).run({
    params: { assignmentId }, data: { before: { data: () => before }, after: { data: () => after } },
  });

const webhook = async (body: Record<string, unknown>, signature?: string) => {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = {
    'x-razorpay-signature': signature ?? sign(raw, 'whsec_test'), 'x-razorpay-event-id': 'evt_1',
  };
  // The HTTP wrapper does not return the handler's promise, so wait for the response itself.
  return new Promise<number>(resolve => {
    const res = { code: 0, status(c: number) { this.code = c; return this; }, send() { resolve(this.code); return this; } };
    (razorpayWebhook as unknown as (req: unknown, res: unknown) => void)(
      { method: 'POST', rawBody: Buffer.from(raw), get: (h: string) => headers[h.toLowerCase()] }, res);
  });
};
const captured = (orderId: string, razorpayOrderId: string, amount: number) => ({
  event: 'payment.captured',
  payload: { payment: { entity: { id: 'pay_HOOK00001', order_id: razorpayOrderId, amount, currency: 'INR', notes: { orderId } } } },
});

describeWithEmulator('razorpay payments', () => {
  const calls: { path: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  let n = 0;

  beforeAll(() => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
    process.env.RAZORPAY_KEY_SECRET = 'key_secret_test';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
    setRazorpayApiForTests(async (path, body, headers = {}) => {
      calls.push({ path, body, headers });
      return path === '/orders' ? { id: `order_RZP${++n}` } : { id: 'rfnd_TEST1' };
    });
  });
  afterAll(() => {
    delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET; delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  beforeEach(async () => {
    calls.length = 0;
    n = 0;
    await clearFirestore();
    await Promise.all(['staff1', 'other1'].map(uid => db().doc(`users/${uid}`).set(CONSENT)));
    await db().doc('organizations/o1/members/staff1').set({ userId: 'staff1', role: 'owner', status: 'active' });
    await db().doc('featureFlags/payments_enabled').set({ enabled: true });
    await db().doc('configuration/payment_policy').set({ provider: 'razorpay', platformFeeInr: 49, gstRatePercent: 18, manualInstructions: '' });
    await runSync({ ...BOOKING, status: 'selected' }, BOOKING);
  });

  test('a booking order holds only the fee and GST, never the doctor\'s pay', async () => {
    expect(await orderOf()).toMatchObject({
      provider: 'razorpay', status: 'awaiting_payment', totalPaise: 4900 + 882, breakdown: { passThroughPaise: 0 },
    });
  });

  test('checkout: only the hospital pays, one Razorpay order, verified signature, idempotent', async () => {
    await expectDomainError(call(startRazorpayPayment, 'other1', { orderId: 'duty_a1' }), 'PERMISSION_DENIED');
    const start = await call<Record<string, unknown>>(startRazorpayPayment, 'staff1', { orderId: 'duty_a1' });
    expect(start).toMatchObject({ keyId: 'rzp_test_key', razorpayOrderId: 'order_RZP1', amountPaise: 5782 });
    await call(startRazorpayPayment, 'staff1', { orderId: 'duty_a1' });
    expect(calls.filter(c => c.path === '/orders')).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ amount: 5782, currency: 'INR', notes: { orderId: 'duty_a1' } });

    const forged = { orderId: 'duty_a1', razorpayPaymentId: 'pay_ABC123456', razorpaySignature: sign('order_RZP1|pay_ABC123456', 'wrong') };
    await expectDomainError(call(confirmRazorpayPayment, 'staff1', forged), 'VALIDATION_FAILED');
    expect((await orderOf()).status).toBe('awaiting_payment');

    const good = { ...forged, razorpaySignature: sign('order_RZP1|pay_ABC123456', 'key_secret_test') };
    expect(await call(confirmRazorpayPayment, 'staff1', good)).toMatchObject({ status: 'paid', replayed: false });
    expect(await call(confirmRazorpayPayment, 'staff1', good)).toMatchObject({ status: 'paid', replayed: true });
    expect((await orderOf()).payment).toMatchObject({ reference: 'pay_ABC123456', method: 'razorpay', amountPaise: 5782 });
    // The webhook for the same payment arriving later changes nothing.
    expect(await webhook(captured('duty_a1', 'order_RZP1', 5782))).toBe(200);
    const ledger = await db().collection('ledgerEntries').where('orderId', '==', 'duty_a1').where('kind', '==', 'payment_received').get();
    expect(ledger.size).toBe(1);

    // A fee-only order is finished once paid: no payout to the doctor through the platform.
    await runSync(BOOKING, { ...BOOKING, status: 'completed' });
    expect((await orderOf()).status).toBe('paid');
    await expectDomainError(call(startRazorpayPayment, 'staff1', { orderId: 'duty_a1' }), 'INVALID_STATE_TRANSITION');
  });

  test('webhook: marks paid when the app never confirmed; rejects bad signatures and wrong amounts', async () => {
    await call(startRazorpayPayment, 'staff1', { orderId: 'duty_a1' });
    expect(await webhook(captured('duty_a1', 'order_RZP1', 5782), 'f'.repeat(64))).toBe(400);
    expect(await webhook(captured('duty_a1', 'order_RZP1', 100))).toBe(200);
    expect((await orderOf()).status).toBe('awaiting_payment');
    expect(await webhook(captured('duty_a1', 'order_OTHER', 5782))).toBe(200);
    expect((await orderOf()).status).toBe('awaiting_payment');

    expect(await webhook(captured('duty_a1', 'order_RZP1', 5782))).toBe(200);
    expect(await orderOf()).toMatchObject({ status: 'paid', payment: { reference: 'pay_HOOK00001', recordedBy: 'system:razorpay' } });
  });

  test('a cancelled paid booking is refunded through Razorpay, once', async () => {
    await call(startRazorpayPayment, 'staff1', { orderId: 'duty_a1' });
    await webhook(captured('duty_a1', 'order_RZP1', 5782));
    await runSync(BOOKING, { ...BOOKING, status: 'cancelled' });
    expect((await orderOf()).status).toBe('refund_due');

    await expectDomainError(call(refundRazorpayOrder, 'staff1', { orderId: 'duty_a1' }), 'PERMISSION_DENIED');
    await call(refundRazorpayOrder, 'admin1', { orderId: 'duty_a1' }, staffToken());
    const refundCall = calls.find(c => c.path === '/payments/pay_HOOK00001/refund')!;
    expect(refundCall.body).toMatchObject({ amount: 5782 });
    expect(refundCall.headers['X-Refund-Idempotency']).toBe('refund_duty_a1');
    expect(await orderOf()).toMatchObject({ status: 'refunded', refund: { reference: 'rfnd_TEST1', amountPaise: 5782 } });
    await expectDomainError(call(refundRazorpayOrder, 'admin1', { orderId: 'duty_a1' }, staffToken()), 'INVALID_STATE_TRANSITION');
  });

  test('app features (plans) are never sold through Razorpay', async () => {
    await db().doc('paymentOrders/sub_1').set({ type: 'subscription', provider: 'razorpay', payerUid: 'staff1', status: 'awaiting_payment', totalPaise: 100 });
    await expectDomainError(call(startRazorpayPayment, 'staff1', { orderId: 'sub_1' }), 'INVALID_STATE_TRANSITION');
  });

  test('not configured: a clear error instead of a broken checkout', async () => {
    delete process.env.RAZORPAY_KEY_SECRET;
    try {
      await expectDomainError(call(startRazorpayPayment, 'staff1', { orderId: 'duty_a1' }), 'PAYMENT_PROVIDER_NOT_CONFIGURED');
    } finally {
      process.env.RAZORPAY_KEY_SECRET = 'key_secret_test';
    }
  });

  test('signature check rejects malformed input', () => {
    expect(hmacMatches('a', 'not-hex', 's')).toBe(false);
    expect(hmacMatches('a', undefined, 's')).toBe(false);
    expect(hmacMatches('a', sign('a', 's'), 's')).toBe(true);
  });
});
