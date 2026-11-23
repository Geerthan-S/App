/**
 * Instant payout through a regulated lender: the platform side only.
 * No money movement and no credit decisions happen here.
 *
 *  - requestInstantPayout (poster, before the shift): application and Key Fact
 *    Statement from the lender.
 *  - acceptKfs (the borrower): consents are logged, then passed to the lender.
 *  - onAssignmentFinancing: when the shift completes, the attendance proof goes
 *    to the lender; when the booking ends without work, the request is cancelled.
 *    Every later status (disbursed, repaid, defaulted) comes from the lender.
 *  - listFinancingRequests (staff): read only.
 *
 * `financingRequests/{assignmentId}` is readable by the borrower and the payee.
 * The Key Fact Statement holds the borrower's loan terms, so it sits in
 * `private/kfs`, readable by the borrower alone.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { requireAuth, requireAdmin, requireOrgPermission } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { toIso } from '../admin/adminShared';
import { toPaise } from '../payments/charges';
import { AttendanceProof, FinancingTerms, LENDING_NOT_CONFIGURED, isLendingConfigured, lendingProviderFor } from './lendingProvider';

export type FinancingStatus =
  | 'draft' | 'kfs_shown' | 'accepted' | 'work_completed' | 'disbursed_by_lender' | 'repaid' | 'defaulted' | 'cancelled';

/** Before the work is done the platform owns the status; afterwards only the lender does. */
const BEFORE_WORK: FinancingStatus[] = ['draft', 'kfs_shown', 'accepted'];

/** What the borrower must agree to, each logged separately. */
export const REQUIRED_CONSENTS = ['kfs_read', 'credit_check', 'data_sharing_with_lender', 'cooling_off_understood'] as const;

export const financingRef = (assignmentId: string) => db().collection('financingRequests').doc(assignmentId);
const kfsRef = (assignmentId: string) => financingRef(assignmentId).collection('private').doc('kfs');

const requireLendingOn = async (correlationId: string): Promise<void> => {
  if (!(await isFlagEnabled('lending_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Instant payout is not available yet', correlationId);
  }
};

export const requestInstantPayout = domainCall('requestInstantPayout', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = DocIdSchema.safeParse(request.data?.assignmentId);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'assignmentId is required', correlationId);
  const assignmentId = parsed.data;
  await requireLendingOn(correlationId);

  const asg = (await db().collection('assignments').doc(assignmentId).get()).data();
  if (!asg) throw new DomainError('RESOURCE_NOT_FOUND', 'Booking not found', correlationId);
  await requireOrgPermission(uid, asg.organizationId, 'manageDuties', correlationId);
  if (asg.status !== 'confirmed' || new Date(asg.termsSnapshot.startAt).getTime() <= Date.now()) {
    throw new DomainError('INVALID_STATE_TRANSITION', 'Instant payout is arranged on a confirmed booking before the shift starts', correlationId);
  }

  const policy = await getBusinessConfig('lending_policy');
  if (!isLendingConfigured(policy)) {
    throw new DomainError(LENDING_NOT_CONFIGURED, 'Instant payout is not available yet: no lending partner is connected', correlationId);
  }
  const existing = (await financingRef(assignmentId).get()).data();
  if (existing && existing.status !== 'cancelled' && existing.status !== 'draft') {
    if (existing.borrowerUid !== uid) throw new DomainError('INVALID_STATE_TRANSITION', 'A colleague already arranged this', correlationId);
    return { success: true, assignmentId, status: existing.status as FinancingStatus, replayed: true };
  }

  const provider = lendingProviderFor(policy);
  const terms: FinancingTerms = {
    assignmentId,
    model: policy.model,
    organizationId: asg.organizationId,
    borrowerUid: uid,
    payeeDoctorId: asg.doctorId,
    amountPaise: toPaise(Number(asg.termsSnapshot.amount ?? 0)),
    shiftStartAt: asg.termsSnapshot.startAt,
    shiftEndAt: asg.termsSnapshot.endAt,
  };
  const eligibility = await provider.checkEligibility(terms);
  if (!eligibility.eligible) {
    throw new DomainError('INVALID_STATE_TRANSITION', eligibility.reason ?? 'The lender did not approve this booking', correlationId);
  }
  await financingRef(assignmentId).set({
    assignmentId,
    model: terms.model,
    organizationId: terms.organizationId,
    borrowerUid: uid,
    payeeDoctorId: terms.payeeDoctorId,
    amountPaise: terms.amountPaise,
    partnerName: policy.partnerName,
    status: 'draft' as FinancingStatus,
    kfsAcceptedAtIso: null,
    consentLog: [],
    lenderRef: null,
    createdAt: nowTimestamp(),
    updatedAt: nowTimestamp(),
  });
  const { lenderRef } = await provider.createApplication(terms);
  const kfs = await provider.getKfs(lenderRef);
  const batch = db().batch();
  batch.set(kfsRef(assignmentId), { borrowerUid: uid, ...kfs, receivedAt: nowTimestamp() });
  batch.update(financingRef(assignmentId), { status: 'kfs_shown' as FinancingStatus, lenderRef, updatedAt: nowTimestamp() });
  stageAudit(batch, {
    actorId: uid, actorRole: 'hospital_staff', action: 'FINANCING_REQUESTED', targetType: 'financingRequests', targetId: assignmentId,
    reasonCode: terms.model.toUpperCase(), correlationId, result: 'SUCCESS', afterSummary: { amountPaise: terms.amountPaise },
  });
  await batch.commit();
  return { success: true, assignmentId, status: 'kfs_shown' as FinancingStatus, replayed: false };
}, { requireConsent: true, rateLimit: { limit: 20, windowSeconds: 3600 } });

