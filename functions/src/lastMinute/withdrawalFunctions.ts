/**
 * Withdrawing a last-minute request before any doctor matched.
 *
 *  - withdrawLastMinuteRequest (hospital): refunds in full at once and opens a
 *    review of the reason. The refund never waits for the review.
 *  - checkWithdrawalReposts (scheduled): flags "posted by mistake" withdrawals
 *    followed by a similar new duty within 48 h.
 *  - decideLastMinuteApproval (staff): requests from posters past the
 *    withdrawal threshold are charged only once approved.
 *  - listWithdrawalReviews / decideWithdrawalReview (staff).
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { requireAuth, requireAdmin, requireOrgPermission, staffRoleOf } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification, StagedWriter } from '../notifications/outbox';
import { toIso, toMillis } from '../admin/adminShared';
import { confirmationCharges } from '../payments/charges';
import { orderRef, stageOrder, transitionOrder } from '../payments/orders';
import { indiaDateOf, lastMinuteEligibility, startSearch } from './lastMinuteCore';
import { posterStatsRef } from './posterStats';
import { REPOST_WINDOW_MS, findRepost, recentWithdrawals } from './withdrawalRules';

const reviewRef = (id: string) => db().collection('withdrawalReviews').doc(id);
const WITHDRAWABLE = ['awaiting_payment', 'searching'];
/** Alerts written inside the withdrawal transaction; the rest follow in batches. */
const ALERTS_IN_TX = 400;

const WithdrawSchema = z.object({
  dutyId: DocIdSchema,
  reasonCode: z.string().regex(/^[a-z0-9_]{2,40}$/),
  details: z.string().trim().max(500).optional(),
});

