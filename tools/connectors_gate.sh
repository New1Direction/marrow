#!/bin/sh
# End-to-end connectors gate: shared Blood connector interface, MCP 2025-06-18 (resources + cancel
# + concurrent multiplexing), Recodeing connector (manifest + MCP + NDJSON + redaction), and REAL
# playwright-core + puppeteer-core against marrowd --cdp-port.
#
# Optional env:
#   MARROW_CONNECTORS_NODE_PATH=/path/to/node_modules  (pre-installed playwright-core + puppeteer-core)
# When unset and not cached, installs JS-only clients into a temporary directory with
# PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PUPPETEER_SKIP_DOWNLOAD=1 and removes it on exit.
set -eu
cd "$(dirname "$0")/.." || exit 1

d=$(mktemp -d)
pw_tmp=""
cleanup() {
  rm -rf "$d"
  if [ -n "$pw_tmp" ]; then rm -rf "$pw_tmp"; fi
}
trap cleanup EXIT

node_mod_path="${MARROW_CONNECTORS_NODE_PATH:-}"
if [ -z "$node_mod_path" ]; then
  if [ -d "/tmp/pw-test/node_modules/playwright-core" ] && [ -d "/tmp/pw-test/node_modules/puppeteer-core" ]; then
    node_mod_path="/tmp/pw-test/node_modules"
  else
    pw_tmp=$(mktemp -d)
    (
      cd "$pw_tmp"
      npm init -y >/dev/null 2>&1
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PUPPETEER_SKIP_DOWNLOAD=1 \
        npm install --no-audit --no-fund --silent playwright-core puppeteer-core >/dev/null
    )
    node_mod_path="$pw_tmp/node_modules"
  fi
fi

MARROW_CONNECTORS_NODE_PATH="$node_mod_path" node tools/judge/connectors.js "$d" || {
  [ -f "$d/marrowd.log" ] && tail -30 "$d/marrowd.log"
  exit 1
}
