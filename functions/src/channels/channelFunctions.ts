/**
 * Community channels: doctors create public or private (invite code) channels,
 * join, and talk in text, and in voice notes and images when media is turned on.
 * Messages are read live by members (Firestore rules); every write goes through
 * these callables so membership, limits and moderation are enforced in one place.
 */

import { randomBytes } from 'crypto';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { getStorage } from 'firebase-admin/storage';
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { getBusinessConfig } from '../shared/businessConfig';
import { requireAuth, requireAdmin } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';
import { toMillis } from '../admin/adminShared';
import { interestsOf, keywordsOf, normaliseTags, scoreChannel } from './channelRules';
import {
  Container, ContainerFields, SendFields, blockedEitherWay, channelRef, containerMemberRef, containerRef, hasOneContainer, memberRef,
  messageRef, readAccess, requireChannelsOn, requireDoctor, sendFromClient, stageRemoval, threadRef,
} from './messageCore';
import { hideForMe } from './messageFunctions';
import { directThreadId, withinDeleteWindow } from './messageRules';

const membershipRef = (uid: string, channelId: string) => db().collection('channelMemberships').doc(`${uid}_${channelId}`);
const inviteRef = (channelId: string) => channelRef(channelId).collection('private').doc('invite');

/** A new member starts with nothing unread. */
const readUpTo = (channel: DocumentData | undefined) => ({ lastReadAtMs: Date.now(), lastReadCount: Number(channel?.messageCount ?? 0) });

const CreateSchema = z.object({
  name: z.string().trim().min(3).max(60),
  description: z.string().trim().max(300).default(''),
  tags: z.array(z.string().max(30)).max(8).default([]),
  visibility: z.enum(['public', 'private']).default('public'),
});

export const createChannel = domainCall('createChannel', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = CreateSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Check the channel name and tags', correlationId, parsed.error.flatten().fieldErrors);
  const doctor = await requireDoctor(uid, correlationId);
  const policy = await getBusinessConfig('channel_policy');
  const owned = await db().collection('channels').where('ownerId', '==', uid).where('status', '==', 'active').count().get();
  if (owned.data().count >= policy.maxOwnedChannels) {
    throw new DomainError('VALIDATION_FAILED', `You can own up to ${policy.maxOwnedChannels} channels`, correlationId);
  }

  const { name, description, visibility } = parsed.data;
  const tags = normaliseTags(parsed.data.tags);
  const ref = db().collection('channels').doc();
  const inviteCode = visibility === 'private' ? randomBytes(6).toString('base64url').toUpperCase() : null;
  const batch = db().batch();
  batch.set(ref, {
    channelId: ref.id, name, description, tags, keywords: keywordsOf(name, description, ...tags), visibility,
    ownerId: uid, ownerName: doctor.fullName ?? null, memberCount: 1, messageCount: 0, lastMessageAt: null,
    lastMessageAtMs: null, status: 'active', createdAt: nowTimestamp(), updatedAt: nowTimestamp(),
  });
  batch.set(memberRef(ref.id, uid), { uid, role: 'owner', displayName: doctor.fullName ?? 'Doctor', joinedAt: nowTimestamp(), ...readUpTo(undefined) });
  batch.set(membershipRef(uid, ref.id), { uid, channelId: ref.id, role: 'owner', joinedAt: nowTimestamp() });
  if (inviteCode) batch.set(inviteRef(ref.id), { code: inviteCode, createdAt: nowTimestamp() });
  stageAudit(batch, {
    actorId: uid, actorRole: 'doctor', action: 'CHANNEL_CREATED', targetType: 'channels', targetId: ref.id,
    reasonCode: visibility.toUpperCase(), correlationId, result: 'SUCCESS', afterSummary: { name, tags },
  });
  await batch.commit();
  return { success: true, channelId: ref.id, inviteCode };
});

const JoinSchema = z.object({ channelId: DocIdSchema, inviteCode: z.string().trim().max(20).optional() });

