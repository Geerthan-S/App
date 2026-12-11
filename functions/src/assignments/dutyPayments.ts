/**
 * Duty pay and overtime (meeting 2026-12-05). Duty pay goes straight from the
 * poster to the doctor (the platform never holds it), so its status is what the
 * two sides record:
 *
 *  - completeAssignment sets `dutyPayment = { status: 'pending', dueAt }`.
 *  - markDutyPaid (poster): "we paid" → `reported`.
 *  - confirmDutyPayment (doctor): received → `paid`, with days late counted
 *    from the poster's report (or now, if the doctor confirms first);
 *    not received → back to `pending`.
 *
 * Overtime: either side proposes extra hours and pay; the other side agrees.
 * Agreed overtime adds to `agreedTotalInr`; the original terms stay as booked.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import type { DocumentData, Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { requireAuth, activeOrgRoleInTx, orgRoleCan } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';

const DAY_MS = 86_400_000;

/** Whole days after the due date, 0 when on time. */
export const daysLate = (dueAtIso: string, paidAtMs: number): number =>
  Math.max(0, Math.ceil((paidAtMs - new Date(dueAtIso).getTime()) / DAY_MS));

export const initialDutyPayment = (dueDays: number, nowMs = Date.now()) => ({
  status: 'pending', dueAt: new Date(nowMs + dueDays * DAY_MS).toISOString(),
});

type Side = 'doctor' | 'poster';

/** Which side of the booking the caller is on, or null. Posters need operateAssignments. */
async function sideInTx(tx: Transaction, uid: string, asg: DocumentData): Promise<Side | null> {
  if (asg.doctorId === uid) return 'doctor';
  const role = await activeOrgRoleInTx(tx, uid, asg.organizationId);
  return role && orgRoleCan(role, 'operateAssignments') ? 'poster' : null;
}

const notifyOther = (tx: Transaction, asg: DocumentData, assignmentId: string, to: Side, key: string, title: string, body: string) =>
  enqueueNotification(tx, {
    dedupeKey: key,
    eventType: 'assignment.payment',
    ...(to === 'doctor' ? { targetUserId: asg.doctorId } : { targetOrganizationId: asg.organizationId }),
    title, body, payload: { assignmentId, dutyId: asg.dutyId },
  });

async function withBooking<T>(
  request: CallableRequest, assignmentId: string, correlationId: string,
  run: (tx: Transaction, asg: DocumentData, side: Side, uid: string) => T
): Promise<T> {
  const uid = requireAuth(request);
  return db().runTransaction(async tx => {
    const ref = db().collection('assignments').doc(assignmentId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Booking not found', correlationId);
    const asg = snap.data()!;
    const side = await sideInTx(tx, uid, asg);
    if (!side) throw new DomainError('PERMISSION_DENIED', 'You are not part of this booking', correlationId);
    return run(tx, asg, side, uid);
  });
}

const IdSchema = z.object({ assignmentId: DocIdSchema }).passthrough();

export const markDutyPaid = domainCall('markDutyPaid', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = IdSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'assignmentId is required', correlationId);
  const { assignmentId } = parsed.data;
  return withBooking(request, assignmentId, correlationId, (tx, asg, side, uid) => {
    if (side !== 'poster') throw new DomainError('PERMISSION_DENIED', 'Only the poster marks the duty paid', correlationId);
    if (asg.dutyPayment?.status !== 'pending') {
      throw new DomainError('INVALID_STATE_TRANSITION', `Payment is ${asg.dutyPayment?.status ?? 'not due yet'}`, correlationId);
    }
    const ref = db().collection('assignments').doc(assignmentId);
    tx.update(ref, {
      'dutyPayment.status': 'reported', 'dutyPayment.reportedAt': new Date().toISOString(), 'dutyPayment.reportedBy': uid,
      updatedAt: nowTimestamp(),
    });
    notifyOther(tx, asg, assignmentId, 'doctor', `duty_paid_reported_${assignmentId}`, 'Payment sent',
      `${asg.facilityName ?? 'The poster'} says your pay was sent. Confirm when you receive it.`);
    stageAudit(tx, {
      actorId: uid, actorRole: 'hospital_staff', action: 'DUTY_PAYMENT_REPORTED', targetType: 'assignments',
      targetId: assignmentId, reasonCode: 'POSTER_REPORTED', correlationId, result: 'SUCCESS',
    });
    return { success: true, assignmentId, status: 'reported' };
  });
}, { requireConsent: true });

const ConfirmSchema = z.object({ assignmentId: DocIdSchema, received: z.boolean() }).passthrough();

