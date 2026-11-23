/**
 * Early-access alert: when a duty opens to premium doctors first, premium
 * doctors whose specialties match (or who have listed none) are notified.
 *
 * With radius alerts on, doctors who set a location and radius are alerted only
 * for duties inside it, nearest first; the rest keep the plain specialty alert.
 * Plans with a shorter lead are alerted later: the outbox delivers a new
 * message at once, so waiting alerts sit in `delayedAlerts` until
 * releaseDelayedAlerts enqueues them.
 */

import { geohashQueryBounds } from 'geofire-common';
import type { DocumentData, DocumentSnapshot } from 'firebase-admin/firestore';
import { db, nowTimestamp } from '../shared/firestoreHelpers';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { geoOf } from '../duties/dutyGeo';
import { enqueueNotification, OutboxMessage } from '../notifications/outbox';
import { AlertCandidate, alertDelayMinutes, distanceLabel, selectAlertRecipients } from './radiusAlerts';
import { isActiveUntil, subscriptionRef } from './subscriptionCore';

const MAX_RECIPIENTS = 1000;
const BATCH_SIZE = 400;
const GET_ALL_SIZE = 300;

export const alertPrefsRef = (uid: string) => db().collection('doctorAlertPrefs').doc(uid);

/** True when the doctor lists the duty's specialty, or lists no specialty at all. */
export const specialtyMatches = (doctor: Record<string, unknown> | undefined, specialtyName: string): boolean => {
  if (!doctor) return false;
  const wanted = specialtyName.trim().toLowerCase();
  const listed = [
    ...(Array.isArray(doctor.specialties) ? doctor.specialties : []),
    doctor.primarySpecialty,
  ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map(s => s.trim().toLowerCase());
  return listed.length === 0 || !wanted || listed.includes(wanted);
};

const getAllById = async (uids: string[], ref: (uid: string) => FirebaseFirestore.DocumentReference): Promise<Map<string, DocumentSnapshot>> => {
  const found = new Map<string, DocumentSnapshot>();
  for (let i = 0; i < uids.length; i += GET_ALL_SIZE) {
    const chunk = uids.slice(i, i + GET_ALL_SIZE);
    if (chunk.length) (await db().getAll(...chunk.map(ref))).forEach(snap => found.set(snap.id, snap));
  }
  return found;
};

/** Doctors whose saved location falls inside the geohash cells around the duty. */
const nearbyPrefUids = async (geo: { latitude: number; longitude: number }, radiusKm: number): Promise<string[]> => {
  const bounds = geohashQueryBounds([geo.latitude, geo.longitude], radiusKm * 1000);
  const snaps = await Promise.all(bounds.map(([start, end]) =>
    db().collection('doctorAlertPrefs').orderBy('geohash').startAt(start).endAt(end).limit(MAX_RECIPIENTS).get()));
  return [...new Set(snaps.flatMap(s => s.docs.map(d => d.id)))];
};

const alertMessage = (dutyId: string, duty: DocumentData, uid: string, distanceKm: number | null): OutboxMessage => ({
  dedupeKey: `early_access_${dutyId}_${uid}`,
  eventType: 'duty.early_access',
  targetUserId: uid,
  title: distanceKm === null ? 'Premium early access: new duty' : `New duty ${distanceLabel(distanceKm)}`,
  body: `${duty.specialtyName ?? 'A'} duty at ${duty.facilityName ?? 'a hospital'}, ${duty.city ?? ''}` +
    `${distanceKm === null ? '' : ` (${distanceLabel(distanceKm)})`}. Open to premium members first.`,
  payload: { dutyId, earlyAccessEndsAt: duty.earlyAccessEndsAt ?? '', ...(distanceKm === null ? {} : { distanceKm: distanceKm.toFixed(1) }) },
});

export const notifyPremiumDoctorsOfDuty = async (dutyId: string): Promise<number> => {
  const duty = (await db().collection('duties').doc(dutyId).get()).data();
  if (!duty || duty.status !== 'early_access') return 0;

  const [radiusOn, radiusPolicy, subscriptionPolicy, activeSubs] = await Promise.all([
    isFlagEnabled('radius_alerts_enabled'),
    getBusinessConfig('radius_alert_policy'),
    getBusinessConfig('subscription_policy'),
    db().collection('subscriptions').where('premiumUntil', '>', new Date().toISOString()).limit(MAX_RECIPIENTS).get(),
  ]);
  const subscriptions = new Map<string, DocumentData | undefined>(activeSubs.docs.map(s => [s.id, s.data()]));

  const dutyGeo = radiusOn ? geoOf(duty.geo) : null;
  if (dutyGeo) {
    // Nearby doctors count even when there are more subscribers than one alert can read.
    const nearby = (await nearbyPrefUids(dutyGeo, Math.max(...radiusPolicy.radiusChoicesKm))).filter(uid => !subscriptions.has(uid));
    (await getAllById(nearby, subscriptionRef)).forEach((snap, uid) => {
      if (isActiveUntil(snap.data()?.premiumUntil)) subscriptions.set(uid, snap.data());
    });
  }
  const uids = [...subscriptions.keys()];
  const [doctors, prefs] = await Promise.all([
    getAllById(uids, uid => db().collection('doctors').doc(uid)),
    dutyGeo ? getAllById(uids, alertPrefsRef) : Promise.resolve(new Map<string, DocumentSnapshot>()),
  ]);

  const candidates: AlertCandidate[] = uids.map(uid => {
    const pref = prefs.get(uid)?.data();
    const location = geoOf(pref?.location);
    return {
      uid,
      premiumUntil: subscriptions.get(uid)?.premiumUntil,
      prefs: location && typeof pref?.radiusKm === 'number' ? { location, radiusKm: pref.radiusKm } : null,
      isVerified: doctors.get(uid)?.data()?.isVerified === true,
      specialtyMatch: specialtyMatches(doctors.get(uid)?.data(), duty.specialtyName ?? ''),
    };
  });
  const recipients = selectAlertRecipients(candidates, dutyGeo).slice(0, MAX_RECIPIENTS);

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = db().batch();
    for (const { uid, distanceKm } of recipients.slice(i, i + BATCH_SIZE)) {
      const message = alertMessage(dutyId, duty, uid, distanceKm);
      const delay = radiusOn ? alertDelayMinutes(subscriptionPolicy.plans, subscriptions.get(uid)?.premiumPlanId) : 0;
      if (delay === 0) {
        enqueueNotification(batch, message);
      } else {
        batch.set(db().collection('delayedAlerts').doc(`${dutyId}_${uid}`), {
          dutyId, uid, message, releaseAt: new Date(Date.now() + delay * 60000).toISOString(), createdAt: nowTimestamp(),
        });
      }
    }
    await batch.commit();
  }
  return recipients.length;
};

/** Enqueues delayed alerts that are due; drops those whose duty closed or whose plan ended meanwhile. */
export const sweepDelayedAlerts = async (nowMs = Date.now()): Promise<{ released: number; dropped: number }> => {
  const due = await db().collection('delayedAlerts').where('releaseAt', '<=', new Date(nowMs).toISOString()).limit(500).get();
  const counts = { released: 0, dropped: 0 };
  for (const doc of due.docs) {
    const outcome = await db().runTransaction(async tx => {
      const snap = await tx.get(doc.ref);
      const alert = snap.data();
      if (!alert) return null;
      const [duty, sub] = await Promise.all([
        tx.get(db().collection('duties').doc(alert.dutyId)), tx.get(subscriptionRef(alert.uid)),
      ]);
      tx.delete(doc.ref);
      const open = ['early_access', 'published'].includes(duty.data()?.status) && (duty.data()?.remainingHeadcount ?? 0) > 0;
      if (!open || !isActiveUntil(sub.data()?.premiumUntil, nowMs)) return 'dropped' as const;
      enqueueNotification(tx, alert.message as OutboxMessage);
      return 'released' as const;
    });
    if (outcome) counts[outcome] += 1;
  }
  return counts;
};
