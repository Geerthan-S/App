/**
 * Track record shown on doctor and hospital profiles (meeting 2026-12-05):
 * completed, upcoming and cancelled bookings, rating, and the last three
 * finished duties with on-time status. Counted from `assignments` with
 * aggregation queries, so there are no counters to drift and history from
 * before this version is included.
 *
 * A cancellation counts against a side only when it broke a confirmed booking
 * (`cancelledConfirmedBy`, set by cancelAssignment and mutual cancellation);
 * declining or withdrawing an offer that was never accepted does not.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { AggregateField } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { domainCall } from '../shared/callable';
import { requireAuth } from '../security/guards';
import { DocIdSchema } from '../shared/schemas';
import { DomainError } from '../shared/errors';

export type TrackSide = 'doctor' | 'organization';

const RECENT_LIMIT = 3;
const REVIEW_LIMIT = 30;

const iso = (value: unknown): string | null =>
  (value as { toDate?: () => Date })?.toDate?.().toISOString() ?? (typeof value === 'string' ? value : null);

const POSTED_STATUSES = ['early_access', 'published', 'paused', 'filled', 'in_progress', 'completed', 'closed', 'cancelled'];

/** Duties a side has posted. A doctor posts through their solo practice, if they have one. */
async function postedCount(side: TrackSide, id: string): Promise<number> {
  let orgId = id;
  if (side === 'doctor') {
    const solo = await db().collection('organizations').where('soloDoctorId', '==', id).limit(1).get();
    if (solo.empty) return 0;
    orgId = solo.docs[0].id;
  }
  const count = await db().collection('duties').where('organizationId', '==', orgId)
    .where('status', 'in', POSTED_STATUSES).count().get();
  return count.data().count;
}

/**
 * Public category of a cancellation reason. The written note and medical
 * reasons stay private to the two parties and staff; profiles show only this.
 */
export const CANCELLATION_CATEGORY: Record<string, string> = {
  illness: 'personal', family_emergency: 'personal', travel_problem: 'travel', schedule_conflict: 'schedule',
  shift_cancelled: 'duty_changed', covered_internally: 'duty_changed', facility_closed: 'duty_changed',
  posted_by_mistake: 'duty_changed', other: 'other',
};

/**
 * A plain standing label from cancellations and rating (meeting 2026-12-05:
 * every cancellation lowers standing). Fewer than 3 finished bookings is `new`.
 */
export function standingOf(finished: number, cancellationRate: number | null, average: number | null): 'new' | 'good' | 'fair' | 'poor' {
  if (finished < 3) return 'new';
  const rate = cancellationRate ?? 0;
  if (rate >= 0.3 || (average !== null && average < 3)) return 'poor';
  if (rate >= 0.15 || (average !== null && average < 4)) return 'fair';
  return 'good';
}

export type HistoryOutcome = 'completed_on_time' | 'completed_delayed' | 'payment_pending' | 'completed' | 'cancelled' | 'other';

/**
 * One line of a profile's duty history. "Delayed" means the duty pay reached
 * the doctor late (meeting 2026-12-05); late arrival is reported separately in
 * minutes. Duties completed before payment tracking show as plain `completed`.
 */
export function historyEntry(assignmentId: string, a: FirebaseFirestore.DocumentData, checkIn?: FirebaseFirestore.DocumentData) {
  const late = Array.isArray(checkIn?.discrepancies) && checkIn!.discrepancies.includes('LATE_CHECK_IN');
  const pay = a.dutyPayment as { status?: string; daysLate?: number } | undefined;
  let outcome: HistoryOutcome = 'other';
  if (a.status === 'cancelled') outcome = 'cancelled';
  else if (a.status === 'completed') {
    if (!pay?.status) outcome = 'completed';
    else if (pay.status !== 'paid') outcome = 'payment_pending';
    else outcome = (pay.daysLate ?? 0) > 0 ? 'completed_delayed' : 'completed_on_time';
  }
  const code = String(a.cancellationReasonCode ?? a.cancellationReason ?? '').toLowerCase();
  return {
    assignmentId,
    status: a.status as string,
    outcome,
    specialtyName: a.specialtyName ?? a.termsSnapshot?.specialtyName ?? null,
    facilityName: a.facilityName ?? null,
    startAt: iso(a.termsSnapshot?.startAt),
    cancelledBy: a.status === 'cancelled' ? (a.cancelledConfirmedBy ?? null) : null,
    cancellationCategory: a.status === 'cancelled' ? (CANCELLATION_CATEGORY[code] ?? null) : null,
    paymentDaysLate: outcome === 'completed_delayed' ? pay!.daysLate! : null,
    // null when no check-in was recorded.
    lateMinutes: checkIn ? (late ? Number(checkIn.deviationMinutes ?? 0) : 0) : null,
  };
}

