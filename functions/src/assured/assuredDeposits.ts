/**
 * Assured badge and security deposit (meeting 2026-12-05), behind the
 * `assured_enabled` flag. The platform cannot hold money until an escrow
 * partner (Razorpay Route) is connected: BLOCKED_EXTERNAL. Until then staff
 * record a deposit received outside the app; while its balance covers the
 * policy amount the side shows the Assured badge, and staff can settle a
 * cancellation fee from it (the payout to the other side is done by hand).
 *
 * `assuredDeposits/{side}_{id}`: server writes only; staff read.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { requireAdmin, requireStepUpAuth } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { dueRef } from '../cancellations/cancellationDues';

type Side = 'doctor' | 'poster';
export const depositRef = (side: Side, id: string) => db().collection('assuredDeposits').doc(`${side}_${id}`);
/** The profile document that carries the badge. */
const badgeRef = (side: Side, id: string) => db().collection(side === 'doctor' ? 'doctors' : 'organizations').doc(id);

export const requiredPaise = (side: Side, policy: { doctorDepositInr: number; posterDepositInr: number }) =>
  Math.round((side === 'doctor' ? policy.doctorDepositInr : policy.posterDepositInr) * 100);

const RecordSchema = z.object({
  side: z.enum(['doctor', 'poster']),
  id: DocIdSchema,
  amountInr: z.number().positive().max(500000),
  reference: z.string().trim().min(4).max(120),
  correlationId: z.string().optional(),
}).strict();

/** Staff record a deposit received outside the app (bank transfer reference required). */
export const recordAssuredDeposit = domainCall('recordAssuredDeposit', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const adminUid = requireAdmin(request, correlationId);
  requireStepUpAuth(request, correlationId, 600);
  if (!(await isFlagEnabled('assured_enabled'))) throw new DomainError('FEATURE_DISABLED', 'Assured is switched off', correlationId);
  const parsed = RecordSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'side, id, amountInr and a payment reference are required', correlationId);
  const { side, id, amountInr, reference } = parsed.data;
  const policy = await getBusinessConfig('assured_policy');

  return db().runTransaction(async tx => {
    const [dep, profile] = await Promise.all([tx.get(depositRef(side, id)), tx.get(badgeRef(side, id))]);
    if (!profile.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'No such doctor or organization', correlationId);
    const balancePaise = (dep.data()?.balancePaise ?? 0) + Math.round(amountInr * 100);
    const assured = balancePaise >= requiredPaise(side, policy);
    tx.set(depositRef(side, id), {
      side, id, balancePaise, status: 'held', updatedAt: nowTimestamp(),
      entries: [...(dep.data()?.entries ?? []), { kind: 'deposit', amountPaise: Math.round(amountInr * 100), reference, by: adminUid, atIso: new Date().toISOString() }],
    }, { merge: true });
    tx.update(badgeRef(side, id), { assured, updatedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: adminUid, actorRole: 'admin', action: 'ASSURED_DEPOSIT_RECORDED', targetType: side, targetId: id,
      reasonCode: 'DEPOSIT_RECEIVED', correlationId, result: 'SUCCESS', afterSummary: { balancePaise, assured, reference },
    });
    return { success: true, balancePaise, assured };
  });
}, { audience: 'staff' });

/**
 * Staff settle a cancellation fee from the debtor's deposit. The creditor is
 * paid by hand, so this needs a payout reference; the badge drops when the
 * balance falls below the policy amount.
 */
export const settleDueFromDeposit = domainCall('settleDueFromDeposit', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const adminUid = requireAdmin(request, correlationId);
  requireStepUpAuth(request, correlationId, 600);
  const parsed = z.object({ assignmentId: DocIdSchema, payoutReference: z.string().trim().min(4).max(120), correlationId: z.string().optional() })
    .strict().safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'assignmentId and payoutReference are required', correlationId);
  const { assignmentId, payoutReference } = parsed.data;
  const policy = await getBusinessConfig('assured_policy');

  return db().runTransaction(async tx => {
    const due = await tx.get(dueRef(assignmentId));
    if (!due.exists || due.data()!.status !== 'owed') throw new DomainError('INVALID_STATE_TRANSITION', 'No unpaid fee for this booking', correlationId);
    const { debtorSide, debtorId, amountPaise } = due.data()!;
    const dep = await tx.get(depositRef(debtorSide, debtorId));
    const balance = dep.data()?.balancePaise ?? 0;
    if (balance < amountPaise) throw new DomainError('INVALID_STATE_TRANSITION', 'The deposit does not cover this fee', correlationId);
    const balancePaise = balance - amountPaise;
    tx.update(depositRef(debtorSide, debtorId), {
      balancePaise, updatedAt: nowTimestamp(),
      entries: [...(dep.data()?.entries ?? []), { kind: 'cancellation_fee', assignmentId, amountPaise: -amountPaise, reference: payoutReference, by: adminUid, atIso: new Date().toISOString() }],
    });
    tx.update(badgeRef(debtorSide, debtorId), { assured: balancePaise >= requiredPaise(debtorSide, policy), updatedAt: nowTimestamp() });
    tx.update(dueRef(assignmentId), { status: 'paid_from_deposit', payoutReference, resolvedBy: adminUid, updatedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: adminUid, actorRole: 'admin', action: 'CANCELLATION_DUE_FROM_DEPOSIT', targetType: 'cancellationDues', targetId: assignmentId,
      reasonCode: 'DEPOSIT_SETTLEMENT', correlationId, result: 'SUCCESS', afterSummary: { balancePaise, amountPaise, payoutReference },
    });
    return { success: true, balancePaise };
  });
}, { audience: 'staff' });
