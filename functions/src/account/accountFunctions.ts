/**
 * The signed-in person's control over their own account (blueprint §3.10,
 * App Store guideline 5.1.1(v)): export, privacy requests, deletion, devices,
 * sign-out everywhere and notification preferences.
 *
 * Deletion keeps what the platform must retain for legal and fraud purposes
 * (verification cases and evidence, audit logs, assignment history, and the
 * registration-number reservation) and removes or anonymises the rest. The
 * retained records are purged by the retention job described in
 * docs/runbooks/launch-readiness.md.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, type DocumentSnapshot, type WriteBatch } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { domainCall } from '../shared/callable';
import { requireAuth, requireStepUpAuth } from '../security/guards';
import { DomainError } from '../shared/errors';
import { logAudit, stageAudit } from '../audit/auditLogger';
import { CorrelationField, parseOrThrow, toIso } from '../admin/adminShared';
import { deviceTokenId } from '../notifications/deviceTokenFunctions';
import { NOTIFICATION_CATEGORIES } from '../notifications/preferences';
import { blockedUidsOf, userBlocksRef } from '../channels/messageCore';
import { OPEN_SOS, PURGED_SOS_FIELDS } from '../sos/sosFunctions';
import { alertPrefsRef } from '../subscriptions/earlyAccess';
import { soloPracticeId } from '../hospitals/soloPractice';

/** Assignment states that still commit the doctor or the hospital to a shift. */
const ACTIVE_ASSIGNMENT_STATUSES = ['selected', 'confirmed', 'in_progress', 'active'];
/** Messages renamed when an account is deleted; older ones are handled by support on request. */
const MAX_RENAMED_MESSAGES = 5000;
const OPEN_APPLICATION_STATUSES = ['submitted', 'shortlisted'];

/** Firestore Timestamps and nested values to plain JSON for the export file. */
const plain = (value: unknown): unknown => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function') return toIso(value);
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, plain(v)]));
  }
  return value;
};
const docs = (snaps: DocumentSnapshot[]) => snaps.map(s => ({ id: s.id, ...(plain(s.data()) as object) }));

// ── Export ────────────────────────────────────────────────

/** Messages in one export; the newest are kept. */
const MAX_EXPORTED_MESSAGES = 1000;

/**
 * Chat, SOS, cancellation and financing records. Only what the person wrote or
 * what is about them: other people's messages are theirs, not the caller's.
 */
const exportChatSafetyAndFinancing = async (uid: string) => {
  const [messages, memberships, threads, blocks, sos, cancellations, borrowed, received] = await Promise.all([
    db().collectionGroup('messages').where('senderId', '==', uid).orderBy('createdAt', 'desc').limit(MAX_EXPORTED_MESSAGES).get(),
    db().collection('channelMemberships').where('uid', '==', uid).limit(300).get(),
    db().collection('directThreads').where('participants', 'array-contains', uid).limit(300).get(),
    userBlocksRef(uid).get(),
    db().collection('sosIncidents').where('doctorId', '==', uid).limit(100).get(),
    db().collection('cancellationRequests').where('doctorId', '==', uid).limit(200).get(),
    db().collection('financingRequests').where('borrowerUid', '==', uid).limit(200).get(),
    db().collection('financingRequests').where('payeeDoctorId', '==', uid).limit(200).get(),
  ]);
  const statements = await Promise.all(borrowed.docs.map(d => d.ref.collection('private').doc('kfs').get()));
  return {
    messagesSent: messages.docs.map(m => ({
      // channels/{id}, directThreads/{id} or conversations/{id}
      chat: m.ref.parent.parent?.path ?? null,
      messageId: m.id,
      ...(plain({ type: m.data().type ?? 'text', text: m.data().text ?? '', fileName: m.data().media?.fileName ?? null, createdAt: m.data().createdAt }) as object),
    })),
    channelMemberships: docs(memberships.docs),
    directChats: threads.docs.map(t => ({ threadId: t.id, with: (t.data().participants as string[]).find(p => p !== uid) ?? null })),
    blockedUsers: blockedUidsOf(blocks.data()),
    // The tracking token is a key to the person's live location, not a record about them.
    sosIncidents: docs(sos.docs).map(({ trackToken: _token, ...incident }: Record<string, unknown>) => incident),
    cancellationRequests: docs(cancellations.docs),
    financingAsBorrower: borrowed.docs.map((d, i) => ({
      id: d.id, ...(plain(d.data()) as object), keyFactStatement: statements[i].exists ? plain(statements[i].data()) : null,
    })),
    // The consents and loan details belong to the borrower.
    financingAsPaidDoctor: received.docs.map(d => ({ id: d.id, amountPaise: d.data().amountPaise ?? null, status: d.data().status ?? null })),
  };
};

