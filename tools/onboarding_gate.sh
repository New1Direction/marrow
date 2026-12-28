#!/bin/sh
# Onboarding & Progressive MCP Gate:
# Verifies `marrow doctor --json` (without & with running marrowd, read-only, zero secret leaks,
# mode_ok detection), progressive MCP profiles (`core` 5 / `standard` 11 / `full` 21, >=65% byte
# reduction, `marrow://tools/catalog`, on-demand `tools/call`), and `docs/install.sh` end-to-end
# against a local HTTP server (valid install + fail-closed tampered SHA-256 verification).
set -eu
cd "$(dirname "$0")/.." || exit 1

d=$(mktemp -d)
cleanup() {
  rm -rf "$d"
}
trap cleanup EXIT

node tools/judge/onboarding.js "$d" || {
  [ -f "$d/marrowd.log" ] && tail -30 "$d/marrowd.log"
  exit 1
}
