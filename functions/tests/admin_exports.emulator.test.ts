/** Admin exports, leads and the dues queue. */
import { adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, MFA } from './helpers/emulator';
import { exportAdminData, saveLead, listLeads, listCancellationDuesAdmin } from '../src/admin/exportFunctions';

jest.setTimeout(60_000);
const db = () => adminDb();
const now = () => Math.floor(Date.now() / 1000);
const superAdmin = () => ({ isSuperAdmin: true, auth_time: now(), ...MFA });
const support = () => ({ isSupportAdmin: true, auth_time: now(), ...MFA });

describeWithEmulator('admin data tools', () => {
  beforeAll(() => { adminDb(); });
  beforeEach(async () => { await clearFirestore(); });

  test('exports fixed columns only, pages, and is super-admin only', async () => {
    await db().doc('users/u1').set({ role: 'doctor', status: 'active', phoneNumber: '+910000000000', fcmToken: 'secret' });
    const page = await call<{ rows: Record<string, unknown>[]; nextCursor: string | null }>(exportAdminData, 'sa', { dataset: 'users' }, superAdmin());
    expect(page.rows).toEqual([expect.objectContaining({ uid: 'u1', role: 'doctor' })]);
    expect(JSON.stringify(page.rows)).not.toMatch(/\+91|secret/);
    expect(page.nextCursor).toBeNull();
    const audit = await db().collection('auditLogs').where('action', '==', 'DATA_EXPORTED').get();
    expect(audit.size).toBe(1);
    await expectDomainError(call(exportAdminData, 'sup', { dataset: 'users' }, support()), 'PERMISSION_DENIED');
    await expectDomainError(call(exportAdminData, 'sa', { dataset: 'verificationEvidence' }, superAdmin()), 'VALIDATION_FAILED');
  });

  test('leads are saved, updated and listed', async () => {
    const { leadId } = await call<{ leadId: string }>(saveLead, 'sup', { kind: 'college', name: 'City Medical College', status: 'new' }, support());
    await call(saveLead, 'sup', { leadId, kind: 'college', name: 'City Medical College', status: 'contacted', notes: 'Met the dean' }, support());
    const { leads } = await call<{ leads: { status: string; notes: string }[] }>(listLeads, 'sup', {}, support());
    expect(leads).toEqual([expect.objectContaining({ status: 'contacted', notes: 'Met the dean' })]);
    await expectDomainError(call(saveLead, 'doc1', { kind: 'college', name: 'X college', status: 'new' }), 'PERMISSION_DENIED');
  });

  test('the dues queue shows the debtor deposit', async () => {
    await db().doc('cancellationDues/a1').set({ debtorSide: 'doctor', debtorId: 'doc1', creditorId: 'o1', amountPaise: 50000, status: 'owed' });
    await db().doc('assuredDeposits/doctor_doc1').set({ balancePaise: 200000 });
    const { dues } = await call<{ dues: { depositPaise: number }[] }>(listCancellationDuesAdmin, 'sup', {}, support());
    expect(dues).toEqual([expect.objectContaining({ assignmentId: 'a1', depositPaise: 200000 })]);
  });
});
