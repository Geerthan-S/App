/**
 * What members do with messages, in channels and in direct threads: read state,
 * mute, reactions, forwarding, search, pins, and the push fan-out.
 *
 * Typing indicators and online presence are left out on purpose: each would
 * write to Firestore every few seconds per person and re-read for every
 * listener (docs/business/README.md).
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { requireAuth } from '../security/guards';
import { enqueueNotification } from '../notifications/outbox';
import { toIso } from '../admin/adminShared';
import {
  Container, ContainerFields, ContainerSchema, blockedUidsOf, channelRef, containerMemberRef, containerRef, copyMedia, hasOneContainer,
  messageRef, postAccess, postMessage, readAccess, requireChannelsOn, requireDoctor, threadSettingsRef, userBlocksRef,
} from './messageCore';
import { MAX_PINS, REACTIONS, applyReaction, isMutedNow, previewOf, searchWords } from './messageRules';

const containerOf = (data: Container): Container => (data.channelId ? { channelId: data.channelId } : { threadId: data.threadId });

// ── Read state and mute ───────────────────────────────────

export const markChannelRead = domainCall('markChannelRead', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ContainerSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose a chat', correlationId);
  const c = containerOf(parsed.data);
  await db().runTransaction(async tx => {
    const { container, member } = await readAccess(tx, c, uid, correlationId);
    const messageCount = Number(container.messageCount ?? 0);
    if (Number(member?.lastReadCount ?? 0) === messageCount && member?.lastReadAtMs) return;
    tx.set(containerMemberRef(c, uid), {
      uid, lastReadAt: nowTimestamp(), lastReadAtMs: Date.now(), lastReadCount: messageCount,
    }, { merge: true });
  });
  return { success: true };
}, { rateLimit: { limit: 240, windowSeconds: 60 } });

const MuteSchema = z.object({ ...ContainerFields, mutedUntil: z.string().datetime().nullable() }).refine(hasOneContainer, 'Choose a chat');

/** Silences pushes until a time; null unmutes. Messages and badges still arrive. */
export const muteChannel = domainCall('muteChannel', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = MuteSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose how long to mute', correlationId);
  const c = containerOf(parsed.data);
  const { mutedUntil } = parsed.data;
  await db().runTransaction(async tx => {
    await readAccess(tx, c, uid, correlationId);
    if (c.channelId) tx.update(containerMemberRef(c, uid), { mutedUntil });
    // Kept private, so the other doctor cannot see that they were muted.
    else tx.set(threadSettingsRef(uid, c.threadId!), { uid, threadId: c.threadId, mutedUntil, updatedAt: nowTimestamp() }, { merge: true });
  });
  return { success: true, mutedUntil };
});

// ── Reactions ─────────────────────────────────────────────

const ReactSchema = z.object({ ...ContainerFields, messageId: DocIdSchema, emoji: z.enum(REACTIONS).nullable() }).refine(hasOneContainer, 'Choose a chat');

export const reactToMessage = domainCall('reactToMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = ReactSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose one of the reactions', correlationId);
  const c = containerOf(parsed.data);
  const { messageId, emoji } = parsed.data;
  await requireDoctor(uid, correlationId);
  await db().runTransaction(async tx => {
    await postAccess(tx, c, uid, correlationId);
    const message = (await tx.get(messageRef(c, messageId))).data();
    if (!message || message.deleted === true) throw new DomainError('RESOURCE_NOT_FOUND', 'Message not found', correlationId);
    tx.update(messageRef(c, messageId), { reactions: applyReaction(message.reactions, uid, emoji) });
  });
  return { success: true, emoji };
}, { rateLimit: { limit: 120, windowSeconds: 60 } });

// ── Forwarding ────────────────────────────────────────────

const ForwardSchema = z.object({
  source: z.object({ ...ContainerFields, messageId: DocIdSchema }).refine(hasOneContainer, 'Choose a message'),
  targets: z.array(ContainerSchema).min(1).max(20),
});

