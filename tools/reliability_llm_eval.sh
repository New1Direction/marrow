#!/usr/bin/env bash
# Reproducible 30-Task Real-World Autonomous Reliability Eval on `claude-sonnet-5-6`:
#   - 20 hostile real-world SPA & Adaptive Toolsmith reliability tasks (incl. Agent A -> Agent B reuse)
#   - 10 live public-web autonomous tasks (honest `Marrow/0.1` UA)
#
# Usage:
#   bash tools/reliability_llm_eval.sh          # Full 30-task eval -> eval/agent-eval/
#   bash tools/reliability_llm_eval.sh --smoke  # Fast 4-task smoke -> /tmp output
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
  TMP_SMOKE="$(mktemp -d /tmp/marrow-rel-llm-smoke-XXXXXX)"
  EXTRA_ARGS=(--out-json "$TMP_SMOKE/reliability_eval_smoke_results.json" --out-md "$TMP_SMOKE/RELIABILITY_EVAL_SMOKE_REPORT.md")
fi

echo "=== 30-Task Real-World Autonomous Reliability Eval ==="
echo "Claude CLI: $CLAUDE_BIN ($("$CLAUDE_BIN" --version 2>/dev/null || echo unknown))"
echo "Marrow:     $MARROW + $MARROWD ($("$MARROW" --version 2>/dev/null || echo unknown))"
echo "Node:       $(node --version)"

MARROW_BIN="$MARROW" MARROW_DAEMON_BIN="$MARROWD" CLAUDE_BIN="$CLAUDE_BIN" \
  node "$ROOT/eval/agent-eval/run_reliability_llm.mjs" --marrow "$MARROW" --marrowd "$MARROWD" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"} "$@"
