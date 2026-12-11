/**
 * Cancellation penalties the platform could not settle itself (meeting
 * 2026-12-05). Either side that breaks a confirmed booking inside the policy
 * window owes the other side a share of the duty pay. The platform never holds
 * duty pay (no aggregator licence), so the debtor pays the other side directly
 * and the other side confirms it. Until then the debtor cannot apply to or
 * publish duties. Staff may waive a due with a note.
 *
 * `cancellationDues/{assignmentId}`: one per broken booking; server writes only.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import type { DocumentData, Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { requireAuth, requireAdmin, requireStepUpAuth, isActiveOrgMemberInTx, staffRoleOf } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';
import type { CancellationSide } from './cancellationRules';

export const dueRef = (assignmentId: string) => db().collection('cancellationDues').doc(assignmentId);

/** Records what the canceller owes. Call inside the cancelling transaction, after all reads. */
export function stageCancellationDue(
  tx: Transaction, assignmentId: string, asg: DocumentData, debtorSide: CancellationSide, amountPaise: number
): void {
  if (amountPaise <= 0) return;
  const debtorId = debtorSide === 'doctor' ? asg.doctorId : asg.organizationId;
  tx.set(dueRef(assignmentId), {
    assignmentId,
    dutyId: asg.dutyId ?? null,
    debtorSide,
    debtorId,
    creditorSide: debtorSide === 'doctor' ? 'poster' : 'doctor',
    creditorId: debtorSide === 'doctor' ? asg.organizationId : asg.doctorId,
    doctorId: asg.doctorId,
    organizationId: asg.organizationId,
    facilityName: asg.facilityName ?? null,
    doctorName: asg.doctorName ?? null,
    amountPaise,
    status: 'owed',
    createdAt: nowTimestamp(),
    updatedAt: nowTimestamp(),
  });
  enqueueNotification(tx, {
    dedupeKey: `cancellation_due_${assignmentId}`,
    eventType: 'cancellation.due',
    ...(debtorSide === 'doctor' ? { targetUserId: asg.doctorId } : { targetOrganizationId: asg.organizationId }),
    title: 'Cancellation fee due',
    body: `You owe ₹${(amountPaise / 100).toFixed(2)} for cancelling close to the shift. Pay the other side, then they confirm it. New bookings are paused until then.`,
    payload: { assignmentId },
  });
}

/** Refuses new bookings while the side owes an unpaid cancellation fee. */
export async function assertNoUnpaidDues(side: CancellationSide, id: string, correlationId: string): Promise<void> {
  const owed = await db().collection('cancellationDues')
    .where('debtorSide', '==', side).where('debtorId', '==', id).where('status', '==', 'owed').limit(1).get();
  if (!owed.empty) {
    throw new DomainError('CANCELLATION_DUE_UNPAID',
      'Settle your unpaid cancellation fee first. The other side confirms it in the app.', correlationId);
  }
}

const DueSchema = z.object({ assignmentId: DocIdSchema }).passthrough();

/** The creditor confirms they received the money. */
export const confirmCancellationDuePaid = domainCall('confirmCancellationDuePaid', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = DueSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'assignmentId is required', correlationId);
  const { assignmentId } = parsed.data;

  await db().runTransaction(async tx => {
    const snap = await tx.get(dueRef(assignmentId));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'No cancellation fee for this booking', correlationId);
    const due = snap.data()!;
    const isCreditor = due.creditorSide === 'doctor'
      ? due.creditorId === uid
      : await isActiveOrgMemberInTx(tx, uid, due.creditorId);
    if (!isCreditor) throw new DomainError('PERMISSION_DENIED', 'Only the side that is owed can confirm payment', correlationId);
    if (due.status !== 'owed') return;
    tx.update(snap.ref, { status: 'paid', confirmedBy: uid, confirmedAt: nowTimestamp(), updatedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: uid, actorRole: due.creditorSide === 'doctor' ? 'doctor' : 'hospital_staff', action: 'CANCELLATION_DUE_PAID',
      targetType: 'cancellationDues', targetId: assignmentId, reasonCode: 'CREDITOR_CONFIRMED', correlationId, result: 'SUCCESS',
    });
  });
  return { success: true, assignmentId, status: 'paid' };
}, { requireConsent: true });

const WaiveSchema = z.object({ assignmentId: DocIdSchema, note: z.string().trim().min(5).max(500) }).passthrough();

/** Staff cancel a due, e.g. a genuine emergency. */
export const waiveCancellationDue = domainCall('waiveCancellationDue', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  requireStepUpAuth(request, correlationId, 600);
  const parsed = WaiveSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Add a note of at least 5 characters', correlationId);
  const { assignmentId, note } = parsed.data;
  await db().runTransaction(async tx => {
    const snap = await tx.get(dueRef(assignmentId));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'No cancellation fee for this booking', correlationId);
    if (snap.data()!.status !== 'owed') {
      throw new DomainError('INVALID_STATE_TRANSITION', `This fee is already ${snap.data()!.status}`, correlationId);
    }
    tx.update(snap.ref, { status: 'waived', waivedBy: staffUid, waiveNote: note, updatedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: staffUid, actorRole: staffRoleOf(request), action: 'CANCELLATION_DUE_WAIVED', targetType: 'cancellationDues',
      targetId: assignmentId, reasonCode: 'STAFF_WAIVER', correlationId, result: 'SUCCESS', afterSummary: { note },
    });
  });
  return { success: true, assignmentId, status: 'waived' };
}, { audience: 'staff' });

/** Fees the caller owes or is owed, as a doctor or as any organization they belong to. */
export const listMyCancellationDues = domainCall('listMyCancellationDues', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const orgIds = ((await db().collection('users').doc(uid).get()).data()?.organizationIds ?? []) as string[];
  const parties = [uid, ...orgIds].slice(0, 30);
  const [owed, owedTo] = await Promise.all([
    db().collection('cancellationDues').where('debtorId', 'in', parties).orderBy('createdAt', 'desc').limit(50).get(),
    db().collection('cancellationDues').where('creditorId', 'in', parties).orderBy('createdAt', 'desc').limit(50).get(),
  ]);
  const view = (d: FirebaseFirestore.QueryDocumentSnapshot) => {
    const x = d.data();
    return {
      assignmentId: d.id, amountPaise: x.amountPaise, status: x.status, facilityName: x.facilityName, doctorName: x.doctorName,
      createdAt: x.createdAt?.toDate?.().toISOString() ?? null,
    };
  };
  return { owed: owed.docs.map(view), owedToMe: owedTo.docs.map(view) };
});
