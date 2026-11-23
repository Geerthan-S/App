/** Pure rules for cancelling a confirmed booking: compensation tiers and the answer deadline. */

import type { CancellationPolicy, CompensationTier } from '../shared/businessConfig';

export type CancellationSide = 'poster' | 'doctor';

export const CANCELLATION_REASONS: Record<CancellationSide, string[]> = {
  poster: ['shift_cancelled', 'covered_internally', 'facility_closed', 'posted_by_mistake', 'other'],
  doctor: ['illness', 'family_emergency', 'travel_problem', 'schedule_conflict', 'other'],
};

const HOUR_MS = 3600000;

/** The tier with the highest threshold that still fits; a started shift uses the lowest tier. */
export const compensationPercent = (tiers: CompensationTier[], startAtIso: string, nowMs = Date.now()): number => {
  const hours = (new Date(startAtIso).getTime() - nowMs) / HOUR_MS;
  const sorted = [...tiers].sort((a, b) => b.minHoursBeforeStart - a.minHoursBeforeStart);
  return (sorted.find(t => hours >= t.minHoursBeforeStart) ?? sorted[sorted.length - 1]).percent;
};

/** What the policy owes the doctor. Only a cancelling poster owes compensation. */
export const policyCompensationPaise = (
  side: CancellationSide, dutyAmountPaise: number, startAtIso: string, policy: CancellationPolicy, nowMs = Date.now()
): number =>
  side === 'doctor' ? 0 : Math.round((dutyAmountPaise * compensationPercent(policy.compensationTiers, startAtIso, nowMs)) / 100);

/** The response window or the close time before the shift, whichever comes first. */
export const respondByMs = (startAtIso: string, policy: CancellationPolicy, nowMs = Date.now()): number =>
  Math.min(
    nowMs + policy.responseWindowMinutes * 60000,
    new Date(startAtIso).getTime() - policy.closeMinutesBeforeStart * 60000
  );

/** Cancelled bookings over confirmed bookings, or null before the first booking. */
export const cancellationRate = (stats: Record<string, unknown> | undefined): number | null => {
  const confirmed = Number(stats?.confirmedBookings ?? 0);
  const cancelled = Number(stats?.cancellationsByPoster ?? 0);
  return confirmed > 0 ? Math.round((Math.min(cancelled, confirmed) / confirmed) * 1000) / 1000 : null;
};
