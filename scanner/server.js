// Evidence scanner for Cloud Run. An Eventarc trigger posts every
// `google.cloud.storage.object.v1.finalized` event of the evidence bucket here.
// Each verification upload is downloaded at its exact generation, scanned by
// the clamd running in this container, and the verdict is published to
// `evidence-scan-results`, where ingestEvidenceScanResult applies it.
import http from 'node:http';
import { Storage } from '@google-cloud/storage';
import { PubSub } from '@google-cloud/pubsub';
import { EVIDENCE_PATH, clamd, parseClamdReply, resultMessage } from './scan.js';

const TOPIC = process.env.RESULT_TOPIC || 'evidence-scan-results';
const SCANNER_ID = process.env.SCANNER_ID || 'clamav-cloud-run';
const MAX_BYTES = 20 * 1024 * 1024;

const storage = new Storage();
const topic = new PubSub().topic(TOPIC);

async function scanObject({ bucket, name, generation }) {
  const [bytes] = await storage.bucket(bucket).file(name, { generation: Number(generation) }).download();
  const base = { bucket, objectKey: name, generation, bytes, scannerId: SCANNER_ID };
  let verdict;
  let details;
  let engineVersion;
  try {
    if (bytes.length > MAX_BYTES) throw new Error(`file too large to scan (${bytes.length} bytes)`);
    engineVersion = (await clamd('VERSION')).replace(/\0/g, '').trim();
    ({ verdict, details } = parseClamdReply(await clamd('INSTREAM', { bytes })));
  } catch (error) {
    verdict = 'error';
    details = String(error.message || error).slice(0, 1000);
  }
  await topic.publishMessage({ json: resultMessage({ ...base, verdict, details, engineVersion }) });
  return verdict;
}

http.createServer((req, res) => {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const parts = [];
  req.on('data', d => parts.push(d));
  req.on('end', async () => {
    let event;
    try {
      event = JSON.parse(Buffer.concat(parts).toString('utf8'));
    } catch {
      res.writeHead(400).end('bad event');
      return;
    }
    if (!event?.bucket || !EVIDENCE_PATH.test(event.name || '') || !event.generation) {
      res.writeHead(204).end(); // not verification evidence
      return;
    }
    try {
      const verdict = await scanObject(event);
      console.log(JSON.stringify({ severity: verdict === 'error' ? 'ERROR' : 'INFO', message: 'scanned', object: event.name, generation: event.generation, verdict }));
      // An error verdict leaves the document pending; a non-2xx makes Eventarc retry.
      res.writeHead(verdict === 'error' ? 500 : 204).end();
    } catch (error) {
      console.error(JSON.stringify({ severity: 'ERROR', message: 'scan failed', object: event.name, error: String(error) }));
      res.writeHead(500).end();
    }
  });
}).listen(Number(process.env.PORT || 8080));
