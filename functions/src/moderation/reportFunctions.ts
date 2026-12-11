/**
 * Community reports of a duty, a user, a duty-chat message or a review.
 *
 * Reports used to be written straight to Firestore, which no rule can rate
 * limit. They now go through this callable: the target must exist, a person
 * can hold one open report per target, and each account may file a bounded
 * number of reports per hour.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { domainCall } from '../shared/callable';
import { requireAuth, isActiveOrgMemberInTx } from '../security/guards';
import { DocIdSchema } from '../shared/schemas';
import { DomainError } from '../shared/errors';
import { stageAudit } from '../audit/auditLogger';
import { conversationRef, sideOfInTx } from '../chat/chatFunctions';

const ReportSchema = z.object({
  targetType: z.enum(['duty', 'user', 'message', 'review']),
  targetId: DocIdSchema,
  /** The duty-chat thread a reported message belongs to (message reports only). */
  conversationId: z.string().min(3).max(300).optional(),
  reason: z.string().trim().min(2).max(200),
  details: z.string().trim().max(2000).optional(),
  correlationId: z.string().optional(),
}).strict();

type ReportTarget = z.infer<typeof ReportSchema>['targetType'];

const targetRef = (targetType: ReportTarget, targetId: string, conversationId?: string) => {
  switch (targetType) {
    case 'duty': return db().collection('duties').doc(targetId);
    case 'user': return db().collection('users').doc(targetId);
    case 'review': return db().collection('feedback').doc(targetId);
    case 'message': return conversationRef(conversationId!).collection('messages').doc(targetId);
  }
};

export const submitModerationReport = domainCall('submitModerationReport', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ReportSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_FAILED', 'Invalid report', correlationId, parsed.error.flatten().fieldErrors);
  }
  const { targetType, targetId, conversationId, reason, details } = parsed.data;
  if (targetType === 'user' && targetId === uid) {
    throw new DomainError('VALIDATION_FAILED', 'You cannot report yourself', correlationId);
  }
  if (targetType === 'message' && !conversationId) {
    throw new DomainError('VALIDATION_FAILED', 'conversationId is required to report a message', correlationId);
  }

  // One open report per reporter and target: repeat taps return the same report.
  // The lock points at the open report; resolved reports stay as history.
  const lockRef = db().collection('moderationReportLocks').doc(`${uid}_${targetType}_${targetId}`);
  const reportRef = db().collection('moderationReports').doc();
  return db().runTransaction(async tx => {
    const [lock, target] = await Promise.all([tx.get(lockRef), tx.get(targetRef(targetType, targetId, conversationId))]);
    if (!target.exists) {
      throw new DomainError('RESOURCE_NOT_FOUND', 'The reported item no longer exists', correlationId);
    }
    // Content reports keep a copy of what was reported and who wrote it, so staff can act
    // even if it changes later. Only the two sides of a chat can see, and so report, its messages.
    let subjectUserId: string | null = null;
    let contentSnapshot: string | null = null;
    if (targetType === 'message') {
      const conversation = (await tx.get(conversationRef(conversationId!))).data();
      if (!conversation || !(await sideOfInTx(tx, uid, conversation))) {
        throw new DomainError('PERMISSION_DENIED', 'You are not part of this conversation', correlationId);
      }
      if (target.data()?.senderId === uid) {
        throw new DomainError('VALIDATION_FAILED', 'You cannot report your own message', correlationId);
      }
      subjectUserId = target.data()?.senderId ?? null;
      contentSnapshot = String(target.data()?.text ?? '').slice(0, 2000);
    } else if (targetType === 'review') {
      if (target.data()?.authorId === uid) {
        throw new DomainError('VALIDATION_FAILED', 'You cannot report your own review', correlationId);
      }
      subjectUserId = target.data()?.authorId ?? null;
      contentSnapshot = String(target.data()?.comment ?? '').slice(0, 2000);
    }
    const openReportId: string | undefined = lock.data()?.openReportId;
    if (openReportId) {
      const open = await tx.get(db().collection('moderationReports').doc(openReportId));
      if (open.data()?.status === 'open') {
        return { success: true, reportId: openReportId, duplicate: true };
      }
    }
    tx.set(lockRef, { openReportId: reportRef.id, updatedAt: nowTimestamp() });
    tx.set(reportRef, {
      reportId: reportRef.id,
      reporterId: uid,
      targetType,
      targetId,
      conversationId: conversationId ?? null,
      subjectUserId,
      contentSnapshot,
      reason,
      details: details || null,
      status: 'open',
      createdAt: nowTimestamp(),
    });
    stageAudit(tx, {
      actorId: uid,
      actorRole: 'user',
      action: 'MODERATION_REPORT_FILED',
      targetType,
      targetId,
      reasonCode: 'COMMUNITY_REPORT',
      correlationId,
      result: 'SUCCESS',
      afterSummary: { reportId: reportRef.id },
    });
    return { success: true, reportId: reportRef.id, duplicate: false };
  });
}, { rateLimit: { limit: 10, windowSeconds: 3600 } });

