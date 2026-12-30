#!/usr/bin/env bash
# Reproducible Live `claude-sonnet-5-6` Real-Site Cost-Per-Successfully-Completed-Task Eval:
#   Arm A — Cold Agents (`--no-shared-tools`, 0 saved flows)
#   Arm B — Warm Agents (Shared Toolsmith Recipes + Saved `search` Flows built on distinct seed targets)
#
# Usage:
#   bash tools/real_site_swarm_eval.sh          # Full 10-site Cold vs. Warm eval -> eval/agent-eval/
#   bash tools/real_site_swarm_eval.sh --smoke  # Fast 2-site smoke run -> /tmp output
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MARROW="${MARROW:-$ROOT/build/marrow}"
MARROWD="${MARROWD:-$ROOT/build/marrowd}"
CLAUDE_BIN="${CLAUDE_BIN:-$(command -v claude 2>/dev/null || echo "$HOME/.local/bin/claude")}"

for bin in "$MARROW" "$MARROWD" "$CLAUDE_BIN"; do
  if [ ! -x "$bin" ]; then
    echo "ERROR: required executable not found: $bin" >&2
    exit 1
  fi
done

SMOKE=0
for arg in "$@"; do
  if [ "$arg" = "--smoke" ]; then
    SMOKE=1
  fi
done

TMP_SMOKE=""
cleanup() {
  if [ -n "$TMP_SMOKE" ] && [ -d "$TMP_SMOKE" ]; then
    rm -rf "$TMP_SMOKE"
  fi
}
trap cleanup EXIT

EXTRA_ARGS=()
if [ "$SMOKE" -eq 1 ]; then
  TMP_SMOKE="$(mktemp -d /tmp/marrow-real-swarm-smoke-XXXXXX)"
  EXTRA_ARGS=(--out-json "$TMP_SMOKE/real_site_swarm_smoke_results.json" --out-md "$TMP_SMOKE/REAL_SITE_SWARM_SMOKE_REPORT.md")
fi

echo "=== Live claude-sonnet-5-6 Real-Site Cost-Per-Completed-Task Eval ==="
echo "Claude CLI: $CLAUDE_BIN ($("$CLAUDE_BIN" --version 2>/dev/null || echo unknown))"
echo "Marrow:     $MARROW + $MARROWD ($("$MARROW" --version 2>/dev/null || echo unknown))"
echo "Node:       $(node --version)"

MARROW_BIN="$MARROW" MARROW_DAEMON_BIN="$MARROWD" CLAUDE_BIN="$CLAUDE_BIN" \
  node "$ROOT/eval/agent-eval/run_real_site_swarm.mjs" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"} "$@"
