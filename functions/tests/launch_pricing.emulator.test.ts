/**
 * Launch pricing: the ₹49 booking fee shown struck out as ₹0 for both sides,
 * and switched back on from Business Settings + the payments flag.
 * Run with: npm run test:emulator
 */
import { CONSENT, adminDb, call, clearFirestore, describeWithEmulator } from './helpers/emulator';
import { syncDutyBookingOrder } from '../src/payments/paymentFunctions';
import { getBookingFees } from '../src/payments/upi';

jest.setTimeout(60_000);

const db = () => adminDb();
const flag = (enabled: boolean) => db().doc('featureFlags/payments_enabled').set({ enabled });
const policy = (fee: number) => db().doc('configuration/payment_policy').set({
  provider: 'upi', listFeeInr: 49, platformFeeInr: fee, doctorFeeInr: fee, gstRatePercent: 18,
  upiId: 'healthforce@icici', upiPayeeName: 'HealthForce',
});
const confirm = (assignmentId: string) => {
  const after = { status: 'confirmed', organizationId: 'o1', doctorId: 'doc1', dutyId: 'd1', facilityName: 'Main', termsSnapshot: { amount: 5000 } };
  return (syncDutyBookingOrder as unknown as { run: (e: unknown) => Promise<unknown> }).run({
    params: { assignmentId },
    data: { before: { data: () => ({ ...after, status: 'selected' }) }, after: { data: () => after } },
  });
};
const orders = async (assignmentId: string) => Promise.all([
  db().doc(`paymentOrders/duty_${assignmentId}`).get(), db().doc(`paymentOrders/dutydoc_${assignmentId}`).get(),
]);

describeWithEmulator('launch pricing (₹49 struck out, ₹0 charged)', () => {
  beforeEach(async () => {
    await clearFirestore();
    await db().doc('users/doc1').set(CONSENT, { merge: true });
  });

  test('launch values: both sides see ₹49 list and ₹0 charged; confirming creates no order', async () => {
    await policy(0);
    await flag(true);
    expect(await call(getBookingFees, 'doc1', {})).toMatchObject({ listFeeInr: 49, hospitalFeeInr: 0, doctorFeeInr: 0 });
    await confirm('a1');
    const [hospital, doctor] = await orders('a1');
    expect(hospital.exists || doctor.exists).toBe(false);
    expect((await db().collection('notificationOutbox').where('eventType', '==', 'payment.due').get()).size).toBe(0);
  });

  test('fees at 49 but the flag off: still shown and charged as ₹0', async () => {
    await policy(49);
    await flag(false);
    expect(await call(getBookingFees, 'doc1', {})).toMatchObject({ listFeeInr: 49, hospitalFeeInr: 0, doctorFeeInr: 0 });
    await confirm('a2');
    const [hospital, doctor] = await orders('a2');
    expect(hospital.exists || doctor.exists).toBe(false);
  });

  test('offer ended (fees 49, flag on): one ₹57.82 order for each side, each notified', async () => {
    await policy(49);
    await flag(true);
    expect(await call(getBookingFees, 'doc1', {})).toMatchObject({ listFeeInr: 49, hospitalFeeInr: 49, doctorFeeInr: 49 });
    await confirm('a3');
    const [hospital, doctor] = await orders('a3');
    expect(hospital.data()).toMatchObject({ organizationId: 'o1', totalPaise: 5782, status: 'awaiting_payment' });
    expect(doctor.data()).toMatchObject({ payerUid: 'doc1', totalPaise: 5782, status: 'awaiting_payment' });
    expect((await db().collection('notificationOutbox').where('eventType', '==', 'payment.due').get()).size).toBe(2);
    await confirm('a3'); // a repeated trigger must not create a second order
    expect((await db().collection('paymentOrders').get()).size).toBe(2);
  });
});
