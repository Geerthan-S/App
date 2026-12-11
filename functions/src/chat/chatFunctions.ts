/**
 * Doctor ↔ hospital messaging.
 *
 * One thread per hospital and doctor: conversations/{organizationId}__{doctorId},
 * with messages in a subcollection. The doctor side is a single user; the
 * hospital side is every active member of the organization. A thread is open
 * only while the two sides have an agreed booking: from the doctor's
 * confirmation until a day after that shift ends (openUntil). All writes go
 * through these callables; rules only allow the two sides to read.
 *
 * Sample threads (isDemo) reply automatically from the sample counterpart.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { FieldValue, Timestamp, type DocumentData, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { domainCall } from '../shared/callable';
import { activeOrgRoleInTx, orgRoleCan, requireAuth } from '../security/guards';
import { DocIdSchema } from '../shared/schemas';
import { DomainError } from '../shared/errors';
import { enqueueNotification } from '../notifications/outbox';
import { CorrelationField, parseOrThrow, subjectNameOf } from '../admin/adminShared';
import { demoReplyFor, isDemoId } from '../demo/demoData';
import { stageAudit } from '../audit/auditLogger';

export type ChatSide = 'doctor' | 'organization';
export const MAX_MESSAGE_LENGTH = 2000;

export const conversationIdOf = (organizationId: string, doctorId: string): string => `${organizationId}__${doctorId}`;
export const conversationRef = (id: string) => db().collection('conversations').doc(id);

const doctorNameOf = (doctor: DocumentData | undefined): string => {
  const name = String(doctor?.fullName ?? '').trim();
  if (!name) return 'Doctor';
  return /^dr\.?\s/i.test(name) ? name : `Dr. ${name}`;
};

/** Which side the caller is on, or null when they are not part of the thread. */
export const sideOfInTx = async (tx: Transaction, uid: string, conversation: DocumentData): Promise<ChatSide | null> => {
  if (conversation.doctorId === uid) return 'doctor';
  const role = await activeOrgRoleInTx(tx, uid, conversation.organizationId);
  return role ? 'organization' : null;
};

/** A booking keeps its thread open until this long after the shift ends. */
export const CHAT_GRACE_MS = 24 * 3600 * 1000;
const CHAT_STATUSES = new Set(['confirmed', 'in_progress', 'completed']);
const CHAT_CLOSED = 'Chat opens once both sides agree on a duty and closes a day after the shift ends';

/** When the thread between a hospital and a doctor closes, or null when no booking opens it. */
export const chatOpenUntil = (assignments: DocumentData[]): string | null => {
  let until = 0;
  for (const a of assignments) {
    const end = Date.parse(a.termsSnapshot?.endAt ?? '');
    if (CHAT_STATUSES.has(a.status) && Number.isFinite(end)) until = Math.max(until, end + CHAT_GRACE_MS);
  }
  return until ? new Date(until).toISOString() : null;
};

const isOpen = (openUntil: string | null, nowMs = Date.now()) => openUntil !== null && Date.parse(openUntil) > nowMs;

const openUntilInTx = async (tx: Transaction, organizationId: string, doctorId: string) =>
  chatOpenUntil((await tx.get(db().collection('assignments')
    .where('organizationId', '==', organizationId).where('doctorId', '==', doctorId))).docs.map(d => d.data()));

const other = (side: ChatSide): ChatSide => (side === 'doctor' ? 'organization' : 'doctor');

/** New thread document; the caller writes it with tx.create or batch.set. */
export const newConversation = (input: {
  organizationId: string; organizationName: string; doctorId: string; doctorName: string;
  dutyId?: string | null; dutyTitle?: string | null; isDemo?: boolean;
}) => ({
  conversationId: conversationIdOf(input.organizationId, input.doctorId),
  organizationId: input.organizationId,
  organizationName: input.organizationName,
  doctorId: input.doctorId,
  doctorName: input.doctorName,
  dutyId: input.dutyId ?? null,
  dutyTitle: input.dutyTitle ?? null,
  lastMessage: null,
  unread: { doctor: 0, organization: 0 },
  messageCount: 0,
  isDemo: input.isDemo === true,
  createdAt: nowTimestamp(),
  updatedAt: nowTimestamp(),
});

// ── Start ─────────────────────────────────────────────────

const StartSchema = z.object({
  dutyId: DocIdSchema,
  /** Required when a hospital member starts the thread; ignored for doctors. */
  doctorId: DocIdSchema.optional(),
  ...CorrelationField,
}).strict();

