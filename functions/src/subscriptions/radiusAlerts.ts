/**
 * Premium radius alerts: which premium doctors hear about a new duty, in what
 * order, and how long after the highest tier. Pure, so it is unit tested.
 */

import { distanceBetween } from 'geofire-common';
import type { GeoPosition } from '../duties/dutyGeo';
import type { SubscriptionPolicy } from '../shared/businessConfig';
import { isActiveUntil } from './subscriptionCore';

export interface AlertCandidate {
  uid: string;
  premiumUntil: unknown;
  /** Null when the doctor has not set alert preferences. */
  prefs: { location: GeoPosition; radiusKm: number } | null;
  isVerified: boolean;
  specialtyMatch: boolean;
}

export interface AlertRecipient {
  uid: string;
  /** Null when there is nothing to measure (no preferences, or a duty without a map position). */
  distanceKm: number | null;
}

export const distanceKmBetween = (a: GeoPosition, b: GeoPosition): number =>
  distanceBetween([a.latitude, a.longitude], [b.latitude, b.longitude]);

/**
 * Active premium doctors whose specialty matches. Those with preferences must
 * have the duty inside their own radius and come first, nearest first; those
 * without keep the plain specialty alert.
 */
export const selectAlertRecipients = (
  candidates: AlertCandidate[], dutyGeo: GeoPosition | null, nowMs = Date.now()
): AlertRecipient[] => {
  const measured: { uid: string; distanceKm: number }[] = [];
  const unmeasured: AlertRecipient[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (seen.has(c.uid) || !c.isVerified || !c.specialtyMatch || !isActiveUntil(c.premiumUntil, nowMs)) continue;
    seen.add(c.uid);
    if (!c.prefs || !dutyGeo) {
      unmeasured.push({ uid: c.uid, distanceKm: null });
      continue;
    }
    const distanceKm = distanceKmBetween(c.prefs.location, dutyGeo);
    if (distanceKm <= c.prefs.radiusKm) measured.push({ uid: c.uid, distanceKm });
  }
  measured.sort((a, b) => a.distanceKm - b.distanceKm);
  return [...measured, ...unmeasured];
};

/** "4.2 km away" */
export const distanceLabel = (distanceKm: number): string =>
  distanceKm < 0.1 ? 'less than 100 m away' : `${distanceKm.toFixed(1)} km away`;

/**
 * Minutes a plan's alert waits behind the tier with the longest lead. An
 * unknown plan (a staff grant) counts as no lead; with no leads set, everyone
 * is alerted at once.
 */
export const alertDelayMinutes = (plans: SubscriptionPolicy['plans'], planId: unknown): number => {
  const premium = plans.filter(p => p.kind === 'premium');
  const longest = Math.max(0, ...premium.map(p => p.alertLeadMinutes ?? 0));
  const own = premium.find(p => p.planId === planId)?.alertLeadMinutes ?? 0;
  return longest - own;
};
