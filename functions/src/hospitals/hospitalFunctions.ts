/**
 * Hospital, Organization & Facility Cloud Functions
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { domainCall } from '../shared/callable';
import { requireAuth, requireOrgAdmin } from '../security/guards';
import { CreateOrganizationSchema, CreateFacilitySchema, DocIdSchema, FacilityLocationSchema } from '../shared/schemas';
import { DomainError } from '../shared/errors';
import { z } from 'zod';
import { stageAudit } from '../audit/auditLogger';
import { verificationEvidenceRequired, testingModeNotice } from '../shared/runtime';
import { posterStatsRef } from '../lastMinute/posterStats';
import { cancellationRate } from '../cancellations/cancellationRules';
import { trackRecordFor } from '../profiles/trackRecord';
import { dutyGeoFields } from '../duties/dutyGeo';
import { SOLO_PRACTICE, createSoloPractice } from './soloPractice';

export const createOrganizationDraft = domainCall('createOrganizationDraft', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);

  const parsed = CreateOrganizationSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_FAILED', 'Invalid organization details', correlationId, parsed.error.flatten().fieldErrors);
  }

  if (parsed.data.organizationType === SOLO_PRACTICE) {
    return createSoloPractice(uid, parsed.data, correlationId);
  }

  const orgRef = db().collection('organizations').doc();
  const orgId = orgRef.id;

  const orgData = {
    organizationId: orgId,
    legalName: parsed.data.legalName,
    displayName: parsed.data.displayName,
    organizationType: parsed.data.organizationType,
    registrationNumber: parsed.data.registrationNumber,
    address: parsed.data.address,
    city: parsed.data.city,
    verificationState: 'draft',
    verificationCaseId: null,
    createdBy: uid,
    createdAt: nowTimestamp(),
    updatedAt: nowTimestamp(),
  };

  // Organization, owner membership, user role and audit commit together.
  const batch = db().batch();
  batch.set(orgRef, orgData);
  batch.set(orgRef.collection('members').doc(uid), {
    userId: uid,
    organizationId: orgId,
    role: 'owner',
    permissions: ['all'],
    status: 'active',
    joinedAt: nowTimestamp(),
  });
  batch.set(db().collection('users').doc(uid), {
    activeRole: 'hospital_staff',
    organizationIds: FieldValue.arrayUnion(orgId),
    updatedAt: nowTimestamp(),
  }, { merge: true });

  stageAudit(batch, {
    actorId: uid,
    actorRole: 'hospital_staff',
    action: 'ORGANIZATION_CREATED',
    targetType: 'organizations',
    targetId: orgId,
    reasonCode: 'ORG_REGISTRATION',
    correlationId,
    result: 'SUCCESS',
    afterSummary: { legalName: parsed.data.legalName, orgId },
  });
  await batch.commit();

  return { success: true, organizationId: orgId };
}, { requireConsent: true });

export const getMyOrganizations = domainCall('getMyOrganizations', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const user = await db().collection('users').doc(uid).get();
  const savedIds = user.data()?.organizationIds;
  const legacyOwned = await db().collection('organizations').where('createdBy', '==', uid).limit(20).get();
  const ids = [...new Set([
    ...(Array.isArray(savedIds) ? savedIds : []),
    ...legacyOwned.docs.map(doc => doc.id),
  ])];
  const organizations = await Promise.all(ids.slice(0, 20).map(async id => {
    if (!DocIdSchema.safeParse(id).success) return null;
    const orgRef = db().collection('organizations').doc(id);
    const [member, org] = await Promise.all([
      orgRef.collection('members').doc(uid).get(), orgRef.get(),
    ]);
    const memberStatus = member.data()?.status;
    if (!member.exists || !org.exists || (memberStatus !== undefined && memberStatus !== 'active')) return null;
    const data = org.data()!;
    return {
      organizationId: id,
      legalName: data.legalName,
      displayName: data.displayName,
      organizationType: data.organizationType,
      registrationNumber: data.registrationNumber,
      address: data.address,
      city: data.city,
      verificationState: data.verificationState,
      verificationCaseId: data.verificationCaseId,
      verificationBasis: data.verificationBasis ?? null,
      memberRole: member.data()?.role,
    };
  }));
  return {
    organizations: organizations.filter(Boolean),
    // Lets the app show the verification steps that apply right now.
    verificationPolicy: { evidenceRequired: verificationEvidenceRequired(), testingModeNotice: testingModeNotice() },
  };
});

export const addFacility = domainCall('addFacility', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);

  const parsed = CreateFacilitySchema.safeParse(request.data);
  if (!parsed.success) {
    throw new DomainError('VALIDATION_FAILED', 'Invalid facility details', correlationId, parsed.error.flatten().fieldErrors);
  }

  const { organizationId, name, address, city, latitude, longitude, pinned } = parsed.data;
  if (!DocIdSchema.safeParse(organizationId).success) {
    throw new DomainError('VALIDATION_FAILED', 'Invalid organization', correlationId);
  }
  await requireOrgAdmin(uid, organizationId, correlationId);

  const facilityRef = db().collection('organizations').doc(organizationId).collection('facilities').doc();
  const facilityId = facilityRef.id;

  const facilityData = {
    facilityId,
    organizationId,
    name,
    address,
    city,
    geo: {
      latitude,
      longitude,
    },
    pinned,
    status: 'active',
    createdAt: nowTimestamp(),
    updatedAt: nowTimestamp(),
  };

  const batch = db().batch();
  batch.set(facilityRef, facilityData);
  stageAudit(batch, {
    actorId: uid,
    actorRole: 'hospital_staff',
    action: 'FACILITY_ADDED',
    targetType: 'facilities',
    targetId: facilityId,
    reasonCode: 'FACILITY_CREATION',
    correlationId,
    result: 'SUCCESS',
    afterSummary: { name, city, organizationId },
  });
  await batch.commit();

  return { success: true, facilityId };
}, { requireConsent: true });

/** Duties that can still use a corrected position. */
const REPOSITIONABLE_DUTIES = ['draft', 'early_access', 'published', 'paused', 'filled'];