export async function trackRecordFor(side: TrackSide, id: string) {
  const assignments = db().collection('assignments').where(side === 'doctor' ? 'doctorId' : 'organizationId', '==', id);
  const breachSide = side === 'doctor' ? 'doctor' : 'poster';
  const feedback = db().collection('feedback').where('targetId', '==', id).where('targetType', '==', side);

  const [completed, upcoming, cancelled, rating, recentSnap, posted] = await Promise.all([
    assignments.where('status', '==', 'completed').count().get(),
    assignments.where('status', 'in', ['confirmed', 'in_progress']).count().get(),
    assignments.where('cancelledConfirmedBy', '==', breachSide).count().get(),
    feedback.aggregate({ count: AggregateField.count(), average: AggregateField.average('rating') }).get(),
    assignments.where('status', 'in', ['completed', 'cancelled']).orderBy('updatedAt', 'desc').limit(RECENT_LIMIT).get(),
    postedCount(side, id),
  ]);

  const attendance = recentSnap.empty
    ? []
    : await db().getAll(...recentSnap.docs.map(d => db().collection('attendance').doc(d.id)));

  const completedCount = completed.data().count;
  const upcomingCount = upcoming.data().count;
  const cancelledCount = cancelled.data().count;
  const booked = completedCount + upcomingCount + cancelledCount;
  const ratingCount = rating.data().count;

  return {
    dutiesPosted: posted,
    completed: completedCount,
    upcoming: upcomingCount,
    cancelled: cancelledCount,
    cancellationRate: booked > 0 ? Math.round((cancelledCount / booked) * 1000) / 1000 : null,
    standing: standingOf(completedCount + cancelledCount, booked > 0 ? cancelledCount / booked : null,
      ratingCount > 0 ? Number(rating.data().average) : null),
    rating: {
      count: ratingCount,
      average: ratingCount > 0 ? Math.round(Number(rating.data().average) * 10) / 10 : null,
    },
    recent: recentSnap.docs.map((doc, i) => historyEntry(doc.id, doc.data(), attendance[i]?.data()?.checkIn)),
  };
}

const DoctorProfileSchema = z.object({ doctorId: DocIdSchema }).passthrough();

/**
 * A verified doctor's public profile, as a hospital or another doctor sees it:
 * professional fields, track record and reviews. Rules keep doctor and feedback
 * documents private, so this is the only way an outsider reads them.
 */
export const getDoctorPublicProfile = domainCall('getDoctorPublicProfile', async (request: CallableRequest) => {
  requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = DoctorProfileSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'doctorId is required', correlationId);
  const { doctorId } = parsed.data;

  const doctor = (await db().collection('doctors').doc(doctorId).get()).data();
  if (!doctor || doctor.isVerified !== true || doctor.status === 'deleted') {
    throw new DomainError('RESOURCE_NOT_FOUND', 'Doctor not found', correlationId);
  }
  const [trackRecord, reviews] = await Promise.all([
    trackRecordFor('doctor', doctorId),
    db().collection('feedback').where('targetId', '==', doctorId).where('targetType', '==', 'doctor')
      .orderBy('createdAt', 'desc').limit(REVIEW_LIMIT).get(),
  ]);
  return {
    doctorId,
    fullName: doctor.fullName ?? 'Doctor',
    photoPath: doctor.photoPath ?? null,
    qualification: doctor.qualification ?? null,
    primarySpecialty: doctor.primarySpecialty ?? null,
    yearsOfExperience: doctor.yearsOfExperience ?? null,
    memberSince: iso(doctor.createdAt),
    verified: true,
    assured: doctor.assured === true,
    trackRecord,
    reviews: reviews.docs.map(r => ({
      feedbackId: r.id,
      rating: Number(r.data().rating ?? 0),
      comment: String(r.data().comment ?? ''),
      lowRatingReason: r.data().lowRatingReason ?? null,
      // Hospital reviewers are organizations, so their name is public already.
      reviewer: String(r.data().reviewerName ?? 'Hospital'),
      createdAt: iso(r.data().createdAt),
    })),
  };
}, { rateLimit: { limit: 120, windowSeconds: 3600 } });

const HistorySchema = z.object({
  side: z.enum(['doctor', 'organization']),
  id: DocIdSchema,
  cursor: DocIdSchema.optional(),
}).passthrough();
const HISTORY_PAGE = 20;

/** The full per-duty history behind a public profile, newest first, 20 at a time. */
export const getProfileHistory = domainCall('getProfileHistory', async (request: CallableRequest) => {
  requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = HistorySchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'side and id are required', correlationId);
  const { side, id, cursor } = parsed.data;

  // Only profiles that are public anyway: a verified doctor or an approved organization.
  const target = (await db().collection(side === 'doctor' ? 'doctors' : 'organizations').doc(id).get()).data();
  const visible = side === 'doctor'
    ? target?.isVerified === true && target.status !== 'deleted'
    : target?.verificationState === 'approved';
  if (!visible) throw new DomainError('RESOURCE_NOT_FOUND', 'Profile not found', correlationId);

  let query = db().collection('assignments').where(side === 'doctor' ? 'doctorId' : 'organizationId', '==', id)
    .where('status', 'in', ['completed', 'cancelled']).orderBy('updatedAt', 'desc').limit(HISTORY_PAGE);
  if (cursor) {
    const after = await db().collection('assignments').doc(cursor).get();
    if (after.exists) query = query.startAfter(after);
  }
  const page = await query.get();
  const attendance = page.empty ? [] : await db().getAll(...page.docs.map(d => db().collection('attendance').doc(d.id)));
  return {
    entries: page.docs.map((d, i) => historyEntry(d.id, d.data(), attendance[i]?.data()?.checkIn)),
    nextCursor: page.size === HISTORY_PAGE ? page.docs[page.size - 1].id : null,
  };
}, { rateLimit: { limit: 120, windowSeconds: 3600 } });
