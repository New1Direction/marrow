#!/bin/sh
# End-to-end verification gate for Phase 5 Track A:
# Tier-3 Security & Token Parity (--sanitize, --untrusted-boundaries, --sanitize-default,
# semantic locators piercing ShadowRoot & same-origin iframes, --format markdown|tables +
# --main-only, -i & --diff delta parity, MCP parity) + nested_iframe & module_iframe
# auto-escalation against REAL chrome-headless-shell and mock CDP.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/t3parity.js "$d" || { tail -40 "$d"/*.log 2>/dev/null; exit 1; }