/** Everything the platform holds about the caller that is theirs to see. */
export const exportMyData = domainCall('exportMyData', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const [user, doctor, applications, assignments, feedback, inbox, savedSearches, consent, alertPrefs, newer] = await Promise.all([
    db().collection('users').doc(uid).get(),
    db().collection('doctors').doc(uid).get(),
    db().collectionGroup('applications').where('doctorId', '==', uid).limit(500).get(),
    db().collection('assignments').where('doctorId', '==', uid).limit(500).get(),
    db().collection('feedback').where('authorId', '==', uid).limit(500).get(),
    db().collection('inboxNotifications').where('userId', '==', uid).limit(500).get(),
    db().collection('savedSearches').where('uid', '==', uid).limit(50).get(),
    db().collection('auditLogs').where('actorId', '==', uid).where('action', '==', 'CONSENT_ACCEPTED').limit(20).get(),
    alertPrefsRef(uid).get(),
    exportChatSafetyAndFinancing(uid),
  ]);
  const auth = await getAuth().getUser(uid).catch(() => null);

  await logAudit({
    actorId: uid, actorRole: 'user', action: 'DATA_EXPORTED', targetType: 'users', targetId: uid,
    reasonCode: 'DATA_PRINCIPAL_REQUEST', correlationId, result: 'SUCCESS',
  });

  return {
    exportedAt: new Date().toISOString(),
    notice: 'Verification evidence files are not included; ask support for a copy of a specific document.',
    account: {
      uid,
      phoneNumber: auth?.phoneNumber ?? null,
      email: auth?.email ?? null,
      createdAt: auth?.metadata.creationTime ? new Date(auth.metadata.creationTime).toISOString() : null,
      ...(plain(user.data() ?? {}) as object),
    },
    doctorProfile: doctor.exists ? plain(doctor.data()) : null,
    applications: docs(applications.docs),
    assignments: docs(assignments.docs),
    feedbackWritten: docs(feedback.docs),
    notifications: docs(inbox.docs),
    savedSearches: docs(savedSearches.docs),
    dutyAlertPreferences: alertPrefs.exists ? plain(alertPrefs.data()) : null,
    ...newer,
    consentRecords: consent.docs.map(d => ({ consentVersion: d.data().afterSummary?.consentVersion, at: toIso(d.data().createdAt) })),
  };
}, { rateLimit: { limit: 3, windowSeconds: 86400 } });

// ── Privacy requests ──────────────────────────────────────

const PrivacyRequestSchema = z.object({
  type: z.enum(['correction', 'restriction', 'other']),
  details: z.string().trim().min(10).max(2000),
  ...CorrelationField,
}).strict();

/** Opens a support case (category `privacy`) that staff work from the portal. */
export const submitPrivacyRequest = domainCall('submitPrivacyRequest', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const { type, details } = parseOrThrow(PrivacyRequestSchema, request.data, correlationId, 'Describe what you need (at least 10 characters)');
  const ref = db().collection('supportCases').doc();
  const batch = db().batch();
  batch.set(ref, {
    caseId: ref.id,
    subject: `Privacy request: ${type}`,
    description: details,
    category: 'privacy',
    priority: 'high',
    status: 'open',
    requesterUid: uid,
    requesterContact: 'In-app privacy request',
    relatedType: null,
    relatedId: null,
    assigneeId: null,
    assigneeName: null,
    notes: [],
    createdBy: uid,
    createdAt: nowTimestamp(),
    updatedAt: nowTimestamp(),
    resolvedAt: null,
  });
  stageAudit(batch, {
    actorId: uid, actorRole: 'user', action: 'PRIVACY_REQUEST_SUBMITTED', targetType: 'supportCases', targetId: ref.id,
    reasonCode: `PRIVACY_${type.toUpperCase()}`, correlationId, result: 'SUCCESS',
  });
  await batch.commit();
  return { success: true, requestId: ref.id };
}, { rateLimit: { limit: 5, windowSeconds: 86400 } });

