/**
 * `posterStats/{organizationId}`: counters about a poster's own conduct.
 * Server-only. Doctors see the cancellation counts through getHospitalProfile;
 * reasons are never shown.
 *
 *  - withdrawals, withdrawalTimestamps: last-minute requests withdrawn.
 *  - confirmedBookings, cancellationsByPoster: bookings and how many the poster cancelled.
 */

import { db } from '../shared/firestoreHelpers';

export const posterStatsRef = (organizationId: string) => db().collection('posterStats').doc(organizationId);
