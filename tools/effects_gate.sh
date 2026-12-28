#!/bin/sh
# State Effects & Idempotency gate: verifies per-action effects ledger, secret redaction,
# WAL persistence truth, clean-read zero-write guarantee, and idempotent deduplication/coalescing.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/effects.js "$d" || { tail -30 "$d/marrowd.log" 2>/dev/null; exit 1; }
