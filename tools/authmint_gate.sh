#!/bin/sh
# Phase 5 Track B Auth Mint verification gate:
# Tests real /usr/local/bin/chrome-headless-shell end-to-end in attach mode (--cdp http://127.0.0.1:PORT)
# and managed mode (--bin PATH, --user-data-dir, --headed), cooperative non-blocking wait,
# strict origin scoping (excluding other.example), full 4-store extraction (HttpOnly/SameSite cookies,
# localStorage, sessionStorage, IndexedDB -> v2 AES-256-GCM mode-0600 vault), immediate Tier-2 demotion,
# post-Chrome-kill Tier-2 & restart survival, speculative -32015, guardian/SSRF -32016, timeout hygiene,
# and MCP auth_mint tool parity.
set -eu
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
MARROW_TIER3_NO_SANDBOX=1 node tools/judge/authmint.js "$d" || {
  [ -f "$d/marrowd.log" ] && tail -40 "$d/marrowd.log"
  exit 1
}
