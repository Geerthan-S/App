/**
 * Doctor Profile & Onboarding Cloud Functions
 */

import { createHash } from 'crypto';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type { DocumentData } from 'firebase-admin/firestore';
import { db, nowTimestamp, normalizeRegistrationNo, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { domainCall } from '../shared/callable';
import { requireAuth } from '../security/guards';
import { SubmitDoctorProfileSchema } from '../shared/schemas';
import { DomainError } from '../shared/errors';
import { stageAudit } from '../audit/auditLogger';
import { ACTIVE_CASE_STATUSES } from '../verification/verificationStates';
import { getStorage } from 'firebase-admin/storage';

/**
 * Fields a verifier reviews. Changing any of them invalidates verification and
 * starts a new profile revision. Non-credential fields (bio, preferred cities)
 * can change freely.
 */
export const credentialFingerprint = (profile: DocumentData): string => {
  const material = {
    fullName: String(profile.fullName ?? '').trim(),
    council: String(profile.council ?? '').trim(),
    registrationNoNorm: String(profile.registrationNoNorm ?? ''),
    qualification: String(profile.qualification ?? '').trim(),
    primarySpecialty: String(profile.primarySpecialty ?? '').trim(),
    specialties: [...(Array.isArray(profile.specialties) ? profile.specialties : [])].map(String).sort(),
    yearsOfExperience: Number(profile.yearsOfExperience ?? 0),
  };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
};

export const submitDoctorProfile = domainCall('submitDoctorProfile', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);

  const parsed = SubmitDoctorProfileSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new DomainError(
      'VALIDATION_FAILED',
      'Invalid doctor profile payload',
      correlationId,
      parsed.error.flatten().fieldErrors
    );
  }

  const {
    fullName,
    council,
    registrationNo,
    qualification,
    specialties,
    primarySpecialty,
    yearsOfExperience,
    preferredCities,
    bio,
    permanentJob,
  } = parsed.data;

  const registrationNoNorm = normalizeRegistrationNo(council, registrationNo);
  const doctorRef = db().collection('doctors').doc(uid);
  const reservationRef = db().collection('registrationReservations').doc(registrationNoNorm);

  const incoming = {
    fullName, council, registrationNoNorm, qualification, primarySpecialty, specialties, yearsOfExperience,
  };
  const fingerprint = credentialFingerprint(incoming);

  const result = await db().runTransaction(async (tx) => {
    // ---- reads ----
    const [reservationSnap, legacyDuplicates, existingDoc] = await Promise.all([
      tx.get(reservationRef),
      tx.get(db().collection('doctors').where('registrationNoNorm', '==', registrationNoNorm).limit(2)),
      tx.get(doctorRef),
    ]);

    // Registration uniqueness: an atomic reservation keyed by the normalized
    // registration number, plus a check for profiles written before reservations.
    if (reservationSnap.exists && reservationSnap.data()?.doctorId !== uid) {
      throw new DomainError('APPLICATION_ALREADY_EXISTS',
        'A doctor profile with this medical council registration number already exists', correlationId);
    }
    if (legacyDuplicates.docs.some(doc => doc.id !== uid)) {
      throw new DomainError('APPLICATION_ALREADY_EXISTS',
        'A doctor profile with this medical council registration number already exists', correlationId);
    }

    const existing = existingDoc.exists ? existingDoc.data()! : null;
    const previousFingerprint = existing ? (existing.credentialFingerprint ?? credentialFingerprint(existing)) : null;
    const credentialsChanged = existing !== null && previousFingerprint !== fingerprint;
    const previousCaseId: string | null = existing?.verificationCaseId ?? null;
    const previousCaseSnap = credentialsChanged && previousCaseId
      ? await tx.get(db().collection('verificationCases').doc(previousCaseId))
      : null;
    const oldReservationRef = existing?.registrationNoNorm && existing.registrationNoNorm !== registrationNoNorm
      ? db().collection('registrationReservations').doc(existing.registrationNoNorm)
      : null;
    const oldReservationSnap = oldReservationRef ? await tx.get(oldReservationRef) : null;

    // ---- writes ----
    const profileRevision = existing === null
      ? 1
      : (existing.profileRevision ?? 1) + (credentialsChanged ? 1 : 0);
    const isVerified = existing !== null && !credentialsChanged && existing.isVerified === true;

    const doctorPayload: Record<string, unknown> = {
      doctorId: uid,
      userId: uid,
      fullName,
      council,
      registrationNo,
      registrationNoNorm,
      qualification,
      specialties,
      primarySpecialty,
      yearsOfExperience,
      preferredCities,
      bio: bio || '',
      credentialFingerprint: fingerprint,
      profileRevision,
      isVerified,
      updatedAt: nowTimestamp(),
    };
    if (existing === null) {
      doctorPayload.createdAt = nowTimestamp();
      doctorPayload.verificationCaseId = null;
      doctorPayload.verificationStatus = 'unverified';
    }
    if (credentialsChanged) {
      // Material change: verification no longer describes this profile. The
      // previous case stays as immutable history; a new case must be opened.
      doctorPayload.verificationCaseId = null;
      doctorPayload.previousVerificationCaseId = previousCaseId;
      doctorPayload.verificationStatus = 'unverified';
      doctorPayload.credentialsChangedAt = nowTimestamp();
    }
    tx.set(doctorRef, doctorPayload, { merge: true });

    if (previousCaseSnap?.exists && ACTIVE_CASE_STATUSES.includes(previousCaseSnap.data()?.status)) {
      tx.update(previousCaseSnap.ref, {
        status: 'superseded',
        supersededAt: nowTimestamp(),
        supersededReason: 'MATERIAL_PROFILE_CHANGE',
        updatedAt: nowTimestamp(),
      });
    }

    if (oldReservationSnap?.exists && oldReservationSnap.data()?.doctorId === uid) {
      tx.delete(oldReservationRef!);
    }
    tx.set(reservationRef, { registrationNoNorm, doctorId: uid, reservedAt: nowTimestamp() });

    // Private hiring preference: staff-only (the rules deny every client read),
    // outside the credential fingerprint so it never resets verification.
    if (permanentJob) {
      tx.set(db().collection('doctorPrivate').doc(uid), {
        doctorId: uid,
        openToPermanentJob: permanentJob.open,
        permanentJobLocation: permanentJob.open ? permanentJob.location!.trim() : null,
        updatedAt: nowTimestamp(),
      }, { merge: true });
    }

    tx.set(db().collection('users').doc(uid), {
      activeRole: 'doctor',
      displayName: fullName,
      updatedAt: nowTimestamp(),
    }, { merge: true });

    stageAudit(tx, {
      actorId: uid,
      actorRole: 'doctor',
      action: credentialsChanged ? 'DOCTOR_CREDENTIALS_CHANGED' : 'DOCTOR_PROFILE_SUBMITTED',
      targetType: 'doctors',
      targetId: uid,
      reasonCode: credentialsChanged ? 'VERIFICATION_INVALIDATED' : 'PROFILE_UPDATE',
      correlationId,
      result: 'SUCCESS',
      beforeSummary: existing ? { profileRevision: existing.profileRevision ?? 1, isVerified: existing.isVerified === true } : null,
      afterSummary: { fullName, registrationNoNorm, profileRevision, isVerified },
    });

    return { isVerified, profileRevision, verificationReset: credentialsChanged };
  });

  return { success: true, doctorId: uid, registrationNoNorm, ...result };
}, { requireConsent: true });

