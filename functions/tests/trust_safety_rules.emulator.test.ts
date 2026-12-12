/** Firestore rules for the trust and safety phase, against the emulator. */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';

const runWithEmulator = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

runWithEmulator('trust and safety rules', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':');
    env = await initializeTestEnvironment({
      projectId: 'demo-healthforce',
      firestore: { host, port: Number(port), rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
    });
  });

  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await db.doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
      await db.doc('organizations/o1/staffNotes/n1').set({ text: 'private' });
      await db.doc('withdrawalReviews/w1').set({ organizationId: 'o1', requestedBy: 'staff1' });
      await db.doc('posterStats/o1').set({ withdrawals: 2 });
      await db.doc('financingRequests/a1').set({ borrowerUid: 'staff1', payeeDoctorId: 'doc1', organizationId: 'o1', status: 'kfs_shown' });
      await db.doc('financingRequests/a1/private/kfs').set({ borrowerUid: 'staff1', aprPercent: 14 });
      await db.doc('organizations/o1/members/staff2').set({ role: 'admin', status: 'active' });
      await db.doc('directThreads/doc1_doc2').set({ participants: ['doc1', 'doc2'], lastMessageAtMs: 1 });
      await db.doc('directThreads/doc1_doc2/messages/m1').set({ text: 'private' });
      await db.doc('directThreads/doc1_doc2/members/doc2').set({ lastReadAtMs: 1 });
      await db.doc('userBlocks/doc1').set({ blocked: ['doc3'] });
      await db.doc('threadSettings/doc1_doc1_doc2').set({ uid: 'doc1', mutedUntil: null });
      await db.doc('sosIncidents/s1').set({ doctorId: 'doc1', organizationId: 'o1', status: 'active', trackToken: 'secret' });
      await db.doc('doctorAlertPrefs/doc1').set({ radiusKm: 10 });
      await db.doc('doctorPrivate/doc1').set({ openToPermanentJob: true, permanentJobLocation: 'Chennai' });
      await db.doc('delayedAlerts/d1_doc1').set({ uid: 'doc1' });
      await db.doc('cancellationRequests/c1').set({ doctorId: 'doc1', organizationId: 'o1', status: 'open' });
      await db.doc('lastMinuteAlerts/d1').set({ doctorIds: ['doc1'] });
    });
  });

  afterAll(async () => { await env.cleanup(); });

  const as = (uid: string, token: Record<string, unknown> = {}) => env.authenticatedContext(uid, token).firestore();

  test('withdrawal reviews, poster counters, alert lists and staff notes are server-only', async () => {
    for (const uid of ['staff1', 'doc1']) {
      await assertFails(as(uid).doc('withdrawalReviews/w1').get());
      await assertFails(as(uid).doc('posterStats/o1').get());
      await assertFails(as(uid).doc('lastMinuteAlerts/d1').get());
      await assertFails(as(uid).doc('organizations/o1/staffNotes/n1').get());
    }
    await assertFails(as('staff1').doc('posterStats/o1').set({ withdrawals: 0 }));
  });

  test('a cancellation request is visible to its two sides and staff, and never written by clients', async () => {
    await assertSucceeds(as('doc1').doc('cancellationRequests/c1').get());
    await assertSucceeds(as('staff1').doc('cancellationRequests/c1').get());
    await assertSucceeds(as('admin1', { isSupportAdmin: true }).doc('cancellationRequests/c1').get());
    await assertFails(as('doc2').doc('cancellationRequests/c1').get());
    await assertFails(as('doc1').doc('cancellationRequests/c1').update({ status: 'accepted' }));
  });

  test('alert preferences are private to the doctor, even from staff', async () => {
    await assertSucceeds(as('doc1').doc('doctorAlertPrefs/doc1').get());
    await assertFails(as('doc2').doc('doctorAlertPrefs/doc1').get());
    await assertFails(as('admin1', { isSupportAdmin: true }).doc('doctorAlertPrefs/doc1').get());
    await assertFails(as('doc1').doc('doctorAlertPrefs/doc1').set({ radiusKm: 50 }));
    await assertFails(as('doc1').doc('delayedAlerts/d1_doc1').get());
  });

  test('the permanent-job answer is server-only: no app user, hospital or the doctor reads or writes it', async () => {
    for (const uid of ['doc1', 'doc2', 'staff1']) await assertFails(as(uid).doc('doctorPrivate/doc1').get());
    await assertFails(as('doc1').doc('doctorPrivate/doc1').set({ openToPermanentJob: false }));
  });

  test('SOS incidents are hidden from other doctors and from hospital staff', async () => {
    await assertSucceeds(as('doc1').doc('sosIncidents/s1').get());
    await assertSucceeds(as('doc1').collection('sosIncidents').where('doctorId', '==', 'doc1').get());
    await assertSucceeds(as('admin1', { isSupportAdmin: true }).doc('sosIncidents/s1').get());
    await assertFails(as('doc2').doc('sosIncidents/s1').get());
    await assertFails(as('staff1').doc('sosIncidents/s1').get());
    await assertFails(as('verifier1', { isVerifier: true }).doc('sosIncidents/s1').get());
    await assertFails(as('doc1').doc('sosIncidents/s1').update({ status: 'resolved' }));
    await assertFails(as('doc1').collection('sosIncidents').add({ doctorId: 'doc1', status: 'active' }));
  });

  test('direct threads are readable by the two participants only, not even by staff', async () => {
    for (const uid of ['doc1', 'doc2']) {
      await assertSucceeds(as(uid).doc('directThreads/doc1_doc2').get());
      await assertSucceeds(as(uid).doc('directThreads/doc1_doc2/messages/m1').get());
      await assertSucceeds(as(uid).doc('directThreads/doc1_doc2/members/doc2').get());
      await assertSucceeds(as(uid).collection('directThreads').where('participants', 'array-contains', uid).orderBy('lastMessageAtMs', 'desc').get());
      await assertSucceeds(as(uid).collection('directThreads/doc1_doc2/messages').get());
    }
    for (const stranger of [as('doc3'), as('admin1', { isSupportAdmin: true, isSuperAdmin: true })]) {
      await assertFails(stranger.doc('directThreads/doc1_doc2').get());
      await assertFails(stranger.doc('directThreads/doc1_doc2/messages/m1').get());
      await assertFails(stranger.collection('directThreads/doc1_doc2/messages').get());
    }
    await assertFails(as('doc1').collection('directThreads').where('participants', 'array-contains', 'doc2').get());
    await assertFails(as('doc1').collection('directThreads/doc1_doc2/messages').add({ text: 'direct write' }));
  });

  test('blocks and thread mutes are private to their owner', async () => {
    await assertSucceeds(as('doc1').doc('userBlocks/doc1').get());
    await assertFails(as('doc3').doc('userBlocks/doc1').get());
    await assertFails(as('doc1').doc('userBlocks/doc1').set({ blocked: [] }));
    await assertSucceeds(as('doc1').doc('threadSettings/doc1_doc1_doc2').get());
    await assertFails(as('doc2').doc('threadSettings/doc1_doc1_doc2').get());
  });

  test('financing: borrower and payee read the request; only the borrower reads the loan terms', async () => {
    await assertSucceeds(as('staff1').doc('financingRequests/a1').get());
    await assertSucceeds(as('doc1').doc('financingRequests/a1').get());
    await assertSucceeds(as('staff1').doc('financingRequests/a1/private/kfs').get());
    await assertFails(as('doc1').doc('financingRequests/a1/private/kfs').get());
    for (const other of [as('doc2'), as('staff2'), as('admin1', { isSupportAdmin: true })]) {
      await assertFails(other.doc('financingRequests/a1').get());
      await assertFails(other.doc('financingRequests/a1/private/kfs').get());
    }
    await assertFails(as('staff1').doc('financingRequests/a1').update({ status: 'disbursed_by_lender' }));
    await assertFails(as('staff1').doc('financingRequests/a2').set({ borrowerUid: 'staff1' }));
  });
});
