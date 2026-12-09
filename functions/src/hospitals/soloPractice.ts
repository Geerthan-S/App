/**
 * Solo practices: a verified doctor posts a relief duty for their own shift.
 *
 * The organization is approved on the doctor's own verification instead of a
 * hospital case, so its identity (name, registration number) comes from the
 * doctor's verified record, never from the client. One per doctor, at a
 * deterministic id. Publishing and selecting re-check the doctor, so losing
 * verification stops the practice.
 */

import type { DocumentData, Transaction } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { db, nowTimestamp } from '../shared/firestoreHelpers';
import { DomainError } from '../shared/errors';
import { isFlagEnabled } from '../shared/businessConfig';
import { stageAudit } from '../audit/auditLogger';

export const SOLO_PRACTICE = 'solo_practice';

export const soloPracticeId = (uid: string): string => `solo_${uid}`;

export const isSoloPractice = (org: DocumentData | undefined): boolean => org?.organizationType === SOLO_PRACTICE;

const requireSoloPostingOn = async (correlationId: string): Promise<void> => {
  if (!(await isFlagEnabled('solo_posting_enabled'))) {
    throw new DomainError('FEATURE_DISABLED', 'Posting relief duties as an individual doctor is not available yet', correlationId);
  }
};

export const createSoloPractice = async (
  uid: string, details: { address: string; city: string }, correlationId: string
): Promise<{ success: true; organizationId: string; replayed: boolean }> => {
  await requireSoloPostingOn(correlationId);
  const orgRef = db().collection('organizations').doc(soloPracticeId(uid));

  const replayed = await db().runTransaction(async tx => {
    const [orgSnap, doctorSnap] = await Promise.all([tx.get(orgRef), tx.get(db().collection('doctors').doc(uid))]);
    const doctor = doctorSnap.data();
    if (!doctor || doctor.isVerified !== true) {
      throw new DomainError('DOCTOR_NOT_VERIFIED', 'Get verified as a doctor before posting a relief duty', correlationId);
    }
    if (orgSnap.exists) return true;

    tx.set(orgRef, {
      organizationId: orgRef.id,
      legalName: doctor.fullName,
      displayName: `${doctor.fullName} (solo practice)`,
      organizationType: SOLO_PRACTICE,
      registrationNumber: doctor.registrationNo ?? null,
      address: details.address,
      city: details.city,
      soloDoctorId: uid,
      verificationState: 'approved',
      verificationBasis: 'verified_doctor',
      verificationCaseId: null,
      createdBy: uid,
      createdAt: nowTimestamp(),
      updatedAt: nowTimestamp(),
    });
    tx.set(orgRef.collection('members').doc(uid), {
      userId: uid,
      organizationId: orgRef.id,
      role: 'owner',
      permissions: ['all'],
      status: 'active',
      joinedAt: nowTimestamp(),
    });
    // activeRole stays as it is: the person is still a doctor first.
    tx.set(db().collection('users').doc(uid), {
      organizationIds: FieldValue.arrayUnion(orgRef.id),
      updatedAt: nowTimestamp(),
    }, { merge: true });
    stageAudit(tx, {
      actorId: uid,
      actorRole: 'doctor',
      action: 'ORGANIZATION_CREATED',
      targetType: 'organizations',
      targetId: orgRef.id,
      reasonCode: 'SOLO_PRACTICE',
      correlationId,
      result: 'SUCCESS',
      afterSummary: { organizationType: SOLO_PRACTICE, verificationState: 'approved', verificationBasis: 'verified_doctor' },
    });
    return false;
  });

  return { success: true, organizationId: orgRef.id, replayed };
};

/** Transaction read: a solo practice may act only while its flag is on and its doctor is verified. */
export const assertSoloPracticeEligibleInTx = async (
  tx: Transaction, org: DocumentData | undefined, correlationId: string
): Promise<void> => {
  if (!isSoloPractice(org)) return;
  const [flagSnap, doctorSnap] = await Promise.all([
    tx.get(db().collection('featureFlags').doc('solo_posting_enabled')),
    tx.get(db().collection('doctors').doc(String(org!.soloDoctorId))),
  ]);
  if (flagSnap.data()?.enabled !== true) {
    throw new DomainError('FEATURE_DISABLED', 'Posting relief duties as an individual doctor is not available yet', correlationId);
  }
  if (doctorSnap.data()?.isVerified !== true) {
    throw new DomainError('DOCTOR_NOT_VERIFIED', 'Your doctor verification must be current to post a relief duty', correlationId);
  }
};
