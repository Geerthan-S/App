/** Last-minute withdrawals: full refund first, reasons reviewed afterwards. */
import {
  CONSENT, HOUR, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn,
} from './helpers/emulator';
import { Timestamp } from 'firebase-admin/firestore';
import { BUSINESS_DEFAULTS } from '../src/shared/businessConfig';
import { acceptLastMinuteDuty, closeLastMinuteSearches, notifyStandbyPool, requestLastMinuteConfirmation, setStandbyAvailability } from '../src/lastMinute/lastMinuteFunctions';
import {
  decideLastMinuteApproval, decideWithdrawalReview, listWithdrawalReviews, sweepWithdrawalReposts, withdrawLastMinuteRequest,
} from '../src/lastMinute/withdrawalFunctions';
import { indiaDateOf } from '../src/lastMinute/lastMinuteCore';
import { findRepost, needsApproval, recentWithdrawals } from '../src/lastMinute/withdrawalRules';
import { recordPaymentAction } from '../src/payments/paymentFunctions';
import { updatePlatformConfig } from '../src/admin/adminFunctions';

jest.setTimeout(90_000);

const db = () => adminDb();
const staffToken = () => ({ isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });
const flag = (key: string, enabled = true) => db().doc(`featureFlags/${key}`).set({ enabled });
const policy = BUSINESS_DEFAULTS.withdrawal_policy;
const agoIso = (days: number) => isoIn(-days * 24 * HOUR);

const seedDuty = (id: string, extra: Record<string, unknown> = {}) => db().doc(`duties/${id}`).set({
  dutyId: id, organizationId: 'o1', status: 'published', version: 1, remainingHeadcount: 1, headcount: 1,
  specialtyName: 'Emergency Medicine', facilityName: 'Main', facilityId: 'f1', department: 'Casualty', city: 'Chennai',
  paymentTerms: { amount: 5000, currency: 'INR', basis: 'per_shift' },
  schedule: { startAt: isoIn(10 * HOUR), endAt: isoIn(18 * HOUR) }, createdAt: Timestamp.now(), ...extra,
});

const lastMinuteOf = async (id = 'd1') => (await db().doc(`duties/${id}`).get()).data()!.lastMinute;

