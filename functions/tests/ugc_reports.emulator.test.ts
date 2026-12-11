/**
 * Store UGC controls (docs/store-compliance/AUDIT-2026-12-11.md B3): report a duty-chat
 * message or a review, block a chat, and staff remove the content or suspend its author.
 * Run with: npm run test:emulator
 */
import {
  CONSENT, HOUR, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn,
} from './helpers/emulator';
import { sendChatMessage, setConversationBlock, startConversation } from '../src/chat/chatFunctions';
import { submitModerationReport } from '../src/moderation/reportFunctions';
import { submitModerationAction } from '../src/admin/adminFunctions';

jest.setTimeout(60_000);

const db = () => adminDb();
const supportToken = () => ({ isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });

describeWithEmulator('UGC reports and chat blocking', () => {
  let conversationId: string;

  beforeEach(async () => {
    await clearFirestore();
    await db().doc('organizations/o1').set({ displayName: 'City Care', verificationState: 'approved' });
    await db().doc('organizations/o1/members/staff1').set({ userId: 'staff1', role: 'recruiter', status: 'active' });
    await db().doc('doctors/doc1').set({ fullName: 'Asha Rao' });
    await db().doc('duties/d1').set({ organizationId: 'o1', status: 'published', specialtyName: 'ICU', department: 'Ward' });
    await db().doc('assignments/a1').set({
      organizationId: 'o1', doctorId: 'doc1', dutyId: 'd1', status: 'confirmed',
      termsSnapshot: { startAt: isoIn(8 * HOUR), endAt: isoIn(16 * HOUR) },
    });
    await Promise.all(['doc1', 'staff1', 'stranger'].map(uid => db().doc(`users/${uid}`).set(CONSENT, { merge: true })));
    ({ conversationId } = await call<{ conversationId: string }>(startConversation, 'doc1', { dutyId: 'd1' }));
  });

  test('a chat message is reported with a copy of its text, and only by the other side', async () => {
    const { messageId } = await call<{ messageId: string }>(sendChatMessage, 'staff1', { conversationId, text: 'abusive words' });

    await expectDomainError(call(submitModerationReport, 'stranger',
      { targetType: 'message', targetId: messageId, conversationId, reason: 'Abusive or harassing' }), 'PERMISSION_DENIED');
    await expectDomainError(call(submitModerationReport, 'staff1',
      { targetType: 'message', targetId: messageId, conversationId, reason: 'Abusive or harassing' }), 'VALIDATION_FAILED');
    await expectDomainError(call(submitModerationReport, 'doc1',
      { targetType: 'message', targetId: messageId, reason: 'Abusive or harassing' }), 'VALIDATION_FAILED');

    const { reportId } = await call<{ reportId: string }>(submitModerationReport, 'doc1',
      { targetType: 'message', targetId: messageId, conversationId, reason: 'Abusive or harassing' });
    expect((await db().doc(`moderationReports/${reportId}`).get()).data()).toMatchObject({
      targetType: 'message', conversationId, subjectUserId: 'staff1', contentSnapshot: 'abusive words', status: 'open',
    });

    // Staff remove it: both sides see the removal, including the thread preview.
    await expectDomainError(call(submitModerationAction, 'support1',
      { reportId, action: 'hide_duty', reasonCode: 'ABUSE' }, supportToken()), 'VALIDATION_FAILED');
    await call(submitModerationAction, 'support1', { reportId, action: 'remove_content', reasonCode: 'ABUSE' }, supportToken());
    const message = (await db().doc(`conversations/${conversationId}/messages/${messageId}`).get()).data()!;
    expect(message).toMatchObject({ removedByModeration: true });
    expect(message.text).not.toContain('abusive');
    expect((await db().doc(`conversations/${conversationId}`).get()).data()!.lastMessage.text).not.toContain('abusive');
  });

  test('suspending from a content report suspends the author, not the content id', async () => {
    const { messageId } = await call<{ messageId: string }>(sendChatMessage, 'staff1', { conversationId, text: 'threat' });
    const { reportId } = await call<{ reportId: string }>(submitModerationReport, 'doc1',
      { targetType: 'message', targetId: messageId, conversationId, reason: 'Abusive or harassing' });
    await call(submitModerationAction, 'support1', { reportId, action: 'suspend_user', reasonCode: 'ABUSE' }, supportToken());
    expect((await db().doc('users/staff1').get()).data()?.status).toBe('suspended');
  });

  test('a review comment is reported and removed; the rating stays', async () => {
    await db().doc('feedback/a1_organization').set({
      authorId: 'doc1', targetId: 'o1', targetType: 'organization', rating: 1, comment: 'slur', reviewerName: 'Asha Rao',
    });
    await expectDomainError(call(submitModerationReport, 'doc1',
      { targetType: 'review', targetId: 'a1_organization', reason: 'Spam or scam' }), 'VALIDATION_FAILED');
    const { reportId } = await call<{ reportId: string }>(submitModerationReport, 'staff1',
      { targetType: 'review', targetId: 'a1_organization', reason: 'Abusive or harassing' });
    expect((await db().doc(`moderationReports/${reportId}`).get()).data())
      .toMatchObject({ subjectUserId: 'doc1', contentSnapshot: 'slur' });

    await call(submitModerationAction, 'support1', { reportId, action: 'remove_content', reasonCode: 'ABUSE' }, supportToken());
    expect((await db().doc('feedback/a1_organization').get()).data()).toMatchObject({ comment: '', commentRemoved: true, rating: 1 });
  });

  test('a blocked chat stops both sides sending until the blocker unblocks', async () => {
    await expectDomainError(call(setConversationBlock, 'stranger', { conversationId, blocked: true }), 'PERMISSION_DENIED');
    await call(setConversationBlock, 'doc1', { conversationId, blocked: true });
    await expectDomainError(call(sendChatMessage, 'staff1', { conversationId, text: 'hello?' }), 'PERMISSION_DENIED');
    await expectDomainError(call(sendChatMessage, 'doc1', { conversationId, text: 'hello?' }), 'PERMISSION_DENIED');

    // The other side cannot lift someone else's block.
    await call(setConversationBlock, 'staff1', { conversationId, blocked: false });
    await expectDomainError(call(sendChatMessage, 'staff1', { conversationId, text: 'hello?' }), 'PERMISSION_DENIED');

    await call(setConversationBlock, 'doc1', { conversationId, blocked: false });
    await call(sendChatMessage, 'staff1', { conversationId, text: 'hello again' });
    const audit = await db().collection('auditLogs').where('action', '==', 'CHAT_BLOCKED').get();
    expect(audit.size).toBe(1);
  });
});
