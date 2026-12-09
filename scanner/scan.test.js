// Run: node --test (unit). With RUN_CLAMD_TEST=1 and clamd on 127.0.0.1:3310
// (e.g. inside the scanner image), also scans the EICAR test string for real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EVIDENCE_PATH, clamd, documentIdFor, parseClamdReply, resultMessage } from './scan.js';

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

test('clamd replies map to verdicts', () => {
  assert.deepEqual(parseClamdReply('stream: OK\0'), { verdict: 'clean' });
  assert.deepEqual(parseClamdReply('stream: Eicar-Test-Signature FOUND\0'), { verdict: 'infected', details: 'Eicar-Test-Signature' });
  assert.equal(parseClamdReply('INSTREAM size limit exceeded. ERROR\0').verdict, 'error');
  assert.equal(parseClamdReply('').verdict, 'error');
});

test('only verification evidence is scanned', () => {
  assert.ok(EVIDENCE_PATH.test('verification/doctor/u1/c1/0b6f.pdf'));
  assert.ok(EVIDENCE_PATH.test('verification/organization/o1/c1/0b6f.jpg'));
  assert.ok(!EVIDENCE_PATH.test('public/branding/o1/logo.png'));
  assert.ok(!EVIDENCE_PATH.test('channels/c1/u1/voice.m4a'));
});

test('the message matches the backend contract', () => {
  const bytes = Buffer.from('%PDF-1.4 test');
  const msg = resultMessage({ bucket: 'b', objectKey: 'verification/doctor/u/c/x.pdf', generation: 1712, bytes, verdict: 'clean', scannerId: 's' });
  assert.equal(msg.documentId, createHash('sha256').update('b/verification/doctor/u/c/x.pdf').digest('hex'));
  assert.equal(msg.documentId, documentIdFor('b', 'verification/doctor/u/c/x.pdf'));
  assert.equal(msg.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(msg.generation, '1712');
  assert.ok(!Number.isNaN(Date.parse(msg.scannedAt)));
  assert.deepEqual(Object.keys(msg).sort(), ['bucket', 'documentId', 'generation', 'objectKey', 'scannedAt', 'scannerId', 'sha256', 'verdict']);
});

test('real clamd finds EICAR and passes a clean file', { skip: !process.env.RUN_CLAMD_TEST }, async () => {
  assert.equal(parseClamdReply(await clamd('INSTREAM', { bytes: Buffer.from(EICAR) })).verdict, 'infected');
  assert.equal(parseClamdReply(await clamd('INSTREAM', { bytes: Buffer.alloc(200_000, 7) })).verdict, 'clean');
});
