/** Storage rules for chat media: channel files, channel photos and direct-message files. */
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { emulatorAddress } from './helpers/emulator';

const runWithEmulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST ? describe : describe.skip;
const BUCKET = 'gs://demo-healthforce.appspot.com';
const MB = 1024 * 1024;

runWithEmulator('chat media storage rules', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: 'demo-healthforce',
      firestore: { ...emulatorAddress('FIRESTORE_EMULATOR_HOST', 8080), rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
      storage: { ...emulatorAddress('FIREBASE_STORAGE_EMULATOR_HOST', 9199), rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8') },
    });
  });

  beforeEach(async () => {
    await env.clearFirestore();
    await env.clearStorage();
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await db.doc('channels/pub').set({ visibility: 'public', status: 'active' });
      await db.doc('channels/priv').set({ visibility: 'private', status: 'active' });
      for (const id of ['pub', 'priv']) {
        await db.doc(`channels/${id}/members/owner1`).set({ role: 'owner' });
        await db.doc(`channels/${id}/members/doc1`).set({ role: 'member' });
        await context.storage(BUCKET).ref(`channels/${id}/meta/seed.jpg`).put(new Uint8Array(10), { contentType: 'image/jpeg' });
      }
      await db.doc('directThreads/doc1_doc2').set({ participants: ['doc1', 'doc2'] });
      await context.storage(BUCKET).ref('directThreads/doc1_doc2/doc1/seed.pdf').put(new Uint8Array(10), { contentType: 'application/pdf' });
    });
  });

  afterAll(async () => { if (env) await env.cleanup(); });

  const ref = (uid: string, path: string) => env.authenticatedContext(uid).storage(BUCKET).ref(path);
  const put = (uid: string, path: string, contentType: string, bytes = 10) =>
    ref(uid, path).put(new Uint8Array(bytes), { contentType }) as unknown as Promise<unknown>;

  test('members upload PDFs up to 10 MB to their own channel folder', async () => {
    await assertSucceeds(put('doc1', 'channels/pub/doc1/a.pdf', 'application/pdf'));
    await assertFails(put('doc1', 'channels/pub/doc1/b.pdf', 'application/pdf', 10 * MB + 1));
    await assertFails(put('doc1', 'channels/pub/doc1/c.html', 'text/html'));
    await assertFails(put('doc1', 'channels/pub/owner1/d.pdf', 'application/pdf'));
    await assertFails(put('stranger', 'channels/pub/stranger/e.pdf', 'application/pdf'));
  });

  test('channel photos: set by owners and moderators, seen by anyone who can see the channel', async () => {
    await assertSucceeds(put('owner1', 'channels/priv/meta/photo.jpg', 'image/jpeg'));
    await assertFails(put('doc1', 'channels/priv/meta/photo2.jpg', 'image/jpeg'));
    await assertFails(put('owner1', 'channels/priv/meta/big.jpg', 'image/jpeg', 2 * MB + 1));
    await assertFails(put('owner1', 'channels/priv/meta/x.pdf', 'application/pdf'));
    await assertSucceeds(ref('doc1', 'channels/priv/meta/seed.jpg').getMetadata());
    await assertFails(ref('stranger', 'channels/priv/meta/seed.jpg').getMetadata());
    await assertSucceeds(ref('stranger', 'channels/pub/meta/seed.jpg').getMetadata());
  });

  test('direct-message files: the two participants only', async () => {
    await assertSucceeds(put('doc2', 'directThreads/doc1_doc2/doc2/a.pdf', 'application/pdf'));
    await assertSucceeds(put('doc1', 'directThreads/doc1_doc2/doc1/a.jpg', 'image/jpeg'));
    await assertFails(put('doc2', 'directThreads/doc1_doc2/doc1/b.pdf', 'application/pdf'));
    await assertFails(put('doc3', 'directThreads/doc1_doc2/doc3/c.pdf', 'application/pdf'));
    await assertFails(put('doc1', 'directThreads/doc1_doc2/doc1/d.html', 'text/html'));
    await assertSucceeds(ref('doc2', 'directThreads/doc1_doc2/doc1/seed.pdf').getMetadata());
    await assertFails(ref('doc3', 'directThreads/doc1_doc2/doc1/seed.pdf').getMetadata());
    await assertFails(ref('doc1', 'directThreads/doc1_doc2/doc1/seed.pdf').delete());
  });
});
