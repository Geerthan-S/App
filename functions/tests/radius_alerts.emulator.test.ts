/** Premium radius alerts: who hears about a duty near them, in what order and when. */
import {
  CONSENT, HOUR, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn,
} from './helpers/emulator';
import { geohashForLocation } from 'geofire-common';
import { BUSINESS_DEFAULTS, SubscriptionPolicySchema } from '../src/shared/businessConfig';
import { dutyGeoFields } from '../src/duties/dutyGeo';
import { AlertCandidate, alertDelayMinutes, distanceLabel, selectAlertRecipients } from '../src/subscriptions/radiusAlerts';
import { notifyPremiumDoctorsOfDuty, sweepDelayedAlerts } from '../src/subscriptions/earlyAccess';
import { setDutyAlertPreferences } from '../src/subscriptions/alertPreferences';
import { addFacility, setFacilityLocation } from '../src/hospitals/hospitalFunctions';
import { createDuty } from '../src/duties/dutyFunctions';
import { updateDuty } from '../src/duties/dutyEditFunctions';
import { requestSubscription } from '../src/subscriptions/subscriptionFunctions';
import { recordPaymentAction } from '../src/payments/paymentFunctions';

jest.setTimeout(90_000);

const db = () => adminDb();
const flag = (key: string, enabled = true) => db().doc(`featureFlags/${key}`).set({ enabled });
const HOSPITAL = { latitude: 13.0604, longitude: 80.2496 };
/** About 0.009 degrees of latitude per kilometre. */
const kmNorth = (km: number) => ({ latitude: HOSPITAL.latitude + km * 0.009, longitude: HOSPITAL.longitude });

describe('radius alert rules', () => {
  const candidate = (uid: string, km: number | null, extra: Partial<AlertCandidate> = {}): AlertCandidate => ({
    uid, premiumUntil: isoIn(HOUR), isVerified: true, specialtyMatch: true,
    prefs: km === null ? null : { location: kmNorth(km), radiusKm: 10 }, ...extra,
  });

  test('keeps in-radius doctors nearest first, then doctors without preferences', () => {
    const result = selectAlertRecipients([
      candidate('far', 9), candidate('noPrefs', null), candidate('near', 1), candidate('outside', 12), candidate('mid', 4),
      candidate('wide', 12, { prefs: { location: kmNorth(12), radiusKm: 20 } }),
    ], HOSPITAL);
    expect(result.map(r => r.uid)).toEqual(['near', 'mid', 'far', 'wide', 'noPrefs']);
    expect(result[0].distanceKm).toBeCloseTo(1, 1);
    expect(result[4].distanceKm).toBeNull();
  });

  test('drops expired plans, unverified doctors, other specialties and duplicates', () => {
    const result = selectAlertRecipients([
      candidate('ok', 1), candidate('ok', 1), candidate('expired', 1, { premiumUntil: isoIn(-HOUR) }),
      candidate('unverified', 1, { isVerified: false }), candidate('other', 1, { specialtyMatch: false }), candidate('never', 1, { premiumUntil: undefined }),
    ], HOSPITAL);
    expect(result.map(r => r.uid)).toEqual(['ok']);
  });

  test('a duty without a map position falls back to the specialty alert', () => {
    expect(selectAlertRecipients([candidate('a', 30), candidate('b', null)], null).map(r => r.uid)).toEqual(['a', 'b']);
  });

  test('labels, tiers and duty positions', () => {
    expect(distanceLabel(4.23)).toBe('4.2 km away');
    expect(distanceLabel(0.02)).toBe('less than 100 m away');
    const plans = [
      { ...BUSINESS_DEFAULTS.subscription_policy.plans[0], planId: 'gold', alertLeadMinutes: 10 },
      { ...BUSINESS_DEFAULTS.subscription_policy.plans[0], planId: 'silver', alertLeadMinutes: 4 },
      { ...BUSINESS_DEFAULTS.subscription_policy.plans[0], planId: 'basic' },
    ];
    expect(['gold', 'silver', 'basic', undefined].map(id => alertDelayMinutes(plans, id))).toEqual([0, 6, 10, 10]);
    expect(alertDelayMinutes(BUSINESS_DEFAULTS.subscription_policy.plans, 'premium_6m')).toBe(0);
    expect(SubscriptionPolicySchema.safeParse({ earlyAccessMinutes: 60, plans }).success).toBe(true);

    expect(dutyGeoFields({ geo: HOSPITAL }).geohash).toBe(geohashForLocation([HOSPITAL.latitude, HOSPITAL.longitude]));
    expect(dutyGeoFields({ geo: { latitude: 20.5937, longitude: 78.9629 } })).toEqual({ geo: null, geohash: null }); // unknown-city placeholder
    expect(dutyGeoFields({})).toEqual({ geo: null, geohash: null });
  });
});

