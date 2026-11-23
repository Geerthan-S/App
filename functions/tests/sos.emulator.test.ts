/** SOS: incident, hospital alert, contacts, live location, staff response and the public tracking page. */
import {
  CONSENT, HOUR, MFA, adminDb, call, clearFirestore, describeWithEmulator, expectDomainError, isoIn,
} from './helpers/emulator';
import { acknowledgeSos, cancelSos, listSosIncidents, resolveSos, setEmergencyContacts, triggerSos, updateSosLocation } from '../src/sos/sosFunctions';
import { firstNameOf, renderSosTrack, sosTrack } from '../src/sos/sosTrack';
import { SMS_NOT_CONFIGURED, sendToContacts } from '../src/sos/smsProvider';
import { SAFETY_CHANNEL_ID, buildPush, resolveRecipients } from '../src/notifications/outboxWorker';
import { shouldPush } from '../src/notifications/preferences';

jest.setTimeout(90_000);

const db = () => adminDb();
const staffToken = () => ({ isSupportAdmin: true, auth_time: Math.floor(Date.now() / 1000), ...MFA });
const HERE = { latitude: 13.0604, longitude: 80.2496, accuracyMeters: 8 };
const incidentOf = async (id: string) => (await db().doc(`sosIncidents/${id}`).get()).data()!;

describe('SOS rules', () => {
  test('an SOS is pushed through mutes and quiet hours', () => {
    const quiet = { mutedCategories: ['general'], quietHours: { enabled: true, start: '00:00', end: '23:59' } };
    expect(shouldPush('sos.triggered', quiet)).toBe(true);
    expect(shouldPush('attendance.check_in', quiet)).toBe(false);
  });

  test('an SOS push is urgent and on the safety channel; ordinary pushes are not', () => {
    const sos = buildPush({ eventType: 'sos.triggered', title: 'SOS', body: 'Help', payload: { incidentId: 'i1' } });
    expect(sos).toMatchObject({
      android: { priority: 'high', notification: { channelId: SAFETY_CHANNEL_ID } },
      data: { incidentId: 'i1', eventType: 'sos.triggered' },
    });
    expect(buildPush({ eventType: 'cancellation.requested', title: 'a', body: 'b' }).android).toEqual({ priority: 'high' });
    expect(buildPush({ eventType: 'duty.early_access', title: 'a', body: 'b' }).android).toBeUndefined();
    // A payload cannot overwrite the event type.
    expect(buildPush({ eventType: 'chat.message', title: 'a', body: 'b', payload: { eventType: 'sos.triggered' } }).data!.eventType).toBe('chat.message');
  });

  test('one failing message does not stop the others, and failures are recorded', async () => {
    const contacts = [{ name: 'A', phone: '+919800000001' }, { name: 'B', phone: '+919800000002' }];
    const results = await sendToContacts({
      send: async ({ to }) => { if (to.endsWith('1')) throw new Error('gateway down'); return { sent: true }; },
    }, contacts, 'help');
    expect(results.map(r => [r.name, r.sent, r.reason])).toEqual([['A', false, 'SMS_SEND_FAILED'], ['B', true, null]]);
    expect(JSON.stringify(results)).not.toContain('+9198');
  });

  test('only a first name is shown', () => {
    expect(['Dr. Asha Menon', 'dr Ravi', 'Meera', '', undefined].map(firstNameOf)).toEqual(['Asha', 'Ravi', 'Meera', 'A doctor', 'A doctor']);
  });
});

