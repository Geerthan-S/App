/**
 * Public tracking page for a doctor's emergency contacts. The unguessable token
 * is the only key; it stops working after 24 hours or when the incident closes.
 * Shows a first name, the hospital, the last position and when it was sent, and
 * nothing else.
 */

import { onRequest } from 'firebase-functions/v2/https';
import { db } from '../shared/firestoreHelpers';
import { OPEN_SOS } from './sosFunctions';

const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]!));

export const firstNameOf = (fullName: unknown): string =>
  String(fullName ?? '').replace(/^\s*dr\.?\s+/i, '').trim().split(/\s+/)[0] || 'A doctor';

const page = (title: string, body: string, refresh: boolean): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">${refresh ? '<meta http-equiv="refresh" content="30">' : ''}
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#f4f4f1;color:#15171b;line-height:1.5}
main{max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:24px}h1{font-size:1.25rem;margin:0 0 8px;color:#b3261e}
a{display:inline-block;margin:12px 0;padding:12px 18px;border-radius:10px;background:#15171b;color:#fff;text-decoration:none}small{color:#6b6e75}</style>
</head><body><main>${body}</main></body></html>`;

export interface TrackResponse { status: number; html: string }

const NOT_FOUND: TrackResponse = {
  status: 404,
  html: page('Not available', '<h1>This link is not available</h1><p>The alert has ended or the link has expired.</p>', false),
};

export const renderSosTrack = async (token: unknown, nowMs = Date.now()): Promise<TrackResponse> => {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return NOT_FOUND;
  const snap = await db().collection('sosIncidents').where('trackToken', '==', token).limit(1).get();
  const incident = snap.docs[0]?.data();
  if (!incident || !OPEN_SOS.includes(incident.status) || new Date(incident.trackExpiresAt).getTime() <= nowMs) return NOT_FOUND;

  const org = incident.organizationId ? (await db().collection('organizations').doc(incident.organizationId).get()).data() : null;
  const hospital = org?.displayName ?? incident.facilityName ?? null;
  const locations = (incident.locations as { latitude: number; longitude: number; atIso: string }[]) ?? [];
  const last = locations[locations.length - 1];
  const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const body = [
    `<h1>${escapeHtml(firstNameOf(incident.doctorName))} pressed SOS</h1>`,
    hospital ? `<p>Hospital: <strong>${escapeHtml(hospital)}</strong></p>` : '',
    last ?
      `<a href="https://www.google.com/maps/search/?api=1&amp;query=${Number(last.latitude)},${Number(last.longitude)}" rel="noreferrer">Open last location in Google Maps</a>` +
      `<p>Last update: ${escapeHtml(when(last.atIso))} (IST)</p>` :
      '<p>No location has been shared yet.</p>',
    '<p>In an emergency call <strong>112</strong>.</p><small>This page refreshes every 30 seconds.</small>',
  ].join('');
  return { status: 200, html: page('SOS location', body, true) };
};

export const sosTrack = onRequest({ cors: false }, async (req, res) => {
  res.set({
    'Cache-Control': 'no-store',
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': 'default-src \'none\'; style-src \'unsafe-inline\'; frame-ancestors \'none\'; base-uri \'none\'; form-action \'none\'',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  if (req.method !== 'GET') {
    res.status(405).send('');
    return;
  }
  try {
    const result = await renderSosTrack(req.query.t);
    res.status(result.status).send(result.html);
  } catch (error) {
    console.error('SOS tracking page failed', { error });
    res.status(500).send(page('Try again', '<h1>Something went wrong</h1><p>Please reload this page.</p>', true));
  }
});