export const joinChannel = domainCall('joinChannel', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = JoinSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'channelId is required', correlationId);
  const { channelId, inviteCode } = parsed.data;
  const doctor = await requireDoctor(uid, correlationId, false);

  await db().runTransaction(async tx => {
    const [channelSnap, memberSnap, inviteSnap, banSnap] = await Promise.all([
      tx.get(channelRef(channelId)), tx.get(memberRef(channelId, uid)), tx.get(inviteRef(channelId)),
      tx.get(channelRef(channelId).collection('bans').doc(uid)),
    ]);
    const channel = channelSnap.data();
    if (!channel || channel.status !== 'active') throw new DomainError('RESOURCE_NOT_FOUND', 'Channel not found', correlationId);
    if (memberSnap.exists) return;
    if (banSnap.exists) throw new DomainError('PERMISSION_DENIED', 'You were removed from this channel', correlationId);
    if (channel.visibility === 'private' && (!inviteCode || inviteCode.toUpperCase() !== inviteSnap.data()?.code)) {
      throw new DomainError('PERMISSION_DENIED', 'This private channel needs a valid invite code', correlationId);
    }
    tx.set(memberRef(channelId, uid), { uid, role: 'member', displayName: doctor.fullName ?? 'Doctor', joinedAt: nowTimestamp(), ...readUpTo(channel) });
    tx.set(membershipRef(uid, channelId), { uid, channelId, role: 'member', joinedAt: nowTimestamp() });
    tx.update(channelRef(channelId), { memberCount: FieldValue.increment(1), updatedAt: nowTimestamp() });
  });
  return { success: true, channelId };
});

/** Joins a private channel from its invite code alone. */
export const joinChannelByCode = domainCall('joinChannelByCode', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const code = z.string().trim().min(4).max(20).safeParse(request.data?.inviteCode);
  if (!code.success) throw new DomainError('VALIDATION_FAILED', 'Enter the invite code', correlationId);
  const match = await db().collectionGroup('private').where('code', '==', code.data.toUpperCase()).limit(1).get();
  const channelId = match.docs[0]?.ref.parent.parent?.id;
  if (!channelId) throw new DomainError('RESOURCE_NOT_FOUND', 'No channel has this invite code', correlationId);
  await requireDoctor(uid, correlationId, false);
  return joinChannelInternal(uid, channelId, code.data, correlationId);
});

const joinChannelInternal = async (uid: string, channelId: string, inviteCode: string, correlationId: string) => {
  const doctor = (await db().collection('doctors').doc(uid).get()).data();
  await db().runTransaction(async tx => {
    const [channelSnap, memberSnap, banSnap] = await Promise.all([
      tx.get(channelRef(channelId)), tx.get(memberRef(channelId, uid)), tx.get(channelRef(channelId).collection('bans').doc(uid)),
    ]);
    if (channelSnap.data()?.status !== 'active') throw new DomainError('RESOURCE_NOT_FOUND', 'Channel not found', correlationId);
    if (memberSnap.exists) return;
    if (banSnap.exists) throw new DomainError('PERMISSION_DENIED', 'You were removed from this channel', correlationId);
    tx.set(memberRef(channelId, uid), { uid, role: 'member', displayName: doctor?.fullName ?? 'Doctor', joinedAt: nowTimestamp(), via: 'invite', ...readUpTo(channelSnap.data()) });
    tx.set(membershipRef(uid, channelId), { uid, channelId, role: 'member', joinedAt: nowTimestamp() });
    tx.update(channelRef(channelId), { memberCount: FieldValue.increment(1), updatedAt: nowTimestamp() });
  });
  return { success: true, channelId, inviteCode };
};

export const leaveChannel = domainCall('leaveChannel', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const channelId = DocIdSchema.safeParse(request.data?.channelId);
  if (!channelId.success) throw new DomainError('VALIDATION_FAILED', 'channelId is required', correlationId);
  await db().runTransaction(async tx => {
    const memberSnap = await tx.get(memberRef(channelId.data, uid));
    if (!memberSnap.exists) return;
    if (memberSnap.data()?.role === 'owner') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'The owner cannot leave; close the channel instead', correlationId);
    }
    tx.delete(memberSnap.ref);
    tx.delete(membershipRef(uid, channelId.data));
    tx.update(channelRef(channelId.data), { memberCount: FieldValue.increment(-1), updatedAt: nowTimestamp() });
  });
  return { success: true };
});

const SendSchema = z.object({ channelId: DocIdSchema, ...SendFields });

export const sendChannelMessage = domainCall('sendChannelMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = SendSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid message', correlationId);
  const { channelId, ...input } = parsed.data;
  return { success: true, messageId: await sendFromClient({ channelId }, uid, input, correlationId) };
}, { rateLimit: { limit: 60, windowSeconds: 60 } });

const DeleteSchema = z.object({ ...ContainerFields, messageId: DocIdSchema, forEveryone: z.boolean().default(true) })
  .refine(hasOneContainer, 'Choose a message');

