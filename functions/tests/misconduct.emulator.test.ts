/** Private misconduct reports: only the two sides of a confirmed booking, staff-only. */
import { adminDb, call, clearFirestore, CONSENT, describeWithEmulator, expectDomainError } from './helpers/emulator';
import { reportDutyMisconduct } from '../src/moderation/reportFunctions';

jest.setTimeout(60_000);
const db = () => adminDb();
const WHAT = 'Smelled strongly of alcohol at the start of the night shift';

describeWithEmulator('misconduct reports', () => {
  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    for (const uid of ['doc1', 'staff1', 'other']) await db().doc(`users/${uid}`).set(CONSENT, { merge: true });
    await db().doc('organizations/o1/members/staff1').set({ role: 'owner', status: 'active' });
    await db().doc('assignments/a1').set({ organizationId: 'o1', doctorId: 'doc1', dutyId: 'd1', status: 'completed' });
  });

  test('the poster reports the doctor; it is high priority, staff-only and filed once', async () => {
    const first = await call<{ reportId: string; duplicate: boolean }>(reportDutyMisconduct, 'staff1', { assignmentId: 'a1', category: 'substance_use', details: WHAT });
    const report = (await db().doc(`moderationReports/${first.reportId}`).get()).data()!;
    expect(report).toMatchObject({ kind: 'misconduct', targetType: 'user', targetId: 'doc1', priority: 'high', status: 'open', reporterSide: 'poster' });
    const again = await call<{ duplicate: boolean }>(reportDutyMisconduct, 'staff1', { assignmentId: 'a1', category: 'other', details: WHAT });
    expect(again.duplicate).toBe(true);
  });

  test('the doctor reports the organization', async () => {
    const r = await call<{ reportId: string }>(reportDutyMisconduct, 'doc1', { assignmentId: 'a1', category: 'harassment', details: WHAT });
    expect((await db().doc(`moderationReports/${r.reportId}`).get()).data()).toMatchObject({ targetType: 'organization', targetId: 'o1' });
  });

  test('outsiders, short reports and unconfirmed bookings are refused', async () => {
    await expectDomainError(call(reportDutyMisconduct, 'other', { assignmentId: 'a1', category: 'fraud', details: WHAT }), 'PERMISSION_DENIED');
    await expectDomainError(call(reportDutyMisconduct, 'doc1', { assignmentId: 'a1', category: 'fraud', details: 'bad' }), 'VALIDATION_FAILED');
    await expectDomainError(call(reportDutyMisconduct, 'doc1', { assignmentId: 'a1', category: 'gossip', details: WHAT }), 'VALIDATION_FAILED');
    await db().doc('assignments/a1').update({ status: 'selected' });
    await expectDomainError(call(reportDutyMisconduct, 'doc1', { assignmentId: 'a1', category: 'fraud', details: WHAT }), 'INVALID_STATE_TRANSITION');
  });
});