// ── Account deletion ──────────────────────────────────────

const DeleteSchema = z.object({ confirm: z.literal('DELETE'), ...CorrelationField }).strict();

export const deleteMyAccount = domainCall('deleteMyAccount', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  parseOrThrow(DeleteSchema, request.data, correlationId, 'Type DELETE to confirm');
  requireStepUpAuth(request, correlationId, 600);

  const [activeAssignments, user, applications, devices, searches] = await Promise.all([
    db().collection('assignments').where('doctorId', '==', uid).where('status', 'in', ACTIVE_ASSIGNMENT_STATUSES).limit(1).get(),
    db().collection('users').doc(uid).get(),
    db().collectionGroup('applications').where('doctorId', '==', uid).where('status', 'in', OPEN_APPLICATION_STATUSES).limit(200).get(),
    db().collection('deviceTokens').where('uid', '==', uid).limit(50).get(),
    db().collection('savedSearches').where('uid', '==', uid).limit(50).get(),
  ]);
  if (!activeAssignments.empty) {
    throw new DomainError('INVALID_STATE_TRANSITION',
      'You have an upcoming or active duty. Complete or cancel it before deleting your account.', correlationId);
  }
  const incidents = await db().collection('sosIncidents').where('doctorId', '==', uid).limit(400).get();
  if (incidents.docs.some(d => OPEN_SOS.includes(d.data().status))) {
    throw new DomainError('INVALID_STATE_TRANSITION', 'You have an SOS open. End it before deleting your account.', correlationId);
  }
  const openLoan = await db().collection('financingRequests').where('borrowerUid', '==', uid)
    .where('status', 'in', ['accepted', 'work_completed', 'disbursed_by_lender', 'defaulted']).limit(1).get();
  if (!openLoan.empty) {
    throw new DomainError('INVALID_STATE_TRANSITION',
      'You have an instant payout with the lending partner that is not closed yet. Contact support before deleting your account.', correlationId);
  }
  const orgIds: string[] = Array.isArray(user.data()?.organizationIds) ? user.data()!.organizationIds : [];
  const memberships = orgIds.length
    ? await db().getAll(...orgIds.map(id => db().collection('organizations').doc(id).collection('members').doc(uid)))
    : [];
  // A solo practice is the doctor themself: it closes with the account instead of blocking it.
  const ownSolo = soloPracticeId(uid);
  const soloMembership = memberships.find(m => m.exists && m.ref.parent.parent?.id === ownSolo);
  const ownsActive = memberships.some(m => m.exists && m !== soloMembership && m.data()?.role === 'owner' &&
    (m.data()?.status === undefined || m.data()?.status === 'active'));
  if (ownsActive) {
    throw new DomainError('INVALID_STATE_TRANSITION',
      'You own a hospital on HealthForce. Transfer ownership or contact support before deleting your account.', correlationId);
  }

  // Writes are chunked: a batch holds at most 500 operations.
  const ops: ((b: WriteBatch) => void)[] = [];
  if (soloMembership) {
    const [soloAssignments, soloDuties] = await Promise.all([
      db().collection('assignments').where('organizationId', '==', ownSolo).where('status', 'in', ACTIVE_ASSIGNMENT_STATUSES).limit(1).get(),
      db().collection('duties').where('organizationId', '==', ownSolo).where('status', 'in', ['draft', 'early_access', 'published', 'paused']).limit(200).get(),
    ]);
    if (!soloAssignments.empty) {
      throw new DomainError('INVALID_STATE_TRANSITION',
        'A doctor is booked for a relief duty you posted. Complete or cancel it before deleting your account.', correlationId);
    }
    soloDuties.docs.forEach(d => ops.push(b => b.update(d.ref, { status: 'cancelled', cancelledReason: 'ACCOUNT_DELETED', updatedAt: nowTimestamp() })));
    ops.push(b => b.update(db().collection('organizations').doc(ownSolo), {
      legalName: 'Deleted user', displayName: 'Closed solo practice', address: '', verificationState: 'suspended',
      closedAt: nowTimestamp(), updatedAt: nowTimestamp(),
    }));
  }
  applications.docs.forEach(a => ops.push(b => b.update(a.ref, {
    status: 'withdrawn', withdrawnReason: 'ACCOUNT_DELETED', version: FieldValue.increment(1), updatedAt: nowTimestamp(),
  })));
  memberships.filter(m => m.exists).forEach(m => ops.push(b => b.update(m.ref, {
    status: 'removed', removedAt: nowTimestamp(), removedBy: uid,
  })));
  devices.docs.forEach(d => ops.push(b => b.update(d.ref, { enabled: false, disabledReason: 'ACCOUNT_DELETED', updatedAt: nowTimestamp() })));
  searches.docs.forEach(s => ops.push(b => b.delete(s.ref)));
  ops.push(b => b.delete(alertPrefsRef(uid)));
  ops.push(b => b.delete(userBlocksRef(uid)));
  const threads = await db().collection('directThreads').where('participants', 'array-contains', uid).limit(400).get();
  // Incidents and messages stay for the other people involved, without the person.
  incidents.docs.forEach(d => ops.push(b => b.update(d.ref, { ...PURGED_SOS_FIELDS, doctorName: 'Deleted user', purgedAt: nowTimestamp() })));
  const sent = await db().collectionGroup('messages').where('senderId', '==', uid).limit(MAX_RENAMED_MESSAGES).get();
  // Messages sent for a hospital carry the hospital's name, not the person's.
  sent.docs.filter(m => m.data().senderName && m.data().senderSide !== 'organization').forEach(m => ops.push(b => b.update(m.ref, { senderName: 'Deleted user', senderSpecialty: null })));
  const channels = await db().collection('channelMemberships').where('uid', '==', uid).limit(300).get();
  channels.docs.forEach(m => {
    const channel = db().collection('channels').doc(String(m.data().channelId));
    if (m.data().role === 'owner') {
      // The channel stays for its members; only the owner's name goes.
      ops.push(b => b.set(channel.collection('members').doc(uid), { displayName: 'Deleted user' }, { merge: true }));
      ops.push(b => b.set(channel, { ownerName: 'Deleted user' }, { merge: true }));
      return;
    }
    ops.push(b => b.delete(m.ref));
    ops.push(b => b.delete(channel.collection('members').doc(uid)));
    ops.push(b => b.set(channel, { memberCount: FieldValue.increment(-1) }, { merge: true }));
  });
  threads.docs.forEach(t => ops.push(b => b.update(t.ref, { [`names.${uid}`]: 'Deleted user', [`specialties.${uid}`]: null })));
  const doctorRef = db().collection('doctors').doc(uid);
  if ((await doctorRef.get()).exists) {
    ops.push(b => b.update(doctorRef, {
      fullName: 'Deleted user', bio: '', preferredCities: [], isVerified: false,
      verificationStatus: 'deleted', deleted: true, deletedAt: nowTimestamp(), updatedAt: nowTimestamp(),
    }));
  }
  ops.push(b => b.set(db().collection('users').doc(uid), {
    status: 'deleted', deletedAt: nowTimestamp(), displayName: null, organizationIds: [],
    notificationPreferences: FieldValue.delete(), emergencyContacts: FieldValue.delete(), updatedAt: nowTimestamp(),
  }, { merge: true }));
  ops.push(b => stageAudit(b, {
    actorId: uid, actorRole: 'user', action: 'ACCOUNT_DELETED', targetType: 'users', targetId: uid,
    reasonCode: 'DATA_PRINCIPAL_REQUEST', correlationId, result: 'SUCCESS',
    afterSummary: { applicationsWithdrawn: applications.size, membershipsRemoved: memberships.filter(m => m.exists).length },
  }));
  for (let i = 0; i < ops.length; i += 450) {
    const batch = db().batch();
    ops.slice(i, i + 450).forEach(op => op(batch));
    await batch.commit();
  }

  // Last: the Firestore side is already blocked (status: deleted) if this fails.
  await getAuth().revokeRefreshTokens(uid).catch(() => undefined);
  await getAuth().deleteUser(uid).catch(async error => {
    await logAudit({
      actorId: uid, actorRole: 'user', action: 'ACCOUNT_AUTH_DELETE_FAILED', targetType: 'users', targetId: uid,
      reasonCode: 'DATA_PRINCIPAL_REQUEST', correlationId, result: 'FAILED',
    });
    throw error;
  });
  return { success: true };
}, { rateLimit: { limit: 5, windowSeconds: 3600 } });