export const startConversation = domainCall('startConversation', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const { dutyId, doctorId: requestedDoctorId } = parseOrThrow(StartSchema, request.data, correlationId, 'Invalid conversation request');

  return db().runTransaction(async tx => {
    const duty = (await tx.get(db().collection('duties').doc(dutyId))).data();
    if (!duty) throw new DomainError('RESOURCE_NOT_FOUND', 'Duty not found', correlationId);
    const organizationId: string = duty.organizationId;

    // The caller is the doctor, or a hospital member messaging an applicant.
    let doctorId = uid;
    if (requestedDoctorId && requestedDoctorId !== uid) {
      const role = await activeOrgRoleInTx(tx, uid, organizationId);
      if (!role || !orgRoleCan(role, 'manageDuties')) {
        throw new DomainError('PERMISSION_DENIED', 'Only hospital staff who manage duties can message applicants', correlationId);
      }
      doctorId = requestedDoctorId;
    }
    const ref = conversationRef(conversationIdOf(organizationId, doctorId));
    const [openUntil, existing, org, doctor] = await Promise.all([
      openUntilInTx(tx, organizationId, doctorId),
      tx.get(ref),
      tx.get(db().collection('organizations').doc(organizationId)),
      tx.get(db().collection('doctors').doc(doctorId)),
    ]);
    if (!isOpen(openUntil)) throw new DomainError('PERMISSION_DENIED', CHAT_CLOSED, correlationId);
    const dutyTitle = [duty.specialtyName, duty.department].filter(Boolean).join(' · ') || 'Duty';
    if (existing.exists) {
      tx.update(ref, { dutyId, dutyTitle, openUntil, updatedAt: nowTimestamp() });
    } else {
      tx.create(ref, { openUntil, ...newConversation({
        organizationId,
        organizationName: subjectNameOf(org.data()) ?? 'Hospital',
        doctorId,
        doctorName: doctorNameOf(doctor.data()),
        dutyId,
        dutyTitle,
      }) });
    }
    return { success: true, conversationId: ref.id };
  });
}, { requireConsent: true, rateLimit: { limit: 60, windowSeconds: 3600 } });

// ── Send ──────────────────────────────────────────────────

const SendSchema = z.object({
  conversationId: z.string().min(3).max(300),
  text: z.string().trim().min(1, 'Type a message').max(MAX_MESSAGE_LENGTH),
  ...CorrelationField,
}).strict();

/** Stages one message and the thread summary it changes. */
export const stageMessage = (
  writer: { set: (ref: DocumentReference, data: DocumentData) => unknown; update: (ref: DocumentReference, data: DocumentData) => unknown },
  conversationId: string,
  message: { senderId: string; senderSide: ChatSide; senderName: string; text: string; isDemo?: boolean; at?: Timestamp },
) => {
  const ref = conversationRef(conversationId).collection('messages').doc();
  // Explicit times keep a message and an automatic reply in order.
  const at = message.at ?? Timestamp.now();
  writer.set(ref, {
    messageId: ref.id,
    senderId: message.senderId,
    senderSide: message.senderSide,
    senderName: message.senderName,
    text: message.text,
    isDemo: message.isDemo === true,
    createdAt: at,
  });
  writer.update(conversationRef(conversationId), {
    lastMessage: { text: message.text.slice(0, 200), senderSide: message.senderSide, senderName: message.senderName, at },
    [`unread.${other(message.senderSide)}`]: FieldValue.increment(1),
    [`unread.${message.senderSide}`]: 0,
    messageCount: FieldValue.increment(1),
    updatedAt: at,
  });
  return ref.id;
};

export const sendChatMessage = domainCall('sendChatMessage', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const { conversationId, text } = parseOrThrow(SendSchema, request.data, correlationId, 'Invalid message');
  const ref = conversationRef(conversationId);

  return db().runTransaction(async tx => {
    const snap = await tx.get(ref);
    const conversation = snap.data();
    if (!conversation) throw new DomainError('RESOURCE_NOT_FOUND', 'Conversation not found', correlationId);
    const side = await sideOfInTx(tx, uid, conversation);
    if (!side) throw new DomainError('PERMISSION_DENIED', 'You are not part of this conversation', correlationId);
    if (conversation.isDemo !== true &&
        !isOpen(await openUntilInTx(tx, conversation.organizationId, conversation.doctorId))) {
      throw new DomainError('PERMISSION_DENIED', CHAT_CLOSED, correlationId);
    }
    if (isBlocked(conversation)) throw new DomainError('PERMISSION_DENIED', CHAT_BLOCKED, correlationId);

    const senderName = side === 'doctor' ? conversation.doctorName : conversation.organizationName;
    const sentAt = Timestamp.now();
    const messageId = stageMessage(tx, conversationId, { senderId: uid, senderSide: side, senderName, text, at: sentAt });

    const counterpartId = side === 'doctor' ? conversation.organizationId : conversation.doctorId;
    if (conversation.isDemo === true && isDemoId(counterpartId)) {
      // Sample threads answer straight away so a reviewer sees a live exchange.
      const reply = demoReplyFor(other(side), Number(conversation.messageCount ?? 0));
      const replyAt = Timestamp.fromMillis(sentAt.toMillis() + 1500);
      stageMessage(tx, conversationId, {
        senderId: counterpartId,
        senderSide: other(side),
        senderName: side === 'doctor' ? conversation.organizationName : conversation.doctorName,
        text: reply,
        isDemo: true,
        at: replyAt,
      });
    } else {
      enqueueNotification(tx, {
        dedupeKey: `chat_${messageId}`,
        eventType: 'chat.message',
        ...(side === 'doctor' ? { targetOrganizationId: conversation.organizationId } : { targetUserId: conversation.doctorId }),
        title: senderName,
        body: text.length > 120 ? `${text.slice(0, 117)}…` : text,
        payload: { conversationId },
      });
    }
    return { success: true, messageId };
  });
}, { requireConsent: true, rateLimit: { limit: 120, windowSeconds: 3600 } });

