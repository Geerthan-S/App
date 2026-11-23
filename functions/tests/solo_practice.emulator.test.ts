/** Solo practices: a verified doctor posts a relief duty for their own shift. */
import { getAuth } from 'firebase-admin/auth';
import {
  CONSENT, HOUR, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn,
} from './helpers/emulator';
import { addFacility, createOrganizationDraft, getMyOrganizations } from '../src/hospitals/hospitalFunctions';
import { createDuty, publishDuty } from '../src/duties/dutyFunctions';
import { applyToDuty } from '../src/applications/applicationFunctions';
import { atomicSelectDoctor } from '../src/assignments/assignmentFunctions';
import { deleteMyAccount } from '../src/account/accountFunctions';
import { getBusinessFeatures } from '../src/subscriptions/subscriptionFunctions';

jest.setTimeout(60_000);

const db = () => adminDb();
const flag = (enabled = true) => db().doc('featureFlags/solo_posting_enabled').set({ enabled });

const request = {
  legalName: 'Apollo Hospitals Enterprise', displayName: 'Apollo', organizationType: 'solo_practice',
  registrationNumber: 'FAKE-1', address: '12 Gandhi Road, Adyar', city: 'Chennai',
};

const seedDoctor = (uid: string, isVerified = true) => db().doc(`doctors/${uid}`).set({
  fullName: `Dr. ${uid}`, isVerified, registrationNo: `TN-${uid}`, specialties: ['General Medicine'],
  primarySpecialty: 'General Medicine', yearsOfExperience: 6, council: 'TNMC', qualification: 'MBBS',
  registrationNoNorm: `TN_${uid}`,
});

const draftDuty = async (uid: string, organizationId: string) => {
  const { facilityId } = await call<{ facilityId: string }>(addFacility, uid, {
    organizationId, name: 'Adyar Clinic', address: '12 Gandhi Road, Adyar', city: 'Chennai', latitude: 13.0063, longitude: 80.2574,
  });
  const { dutyId } = await call<{ dutyId: string }>(createDuty, uid, {
    organizationId, facilityId, facilityName: 'x', city: 'x', department: 'OPD', specialtyId: 'gm', specialtyName: 'General Medicine',
    qualificationRequired: 'MBBS', experienceMinYears: 1,
    schedule: { startAt: isoIn(30 * HOUR), endAt: isoIn(36 * HOUR), shiftType: 'morning' },
    headcount: 1, paymentTerms: { amount: 4000, currency: 'INR', basis: 'per_shift', expectedPaymentTiming: 'end_of_shift' },
  });
  return dutyId;
};

