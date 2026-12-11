import type { CallableRequest } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { domainCall } from '../shared/callable';
import { requireAuth, isActiveOrgMemberInTx } from '../security/guards';
import { DocIdSchema } from '../shared/schemas';
import { DomainError } from '../shared/errors';
import { stageAudit } from '../audit/auditLogger';

export const LOW_RATING_REASONS = [
  'late_arrival',
  'left_early',
  'payment_delayed',
  'not_as_described',
  'behaviour',
  'other',
];

/** Short questions each side answers, 1–5 each (meeting 2026-12-05). */
export const REVIEW_QUESTIONS: Record<'doctor' | 'organization', string[]> = {
  // A hospital or poster rating the doctor.
  doctor: ['punctuality', 'professionalism', 'clinicalWork'],
  // A doctor rating the hospital or poster.
  organization: ['paymentOnTime', 'professionalism', 'dutyAsDescribed'],
};

/** Every question answered with a whole number 1–5, and nothing else. */
export const validAnswers = (targetType: 'doctor' | 'organization', answers: unknown): answers is Record<string, number> => {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return false;
  const keys = Object.keys(answers);
  const wanted = REVIEW_QUESTIONS[targetType];
  return keys.length === wanted.length && wanted.every(k =>
    Number.isInteger((answers as Record<string, unknown>)[k]) &&
    (answers as Record<string, number>)[k] >= 1 && (answers as Record<string, number>)[k] <= 5);
};

/** Running count and average per reviewed party, read by search and profiles. */
export const ratingStatsRef = (targetId: string) => db().collection('ratingStats').doc(targetId);

/**
 * One review per assignment and direction: the hospital's staff share one
 * review of the doctor, so several staff cannot stack reviews. The
 * deterministic document ID and transactional existence check make duplicates
 * impossible even when two requests race.
 */

export const submitFeedback = domainCall('submitFeedback', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);

  const { targetId, targetType, assignmentId, rating, comment, lowRatingReason, answers } = request.data ?? {};

  if (!DocIdSchema.safeParse(targetId).success) {
    throw new DomainError('VALIDATION_FAILED', 'targetId is required', correlationId);
  }
  if (!['doctor', 'organization'].includes(targetType)) {
    throw new DomainError('VALIDATION_FAILED', 'targetType must be doctor or organization', correlationId);
  }
  if (!DocIdSchema.safeParse(assignmentId).success) {
    throw new DomainError('VALIDATION_FAILED', 'assignmentId is required', correlationId);
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new DomainError('VALIDATION_FAILED', 'Rating must be an integer 1-5', correlationId);
  }
  // A 1–3 star review must say why (meeting 2026-12-05), so ratings stay fair.
  if (rating <= 3 && !LOW_RATING_REASONS.includes(lowRatingReason)) {
    throw new DomainError('VALIDATION_FAILED', 'Pick a reason for a rating of 3 stars or less', correlationId);
  }
  // The comment is optional now that the questions carry the detail.
  if (comment != null && (typeof comment !== 'string' || comment.length > 500)) {
    throw new DomainError('VALIDATION_FAILED', 'Comment must be at most 500 characters', correlationId);
  }
  if (!validAnswers(targetType, answers)) {
    throw new DomainError('VALIDATION_FAILED', `Answer every question 1-5: ${REVIEW_QUESTIONS[targetType as 'doctor'].join(', ')}`, correlationId);
  }

  const feedbackRef = db().collection('feedback').doc(`${assignmentId}_${targetType}`);

  await db().runTransaction(async tx => {
    const [asgSnap, existing, stats] = await Promise.all([
      tx.get(db().collection('assignments').doc(assignmentId)),
      tx.get(feedbackRef),
      tx.get(ratingStatsRef(targetId)),
    ]);
    if (!asgSnap.exists) {
      throw new DomainError('RESOURCE_NOT_FOUND', 'Assignment not found', correlationId);
    }
    const asg = asgSnap.data()!;
    if (asg.status !== 'completed') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'Assignment must be completed before reviewing', correlationId);
    }

    // Caller must be the other party to the assignment and review the right target.
    let reviewerName: string;
    if (targetType === 'doctor') {
      if (asg.doctorId !== targetId) {
        throw new DomainError('PERMISSION_DENIED', 'Target doctor was not on this assignment', correlationId);
      }
      if (!(await isActiveOrgMemberInTx(tx, uid, asg.organizationId))) {
        throw new DomainError('PERMISSION_DENIED', 'User is not an active member of this organization', correlationId);
      }
      const org = await tx.get(db().collection('organizations').doc(asg.organizationId));
      reviewerName = org.data()?.displayName || org.data()?.legalName || 'Hospital';
    } else {
      if (asg.doctorId !== uid) {
        throw new DomainError('PERMISSION_DENIED', 'Only the assigned doctor can review this organization', correlationId);
      }
      if (asg.organizationId !== targetId) {
        throw new DomainError('PERMISSION_DENIED', 'Target organization was not on this assignment', correlationId);
      }
      const doctor = await tx.get(db().collection('doctors').doc(uid));
      reviewerName = doctor.data()?.fullName || 'Doctor';
    }

    if (existing.exists) {
      throw new DomainError('APPLICATION_ALREADY_EXISTS', 'You have already reviewed this assignment', correlationId);
    }

    tx.set(feedbackRef, {
      feedbackId: feedbackRef.id,
      authorId: uid,
      targetId,
      targetType,
      assignmentId,
      // Lets organization members read reviews of their organization.
      organizationId: asg.organizationId,
      rating,
      ...(rating <= 3 ? { lowRatingReason } : {}),
      answers,
      comment: typeof comment === 'string' ? comment.trim() : '',
      reviewerName,
      createdAt: nowTimestamp(),
    });
    const prev = stats.data() ?? { count: 0, sum: 0 };
    const count = Number(prev.count ?? 0) + 1;
    const sum = Number(prev.sum ?? 0) + rating;
    tx.set(ratingStatsRef(targetId), {
      targetId, targetType, count, sum, average: Math.round((sum / count) * 10) / 10, updatedAt: nowTimestamp(),
    });
    stageAudit(tx, {
      actorId: uid,
      actorRole: targetType === 'doctor' ? 'hospital_staff' : 'doctor',
      action: 'FEEDBACK_SUBMITTED',
      targetType: 'feedback',
      targetId: feedbackRef.id,
      reasonCode: 'POST_ASSIGNMENT_FEEDBACK',
      correlationId,
      result: 'SUCCESS',
    });
  });

  return { success: true, feedbackId: feedbackRef.id };
}, { requireConsent: true });

/** Duty states a doctor can still find in search. */
const OPEN_DUTY_STATUSES = ['early_access', 'published'];

/** Copies a poster's average rating onto its open duties, so search can filter and rank by it. */
export async function syncPosterRating(organizationId: string, average: number | null): Promise<number> {
  const open = await db().collection('duties').where('organizationId', '==', organizationId)
    .where('status', 'in', OPEN_DUTY_STATUSES).limit(200).get();
  const batch = db().batch();
  open.docs.forEach(d => batch.update(d.ref, { posterRating: average }));
  if (!open.empty) await batch.commit();
  return open.size;
}

export const syncRatingToDuties = onDocumentWritten('ratingStats/{targetId}', async event => {
  const after = event.data?.after.data();
  if (!after || after.targetType !== 'organization') return;
  await syncPosterRating(event.params.targetId, typeof after.average === 'number' ? after.average : null);
});