describeWithEmulator('SOS', () => {
  const shift = (status = 'in_progress', doctorId = 'doc1', id = 'a1') => db().doc(`assignments/${id}`).set({
    assignmentId: id, doctorId, organizationId: 'o1', facilityName: 'Main', specialtyName: 'EM', status,
    termsSnapshot: { startAt: isoIn(-HOUR), endAt: isoIn(7 * HOUR) },
  });
  const trigger = (uid = 'doc1', data: Record<string, unknown> = { location: HERE }) =>
    call<{ incidentId: string; replayed: boolean; hospitalAlerted: boolean; contactsTexted: number; trackUrl: string }>(triggerSos, uid, data);
  const alerts = async (type: string) => (await db().collection('notificationOutbox').where('eventType', '==', type).get()).docs.map(d => d.data());

  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    await db().doc('featureFlags/sos_enabled').set({ enabled: true });
    await db().doc('users/doc1').set({ ...CONSENT, phoneNumber: '+919811111111' });
    await db().doc('doctors/doc1').set({ fullName: 'Dr. Asha Menon', isVerified: false });
    await db().doc('doctors/doc2').set({ fullName: 'Dr. Other', isVerified: true });
    await db().doc('organizations/o1').set({ displayName: 'City <Care>' });
  });

  test('emergency contacts: up to three, full numbers, removable while the module is off', async () => {
    const contact = (n: number) => ({ name: `Person ${n}`, phone: `+91980000000${n}` });
    await expectDomainError(call(setEmergencyContacts, 'doc1', { contacts: [{ name: 'A', phone: '+919800000001' }] }), 'VALIDATION_FAILED');
    await expectDomainError(call(setEmergencyContacts, 'doc1', { contacts: [{ name: 'Asha', phone: '9800000001' }] }), 'VALIDATION_FAILED');
    await expectDomainError(call(setEmergencyContacts, 'doc1', { contacts: [contact(1), contact(1)] }), 'VALIDATION_FAILED');
    await expectDomainError(call(setEmergencyContacts, 'doc1', { contacts: [1, 2, 3, 4].map(contact) }), 'VALIDATION_FAILED');
    await call(setEmergencyContacts, 'doc1', { contacts: [1, 2, 3].map(contact) });
    expect((await db().doc('users/doc1').get()).data()!.emergencyContacts).toHaveLength(3);
    await db().doc('featureFlags/sos_enabled').set({ enabled: false });
    await expectDomainError(call(setEmergencyContacts, 'doc1', { contacts: [contact(1)] }), 'FEATURE_DISABLED');
    await call(setEmergencyContacts, 'doc1', { contacts: [] });
    expect((await db().doc('users/doc1').get()).data()!.emergencyContacts).toEqual([]);
  });

  test('triggering links the shift in progress, alerts the hospital and records SMS as not sent', async () => {
    await call(setEmergencyContacts, 'doc1', { contacts: [{ name: 'Mother', phone: '+919800000001' }] });
    await shift();
    const result = await trigger();
    expect(result).toMatchObject({ replayed: false, hospitalAlerted: true, contactsTexted: 0 });
    const incident = await incidentOf(result.incidentId);
    expect(incident).toMatchObject({ doctorId: 'doc1', assignmentId: 'a1', organizationId: 'o1', status: 'active' });
    expect(incident.locations).toHaveLength(1);
    expect(incident.smsResults).toMatchObject([{ name: 'Mother', phoneLast4: '0001', sent: false, reason: SMS_NOT_CONFIGURED }]);
    expect(incident.timeline.map((t: { action: string }) => t.action)).toEqual(['triggered', 'contacts_texted']);
    expect(result.trackUrl).toContain(incident.trackToken);
    const [alert] = await alerts('sos.triggered');
    expect(alert).toMatchObject({ targetOrganizationId: 'o1', payload: { assignmentId: 'a1' } });
    expect(JSON.stringify(alert)).not.toContain(incident.trackToken);

    const again = await trigger('doc1', { location: { ...HERE, latitude: 13.07 } });
    expect(again).toMatchObject({ incidentId: result.incidentId, replayed: true });
    expect((await incidentOf(result.incidentId)).locations).toHaveLength(2);
    expect(await alerts('sos.triggered')).toHaveLength(1);
  });

  test('every active member of the hospital is told, whatever their role; other events keep their audience', async () => {
    for (const [uid, role, status] of [['own', 'owner', 'active'], ['ops', 'operations', 'active'], ['mem', 'member', 'active'], ['gone', 'admin', 'removed']]) {
      await db().doc(`organizations/o1/members/${uid}`).set({ role, status });
    }
    expect((await resolveRecipients({ targetOrganizationId: 'o1', eventType: 'sos.triggered' })).sort()).toEqual(['mem', 'ops', 'own']);
    expect(await resolveRecipients({ targetOrganizationId: 'o1', eventType: 'application.submitted' })).toEqual(['own']);
  });

  test('works without a shift or a location; refuses non-doctors, other people\'s shifts and a switched-off module', async () => {
    await shift('in_progress', 'doc2', 'a2');
    const result = await trigger('doc1', { assignmentId: 'a2' });
    expect(result.hospitalAlerted).toBe(false);
    expect(await incidentOf(result.incidentId)).toMatchObject({ assignmentId: null, locations: [] });
    await expectDomainError(trigger('stranger'), 'PERMISSION_DENIED');
    await db().doc('featureFlags/sos_enabled').set({ enabled: false });
    await expectDomainError(trigger('doc2'), 'FEATURE_DISABLED');
  });

  test('location updates append, are capped at 200, belong to the doctor, and stop after closing', async () => {
    const { incidentId } = await trigger();
    await call(updateSosLocation, 'doc1', { incidentId, location: { ...HERE, latitude: 13.1 } });
    expect((await incidentOf(incidentId)).locations).toHaveLength(2);
    await expectDomainError(call(updateSosLocation, 'doc2', { incidentId, location: HERE }), 'RESOURCE_NOT_FOUND');

    await db().doc(`sosIncidents/${incidentId}`).update({ locations: Array.from({ length: 200 }, (_, i) => ({ ...HERE, atIso: isoIn(-i * 1000), n: i })) });
    await call(updateSosLocation, 'doc1', { incidentId, location: { ...HERE, latitude: 13.2 } });
    const { locations } = await incidentOf(incidentId);
    expect(locations).toHaveLength(200);
    expect(locations[0].n).toBe(1);
    expect(locations[199].latitude).toBe(13.2);

    await call(cancelSos, 'doc1', { incidentId, reason: 'I am safe' });
    expect(await call(updateSosLocation, 'doc1', { incidentId, location: HERE })).toMatchObject({ status: 'cancelled' });
    expect((await incidentOf(incidentId)).locations).toHaveLength(200);
  });

  test('the doctor ends it with a reason and the hospital is told', async () => {
    await shift();
    const { incidentId } = await trigger();
    await expectDomainError(call(cancelSos, 'doc2', { incidentId, reason: 'x y' }), 'RESOURCE_NOT_FOUND');
    await expectDomainError(call(cancelSos, 'doc1', { incidentId, reason: '' }), 'VALIDATION_FAILED');
    await call(cancelSos, 'doc1', { incidentId, reason: 'Pressed by mistake' });
    expect(await incidentOf(incidentId)).toMatchObject({ status: 'cancelled', cancelReason: 'Pressed by mistake' });
    expect((await alerts('sos.cancelled'))[0].targetOrganizationId).toBe('o1');
    expect((await trigger()).replayed).toBe(false);
  });

  test('staff see, acknowledge and resolve; late responses are marked overdue', async () => {
    await shift();
    const { incidentId } = await trigger();
    await expectDomainError(call(listSosIncidents, 'doc1', {}), 'PERMISSION_DENIED');
    await db().doc(`sosIncidents/${incidentId}`).update({ createdAt: new Date(Date.now() - 6 * 60000) });
    const list = () => call<{ enabled: boolean; incidents: { incidentId: string; overdue: boolean; status: string; organizationName: string }[] }>(listSosIncidents, 'admin1', {}, staffToken());
    expect(await list()).toMatchObject({ enabled: true, incidents: [{ incidentId, overdue: true, organizationName: 'City <Care>' }] });
    expect(JSON.stringify(await list())).not.toContain((await incidentOf(incidentId)).trackToken);

    await call(acknowledgeSos, 'admin1', { incidentId }, staffToken());
    await expectDomainError(call(acknowledgeSos, 'admin1', { incidentId }, staffToken()), 'INVALID_STATE_TRANSITION');
    expect((await list()).incidents[0]).toMatchObject({ status: 'acknowledged', overdue: false });
    expect((await alerts('sos.acknowledged'))[0].targetUserId).toBe('doc1');
    await expectDomainError(call(resolveSos, 'admin1', { incidentId }, staffToken()), 'VALIDATION_FAILED');
    await call(resolveSos, 'admin1', { incidentId, note: 'Spoke to the doctor, safe' }, staffToken());
    expect(await incidentOf(incidentId)).toMatchObject({ status: 'resolved', resolutionNote: 'Spoke to the doctor, safe' });
    expect((await list()).incidents).toEqual([]);
    const closed = await call<{ incidents: unknown[] }>(listSosIncidents, 'admin1', { tab: 'closed' }, staffToken());
    expect(closed.incidents).toHaveLength(1);
  });

  describe('tracking page', () => {
    const tokenOf = async (incidentId: string) => (await incidentOf(incidentId)).trackToken as string;

    test('serves the minimum while active: first name, hospital, last position', async () => {
      await shift();
      const { incidentId } = await trigger();
      const { status, html } = await renderSosTrack(await tokenOf(incidentId));
      expect(status).toBe(200);
      expect(html).toContain('Asha pressed SOS');
      expect(html).toContain('City &lt;Care&gt;');
      expect(html).toContain('query=13.0604,80.2496');
      expect(html).toContain('http-equiv="refresh" content="30"');
      for (const secret of ['Menon', '+9198', 'doc1', incidentId]) expect(html).not.toContain(secret);
      await call(acknowledgeSos, 'admin1', { incidentId }, staffToken());
      expect((await renderSosTrack(await tokenOf(incidentId))).status).toBe(200);
    });

    test('is gone when unknown, malformed, expired, resolved or cancelled', async () => {
      const { incidentId } = await trigger();
      const token = await tokenOf(incidentId);
      for (const bad of ['nope', undefined, ['a', 'b'], 'x'.repeat(32), '../../etc']) expect((await renderSosTrack(bad)).status).toBe(404);
      expect((await renderSosTrack(token, Date.now() + 25 * HOUR)).status).toBe(404);
      await call(resolveSos, 'admin1', { incidentId, note: 'Handled' }, staffToken());
      expect((await renderSosTrack(token)).status).toBe(404);
      const next = await trigger();
      const nextToken = await tokenOf(next.incidentId);
      await call(cancelSos, 'doc1', { incidentId: next.incidentId, reason: 'Safe' });
      expect((await renderSosTrack(nextToken)).status).toBe(404);
    });

    test('over HTTP: GET only, never cached, locked-down headers', async () => {
      const { incidentId } = await trigger();
      const send = async (method: string, t?: string) => {
        const out: { status: number; body: string; headers: Record<string, string> } = { status: 200, body: '', headers: {} };
        await new Promise<void>(done => {
          const res = {
            set: (h: Record<string, string>) => { Object.assign(out.headers, h); return res; },
            status: (s: number) => { out.status = s; return res; },
            send: (b: string) => { out.body = b; done(); return res; },
            on: () => res, setHeader: () => res, getHeader: () => undefined, removeHeader: () => res, end: () => { done(); },
          };
          void (sosTrack as unknown as (req: unknown, res: unknown) => unknown)({ method, query: { t }, headers: {}, on: () => undefined }, res);
        });
        return out;
      };
      const ok = await send('GET', await tokenOf(incidentId));
      expect(ok.status).toBe(200);
      expect(ok.headers).toMatchObject({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
      expect((await send('GET', 'unknown')).status).toBe(404);
      expect((await send('POST', await tokenOf(incidentId))).status).toBe(405);
    });
  });
});
