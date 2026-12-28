#!/bin/sh
# Track 1 WebCompat Gate: verifies iframes (same-origin, cross-origin SecurityError, srcdoc, sandbox,
# postMessage origin enforcement, frame-aware snapshot & @eN act), Shadow DOM slots & event composition,
# real in-page WebSocket (RFC 6455) & EventSource (SSE) with proxy/replay/NetPolicy, and AES-256-GCM
# encrypted per-profile IndexedDB across daemon restart & speculative forks.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null; rm -rf "$d"' EXIT
node tools/judge/webcompat.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
