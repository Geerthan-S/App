#!/bin/sh
# Fails while the legal page drafts still contain {{FILL: ...}} placeholders. Run before deploying hosting.
cd "$(dirname "$0")/../admin/legal" || exit 1
if grep -n "{{FILL" *.html; then echo "Legal pages still have placeholders above; do not deploy." >&2; exit 1; fi
echo "Legal pages ready."
