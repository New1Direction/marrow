#!/usr/bin/env bash
# Reproducible Real Autonomous Frontier-LLM Agent Race:
#   Marrow Native MCP (`marrow mcp --profile core`)
#   vs. Blood Browser MCP (`blood-browser mcp --allow-private-networks`, pinned release + SHA-256)
#   vs. Headless Chrome / Chromium via official `@playwright/mcp`
#
# Usage:
#   bash tools/agent_eval.sh                   # Full 15-task × 5-repeat 3-engine race -> eval/agent-eval/
#   bash tools/agent_eval.sh --dry-run-cost    # Print estimated API cost without calling Claude
#   bash tools/agent-eval.sh --verify-harness  # Zero-cost MCP + live DOM check on all 3 engines
#   bash tools/agent_eval.sh --smoke           # Fast 2-task × 1-repeat smoke run -> /tmp output
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MARROW="${MARROW:-$ROOT/build/marrow}"
MARROWD="${MARROWD:-$ROOT/build/marrowd}"
CLAUDE_BIN="${CLAUDE_BIN:-$(command -v claude 2>/dev/null || echo "$HOME/.local/bin/claude")}"

if [ "$(uname -s)" = "Darwin" ]; then
  CHROMIUM="${CHROMIUM:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
  PLAYWRIGHT_MCP="${PLAYWRIGHT_MCP:-/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp}"
else
  CHROMIUM="${CHROMIUM:-/usr/local/bin/chrome-headless-shell}"
  PLAYWRIGHT_MCP="${PLAYWRIGHT_MCP:-/tmp/pw-mcp-bench/node_modules/.bin/playwright-mcp}"
fi

if [ ! -x "$PLAYWRIGHT_MCP" ] && command -v playwright-mcp >/dev/null 2>&1; then
  PLAYWRIGHT_MCP="$(command -v playwright-mcp)"
fi

NEED_CHROME=1
for ((i=1; i<=$#; i++)); do
  arg="${!i}"
  if [ "$arg" = "--engines" ]; then
    next_i=$((i + 1))
    eng_val="${!next_i:-}"
    case ",$eng_val," in
      *,chromium-pw-mcp,*) NEED_CHROME=1 ;;
      *) NEED_CHROME=0 ;;
    esac
  fi
done

REQ_BINS=("$MARROW" "$MARROWD" "$CLAUDE_BIN")
if [ "$NEED_CHROME" -eq 1 ]; then
  REQ_BINS+=("$CHROMIUM" "$PLAYWRIGHT_MCP")
fi
for bin in "${REQ_BINS[@]}"; do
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
  TMP_SMOKE="$(mktemp -d /tmp/marrow-agent-eval-smoke-XXXXXX)"
  EXTRA_ARGS=(--out-json "$TMP_SMOKE/agent_eval_smoke_results.json" --out-md "$TMP_SMOKE/AGENT_EVAL_SMOKE_REPORT.md")
fi

echo "=== Real Autonomous Frontier-LLM Agent Benchmark ==="
echo "Claude CLI:     $CLAUDE_BIN ($("$CLAUDE_BIN" --version 2>/dev/null || echo unknown))"
echo "Marrow:         $MARROW + $MARROWD ($("$MARROW" --version 2>/dev/null || echo unknown))"
echo "Chrome:         $CHROMIUM ($("$CHROMIUM" --version 2>/dev/null || echo unknown))"
echo "Playwright MCP: $PLAYWRIGHT_MCP ($("$PLAYWRIGHT_MCP" --version 2>/dev/null || echo unknown))"
echo "Node:           $(node --version)"

MARROW_BIN="$MARROW" MARROW_DAEMON_BIN="$MARROWD" CLAUDE_BIN="$CLAUDE_BIN" \
  CHROMIUM="$CHROMIUM" PLAYWRIGHT_MCP="$PLAYWRIGHT_MCP" \
  node "$ROOT/eval/agent-eval/run_real_agent.mjs" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"} "$@"
