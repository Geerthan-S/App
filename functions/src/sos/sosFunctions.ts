/**
 * SOS during a shift.
 *
 *  - setEmergencyContacts: people to text, on the doctor's own user document.
 *  - triggerSos: opens an incident, links the active shift, alerts the hospital
 *    (critical: ignores mutes and quiet hours) and texts the contacts.
 *  - updateSosLocation / cancelSos: the doctor, while the incident is open.
 *  - listSosIncidents / acknowledgeSos / resolveSos: staff.
 *
 * Helping someone must not fail on paperwork: an unverified doctor can trigger
 * it, and the call returns the open incident instead of creating a second one.
 */

import { randomBytes } from 'crypto';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema, PhoneSchema } from '../shared/schemas';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { requireAuth, requireAdmin, staffRoleOf } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';
import { toIso, toMillis } from '../admin/adminShared';
import { sendToContacts, smsProviderFor } from './smsProvider';

export const OPEN_SOS = ['active', 'acknowledged'];
const TRACK_HOURS = 24;
const MAX_LOCATIONS = 200;

const incidentRef = (id: string) => db().collection('sosIncidents').doc(id);

const LocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(100000).optional(),
});

const stampLocation = (location: z.infer<typeof LocationSchema>) =>
  ({ latitude: location.latitude, longitude: location.longitude, accuracyMeters: location.accuracyMeters ?? null, atIso: new Date().toISOString() });

const timelineEntry = (actor: string, action: string, note: string | null = null) =>
  ({ atIso: new Date().toISOString(), actor, action, note });

export const trackUrl = (token: string): string =>
  `https://asia-south1-${process.env.GCLOUD_PROJECT ?? 'demo-healthforce'}.cloudfunctions.net/sosTrack?t=${token}`;

const requireSosOn = async (correlationId: string): Promise<void> => {
  if (!(await isFlagEnabled('sos_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'SOS is not available yet. Call 112 in an emergency.', correlationId);
  }
};

// ── Emergency contacts ────────────────────────────────────

const ContactsSchema = z.object({
  contacts: z.array(z.object({ name: z.string().trim().min(2).max(60), phone: PhoneSchema }).strict()).max(10)
    .refine(list => new Set(list.map(c => c.phone)).size === list.length, 'Duplicate number'),
});

export const setEmergencyContacts = domainCall('setEmergencyContacts', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ContactsSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_FAILED', 'Use a name and a full number such as +919800000000 for each contact', correlationId);
  }
  const { contacts } = parsed.data;
  // Removing contacts always works, even while the module is off.
  if (contacts.length) await requireSosOn(correlationId);
  const policy = await getBusinessConfig('sos_policy');
  if (contacts.length > policy.maxEmergencyContacts) {
    throw new DomainError('VALIDATION_FAILED', `You can save up to ${policy.maxEmergencyContacts} contacts`, correlationId);
  }
  await db().collection('users').doc(uid).set({ emergencyContacts: contacts, updatedAt: nowTimestamp() }, { merge: true });
  return { success: true, count: contacts.length };
}, { rateLimit: { limit: 20, windowSeconds: 3600 } });

// ── Doctor ────────────────────────────────────────────────

const TriggerSchema = z.object({
  location: LocationSchema.nullable().optional(),
  assignmentId: DocIdSchema.optional(),
});

