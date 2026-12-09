#!/bin/sh
# Refresh signatures (best effort: the image already has a set), start clamd,
# wait until it answers, then serve.
set -e
freshclam --stdout || echo "freshclam failed; using the signatures in the image"
clamd
for i in $(seq 1 120); do
  if node -e "import('./scan.js').then(m=>m.clamd('PING',{timeoutMs:2000})).then(r=>process.exit(r.includes('PONG')?0:1)).catch(()=>process.exit(1))"; then break; fi
  sleep 1
done
exec node server.js
