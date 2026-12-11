/** Duty pay status (pending → reported → paid on time / late) and overtime agreed by both sides. */
import { adminDb, call, clearFirestore, CONSENT, describeWithEmulator, expectDomainError, HOUR } from './helpers/emulator';
import { confirmDutyPayment, daysLate, markDutyPaid, proposeOvertime, respondToOvertime } from '../src/assignments/dutyPayments';
import { completeAssignment } from '../src/assignments/assignmentFunctions';
import { getProfileHistory } from '../src/profiles/trackRecord';

jest.setTimeout(60_000);
const db = () => adminDb();
const asg = async () => (await db().doc('assignments/a1').get()).data()!;
const DAY = 24 * HOUR;

test('days late counts whole days after the due date', () => {
  const due = '2026-12-10T00:00:00.000Z';
  expect(daysLate(due, Date.parse('2026-12-09T10:00:00Z'))).toBe(0);
  expect(daysLate(due, Date.parse('2026-12-10T01:00:00Z'))).toBe(1);
  expect(daysLate(due, Date.parse('2026-12-13T00:00:00Z'))).toBe(3);
});

describeWithEmulator('duty payments and overtime', () => {
  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    for (const uid of ['doc1', 'staff1', 'viewer']) await db().doc(`users/${uid}`).set(CONSENT, { merge: true });
    await db().doc('doctors/doc1').set({ fullName: 'Dr Asha', isVerified: true });
    await db().doc('organizations/o1').set({ displayName: 'City Care', verificationState: 'approved' });
    await db().doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
    const start = new Date(Date.now() - 10 * HOUR).toISOString();
    await db().doc('assignments/a1').set({
      assignmentId: 'a1', dutyId: 'd1', organizationId: 'o1', doctorId: 'doc1', status: 'in_progress', version: 1,
      termsSnapshot: { amount: 5000, startAt: start, endAt: new Date(Date.now() - 2 * HOUR).toISOString() },
      updatedAt: new Date(),
    });
  });

  test('completion opens a pending payment; poster reports it, doctor confirms: on time', async () => {
    await call(completeAssignment, 'staff1', { assignmentId: 'a1' });
    const pending = (await asg()).dutyPayment;
    expect(pending.status).toBe('pending');
    expect(Date.parse(pending.dueAt) - Date.now()).toBeGreaterThan(2.9 * DAY);

    await expectDomainError(call(markDutyPaid, 'doc1', { assignmentId: 'a1' }), 'PERMISSION_DENIED');
    await call(markDutyPaid, 'staff1', { assignmentId: 'a1' });
    await expectDomainError(call(confirmDutyPayment, 'staff1', { assignmentId: 'a1', received: true }), 'PERMISSION_DENIED');
    const done = await call<{ daysLate: number }>(confirmDutyPayment, 'doc1', { assignmentId: 'a1', received: true });
    expect(done.daysLate).toBe(0);
    const history = await call<{ entries: { outcome: string }[] }>(getProfileHistory, 'viewer', { side: 'organization', id: 'o1' });
    expect(history.entries[0].outcome).toBe('completed_on_time');
  });

  test('a report after the due date counts as late; "not received" sends it back to pending', async () => {
    await db().doc('assignments/a1').update({ status: 'completed', dutyPayment: { status: 'pending', dueAt: new Date(Date.now() - 2.5 * DAY).toISOString() } });
    await call(markDutyPaid, 'staff1', { assignmentId: 'a1' });
    await call(confirmDutyPayment, 'doc1', { assignmentId: 'a1', received: false });
    expect((await asg()).dutyPayment.status).toBe('pending');
    const history = await call<{ entries: { outcome: string }[] }>(getProfileHistory, 'viewer', { side: 'doctor', id: 'doc1' });
    expect(history.entries[0].outcome).toBe('payment_pending');

    await call(markDutyPaid, 'staff1', { assignmentId: 'a1' });
    const done = await call<{ daysLate: number }>(confirmDutyPayment, 'doc1', { assignmentId: 'a1', received: true });
    expect(done.daysLate).toBe(3);
    await expectDomainError(call(markDutyPaid, 'staff1', { assignmentId: 'a1' }), 'INVALID_STATE_TRANSITION');
  });

  test('overtime counts only once the other side agrees', async () => {
    await expectDomainError(call(proposeOvertime, 'viewer', { assignmentId: 'a1', extraHours: 2, extraAmountInr: 1000 }), 'PERMISSION_DENIED');
    await call(proposeOvertime, 'doc1', { assignmentId: 'a1', extraHours: 2, extraAmountInr: 1000 });
    await expectDomainError(call(proposeOvertime, 'staff1', { assignmentId: 'a1', extraHours: 1, extraAmountInr: 500 }), 'INVALID_STATE_TRANSITION');
    await expectDomainError(call(respondToOvertime, 'doc1', { assignmentId: 'a1', accept: true }), 'PERMISSION_DENIED');
    expect((await asg()).agreedTotalInr).toBeUndefined();

    const yes = await call<{ agreedTotalInr: number }>(respondToOvertime, 'staff1', { assignmentId: 'a1', accept: true });
    expect(yes.agreedTotalInr).toBe(6000);
    await call(proposeOvertime, 'staff1', { assignmentId: 'a1', extraHours: 1, extraAmountInr: 500 });
    await call(respondToOvertime, 'doc1', { assignmentId: 'a1', accept: false });
    const after = await asg();
    expect(after).toMatchObject({ agreedTotalInr: 6000, overtimeHours: 2 });
    expect(after.overtime.history).toHaveLength(2);
    expect(after.termsSnapshot.amount).toBe(5000);
  });
});