export const forwardMessage = domainCall('forwardMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = ForwardSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Choose where to forward', correlationId);
  const policy = await getBusinessConfig('channel_policy');
  const targets = [...new Map(parsed.data.targets.map(t => [t.channelId ?? t.threadId, containerOf(t)])).values()];
  if (targets.length > policy.maxForwardTargets) {
    throw new DomainError('VALIDATION_FAILED', `You can forward to up to ${policy.maxForwardTargets} chats at a time`, correlationId);
  }
  const doctor = await requireDoctor(uid, correlationId);
  const source = containerOf(parsed.data.source);

  // Every chat is checked before anything is posted.
  const message = await db().runTransaction(async tx => {
    await readAccess(tx, source, uid, correlationId);
    const original = (await tx.get(messageRef(source, parsed.data.source.messageId))).data();
    if (!original || original.deleted === true) throw new DomainError('RESOURCE_NOT_FOUND', 'Message not found', correlationId);
    for (const target of targets) await postAccess(tx, target, uid, correlationId);
    return original;
  });
  if (message.media && !(await isFlagEnabled('channels_media_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Voice notes, images and documents are not available yet', correlationId);
  }

  const messageIds: string[] = [];
  for (const target of targets) {
    const media = message.media ? await copyMedia(message.media, target, uid) : null;
    messageIds.push(await postMessage(target, uid, doctor, { type: message.type, text: message.text, media, forwarded: true }, correlationId));
  }
  return { success: true, forwarded: messageIds.length, messageIds };
}, { rateLimit: { limit: 20, windowSeconds: 60 } });

// ── Search ────────────────────────────────────────────────

const SearchSchema = z.object({ ...ContainerFields, query: z.string().trim().min(2).max(100) }).refine(hasOneContainer, 'Choose a chat');

/** The newest 50 messages containing any of the words. Words under three letters are not indexed. */
export const searchChannelMessages = domainCall('searchChannelMessages', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = SearchSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Type at least two letters', correlationId);
  const c = containerOf(parsed.data);
  await db().runTransaction(tx => readAccess(tx, c, uid, correlationId));
  const words = searchWords(parsed.data.query);
  if (!words.length) return { messages: [] };
  const snap = await containerRef(c).collection('messages').where('keywords', 'array-contains-any', words)
    .orderBy('createdAtMs', 'desc').limit(50).get();
  return {
    messages: snap.docs
      .filter(d => d.data().deleted !== true && !((d.data().deletedFor as string[] | undefined) ?? []).includes(uid))
      .map(d => ({
        messageId: d.id, senderName: d.data().senderName, text: previewOf(d.data(), 300), type: d.data().type,
        createdAtMs: d.data().createdAtMs ?? null, createdAt: toIso(d.data().createdAt),
      })),
  };
}, { rateLimit: { limit: 30, windowSeconds: 60 } });

// ── Pins ──────────────────────────────────────────────────

const PinSchema = z.object({ channelId: DocIdSchema, messageId: DocIdSchema, pinned: z.boolean().default(true) });

export const pinMessage = domainCall('pinMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = PinSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid message', correlationId);
  const { channelId, messageId, pinned } = parsed.data;
  const c = { channelId };
  const pinnedMessageIds = await db().runTransaction(async tx => {
    const { container, role } = await readAccess(tx, c, uid, correlationId);
    if (role !== 'owner' && role !== 'moderator') throw new DomainError('PERMISSION_DENIED', 'Only the owner or a moderator can pin messages', correlationId);
    const message = (await tx.get(messageRef(c, messageId))).data();
    if (pinned && (!message || message.deleted === true)) throw new DomainError('RESOURCE_NOT_FOUND', 'Message not found', correlationId);
    // Ids only: the channel document of a public channel is readable by non-members.
    const current = ((container.pinnedMessageIds as string[] | undefined) ?? []).filter(id => id !== messageId);
    if (pinned && current.length >= MAX_PINS) throw new DomainError('VALIDATION_FAILED', `Up to ${MAX_PINS} messages can be pinned. Unpin one first.`, correlationId);
    const next = pinned ? [...current, messageId] : current;
    tx.update(channelRef(channelId), { pinnedMessageIds: next, updatedAt: nowTimestamp() });
    return next;
  });
  return { success: true, pinnedMessageIds };
});

