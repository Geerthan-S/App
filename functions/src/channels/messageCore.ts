/**
 * Messages in channels and in direct threads share one shape and one write
 * path, so the app renders both with the same widgets.
 *
 *   channels/{id}        members/{uid}, messages/{id}
 *   directThreads/{a_b}  members/{uid}, messages/{id}; `participants` is [a, b]
 *
 * A member's `lastReadAtMs` and `lastReadCount` drive unread badges and read
 * receipts. `mutedUntil` silences pushes only: on the member document for
 * channels, and on the private `threadSettings` document for direct threads.
 */

import { randomUUID } from 'crypto';
import { getStorage } from 'firebase-admin/storage';
import { FieldValue, type DocumentData, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { getBusinessConfig, isFlagEnabled } from '../shared/businessConfig';
import { MESSAGE_TYPES, MessageType, messageKeywords, previewOf, safeFileName } from './messageRules';

export const channelRef = (id: string) => db().collection('channels').doc(id);
export const memberRef = (channelId: string, uid: string) => channelRef(channelId).collection('members').doc(uid);
export const threadRef = (id: string) => db().collection('directThreads').doc(id);
export const userBlocksRef = (uid: string) => db().collection('userBlocks').doc(uid);
export const threadSettingsRef = (uid: string, threadId: string) => db().collection('threadSettings').doc(`${uid}_${threadId}`);

/** Exactly one of channelId and threadId. */
export interface Container { channelId?: string; threadId?: string }

export const ContainerFields = { channelId: DocIdSchema.optional(), threadId: DocIdSchema.optional() };
export const hasOneContainer = (c: Container): boolean => Boolean(c.channelId) !== Boolean(c.threadId);
export const ContainerSchema = z.object(ContainerFields).refine(hasOneContainer, 'Choose a chat');

export const containerRef = (c: Container): DocumentReference => (c.channelId ? channelRef(c.channelId) : threadRef(c.threadId!));
export const messageRef = (c: Container, messageId: string): DocumentReference => containerRef(c).collection('messages').doc(messageId);
export const containerMemberRef = (c: Container, uid: string): DocumentReference => containerRef(c).collection('members').doc(uid);

const VOICE_TYPES = ['audio/aac', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/wav'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DOCUMENT_TYPES = ['application/pdf'];
const MAX_BYTES: Record<Exclude<MessageType, 'text'>, number> = {
  voice: 3 * 1024 * 1024, image: 5 * 1024 * 1024, document: 10 * 1024 * 1024,
};
const ALLOWED_TYPES: Record<Exclude<MessageType, 'text'>, string[]> = { voice: VOICE_TYPES, image: IMAGE_TYPES, document: DOCUMENT_TYPES };

export const requireChannelsOn = async (correlationId: string): Promise<void> => {
  if (!(await isFlagEnabled('channels_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Community channels are not available yet', correlationId);
  }
};

export const requireDoctor = async (uid: string, correlationId: string, verified = true): Promise<DocumentData> => {
  const doctor = (await db().collection('doctors').doc(uid).get()).data();
  if (!doctor) throw new DomainError('PERMISSION_DENIED', 'Channels are for doctor accounts', correlationId);
  if (verified && doctor.isVerified !== true) {
    throw new DomainError('DOCTOR_NOT_VERIFIED', 'Get verified to post in channels', correlationId);
  }
  return doctor;
};

// ── Access ────────────────────────────────────────────────

export const blockedUidsOf = (data: DocumentData | undefined): string[] =>
  (Array.isArray(data?.blocked) ? data!.blocked as string[] : []);

/** True when either doctor blocked the other. */
export const blockedEitherWay = async (tx: Transaction, a: string, b: string): Promise<boolean> => {
  const [mine, theirs] = await Promise.all([tx.get(userBlocksRef(a)), tx.get(userBlocksRef(b))]);
  return blockedUidsOf(mine.data()).includes(b) || blockedUidsOf(theirs.data()).includes(a);
};

export interface Access { container: DocumentData; member: DocumentData | null; role: string | null; otherUid: string | null }

/** Reads that the caller may read this chat. Throws otherwise. */
export const readAccess = async (
  tx: Transaction, c: Container, uid: string, correlationId: string, options: { allowClosed?: boolean } = {}
): Promise<Access> => {
  const [snap, memberSnap] = await Promise.all([tx.get(containerRef(c)), tx.get(containerMemberRef(c, uid))]);
  const container = snap.data();
  if (c.channelId) {
    if (!container || (container.status !== 'active' && !options.allowClosed)) throw new DomainError('RESOURCE_NOT_FOUND', 'Channel not found', correlationId);
    if (!memberSnap.exists) throw new DomainError('PERMISSION_DENIED', 'Join the channel first', correlationId);
    return { container, member: memberSnap.data()!, role: memberSnap.data()!.role ?? 'member', otherUid: null };
  }
  const participants = (container?.participants as string[] | undefined) ?? [];
  // A stranger learns nothing about whether the thread exists.
  if (!container || !participants.includes(uid)) throw new DomainError('RESOURCE_NOT_FOUND', 'Chat not found', correlationId);
  return { container, member: memberSnap.data() ?? null, role: null, otherUid: participants.find(p => p !== uid) ?? null };
};

/** Access plus the right to post: not muted by a moderator, not blocked. */
export const postAccess = async (tx: Transaction, c: Container, uid: string, correlationId: string): Promise<Access> => {
  const access = await readAccess(tx, c, uid, correlationId);
  if (c.channelId && access.member?.postingMutedUntil && new Date(access.member.postingMutedUntil).getTime() > Date.now()) {
    throw new DomainError('PERMISSION_DENIED', 'You are muted in this channel for now', correlationId);
  }
  if (access.otherUid && await blockedEitherWay(tx, uid, access.otherUid)) {
    // Does not say who blocked whom.
    throw new DomainError('PERMISSION_DENIED', 'You cannot message this doctor', correlationId);
  }
  return access;
};

// ── Media ─────────────────────────────────────────────────

const folderOf = (c: Container, uid: string): string => (c.channelId ? `channels/${c.channelId}/${uid}/` : `directThreads/${c.threadId}/${uid}/`);

/** Re-checks an uploaded file (owner folder, type, size) before it becomes a message. */
export const checkMedia = async (
  c: Container, uid: string, type: MessageType,
  input: { mediaPath?: string; durationSeconds?: number; fileName?: string }, correlationId: string
): Promise<DocumentData | null> => {
  if (type === 'text') return null;
  if (!(await isFlagEnabled('channels_media_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Voice notes, images and documents are not available yet', correlationId);
  }
  const { mediaPath, durationSeconds } = input;
  if (!mediaPath || !mediaPath.startsWith(folderOf(c, uid)) || mediaPath.includes('..')) {
    throw new DomainError('FILE_NOT_ALLOWED', 'Upload the file to your own folder in this chat first', correlationId);
  }
  const policy = await getBusinessConfig('channel_policy');
  if (type === 'voice' && (durationSeconds ?? 0) > policy.maxVoiceSeconds) {
    throw new DomainError('VALIDATION_FAILED', `Voice notes can be up to ${policy.maxVoiceSeconds} seconds`, correlationId);
  }
  const file = getStorage().bucket().file(mediaPath);
  const [exists] = await file.exists();
  if (!exists) throw new DomainError('FILE_NOT_ALLOWED', 'The uploaded file was not found', correlationId);
  const [meta] = await file.getMetadata();
  const contentType = String(meta.contentType ?? '');
  const size = Number(meta.size ?? 0);
  if (!ALLOWED_TYPES[type].includes(contentType) || size <= 0 || size > MAX_BYTES[type]) {
    throw new DomainError('FILE_NOT_ALLOWED', 'File type or size is not allowed', correlationId);
  }
  return {
    path: mediaPath, contentType, sizeBytes: size, durationSeconds: durationSeconds ?? null,
    ...(type === 'document' ? { fileName: safeFileName(input.fileName) } : {}),
  };
};

/** Copies a message's file into the sender's folder of another chat, so that chat's members can read it. */
export const copyMedia = async (media: DocumentData, to: Container, uid: string): Promise<DocumentData> => {
  const extension = String(media.path).split('.').pop() ?? 'bin';
  const path = `${folderOf(to, uid)}${randomUUID()}.${extension}`;
  await getStorage().bucket().file(media.path).copy(getStorage().bucket().file(path));
  return { ...media, path };
};

// ── Posting ───────────────────────────────────────────────

export const SendFields = {
  type: z.enum(MESSAGE_TYPES).default('text'),
  text: z.string().trim().max(4000).default(''),
  mediaPath: z.string().max(300).optional(),
  durationSeconds: z.number().min(0).max(600).optional(),
  fileName: z.string().max(200).optional(),
  /** Only the id counts; the name and preview come from the stored message. */
  replyTo: z.object({ messageId: DocIdSchema }).passthrough().optional(),
};

export interface NewMessage {
  type: MessageType;
  text: string;
  media: DocumentData | null;
  replyToId?: string;
  forwarded?: boolean;
}

/** Write half of a message. The caller has already run postAccess (and the reply read) in this transaction. */
const stageMessage = (
  tx: Transaction, c: Container, uid: string, doctor: DocumentData, access: Access, message: NewMessage, replyTo: DocumentData | null
): string => {
  const ref = containerRef(c).collection('messages').doc();
  const nowMs = Date.now();
  const messageCount = Number(access.container.messageCount ?? 0) + 1;
  tx.set(ref, {
    messageId: ref.id,
    ...(c.channelId ? { channelId: c.channelId } : { threadId: c.threadId }),
    senderId: uid,
    senderName: doctor.fullName ?? 'Doctor',
    senderSpecialty: doctor.primarySpecialty ?? null,
    type: message.type,
    text: message.text,
    media: message.media,
    replyTo,
    forwarded: message.forwarded === true,
    keywords: message.text ? messageKeywords(message.text) : [],
    reactions: {},
    deleted: false,
    createdAt: nowTimestamp(),
    createdAtMs: nowMs,
  });
  tx.update(containerRef(c), {
    messageCount,
    lastMessageAt: nowTimestamp(),
    lastMessageAtMs: nowMs,
    lastMessagePreview: previewOf(message),
    lastMessageId: ref.id,
    lastSenderId: uid,
    updatedAt: nowTimestamp(),
  });
  // Sending means having read everything before it.
  tx.set(containerMemberRef(c, uid), { uid, lastReadAt: nowTimestamp(), lastReadAtMs: nowMs, lastReadCount: messageCount }, { merge: true });
  return ref.id;
};

export const postMessage = async (c: Container, uid: string, doctor: DocumentData, message: NewMessage, correlationId: string): Promise<string> =>
  db().runTransaction(async tx => {
    const access = await postAccess(tx, c, uid, correlationId);
    let replyTo: DocumentData | null = null;
    if (message.replyToId) {
      const replied = (await tx.get(messageRef(c, message.replyToId))).data();
      if (!replied || replied.deleted === true) throw new DomainError('RESOURCE_NOT_FOUND', 'The message you are replying to is gone', correlationId);
      replyTo = { messageId: message.replyToId, senderName: replied.senderName ?? 'Doctor', preview: previewOf(replied, 100) };
    }
    return stageMessage(tx, c, uid, doctor, access, message, replyTo);
  });

/** Validates and posts a message from a client, in a channel or a direct thread. */
export const sendFromClient = async (
  c: Container, uid: string,
  input: { type: MessageType; text: string; mediaPath?: string; durationSeconds?: number; fileName?: string; replyTo?: { messageId: string } },
  correlationId: string
): Promise<string> => {
  const policy = await getBusinessConfig('channel_policy');
  if (input.text.length > policy.maxMessageLength) {
    throw new DomainError('VALIDATION_FAILED', `Messages can be up to ${policy.maxMessageLength} characters`, correlationId);
  }
  if (input.type === 'text' && !input.text) throw new DomainError('VALIDATION_FAILED', 'Message is empty', correlationId);
  const doctor = await requireDoctor(uid, correlationId);
  const media = await checkMedia(c, uid, input.type, input, correlationId);
  return postMessage(c, uid, doctor, { type: input.type, text: input.text, media, replyToId: input.replyTo?.messageId }, correlationId);
};

/** Removes a message for everyone and everything derived from it. */
export const stageRemoval = (tx: Transaction, c: Container, messageId: string, container: DocumentData | undefined, actorUid: string): void => {
  tx.update(messageRef(c, messageId), {
    deleted: true, text: '', media: null, keywords: [], reactions: {}, deletedBy: actorUid, deletedAt: nowTimestamp(),
  });
  if (!container) return;
  tx.update(containerRef(c), {
    ...(container.lastMessageId === messageId ? { lastMessagePreview: 'Message removed' } : {}),
    ...(c.channelId ? { pinnedMessageIds: FieldValue.arrayRemove(messageId) } : {}),
    updatedAt: nowTimestamp(),
  });
};
