/** Profile photos: only the owner's own uploaded image can be put on a profile. */
import { adminDb, call, clearFirestore, describeWithEmulator, expectDomainError } from './helpers/emulator';
import { setProfilePhoto } from '../src/doctors/doctorFunctions';

/** In-memory bucket (the Admin Storage SDK cannot load under Jest); rules are tested in storage_rules.test.ts. */
const mockFiles = new Map<string, { contentType: string; size: number }>();
jest.mock('firebase-admin/storage', () => ({
  getStorage: () => ({
    bucket: () => ({
      file: (path: string) => ({
        exists: async () => [mockFiles.has(path)],
        getMetadata: async () => [mockFiles.get(path) ?? {}],
        delete: async () => { mockFiles.delete(path); },
      }),
    }),
  }),
}));
const upload = (path: string, contentType = 'image/png', size = 12) => { mockFiles.set(path, { contentType, size }); };

jest.setTimeout(60_000);
const name = (n: number) => `public/avatars/doc1/123e4567-e89b-42d3-a456-42661417400${n}.jpg`;

describeWithEmulator('setProfilePhoto', () => {
  const db = () => adminDb();
  beforeEach(async () => {
    await clearFirestore();
    mockFiles.clear();
    await db().doc('doctors/doc1').set({ fullName: 'Dr A', isVerified: true, profileRevision: 3 });
  });

  test('sets the photo on the user and doctor profile without touching verification', async () => {
    upload(name(1));
    const r = await call<{ photoPath: string }>(setProfilePhoto, 'doc1', { path: name(1) });
    expect(r.photoPath).toBe(name(1));
    const doctor = (await db().doc('doctors/doc1').get()).data()!;
    expect(doctor.photoPath).toBe(name(1));
    expect(doctor.isVerified).toBe(true);
    expect(doctor.profileRevision).toBe(3);
    expect((await db().doc('users/doc1').get()).data()!.photoPath).toBe(name(1));
  });

  test('replacing a photo deletes the old file; null clears it', async () => {
    upload(name(1));
    upload(name(2));
    await call(setProfilePhoto, 'doc1', { path: name(1) });
    await call(setProfilePhoto, 'doc1', { path: name(2) });
    expect(mockFiles.has(name(1))).toBe(false);
    await call(setProfilePhoto, 'doc1', { path: null });
    expect((await db().doc('doctors/doc1').get()).data()!.photoPath).toBeNull();
  });

  test("someone else's file, a missing file, and the wrong type are refused", async () => {
    await expectDomainError(call(setProfilePhoto, 'doc2', { path: name(1) }), 'FILE_NOT_ALLOWED');
    await expectDomainError(call(setProfilePhoto, 'doc1', { path: name(3) }), 'FILE_NOT_ALLOWED');
    upload(name(4), 'application/pdf');
    upload(name(5), 'image/jpeg', 3 * 1024 * 1024);
    await expectDomainError(call(setProfilePhoto, 'doc1', { path: name(5) }), 'FILE_NOT_ALLOWED');
    await expectDomainError(call(setProfilePhoto, 'doc1', { path: name(4) }), 'FILE_NOT_ALLOWED');
    await expectDomainError(call(setProfilePhoto, 'doc1', { path: '../users/doc1.jpg' }), 'FILE_NOT_ALLOWED');
  });
});