export const triggerSos = domainCall('triggerSos', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = TriggerSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid SOS request', correlationId);
  await requireSosOn(correlationId);
  const location = parsed.data.location ? stampLocation(parsed.data.location) : null;
  const policy = await getBusinessConfig('sos_policy');
  const ref = db().collection('sosIncidents').doc();
  const trackToken = randomBytes(24).toString('base64url');

  const outcome = await db().runTransaction(async tx => {
    const [doctorSnap, userSnap, openSnap, shiftSnap, namedSnap] = await Promise.all([
      tx.get(db().collection('doctors').doc(uid)),
      tx.get(db().collection('users').doc(uid)),
      tx.get(db().collection('sosIncidents').where('doctorId', '==', uid).where('status', 'in', OPEN_SOS).limit(1)),
      tx.get(db().collection('assignments').where('doctorId', '==', uid).where('status', '==', 'in_progress').limit(1)),
      parsed.data.assignmentId ? tx.get(db().collection('assignments').doc(parsed.data.assignmentId)) : Promise.resolve(null),
    ]);
    if (!doctorSnap.exists) throw new DomainError('PERMISSION_DENIED', 'SOS is for doctor accounts. Call 112 in an emergency.', correlationId);

    if (!openSnap.empty) {
      const open = openSnap.docs[0];
      if (location) {
        tx.update(open.ref, { locations: [...((open.data().locations as unknown[]) ?? []), location].slice(-MAX_LOCATIONS), updatedAt: nowTimestamp() });
      }
      return { incidentId: open.id, replayed: true as const, data: open.data() };
    }

    // A shift in progress is linked by itself; a named booking counts when it is the doctor's own.
    const named = namedSnap?.exists && namedSnap.data()!.doctorId === uid && ['confirmed', 'in_progress'].includes(namedSnap.data()!.status) ?
      namedSnap : null;
    const shift = named ?? shiftSnap.docs[0] ?? null;
    const asg = shift?.data() ?? null;
    const doctorName = doctorSnap.data()!.fullName ?? 'A doctor';
    const contacts = (userSnap.data()?.emergencyContacts as { name: string; phone: string }[] | undefined) ?? [];
    const data = {
      incidentId: ref.id,
      doctorId: uid,
      doctorName,
      doctorPhone: userSnap.data()?.phoneNumber ?? null,
      assignmentId: shift?.id ?? null,
      organizationId: asg?.organizationId ?? null,
      facilityName: asg?.facilityName ?? null,
      status: 'active',
      locations: location ? [location] : [],
      trackToken,
      trackExpiresAt: new Date(Date.now() + TRACK_HOURS * 3600000).toISOString(),
      smsResults: [],
      locationsPurged: false,
      timeline: [timelineEntry('doctor', 'triggered')],
      createdAt: nowTimestamp(),
      updatedAt: nowTimestamp(),
    };
    tx.set(ref, data);
    if (asg) {
      enqueueNotification(tx, {
        dedupeKey: `sos_triggered_${ref.id}`,
        eventType: 'sos.triggered',
        targetOrganizationId: asg.organizationId,
        title: 'SOS from a doctor on shift',
        body: `${doctorName} pressed SOS during the shift at ${asg.facilityName ?? 'your facility'}. Reach them now and call 112 if needed.`,
        payload: { incidentId: ref.id, assignmentId: shift!.id },
      });
    }
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: 'SOS_TRIGGERED', targetType: 'sosIncidents', targetId: ref.id,
      reasonCode: asg ? 'DURING_SHIFT' : 'OUTSIDE_SHIFT', correlationId, result: 'SUCCESS',
      afterSummary: { assignmentId: shift?.id ?? null, hasLocation: Boolean(location), contacts: contacts.length },
    });
    return { incidentId: ref.id, replayed: false as const, data, contacts };
  });

  let smsResults = (outcome.data.smsResults as { sent: boolean }[] | undefined) ?? [];
  if (!outcome.replayed) {
    const where = outcome.data.facilityName ? ` at ${outcome.data.facilityName}` : '';
    const results = await sendToContacts(smsProviderFor(policy), outcome.contacts,
      `SOS: ${outcome.data.doctorName} needs help${where}. Live location: ${trackUrl(trackToken)}`);
    smsResults = results;
    const sent = results.filter(r => r.sent).length;
    await incidentRef(outcome.incidentId).update({
      smsResults: results,
      // Not a plain overwrite: staff may already have acknowledged.
      timeline: FieldValue.arrayUnion(timelineEntry('system', 'contacts_texted', `${sent} of ${results.length} messages sent`)),
      updatedAt: nowTimestamp(),
    });
  }
  return {
    success: true,
    incidentId: outcome.incidentId,
    replayed: outcome.replayed,
    hospitalAlerted: Boolean(outcome.data.organizationId),
    contactsTexted: smsResults.filter(r => r.sent).length,
    trackUrl: trackUrl(outcome.data.trackToken as string),
  };
}, { rateLimit: { limit: 10, windowSeconds: 60 } });

const UpdateSchema = z.object({ incidentId: DocIdSchema, location: LocationSchema });

