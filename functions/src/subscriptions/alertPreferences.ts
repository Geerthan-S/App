/**
 * Where and how far a premium doctor wants duty alerts. `doctorAlertPrefs/{uid}`
 * is readable by that doctor only; staff have no view of it.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { geohashForLocation } from 'geofire-common';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { requireAuth } from '../security/guards';
import { alertPrefsRef, sweepDelayedAlerts } from './earlyAccess';
import { isPremiumInTx } from './subscriptionCore';

const PreferencesSchema = z.union([
  z.object({ clear: z.literal(true) }),
  z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusKm: z.number(),
  }),
]);

export const setDutyAlertPreferences = domainCall('setDutyAlertPreferences', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = PreferencesSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose a place and a radius', correlationId);
  // Removing a saved location always works: no flag, no plan.
  if ('clear' in parsed.data) {
    await alertPrefsRef(uid).delete();
    return { success: true, cleared: true };
  }
  const { latitude, longitude, radiusKm } = parsed.data;
  if (!(await isFlagEnabled('radius_alerts_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Duty alerts near you are not available yet', correlationId);
  }
  const policy = await getBusinessConfig('radius_alert_policy');
  if (!policy.radiusChoicesKm.includes(radiusKm)) {
    throw new DomainError('VALIDATION_FAILED', `Choose ${policy.radiusChoicesKm.join(', ')} km`, correlationId);
  }
  await db().runTransaction(async tx => {
    if (!(await isPremiumInTx(tx, uid))) {
      throw new DomainError('PREMIUM_REQUIRED', 'Duty alerts near you are for premium members', correlationId);
    }
    tx.set(alertPrefsRef(uid), {
      uid,
      location: { latitude, longitude },
      geohash: geohashForLocation([latitude, longitude]),
      radiusKm,
      updatedAt: nowTimestamp(),
    });
  });
  return { success: true, radiusKm };
}, { requireConsent: true });

export const releaseDelayedAlerts = onSchedule({ schedule: 'every 1 minutes', timeZone: 'Asia/Kolkata' }, async () => {
  await sweepDelayedAlerts();
});