/**
 * Deletes a message, in a channel or a direct thread. For everyone: the sender
 * within the policy window, or the channel's owner and moderators at any time.
 * Otherwise it only disappears for the caller.
 */
export const deleteChannelMessage = domainCall('deleteChannelMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = DeleteSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid message', correlationId);
  const { channelId, threadId, messageId, forEveryone } = parsed.data;
  const c: Container = channelId ? { channelId } : { threadId };
  const policy = await getBusinessConfig('channel_policy');
  await db().runTransaction(async tx => {
    const { container, role } = await readAccess(tx, c, uid, correlationId, { allowClosed: true });
    const message = (await tx.get(messageRef(c, messageId))).data();
    if (!message) throw new DomainError('RESOURCE_NOT_FOUND', 'Message not found', correlationId);
    if (!forEveryone) {
      tx.update(messageRef(c, messageId), hideForMe(uid));
      return;
    }
    if (message.deleted === true) return;
    const moderates = role === 'owner' || role === 'moderator';
    if (message.senderId !== uid && !moderates) {
      throw new DomainError('PERMISSION_DENIED', 'Only the sender or the channel owner can remove this', correlationId);
    }
    if (!moderates && !withinDeleteWindow(message.createdAtMs ?? toMillis(message.createdAt), policy.deleteForEveryoneMinutes)) {
      throw new DomainError('INVALID_STATE_TRANSITION',
        `Messages can be deleted for everyone within ${policy.deleteForEveryoneMinutes} minutes of sending`, correlationId);
    }
    stageRemoval(tx, c, messageId, container, uid);
  });
  return { success: true };
});

const RemoveSchema = z.object({ channelId: DocIdSchema, memberUid: DocIdSchema, ban: z.boolean().default(false) });

/** The owner or a moderator removes (and optionally bans) a member. */
export const removeChannelMember = domainCall('removeChannelMember', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = RemoveSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid request', correlationId);
  const { channelId, memberUid, ban } = parsed.data;
  await db().runTransaction(async tx => {
    const [actor, target] = await Promise.all([tx.get(memberRef(channelId, uid)), tx.get(memberRef(channelId, memberUid))]);
    const role = actor.data()?.role;
    if (role !== 'owner' && role !== 'moderator') throw new DomainError('PERMISSION_DENIED', 'Only the owner or a moderator can remove members', correlationId);
    if (!target.exists) return;
    if (target.data()?.role === 'owner') throw new DomainError('PERMISSION_DENIED', 'The owner cannot be removed', correlationId);
    tx.delete(target.ref);
    tx.delete(membershipRef(memberUid, channelId));
    tx.update(channelRef(channelId), { memberCount: FieldValue.increment(-1), updatedAt: nowTimestamp() });
    if (ban) tx.set(channelRef(channelId).collection('bans').doc(memberUid), { bannedBy: uid, at: nowTimestamp() });
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: ban ? 'CHANNEL_MEMBER_BANNED' : 'CHANNEL_MEMBER_REMOVED',
      targetType: 'channels', targetId: channelId, reasonCode: 'OWNER_MODERATION', correlationId, result: 'SUCCESS',
      afterSummary: { memberUid },
    });
  });
  return { success: true };
});

const ReportSchema = z.object({
  ...ContainerFields,
  messageId: DocIdSchema,
  reason: z.enum(['spam', 'abuse', 'patient_privacy', 'misinformation', 'other']),
  details: z.string().trim().max(500).optional(),
}).refine(hasOneContainer, 'Choose a message');

/** Any member reports a message to the platform moderators, who then see a copy of it. */
export const reportChannelMessage = domainCall('reportChannelMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ReportSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid report', correlationId);
  const { channelId, threadId, messageId, reason, details } = parsed.data;
  const c: Container = channelId ? { channelId } : { threadId };
  const reportRef = db().collection('channelReports').doc(`${uid}_${channelId ?? threadId}_${messageId}`);
  await db().runTransaction(async tx => {
    const [memberSnap, containerSnap, msgSnap, existing] = await Promise.all([
      tx.get(containerMemberRef(c, uid)), tx.get(containerRef(c)), tx.get(messageRef(c, messageId)), tx.get(reportRef),
    ]);
    const isMember = channelId ? memberSnap.exists : ((containerSnap.data()?.participants as string[] | undefined) ?? []).includes(uid);
    if (!isMember) throw new DomainError('PERMISSION_DENIED', 'Only members can report messages', correlationId);
    if (!msgSnap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Message not found', correlationId);
    if (existing.exists) return;
    tx.set(reportRef, {
      reportId: reportRef.id, channelId: channelId ?? null, threadId: threadId ?? null, messageId, reporterId: uid, reason, details: details ?? null,
      messageText: (msgSnap.data()?.text ?? '').slice(0, 500), messageType: msgSnap.data()?.type ?? 'text',
      senderId: msgSnap.data()?.senderId ?? null, status: 'open', createdAt: nowTimestamp(),
    });
  });
  return { success: true, reportId: reportRef.id };
}, { rateLimit: { limit: 20, windowSeconds: 3600 } });

