/** Direct messages, read state, replies, reactions, group admin, documents, forwarding, search, pins and deletion. */
import { CONSENT, HOUR, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn } from './helpers/emulator';
import {
  addChannelMember, createChannel, deleteChannelMessage, joinChannel, listChannelReports, moderateChannelReport, reportChannelMessage,
  sendChannelMessage, setMemberRole, updateChannel,
} from '../src/channels/channelFunctions';
import { blockUser, sendDirectMessage, startDirectThread, unblockUser } from '../src/channels/directFunctions';
import {
  MAX_PUSH_RECIPIENTS, fanOutMessage, forwardMessage, markChannelRead, muteChannel, pinMessage, reactToMessage, searchChannelMessages,
} from '../src/channels/messageFunctions';
import { applyReaction, directThreadId, messageKeywords, previewOf, safeFileName, withinDeleteWindow } from '../src/channels/messageRules';
import { deliverOutboxEvent } from '../src/notifications/outboxWorker';

jest.setTimeout(90_000);

/**
 * An in-memory bucket: the Admin Storage SDK loads its HTTP client with a dynamic
 * import that Jest's runtime refuses. The real Storage rules are tested in
 * channel_storage_rules.emulator.test.ts.
 */
const mockFiles = new Map<string, { contentType: string; size: number }>();
jest.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({
      file: (path: string) => ({
        path,
        exists: async () => [mockFiles.has(path)],
        getMetadata: async () => [mockFiles.get(path) ?? {}],
        copy: async (to: { path: string }) => { mockFiles.set(to.path, mockFiles.get(path)!); },
      }),
    }),
  }),
}));
const upload = (path: string, contentType = 'application/pdf', size = 20) => { mockFiles.set(path, { contentType, size }); };

const db = () => adminDb();
const flag = (key: string, enabled = true) => db().doc(`featureFlags/${key}`).set({ enabled });
const staffToken = () => ({ isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });

describe('message rules', () => {
  test('one reaction per person', () => {
    expect(applyReaction(undefined, 'a', '👍')).toEqual({ '👍': ['a'] });
    expect(applyReaction({ '👍': ['a', 'b'] }, 'a', '🙏')).toEqual({ '👍': ['b'], '🙏': ['a'] });
    expect(applyReaction({ '👍': ['a'] }, 'a', '👍')).toEqual({ '👍': ['a'] });
    expect(applyReaction({ '👍': ['a'], '🙏': ['b'] }, 'a', null)).toEqual({ '🙏': ['b'] });
  });

  test('thread ids, previews, keywords, file names and the delete window', () => {
    expect(directThreadId('zed', 'amy')).toBe(directThreadId('amy', 'zed'));
    expect(previewOf({ type: 'text', text: 'x'.repeat(200) })).toHaveLength(120);
    expect(previewOf({ type: 'document', media: { fileName: 'ecg.pdf' } })).toBe('📄 ecg.pdf');
    expect(previewOf({ type: 'text', text: 'secret', deleted: true })).toBe('Message removed');
    expect(messageKeywords('Dengue shock in the ICU, dengue again')).toEqual(['dengue', 'shock', 'icu', 'again']);
    expect(safeFileName('../../etc/pass<w>d report.pdf')).toBe('passwd report.pdf');
    expect(safeFileName('')).toBe('Document.pdf');
    const now = Date.now();
    expect(withinDeleteWindow(now - 59 * 60000, 60, now)).toBe(true);
    expect(withinDeleteWindow(now - 61 * 60000, 60, now)).toBe(false);
    expect(withinDeleteWindow(null, 60, now)).toBe(false);
  });
});

