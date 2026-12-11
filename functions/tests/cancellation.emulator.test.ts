/** Cancelling a confirmed booking: both sides agree, or staff decide. */
import {
  CONSENT, HOUR, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn,
} from './helpers/emulator';
import { BUSINESS_DEFAULTS, CancellationPolicySchema } from '../src/shared/businessConfig';
import {
  expireCancellationRequest, expireCancellationRequests, listCancellationRequests, requestAssignmentCancellation,
  resolveCancellationRequest, respondToCancellation,
} from '../src/cancellations/cancellationFunctions';
import { cancellationRate, compensationPercent, policyCompensationPaise, respondByMs } from '../src/cancellations/cancellationRules';
import { cancelAssignment, confirmAssignment, staffCancelAssignment } from '../src/assignments/assignmentFunctions';
import { recordPaymentAction, syncDutyBookingOrder } from '../src/payments/paymentFunctions';
import { getHospitalProfile } from '../src/hospitals/hospitalFunctions';
import { shouldPush } from '../src/notifications/preferences';
import { confirmCancellationDuePaid, listMyCancellationDues, waiveCancellationDue } from '../src/cancellations/cancellationDues';
import { applyToDuty } from '../src/applications/applicationFunctions';

jest.setTimeout(90_000);

const db = () => adminDb();
// The amounts below use graduated tiers; the shipped default is 50% inside a day.
const policy = {
  ...BUSINESS_DEFAULTS.cancellation_policy,
  compensationTiers: [{ minHoursBeforeStart: 24, percent: 0 }, { minHoursBeforeStart: 6, percent: 10 }, { minHoursBeforeStart: 0, percent: 25 }],
};
const WHY = 'The ward was closed for urgent maintenance work';
const staffToken = () => ({ isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });
const flag = (key: string, enabled = true) => db().doc(`featureFlags/${key}`).set({ enabled });
const asgOf = async () => (await db().doc('assignments/a1').get()).data()!;
const requestOf = async (id: string) => (await db().doc(`cancellationRequests/${id}`).get()).data()!;
const orderOf = async () => (await db().doc('paymentOrders/duty_a1').get()).data()!;

describe('cancellation rules', () => {
  const now = Date.parse('2026-12-01T00:00:00.000Z');
  const inHours = (h: number) => new Date(now + h * HOUR).toISOString();

  test('tiers pick the highest threshold that fits', () => {
    const percent = (h: number) => compensationPercent(policy.compensationTiers, inHours(h), now);
    expect([48, 24.01, 23.9, 6, 5.9, 0.1, -1].map(percent)).toEqual([0, 0, 10, 10, 25, 25, 25]);
    // Order in the settings does not matter.
    expect(compensationPercent([...policy.compensationTiers].reverse(), inHours(12), now)).toBe(10);
  });

  test('the cancelling side owes the same share, rounded to the paisa', () => {
    expect(policyCompensationPaise('poster', 500000, inHours(12), policy, now)).toBe(50000);
    expect(policyCompensationPaise('poster', 333333, inHours(1), policy, now)).toBe(83333);
    expect(policyCompensationPaise('doctor', 500000, inHours(1), policy, now)).toBe(125000);
    expect(policyCompensationPaise('doctor', 500000, inHours(30), policy, now)).toBe(0);
    // Shipped default: half the duty pay within a day of the start.
    expect(policyCompensationPaise('doctor', 500000, inHours(12), BUSINESS_DEFAULTS.cancellation_policy, now)).toBe(250000);
  });

  test('the answer window ends after 2 hours or 1 hour before the shift', () => {
    expect(respondByMs(inHours(48), policy, now)).toBe(now + 2 * HOUR);
    expect(respondByMs(inHours(2), policy, now)).toBe(now + HOUR);
    expect(respondByMs(inHours(0.5), policy, now)).toBeLessThan(now);
  });

  test('the rate is a share of confirmed bookings and settings are validated', () => {
    expect(cancellationRate(undefined)).toBeNull();
    expect(cancellationRate({ confirmedBookings: 8, cancellationsByPoster: 1 })).toBe(0.125);
    expect(CancellationPolicySchema.safeParse({ ...policy, compensationTiers: [{ minHoursBeforeStart: 6, percent: 10 }] }).success).toBe(false);
    expect(CancellationPolicySchema.safeParse(policy).success).toBe(true);
  });

  test('a cancellation request is pushed even in quiet hours', () => {
    expect(shouldPush('cancellation.requested', { mutedCategories: ['applications'], quietHours: { enabled: true, start: '00:00', end: '23:59' } })).toBe(true);
    expect(shouldPush('cancellation.declined', { mutedCategories: ['applications'] })).toBe(false);
  });
});

