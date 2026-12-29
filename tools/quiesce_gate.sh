#!/bin/sh
# End-to-end Deterministic Quiescence (`act --settled`) & Network-First JSON Observation
# (`observe api` / `api.subscribe` / `api.drain` / `api.clear` / MCP) gate.
set -eu
cd "$(dirname "$0")/.." || exit 1

d=$(mktemp -d)
cleanup() {
  rm -rf "$d"
}
trap cleanup EXIT

node tools/judge/quiesce.js "$d" || {
  [ -f "$d/marrowd.log" ] && tail -30 "$d/marrowd.log"
  exit 1
}
