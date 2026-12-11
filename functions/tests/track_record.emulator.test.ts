import { Timestamp } from 'firebase-admin/firestore';
import { adminDb, call, clearFirestore, CONSENT, describeWithEmulator, expectDomainError } from './helpers/emulator';
import { getDoctorPublicProfile, getProfileHistory, historyEntry, standingOf } from '../src/profiles/trackRecord';
import { getHospitalProfile } from '../src/hospitals/hospitalFunctions';

const db = adminDb;
const at = (minutesAgo: number) => Timestamp.fromMillis(Date.now() - minutesAgo * 60_000);

const asg = (id: string, status: string, minutesAgo: number, extra: Record<string, unknown> = {}) =>
  db().doc(`assignments/${id}`).set({
    doctorId: 'd1', organizationId: 'o1', status, specialtyName: 'Emergency Medicine', facilityName: 'Main campus',
    termsSnapshot: { startAt: new Date(Date.now() - minutesAgo * 60_000).toISOString() },
    updatedAt: at(minutesAgo), ...extra,
  });

describeWithEmulator('track record', () => {
  beforeEach(async () => {
    await clearFirestore();
    await db().doc('users/viewer').set(CONSENT);
    await db().doc('doctors/d1').set({ fullName: 'Dr. Asha Raman', qualification: 'MBBS', primarySpecialty: 'Emergency Medicine', isVerified: true });
    await db().doc('doctors/d2').set({ fullName: 'Dr. Unverified', isVerified: false });
    await db().doc('organizations/o1').set({ displayName: 'City Care', verificationState: 'approved' });

    await asg('a1', 'completed', 10);
    await db().doc('attendance/a1').set({ checkIn: { discrepancies: ['LATE_CHECK_IN'], deviationMinutes: 25 } });
    await asg('a2', 'cancelled', 20, { cancelledConfirmedBy: 'doctor' });
    await asg('a3', 'completed', 30);
    await db().doc('attendance/a3').set({ checkIn: { discrepancies: [], deviationMinutes: 2 } });
    await asg('a4', 'cancelled', 40); // an offer declined before it was accepted: not counted
    await asg('a5', 'confirmed', 5);
    await asg('a6', 'cancelled', 50, { cancelledConfirmedBy: 'poster' });

    await db().doc('feedback/f1').set({ targetId: 'd1', targetType: 'doctor', rating: 4, comment: 'Reliable', reviewerName: 'City Care', authorId: 'staff9', createdAt: at(9) });
    await db().doc('feedback/f2').set({ targetId: 'd1', targetType: 'doctor', rating: 5, comment: 'Excellent', reviewerName: 'City Care', authorId: 'staff9', createdAt: at(8) });

    await db().doc('duties/p1').set({ organizationId: 'o1', status: 'published' });
    await db().doc('duties/p2').set({ organizationId: 'o1', status: 'completed' });
    await db().doc('duties/p3').set({ organizationId: 'o1', status: 'draft' });
  });

  test('a doctor profile counts completed, upcoming and broken bookings, rating and the last three duties', async () => {
    const profile = await call<Record<string, any>>(getDoctorPublicProfile, 'viewer', { doctorId: 'd1' });
    expect(profile).toMatchObject({ fullName: 'Dr. Asha Raman', verified: true });
    expect(profile.trackRecord).toMatchObject({
      completed: 2, upcoming: 1, cancelled: 1, cancellationRate: 0.25, rating: { count: 2, average: 4.5 },
    });
    expect(profile.trackRecord.recent.map((r: any) => [r.status, r.lateMinutes, r.cancelledBy])).toEqual([
      ['completed', 25, null],
      ['cancelled', null, 'doctor'],
      ['completed', 0, null],
    ]);
    expect(profile.reviews.map((r: any) => r.rating)).toEqual([5, 4]);
    // Reviewer accounts and cancellation reasons are never exposed.
    expect(JSON.stringify(profile)).not.toMatch(/staff9|cancellationReason/);
  });

  test('unverified or unknown doctors are not shown', async () => {
    await expectDomainError(call(getDoctorPublicProfile, 'viewer', { doctorId: 'd2' }), 'RESOURCE_NOT_FOUND');
    await expectDomainError(call(getDoctorPublicProfile, 'viewer', { doctorId: 'nobody' }), 'RESOURCE_NOT_FOUND');
    await expectDomainError(call(getDoctorPublicProfile, null, { doctorId: 'd1' }), 'AUTH_REQUIRED');
  });

  test('a hospital profile adds duties posted and its own broken bookings', async () => {
    const profile = await call<Record<string, any>>(getHospitalProfile, 'viewer', { organizationId: 'o1' });
    expect(profile.trackRecord).toMatchObject({ dutiesPosted: 2, completed: 2, upcoming: 1, cancelled: 1 });
  });

  test('the history pages every finished duty with its outcome and only a reason category', async () => {
    await asg('a2', 'cancelled', 20, { cancelledConfirmedBy: 'doctor', cancellationReason: 'ILLNESS', cancellationNote: 'fever 39C' });
    const first = await call<Record<string, any>>(getProfileHistory, 'viewer', { side: 'doctor', id: 'd1' });
    expect(first.entries.map((e: any) => [e.assignmentId, e.outcome, e.cancellationCategory])).toEqual([
      ['a1', 'completed', null], ['a2', 'cancelled', 'personal'], ['a3', 'completed', null],
      ['a4', 'cancelled', null], ['a6', 'cancelled', null],
    ]);
    expect(first.nextCursor).toBeNull();
    expect(JSON.stringify(first)).not.toMatch(/fever|ILLNESS/);
    await expectDomainError(call(getProfileHistory, 'viewer', { side: 'doctor', id: 'd2' }), 'RESOURCE_NOT_FOUND');
  });

  test('payment status decides on time, delayed and pending', () => {
    const done = (dutyPayment?: Record<string, unknown>) => historyEntry('x', { status: 'completed', dutyPayment });
    expect(done({ status: 'paid', daysLate: 0 }).outcome).toBe('completed_on_time');
    expect(done({ status: 'paid', daysLate: 3 })).toMatchObject({ outcome: 'completed_delayed', paymentDaysLate: 3 });
    expect(done({ status: 'pending' }).outcome).toBe('payment_pending');
    expect(done().outcome).toBe('completed');
  });

  test('member since, posted duties of a solo doctor, and the solo doctor link', async () => {
    await db().doc('doctors/d1').set({ createdAt: at(60 * 24 * 90) }, { merge: true });
    await db().doc('organizations/solo1').set({ displayName: 'Dr Asha', verificationState: 'approved', organizationType: 'solo_practice', soloDoctorId: 'd1' });
    await db().doc('duties/s1').set({ organizationId: 'solo1', status: 'published' });
    const profile = await call<Record<string, any>>(getDoctorPublicProfile, 'viewer', { doctorId: 'd1' });
    expect(profile.memberSince).toMatch(/^\d{4}-/);
    expect(profile.trackRecord.dutiesPosted).toBe(1);
    const solo = await call<Record<string, any>>(getHospitalProfile, 'viewer', { organizationId: 'solo1' });
    expect(solo.soloDoctorId).toBe('d1');
  });

  test('standing drops with cancellations and low ratings', () => {
    expect(standingOf(2, 0, 5)).toBe('new');
    expect(standingOf(10, 0.05, 4.6)).toBe('good');
    expect(standingOf(10, 0.2, 4.6)).toBe('fair');
    expect(standingOf(10, 0.05, 3.5)).toBe('fair');
    expect(standingOf(10, 0.4, 5)).toBe('poor');
    expect(standingOf(10, null, 2.5)).toBe('poor');
  });
});