/** Places a facility's pin. Attendance checks and duty alerts measure from it, so open duties follow. */
export const setFacilityLocation = domainCall('setFacilityLocation', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = FacilityLocationSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Place the pin on the map', correlationId);
  const { organizationId, facilityId, latitude, longitude } = parsed.data;
  await requireOrgAdmin(uid, organizationId, correlationId);
  const facilityRef = db().collection('organizations').doc(organizationId).collection('facilities').doc(facilityId);

  const dutiesUpdated = await db().runTransaction(async tx => {
    const [facility, duties] = await Promise.all([
      tx.get(facilityRef),
      tx.get(db().collection('duties').where('organizationId', '==', organizationId).where('status', 'in', REPOSITIONABLE_DUTIES).limit(300)),
    ]);
    if (!facility.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Facility not found', correlationId);
    const geo = { latitude, longitude };
    const mine = duties.docs.filter(d => d.data().facilityId === facilityId);
    tx.update(facilityRef, { geo, pinned: true, updatedAt: nowTimestamp() });
    mine.forEach(d => tx.update(d.ref, { ...dutyGeoFields({ geo }), updatedAt: nowTimestamp() }));
    stageAudit(tx, {
      actorId: uid, actorRole: 'hospital_staff', action: 'FACILITY_LOCATION_SET', targetType: 'facilities', targetId: facilityId,
      reasonCode: 'MAP_PIN', correlationId, result: 'SUCCESS',
      beforeSummary: { geo: facility.data()!.geo ?? null, pinned: facility.data()!.pinned === true },
      afterSummary: { geo, organizationId, dutiesUpdated: mine.length },
    });
    return mine.length;
  });
  return { success: true, facilityId, dutiesUpdated };
}, { requireConsent: true, rateLimit: { limit: 30, windowSeconds: 3600 } });

const ProfileSchema = z.object({ organizationId: DocIdSchema }).passthrough();

/**
 * The public profile of an approved hospital, as a doctor sees it from a duty:
 * public fields, facilities and reviews with the reviewer shown by initials.
 * Rules keep organization and feedback documents private to members, so this
 * is the only way an outsider reads them.
 */
export const getHospitalProfile = domainCall('getHospitalProfile', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ProfileSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'organizationId is required', correlationId);
  const orgRef = db().collection('organizations').doc(parsed.data.organizationId);
  const [org, member] = await Promise.all([orgRef.get(), orgRef.collection('members').doc(uid).get()]);
  const data = org.data();
  if (!data || (data.verificationState !== 'approved' && !member.exists)) {
    throw new DomainError('RESOURCE_NOT_FOUND', 'Hospital not found', correlationId);
  }
  const [facilities, reviews, openDuties, stats, trackRecord] = await Promise.all([
    orgRef.collection('facilities').limit(20).get(),
    db().collection('feedback').where('targetId', '==', org.id).where('targetType', '==', 'organization')
      .orderBy('createdAt', 'desc').limit(30).get(),
    db().collection('duties').where('organizationId', '==', org.id).where('status', '==', 'published').count().get(),
    posterStatsRef(org.id).get(),
    trackRecordFor('organization', org.id),
  ]);
  const initialsOf = (name: unknown) => String(name ?? '').replace(/^dr\.?\s*/i, '').split(/\s+/).filter(Boolean)
    .slice(0, 2).map(part => `${part[0].toUpperCase()}.`).join(' ') || 'Doctor';
  return {
    organizationId: org.id,
    displayName: data.displayName ?? data.legalName ?? 'Hospital',
    legalName: data.legalName ?? null,
    organizationType: data.organizationType ?? 'hospital',
    // A solo practice is one doctor posting relief duties; the app shows their doctor profile.
    soloDoctorId: data.organizationType === 'solo_practice' ? (data.soloDoctorId ?? null) : null,
    memberSince: data.createdAt?.toDate?.().toISOString() ?? null,
    address: data.address ?? null,
    city: data.city ?? null,
    verified: data.verificationState === 'approved',
    assured: data.assured === true,
    isDemo: data.isDemo === true,
    openDuties: openDuties.data().count,
    // Counts only; reasons are never shown.
    cancellations: {
      confirmedBookings: Number(stats.data()?.confirmedBookings ?? 0),
      cancelledByPoster: Number(stats.data()?.cancellationsByPoster ?? 0),
      cancellationRate: cancellationRate(stats.data()),
    },
    trackRecord,
    facilities: facilities.docs.map(f => ({ name: f.data().name ?? null, address: f.data().address ?? null, city: f.data().city ?? null })),
    reviews: reviews.docs.map(r => ({
      feedbackId: r.id,
      rating: Number(r.data().rating ?? 0),
      comment: String(r.data().comment ?? ''),
      lowRatingReason: r.data().lowRatingReason ?? null,
      reviewer: `Dr. ${initialsOf(r.data().reviewerName)}`,
      createdAt: r.data().createdAt?.toDate?.().toISOString() ?? null,
    })),
  };
}, { rateLimit: { limit: 120, windowSeconds: 3600 } });