describeWithEmulator('radius alerts', () => {
  const premium = (uid: string, extra: Record<string, unknown> = {}) =>
    db().doc(`subscriptions/${uid}`).set({ uid, premiumUntil: isoIn(240 * HOUR), ...extra });
  const doctor = (uid: string, specialties = ['Emergency Medicine']) =>
    db().doc(`doctors/${uid}`).set({ fullName: uid, isVerified: true, specialties });
  const place = async (uid: string, km: number, radiusKm = 10) => {
    const { latitude, longitude } = kmNorth(km);
    await call(setDutyAlertPreferences, uid, { latitude, longitude, radiusKm });
  };
  const alerts = async () => (await db().collection('notificationOutbox').where('eventType', '==', 'duty.early_access').get()).docs.map(d => d.data());

  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    for (const uid of ['near', 'far', 'plain', 'lapsed', 'dentist', 'staff1']) await db().doc(`users/${uid}`).set(CONSENT);
    for (const uid of ['near', 'far', 'plain', 'lapsed']) await doctor(uid);
    await doctor('dentist', ['Dentistry']);
    for (const uid of ['near', 'far', 'plain', 'lapsed', 'dentist']) await premium(uid);
    await flag('radius_alerts_enabled');
    await db().doc('duties/d1').set({
      status: 'early_access', specialtyName: 'Emergency Medicine', facilityName: 'City Care', city: 'Chennai', remainingHeadcount: 1,
      ...dutyGeoFields({ geo: HOSPITAL }), earlyAccessEndsAt: isoIn(HOUR),
    });
  });

  test('preferences are premium only, with an allowed radius, and can always be removed', async () => {
    await expectDomainError(call(setDutyAlertPreferences, 'staff1', { ...HOSPITAL, radiusKm: 10 }), 'PREMIUM_REQUIRED');
    await expectDomainError(call(setDutyAlertPreferences, 'near', { ...HOSPITAL, radiusKm: 7 }), 'VALIDATION_FAILED');
    await call(setDutyAlertPreferences, 'near', { ...HOSPITAL, radiusKm: 20 });
    expect((await db().doc('doctorAlertPrefs/near').get()).data()).toMatchObject({
      location: HOSPITAL, radiusKm: 20, geohash: geohashForLocation([HOSPITAL.latitude, HOSPITAL.longitude]),
    });
    await flag('radius_alerts_enabled', false);
    await expectDomainError(call(setDutyAlertPreferences, 'near', { ...HOSPITAL, radiusKm: 20 }), 'FEATURE_DISABLED');
    await call(setDutyAlertPreferences, 'near', { clear: true });
    expect((await db().doc('doctorAlertPrefs/near').get()).exists).toBe(false);
  });

  test('in-radius doctors are alerted with the distance; out-of-radius, expired and other specialties are not', async () => {
    await place('near', 4.2);
    await place('far', 15);
    await place('lapsed', 1);
    await place('dentist', 1);
    await premium('lapsed', { premiumUntil: isoIn(-HOUR) });
    expect(await notifyPremiumDoctorsOfDuty('d1')).toBe(2);
    const sent = await alerts();
    expect(sent.map(a => a.targetUserId).sort()).toEqual(['near', 'plain']); // plain set no preferences
    const near = sent.find(a => a.targetUserId === 'near')!;
    expect(near.title).toBe('New duty 4.2 km away');
    expect(near.body).toContain('4.2 km away');
    expect(near.payload.distanceKm).toBe('4.2');
    expect(sent.find(a => a.targetUserId === 'plain')!.title).toBe('Premium early access: new duty');
  });

  test('a 50 km radius reaches across geohash cells', async () => {
    await place('far', 45, 50);
    await notifyPremiumDoctorsOfDuty('d1');
    expect((await alerts()).map(a => a.targetUserId)).toContain('far');
  });

  test('with the module off, every matching premium doctor is alerted as before', async () => {
    await place('far', 15);
    await flag('radius_alerts_enabled', false);
    await notifyPremiumDoctorsOfDuty('d1');
    expect((await alerts()).map(a => a.targetUserId).sort()).toEqual(['far', 'lapsed', 'near', 'plain']);
    expect((await alerts()).every(a => a.title === 'Premium early access: new duty')).toBe(true);
  });

  test('lower tiers wait for their lead; closed duties and ended plans are dropped', async () => {
    const plan = BUSINESS_DEFAULTS.subscription_policy.plans[0];
    await db().doc('configuration/subscription_policy').set({
      earlyAccessMinutes: 60, plans: [{ ...plan, planId: 'gold', alertLeadMinutes: 10 }, { ...plan, planId: 'basic', alertLeadMinutes: 0 }],
    });
    await premium('near', { premiumPlanId: 'gold' });
    await premium('plain', { premiumPlanId: 'basic' });
    await place('near', 1);
    await place('far', 2);
    await notifyPremiumDoctorsOfDuty('d1');
    expect((await alerts()).map(a => a.targetUserId)).toEqual(['near']);
    expect((await db().collection('delayedAlerts').get()).size).toBe(3); // plain, far and lapsed

    expect(await sweepDelayedAlerts()).toEqual({ released: 0, dropped: 0 });
    await premium('lapsed', { premiumUntil: isoIn(-HOUR) });
    expect(await sweepDelayedAlerts(Date.now() + 11 * 60000)).toEqual({ released: 2, dropped: 1 });
    expect((await alerts()).map(a => a.targetUserId).sort()).toEqual(['far', 'near', 'plain']);
    expect(await sweepDelayedAlerts(Date.now() + 11 * 60000)).toEqual({ released: 0, dropped: 0 });

    await notifyPremiumDoctorsOfDuty('d1');
    await db().doc('duties/d1').update({ status: 'filled', remainingHeadcount: 0 });
    expect(await sweepDelayedAlerts(Date.now() + 11 * 60000)).toEqual({ released: 0, dropped: 2 });
  });

  test('buying a plan records which tier it is', async () => {
    await flag('premium_enabled');
    const { orderId } = await call<{ orderId: string }>(requestSubscription, 'near', { planId: 'premium_6m' });
    await call(recordPaymentAction, 'admin1', { orderId, action: 'payment_received', reference: 'UPI1' },
      { isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });
    expect((await db().doc('subscriptions/near').get()).data()!.premiumPlanId).toBe('premium_6m');
  });

  test('a duty copies its facility position when created and again when edited', async () => {
    await db().doc('organizations/o1').set({ displayName: 'City Care', verificationState: 'approved' });
    await db().doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
    await db().doc('organizations/o1/facilities/f1').set({ name: 'Main', city: 'Chennai', status: 'active' });
    const { dutyId } = await call<{ dutyId: string }>(createDuty, 'staff1', {
      organizationId: 'o1', facilityId: 'f1', facilityName: 'x', city: 'x', department: 'OPD', specialtyId: 'em', specialtyName: 'Emergency Medicine',
      qualificationRequired: 'MBBS', experienceMinYears: 1, schedule: { startAt: isoIn(30 * HOUR), endAt: isoIn(36 * HOUR), shiftType: 'morning' },
      headcount: 1, paymentTerms: { amount: 4000, currency: 'INR', basis: 'per_shift', expectedPaymentTiming: 'end_of_shift' },
    });
    expect((await db().doc(`duties/${dutyId}`).get()).data()).toMatchObject({ geo: null, geohash: null });
    await db().doc('organizations/o1/facilities/f1').update({ geo: HOSPITAL });
    await call(updateDuty, 'staff1', { dutyId, expectedVersion: 1, changes: { department: 'Casualty' } });
    expect((await db().doc(`duties/${dutyId}`).get()).data()).toMatchObject({ geo: HOSPITAL, department: 'Casualty' });
  });

  test('placing a facility pin moves its open duties, not finished ones or other facilities, and is audited', async () => {
    await db().doc('organizations/o1').set({ displayName: 'City Care', verificationState: 'approved' });
    await db().doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
    await db().doc('organizations/o1/members/near').set({ role: 'recruiter', status: 'active' });
    const { facilityId } = await call<{ facilityId: string }>(addFacility, 'staff1', {
      organizationId: 'o1', name: 'Main', address: '1 Gandhi Road', city: 'Chennai', latitude: 13.0827, longitude: 80.2707,
    });
    expect((await db().doc(`organizations/o1/facilities/${facilityId}`).get()).data()!.pinned).toBe(false);
    const duty = (id: string, status: string, f = facilityId) => db().doc(`duties/${id}`).set({ organizationId: 'o1', facilityId: f, status, geo: null, geohash: null });
    await duty('open', 'published');
    await duty('draft', 'draft');
    await duty('done', 'completed');
    await duty('elsewhere', 'published', 'f9');

    await expectDomainError(call(setFacilityLocation, 'near', { organizationId: 'o1', facilityId, ...HOSPITAL }), 'PERMISSION_DENIED');
    await expectDomainError(call(setFacilityLocation, 'staff1', { organizationId: 'o1', facilityId: 'nope', ...HOSPITAL }), 'RESOURCE_NOT_FOUND');
    await expectDomainError(call(setFacilityLocation, 'staff1', { organizationId: 'o1', facilityId, latitude: 95, longitude: 0 }), 'VALIDATION_FAILED');
    expect(await call(setFacilityLocation, 'staff1', { organizationId: 'o1', facilityId, ...HOSPITAL })).toMatchObject({ dutiesUpdated: 2 });
    expect((await db().doc(`organizations/o1/facilities/${facilityId}`).get()).data()).toMatchObject({ geo: HOSPITAL, pinned: true });
    const geoOfDuty = async (id: string) => (await db().doc(`duties/${id}`).get()).data()!.geo;
    expect(await geoOfDuty('open')).toEqual(HOSPITAL);
    expect(await geoOfDuty('draft')).toEqual(HOSPITAL);
    expect(await geoOfDuty('done')).toBeNull();
    expect(await geoOfDuty('elsewhere')).toBeNull();
    const audit = await db().collection('auditLogs').where('action', '==', 'FACILITY_LOCATION_SET').get();
    expect(audit.docs[0].data().beforeSummary.geo).toEqual({ latitude: 13.0827, longitude: 80.2707 });
  });
});