describeWithEmulator('solo practice', () => {
  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    await Promise.all(['doc1', 'doc2'].map(uid => db().doc(`users/${uid}`).set({ ...CONSENT, activeRole: 'doctor' })));
    await seedDoctor('doc1');
    await seedDoctor('doc2');
  });

  test('is refused while the flag is off', async () => {
    await expectDomainError(call(createOrganizationDraft, 'doc1', request), 'FEATURE_DISABLED');
    expect((await db().collection('organizations').get()).empty).toBe(true);
  });

  test('is refused for an unverified doctor and for someone who is not a doctor', async () => {
    await flag();
    await seedDoctor('doc2', false);
    await expectDomainError(call(createOrganizationDraft, 'doc2', request), 'DOCTOR_NOT_VERIFIED');
    await db().doc('users/person1').set(CONSENT);
    await expectDomainError(call(createOrganizationDraft, 'person1', request), 'DOCTOR_NOT_VERIFIED');
  });

  test('a verified doctor creates one solo practice and publishes a duty', async () => {
    await flag();
    const { organizationId } = await call<{ organizationId: string }>(createOrganizationDraft, 'doc1', request);
    const org = (await db().doc(`organizations/${organizationId}`).get()).data()!;
    // Identity comes from the verified record, so an approved practice cannot pose as a hospital.
    expect(org).toMatchObject({
      organizationType: 'solo_practice', verificationState: 'approved', verificationBasis: 'verified_doctor',
      legalName: 'Dr. doc1', displayName: 'Dr. doc1 (solo practice)', registrationNumber: 'TN-doc1', city: 'Chennai',
    });
    const audit = await db().collection('auditLogs').where('targetId', '==', organizationId).get();
    expect(audit.docs[0].data()).toMatchObject({ reasonCode: 'SOLO_PRACTICE', afterSummary: { verificationBasis: 'verified_doctor' } });
    expect((await db().doc('users/doc1').get()).data()!.activeRole).toBe('doctor');

    const again = await call<{ organizationId: string; replayed: boolean }>(createOrganizationDraft, 'doc1', request);
    expect(again).toMatchObject({ organizationId, replayed: true });
    const mine = await call<{ organizations: { organizationType: string }[] }>(getMyOrganizations, 'doc1', {});
    expect(mine.organizations.map(o => o.organizationType)).toEqual(['solo_practice']);

    const dutyId = await draftDuty('doc1', organizationId);
    expect((await call<{ status: string }>(publishDuty, 'doc1', { dutyId })).status).toBe('published');
    expect((await db().doc(`duties/${dutyId}`).get()).data()!.organizationType).toBe('solo_practice');
  });

  test('the poster cannot apply to their own duty; another doctor can be selected', async () => {
    await flag();
    const { organizationId } = await call<{ organizationId: string }>(createOrganizationDraft, 'doc1', request);
    const dutyId = await draftDuty('doc1', organizationId);
    await call(publishDuty, 'doc1', { dutyId });
    await expectDomainError(call(applyToDuty, 'doc1', { dutyId, idempotencyKey: 'apply-key-1' }), 'PERMISSION_DENIED');
    await call(applyToDuty, 'doc2', { dutyId, idempotencyKey: 'apply-key-2' });
    const selected = await call<{ assignmentId: string }>(atomicSelectDoctor, 'doc1', { dutyId, doctorId: 'doc2', idempotencyKey: 'select-key-1' });
    expect((await db().doc(`assignments/${selected.assignmentId}`).get()).data()!.status).toBe('selected');
  });

  test('losing verification or the flag stops publishing', async () => {
    await flag();
    const { organizationId } = await call<{ organizationId: string }>(createOrganizationDraft, 'doc1', request);
    const dutyId = await draftDuty('doc1', organizationId);
    await db().doc('doctors/doc1').update({ isVerified: false });
    await expectDomainError(call(publishDuty, 'doc1', { dutyId }), 'DOCTOR_NOT_VERIFIED');
    await db().doc('doctors/doc1').update({ isVerified: true });
    await flag(false);
    await expectDomainError(call(publishDuty, 'doc1', { dutyId }), 'FEATURE_DISABLED');
  });

  test('deleting the account closes the solo practice instead of being blocked by it', async () => {
    await flag();
    const { uid } = await getAuth().createUser({});
    await db().doc(`users/${uid}`).set(CONSENT);
    await seedDoctor(uid);
    const { organizationId } = await call<{ organizationId: string }>(createOrganizationDraft, uid, request);
    const dutyId = await draftDuty(uid, organizationId);
    await call(publishDuty, uid, { dutyId });
    const fresh = { auth_time: Math.floor(Date.now() / 1000) };
    await db().doc('assignments/a1').set({ organizationId, doctorId: 'doc2', status: 'confirmed' });
    await expectDomainError(call(deleteMyAccount, uid, { confirm: 'DELETE' }, fresh), 'INVALID_STATE_TRANSITION');
    await db().doc('assignments/a1').update({ status: 'completed' });
    await call(deleteMyAccount, uid, { confirm: 'DELETE' }, fresh);
    expect((await db().doc(`organizations/${organizationId}`).get()).data()).toMatchObject({ verificationState: 'suspended', legalName: 'Deleted user' });
    expect((await db().doc(`duties/${dutyId}`).get()).data()!.status).toBe('cancelled');
  });

  test('the app learns the flag through getBusinessFeatures', async () => {
    expect((await call<{ flags: Record<string, boolean> }>(getBusinessFeatures, 'doc1', {})).flags.solo_posting_enabled).toBe(false);
    await flag();
    expect((await call<{ flags: Record<string, boolean> }>(getBusinessFeatures, 'doc1', {})).flags.solo_posting_enabled).toBe(true);
  });
});
