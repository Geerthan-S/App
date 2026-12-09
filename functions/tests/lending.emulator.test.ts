/** Lending scaffold: refuses without a partner, and runs the platform side against a stand-in lender. */
import { CONSENT, HOUR, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn } from './helpers/emulator';
import { LendingPolicySchema, BUSINESS_DEFAULTS } from '../src/shared/businessConfig';
import { LendingProvider, lendingProviderFor, setLendingProviderForTests } from '../src/lending/lendingProvider';
import { REQUIRED_CONSENTS, acceptKfs, listFinancingRequests, onAssignmentFinancing, requestInstantPayout } from '../src/lending/lendingFunctions';
import { getBusinessFeatures } from '../src/subscriptions/subscriptionFunctions';

jest.setTimeout(60_000);

const db = () => adminDb();
const flag = (enabled = true) => db().doc('featureFlags/lending_enabled').set({ enabled });
const staffToken = () => ({ isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });
const financing = async () => (await db().doc('financingRequests/a1').get()).data();
const bookingChanged = (from: string, to: string) => (onAssignmentFinancing as unknown as { run: (e: unknown) => Promise<void> }).run({
  params: { assignmentId: 'a1' }, data: { before: { data: () => ({ status: from }) }, after: { data: () => ({ status: to }) } },
});

const KFS = {
  documentUrl: 'https://lender.example/kfs/1', aprPercent: 14.5, totalPayablePaise: 506000, repaymentDueIso: isoIn(240 * HOUR),
  coolingOffUntilIso: isoIn(72 * HOUR), lines: [{ label: 'Interest', value: '₹60' }],
};

describe('lending settings and the empty provider', () => {
  test('the default policy is valid and has no provider; the grievance email is checked', () => {
    expect(LendingPolicySchema.safeParse(BUSINESS_DEFAULTS.lending_policy).success).toBe(true);
    expect(LendingPolicySchema.safeParse({ ...BUSINESS_DEFAULTS.lending_policy, provider: 'acme' }).success).toBe(false);
    expect(LendingPolicySchema.safeParse({ ...BUSINESS_DEFAULTS.lending_policy, grievanceOfficer: { name: 'A', email: 'nope', phone: '' } }).success).toBe(false);
  });

  test('every method of the none provider refuses', async () => {
    const provider = lendingProviderFor(BUSINESS_DEFAULTS.lending_policy) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const method of ['checkEligibility', 'createApplication', 'getKfs', 'acceptOffer', 'notifyWorkCompleted', 'getStatus']) {
      await expect(provider[method]({})).rejects.toMatchObject({ code: 'LENDING_NOT_CONFIGURED' });
    }
  });
});

