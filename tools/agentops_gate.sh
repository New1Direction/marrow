#!/bin/sh
# End-to-end verification gate for Track 4 Agent-First Ergonomics:
# semantic locators, markdown/tables read mode, time-travel flight recorder (.marrowtrace),
# loopback Prometheus /metrics + /healthz (and zero idle overhead), and release packaging.
cd "$(dirname "$0")/.." || exit 1
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
node tools/judge/agentops.js "$d" || { tail -40 "$d/marrowd.log" 2>/dev/null; exit 1; }