const requestAndPay = async () => {
  const req = await call<{ orderId: string }>(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' });
  await call(recordPaymentAction, 'admin1', { orderId: req.orderId, action: 'payment_received', reference: 'UPI1' }, staffToken());
  return req.orderId;
};

describe('withdrawal rules', () => {
  test('only withdrawals inside the window count towards the threshold', () => {
    expect(recentWithdrawals([agoIso(40), agoIso(5), agoIso(29)], policy)).toHaveLength(2);
    expect(needsApproval([agoIso(1), agoIso(2)], policy)).toBe(false);
    expect(needsApproval([agoIso(1), agoIso(2), agoIso(3)], policy)).toBe(true);
    expect(needsApproval([agoIso(1), agoIso(2), agoIso(31)], policy)).toBe(false);
    expect(needsApproval(undefined, policy)).toBe(false);
  });

  test('a repost is another duty, same specialty, overlapping, published within 48 hours', () => {
    const start = Date.parse('2026-12-01T08:00:00.000Z');
    const withdrawn = { dutyId: 'd1', specialtyName: 'EM', startAt: '2026-12-02T08:00:00.000Z', endAt: '2026-12-02T16:00:00.000Z', withdrawnAtMs: start };
    const similar = { dutyId: 'd2', specialtyName: ' em ', startAt: '2026-12-02T10:00:00.000Z', endAt: '2026-12-02T18:00:00.000Z', publishedAtMs: start + HOUR };
    expect(findRepost(withdrawn, [similar])?.dutyId).toBe('d2');
    expect(findRepost(withdrawn, [{ ...similar, dutyId: 'd1' }])).toBeNull();
    expect(findRepost(withdrawn, [{ ...similar, specialtyName: 'Dentistry' }])).toBeNull();
    expect(findRepost(withdrawn, [{ ...similar, publishedAtMs: start + 49 * HOUR }])).toBeNull();
    expect(findRepost(withdrawn, [{ ...similar, publishedAtMs: start - HOUR }])).toBeNull();
    expect(findRepost(withdrawn, [{ ...similar, publishedAtMs: null }])).toBeNull();
    expect(findRepost(withdrawn, [{ ...similar, startAt: '2026-12-02T16:00:00.000Z', endAt: '2026-12-02T20:00:00.000Z' }])).toBeNull();
  });
});

describeWithEmulator('last-minute withdrawal', () => {
  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    await Promise.all(['staff1', 'doc1', 'doc2', 'super1'].map(uid => db().doc(`users/${uid}`).set(CONSENT)));
    await db().doc('organizations/o1').set({ displayName: 'City Care', verificationState: 'approved' });
    await db().doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
    await db().doc('organizations/o1/members/ops1').set({ role: 'operations', status: 'active' });
    for (const uid of ['doc1', 'doc2']) {
      await db().doc(`doctors/${uid}`).set({ fullName: `Doctor ${uid}`, isVerified: true, specialties: ['Emergency Medicine'] });
    }
    await seedDuty('d1');
    await flag('last_minute_enabled');
    await flag('last_minute_withdrawal_enabled');
  });

  test('is refused while its flag is off, and for roles that cannot manage duties', async () => {
    await requestAndPay();
    await expectDomainError(call(withdrawLastMinuteRequest, 'ops1', { dutyId: 'd1', reasonCode: 'no_longer_needed' }), 'CONSENT_REQUIRED');
    await db().doc('users/ops1').set(CONSENT);
    await expectDomainError(call(withdrawLastMinuteRequest, 'ops1', { dutyId: 'd1', reasonCode: 'no_longer_needed' }), 'PERMISSION_DENIED');
    await expectDomainError(call(withdrawLastMinuteRequest, 'doc1', { dutyId: 'd1', reasonCode: 'no_longer_needed' }), 'PERMISSION_DENIED');
    await flag('last_minute_withdrawal_enabled', false);
    await expectDomainError(call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'no_longer_needed' }), 'FEATURE_DISABLED');
  });

  test('before a match: full refund at once, review opened, alerted doctors told, details kept private', async () => {
    await call(setStandbyAvailability, 'doc1', { dates: [indiaDateOf(isoIn(10 * HOUR))] });
    const orderId = await requestAndPay();
    await notifyStandbyPool('d1');
    await call(setStandbyAvailability, 'doc1', { dates: [] }); // left the pool after being alerted

    await expectDomainError(call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'made_up' }), 'VALIDATION_FAILED');
    await expectDomainError(call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'found_doctor_elsewhere' }), 'VALIDATION_FAILED');
    const result = await call<{ reviewId: string; refundPaise: number }>(withdrawLastMinuteRequest, 'staff1', {
      dutyId: 'd1', reasonCode: 'found_doctor_elsewhere', details: 'A colleague agreed by phone',
    });
    expect(result.refundPaise).toBe(11800);

    expect((await db().doc(`paymentOrders/${orderId}`).get()).data()).toMatchObject({ status: 'refund_due', refundAmountPaise: 11800 });
    const ledger = await db().collection('ledgerEntries').where('orderId', '==', orderId).where('kind', '==', 'refund_due').get();
    expect(ledger.docs[0].data().amountPaise).toBe(11800);
    const lm = await lastMinuteOf();
    expect(lm).toMatchObject({ status: 'withdrawn', withdrawnReason: 'found_doctor_elsewhere' });
    expect(JSON.stringify(lm)).not.toContain('colleague');
    expect((await db().doc(`withdrawalReviews/${result.reviewId}`).get()).data()).toMatchObject({
      status: 'open', organizationId: 'o1', dutyId: 'd1', orderId, details: 'A colleague agreed by phone', repostCheck: 'not_applicable',
    });
    expect((await db().doc('posterStats/o1').get()).data()).toMatchObject({ withdrawals: 1 });
    const alerts = await db().collection('notificationOutbox').where('eventType', '==', 'last_minute.withdrawn').get();
    expect(alerts.docs.map(d => d.data().targetUserId)).toEqual(['doc1']);
    await expectDomainError(call(acceptLastMinuteDuty, 'doc1', { dutyId: 'd1' }), 'INVALID_STATE_TRANSITION');
    await expectDomainError(call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'no_longer_needed' }), 'INVALID_STATE_TRANSITION');
  });

  test('an unpaid request is cancelled; money that arrives late is still refunded in full', async () => {
    const { orderId } = await call<{ orderId: string }>(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' });
    const result = await call<{ refundPaise: number }>(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'no_longer_needed' });
    expect(result.refundPaise).toBe(0);
    expect((await db().doc(`paymentOrders/${orderId}`).get()).data()!.status).toBe('cancelled');

    await call(recordPaymentAction, 'admin1', { orderId, action: 'payment_received', reference: 'UPI-LATE' }, staffToken());
    expect((await db().doc(`paymentOrders/${orderId}`).get()).data()!.status).toBe('refund_due');
    expect((await lastMinuteOf()).status).toBe('withdrawn');
  });

  test('after withdrawing, a new request works and the old refund does not disturb it', async () => {
    const oldOrder = await requestAndPay();
    await call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'no_longer_needed' });
    const again = await call<{ orderId: string }>(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' });
    await call(recordPaymentAction, 'admin1', { orderId: oldOrder, action: 'refund_sent', reference: 'RF1' }, staffToken());
    expect((await db().doc(`paymentOrders/${oldOrder}`).get()).data()!.refund.amountPaise).toBe(11800);
    expect(await lastMinuteOf()).toMatchObject({ status: 'awaiting_payment', orderId: again.orderId });
  });

  test('after a match it is refused', async () => {
    await call(setStandbyAvailability, 'doc1', { dates: [indiaDateOf(isoIn(10 * HOUR))] });
    await db().doc('duties/d1').update({ headcount: 2, remainingHeadcount: 2 });
    const orderId = await requestAndPay();
    await call(acceptLastMinuteDuty, 'doc1', { dutyId: 'd1' });
    expect((await lastMinuteOf()).status).toBe('searching'); // one of two seats still open
    await expectDomainError(call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'no_longer_needed' }), 'INVALID_STATE_TRANSITION');
    expect((await db().doc(`paymentOrders/${orderId}`).get()).data()!.status).toBe('paid');
  });

  describe('threshold', () => {
    beforeEach(async () => {
      await db().doc('posterStats/o1').set({ withdrawals: 3, withdrawalTimestamps: [agoIso(2), agoIso(3), agoIso(4)] });
    });

    test('the next request waits for staff; approval creates the order', async () => {
      const req = await call<{ status: string; orderId: string | null }>(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' });
      expect(req).toMatchObject({ status: 'pending_approval', orderId: null });
      expect((await db().collection('paymentOrders').get()).empty).toBe(true);
      await expectDomainError(call(decideLastMinuteApproval, 'staff1', { dutyId: 'd1', approve: true }), 'PERMISSION_DENIED');

      const queue = await call<{ approvals: { dutyId: string; history: { recentWithdrawals: number } }[] }>(listWithdrawalReviews, 'admin1', {}, staffToken());
      expect(queue.approvals[0]).toMatchObject({ dutyId: 'd1', history: { recentWithdrawals: 3 } });
      const decided = await call<{ status: string; orderId: string }>(decideLastMinuteApproval, 'admin1', { dutyId: 'd1', approve: true }, staffToken());
      expect(decided.status).toBe('awaiting_payment');
      expect((await db().doc(`paymentOrders/${decided.orderId}`).get()).data()).toMatchObject({ status: 'awaiting_payment', totalPaise: 11800, payerUid: 'staff1' });
      await call(recordPaymentAction, 'admin1', { orderId: decided.orderId, action: 'payment_received', reference: 'UPI2' }, staffToken());
      expect((await lastMinuteOf()).status).toBe('searching');
    });

    test('rejection blocks the duty; an undecided request lapses without a charge', async () => {
      await call(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' });
      await call(decideLastMinuteApproval, 'admin1', { dutyId: 'd1', approve: false, note: 'Repeated reposts' }, staffToken());
      expect((await lastMinuteOf()).status).toBe('rejected');
      await expectDomainError(call(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' }), 'INVALID_STATE_TRANSITION');

      await seedDuty('d2');
      await call(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd2' });
      await db().doc('duties/d2').update({ 'lastMinute.deadlineAt': isoIn(-60000) });
      await (closeLastMinuteSearches as unknown as { run: (e: unknown) => Promise<void> }).run({});
      expect(await lastMinuteOf('d2')).toMatchObject({ status: 'rejected', decision: 'lapsed' });
      expect((await db().collection('paymentOrders').get()).empty).toBe(true);
    });

    test('old withdrawals and a switched-off module do not hold requests back', async () => {
      await db().doc('posterStats/o1').set({ withdrawalTimestamps: [agoIso(31), agoIso(32), agoIso(33)] });
      expect((await call<{ status: string }>(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' })).status).toBe('awaiting_payment');
      await db().doc('posterStats/o1').set({ withdrawalTimestamps: [agoIso(1), agoIso(2), agoIso(3)] });
      await flag('last_minute_withdrawal_enabled', false);
      await seedDuty('d2');
      expect((await call<{ status: string }>(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd2' })).status).toBe('awaiting_payment');
    });
  });

  test('the repost check flags a similar duty, clears others after 48 hours, and staff close reviews', async () => {
    await requestAndPay();
    const { reviewId } = await call<{ reviewId: string }>(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'posted_by_mistake' });
    expect(await sweepWithdrawalReposts()).toEqual({ flagged: 0, cleared: 0 });

    await seedDuty('d2', { publishedAt: Timestamp.fromMillis(Date.now() + 1000) });
    expect(await sweepWithdrawalReposts()).toEqual({ flagged: 1, cleared: 0 });
    expect((await db().doc(`withdrawalReviews/${reviewId}`).get()).data()).toMatchObject({ autoFlag: true, autoFlagDutyId: 'd2', status: 'open' });
    expect(await sweepWithdrawalReposts()).toEqual({ flagged: 0, cleared: 0 });

    const list = await call<{ reviews: { reviewId: string; autoFlag: boolean; history: { withdrawals: number } }[] }>(listWithdrawalReviews, 'admin1', {}, staffToken());
    expect(list.reviews[0]).toMatchObject({ reviewId, autoFlag: true, history: { withdrawals: 1 } });
    await call(decideWithdrawalReview, 'admin1', { reviewId, outcome: 'suspicious', note: 'Reposted an hour later' }, staffToken());
    const notes = await db().collection('organizations/o1/staffNotes').get();
    expect(notes.docs[0].data()).toMatchObject({ text: 'Reposted an hour later', reviewId });
    await expectDomainError(call(decideWithdrawalReview, 'admin1', { reviewId, outcome: 'dismiss' }, staffToken()), 'INVALID_STATE_TRANSITION');

    await db().doc('withdrawalReviews/old').set({
      status: 'open', repostCheck: 'pending', organizationId: 'o1', dutyId: 'd9', specialtyName: 'Dentistry',
      shift: { startAt: isoIn(HOUR), endAt: isoIn(2 * HOUR) }, withdrawnAtIso: agoIso(3), createdAt: Timestamp.now(),
    });
    expect(await sweepWithdrawalReposts()).toEqual({ flagged: 0, cleared: 1 });
  });

  test('reasons and the threshold are editable settings', async () => {
    await call(updatePlatformConfig, 'super1', {
      configKey: 'withdrawal_policy',
      configValue: { reasons: [{ code: 'weather', label: 'Weather', requiresDetails: false, verification: 'manual' }], approvalThreshold: { count: 1, windowDays: 7 } },
    }, { isSuperAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });
    await requestAndPay();
    await expectDomainError(call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'no_longer_needed' }), 'VALIDATION_FAILED');
    await call(withdrawLastMinuteRequest, 'staff1', { dutyId: 'd1', reasonCode: 'weather' });
    expect((await call<{ status: string }>(requestLastMinuteConfirmation, 'staff1', { dutyId: 'd1' })).status).toBe('pending_approval');
  });
});