describeWithEmulator('lending scaffold', () => {
  beforeAll(() => { adminDb(); });
  afterEach(() => setLendingProviderForTests(null));
  beforeEach(async () => {
    await clearFirestore();
    await Promise.all(['staff1', 'staff2', 'doc1'].map(uid => db().doc(`users/${uid}`).set(CONSENT)));
    await db().doc('organizations/o1').set({ displayName: 'City Care' });
    await db().doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
    await db().doc('organizations/o1/members/staff2').set({ role: 'admin', status: 'active' });
    await db().doc('assignments/a1').set({
      doctorId: 'doc1', organizationId: 'o1', status: 'confirmed', termsSnapshot: { amount: 5000, startAt: isoIn(10 * HOUR), endAt: isoIn(18 * HOUR) },
    });
    await db().doc('attendance/a1').set({
      checkIn: { atIso: '2026-12-01T08:02:00.000Z', distanceMeters: 34, discrepancies: [] },
      checkOut: { atIso: '2026-12-01T16:01:00.000Z', distanceMeters: 51, discrepancies: ['EARLY_CHECK_OUT'] },
    });
  });

  test('the flag off refuses', async () => {
    await expectDomainError(call(requestInstantPayout, 'staff1', { assignmentId: 'a1' }), 'FEATURE_DISABLED');
    await expectDomainError(call(acceptKfs, 'staff1', { assignmentId: 'a1', consents: [...REQUIRED_CONSENTS] }), 'FEATURE_DISABLED');
  });

  test('provider none refuses and stores nothing', async () => {
    await flag();
    await expectDomainError(call(requestInstantPayout, 'staff1', { assignmentId: 'a1' }), 'LENDING_NOT_CONFIGURED', 'failed-precondition');
    expect(await financing()).toBeUndefined();
    await expectDomainError(call(requestInstantPayout, 'doc1', { assignmentId: 'a1' }), 'PERMISSION_DENIED');
    const features = await call<{ lending: { configured: boolean }; flags: Record<string, boolean> }>(getBusinessFeatures, 'staff1', {});
    expect(features).toMatchObject({ lending: { configured: false }, flags: { lending_enabled: true } });
  });

  test('completion with a draft request records the attendance proof, claims nothing, and leaves the status alone', async () => {
    await db().doc('financingRequests/a1').set({ status: 'draft', borrowerUid: 'staff1', payeeDoctorId: 'doc1', amountPaise: 500000 });
    await bookingChanged('in_progress', 'completed');
    expect(await financing()).toMatchObject({
      status: 'draft',
      attendanceProof: {
        assignmentId: 'a1', checkInAtIso: '2026-12-01T08:02:00.000Z', checkInDistanceMeters: 34,
        checkOutAtIso: '2026-12-01T16:01:00.000Z', checkOutDistanceMeters: 51, discrepancies: ['EARLY_CHECK_OUT'],
      },
      workNotification: { sent: false, reason: 'LENDING_NOT_CONFIGURED' },
    });
    await bookingChanged('completed', 'completed');
  });

  test('a booking without a request, or one that is cancelled, leaves nothing to pay', async () => {
    await bookingChanged('in_progress', 'completed');
    expect(await financing()).toBeUndefined();
    await db().doc('financingRequests/a1').set({ status: 'accepted', borrowerUid: 'staff1', payeeDoctorId: 'doc1' });
    await bookingChanged('confirmed', 'cancelled');
    expect(await financing()).toMatchObject({ status: 'cancelled', cancelledReason: 'BOOKING_CANCELLED' });
    await db().doc('financingRequests/a1').set({ status: 'disbursed_by_lender', borrowerUid: 'staff1', payeeDoctorId: 'doc1' });
    await bookingChanged('confirmed', 'cancelled');
    expect((await financing())!.status).toBe('disbursed_by_lender'); // only the lender changes it now
  });

  describe('with a lender connected (stand-in)', () => {
    const lender = () => {
      const calls: [string, unknown][] = [];
      const provider: LendingProvider = {
        checkEligibility: async terms => { calls.push(['eligibility', terms]); return { eligible: true }; },
        createApplication: async terms => { calls.push(['application', terms]); return { lenderRef: 'LN-1' }; },
        getKfs: async ref => { calls.push(['kfs', ref]); return KFS; },
        acceptOffer: async (ref, consents) => { calls.push(['accept', { ref, consents }]); },
        notifyWorkCompleted: async (ref, proof) => { calls.push(['work', { ref, proof }]); },
        getStatus: async () => ({ status: 'pending' }),
      };
      setLendingProviderForTests(provider);
      return { calls, provider };
    };
    beforeEach(() => flag());

    test('KFS, consents, completion: each step in order, with the proof passed on', async () => {
      const { calls } = lender();
      expect(await call(requestInstantPayout, 'staff1', { assignmentId: 'a1' })).toMatchObject({ status: 'kfs_shown', replayed: false });
      expect(await financing()).toMatchObject({ status: 'kfs_shown', amountPaise: 500000, lenderRef: 'LN-1', borrowerUid: 'staff1', payeeDoctorId: 'doc1' });
      expect(JSON.stringify(await financing())).not.toContain('14.5'); // loan terms stay in private/kfs
      expect((await db().doc('financingRequests/a1/private/kfs').get()).data()).toMatchObject({ aprPercent: 14.5, borrowerUid: 'staff1' });
      expect(await call(requestInstantPayout, 'staff1', { assignmentId: 'a1' })).toMatchObject({ replayed: true });
      await expectDomainError(call(requestInstantPayout, 'staff2', { assignmentId: 'a1' }), 'INVALID_STATE_TRANSITION');

      for (const uid of ['doc1', 'staff2']) {
        await expectDomainError(call(acceptKfs, uid, { assignmentId: 'a1', consents: [...REQUIRED_CONSENTS] }), 'PERMISSION_DENIED');
      }
      await expectDomainError(call(acceptKfs, 'staff1', { assignmentId: 'a1' }), 'VALIDATION_FAILED');
      await expectDomainError(call(acceptKfs, 'staff1', { assignmentId: 'a1', consents: REQUIRED_CONSENTS.slice(1) }), 'VALIDATION_FAILED');
      expect(calls.some(([name]) => name === 'accept')).toBe(false);
      await call(acceptKfs, 'staff1', { assignmentId: 'a1', consents: [...REQUIRED_CONSENTS] });
      const accepted = (await financing())!;
      expect(accepted.status).toBe('accepted');
      expect(accepted.consentLog.map((c: { code: string }) => c.code)).toEqual([...REQUIRED_CONSENTS]);

      await bookingChanged('in_progress', 'completed');
      expect(await financing()).toMatchObject({ status: 'work_completed', workNotification: { sent: true, reason: null } });
      expect(calls.filter(([name]) => name === 'work')).toEqual([['work', { ref: 'LN-1', proof: expect.objectContaining({ checkInDistanceMeters: 34 }) }]]);
      await bookingChanged('in_progress', 'completed'); // repeated event
      expect(calls.filter(([name]) => name === 'work')).toHaveLength(1);
      // No money moved through the platform at any point.
      expect((await db().collection('ledgerEntries').get()).empty).toBe(true);
      expect((await db().collection('paymentOrders').get()).empty).toBe(true);

      const list = await call<{ requests: unknown[]; configured: boolean }>(listFinancingRequests, 'admin1', {}, staffToken());
      expect(list).toMatchObject({ configured: true, requests: [{ assignmentId: 'a1', status: 'work_completed' }] });
      await expectDomainError(call(listFinancingRequests, 'staff1', {}), 'PERMISSION_DENIED');
    });

    test('a refusal, a started shift and an unreachable lender are reported, not hidden', async () => {
      const { provider } = lender();
      provider.checkEligibility = async () => ({ eligible: false, reason: 'Limit reached' });
      await expectDomainError(call(requestInstantPayout, 'staff1', { assignmentId: 'a1' }), 'INVALID_STATE_TRANSITION');
      expect(await financing()).toBeUndefined();

      await db().doc('assignments/a1').update({ 'termsSnapshot.startAt': isoIn(-HOUR) });
      await expectDomainError(call(requestInstantPayout, 'staff1', { assignmentId: 'a1' }), 'INVALID_STATE_TRANSITION');

      await db().doc('financingRequests/a1').set({ status: 'accepted', borrowerUid: 'staff1', payeeDoctorId: 'doc1', lenderRef: 'LN-1' });
      provider.notifyWorkCompleted = async () => { throw new Error('timeout'); };
      await bookingChanged('in_progress', 'completed');
      expect(await financing()).toMatchObject({ status: 'accepted', workNotification: { sent: false, reason: 'LENDER_UNREACHABLE' } });
    });
  });
});