/** Channels ranked for the signed-in doctor: specialty matches first, then activity. */
export const listRecommendedChannels = domainCall('listRecommendedChannels', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const search = z.string().trim().max(60).catch('').parse(request.data?.search ?? '');
  const [doctorSnap, channelsSnap, mine] = await Promise.all([
    db().collection('doctors').doc(uid).get(),
    db().collection('channels').where('visibility', '==', 'public').where('status', '==', 'active')
      .orderBy('memberCount', 'desc').limit(300).get(),
    db().collection('channelMemberships').where('uid', '==', uid).limit(300).get(),
  ]);
  const joined = new Set(mine.docs.map(d => d.data().channelId));
  const interests = interestsOf(doctorSnap.data());
  const searchWords = keywordsOf(search);
  const ranked = channelsSnap.docs
    .map(d => ({ id: d.id, data: d.data() }))
    .filter(c => !searchWords.length || searchWords.every(w => (c.data.keywords ?? []).some((k: string) => k.startsWith(w))))
    .map(c => ({
      channelId: c.id, name: c.data.name, description: c.data.description, tags: c.data.tags ?? [],
      memberCount: c.data.memberCount ?? 0, lastMessagePreview: c.data.lastMessagePreview ?? null,
      joined: joined.has(c.id),
      score: scoreChannel({ tags: c.data.tags ?? [], keywords: c.data.keywords ?? [], memberCount: c.data.memberCount ?? 0, lastMessageAtMs: c.data.lastMessageAtMs ?? null }, interests),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 50);
  return { channels: ranked, interests: interests.terms };
});

/** Platform moderators: open channel reports. */
export const listChannelReports = domainCall('listChannelReports', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const snap = await db().collection('channelReports').where('status', '==', 'open').orderBy('createdAt', 'desc').limit(100).get();
  const channelNames = new Map<string, string>();
  await Promise.all([...new Set(snap.docs.map(d => d.data().channelId as string | null).filter((id): id is string => Boolean(id)))].map(async id => {
    channelNames.set(id, (await channelRef(id).get()).data()?.name ?? id);
  }));
  return {
    reports: snap.docs.map(d => ({
      ...d.data(), channelName: d.data().channelId ? channelNames.get(d.data().channelId) : 'Direct message', createdAt: d.data().createdAt?.toDate?.().toISOString() ?? null,
    })),
  };
}, { audience: 'staff' });

const ModerateSchema = z.object({
  reportId: z.string().regex(/^[A-Za-z0-9_-]{1,400}$/),
  action: z.enum(['remove_message', 'remove_and_ban_sender', 'close_channel', 'dismiss']),
});

