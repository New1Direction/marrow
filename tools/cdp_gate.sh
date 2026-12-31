#!/bin/sh
# Native CDP protocol gate: HTTP discovery, RFC 6455 WebSocket, Target/BrowserContext lifecycle,
# flattened sessionId routing, real push events, Runtime/DOM/Input/Network/Emulation/Accessibility.
cd "$(dirname "$0")/.." || exit 1
# Warm binary execution once before timed concurrency checks (avoids first-exec macOS AMFI scan skew).
./build/marrow --version >/dev/null 2>&1 || true
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/cdp.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