export const withdrawLastMinuteRequest = domainCall('withdrawLastMinuteRequest', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = WithdrawSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose a reason', correlationId);
  const { dutyId, reasonCode, details } = parsed.data;
  if (!(await isFlagEnabled('last_minute_withdrawal_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Withdrawing a request is not available yet', correlationId);
  }
  const policy = await getBusinessConfig('withdrawal_policy');
  const reason = policy.reasons.find(r => r.code === reasonCode);
  if (!reason) throw new DomainError('VALIDATION_FAILED', 'Choose one of the listed reasons', correlationId);
  if (reason.requiresDetails && (details ?? '').length < 3) {
    throw new DomainError('VALIDATION_FAILED', 'Add a short explanation for this reason', correlationId);
  }

  const dutyRef = db().collection('duties').doc(dutyId);
  const initial = await dutyRef.get();
  if (!initial.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Duty not found', correlationId);
  const organizationId = initial.data()!.organizationId as string;
  await requireOrgPermission(uid, organizationId, 'manageDuties', correlationId);
  const newReview = db().collection('withdrawalReviews').doc();

  const outcome = await db().runTransaction(async tx => {
    const [dutySnap, statsSnap, alertsSnap] = await Promise.all([
      tx.get(dutyRef), tx.get(posterStatsRef(organizationId)), tx.get(db().collection('lastMinuteAlerts').doc(dutyId)),
    ]);
    const duty = dutySnap.data()!;
    const lm = duty.lastMinute;
    if (((lm?.matchedDoctorIds as string[] | undefined) ?? []).length > 0) {
      throw new DomainError('INVALID_STATE_TRANSITION',
        'A doctor has already accepted. Use "Request cancellation" on the booking instead.', correlationId);
    }
    if (!WITHDRAWABLE.includes(lm?.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'There is no open request to withdraw', correlationId);
    }
    const orderSnap = lm.orderId ? await tx.get(orderRef(lm.orderId)) : null;
    const order = orderSnap?.exists ? orderSnap.data()! : null;

    const nowIso = new Date().toISOString();
    const refundPaise = order?.status === 'paid' ? Number(order.totalPaise) : 0;
    // Duties are readable by doctors, so the free-text details stay in the private review.
    tx.update(dutyRef, {
      'lastMinute.status': 'withdrawn',
      'lastMinute.withdrawnReason': reasonCode,
      'lastMinute.withdrawnAtIso': nowIso,
      updatedAt: nowTimestamp(),
    });
    if (order?.status === 'paid') {
      transitionOrder(tx, lm.orderId, 'refund_due', {
        kind: 'refund_due', amountPaise: refundPaise, actorId: uid, details: { reason: 'REQUEST_WITHDRAWN' },
      }, { refundAmountPaise: refundPaise });
    } else if (order?.status === 'awaiting_payment') {
      transitionOrder(tx, lm.orderId, 'cancelled', {
        kind: 'order_cancelled', amountPaise: 0, actorId: uid, details: { reason: 'REQUEST_WITHDRAWN' },
      });
    }
    tx.set(newReview, {
      reviewId: newReview.id,
      status: 'open',
      reasonCode,
      reasonLabel: reason.label,
      verification: reason.verification,
      details: details ?? null,
      organizationId,
      dutyId,
      orderId: order ? lm.orderId : null,
      refundPaise,
      requestedBy: uid,
      specialtyName: duty.specialtyName ?? '',
      facilityName: duty.facilityName ?? null,
      shift: { startAt: duty.schedule.startAt, endAt: duty.schedule.endAt },
      repostCheck: reason.verification === 'repost_check' ? 'pending' : 'not_applicable',
      autoFlag: false,
      autoFlagDutyId: null,
      withdrawnAtIso: nowIso,
      createdAt: nowTimestamp(),
      updatedAt: nowTimestamp(),
    });
    tx.set(posterStatsRef(organizationId), {
      organizationId,
      withdrawals: FieldValue.increment(1),
      withdrawalTimestamps: [...recentWithdrawals(statsSnap.data()?.withdrawalTimestamps, policy), nowIso],
      updatedAt: nowTimestamp(),
    }, { merge: true });

    const alerted = alertsSnap.data()?.orderId === (lm.orderId ?? null) ? (alertsSnap.data()?.doctorIds as string[]) ?? [] : [];
    const notice = (writer: StagedWriter, doctorId: string) => enqueueNotification(writer, {
      dedupeKey: `last_minute_withdrawn_${newReview.id}_${doctorId}`,
      eventType: 'last_minute.withdrawn',
      targetUserId: doctorId,
      title: 'Last-minute duty withdrawn',
      body: `${duty.specialtyName ?? 'The duty'} at ${duty.facilityName ?? 'the hospital'} no longer needs a doctor.`,
      payload: { dutyId },
    });
    alerted.slice(0, ALERTS_IN_TX).forEach(id => notice(tx, id));

    stageAudit(tx, {
      actorId: uid, actorRole: 'hospital_staff', action: 'LAST_MINUTE_WITHDRAWN', targetType: 'duties',
      targetId: dutyId, reasonCode: reasonCode.toUpperCase(), correlationId, result: 'SUCCESS',
      beforeSummary: { status: lm.status }, afterSummary: { reviewId: newReview.id, refundPaise },
    });
    return { refundPaise, rest: alerted.slice(ALERTS_IN_TX), notice };
  });

  if (outcome.rest.length) {
    const batch = db().batch();
    outcome.rest.forEach(id => outcome.notice(batch, id));
    await batch.commit();
  }
  return { success: true, dutyId, status: 'withdrawn', reviewId: newReview.id, refundPaise: outcome.refundPaise };
}, { requireConsent: true });

/** Flags "posted by mistake" withdrawals followed by a similar duty; clears them after 48 h. */
export const sweepWithdrawalReposts = async (nowMs = Date.now()): Promise<{ flagged: number; cleared: number }> => {
  const pending = await db().collection('withdrawalReviews').where('repostCheck', '==', 'pending').limit(200).get();
  const counts = { flagged: 0, cleared: 0 };
  for (const doc of pending.docs) {
    const review = doc.data();
    const withdrawnAtMs = new Date(review.withdrawnAtIso).getTime();
    const duties = await db().collection('duties').where('organizationId', '==', review.organizationId)
      .orderBy('createdAt', 'desc').limit(100).get();
    const repost = findRepost(
      { dutyId: review.dutyId, specialtyName: review.specialtyName ?? '', ...review.shift, withdrawnAtMs },
      duties.docs.map(d => ({
        dutyId: d.id,
        specialtyName: d.data().specialtyName ?? '',
        startAt: d.data().schedule?.startAt ?? '',
        endAt: d.data().schedule?.endAt ?? '',
        publishedAtMs: toMillis(d.data().publishedAt),
      }))
    );
    if (!repost && nowMs < withdrawnAtMs + REPOST_WINDOW_MS) continue;
    const batch = db().batch();
    batch.update(doc.ref, repost ?
      { autoFlag: true, autoFlagDutyId: repost.dutyId, repostCheck: 'flagged', updatedAt: nowTimestamp() } :
      { repostCheck: 'clear', updatedAt: nowTimestamp() });
    if (repost) {
      stageAudit(batch, {
        actorId: 'system:last-minute', actorRole: 'system', action: 'WITHDRAWAL_AUTO_FLAGGED', targetType: 'withdrawalReviews',
        targetId: doc.id, reasonCode: 'SIMILAR_DUTY_REPOSTED', correlationId: `repost_${doc.id}`, result: 'SUCCESS',
        afterSummary: { repostDutyId: repost.dutyId },
      });
    }
    await batch.commit();
    counts[repost ? 'flagged' : 'cleared'] += 1;
  }
  return counts;
};

export const checkWithdrawalReposts = onSchedule({ schedule: 'every 30 minutes', timeZone: 'Asia/Kolkata' }, async () => {
  const counts = await sweepWithdrawalReposts();
  console.log('Withdrawal repost check complete', counts);
});

const ApprovalSchema = z.object({ dutyId: DocIdSchema, approve: z.boolean(), note: z.string().trim().max(500).optional() });

/** Staff decide a request held back by the withdrawal threshold. Approving creates the order. */
export const decideLastMinuteApproval = domainCall('decideLastMinuteApproval', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  const parsed = ApprovalSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid decision', correlationId);
  const { dutyId, approve, note } = parsed.data;
  const [policy, payments] = await Promise.all([getBusinessConfig('last_minute_policy'), getBusinessConfig('payment_policy')]);
  const breakdown = confirmationCharges(policy.confirmationChargeInr, payments.gstRatePercent);
  const orderId = `lastminute_${dutyId}_${Date.now()}`;
  const dutyRef = db().collection('duties').doc(dutyId);

  const status = await db().runTransaction(async tx => {
    const dutySnap = await tx.get(dutyRef);
    if (!dutySnap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Duty not found', correlationId);
    const duty = dutySnap.data()!;
    const lm = duty.lastMinute;
    if (lm?.status !== 'pending_approval') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'This request is not waiting for approval', correlationId);
    }
    const audit = (action: string) => stageAudit(tx, {
      actorId: staffUid, actorRole: staffRoleOf(request), action, targetType: 'duties', targetId: dutyId,
      reasonCode: 'WITHDRAWAL_THRESHOLD', correlationId, result: 'SUCCESS', afterSummary: { note: note ?? null },
    });

    if (!approve) {
      tx.update(dutyRef, { 'lastMinute.status': 'rejected', 'lastMinute.decision': 'rejected', updatedAt: nowTimestamp() });
      enqueueNotification(tx, {
        dedupeKey: `last_minute_rejected_${dutyId}_${lm.requestedAtIso}`,
        eventType: 'last_minute.rejected',
        targetOrganizationId: duty.organizationId,
        title: 'Last-minute request not approved',
        body: 'HealthForce did not approve this last-minute request. Your duty stays open for regular applications.',
        payload: { dutyId },
      });
      audit('LAST_MINUTE_APPROVAL_REJECTED');
      return 'rejected';
    }

    const eligible = lastMinuteEligibility({ ...duty, lastMinute: undefined }, policy);
    if (!eligible.ok) throw new DomainError('INVALID_STATE_TRANSITION', eligible.reason, correlationId);
    const free = breakdown.totalPaise === 0;
    tx.update(dutyRef, {
      lastMinute: {
        status: 'awaiting_payment', orderId, requestedBy: lm.requestedBy, requestedAtIso: lm.requestedAtIso,
        approvedBy: staffUid, totalPaise: breakdown.totalPaise, matchedDoctorIds: [],
      },
      updatedAt: nowTimestamp(),
    });
    if (free) {
      startSearch(tx, dutySnap, policy);
    } else {
      stageOrder(tx, {
        orderId,
        type: 'last_minute',
        payerUid: lm.requestedBy,
        organizationId: duty.organizationId,
        dutyId,
        description: `Last-minute confirmation: ${duty.specialtyName ?? 'duty'} on ${indiaDateOf(duty.schedule.startAt)}`,
        breakdown,
      }, payments, staffUid);
    }
    enqueueNotification(tx, {
      dedupeKey: `last_minute_approved_${orderId}`,
      eventType: 'last_minute.approved',
      targetOrganizationId: duty.organizationId,
      title: 'Last-minute request approved',
      body: free ? 'We are alerting standby doctors now.' : 'Pay the confirmation charge to start the search.',
      payload: { dutyId, orderId: free ? '' : orderId },
    });
    audit('LAST_MINUTE_APPROVAL_GRANTED');
    return free ? 'searching' : 'awaiting_payment';
  });
  return { success: true, dutyId, status, orderId: status === 'awaiting_payment' ? orderId : null };
}, { audience: 'staff' });