/** The app calls this every 30 seconds while the incident is open. */
export const updateSosLocation = domainCall('updateSosLocation', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = UpdateSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid location', correlationId);
  const { incidentId, location } = parsed.data;
  const status = await db().runTransaction(async tx => {
    const snap = await tx.get(incidentRef(incidentId));
    if (!snap.exists || snap.data()!.doctorId !== uid) throw new DomainError('RESOURCE_NOT_FOUND', 'Incident not found', correlationId);
    const incident = snap.data()!;
    // The app learns that the incident closed and stops sending.
    if (!OPEN_SOS.includes(incident.status)) return incident.status as string;
    tx.update(snap.ref, {
      locations: [...((incident.locations as unknown[]) ?? []), stampLocation(location)].slice(-MAX_LOCATIONS), updatedAt: nowTimestamp(),
    });
    return incident.status as string;
  });
  return { success: true, incidentId, status };
}, { rateLimit: { limit: 10, windowSeconds: 60 } });

const CancelSchema = z.object({ incidentId: DocIdSchema, reason: z.string().trim().min(2).max(200) });

export const cancelSos = domainCall('cancelSos', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = CancelSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Say why you are ending the SOS', correlationId);
  const { incidentId, reason } = parsed.data;
  await db().runTransaction(async tx => {
    const snap = await tx.get(incidentRef(incidentId));
    if (!snap.exists || snap.data()!.doctorId !== uid) throw new DomainError('RESOURCE_NOT_FOUND', 'Incident not found', correlationId);
    const incident = snap.data()!;
    if (incident.status === 'cancelled') return;
    if (!OPEN_SOS.includes(incident.status)) throw new DomainError('INVALID_STATE_TRANSITION', `This SOS is already ${incident.status}`, correlationId);
    tx.update(snap.ref, {
      status: 'cancelled', cancelReason: reason, closedAt: nowTimestamp(),
      timeline: [...incident.timeline, timelineEntry('doctor', 'cancelled', reason)], updatedAt: nowTimestamp(),
    });
    if (incident.organizationId) {
      enqueueNotification(tx, {
        dedupeKey: `sos_cancelled_${incidentId}`,
        eventType: 'sos.cancelled',
        targetOrganizationId: incident.organizationId,
        title: 'SOS ended by the doctor',
        body: `${incident.doctorName ?? 'The doctor'} ended the SOS.`,
        payload: { incidentId },
      });
    }
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: 'SOS_CANCELLED', targetType: 'sosIncidents', targetId: incidentId,
      reasonCode: 'DOCTOR_ENDED', correlationId, result: 'SUCCESS', afterSummary: { reason },
    });
  });
  return { success: true, incidentId, status: 'cancelled' };
});

// ── Retention ─────────────────────────────────────────────

/** What is left of a closed incident once its personal details are erased: that it happened, when and how it ended. */
export const PURGED_SOS_FIELDS = {
  locations: [], trackToken: null, doctorPhone: null, smsResults: [], locationsPurged: true,
};

export const purgeSosLocationsBefore = async (cutoffMs: number): Promise<number> => {
  const due = await db().collection('sosIncidents')
    .where('locationsPurged', '==', false)
    .where('closedAt', '<=', Timestamp.fromMillis(cutoffMs))
    .limit(400)
    .get();
  if (due.empty) return 0;
  const batch = db().batch();
  due.docs.forEach(d => batch.update(d.ref, { ...PURGED_SOS_FIELDS, purgedAt: nowTimestamp() }));
  stageAudit(batch, {
    actorId: 'system:retention', actorRole: 'system', action: 'SOS_LOCATIONS_PURGED', targetType: 'sosIncidents', targetId: 'batch',
    reasonCode: 'RETENTION_PERIOD', correlationId: `sos_purge_${cutoffMs}`, result: 'SUCCESS', afterSummary: { incidents: due.size },
  });
  await batch.commit();
  return due.size;
};

export const purgeSosLocations = onSchedule({ schedule: 'every day 03:30', timeZone: 'Asia/Kolkata' }, async () => {
  const { locationRetentionDays } = await getBusinessConfig('sos_policy');
  const cutoffMs = Date.now() - locationRetentionDays * 86400000;
  // A full batch may mean more are due.
  while (await purgeSosLocationsBefore(cutoffMs) === 400);
});

// ── Staff ─────────────────────────────────────────────────

