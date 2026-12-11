/**
 * Cancelling a confirmed booking needs both sides.
 *
 *  - requestAssignmentCancellation: either side asks, with a reason. A poster
 *    owes at least the policy compensation and may offer more.
 *  - respondToCancellation: the other side agrees (the booking is released and
 *    the payment split in one transaction) or declines (staff decide).
 *  - expireCancellationRequests (scheduled): unanswered requests go to staff.
 *  - resolveCancellationRequest (staff): cancels with or without the policy
 *    fee, or keeps the booking.
 *
 * `cancellationRequests/{id}` is readable by both sides; `assignments/{id}`
 * carries a `cancellation` summary so one request is open at a time.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { FieldValue, type DocumentData, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { requireAuth, requireAdmin, requireStepUpAuth, activeOrgRoleInTx, orgRoleCan, staffRoleOf } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';
import { toIso } from '../admin/adminShared';
import { ReservationReads, applyRelease, assignmentEvent, readReservation } from '../assignments/assignmentLifecycle';
import { toPaise } from '../payments/charges';
import { orderRef, stageLedger, transitionOrder } from '../payments/orders';
import { posterStatsRef } from '../lastMinute/posterStats';
import { stageCancellationDue } from './cancellationDues';
import { CANCELLATION_REASONS, CancellationSide, policyCompensationPaise, respondByMs } from './cancellationRules';

/** Requests that still need someone to act. A declined request waits for staff. */
export const PENDING_CANCELLATION = ['open', 'declined', 'escalated'];

const requestRef = (id: string) => db().collection('cancellationRequests').doc(id);
const assignmentRef = (id: string) => db().collection('assignments').doc(id);