const AcceptSchema = z.object({ assignmentId: DocIdSchema, consents: z.array(z.enum(REQUIRED_CONSENTS)).default([]) });

export const acceptKfs = domainCall('acceptKfs', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = AcceptSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid consent', correlationId);
  const { assignmentId, consents } = parsed.data;
  await requireLendingOn(correlationId);
  const policy = await getBusinessConfig('lending_policy');
  if (!isLendingConfigured(policy)) {
    throw new DomainError(LENDING_NOT_CONFIGURED, 'Instant payout is not available yet: no lending partner is connected', correlationId);
  }
  const [snap, asgSnap] = await Promise.all([financingRef(assignmentId).get(), db().collection('assignments').doc(assignmentId).get()]);
  const financing = snap.data();
  // The payee can read the request, but only the borrower takes on the loan.
  if (!financing || financing.borrowerUid !== uid) throw new DomainError('PERMISSION_DENIED', 'Only the borrower can accept this offer', correlationId);
  if (financing.status === 'accepted') return { success: true, assignmentId, status: 'accepted' as FinancingStatus, replayed: true };
  if (financing.status !== 'kfs_shown' || asgSnap.data()?.status !== 'confirmed') {
    throw new DomainError('INVALID_STATE_TRANSITION', 'This offer can no longer be accepted', correlationId);
  }
  if (!REQUIRED_CONSENTS.every(code => consents.includes(code))) {
    throw new DomainError('VALIDATION_FAILED', 'Agree to each point to accept the offer', correlationId);
  }
  const atIso = new Date().toISOString();
  const entries = REQUIRED_CONSENTS.map(code => ({ code, atIso }));
  // Logged before the lender is told, so a consent is never passed on without a record of it.
  await financingRef(assignmentId).update({ consentLog: FieldValue.arrayUnion(...entries.map(e => ({ ...e, uid }))), updatedAt: nowTimestamp() });
  await lendingProviderFor(policy).acceptOffer(financing.lenderRef, entries);
  const batch = db().batch();
  batch.update(financingRef(assignmentId), { status: 'accepted' as FinancingStatus, kfsAcceptedAtIso: atIso, updatedAt: nowTimestamp() });
  stageAudit(batch, {
    actorId: uid, actorRole: 'hospital_staff', action: 'FINANCING_KFS_ACCEPTED', targetType: 'financingRequests', targetId: assignmentId,
    reasonCode: 'BORROWER_CONSENT', correlationId, result: 'SUCCESS', afterSummary: { consents: entries.map(e => e.code) },
  });
  await batch.commit();
  return { success: true, assignmentId, status: 'accepted' as FinancingStatus, replayed: false };
}, { requireConsent: true });

// ── After the shift ───────────────────────────────────────

export const attendanceProofOf = async (assignmentId: string): Promise<AttendanceProof> => {
  const attendance = (await db().collection('attendance').doc(assignmentId).get()).data();
  const record = (value: Record<string, any> | undefined) => ({
    atIso: (value?.atIso as string | undefined) ?? null, distance: (value?.distanceMeters as number | undefined) ?? null,
    discrepancies: (value?.discrepancies as string[] | undefined) ?? [],
  });
  const checkIn = record(attendance?.checkIn);
  const checkOut = record(attendance?.checkOut);
  return {
    assignmentId,
    checkInAtIso: checkIn.atIso,
    checkInDistanceMeters: checkIn.distance,
    checkOutAtIso: checkOut.atIso,
    checkOutDistanceMeters: checkOut.distance,
    discrepancies: [...checkIn.discrepancies, ...checkOut.discrepancies],
    completedAtIso: new Date().toISOString(),
  };
};