export const listSosIncidents = domainCall('listSosIncidents', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const tab = z.enum(['active', 'closed']).catch('active').parse(request.data?.tab);
  const [enabled, policy, snap] = await Promise.all([
    isFlagEnabled('sos_enabled'),
    getBusinessConfig('sos_policy'),
    db().collection('sosIncidents').where('status', 'in', tab === 'active' ? OPEN_SOS : ['resolved', 'cancelled'])
      .orderBy('createdAt', 'desc').limit(100).get(),
  ]);
  const orgIds = [...new Set(snap.docs.map(d => d.data().organizationId).filter((id): id is string => typeof id === 'string'))];
  const orgs = orgIds.length ? await db().getAll(...orgIds.map(id => db().collection('organizations').doc(id))) : [];
  const orgNames = new Map(orgs.map(o => [o.id, o.data()?.displayName ?? null]));
  const nowMs = Date.now();
  return {
    tab,
    enabled,
    opsResponseMinutes: policy.opsResponseMinutes,
    incidents: snap.docs.map(d => {
      const i = d.data();
      const locations = (i.locations as { latitude: number; longitude: number; atIso: string }[]) ?? [];
      return {
        incidentId: d.id,
        doctorId: i.doctorId,
        doctorName: i.doctorName ?? null,
        doctorPhone: i.doctorPhone ?? null,
        assignmentId: i.assignmentId ?? null,
        organizationName: orgNames.get(i.organizationId) ?? null,
        facilityName: i.facilityName ?? null,
        status: i.status,
        lastLocation: locations[locations.length - 1] ?? null,
        locationCount: locations.length,
        smsResults: i.smsResults ?? [],
        timeline: i.timeline ?? [],
        createdAt: toIso(i.createdAt),
        overdue: i.status === 'active' && nowMs - (toMillis(i.createdAt) ?? nowMs) > policy.opsResponseMinutes * 60000,
      };
    }),
  };
}, { audience: 'staff' });

const staffTransition = async (
  request: CallableRequest, input: { incidentId: string; from: string[]; to: 'acknowledged' | 'resolved'; note: string | null; title: string; body: string }
): Promise<void> => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  await db().runTransaction(async tx => {
    const snap = await tx.get(incidentRef(input.incidentId));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Incident not found', correlationId);
    const incident = snap.data()!;
    if (!input.from.includes(incident.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', `This SOS is already ${incident.status}`, correlationId);
    }
    tx.update(snap.ref, {
      status: input.to,
      [`${input.to}By`]: staffUid,
      [`${input.to}At`]: nowTimestamp(),
      ...(input.to === 'resolved' ? { closedAt: nowTimestamp(), resolutionNote: input.note } : {}),
      timeline: [...incident.timeline, timelineEntry('staff', input.to, input.note)],
      updatedAt: nowTimestamp(),
    });
    enqueueNotification(tx, {
      dedupeKey: `sos_${input.to}_${input.incidentId}`, eventType: `sos.${input.to}`, targetUserId: incident.doctorId,
      title: input.title, body: input.body, payload: { incidentId: input.incidentId },
    });
    stageAudit(tx, {
      actorId: staffUid, actorRole: staffRoleOf(request), action: `SOS_${input.to.toUpperCase()}`, targetType: 'sosIncidents',
      targetId: input.incidentId, reasonCode: 'SOS_RESPONSE', correlationId, result: 'SUCCESS', afterSummary: { note: input.note },
    });
  });
};

export const acknowledgeSos = domainCall('acknowledgeSos', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const id = DocIdSchema.safeParse(request.data?.incidentId);
  if (!id.success) throw new DomainError('VALIDATION_FAILED', 'incidentId is required', correlationId);
  await staffTransition(request, {
    incidentId: id.data, from: ['active'], to: 'acknowledged', note: null,
    title: 'HealthForce has seen your SOS', body: 'Our team is responding. Call 112 if you are in immediate danger.',
  });
  return { success: true, incidentId: id.data, status: 'acknowledged' };
}, { audience: 'staff' });

const ResolveSchema = z.object({ incidentId: DocIdSchema, note: z.string().trim().min(3).max(1000) });

export const resolveSos = domainCall('resolveSos', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const parsed = ResolveSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Add a note about how it was resolved', correlationId);
  await staffTransition(request, {
    incidentId: parsed.data.incidentId, from: OPEN_SOS, to: 'resolved', note: parsed.data.note,
    title: 'SOS closed', body: 'HealthForce closed this SOS. Press SOS again if you still need help.',
  });
  return { success: true, incidentId: parsed.data.incidentId, status: 'resolved' };
}, { audience: 'staff' });
