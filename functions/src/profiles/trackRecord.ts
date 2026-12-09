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
    side === 'organization'
      ? db().collection('duties').where('organizationId', '==', id)
        .where('status', 'in', ['early_access', 'published', 'paused', 'filled', 'in_progress', 'completed', 'closed', 'cancelled'])
        .count().get()
      : null,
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
    ...(posted ? { dutiesPosted: posted.data().count } : {}),
    completed: completedCount,
    upcoming: upcomingCount,
    cancelled: cancelledCount,
    cancellationRate: booked > 0 ? Math.round((cancelledCount / booked) * 1000) / 1000 : null,
    rating: {
      count: ratingCount,
      average: ratingCount > 0 ? Math.round(Number(rating.data().average) * 10) / 10 : null,
    },
    recent: recentSnap.docs.map((doc, i) => {
      const a = doc.data();
      const checkIn = attendance[i]?.data()?.checkIn;
      const late = Array.isArray(checkIn?.discrepancies) && checkIn.discrepancies.includes('LATE_CHECK_IN');
      return {
        status: a.status as string,
        specialtyName: a.specialtyName ?? a.termsSnapshot?.specialtyName ?? null,
        facilityName: a.facilityName ?? null,
        startAt: iso(a.termsSnapshot?.startAt),
        // Who broke the booking, never why: reasons stay private.
        cancelledBy: a.status === 'cancelled' ? (a.cancelledConfirmedBy ?? null) : null,
        // null when no QR check-in was recorded.
        lateMinutes: checkIn ? (late ? Number(checkIn.deviationMinutes ?? 0) : 0) : null,
      };
    }),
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
    qualification: doctor.qualification ?? null,
    primarySpecialty: doctor.primarySpecialty ?? null,
    yearsOfExperience: doctor.yearsOfExperience ?? null,
    verified: true,
    trackRecord,
    reviews: reviews.docs.map(r => ({
      rating: Number(r.data().rating ?? 0),
      comment: String(r.data().comment ?? ''),
      // Hospital reviewers are organizations, so their name is public already.
      reviewer: String(r.data().reviewerName ?? 'Hospital'),
      createdAt: iso(r.data().createdAt),
    })),
  };
}, { rateLimit: { limit: 120, windowSeconds: 3600 } });
