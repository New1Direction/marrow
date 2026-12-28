#!/bin/sh
# Phase 7 Track 3 gate: Horizontal Multi-Node Swarm Scale
# Verifies fail-closed BoringSSL TLS + Bearer (+ strict mTLS) remote RPC across CLI, @marrow/sdk (JS),
# and marrow-browser (Python sync + async), plus end-to-end AES-256-GCM encrypted portable profile
# export/import across two independent daemons with distinct MARROW_MASTER_KEYs.
set -eu
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null || true; rm -rf "$d"' EXIT
node tools/judge/cluster.js "$d" || {
  echo "--- daemonA.log ---"
  tail -40 "$d/daemonA.log" 2>/dev/null || true
  echo "--- daemonB.log ---"
  tail -40 "$d/daemonB.log" 2>/dev/null || true
  exit 1
}