const requireEnabled = async (correlationId: string): Promise<void> => {
  if (!(await isFlagEnabled('mutual_cancellation_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Cancellation requests are not available yet', correlationId);
  }
};

const timelineEntry = (actor: string, action: string, note?: string | null) =>
  ({ atIso: new Date().toISOString(), actor, action, note: note ?? null });

/** The caller's side of a booking, or null when they are not part of it. */
const sideInTx = async (tx: Transaction, uid: string, asg: DocumentData): Promise<CancellationSide | null> => {
  if (asg.doctorId === uid) return 'doctor';
  const role = await activeOrgRoleInTx(tx, uid, asg.organizationId);
  return role && orgRoleCan(role, 'operateAssignments') ? 'poster' : null;
};

const toSide = (side: CancellationSide, asg: DocumentData) =>
  (side === 'doctor' ? { targetUserId: asg.doctorId as string } : { targetOrganizationId: asg.organizationId as string });

const otherSide = (side: CancellationSide): CancellationSide => (side === 'doctor' ? 'poster' : 'doctor');

const notifyBoth = (
  tx: Transaction, asg: DocumentData, key: string, message: { eventType: string; title: string; doctorBody: string; posterBody: string },
  payload: Record<string, unknown>
): void => {
  for (const side of ['doctor', 'poster'] as const) {
    enqueueNotification(tx, {
      dedupeKey: `${key}_${side}`, eventType: message.eventType, ...toSide(side, asg), title: message.title,
      body: side === 'doctor' ? message.doctorBody : message.posterBody, payload,
    });
  }
};

// ── Releasing a booking ───────────────────────────────────

interface BookingReads { asg: DocumentData; asgSnap: DocumentSnapshot; reads: ReservationReads; order: DocumentData | null }

const readBooking = async (tx: Transaction, assignmentId: string, correlationId: string): Promise<BookingReads> => {
  const asgSnap = await tx.get(assignmentRef(assignmentId));
  if (!asgSnap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Booking not found', correlationId);
  const asg = asgSnap.data()!;
  if (asg.status !== 'confirmed') {
    throw new DomainError('INVALID_STATE_TRANSITION', `This booking is ${asg.status} and can no longer be cancelled here`, correlationId);
  }
  const [reads, orderSnap] = await Promise.all([
    readReservation(tx, asg, assignmentId), tx.get(orderRef(`duty_${assignmentId}`)),
  ]);
  return { asg, asgSnap, reads, order: orderSnap.exists ? orderSnap.data()! : null };
};

/** Cancels the booking and splits its payment. Returns what happens to the compensation. */
const cancelBooking = (
  tx: Transaction, assignmentId: string, booking: BookingReads,
  input: { requestId: string; requestedBy: CancellationSide; reasonCode: string; note?: string | null; compensationPaise: number; cancelledBy: string; actorId: string; actorRole: string }
): 'due' | 'none' | 'not_collected' => {
  const status = settleBooking(tx, assignmentId, booking, input);
  // Not held by the platform: the canceller owes it directly to the other side.
  if (status === 'not_collected') stageCancellationDue(tx, assignmentId, booking.asg, input.requestedBy, input.compensationPaise);
  return status;
};

const settleBooking = (
  tx: Transaction, assignmentId: string, booking: BookingReads,
  input: { requestId: string; requestedBy: CancellationSide; reasonCode: string; note?: string | null; compensationPaise: number; cancelledBy: string; actorId: string; actorRole: string }
): 'due' | 'none' | 'not_collected' => {
  const { asg, asgSnap, reads, order } = booking;
  tx.update(asgSnap.ref, {
    status: 'cancelled',
    cancelledAt: nowTimestamp(),
    cancelledBy: input.cancelledBy,
    cancellationReason: input.reasonCode.toUpperCase(),
    cancellationReasonCode: input.reasonCode.toLowerCase(),
    // Private: the two sides and staff read it on the booking, never on a profile.
    cancellationNote: input.note ?? null,
    cancelledConfirmedBy: input.requestedBy,
    version: (asg.version ?? 0) + 1,
    updatedAt: nowTimestamp(),
  });
  applyRelease(tx, assignmentId, reads, input.requestedBy === 'doctor' ? 'withdrawn' : 'rejected');
  const event = assignmentEvent(asg, assignmentId, 'confirmed', 'cancelled', input.actorId, input.actorRole, input.reasonCode.toUpperCase());
  tx.set(event.ref, event.data);

  if (input.requestedBy === 'poster') {
    tx.set(posterStatsRef(asg.organizationId), {
      organizationId: asg.organizationId, cancellationsByPoster: FieldValue.increment(1), updatedAt: nowTimestamp(),
    }, { merge: true });
  }

  const orderId = `duty_${assignmentId}`;
  const ledgerDetails = { reason: 'MUTUAL_CANCELLATION', cancellationRequestId: input.requestId };
  // A fee-only order holds none of the doctor's pay, so the fee is refunded and
  // the compensation is settled between the two sides, as when nothing was paid.
  // A cancelling doctor's fee is owed to the poster, so the poster's money goes back whole.
  if (order?.status === 'paid' && (input.requestedBy === 'doctor' || !(Number(order.breakdown?.passThroughPaise) > 0))) {
    transitionOrder(tx, orderId, 'refund_due', {
      kind: 'refund_due', amountPaise: order.totalPaise, actorId: input.actorId, details: ledgerDetails,
    }, { refundAmountPaise: order.totalPaise, compensationPaise: 0 });
    return input.compensationPaise > 0 ? 'not_collected' : 'none';
  }
  if (order?.status === 'paid') {
    const refundAmountPaise = Number(order.totalPaise) - input.compensationPaise;
    transitionOrder(tx, orderId, 'refund_due', {
      kind: 'refund_due', amountPaise: refundAmountPaise, actorId: input.actorId, details: ledgerDetails,
    }, { refundAmountPaise, compensationPaise: input.compensationPaise });
    if (input.compensationPaise > 0) {
      stageLedger(tx, orderId, 'compensation_due', input.compensationPaise, input.actorId, { ...ledgerDetails, doctorId: asg.doctorId });
    }
    return input.compensationPaise > 0 ? 'due' : 'none';
  }
  if (order?.status === 'awaiting_payment') {
    transitionOrder(tx, orderId, 'cancelled', { kind: 'order_cancelled', amountPaise: 0, actorId: input.actorId, details: ledgerDetails });
  }
  // Nothing was paid through the platform, so there is nothing to hold back for the doctor.
  return input.compensationPaise > 0 ? 'not_collected' : 'none';
};

// ── Callables ─────────────────────────────────────────────

const RequestSchema = z.object({
  assignmentId: DocIdSchema,
  reasonCode: z.string().regex(/^[a-z0-9_]{2,40}$/),
  details: z.string().trim().max(500),
  offeredCompensationInr: z.number().min(0).max(10_000_000).optional(),
});

export const requestAssignmentCancellation = domainCall('requestAssignmentCancellation', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = RequestSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose a reason and write why', correlationId);
  const { assignmentId, reasonCode, details, offeredCompensationInr } = parsed.data;
  await requireEnabled(correlationId);
  const policy = await getBusinessConfig('cancellation_policy');
  if (details.length < policy.minReasonLength) {
    throw new DomainError('VALIDATION_FAILED', `Write at least ${policy.minReasonLength} characters about why you are cancelling`, correlationId);
  }
  const ref = db().collection('cancellationRequests').doc();

  const result = await db().runTransaction(async tx => {
    const asgSnap = await tx.get(assignmentRef(assignmentId));
    if (!asgSnap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Booking not found', correlationId);
    const asg = asgSnap.data()!;
    const side = await sideInTx(tx, uid, asg);
    if (!side) throw new DomainError('PERMISSION_DENIED', 'You are not part of this booking', correlationId);
    if (asg.status !== 'confirmed') {
      throw new DomainError('INVALID_STATE_TRANSITION',
        asg.status === 'selected' ? 'This offer is not accepted yet; it can be cancelled directly' : `This booking is ${asg.status}`, correlationId);
    }
    if (PENDING_CANCELLATION.includes(asg.cancellation?.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'A cancellation request is already open for this booking', correlationId);
    }
    if (!CANCELLATION_REASONS[side].includes(reasonCode)) {
      throw new DomainError('VALIDATION_FAILED', 'Choose one of the listed reasons', correlationId);
    }

    const nowMs = Date.now();
    const startAt = asg.termsSnapshot.startAt as string;
    const dutyAmountPaise = toPaise(Number(asg.termsSnapshot.amount ?? 0));
    const policyPaise = policyCompensationPaise(side, dutyAmountPaise, startAt, policy, nowMs);
    const offeredPaise = offeredCompensationInr === undefined ? policyPaise : toPaise(offeredCompensationInr);
    if (offeredPaise < policyPaise) {
      throw new DomainError('VALIDATION_FAILED', `Compensation must be at least ₹${(policyPaise / 100).toFixed(2)}`, correlationId);
    }
    if (offeredPaise > dutyAmountPaise) {
      throw new DomainError('VALIDATION_FAILED', 'Compensation cannot be more than the duty amount', correlationId);
    }

    const respondBy = respondByMs(startAt, policy, nowMs);
    // Too close to the shift for an answer window: staff decide straight away.
    const status = respondBy > nowMs ? 'open' : 'escalated';
    const respondByIso = new Date(Math.max(respondBy, nowMs)).toISOString();
    tx.set(ref, {
      requestId: ref.id,
      assignmentId,
      dutyId: asg.dutyId,
      organizationId: asg.organizationId,
      doctorId: asg.doctorId,
      doctorName: asg.doctorName ?? null,
      facilityName: asg.facilityName ?? null,
      specialtyName: asg.specialtyName ?? null,
      shift: { startAt, endAt: asg.termsSnapshot.endAt },
      requestedBy: side,
      requesterUid: uid,
      reasonCode,
      details: details ?? null,
      dutyAmountPaise,
      policyCompensationPaise: policyPaise,
      offeredCompensationPaise: offeredPaise,
      status,
      respondBy: respondByIso,
      decision: null,
      timeline: [timelineEntry(side, 'requested', details), ...(status === 'escalated' ? [timelineEntry('system', 'escalated', 'Too close to the shift start')] : [])],
      createdAt: nowTimestamp(),
      updatedAt: nowTimestamp(),
    });
    tx.update(asgSnap.ref, { cancellation: { requestId: ref.id, status, requestedBy: side }, updatedAt: nowTimestamp() });

    const who = side === 'doctor' ? asg.doctorName ?? 'The doctor' : asg.facilityName ?? 'The hospital';
    enqueueNotification(tx, {
      dedupeKey: `cancellation_requested_${ref.id}`,
      eventType: 'cancellation.requested',
      ...toSide(otherSide(side), asg),
      title: 'Cancellation requested',
      body: status === 'open' ?
        `${who} asked to cancel the ${asg.specialtyName ?? ''} booking${offeredPaise > 0 ? ` and offers ₹${(offeredPaise / 100).toFixed(2)}` : ''}. Please agree or decline.` :
        `${who} asked to cancel the ${asg.specialtyName ?? ''} booking close to its start. HealthForce will decide.`,
      payload: { requestId: ref.id, assignmentId, dutyId: asg.dutyId },
    });
    stageAudit(tx, {
      actorId: uid, actorRole: side === 'doctor' ? 'doctor' : 'hospital_staff', action: 'CANCELLATION_REQUESTED', targetType: 'assignments',
      targetId: assignmentId, reasonCode: reasonCode.toUpperCase(), correlationId, result: 'SUCCESS',
      afterSummary: { requestId: ref.id, policyCompensationPaise: policyPaise, offeredCompensationPaise: offeredPaise, status },
    });
    return { status, respondBy: respondByIso, policyCompensationPaise: policyPaise, offeredCompensationPaise: offeredPaise };
  });
  return { success: true, requestId: ref.id, assignmentId, ...result };
}, { requireConsent: true });

const RespondSchema = z.object({ requestId: DocIdSchema, accept: z.boolean(), note: z.string().trim().max(500).optional() });

export const respondToCancellation = domainCall('respondToCancellation', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = RespondSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid answer', correlationId);
  const { requestId, accept, note } = parsed.data;

  const result = await db().runTransaction(async tx => {
    const snap = await tx.get(requestRef(requestId));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Cancellation request not found', correlationId);
    const req = snap.data()!;
    const side = await sideInTx(tx, uid, req);
    if (!side || side === req.requestedBy) {
      throw new DomainError('PERMISSION_DENIED', 'Only the other side can answer this request', correlationId);
    }
    const replay = accept ? 'accepted' : 'declined';
    if (req.status === replay) return { status: replay, compensationStatus: req.compensationStatus ?? 'none' };
    if (req.status !== 'open') throw new DomainError('INVALID_STATE_TRANSITION', `This request is ${req.status}`, correlationId);
    if (new Date(req.respondBy).getTime() <= Date.now()) {
      throw new DomainError('OFFER_EXPIRED', 'The time to answer has passed. HealthForce will decide.', correlationId);
    }
    const booking = await readBooking(tx, req.assignmentId, correlationId);
    const { asg, asgSnap } = booking;
    const payload = { requestId, assignmentId: req.assignmentId, dutyId: req.dutyId };
    const actorRole = side === 'doctor' ? 'doctor' : 'hospital_staff';

    if (!accept) {
      tx.update(snap.ref, {
        status: 'declined', respondedBy: uid, respondedAt: nowTimestamp(), responseNote: note ?? null, escalatedAt: nowTimestamp(),
        timeline: FieldValue.arrayUnion(timelineEntry(side, 'declined', note)), updatedAt: nowTimestamp(),
      });
      tx.update(asgSnap.ref, { 'cancellation.status': 'declined', updatedAt: nowTimestamp() });
      enqueueNotification(tx, {
        dedupeKey: `cancellation_declined_${requestId}`,
        eventType: 'cancellation.declined',
        ...toSide(req.requestedBy, asg),
        title: 'Cancellation declined',
        body: 'The other side did not agree. HealthForce will review and decide. The booking stands until then.',
        payload,
      });
      stageAudit(tx, {
        actorId: uid, actorRole, action: 'CANCELLATION_DECLINED', targetType: 'assignments', targetId: req.assignmentId,
        reasonCode: 'OTHER_SIDE_DECLINED', correlationId, result: 'SUCCESS', afterSummary: { requestId },
      });
      return { status: 'declined', compensationStatus: 'none' };
    }

    const compensationStatus = cancelBooking(tx, req.assignmentId, booking, {
      requestId, requestedBy: req.requestedBy, reasonCode: req.reasonCode, note: req.details ?? null, compensationPaise: req.offeredCompensationPaise,
      cancelledBy: 'mutual_agreement', actorId: uid, actorRole,
    });
    tx.update(asgSnap.ref, { 'cancellation.status': 'accepted' });
    tx.update(snap.ref, {
      status: 'accepted', respondedBy: uid, respondedAt: nowTimestamp(), responseNote: note ?? null, decision: 'mutual_agreement',
      compensationStatus, timeline: FieldValue.arrayUnion(timelineEntry(side, 'accepted', note)), updatedAt: nowTimestamp(),
    });
    const amount = `₹${(req.offeredCompensationPaise / 100).toFixed(2)}`;
    notifyBoth(tx, asg, `cancellation_accepted_${requestId}`, {
      eventType: 'assignment.cancelled',
      title: 'Booking cancelled by agreement',
      doctorBody: compensationStatus === 'due' ?
        `Your booking at ${asg.facilityName ?? 'the hospital'} is cancelled. Compensation of ${amount} will be paid to you.` :
        `Your booking at ${asg.facilityName ?? 'the hospital'} is cancelled. Your calendar is free again.`,
      posterBody: compensationStatus === 'due' ?
        `The booking is cancelled. ${amount} goes to the doctor and the rest is refunded to you.` :
        'The booking is cancelled and the seat is open again. Anything you paid is refunded.',
    }, payload);
    stageAudit(tx, {
      actorId: uid, actorRole, action: 'ASSIGNMENT_CANCELLED', targetType: 'assignments', targetId: req.assignmentId,
      reasonCode: 'MUTUAL_AGREEMENT', correlationId, result: 'SUCCESS', beforeSummary: { status: 'confirmed' },
      afterSummary: { requestId, compensationPaise: req.offeredCompensationPaise, compensationStatus },
    });
    return { status: 'accepted', compensationStatus };
  });
  return { success: true, requestId, ...result };
}, { requireConsent: true });

// ── Escalation ────────────────────────────────────────────

export const expireCancellationRequest = async (requestId: string, nowMs = Date.now()): Promise<'escalated' | 'closed' | 'skipped'> =>
  db().runTransaction(async tx => {
    const snap = await tx.get(requestRef(requestId));
    const req = snap.data();
    if (req?.status !== 'open' || new Date(req.respondBy).getTime() > nowMs) return 'skipped';
    const asgSnap = await tx.get(assignmentRef(req.assignmentId));
    const asg = asgSnap.data();
    // The doctor checked in or the booking ended some other way: nothing left to cancel.
    if (asg?.status !== 'confirmed') {
      tx.update(snap.ref, {
        status: 'resolved', decision: 'booking_moved_on', timeline: FieldValue.arrayUnion(timelineEntry('system', 'closed', `Booking is ${asg?.status ?? 'missing'}`)),
        updatedAt: nowTimestamp(),
      });
      if (asg) tx.update(asgSnap.ref, { 'cancellation.status': 'resolved', updatedAt: nowTimestamp() });
      return 'closed';
    }
    tx.update(snap.ref, {
      status: 'escalated', escalatedAt: nowTimestamp(), timeline: FieldValue.arrayUnion(timelineEntry('system', 'escalated', 'No answer in time')),
      updatedAt: nowTimestamp(),
    });
    tx.update(asgSnap.ref, { 'cancellation.status': 'escalated', updatedAt: nowTimestamp() });
    const body = 'There was no answer in time. HealthForce will decide. The booking stands until then.';
    notifyBoth(tx, asg, `cancellation_escalated_${requestId}`, {
      eventType: 'cancellation.escalated', title: 'Cancellation sent to HealthForce', doctorBody: body, posterBody: body,
    }, { requestId, assignmentId: req.assignmentId, dutyId: req.dutyId });
    stageAudit(tx, {
      actorId: 'system:cancellations', actorRole: 'system', action: 'CANCELLATION_ESCALATED', targetType: 'assignments',
      targetId: req.assignmentId, reasonCode: 'NO_ANSWER', correlationId: `cancel_${requestId}`, result: 'SUCCESS',
    });
    return 'escalated';
  });

export const expireCancellationRequests = onSchedule({ schedule: 'every 10 minutes', timeZone: 'Asia/Kolkata' }, async () => {
  const due = await db().collection('cancellationRequests')
    .where('status', '==', 'open')
    .where('respondBy', '<=', new Date().toISOString())
    .limit(200)
    .get();
  for (const doc of due.docs) {
    try {
      await expireCancellationRequest(doc.id);
    } catch (error) {
      console.error('Cancellation expiry failed', { requestId: doc.id, error });
    }
  }
});

// ── Staff ─────────────────────────────────────────────────

const ResolveSchema = z.object({
  requestId: DocIdSchema,
  decision: z.enum(['cancel_with_policy_fee', 'cancel_without_fee', 'keep_booking']),
  note: z.string().trim().min(3).max(500),
});

export const resolveCancellationRequest = domainCall('resolveCancellationRequest', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  requireStepUpAuth(request, correlationId, 600);
  const parsed = ResolveSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose a decision and add a note', correlationId);
  const { requestId, decision, note } = parsed.data;

  const compensationStatus = await db().runTransaction(async tx => {
    const snap = await tx.get(requestRef(requestId));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Cancellation request not found', correlationId);
    const req = snap.data()!;
    if (!PENDING_CANCELLATION.includes(req.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', `This request is already ${req.status}`, correlationId);
    }
    const payload = { requestId, assignmentId: req.assignmentId, dutyId: req.dutyId };
    const close = (status: 'due' | 'none' | 'not_collected') => tx.update(snap.ref, {
      status: 'resolved', decision, decisionNote: note, decidedBy: staffUid, decidedAt: nowTimestamp(), compensationStatus: status,
      timeline: FieldValue.arrayUnion(timelineEntry('staff', decision, note)), updatedAt: nowTimestamp(),
    });

    let status: 'due' | 'none' | 'not_collected' = 'none';
    if (decision === 'keep_booking') {
      const asgSnap = await tx.get(assignmentRef(req.assignmentId));
      if (asgSnap.exists) tx.update(asgSnap.ref, { 'cancellation.status': 'resolved', updatedAt: nowTimestamp() });
      close('none');
      const body = `HealthForce reviewed the cancellation request and the booking stands. ${note}`;
      notifyBoth(tx, req, `cancellation_kept_${requestId}`, {
        eventType: 'cancellation.resolved', title: 'Booking stands', doctorBody: body, posterBody: body,
      }, payload);
    } else {
      const booking = await readBooking(tx, req.assignmentId, correlationId);
      const compensationPaise = decision === 'cancel_with_policy_fee' ? Number(req.policyCompensationPaise) : 0;
      status = cancelBooking(tx, req.assignmentId, booking, {
        requestId, requestedBy: req.requestedBy, reasonCode: req.reasonCode, note: req.details ?? null, compensationPaise,
        cancelledBy: 'staff_decision', actorId: staffUid, actorRole: staffRoleOf(request),
      });
      tx.update(booking.asgSnap.ref, { 'cancellation.status': 'resolved' });
      close(status);
      const body = `HealthForce reviewed the request and cancelled the booking. ${note}`;
      notifyBoth(tx, booking.asg, `cancellation_resolved_${requestId}`, {
        eventType: 'assignment.cancelled', title: 'Booking cancelled', posterBody: body,
        doctorBody: status === 'due' ? `${body} Compensation of ₹${(compensationPaise / 100).toFixed(2)} will be paid to you.` : body,
      }, payload);
    }
    stageAudit(tx, {
      actorId: staffUid, actorRole: staffRoleOf(request), action: 'CANCELLATION_RESOLVED', targetType: 'assignments',
      targetId: req.assignmentId, reasonCode: decision.toUpperCase(), correlationId, result: 'SUCCESS',
      beforeSummary: { status: req.status }, afterSummary: { requestId, note, compensationStatus: status },
    });
    return status;
  });
  return { success: true, requestId, decision, compensationStatus };
}, { audience: 'staff' });

export const listCancellationRequests = domainCall('listCancellationRequests', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const tab = z.enum(['attention', 'open', 'closed']).catch('attention').parse(request.data?.tab);
  const statuses = { attention: ['declined', 'escalated'], open: ['open'], closed: ['accepted', 'resolved'] }[tab];
  const snap = await db().collection('cancellationRequests').where('status', 'in', statuses).orderBy('createdAt', 'desc').limit(100).get();
  const orgIds = [...new Set(snap.docs.map(d => d.data().organizationId as string))];
  const orgs = orgIds.length ? await db().getAll(...orgIds.map(id => db().collection('organizations').doc(id))) : [];
  const stats = orgIds.length ? await db().getAll(...orgIds.map(id => posterStatsRef(id))) : [];
  const byOrg = new Map(orgIds.map((id, i) => [id, {
    organizationName: orgs[i].data()?.displayName ?? id,
    confirmedBookings: Number(stats[i].data()?.confirmedBookings ?? 0),
    cancellationsByPoster: Number(stats[i].data()?.cancellationsByPoster ?? 0),
  }]));
  return {
    tab,
    requests: snap.docs.map(d => ({
      ...d.data(), requestId: d.id, createdAt: toIso(d.data().createdAt), updatedAt: toIso(d.data().updatedAt), decidedAt: toIso(d.data().decidedAt),
      respondedAt: toIso(d.data().respondedAt), escalatedAt: toIso(d.data().escalatedAt), poster: byOrg.get(d.data().organizationId) ?? null,
    })),
  };
}, { audience: 'staff' });