/** Staff queue: withdrawal reviews with each poster's history, and requests waiting for approval. */
export const listWithdrawalReviews = domainCall('listWithdrawalReviews', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const status = z.enum(['open', 'verified', 'suspicious', 'dismissed']).catch('open').parse(request.data?.status);
  const policy = await getBusinessConfig('withdrawal_policy');
  const [reviews, approvals] = await Promise.all([
    db().collection('withdrawalReviews').where('status', '==', status).orderBy('createdAt', 'desc').limit(100).get(),
    db().collection('duties').where('lastMinute.status', '==', 'pending_approval').limit(100).get(),
  ]);
  const orgIds = [...new Set([...reviews.docs, ...approvals.docs].map(d => d.data().organizationId as string))];
  const history = new Map<string, Record<string, unknown>>();
  await Promise.all(orgIds.map(async orgId => {
    const [org, stats, past] = await Promise.all([
      db().collection('organizations').doc(orgId).get(),
      posterStatsRef(orgId).get(),
      db().collection('withdrawalReviews').where('organizationId', '==', orgId).orderBy('createdAt', 'desc').limit(10).get(),
    ]);
    history.set(orgId, {
      organizationName: org.data()?.displayName ?? orgId,
      withdrawals: stats.data()?.withdrawals ?? 0,
      recentWithdrawals: recentWithdrawals(stats.data()?.withdrawalTimestamps, policy).length,
      past: past.docs.map(p => ({
        reviewId: p.id, reasonLabel: p.data().reasonLabel, status: p.data().status, autoFlag: p.data().autoFlag === true,
        withdrawnAtIso: p.data().withdrawnAtIso,
      })),
    });
  }));
  return {
    status,
    reviews: reviews.docs.map(d => {
      const r = d.data();
      return { ...r, createdAt: toIso(r.createdAt), updatedAt: toIso(r.updatedAt), decidedAt: toIso(r.decidedAt), history: history.get(r.organizationId) ?? null };
    }),
    approvals: approvals.docs.map(d => ({
      dutyId: d.id, organizationId: d.data().organizationId, specialtyName: d.data().specialtyName ?? null,
      facilityName: d.data().facilityName ?? null, startAt: d.data().schedule?.startAt ?? null,
      requestedAtIso: d.data().lastMinute?.requestedAtIso ?? null, deadlineAt: d.data().lastMinute?.deadlineAt ?? null,
      history: history.get(d.data().organizationId) ?? null,
    })),
  };
}, { audience: 'staff' });