// ── Devices and sessions ──────────────────────────────────

const DevicesSchema = z.object({ currentToken: z.string().min(20).max(4096).optional(), ...CorrelationField }).strict();

/**
 * Devices registered for push. Firebase cannot list or end one session, so
 * this is the device view the blueprint asks for, with "sign out everywhere".
 */
export const listMyDevices = domainCall('listMyDevices', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const { currentToken } = parseOrThrow(DevicesSchema, request.data, correlationId, 'Invalid request');
  const currentId = currentToken ? deviceTokenId(currentToken) : null;
  const snap = await db().collection('deviceTokens').where('uid', '==', uid).where('enabled', '==', true).limit(20).get();
  return {
    devices: snap.docs.map(d => ({
      deviceId: d.id.slice(0, 12),
      platform: d.data().platform ?? 'android',
      registeredAt: toIso(d.data().createdAt),
      lastSeenAt: toIso(d.data().updatedAt),
      thisDevice: d.id === currentId,
    })),
  };
});

export const signOutEverywhere = domainCall('signOutEverywhere', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const devices = await db().collection('deviceTokens').where('uid', '==', uid).where('enabled', '==', true).limit(50).get();
  const batch = db().batch();
  devices.docs.forEach(d => batch.update(d.ref, { enabled: false, disabledReason: 'SIGNED_OUT_EVERYWHERE', updatedAt: nowTimestamp() }));
  stageAudit(batch, {
    actorId: uid, actorRole: 'user', action: 'SIGNED_OUT_EVERYWHERE', targetType: 'users', targetId: uid,
    reasonCode: 'USER_SESSION_REVOKE', correlationId, result: 'SUCCESS', afterSummary: { devices: devices.size },
  });
  await batch.commit();
  await getAuth().revokeRefreshTokens(uid);
  return { success: true, devicesSignedOut: devices.size };
}, { rateLimit: { limit: 5, windowSeconds: 3600 } });