/** Records the attendance proof and passes it to the lender when an offer was accepted. */
export const reportWorkCompleted = async (assignmentId: string): Promise<'sent' | 'recorded' | 'skipped'> => {
  const ref = financingRef(assignmentId);
  const financing = (await ref.get()).data();
  if (!financing || !BEFORE_WORK.includes(financing.status) || financing.workNotification?.sent) return 'skipped';
  const proof = await attendanceProofOf(assignmentId);
  const policy = await getBusinessConfig('lending_policy');

  let reason: string | null = null;
  if (!isLendingConfigured(policy)) {
    reason = LENDING_NOT_CONFIGURED;
  } else if (financing.status !== 'accepted') {
    reason = 'OFFER_NOT_ACCEPTED';
  } else {
    try {
      await lendingProviderFor(policy).notifyWorkCompleted(financing.lenderRef, proof);
    } catch (error) {
      console.error('Lender work notification failed', { assignmentId, error });
      reason = error instanceof DomainError ? error.code : 'LENDER_UNREACHABLE';
    }
  }
  const batch = db().batch();
  batch.update(ref, {
    attendanceProof: proof,
    workNotification: { sent: reason === null, reason, atIso: new Date().toISOString() },
    ...(reason === null ? { status: 'work_completed' as FinancingStatus } : {}),
    updatedAt: nowTimestamp(),
  });
  stageAudit(batch, {
    actorId: 'system:lending', actorRole: 'system', action: 'FINANCING_WORK_COMPLETED', targetType: 'financingRequests', targetId: assignmentId,
    reasonCode: reason ?? 'LENDER_NOTIFIED', correlationId: `lending_${assignmentId}`, result: reason === null ? 'SUCCESS' : 'FAILED',
  });
  await batch.commit();
  return reason === null ? 'sent' : 'recorded';
};

/** A booking that ended without work ends its financing request. */
export const cancelFinancing = async (assignmentId: string, bookingStatus: string): Promise<boolean> =>
  db().runTransaction(async tx => {
    const snap = await tx.get(financingRef(assignmentId));
    if (!snap.exists || !BEFORE_WORK.includes(snap.data()!.status)) return false;
    tx.update(snap.ref, { status: 'cancelled' as FinancingStatus, cancelledReason: `BOOKING_${bookingStatus.toUpperCase()}`, updatedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: 'system:lending', actorRole: 'system', action: 'FINANCING_CANCELLED', targetType: 'financingRequests', targetId: assignmentId,
      reasonCode: `BOOKING_${bookingStatus.toUpperCase()}`, correlationId: `lending_${assignmentId}`, result: 'SUCCESS',
    });
    return true;
  });

export const onAssignmentFinancing = onDocumentUpdated('assignments/{assignmentId}', async event => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!after || before?.status === after.status) return;
  if (after.status === 'completed') await reportWorkCompleted(event.params.assignmentId);
  else if (['cancelled', 'expired', 'replaced'].includes(after.status)) await cancelFinancing(event.params.assignmentId, after.status);
});

// ── Staff ─────────────────────────────────────────────────

export const listFinancingRequests = domainCall('listFinancingRequests', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const [policy, enabled, snap] = await Promise.all([
    getBusinessConfig('lending_policy'), isFlagEnabled('lending_enabled'),
    db().collection('financingRequests').orderBy('createdAt', 'desc').limit(100).get(),
  ]);
  return {
    enabled,
    configured: isLendingConfigured(policy),
    partnerName: policy.partnerName,
    model: policy.model,
    grievanceOfficer: policy.grievanceOfficer,
    requests: snap.docs.map(d => {
      const f = d.data();
      return {
        assignmentId: d.id, model: f.model, organizationId: f.organizationId ?? null, borrowerUid: f.borrowerUid, payeeDoctorId: f.payeeDoctorId,
        amountPaise: f.amountPaise, status: f.status, kfsAcceptedAtIso: f.kfsAcceptedAtIso ?? null, lenderRef: f.lenderRef ?? null,
        workNotification: f.workNotification ?? null, createdAt: toIso(f.createdAt), updatedAt: toIso(f.updatedAt),
      };
    }),
  };
}, { audience: 'staff' });
