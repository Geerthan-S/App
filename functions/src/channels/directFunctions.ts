/**
 * Direct messages between two verified doctors, and blocking.
 * Only the two participants can read a thread (rules); staff see a message only
 * when one of them reports it.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { requireAuth } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import {
  SendFields, blockedEitherWay, blockedUidsOf, requireChannelsOn, sendFromClient, threadRef, userBlocksRef,
} from './messageCore';
import { directThreadId } from './messageRules';

const MAX_BLOCKS = 500;

export const startDirectThread = domainCall('startDirectThread', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const other = DocIdSchema.safeParse(request.data?.doctorId);
  if (!other.success || other.data === uid) throw new DomainError('VALIDATION_FAILED', 'Choose another doctor', correlationId);
  const threadId = directThreadId(uid, other.data);

  const created = await db().runTransaction(async tx => {
    const [mine, theirs, thread, blocked] = await Promise.all([
      tx.get(db().collection('doctors').doc(uid)),
      tx.get(db().collection('doctors').doc(other.data)),
      tx.get(threadRef(threadId)),
      blockedEitherWay(tx, uid, other.data),
    ]);
    if (mine.data()?.isVerified !== true) throw new DomainError('DOCTOR_NOT_VERIFIED', 'Get verified to message doctors', correlationId);
    if (theirs.data()?.isVerified !== true) throw new DomainError('RESOURCE_NOT_FOUND', 'This doctor cannot receive messages', correlationId);
    if (blocked) throw new DomainError('PERMISSION_DENIED', 'You cannot message this doctor', correlationId);
    if (thread.exists) return false;
    const names = { [uid]: mine.data()!.fullName ?? 'Doctor', [other.data]: theirs.data()!.fullName ?? 'Doctor' };
    tx.set(threadRef(threadId), {
      threadId,
      participants: [uid, other.data].sort(),
      names,
      specialties: { [uid]: mine.data()!.primarySpecialty ?? null, [other.data]: theirs.data()!.primarySpecialty ?? null },
      messageCount: 0,
      lastMessageAt: null,
      lastMessageAtMs: null,
      lastMessagePreview: null,
      createdBy: uid,
      createdAt: nowTimestamp(),
      updatedAt: nowTimestamp(),
    });
    for (const id of [uid, other.data]) {
      tx.set(threadRef(threadId).collection('members').doc(id), { uid: id, displayName: names[id], lastReadAtMs: 0, lastReadCount: 0 });
    }
    return true;
  });
  return { success: true, threadId, created };
}, { requireConsent: true, rateLimit: { limit: 30, windowSeconds: 3600 } });

const SendSchema = z.object({ threadId: DocIdSchema, ...SendFields });

export const sendDirectMessage = domainCall('sendDirectMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  await requireChannelsOn(correlationId);
  const parsed = SendSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid message', correlationId);
  const { threadId, ...input } = parsed.data;
  return { success: true, messageId: await sendFromClient({ threadId }, uid, input, correlationId) };
}, { requireConsent: true, rateLimit: { limit: 60, windowSeconds: 60 } });

const setBlock = (block: boolean) => async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const other = DocIdSchema.safeParse(request.data?.userId);
  if (!other.success || other.data === uid) throw new DomainError('VALIDATION_FAILED', 'Choose another user', correlationId);
  await db().runTransaction(async tx => {
    const current = blockedUidsOf((await tx.get(userBlocksRef(uid))).data());
    if (block === current.includes(other.data)) return;
    if (block && current.length >= MAX_BLOCKS) throw new DomainError('VALIDATION_FAILED', `You can block up to ${MAX_BLOCKS} people`, correlationId);
    tx.set(userBlocksRef(uid), {
      uid, blocked: block ? FieldValue.arrayUnion(other.data) : FieldValue.arrayRemove(other.data), updatedAt: nowTimestamp(),
    }, { merge: true });
    stageAudit(tx, {
      actorId: uid, actorRole: 'doctor', action: block ? 'USER_BLOCKED' : 'USER_UNBLOCKED', targetType: 'users', targetId: other.data,
      reasonCode: 'USER_CHOICE', correlationId, result: 'SUCCESS',
    });
  });
  return { success: true, userId: other.data, blocked: block };
};

/** Blocking and unblocking always work, whatever the flag. */
export const blockUser = domainCall('blockUser', setBlock(true), { rateLimit: { limit: 60, windowSeconds: 3600 } });
export const unblockUser = domainCall('unblockUser', setBlock(false), { rateLimit: { limit: 60, windowSeconds: 3600 } });
