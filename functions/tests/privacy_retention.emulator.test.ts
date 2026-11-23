/** Retention, export and deletion of the data the trust and safety phase added. */
import { getAuth } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';
import { CONSENT, HOUR, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn } from './helpers/emulator';
import { deleteMyAccount, exportMyData } from '../src/account/accountFunctions';
import { purgeSosLocations, purgeSosLocationsBefore } from '../src/sos/sosFunctions';
import { createChannel, joinChannel, sendChannelMessage } from '../src/channels/channelFunctions';
import { sendDirectMessage, startDirectThread } from '../src/channels/directFunctions';

jest.setTimeout(60_000);

const DAY = 24 * HOUR;
const db = () => adminDb();
const incident = (id: string, doctorId: string, status: string, closedDaysAgo: number | null) => db().doc(`sosIncidents/${id}`).set({
  doctorId, doctorName: 'Dr. Asha', doctorPhone: '+919800000001', status, trackToken: `token-${id}`, locationsPurged: false,
  locations: [{ latitude: 13, longitude: 80, atIso: isoIn(0) }], smsResults: [{ name: 'Mother', phoneLast4: '0001', sent: false }],
  timeline: [{ action: 'triggered' }], ...(closedDaysAgo === null ? {} : { closedAt: Timestamp.fromMillis(Date.now() - closedDaysAgo * DAY) }),
});

describeWithEmulator('privacy of the new data', () => {
  let uid: string;
  let channelId: string;
  let ownChannelId: string;
  let threadId: string;
  const fresh = () => ({ auth_time: Math.floor(Date.now() / 1000) });

  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    uid = (await getAuth().createUser({})).uid;
    for (const id of [uid, 'doc2']) {
      await db().doc(`users/${id}`).set(CONSENT);
      await db().doc(`doctors/${id}`).set({ fullName: id === uid ? 'Dr. Asha Menon' : 'Dr. Other', isVerified: true, primarySpecialty: 'Medicine' });
    }
    await db().doc('featureFlags/channels_enabled').set({ enabled: true });
    channelId = (await call<{ channelId: string }>(createChannel, 'doc2', { name: 'Rounds' })).channelId;
    ownChannelId = (await call<{ channelId: string }>(createChannel, uid, { name: 'Mine' })).channelId;
    await call(joinChannel, uid, { channelId });
    threadId = (await call<{ threadId: string }>(startDirectThread, uid, { doctorId: 'doc2' })).threadId;
    await call(sendChannelMessage, uid, { channelId, text: 'My channel words' });
    await call(sendDirectMessage, uid, { threadId, text: 'My private words' });
    await call(sendDirectMessage, 'doc2', { threadId, text: 'Their private words' });
  });

  test('positions and phone numbers of closed incidents are erased after the retention period', async () => {
    await incident('old', 'a', 'resolved', 91);
    await incident('recent', 'a', 'cancelled', 10);
    await incident('open', 'a', 'active', null);
    await (purgeSosLocations as unknown as { run: (e: unknown) => Promise<void> }).run({});
    const get = async (id: string) => (await db().doc(`sosIncidents/${id}`).get()).data()!;
    expect(await get('old')).toMatchObject({ locations: [], trackToken: null, doctorPhone: null, smsResults: [], locationsPurged: true, status: 'resolved', timeline: [{ action: 'triggered' }] });
    expect((await get('recent')).locations).toHaveLength(1);
    expect((await get('open')).locations).toHaveLength(1);
    expect(await purgeSosLocationsBefore(Date.now() - 90 * DAY)).toBe(0); // once only
    await db().doc('configuration/sos_policy').set({ locationRetentionDays: 5 });
    await (purgeSosLocations as unknown as { run: (e: unknown) => Promise<void> }).run({});
    expect((await get('recent')).locations).toEqual([]);
  });

  test('the export has the person\'s own messages, SOS and financing, and nobody else\'s', async () => {
    await incident('i1', uid, 'resolved', 1);
    await db().doc('financingRequests/a1').set({ borrowerUid: uid, payeeDoctorId: 'doc2', amountPaise: 500000, status: 'accepted', consentLog: [{ code: 'kfs_read' }] });
    await db().doc('financingRequests/a1/private/kfs').set({ borrowerUid: uid, aprPercent: 14 });
    await db().doc('financingRequests/a2').set({ borrowerUid: 'doc2', payeeDoctorId: uid, amountPaise: 300000, status: 'defaulted', consentLog: [{ code: 'theirs' }], lenderRef: 'LN-9' });
    await db().doc(`userBlocks/${uid}`).set({ blocked: ['x1'] });
    const out = await call<Record<string, any>>(exportMyData, uid, {});
    expect(out.messagesSent.map((m: { text: string }) => m.text).sort()).toEqual(['My channel words', 'My private words']);
    expect(out.messagesSent.map((m: { chat: string }) => m.chat).sort()).toEqual([`channels/${channelId}`, `directThreads/${threadId}`]);
    expect(out.directChats).toEqual([{ threadId, with: 'doc2' }]);
    expect(out.blockedUsers).toEqual(['x1']);
    expect(out.sosIncidents[0]).toMatchObject({ id: 'i1', status: 'resolved' });
    expect(out.financingAsBorrower[0].keyFactStatement.aprPercent).toBe(14);
    expect(out.financingAsPaidDoctor).toEqual([{ id: 'a2', amountPaise: 300000, status: 'defaulted' }]);
    const text = JSON.stringify(out);
    for (const secret of ['Their private words', 'token-i1', 'LN-9', 'theirs']) expect(text).not.toContain(secret);
  });

  test('deletion removes the person from incidents, chats and memberships, and keeps the rest for others', async () => {
    await db().doc('conversations/c1/messages/m1').set({ senderId: uid, senderSide: 'organization', senderName: 'City Care', text: 'From the hospital' });
    await incident('i1', uid, 'active', null);
    await expectDomainError(call(deleteMyAccount, uid, { confirm: 'DELETE' }, fresh()), 'INVALID_STATE_TRANSITION');
    await db().doc('sosIncidents/i1').update({ status: 'resolved', closedAt: Timestamp.now() });
    await call(deleteMyAccount, uid, { confirm: 'DELETE' }, fresh());

    expect((await db().doc('sosIncidents/i1').get()).data()).toMatchObject({ doctorName: 'Deleted user', doctorPhone: null, locations: [], trackToken: null, status: 'resolved' });
    expect((await db().doc(`directThreads/${threadId}`).get()).data()!.names[uid]).toBe('Deleted user');
    const direct = (await db().collection(`directThreads/${threadId}/messages`).get()).docs.map(d => d.data());
    expect(direct.find(m => m.senderId === uid)).toMatchObject({ senderName: 'Deleted user', text: 'My private words' });
    expect(direct.find(m => m.senderId === 'doc2')!.senderName).toBe('Dr. Other');
    expect((await db().doc(`channels/${channelId}/members/${uid}`).get()).exists).toBe(false);
    expect((await db().doc(`channels/${channelId}`).get()).data()!.memberCount).toBe(1);
    // A channel they own stays for its members, without their name.
    expect((await db().doc(`channels/${ownChannelId}`).get()).data()).toMatchObject({ ownerName: 'Deleted user', memberCount: 1 });
    expect((await db().doc(`userBlocks/${uid}`).get()).exists).toBe(false);
    expect((await db().doc('conversations/c1/messages/m1').get()).data()!.senderName).toBe('City Care');
  });
});