describeWithEmulator('mutual cancellation', () => {
  const seedBooking = async (startMs: number, status = 'confirmed') => {
    const startAt = isoIn(startMs);
    const endAt = isoIn(startMs + 8 * HOUR);
    await db().doc('duties/d1').set({
      organizationId: 'o1', status: 'filled', headcount: 1, remainingHeadcount: 0, version: 1, schedule: { startAt, endAt },
    });
    await db().doc('duties/d1/applications/doc1').set({ doctorId: 'doc1', status: 'selected', version: 1 });
    await db().doc('assignments/a1').set({
      assignmentId: 'a1', dutyId: 'd1', doctorId: 'doc1', doctorName: 'Dr. One', organizationId: 'o1', facilityId: 'f1',
      facilityName: 'Main', specialtyName: 'Emergency Medicine', status, version: 1,
      termsSnapshot: { amount: 5000, currency: 'INR', basis: 'per_shift', startAt, endAt }, expiresAt: isoIn(HOUR),
    });
    await db().doc('contactGrants/asg_a1').set({ assignmentId: 'a1', status: 'active' });
    for (const date of new Set([startAt.slice(0, 10), endAt.slice(0, 10)])) {
      await db().doc(`doctorSchedules/doc1_${date}`).set({ intervals: [{ assignmentId: 'a1', dutyId: 'd1', startAt, endAt, status }], version: 1 });
    }
  };

  const payBooking = async () => {
    await flag('payments_enabled');
    const after = await asgOf();
    await (syncDutyBookingOrder as unknown as { run: (e: unknown) => Promise<void> }).run({
      params: { assignmentId: 'a1' }, data: { before: { data: () => ({ ...after, status: 'selected' }) }, after: { data: () => after } },
    });
    await call(recordPaymentAction, 'admin1', { orderId: 'duty_a1', action: 'payment_received', reference: 'UPI1' }, staffToken());
  };

  const ask = (uid: string, extra: Record<string, unknown> = {}) =>
    call<{ requestId: string; status: string; policyCompensationPaise: number; offeredCompensationPaise: number; respondBy: string }>(
      requestAssignmentCancellation, uid, { assignmentId: 'a1', reasonCode: 'other', details: WHY, ...extra });

  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    await Promise.all(['staff1', 'doc1', 'doc2'].map(uid => db().doc(`users/${uid}`).set(CONSENT)));
    await db().doc('organizations/o1').set({ displayName: 'City Care', verificationState: 'approved' });
    await db().doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
    await flag('mutual_cancellation_enabled');
    // The amounts below assume a ₹10 manual-mode fee; the default is ₹0 since the free launch.
    await db().doc('configuration/payment_policy').set({ platformFeeInr: 10 });
    await db().doc('configuration/cancellation_policy').set({ compensationTiers: policy.compensationTiers });
    await seedBooking(12 * HOUR);
  });

  test('direct cancellation of a confirmed booking is refused; offers and staff still cancel at once', async () => {
    await expectDomainError(call(cancelAssignment, 'staff1', { assignmentId: 'a1' }), 'INVALID_STATE_TRANSITION');
    await expectDomainError(call(cancelAssignment, 'doc1', { assignmentId: 'a1' }), 'INVALID_STATE_TRANSITION');
    await expectDomainError(call(staffCancelAssignment, 'staff1', { assignmentId: 'a1' }), 'PERMISSION_DENIED');
    await call(staffCancelAssignment, 'admin1', { assignmentId: 'a1', reason: 'SAFETY' }, staffToken());
    expect(await asgOf()).toMatchObject({ status: 'cancelled', cancelledBy: 'admin1' });
    const told = await db().collection('notificationOutbox').where('eventType', '==', 'assignment.cancelled').get();
    expect(told.docs.map(d => d.data().targetUserId ?? d.data().targetOrganizationId).sort()).toEqual(['doc1', 'o1']);

    await seedBooking(12 * HOUR, 'selected');
    await call(cancelAssignment, 'doc1', { assignmentId: 'a1' });
    expect((await asgOf()).status).toBe('cancelled');
    // Declining an offer that was never accepted does not count against the doctor.
    expect((await asgOf()).cancelledConfirmedBy).toBeUndefined();
  });

  test('with the module off, the earlier direct cancellation keeps working and is counted', async () => {
    await flag('mutual_cancellation_enabled', false);
    await expectDomainError(ask('staff1'), 'FEATURE_DISABLED');
    await expectDomainError(call(cancelAssignment, 'staff1', { assignmentId: 'a1' }), 'VALIDATION_FAILED');
    await call(cancelAssignment, 'staff1', { assignmentId: 'a1', note: WHY });
    expect(await asgOf()).toMatchObject({ status: 'cancelled', cancelledConfirmedBy: 'poster' });
    expect((await db().doc('posterStats/o1').get()).data()!.cancellationsByPoster).toBe(1);
  });

  test('poster asks, doctor agrees: seat, calendar and contacts are released and the payment is split', async () => {
    await payBooking();
    const req = await ask('staff1', { offeredCompensationInr: 800 });
    expect(req).toMatchObject({ status: 'open', policyCompensationPaise: 50000, offeredCompensationPaise: 80000 });
    const toDoctor = await db().collection('notificationOutbox').where('eventType', '==', 'cancellation.requested').get();
    expect(toDoctor.docs[0].data().targetUserId).toBe('doc1');
    await expectDomainError(ask('doc1'), 'INVALID_STATE_TRANSITION'); // one open request per booking
    await expectDomainError(call(respondToCancellation, 'staff1', { requestId: req.requestId, accept: true }), 'PERMISSION_DENIED');
    await expectDomainError(call(respondToCancellation, 'doc2', { requestId: req.requestId, accept: true }), 'PERMISSION_DENIED');

    const answer = await call<{ status: string; compensationStatus: string }>(respondToCancellation, 'doc1', { requestId: req.requestId, accept: true });
    expect(answer).toMatchObject({ status: 'accepted', compensationStatus: 'due' });
    expect(await asgOf()).toMatchObject({ status: 'cancelled', cancelledBy: 'mutual_agreement', cancellation: { status: 'accepted' } });
    expect((await db().doc('duties/d1').get()).data()).toMatchObject({ status: 'published', remainingHeadcount: 1 });
    expect((await db().doc('duties/d1/applications/doc1').get()).data()!.status).toBe('rejected');
    expect((await db().doc('contactGrants/asg_a1').get()).data()!.status).toBe('revoked');
    for (const s of (await db().collection('doctorSchedules').get()).docs) expect(s.data().intervals).toEqual([]);

    // Duty 5,000 + fee 10 + GST 1.80 = 5,011.80; the doctor is owed 800.
    expect(await orderOf()).toMatchObject({ status: 'refund_due', refundAmountPaise: 501180 - 80000, compensationPaise: 80000 });
    const ledger = await db().collection('ledgerEntries').where('orderId', '==', 'duty_a1').get();
    const amounts = Object.fromEntries(ledger.docs.map(d => [d.data().kind, d.data().amountPaise]));
    expect(amounts).toMatchObject({ refund_due: 421180, compensation_due: 80000 });

    // The trigger sees an order that already moved on and leaves the split alone.
    const after = await asgOf();
    await (syncDutyBookingOrder as unknown as { run: (e: unknown) => Promise<void> }).run({
      params: { assignmentId: 'a1' }, data: { before: { data: () => ({ ...after, status: 'confirmed' }) }, after: { data: () => after } },
    });
    expect((await orderOf()).refundAmountPaise).toBe(421180);

    await call(recordPaymentAction, 'admin1', { orderId: 'duty_a1', action: 'refund_sent', reference: 'RF1' }, staffToken());
    await call(recordPaymentAction, 'admin1', { orderId: 'duty_a1', action: 'compensation_sent', reference: 'CP1' }, staffToken());
    const order = await orderOf();
    expect(order).toMatchObject({ status: 'refunded', refund: { amountPaise: 421180 }, compensation: { amountPaise: 80000, reference: 'CP1' } });
    await expectDomainError(call(recordPaymentAction, 'admin1', { orderId: 'duty_a1', action: 'compensation_sent', reference: 'CP2' }, staffToken()), 'INVALID_STATE_TRANSITION');
    const paid = await db().collection('notificationOutbox').where('eventType', '==', 'payment.compensation_sent').get();
    expect(paid.docs[0].data().targetUserId).toBe('doc1');
    expect((await db().doc('posterStats/o1').get()).data()!.cancellationsByPoster).toBe(1);
  });

  test('a fee-only (Razorpay) order refunds the whole fee; compensation is settled between the sides', async () => {
    await db().doc('configuration/payment_policy').set({ provider: 'razorpay', platformFeeInr: 49, gstRatePercent: 18, manualInstructions: '' });
    await flag('payments_enabled');
    const after = await asgOf();
    await (syncDutyBookingOrder as unknown as { run: (e: unknown) => Promise<void> }).run({
      params: { assignmentId: 'a1' }, data: { before: { data: () => ({ ...after, status: 'selected' }) }, after: { data: () => after } },
    });
    await db().doc('paymentOrders/duty_a1').update({ status: 'paid', payment: { reference: 'pay_X' } });

    const req = await ask('staff1', { offeredCompensationInr: 800 });
    const answer = await call<{ compensationStatus: string }>(respondToCancellation, 'doc1', { requestId: req.requestId, accept: true });
    expect(answer.compensationStatus).toBe('not_collected');
    expect(await orderOf()).toMatchObject({ status: 'refund_due', refundAmountPaise: 5782, compensationPaise: 0 });
  });

  test('a poster cannot offer less than the policy or more than the duty amount', async () => {
    await expectDomainError(ask('staff1', { offeredCompensationInr: 499 }), 'VALIDATION_FAILED');
    await expectDomainError(ask('staff1', { offeredCompensationInr: 5001 }), 'VALIDATION_FAILED');
    await expectDomainError(ask('staff1', { reasonCode: 'illness' }), 'VALIDATION_FAILED');
    await expectDomainError(ask('doc2'), 'PERMISSION_DENIED');
  });

  test('doctor asks late: owes the poster the same share, settled directly; new applications wait until it is paid', async () => {
    await flag('payments_enabled');
    const asg = await asgOf();
    await (syncDutyBookingOrder as unknown as { run: (e: unknown) => Promise<void> }).run({
      params: { assignmentId: 'a1' }, data: { before: { data: () => ({ ...asg, status: 'selected' }) }, after: { data: () => asg } },
    });
    await expectDomainError(ask('doc1', { reasonCode: 'illness', details: 'too short' }), 'VALIDATION_FAILED');
    await expectDomainError(ask('doc1', { reasonCode: 'illness', offeredCompensationInr: 100 }), 'VALIDATION_FAILED');
    const req = await ask('doc1', { reasonCode: 'illness' });
    expect(req).toMatchObject({ policyCompensationPaise: 50000, offeredCompensationPaise: 50000 });
    await call(respondToCancellation, 'staff1', { requestId: req.requestId, accept: true });
    expect(await asgOf()).toMatchObject({
      status: 'cancelled', cancelledConfirmedBy: 'doctor', cancellationReasonCode: 'illness', cancellationNote: WHY,
    });
    expect((await db().doc('duties/d1/applications/doc1').get()).data()!.status).toBe('withdrawn');
    expect((await orderOf()).status).toBe('cancelled');
    expect((await db().doc('posterStats/o1').get()).data()?.cancellationsByPoster).toBeUndefined();

    expect((await db().doc('cancellationDues/a1').get()).data()).toMatchObject({
      debtorSide: 'doctor', debtorId: 'doc1', creditorId: 'o1', amountPaise: 50000, status: 'owed',
    });
    await db().doc('doctors/doc1').set({ isVerified: true });
    await db().doc('duties/d2').set({ organizationId: 'o1', status: 'published', remainingHeadcount: 1, schedule: { startAt: isoIn(48 * HOUR), endAt: isoIn(56 * HOUR) } });
    await expectDomainError(call(applyToDuty, 'doc1', { dutyId: 'd2', idempotencyKey: 'apply-key-0001' }), 'CANCELLATION_DUE_UNPAID');

    await expectDomainError(call(confirmCancellationDuePaid, 'doc1', { assignmentId: 'a1' }), 'PERMISSION_DENIED');
    await call(confirmCancellationDuePaid, 'staff1', { assignmentId: 'a1' });
    expect((await db().doc('cancellationDues/a1').get()).data()!.status).toBe('paid');
    const mine = await call<{ owed: { status: string }[] }>(listMyCancellationDues, 'doc1', {});
    expect(mine.owed.map(d => d.status)).toEqual(['paid']);
  });

  test('a poster cancelling with nothing held owes the doctor; staff can waive it', async () => {
    const req = await ask('staff1');
    await call(respondToCancellation, 'doc1', { requestId: req.requestId, accept: true });
    expect((await db().doc('cancellationDues/a1').get()).data()).toMatchObject({ debtorSide: 'poster', debtorId: 'o1', creditorId: 'doc1', amountPaise: 50000 });
    await expectDomainError(call(waiveCancellationDue, 'admin1', { assignmentId: 'a1', note: 'x' }, staffToken()), 'VALIDATION_FAILED');
    await call(waiveCancellationDue, 'admin1', { assignmentId: 'a1', note: 'Genuine emergency' }, staffToken());
    expect((await db().doc('cancellationDues/a1').get()).data()!.status).toBe('waived');
  });

  test('compensation with no money held is recorded as not collected, never as paid', async () => {
    const req = await ask('staff1');
    const answer = await call<{ compensationStatus: string }>(respondToCancellation, 'doc1', { requestId: req.requestId, accept: true });
    expect(answer.compensationStatus).toBe('not_collected');
    expect((await db().collection('ledgerEntries').get()).empty).toBe(true);
  });

  test('declining sends it to staff; they can cancel with the policy fee', async () => {
    await payBooking();
    const req = await ask('staff1', { offeredCompensationInr: 2000 });
    await call(respondToCancellation, 'doc1', { requestId: req.requestId, accept: false, note: 'I turned down other work' });
    expect(await requestOf(req.requestId)).toMatchObject({ status: 'declined', responseNote: 'I turned down other work' });
    expect(await asgOf()).toMatchObject({ status: 'confirmed', cancellation: { status: 'declined' } });
    await expectDomainError(ask('staff1'), 'INVALID_STATE_TRANSITION');
    await expectDomainError(call(respondToCancellation, 'doc1', { requestId: req.requestId, accept: true }), 'INVALID_STATE_TRANSITION');

    const list = await call<{ requests: { requestId: string }[] }>(listCancellationRequests, 'admin1', { tab: 'attention' }, staffToken());
    expect(list.requests.map(r => r.requestId)).toEqual([req.requestId]);
    await expectDomainError(call(resolveCancellationRequest, 'staff1', { requestId: req.requestId, decision: 'cancel_without_fee', note: 'no' }), 'PERMISSION_DENIED');
    await call(resolveCancellationRequest, 'admin1', { requestId: req.requestId, decision: 'cancel_with_policy_fee', note: 'Ward closure confirmed' }, staffToken());
    expect(await requestOf(req.requestId)).toMatchObject({ status: 'resolved', decision: 'cancel_with_policy_fee', compensationStatus: 'due' });
    expect(await orderOf()).toMatchObject({ status: 'refund_due', compensationPaise: 50000, refundAmountPaise: 451180 });
    expect(await asgOf()).toMatchObject({ status: 'cancelled', cancelledBy: 'staff_decision' });
  });

  test('no answer in time escalates; staff can keep the booking and a new request is possible', async () => {
    const req = await ask('doc1', { reasonCode: 'travel_problem' });
    expect(await expireCancellationRequest(req.requestId)).toBe('skipped');
    await db().doc(`cancellationRequests/${req.requestId}`).update({ respondBy: isoIn(-60000) });
    await expectDomainError(call(respondToCancellation, 'staff1', { requestId: req.requestId, accept: true }), 'OFFER_EXPIRED');
    await (expireCancellationRequests as unknown as { run: (e: unknown) => Promise<void> }).run({});
    expect((await requestOf(req.requestId)).status).toBe('escalated');
    await call(resolveCancellationRequest, 'admin1', { requestId: req.requestId, decision: 'keep_booking', note: 'Trains are running' }, staffToken());
    expect(await asgOf()).toMatchObject({ status: 'confirmed', cancellation: { status: 'resolved' } });
    expect((await ask('doc1', { reasonCode: 'illness' })).status).toBe('open');
  });

  test('too close to the shift goes straight to staff; a check-in closes an open request', async () => {
    await seedBooking(0.5 * HOUR);
    expect((await ask('staff1')).status).toBe('escalated');

    await seedBooking(12 * HOUR);
    const req = await ask('staff1');
    await db().doc('assignments/a1').update({ status: 'in_progress' });
    await expectDomainError(call(respondToCancellation, 'doc1', { requestId: req.requestId, accept: true }), 'INVALID_STATE_TRANSITION');
    expect(await expireCancellationRequest(req.requestId, Date.now() + 3 * HOUR)).toBe('closed');
    expect(await requestOf(req.requestId)).toMatchObject({ status: 'resolved', decision: 'booking_moved_on' });
  });

  test('doctors see counts and the rate on the hospital profile, never reasons', async () => {
    await seedBooking(12 * HOUR, 'selected');
    await call(confirmAssignment, 'doc1', { assignmentId: 'a1', idempotencyKey: 'confirm-key-1' });
    const req = await ask('staff1', { details: 'Private reason text that nobody else sees' });
    await call(respondToCancellation, 'doc1', { requestId: req.requestId, accept: true });
    const profile = await call<{ cancellations: Record<string, unknown> }>(getHospitalProfile, 'doc2', { organizationId: 'o1' });
    expect(profile.cancellations).toEqual({ confirmedBookings: 1, cancelledByPoster: 1, cancellationRate: 1 });
    expect(JSON.stringify(profile)).not.toContain('Private reason');
  });
});