export const confirmDutyPayment = domainCall('confirmDutyPayment', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ConfirmSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'assignmentId and received are required', correlationId);
  const { assignmentId, received } = parsed.data;
  return withBooking(request, assignmentId, correlationId, (tx, asg, side, uid) => {
    if (side !== 'doctor') throw new DomainError('PERMISSION_DENIED', 'Only the doctor confirms payment', correlationId);
    const pay = asg.dutyPayment;
    if (!pay || !['pending', 'reported'].includes(pay.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', `Payment is ${pay?.status ?? 'not due yet'}`, correlationId);
    }
    const ref = db().collection('assignments').doc(assignmentId);
    if (!received) {
      tx.update(ref, { 'dutyPayment.status': 'pending', 'dutyPayment.disputedAt': new Date().toISOString(), updatedAt: nowTimestamp() });
      notifyOther(tx, asg, assignmentId, 'poster', `duty_paid_disputed_${assignmentId}_${Date.now()}`, 'Payment not received',
        `${asg.doctorName ?? 'The doctor'} has not received the pay yet. Please check.`);
      return { success: true, assignmentId, status: 'pending' };
    }
    const paidAtMs = pay.reportedAt ? new Date(pay.reportedAt).getTime() : Date.now();
    const late = daysLate(pay.dueAt, paidAtMs);
    tx.update(ref, {
      'dutyPayment.status': 'paid', 'dutyPayment.paidAt': new Date(paidAtMs).toISOString(), 'dutyPayment.daysLate': late,
      updatedAt: nowTimestamp(),
    });
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: 'DUTY_PAYMENT_CONFIRMED', targetType: 'assignments',
      targetId: assignmentId, reasonCode: late > 0 ? 'PAID_LATE' : 'PAID_ON_TIME', correlationId, result: 'SUCCESS',
      afterSummary: { daysLate: late },
    });
    return { success: true, assignmentId, status: 'paid', daysLate: late };
  });
}, { requireConsent: true });

const ProposeSchema = z.object({
  assignmentId: DocIdSchema,
  extraHours: z.number().positive().max(24),
  extraAmountInr: z.number().positive().max(1_000_000),
  note: z.string().trim().max(300).optional(),
}).passthrough();

export const proposeOvertime = domainCall('proposeOvertime', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ProposeSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Enter the extra hours and pay', correlationId);
  const { assignmentId, extraHours, extraAmountInr, note } = parsed.data;
  return withBooking(request, assignmentId, correlationId, (tx, asg, side, uid) => {
    if (!['confirmed', 'in_progress', 'completed'].includes(asg.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'Overtime applies to a confirmed booking', correlationId);
    }
    if (asg.dutyPayment?.status === 'paid') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'This duty is already paid', correlationId);
    }
    if (asg.overtime?.status === 'proposed') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'An overtime proposal is already waiting for an answer', correlationId);
    }
    tx.update(db().collection('assignments').doc(assignmentId), {
      overtime: {
        status: 'proposed', proposedBy: side, proposerUid: uid, extraHours, extraAmountInr, note: note ?? null,
        proposedAt: new Date().toISOString(), history: asg.overtime?.history ?? [],
      },
      updatedAt: nowTimestamp(),
    });
    notifyOther(tx, asg, assignmentId, side === 'doctor' ? 'poster' : 'doctor', `overtime_proposed_${assignmentId}_${Date.now()}`,
      'Overtime proposed', `${extraHours} extra hours for ₹${extraAmountInr}. Please agree or decline.`);
    return { success: true, assignmentId, status: 'proposed' };
  });
}, { requireConsent: true });

const RespondSchema = z.object({ assignmentId: DocIdSchema, accept: z.boolean() }).passthrough();

export const respondToOvertime = domainCall('respondToOvertime', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = RespondSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'assignmentId and accept are required', correlationId);
  const { assignmentId, accept } = parsed.data;
  return withBooking(request, assignmentId, correlationId, (tx, asg, side, uid) => {
    const ot = asg.overtime;
    if (ot?.status !== 'proposed') throw new DomainError('INVALID_STATE_TRANSITION', 'No overtime proposal to answer', correlationId);
    if (ot.proposedBy === side) throw new DomainError('PERMISSION_DENIED', 'Only the other side can answer', correlationId);
    const base = Number(asg.agreedTotalInr ?? asg.termsSnapshot?.amount ?? 0);
    const decided = { extraHours: ot.extraHours, extraAmountInr: ot.extraAmountInr, proposedBy: ot.proposedBy, accepted: accept, at: new Date().toISOString() };
    tx.update(db().collection('assignments').doc(assignmentId), {
      overtime: { status: accept ? 'agreed' : 'declined', history: [...(ot.history ?? []), decided] },
      ...(accept ? {
        agreedTotalInr: base + Number(ot.extraAmountInr),
        overtimeHours: Number(asg.overtimeHours ?? 0) + Number(ot.extraHours),
      } : {}),
      updatedAt: nowTimestamp(),
    });
    notifyOther(tx, asg, assignmentId, ot.proposedBy, `overtime_answered_${assignmentId}_${Date.now()}`,
      accept ? 'Overtime agreed' : 'Overtime declined',
      accept ? `The new total for this duty is ₹${base + Number(ot.extraAmountInr)}.` : 'The other side declined the overtime.');
    stageAudit(tx, {
      actorId: uid, actorRole: side === 'doctor' ? 'doctor' : 'hospital_staff', action: accept ? 'OVERTIME_AGREED' : 'OVERTIME_DECLINED',
      targetType: 'assignments', targetId: assignmentId, reasonCode: 'BOTH_SIDES', correlationId, result: 'SUCCESS',
      afterSummary: decided,
    });
    return { success: true, assignmentId, status: accept ? 'agreed' : 'declined', agreedTotalInr: accept ? base + Number(ot.extraAmountInr) : base };
  });
}, { requireConsent: true });