const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const avatarPathFor = (uid: string) =>
  new RegExp(`^public/avatars/${uid}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(jpg|jpeg|png|webp)$`);

/**
 * Sets or clears the caller's own profile photo. The image is uploaded to
 * public/avatars/{uid}/ first (Storage rules check owner, type and size);
 * this call re-checks the object and records its path on the user's profile.
 * A photo is not a credential, so verification is not affected.
 */
export const setProfilePhoto = domainCall('setProfilePhoto', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const rawPath = request.data?.path;
  const path = rawPath === null ? null : String(rawPath ?? '');

  if (path !== null) {
    if (!avatarPathFor(uid).test(path)) {
      throw new DomainError('FILE_NOT_ALLOWED', 'Upload the photo to your own profile folder first', correlationId);
    }
    const file = getStorage().bucket().file(path);
    const [exists] = await file.exists();
    if (!exists) throw new DomainError('FILE_NOT_ALLOWED', 'The uploaded photo was not found', correlationId);
    const [meta] = await file.getMetadata();
    if (!AVATAR_TYPES.includes(String(meta.contentType ?? '')) || Number(meta.size ?? 0) > MAX_AVATAR_BYTES) {
      throw new DomainError('FILE_NOT_ALLOWED', 'Use a JPEG, PNG or WebP photo up to 2 MB', correlationId);
    }
  }

  const userRef = db().collection('users').doc(uid);
  const doctorRef = db().collection('doctors').doc(uid);
  const previous = await db().runTransaction(async tx => {
    const [userSnap, doctorSnap] = await Promise.all([tx.get(userRef), tx.get(doctorRef)]);
    const old = (doctorSnap.data()?.photoPath ?? userSnap.data()?.photoPath ?? null) as string | null;
    const update = { photoPath: path, updatedAt: nowTimestamp() };
    tx.set(userRef, update, { merge: true });
    if (doctorSnap.exists) tx.update(doctorRef, update);
    stageAudit(tx, {
      actorId: uid,
      actorRole: doctorSnap.exists ? 'doctor' : 'user',
      action: 'PROFILE_PHOTO_UPDATED',
      targetType: 'users',
      targetId: uid,
      reasonCode: path ? 'PHOTO_SET' : 'PHOTO_REMOVED',
      correlationId,
      result: 'SUCCESS',
    });
    return old;
  });

  // The replaced photo is no longer referenced anywhere; remove it.
  if (previous && previous !== path && avatarPathFor(uid).test(previous)) {
    await getStorage().bucket().file(previous).delete({ ignoreNotFound: true }).catch(() => undefined);
  }
  return { success: true, photoPath: path };
}, { rateLimit: { limit: 20, windowSeconds: 3600 } });
