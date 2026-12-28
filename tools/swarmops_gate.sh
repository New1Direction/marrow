#!/bin/sh
# Phase 6 Track 3 gate: Swarm-Native Browser Primitives
# Verifies profile pools & atomic fencing leases, 1-to-N speculative auth fan-out + discard-all,
# and AES-256-GCM durable checkpoints & durable idempotency across SIGKILL daemon restarts.
set -eu
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null || true; rm -rf "$d"' EXIT
node tools/judge/swarmops.js "$d" || { tail -50 "$d/marrowd.log" 2>/dev/null || true; exit 1; }
