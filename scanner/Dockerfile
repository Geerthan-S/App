# ClamAV + Node evidence scanner for Cloud Run (docs/evidence-scanning.md).
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends clamav clamav-daemon ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && sed -i '/^LocalSocket/d' /etc/clamav/clamd.conf \
 && printf 'TCPSocket 3310\nTCPAddr 127.0.0.1\nForeground false\nStreamMaxLength 25M\nUser root\n' >> /etc/clamav/clamd.conf \
 && freshclam --stdout
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY scan.js server.js entrypoint.sh ./
CMD ["sh", "/app/entrypoint.sh"]