// ── Push fan-out ──────────────────────────────────────────

/** Pushes per message. In larger channels only members active in the last week are told. */
export const MAX_PUSH_RECIPIENTS = 1000;
const ACTIVE_WINDOW_MS = 7 * 86400000;
const BATCH_SIZE = 400;

const channelRecipients = async (channelId: string, memberCount: number, nowMs: number): Promise<string[]> => {
  const members = channelRef(channelId).collection('members');
  const snap = memberCount > MAX_PUSH_RECIPIENTS ?
    await members.where('lastReadAtMs', '>=', nowMs - ACTIVE_WINDOW_MS).orderBy('lastReadAtMs', 'desc').limit(MAX_PUSH_RECIPIENTS).get() :
    await members.limit(MAX_PUSH_RECIPIENTS).get();
  return snap.docs.filter(d => !isMutedNow(d.data().mutedUntil, nowMs)).map(d => d.id);
};

const threadRecipients = async (thread: DocumentData, senderId: string, nowMs: number): Promise<string[]> => {
  const other = (thread.participants as string[]).find(p => p !== senderId);
  if (!other) return [];
  const [settings, blocks] = await Promise.all([threadSettingsRef(other, thread.threadId).get(), userBlocksRef(other).get()]);
  return isMutedNow(settings.data()?.mutedUntil, nowMs) || blockedUidsOf(blocks.data()).includes(senderId) ? [] : [other];
};

/** Enqueues one push per member who has not muted. Claims the message first, so a repeated event sends nothing twice. */
export const fanOutMessage = async (c: Container, messageId: string, nowMs = Date.now()): Promise<number> => {
  const ref = messageRef(c, messageId);
  const message = await db().runTransaction(async tx => {
    const data = (await tx.get(ref)).data();
    if (!data || data.deleted === true || data.pushQueuedAt) return null;
    tx.update(ref, { pushQueuedAt: nowTimestamp() });
    return data;
  });
  if (!message) return 0;
  const container = (await containerRef(c).get()).data();
  if (!container) return 0;
  const uids = (c.channelId ?
    await channelRecipients(c.channelId, Number(container.memberCount ?? 0), nowMs) :
    await threadRecipients(container, message.senderId, nowMs)
  ).filter(uid => uid !== message.senderId);

  for (let i = 0; i < uids.length; i += BATCH_SIZE) {
    const batch = db().batch();
    for (const uid of uids.slice(i, i + BATCH_SIZE)) {
      enqueueNotification(batch, {
        dedupeKey: `chat_${messageId}_${uid}`,
        eventType: c.channelId ? 'chat.channel_message' : 'chat.direct_message',
        targetUserId: uid,
        title: c.channelId ? String(container.name ?? 'Channel') : String(message.senderName ?? 'Doctor'),
        body: c.channelId ? `${message.senderName}: ${previewOf(message)}` : previewOf(message),
        payload: c.channelId ? { channelId: c.channelId } : { threadId: c.threadId },
        // The chat itself is the record; a copy of every message would bury the inbox.
        pushOnly: true,
      });
    }
    await batch.commit();
  }
  return uids.length;
};

export const onChannelMessageCreated = onDocumentCreated('channels/{channelId}/messages/{messageId}', async event => {
  await fanOutMessage({ channelId: event.params.channelId }, event.params.messageId);
});

export const onDirectMessageCreated = onDocumentCreated('directThreads/{threadId}/messages/{messageId}', async event => {
  await fanOutMessage({ threadId: event.params.threadId }, event.params.messageId);
});

/** Hides a message for one person only. */
export const hideForMe = (uid: string) => ({ deletedFor: FieldValue.arrayUnion(uid) });
