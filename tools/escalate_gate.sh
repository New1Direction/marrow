#!/bin/sh
# Automatic Policy-Driven Tier Escalation & Seamless Tier-2 <-> Tier-3 Handoff gate.
# Verifies wall detection (canvas_ui, binary_viewer, visual_required, tier2_script_wall, domain_rule),
# zero false positives on normal HTML/React/SPA pages, bidirectional AES-256-GCM cookie/storage sync,
# auto-demotion with 0 leaked processes, unconfigured Tier-3 suggestion fallback, speculative
# readonly/offline -32015 guard, and real local chrome-headless-shell integration when installed.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/escalate.js "$d"
