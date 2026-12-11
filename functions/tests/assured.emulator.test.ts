/** Assured deposits: staff-recorded, badge follows the balance, fees settle from it. */
import { adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, MFA } from './helpers/emulator';
import { recordAssuredDeposit, settleDueFromDeposit } from '../src/assured/assuredDeposits';

jest.setTimeout(60_000);
const db = () => adminDb();
const staff = () => ({ isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });

describeWithEmulator('assured deposits', () => {
  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    await db().doc('featureFlags/assured_enabled').set({ enabled: true });
    await db().doc('doctors/doc1').set({ fullName: 'Dr A' });
  });

  test('off by default', async () => {
    await db().doc('featureFlags/assured_enabled').set({ enabled: false });
    await expectDomainError(call(recordAssuredDeposit, 'admin1', { side: 'doctor', id: 'doc1', amountInr: 2000, reference: 'UTR123' }, staff()), 'FEATURE_DISABLED');
  });

  test('badge needs the full deposit; a fee from it drops the badge', async () => {
    let r = await call<{ assured: boolean }>(recordAssuredDeposit, 'admin1', { side: 'doctor', id: 'doc1', amountInr: 1000, reference: 'UTR123' }, staff());
    expect(r.assured).toBe(false);
    r = await call<{ assured: boolean }>(recordAssuredDeposit, 'admin1', { side: 'doctor', id: 'doc1', amountInr: 1000, reference: 'UTR124' }, staff());
    expect(r.assured).toBe(true);
    expect((await db().doc('doctors/doc1').get()).data()!.assured).toBe(true);

    await db().doc('cancellationDues/a1').set({ debtorSide: 'doctor', debtorId: 'doc1', amountPaise: 50000, status: 'owed' });
    await call(settleDueFromDeposit, 'admin1', { assignmentId: 'a1', payoutReference: 'PAYOUT1' }, staff());
    expect((await db().doc('cancellationDues/a1').get()).data()!.status).toBe('paid_from_deposit');
    expect((await db().doc('assuredDeposits/doctor_doc1').get()).data()!.balancePaise).toBe(150000);
    expect((await db().doc('doctors/doc1').get()).data()!.assured).toBe(false);
  });

  test('a fee larger than the deposit is refused; non-staff are refused', async () => {
    await call(recordAssuredDeposit, 'admin1', { side: 'doctor', id: 'doc1', amountInr: 100, reference: 'UTR123' }, staff());
    await db().doc('cancellationDues/a1').set({ debtorSide: 'doctor', debtorId: 'doc1', amountPaise: 50000, status: 'owed' });
    await expectDomainError(call(settleDueFromDeposit, 'admin1', { assignmentId: 'a1', payoutReference: 'PAYOUT1' }, staff()), 'INVALID_STATE_TRANSITION');
    await expect(call(recordAssuredDeposit, 'doc1', { side: 'doctor', id: 'doc1', amountInr: 5000, reference: 'UTR9' })).rejects.toBeDefined();
  });
});
