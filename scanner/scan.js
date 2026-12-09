// Pure parts of the evidence scanner: clamd protocol, verdicts and the result
// message (contract: docs/evidence-scanning.md, ScanResultMessageSchema).
import { createHash } from 'node:crypto';
import net from 'node:net';

export const EVIDENCE_PATH = /^verification\/(doctor|organization)\/[^/]+\/[^/]+\/[^/]+$/;
const CHUNK = 64 * 1024;

/** Same id the backend gives the indexed document: sha256 of "bucket/objectKey". */
export const documentIdFor = (bucket, objectKey) => createHash('sha256').update(`${bucket}/${objectKey}`).digest('hex');

/** "stream: OK" → clean; "stream: Eicar-Test-Signature FOUND" → infected; anything else → error. */
export function parseClamdReply(reply) {
  const text = String(reply).replace(/\0/g, '').trim();
  if (/^stream: OK$/.test(text)) return { verdict: 'clean' };
  const found = /^stream: (.+) FOUND$/.exec(text);
  if (found) return { verdict: 'infected', details: found[1].slice(0, 1000) };
  return { verdict: 'error', details: text.slice(0, 1000) || 'empty clamd reply' };
}

/** Sends one command to clamd and returns its reply. INSTREAM streams `bytes`. */
export function clamd(command, { host = '127.0.0.1', port = 3310, bytes, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const parts = [];
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('clamd timed out')));
    socket.on('data', d => parts.push(d));
    socket.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.write(`z${command}\0`);
      if (bytes) {
        for (let i = 0; i < bytes.length; i += CHUNK) {
          const chunk = bytes.subarray(i, i + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length);
          socket.write(size);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4)); // zero-length chunk ends the stream
      }
    });
  });
}

export function resultMessage({ bucket, objectKey, generation, bytes, verdict, details, engineVersion, scannerId }) {
  return {
    documentId: documentIdFor(bucket, objectKey),
    bucket,
    objectKey,
    generation: String(generation),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    verdict,
    scannerId,
    ...(engineVersion ? { engineVersion: engineVersion.slice(0, 100) } : {}),
    scannedAt: new Date().toISOString(),
    ...(details ? { details } : {}),
  };
}