// ── Block ─────────────────────────────────────────────────

/**
 * Either side can block the thread (store UGC rule: users must be able to block
 * abusive users). While either side has it blocked nobody can send; only the
 * side that blocked can unblock its own block.
 */
export const CHAT_BLOCKED = 'This chat is blocked';
export const isBlocked = (conversation: DocumentData): boolean =>
  conversation.blockedBy?.doctor === true || conversation.blockedBy?.organization === true;

const BlockSchema = z.object({
  conversationId: z.string().min(3).max(300),
  blocked: z.boolean(),
  ...CorrelationField,
}).strict();

export const setConversationBlock = domainCall('setConversationBlock', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const { conversationId, blocked } = parseOrThrow(BlockSchema, request.data, correlationId, 'Invalid request');
  const ref = conversationRef(conversationId);
  return db().runTransaction(async tx => {
    const conversation = (await tx.get(ref)).data();
    if (!conversation) throw new DomainError('RESOURCE_NOT_FOUND', 'Conversation not found', correlationId);
    const side = await sideOfInTx(tx, uid, conversation);
    if (!side) throw new DomainError('PERMISSION_DENIED', 'You are not part of this conversation', correlationId);
    tx.update(ref, { [`blockedBy.${side}`]: blocked, updatedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: uid, actorRole: side === 'doctor' ? 'doctor' : 'hospital_staff',
      action: blocked ? 'CHAT_BLOCKED' : 'CHAT_UNBLOCKED', targetType: 'conversations', targetId: conversationId,
      reasonCode: 'USER_SAFETY', correlationId, result: 'SUCCESS',
    });
    return { success: true, conversationId, blocked };
  });
}, { rateLimit: { limit: 60, windowSeconds: 3600 } });

// ── Read receipts ─────────────────────────────────────────

const ReadSchema = z.object({ conversationId: z.string().min(3).max(300), ...CorrelationField }).strict();

export const markConversationRead = domainCall('markConversationRead', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const { conversationId } = parseOrThrow(ReadSchema, request.data, correlationId, 'Invalid request');
  const ref = conversationRef(conversationId);
  await db().runTransaction(async tx => {
    const conversation = (await tx.get(ref)).data();
    if (!conversation) throw new DomainError('RESOURCE_NOT_FOUND', 'Conversation not found', correlationId);
    const side = await sideOfInTx(tx, uid, conversation);
    if (!side) throw new DomainError('PERMISSION_DENIED', 'You are not part of this conversation', correlationId);
    if ((conversation.unread?.[side] ?? 0) !== 0) tx.update(ref, { [`unread.${side}`]: 0 });
  });
  return { success: true };
}, { rateLimit: { limit: 600, windowSeconds: 3600 } });

// ── Chat window ───────────────────────────────────────────

/**
 * Keeps each thread's openUntil in step with the pair's bookings, so the app
 * can show a closed thread as read-only. A newly confirmed booking opens the
 * thread for both sides. Sending is still checked against the bookings.
 */
export const syncChatWindow = onDocumentWritten('assignments/{assignmentId}', async event => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  const asg = after ?? before;
  if (!asg?.organizationId || !asg?.doctorId || before?.status === after?.status) return;
  const ref = conversationRef(conversationIdOf(asg.organizationId, asg.doctorId));
  await db().runTransaction(async tx => {
    const [openUntil, existing, org, doctor] = await Promise.all([
      openUntilInTx(tx, asg.organizationId, asg.doctorId),
      tx.get(ref),
      tx.get(db().collection('organizations').doc(asg.organizationId)),
      tx.get(db().collection('doctors').doc(asg.doctorId)),
    ]);
    if (existing.exists) {
      if (existing.data()!.openUntil !== openUntil) tx.update(ref, { openUntil });
    } else if (after?.status === 'confirmed' && isOpen(openUntil)) {
      tx.create(ref, { openUntil, ...newConversation({
        organizationId: asg.organizationId,
        organizationName: subjectNameOf(org.data()) ?? 'Hospital',
        doctorId: asg.doctorId,
        doctorName: doctorNameOf(doctor.data()),
        dutyId: asg.dutyId ?? null,
        dutyTitle: [asg.specialtyName, asg.facilityName].filter(Boolean).join(' · ') || 'Duty',
      }) });
    }
  });
});