// ── Notification preferences ──────────────────────────────

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const PreferencesSchema = z.object({
  mutedCategories: z.array(z.enum(NOTIFICATION_CATEGORIES)).max(NOTIFICATION_CATEGORIES.length)
    .refine(list => new Set(list).size === list.length, 'Duplicate category'),
  quietHours: z.object({ enabled: z.boolean(), start: z.string().regex(HHMM), end: z.string().regex(HHMM) }).strict(),
  ...CorrelationField,
}).strict();

export const DEFAULT_NOTIFICATION_PREFERENCES = {
  mutedCategories: [] as string[],
  quietHours: { enabled: false, start: '22:00', end: '07:00' },
};

export const getNotificationPreferences = domainCall('getNotificationPreferences', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const prefs = (await db().collection('users').doc(uid).get()).data()?.notificationPreferences;
  return {
    preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES, ...(prefs ?? {}) },
    categories: NOTIFICATION_CATEGORIES,
    timezone: 'Asia/Kolkata',
  };
});

export const updateNotificationPreferences = domainCall('updateNotificationPreferences', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const { mutedCategories, quietHours } = parseOrThrow(PreferencesSchema, request.data, correlationId, 'Invalid notification preferences');
  await db().collection('users').doc(uid).set({
    notificationPreferences: { mutedCategories, quietHours, updatedAt: nowTimestamp() },
    updatedAt: nowTimestamp(),
  }, { merge: true });
  return { success: true };
}, { rateLimit: { limit: 30, windowSeconds: 3600 } });
