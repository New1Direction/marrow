#!/bin/sh
# Tier-3 Heavy Browser Adapter gate: native C11/Blood CDP WebSocket client, subprocess supervisor,
# bidirectional AES-256-GCM vault cookie & localStorage sync, @eN AXTree snapshot + password masking,
# act/eval/wait/console, screenshot (mode 0600), evict/SIGTERM zero-orphan cleanup, and opt-in guard.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/tier3.js "$d"