export const moderateChannelReport = domainCall('moderateChannelReport', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  const parsed = ModerateSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid moderation action', correlationId);
  const { reportId, action } = parsed.data;
  await db().runTransaction(async tx => {
    const reportSnap = await tx.get(db().collection('channelReports').doc(reportId));
    if (!reportSnap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Report not found', correlationId);
    const report = reportSnap.data()!;
    const c: Container = report.channelId ? { channelId: report.channelId } : { threadId: report.threadId };
    if (!report.channelId && (action === 'remove_and_ban_sender' || action === 'close_channel')) {
      throw new DomainError('VALIDATION_FAILED', 'A direct message can only be removed or dismissed. Suspend the account in Reports if needed.', correlationId);
    }
    const containerSnap = await tx.get(containerRef(c));
    const senderMember = report.channelId && report.senderId ? await tx.get(memberRef(report.channelId, report.senderId)) : null;
    if (action === 'remove_message' || action === 'remove_and_ban_sender') {
      stageRemoval(tx, c, report.messageId, containerSnap.data(), staffUid);
    }
    if (action === 'remove_and_ban_sender' && report.senderId && senderMember?.exists && senderMember.data()?.role !== 'owner') {
      tx.delete(senderMember.ref);
      tx.delete(membershipRef(report.senderId, report.channelId));
      tx.set(channelRef(report.channelId).collection('bans').doc(report.senderId), { bannedBy: staffUid, at: nowTimestamp() });
      tx.update(channelRef(report.channelId), { memberCount: FieldValue.increment(-1) });
    }
    if (action === 'close_channel') tx.update(channelRef(report.channelId), { status: 'closed', closedBy: staffUid, updatedAt: nowTimestamp() });
    tx.update(reportSnap.ref, { status: 'resolved', action, resolvedBy: staffUid, resolvedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: staffUid, actorRole: 'admin', action: `CHANNEL_${action.toUpperCase()}`, targetType: report.channelId ? 'channels' : 'directThreads',
      targetId: report.channelId ?? report.threadId, reasonCode: report.reason, correlationId, result: 'SUCCESS', afterSummary: { reportId },
    });
  });
  return { success: true };
}, { audience: 'staff' });

/** The owner closes their channel. */
export const closeChannel = domainCall('closeChannel', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const channelId = DocIdSchema.safeParse(request.data?.channelId);
  if (!channelId.success) throw new DomainError('VALIDATION_FAILED', 'channelId is required', correlationId);
  await db().runTransaction(async tx => {
    const snap = await tx.get(channelRef(channelId.data));
    if (snap.data()?.ownerId !== uid) throw new DomainError('PERMISSION_DENIED', 'Only the owner can close this channel', correlationId);
    tx.update(snap.ref, { status: 'closed', closedBy: uid, updatedAt: nowTimestamp() });
  });
  return { success: true };
});

/** The owner reads the invite code of a private channel. */
export const getChannelInvite = domainCall('getChannelInvite', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const channelId = DocIdSchema.safeParse(request.data?.channelId);
  if (!channelId.success) throw new DomainError('VALIDATION_FAILED', 'channelId is required', correlationId);
  const [member, invite] = await Promise.all([memberRef(channelId.data, uid).get(), inviteRef(channelId.data).get()]);
  if (!['owner', 'moderator'].includes(member.data()?.role)) throw new DomainError('PERMISSION_DENIED', 'Only the owner can share the invite code', correlationId);
  return { channelId: channelId.data, inviteCode: invite.data()?.code ?? null };
});

// ── Group admin ───────────────────────────────────────────

const RoleSchema = z.object({ channelId: DocIdSchema, memberUid: DocIdSchema, role: z.enum(['moderator', 'member']) });

/** The owner promotes a member to moderator or back. */
export const setMemberRole = domainCall('setMemberRole', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = RoleSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid role', correlationId);
  const { channelId, memberUid, role } = parsed.data;
  await db().runTransaction(async tx => {
    const [actor, target] = await Promise.all([readAccess(tx, { channelId }, uid, correlationId), tx.get(memberRef(channelId, memberUid))]);
    if (actor.role !== 'owner') throw new DomainError('PERMISSION_DENIED', 'Only the owner can change roles', correlationId);
    if (!target.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Member not found', correlationId);
    if (target.data()!.role === 'owner') throw new DomainError('INVALID_STATE_TRANSITION', 'The owner role cannot be changed', correlationId);
    if (target.data()!.role === role) return;
    tx.update(target.ref, { role });
    tx.set(membershipRef(memberUid, channelId), { uid: memberUid, channelId, role }, { merge: true });
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: 'CHANNEL_ROLE_CHANGED', targetType: 'channels', targetId: channelId,
      reasonCode: role.toUpperCase(), correlationId, result: 'SUCCESS', afterSummary: { memberUid },
    });
  });
  return { success: true, role };
});

const AddMemberSchema = z.object({ channelId: DocIdSchema, doctorId: DocIdSchema });