/** Misconduct kinds a party can report privately after a duty (meeting 2026-12-05). */
export const MISCONDUCT_CATEGORIES = ['substance_use', 'harassment', 'unsafe_practice', 'fraud', 'no_show', 'other'];
/** Reported duties: confirmed or later, so only people who actually worked together report. */
const REPORTABLE_STATUSES = ['confirmed', 'in_progress', 'completed', 'cancelled', 'disputed', 'closed'];

const MisconductSchema = z.object({
  assignmentId: DocIdSchema,
  category: z.enum(MISCONDUCT_CATEGORIES as [string, ...string[]]),
  details: z.string().trim().min(20).max(2000),
  correlationId: z.string().optional(),
}).strict();

/**
 * A private report about the other side of a booking. Only the two parties can
 * file it, it goes to staff only (rules let the reporter and support read it,
 * never the reported side), and one report per booking and direction.
 */
export const reportDutyMisconduct = domainCall('reportDutyMisconduct', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = MisconductSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_FAILED', 'Pick a category and describe what happened (at least 20 characters)', correlationId);
  }
  const { assignmentId, category, details } = parsed.data;

  return db().runTransaction(async tx => {
    const asgSnap = await tx.get(db().collection('assignments').doc(assignmentId));
    if (!asgSnap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Booking not found', correlationId);
    const asg = asgSnap.data()!;
    const byDoctor = asg.doctorId === uid;
    const byPoster = !byDoctor && await isActiveOrgMemberInTx(tx, uid, asg.organizationId);
    if (!byDoctor && !byPoster) throw new DomainError('PERMISSION_DENIED', 'Only the two sides of this booking can report', correlationId);
    if (!REPORTABLE_STATUSES.includes(asg.status) || (asg.status === 'cancelled' && !asg.cancelledConfirmedBy)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'You can report once the booking was confirmed', correlationId);
    }
    const reportRef = db().collection('moderationReports').doc(`misconduct_${assignmentId}_${byDoctor ? 'doctor' : 'poster'}`);
    if ((await tx.get(reportRef)).exists) return { success: true, reportId: reportRef.id, duplicate: true };
    const targetType = byDoctor ? 'organization' : 'user';
    const targetId = byDoctor ? asg.organizationId : asg.doctorId;
    tx.set(reportRef, {
      reportId: reportRef.id,
      kind: 'misconduct',
      reporterId: uid,
      reporterSide: byDoctor ? 'doctor' : 'poster',
      targetType,
      targetId,
      assignmentId,
      dutyId: asg.dutyId ?? null,
      category,
      reason: `MISCONDUCT_${category.toUpperCase()}`,
      details,
      // Substance use and harassment are safety issues: staff see them first.
      priority: ['substance_use', 'harassment', 'unsafe_practice'].includes(category) ? 'high' : 'normal',
      status: 'open',
      createdAt: nowTimestamp(),
    });
    stageAudit(tx, {
      actorId: uid, actorRole: byDoctor ? 'doctor' : 'hospital_staff', action: 'MISCONDUCT_REPORT_FILED', targetType,
      targetId, reasonCode: category.toUpperCase(), correlationId, result: 'SUCCESS', afterSummary: { reportId: reportRef.id, assignmentId },
    });
    return { success: true, reportId: reportRef.id, duplicate: false };
  });
}, { requireConsent: true, rateLimit: { limit: 10, windowSeconds: 3600 } });
