#!/usr/bin/env bash
# Playwright Tier-2 CDP regression gate: fails loudly if any previously passing
# official Playwright test in eval/playwright/playwright_cdp_results.json breaks.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

MARROWD="${MARROW_DAEMON_BIN:-$ROOT/build/marrowd}"
if [ ! -x "$MARROWD" ]; then
  echo "playwright_regression_gate: missing executable $MARROWD (build marrow.daemon.main first)" >&2
  exit 1
fi

exec node "$ROOT/eval/playwright/check_regressions.mjs" \
  --baseline "$ROOT/eval/playwright/playwright_cdp_results.json" \
  --marrowd "$MARROWD" \
  "$@"