/** The owner or a moderator adds a doctor they share a direct thread with. */
export const addChannelMember = domainCall('addChannelMember', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = AddMemberSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose a doctor', correlationId);
  const { channelId, doctorId } = parsed.data;
  await db().runTransaction(async tx => {
    const [{ container, role }, existing, ban, thread, doctorSnap, blocked] = await Promise.all([
      readAccess(tx, { channelId }, uid, correlationId),
      tx.get(memberRef(channelId, doctorId)),
      tx.get(channelRef(channelId).collection('bans').doc(doctorId)),
      tx.get(threadRef(directThreadId(uid, doctorId))),
      tx.get(db().collection('doctors').doc(doctorId)),
      blockedEitherWay(tx, uid, doctorId),
    ]);
    if (role !== 'owner' && role !== 'moderator') throw new DomainError('PERMISSION_DENIED', 'Only the owner or a moderator can add members', correlationId);
    if (!thread.exists) throw new DomainError('PERMISSION_DENIED', 'You can add doctors you already chat with', correlationId);
    if (blocked || ban.exists || doctorSnap.data()?.isVerified !== true) {
      throw new DomainError('PERMISSION_DENIED', 'This doctor cannot be added', correlationId);
    }
    if (existing.exists) return;
    tx.set(memberRef(channelId, doctorId), {
      uid: doctorId, role: 'member', displayName: doctorSnap.data()!.fullName ?? 'Doctor', joinedAt: nowTimestamp(), addedBy: uid,
      // Earlier messages are not counted as unread.
      lastReadAtMs: Date.now(), lastReadCount: Number(container.messageCount ?? 0),
    });
    tx.set(membershipRef(doctorId, channelId), { uid: doctorId, channelId, role: 'member', joinedAt: nowTimestamp() });
    tx.update(channelRef(channelId), { memberCount: FieldValue.increment(1), updatedAt: nowTimestamp() });
    enqueueNotification(tx, {
      dedupeKey: `channel_added_${channelId}_${doctorId}`,
      eventType: 'chat.channel_added',
      targetUserId: doctorId,
      title: `You were added to ${container.name}`,
      body: 'Open Community to read it, or leave at any time.',
      payload: { channelId },
    });
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: 'CHANNEL_MEMBER_ADDED', targetType: 'channels', targetId: channelId,
      reasonCode: 'ADDED_BY_ADMIN', correlationId, result: 'SUCCESS', afterSummary: { doctorId },
    });
  });
  return { success: true };
}, { rateLimit: { limit: 60, windowSeconds: 3600 } });

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const UpdateSchema = z.object({
  channelId: DocIdSchema,
  name: z.string().trim().min(3).max(60).optional(),
  description: z.string().trim().max(300).optional(),
  tags: z.array(z.string().max(30)).max(8).optional(),
  photoPath: z.string().max(300).nullable().optional(),
});

/** The owner or a moderator edits the channel's name, description, tags and photo. */
export const updateChannel = domainCall('updateChannel', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = UpdateSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Check the channel name and tags', correlationId, parsed.error.flatten().fieldErrors);
  const { channelId, name, description, tags, photoPath } = parsed.data;
  if (photoPath) {
    if (!photoPath.startsWith(`channels/${channelId}/meta/`) || photoPath.includes('..')) {
      throw new DomainError('FILE_NOT_ALLOWED', 'Upload the photo to the channel first', correlationId);
    }
    const file = getStorage().bucket().file(photoPath);
    const [exists] = await file.exists();
    const meta = exists ? (await file.getMetadata())[0] : null;
    if (!meta || !['image/jpeg', 'image/png', 'image/webp'].includes(String(meta.contentType)) || Number(meta.size) > MAX_PHOTO_BYTES) {
      throw new DomainError('FILE_NOT_ALLOWED', 'Use a JPEG, PNG or WebP photo up to 2 MB', correlationId);
    }
  }
  await db().runTransaction(async tx => {
    const { container, role } = await readAccess(tx, { channelId }, uid, correlationId);
    if (role !== 'owner' && role !== 'moderator') throw new DomainError('PERMISSION_DENIED', 'Only the owner or a moderator can edit the channel', correlationId);
    const next = {
      name: name ?? container.name,
      description: description ?? container.description ?? '',
      tags: tags ? normaliseTags(tags) : container.tags ?? [],
    };
    tx.update(channelRef(channelId), {
      ...next,
      keywords: keywordsOf(next.name, next.description, ...next.tags),
      ...(photoPath !== undefined ? { photoPath } : {}),
      updatedAt: nowTimestamp(),
    });
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: 'CHANNEL_UPDATED', targetType: 'channels', targetId: channelId,
      reasonCode: 'GROUP_ADMIN', correlationId, result: 'SUCCESS', beforeSummary: { name: container.name }, afterSummary: next,
    });
  });
  return { success: true };
}, { rateLimit: { limit: 30, windowSeconds: 3600 } });
