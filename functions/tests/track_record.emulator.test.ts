import { Timestamp } from 'firebase-admin/firestore';
import { adminDb, call, clearFirestore, CONSENT, describeWithEmulator, expectDomainError } from './helpers/emulator';
import { getDoctorPublicProfile } from '../src/profiles/trackRecord';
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
});