const DecisionSchema = z.object({
  reviewId: DocIdSchema,
  outcome: z.enum(['verified', 'suspicious', 'dismiss']),
  note: z.string().trim().max(500).optional(),
});

/** Closes a review. `suspicious` also leaves a staff-only note on the organization. */
export const decideWithdrawalReview = domainCall('decideWithdrawalReview', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  const parsed = DecisionSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid decision', correlationId);
  const { reviewId, outcome, note } = parsed.data;
  const status = outcome === 'dismiss' ? 'dismissed' : outcome;

  await db().runTransaction(async tx => {
    const snap = await tx.get(reviewRef(reviewId));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Review not found', correlationId);
    const review = snap.data()!;
    if (review.status !== 'open') throw new DomainError('INVALID_STATE_TRANSITION', 'This review is already closed', correlationId);
    tx.update(snap.ref, { status, decisionNote: note ?? null, decidedBy: staffUid, decidedAt: nowTimestamp(), updatedAt: nowTimestamp() });
    if (outcome === 'suspicious') {
      const noteRef = db().collection('organizations').doc(review.organizationId).collection('staffNotes').doc();
      tx.set(noteRef, {
        noteId: noteRef.id, source: 'withdrawal_review', reviewId, dutyId: review.dutyId,
        text: note || `Suspicious last-minute withdrawal: ${review.reasonLabel}`, createdBy: staffUid, createdAt: nowTimestamp(),
      });
    }
    stageAudit(tx, {
      actorId: staffUid, actorRole: staffRoleOf(request), action: `WITHDRAWAL_${status.toUpperCase()}`, targetType: 'withdrawalReviews',
      targetId: reviewId, reasonCode: String(review.reasonCode).toUpperCase(), correlationId, result: 'SUCCESS',
      afterSummary: { organizationId: review.organizationId, note: note ?? null },
    });
  });
  return { success: true, reviewId, status };
}, { audience: 'staff' });