describeWithEmulator('chat parity', () => {
  let channelId: string;
  const send = async (uid: string, text: string, extra: Record<string, unknown> = {}) =>
    (await call<{ messageId: string }>(sendChannelMessage, uid, { channelId, text, ...extra })).messageId;
  const messageOf = async (id: string) => (await db().doc(`channels/${channelId}/messages/${id}`).get()).data()!;
  const thread = async (a = 'doc1', b = 'doc2') => (await call<{ threadId: string }>(startDirectThread, a, { doctorId: b })).threadId;
  const pushes = async () => (await db().collection('notificationOutbox').get()).docs.map(d => d.data())
    .filter(d => /^chat\.(channel|direct)_message$/.test(d.eventType));

  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    mockFiles.clear();
    for (const uid of ['doc1', 'doc2', 'doc3', 'owner1']) {
      await db().doc(`users/${uid}`).set(CONSENT);
      await db().doc(`doctors/${uid}`).set({ fullName: `Dr. ${uid}`, isVerified: true, primarySpecialty: 'Medicine' });
    }
    await db().doc('users/newbie').set(CONSENT);
    await db().doc('doctors/newbie').set({ fullName: 'Dr. New', isVerified: false });
    await flag('channels_enabled');
    channelId = (await call<{ channelId: string }>(createChannel, 'owner1', { name: 'Medicine Rounds' })).channelId;
    await call(joinChannel, 'doc1', { channelId });
    await call(joinChannel, 'doc2', { channelId });
  });

  describe('direct messages and blocks', () => {
    test('two verified doctors share one thread; others are refused', async () => {
      const threadId = await thread('doc1', 'doc2');
      expect(await call(startDirectThread, 'doc2', { doctorId: 'doc1' })).toMatchObject({ threadId, created: false });
      expect((await db().doc(`directThreads/${threadId}`).get()).data()).toMatchObject({ participants: ['doc1', 'doc2'], names: { doc1: 'Dr. doc1' } });
      await expectDomainError(call(startDirectThread, 'doc1', { doctorId: 'doc1' }), 'VALIDATION_FAILED');
      await expectDomainError(call(startDirectThread, 'doc1', { doctorId: 'newbie' }), 'RESOURCE_NOT_FOUND');
      await expectDomainError(call(startDirectThread, 'newbie', { doctorId: 'doc1' }), 'DOCTOR_NOT_VERIFIED');
      await call(sendDirectMessage, 'doc1', { threadId, text: 'Hello' });
      await expectDomainError(call(sendDirectMessage, 'doc3', { threadId, text: 'Let me in' }), 'RESOURCE_NOT_FOUND');
      await flag('channels_enabled', false);
      await expectDomainError(call(sendDirectMessage, 'doc1', { threadId, text: 'Off' }), 'FEATURE_DISABLED');
      await expectDomainError(call(startDirectThread, 'doc1', { doctorId: 'doc3' }), 'FEATURE_DISABLED');
    });

    test('a direct message has the same shape as a channel message', async () => {
      const threadId = await thread();
      const { messageId } = await call<{ messageId: string }>(sendDirectMessage, 'doc1', { threadId, text: 'Case question' });
      const dm = (await db().doc(`directThreads/${threadId}/messages/${messageId}`).get()).data()!;
      const group = await messageOf(await send('doc1', 'Case question'));
      const keys = (m: Record<string, unknown>) => Object.keys(m).filter(k => k !== 'threadId' && k !== 'channelId').sort();
      expect(keys(dm)).toEqual(keys(group));
      expect((await db().doc(`directThreads/${threadId}`).get()).data()).toMatchObject({ messageCount: 1, lastMessagePreview: 'Case question', lastSenderId: 'doc1' });
    });

    test('a block stops messages, reactions, new threads and forwards, in both directions, until it is lifted', async () => {
      const threadId = await thread();
      const { messageId } = await call<{ messageId: string }>(sendDirectMessage, 'doc1', { threadId, text: 'Hi' });
      await call(blockUser, 'doc2', { userId: 'doc1' });
      for (const uid of ['doc1', 'doc2']) {
        await expectDomainError(call(sendDirectMessage, uid, { threadId, text: 'x' }), 'PERMISSION_DENIED');
        await expectDomainError(call(reactToMessage, uid, { threadId, messageId, emoji: '👍' }), 'PERMISSION_DENIED');
      }
      await expectDomainError(call(startDirectThread, 'doc1', { doctorId: 'doc2' }), 'PERMISSION_DENIED');
      await expectDomainError(call(forwardMessage, 'doc1', { source: { threadId, messageId }, targets: [{ threadId }] }), 'PERMISSION_DENIED');
      expect((await db().doc('userBlocks/doc2').get()).data()!.blocked).toEqual(['doc1']);
      expect((await db().doc('userBlocks/doc1').get()).exists).toBe(false);
      await expectDomainError(call(blockUser, 'doc2', { userId: 'doc2' }), 'VALIDATION_FAILED');
      await flag('channels_enabled', false); // unblocking never depends on the module
      await call(unblockUser, 'doc2', { userId: 'doc1' });
      await flag('channels_enabled');
      await call(sendDirectMessage, 'doc1', { threadId, text: 'Thanks' });
    });

    test('a reported direct message reaches moderators, who can remove but not ban', async () => {
      const threadId = await thread();
      const { messageId } = await call<{ messageId: string }>(sendDirectMessage, 'doc1', { threadId, text: 'Abusive text' });
      await expectDomainError(call(reportChannelMessage, 'doc3', { threadId, messageId, reason: 'abuse' }), 'PERMISSION_DENIED');
      const { reportId } = await call<{ reportId: string }>(reportChannelMessage, 'doc2', { threadId, messageId, reason: 'abuse' });
      const { reports } = await call<{ reports: { channelName: string; messageText: string }[] }>(listChannelReports, 'admin1', {}, staffToken());
      expect(reports[0]).toMatchObject({ channelName: 'Direct message', messageText: 'Abusive text' });
      await expectDomainError(call(moderateChannelReport, 'admin1', { reportId, action: 'remove_and_ban_sender' }, staffToken()), 'VALIDATION_FAILED');
      await call(moderateChannelReport, 'admin1', { reportId, action: 'remove_message' }, staffToken());
      expect((await db().doc(`directThreads/${threadId}/messages/${messageId}`).get()).data()).toMatchObject({ deleted: true, text: '', keywords: [] });
      expect((await db().doc(`directThreads/${threadId}`).get()).data()!.lastMessagePreview).toBe('Message removed');
    });
  });

  describe('unread, push and mute', () => {
    test('read state follows messages; the sender has read their own; new members start at zero', async () => {
      await send('doc1', 'One');
      await send('doc1', 'Two');
      const member = async (uid: string) => (await db().doc(`channels/${channelId}/members/${uid}`).get()).data()!;
      expect((await db().doc(`channels/${channelId}`).get()).data()!.messageCount).toBe(2);
      expect((await member('doc1')).lastReadCount).toBe(2);
      expect((await member('doc2')).lastReadCount).toBe(0);
      await call(markChannelRead, 'doc2', { channelId });
      expect(await member('doc2')).toMatchObject({ lastReadCount: 2, role: 'member' });
      await call(joinChannel, 'doc3', { channelId });
      expect((await member('doc3')).lastReadCount).toBe(2);
      await expectDomainError(call(markChannelRead, 'newbie', { channelId }), 'PERMISSION_DENIED');
      await expectDomainError(call(markChannelRead, 'doc1', {}), 'VALIDATION_FAILED');
      const threadId = await thread();
      await expectDomainError(call(markChannelRead, 'doc3', { threadId }), 'RESOURCE_NOT_FOUND');
      await expectDomainError(call(markChannelRead, 'doc1', { threadId, channelId }), 'VALIDATION_FAILED');
    });

    test('pushes go once to members who have not muted, never to the sender, and skip the inbox', async () => {
      await call(muteChannel, 'doc2', { channelId, mutedUntil: isoIn(8 * HOUR) });
      const messageId = await send('doc1', 'Round at 8');
      expect(await fanOutMessage({ channelId }, messageId)).toBe(1);
      expect(await fanOutMessage({ channelId }, messageId)).toBe(0); // repeated trigger
      const [push] = await pushes();
      expect(push).toMatchObject({ targetUserId: 'owner1', title: 'Medicine Rounds', body: 'Dr. doc1: Round at 8', pushOnly: true, payload: { channelId } });
      const outbox = await db().collection('notificationOutbox').where('eventType', '==', 'chat.channel_message').get();
      expect(await deliverOutboxEvent(outbox.docs[0].ref)).toBe('delivered');
      expect((await db().collection('inboxNotifications').get()).empty).toBe(true);
      await call(muteChannel, 'doc2', { channelId, mutedUntil: null });
      expect(await fanOutMessage({ channelId }, await send('doc1', 'Again'))).toBe(2);
    });

    test('muting does not stop posting; a moderation mute does', async () => {
      await call(muteChannel, 'doc1', { channelId, mutedUntil: isoIn(HOUR) });
      await send('doc1', 'Still here');
      await db().doc(`channels/${channelId}/members/doc1`).update({ postingMutedUntil: isoIn(HOUR) });
      await expectDomainError(call(sendChannelMessage, 'doc1', { channelId, text: 'x' }), 'PERMISSION_DENIED');
    });

    test('direct messages push to the other doctor unless muted or blocked; the mute stays private', async () => {
      const threadId = await thread();
      const dm = async () => (await call<{ messageId: string }>(sendDirectMessage, 'doc1', { threadId, text: 'Ping' })).messageId;
      expect(await fanOutMessage({ threadId }, await dm())).toBe(1);
      expect((await pushes())[0]).toMatchObject({ targetUserId: 'doc2', title: 'Dr. doc1', body: 'Ping' });
      const before = await dm();
      await call(muteChannel, 'doc2', { threadId, mutedUntil: isoIn(HOUR) });
      expect(await fanOutMessage({ threadId }, before)).toBe(0);
      expect((await db().doc(`directThreads/${threadId}/members/doc2`).get()).data()!.mutedUntil).toBeUndefined();
      await call(muteChannel, 'doc2', { threadId, mutedUntil: null });
      const late = await dm();
      await call(blockUser, 'doc2', { userId: 'doc1' });
      expect(await fanOutMessage({ threadId }, late)).toBe(0);
    });

    test('in a very large channel only members active in the last week are told', async () => {
      await db().doc(`channels/${channelId}`).update({ memberCount: MAX_PUSH_RECIPIENTS + 1 });
      await db().doc(`channels/${channelId}/members/doc2`).update({ lastReadAtMs: Date.now() - 8 * 24 * HOUR });
      const messageId = await send('doc1', 'Big room');
      await fanOutMessage({ channelId }, messageId);
      expect((await pushes()).map(p => p.targetUserId)).toEqual(['owner1']);
    });
  });

  describe('replies and reactions', () => {
    test('a reply carries the stored name and preview, not what the client claims', async () => {
      const first = await send('doc1', 'Original question');
      const reply = await send('doc2', 'Answer', { replyTo: { messageId: first, senderName: 'Fake', preview: 'Fake text' } });
      expect((await messageOf(reply)).replyTo).toEqual({ messageId: first, senderName: 'Dr. doc1', preview: 'Original question' });
      await expectDomainError(call(sendChannelMessage, 'doc2', { channelId, text: 'x', replyTo: { messageId: 'missing' } }), 'RESOURCE_NOT_FOUND');
      await call(deleteChannelMessage, 'doc1', { channelId, messageId: first });
      await expectDomainError(call(sendChannelMessage, 'doc2', { channelId, text: 'x', replyTo: { messageId: first } }), 'RESOURCE_NOT_FOUND');
    });

    test('reactions: one per person from a fixed set, members only', async () => {
      const id = await send('doc1', 'Good outcome');
      await call(reactToMessage, 'doc2', { channelId, messageId: id, emoji: '👍' });
      await call(reactToMessage, 'owner1', { channelId, messageId: id, emoji: '👍' });
      await call(reactToMessage, 'doc2', { channelId, messageId: id, emoji: '🙏' });
      expect((await messageOf(id)).reactions).toEqual({ '👍': ['owner1'], '🙏': ['doc2'] });
      await call(reactToMessage, 'doc2', { channelId, messageId: id, emoji: null });
      expect((await messageOf(id)).reactions).toEqual({ '👍': ['owner1'] });
      await expectDomainError(call(reactToMessage, 'doc2', { channelId, messageId: id, emoji: '💣' }), 'VALIDATION_FAILED');
      await expectDomainError(call(reactToMessage, 'doc3', { channelId, messageId: id, emoji: '👍' }), 'PERMISSION_DENIED');
    });
  });

  describe('group admin', () => {
    test('only the owner changes roles; moderators then moderate', async () => {
      await expectDomainError(call(setMemberRole, 'doc1', { channelId, memberUid: 'doc2', role: 'moderator' }), 'PERMISSION_DENIED');
      await call(setMemberRole, 'owner1', { channelId, memberUid: 'doc1', role: 'moderator' });
      expect((await db().doc(`channelMemberships/doc1_${channelId}`).get()).data()!.role).toBe('moderator');
      await expectDomainError(call(setMemberRole, 'doc1', { channelId, memberUid: 'doc2', role: 'moderator' }), 'PERMISSION_DENIED');
      await expectDomainError(call(setMemberRole, 'owner1', { channelId, memberUid: 'owner1', role: 'member' }), 'INVALID_STATE_TRANSITION');
      await call(updateChannel, 'doc1', { channelId, description: 'Daily cases' });
      await call(setMemberRole, 'owner1', { channelId, memberUid: 'doc1', role: 'member' });
      await expectDomainError(call(updateChannel, 'doc1', { channelId, description: 'x' }), 'PERMISSION_DENIED');
    });

    test('adding needs a shared direct thread, no block and no ban', async () => {
      await expectDomainError(call(addChannelMember, 'doc1', { channelId, doctorId: 'doc3' }), 'PERMISSION_DENIED');
      await expectDomainError(call(addChannelMember, 'owner1', { channelId, doctorId: 'doc3' }), 'PERMISSION_DENIED');
      await thread('owner1', 'doc3');
      await call(blockUser, 'doc3', { userId: 'owner1' });
      await expectDomainError(call(addChannelMember, 'owner1', { channelId, doctorId: 'doc3' }), 'PERMISSION_DENIED');
      await call(unblockUser, 'doc3', { userId: 'owner1' });
      await db().doc(`channels/${channelId}/bans/doc3`).set({ bannedBy: 'owner1' });
      await expectDomainError(call(addChannelMember, 'owner1', { channelId, doctorId: 'doc3' }), 'PERMISSION_DENIED');
      await db().doc(`channels/${channelId}/bans/doc3`).delete();
      await call(addChannelMember, 'owner1', { channelId, doctorId: 'doc3' });
      await call(addChannelMember, 'owner1', { channelId, doctorId: 'doc3' });
      expect((await db().doc(`channels/${channelId}`).get()).data()!.memberCount).toBe(4);
      await send('doc3', 'Hello all');
    });

    test('editing refreshes the search keywords and checks the photo', async () => {
      await call(updateChannel, 'owner1', { channelId, name: 'Cardiology Rounds', tags: ['Heart Failure'] });
      expect((await db().doc(`channels/${channelId}`).get()).data()).toMatchObject({ name: 'Cardiology Rounds', tags: ['heart failure'] });
      expect((await db().doc(`channels/${channelId}`).get()).data()!.keywords).toEqual(expect.arrayContaining(['cardiology', 'heart']));
      await expectDomainError(call(updateChannel, 'owner1', { channelId, photoPath: 'channels/other/meta/p.jpg' }), 'FILE_NOT_ALLOWED');
      await expectDomainError(call(updateChannel, 'owner1', { channelId, photoPath: `channels/${channelId}/meta/missing.jpg` }), 'FILE_NOT_ALLOWED');
      upload(`channels/${channelId}/meta/p.jpg`, 'image/jpeg');
      await call(updateChannel, 'owner1', { channelId, photoPath: `channels/${channelId}/meta/p.jpg` });
      expect((await db().doc(`channels/${channelId}`).get()).data()!.photoPath).toContain('/meta/p.jpg');
    });
  });

  describe('documents and forwarding', () => {
    test('a PDF up to 10 MB from the sender\'s own folder, behind the media switch', async () => {
      const path = `channels/${channelId}/doc1/report.pdf`;
      upload(path);
      const data = { channelId, type: 'document', mediaPath: path, fileName: '../Discharge summary.pdf' };
      await expectDomainError(call(sendChannelMessage, 'doc1', data), 'FEATURE_DISABLED');
      await flag('channels_media_enabled');
      const { messageId } = await call<{ messageId: string }>(sendChannelMessage, 'doc1', data);
      expect(await messageOf(messageId)).toMatchObject({ type: 'document', media: { fileName: 'Discharge summary.pdf', contentType: 'application/pdf' } });
      await expectDomainError(call(sendChannelMessage, 'doc2', data), 'FILE_NOT_ALLOWED');
      upload(`channels/${channelId}/doc1/page.html`, 'text/html');
      await expectDomainError(call(sendChannelMessage, 'doc1', { ...data, mediaPath: `channels/${channelId}/doc1/page.html` }), 'FILE_NOT_ALLOWED');
      upload(`channels/${channelId}/doc1/big.pdf`, 'application/pdf', 10 * 1024 * 1024 + 1);
      await expectDomainError(call(sendChannelMessage, 'doc1', { ...data, mediaPath: `channels/${channelId}/doc1/big.pdf` }), 'FILE_NOT_ALLOWED');
    });

    test('forwarding marks the message, copies its file, and reaches at most five chats the sender belongs to', async () => {
      await flag('channels_media_enabled');
      const path = `channels/${channelId}/doc1/ecg.pdf`;
      upload(path);
      const { messageId } = await call<{ messageId: string }>(sendChannelMessage, 'doc1', { channelId, type: 'document', mediaPath: path, fileName: 'ecg.pdf' });
      const threadId = await thread('doc2', 'doc3');
      const result = await call<{ forwarded: number; messageIds: string[] }>(forwardMessage, 'doc2', {
        source: { channelId, messageId }, targets: [{ threadId }, { threadId }],
      });
      expect(result.forwarded).toBe(1); // duplicate targets collapse
      const copy = (await db().doc(`directThreads/${threadId}/messages/${result.messageIds[0]}`).get()).data()!;
      expect(copy).toMatchObject({ forwarded: true, senderId: 'doc2', type: 'document', replyTo: null });
      expect(copy.media.path).toMatch(new RegExp(`^directThreads/${threadId}/doc2/.+\\.pdf$`));
      expect(mockFiles.has(copy.media.path)).toBe(true);
      expect(JSON.stringify(copy)).not.toContain(channelId); // does not say where it came from

      await expectDomainError(call(forwardMessage, 'doc3', { source: { channelId, messageId }, targets: [{ threadId }] }), 'PERMISSION_DENIED');
      const other = (await call<{ channelId: string }>(createChannel, 'doc3', { name: 'Not mine' })).channelId;
      const before = (await db().collection(`directThreads/${threadId}/messages`).get()).size;
      await expectDomainError(call(forwardMessage, 'doc2', { source: { channelId, messageId }, targets: [{ threadId }, { channelId: other }] }), 'PERMISSION_DENIED');
      expect((await db().collection(`directThreads/${threadId}/messages`).get()).size).toBe(before); // nothing partly sent
      await expectDomainError(call(forwardMessage, 'doc2', {
        source: { channelId, messageId }, targets: Array.from({ length: 6 }, (_, i) => ({ channelId: `c${i}` })),
      }), 'VALIDATION_FAILED');
    });

    test('a removed message cannot be forwarded', async () => {
      const id = await send('doc1', 'Oops');
      await call(deleteChannelMessage, 'doc1', { channelId, messageId: id });
      await expectDomainError(call(forwardMessage, 'doc2', { source: { channelId, messageId: id }, targets: [{ channelId }] }), 'RESOURCE_NOT_FOUND');
    });
  });

  describe('search, pins and deletion', () => {
    test('search finds the newest matches, without removed or hidden messages, for members only', async () => {
      const a = await send('doc1', 'Dengue shock protocol');
      const b = await send('doc2', 'Dengue counts today');
      const hidden = await send('doc2', 'Dengue duplicate');
      const removed = await send('doc1', 'Dengue wrong dose');
      await call(deleteChannelMessage, 'doc1', { channelId, messageId: removed });
      await call(deleteChannelMessage, 'doc1', { channelId, messageId: hidden, forEveryone: false });
      const find = async (uid: string, query: string) =>
        (await call<{ messages: { messageId: string }[] }>(searchChannelMessages, uid, { channelId, query })).messages.map(m => m.messageId);
      expect(await find('doc1', 'dengue')).toEqual([b, a]);
      expect(await find('doc2', 'dengue')).toEqual([hidden, b, a]);
      expect(await find('doc1', 'SHOCK the')).toEqual([a]);
      expect(await find('doc1', 'of to')).toEqual([]);
      await expectDomainError(call(searchChannelMessages, 'doc3', { channelId, query: 'dengue' }), 'PERMISSION_DENIED');
    });

    test('up to three pins by the owner or a moderator; removing a message unpins it', async () => {
      const ids: string[] = [];
      for (const n of [1, 2, 3, 4]) ids.push(await send('doc1', `Note ${n}`));
      await expectDomainError(call(pinMessage, 'doc1', { channelId, messageId: ids[0] }), 'PERMISSION_DENIED');
      for (const id of ids.slice(0, 3)) await call(pinMessage, 'owner1', { channelId, messageId: id });
      await expectDomainError(call(pinMessage, 'owner1', { channelId, messageId: ids[3] }), 'VALIDATION_FAILED');
      await call(deleteChannelMessage, 'owner1', { channelId, messageId: ids[0] });
      expect((await db().doc(`channels/${channelId}`).get()).data()!.pinnedMessageIds).toEqual([ids[1], ids[2]]);
      await call(pinMessage, 'owner1', { channelId, messageId: ids[1], pinned: false });
      expect((await db().doc(`channels/${channelId}`).get()).data()!.pinnedMessageIds).toEqual([ids[2]]);
    });

    test('delete for everyone: the sender inside the window, moderators any time; for me: anyone', async () => {
      const id = await send('doc1', 'Wrong chat');
      await expectDomainError(call(deleteChannelMessage, 'doc2', { channelId, messageId: id, forEveryone: true }), 'PERMISSION_DENIED');
      await call(deleteChannelMessage, 'doc2', { channelId, messageId: id, forEveryone: false });
      expect(await messageOf(id)).toMatchObject({ deleted: false, deletedFor: ['doc2'], text: 'Wrong chat' });

      await db().doc(`channels/${channelId}/messages/${id}`).update({ createdAtMs: Date.now() - 61 * 60000 });
      await expectDomainError(call(deleteChannelMessage, 'doc1', { channelId, messageId: id, forEveryone: true }), 'INVALID_STATE_TRANSITION');
      await db().doc('configuration/channel_policy').set({ deleteForEveryoneMinutes: 120 });
      await call(deleteChannelMessage, 'doc1', { channelId, messageId: id, forEveryone: true });
      expect(await messageOf(id)).toMatchObject({ deleted: true, text: '', keywords: [] });

      const old = await send('doc1', 'Old message');
      await db().doc(`channels/${channelId}/messages/${old}`).update({ createdAtMs: Date.now() - 900 * 60000 });
      await call(deleteChannelMessage, 'owner1', { channelId, messageId: old, forEveryone: true });
      expect((await db().doc(`channels/${channelId}`).get()).data()!.lastMessagePreview).toBe('Message removed');

      const threadId = await thread();
      const { messageId } = await call<{ messageId: string }>(sendDirectMessage, 'doc1', { threadId, text: 'Private' });
      await expectDomainError(call(deleteChannelMessage, 'doc2', { threadId, messageId, forEveryone: true }), 'PERMISSION_DENIED');
      await call(deleteChannelMessage, 'doc1', { threadId, messageId, forEveryone: true });
      expect((await db().doc(`directThreads/${threadId}/messages/${messageId}`).get()).data()!.deleted).toBe(true);
    });
  });
});
