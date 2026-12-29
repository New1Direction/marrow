#!/usr/bin/env bash
# Reproducible Protocol-Matched Multi-Engine WebArena-Style Agent Benchmark Runner:
#   CDP-vs-CDP: Marrow Native CDP vs. Lightpanda 1.0.11 CDP vs. Headless Chromium CDP
#   MCP-vs-MCP: Marrow Native MCP (compact & default) vs. Headless Chromium @playwright/mcp
#               vs. Lightpanda 1.0.11 @playwright/mcp --cdp-endpoint
#
# Usage:
#   bash tools/compare_eval.sh          # Full 3-round interleaved run -> compare_results.json + COMPARE_REPORT.md
#   bash tools/compare_eval.sh --smoke  # Fast 1-round smoke run -> /tmp output (does not clobber committed report)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EVAL_DIR="$ROOT/eval/agent-eval"

# Resolve Marrow binaries cleanly (supports main checkout and sibling worktrees).
COMMON_ROOT=""
if command -v git >/dev/null 2>&1; then
  GIT_COMMON_DIR="$(git -C "$ROOT" rev-parse --git-common-dir 2>/dev/null || true)"
  if [ -n "$GIT_COMMON_DIR" ]; then
    case "$GIT_COMMON_DIR" in
      /*) COMMON_ROOT="$(cd "$GIT_COMMON_DIR/.." 2>/dev/null && pwd || true)" ;;
      *)  COMMON_ROOT="$(cd "$ROOT/$GIT_COMMON_DIR/.." 2>/dev/null && pwd || true)" ;;
    esac
  fi
fi

if [ -z "${MARROW_BIN:-}" ]; then
  if [ -x "$ROOT/build/marrow" ]; then
    MARROW_BIN="$ROOT/build/marrow"
  elif [ -n "$COMMON_ROOT" ] && [ -x "$COMMON_ROOT/build/marrow" ]; then
    MARROW_BIN="$COMMON_ROOT/build/marrow"
  else
    echo "ERROR: marrow binary not found (set MARROW_BIN or run tools/build.sh)" >&2
    exit 2
  fi
fi
if [ -z "${MARROW_DAEMON_BIN:-}" ]; then
  if [ -x "$ROOT/build/marrowd" ]; then
    MARROW_DAEMON_BIN="$ROOT/build/marrowd"
  elif [ -n "$COMMON_ROOT" ] && [ -x "$COMMON_ROOT/build/marrowd" ]; then
    MARROW_DAEMON_BIN="$COMMON_ROOT/build/marrowd"
  else
    echo "ERROR: marrowd binary not found (set MARROW_DAEMON_BIN or run tools/build.sh)" >&2
    exit 2
  fi
fi

LIGHTPANDA="${LIGHTPANDA:-/usr/local/bin/lightpanda}"
if [ "$(uname -s)" = "Darwin" ]; then
  CHROMIUM="${CHROMIUM:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
else
  CHROMIUM="${CHROMIUM:-/usr/local/bin/chrome-headless-shell}"
fi

PLAYWRIGHT_MCP="${PLAYWRIGHT_MCP:-}"
if [ -z "$PLAYWRIGHT_MCP" ]; then
  if [ -x "/tmp/pw-mcp-bench/node_modules/.bin/playwright-mcp" ]; then
    PLAYWRIGHT_MCP="/tmp/pw-mcp-bench/node_modules/.bin/playwright-mcp"
  elif command -v playwright-mcp >/dev/null 2>&1; then
    PLAYWRIGHT_MCP="$(command -v playwright-mcp)"
  fi
fi

for bin in "$MARROW_BIN" "$MARROW_DAEMON_BIN" "$CHROMIUM"; do
  if [ ! -x "$bin" ]; then
    echo "ERROR: required executable not found: $bin" >&2
    exit 1
  fi
done

SMOKE=0
EXTRA_ARGS=()
for arg in "$@"; do
  if [ "$arg" = "--smoke" ]; then
    SMOKE=1
  fi
  EXTRA_ARGS+=("$arg")
done

TMP_SMOKE=""
cleanup() {
  if [ -n "$TMP_SMOKE" ] && [ -d "$TMP_SMOKE" ]; then
    rm -rf "$TMP_SMOKE"
  fi
}
trap cleanup EXIT

if [ "$SMOKE" -eq 1 ]; then
  TMP_SMOKE="$(mktemp -d "${TMPDIR:-/tmp}/marrow-compare-smoke-XXXXXX")"
  OUT_JSON="${OUTPUT_JSON:-$TMP_SMOKE/compare_smoke_results.json}"
  OUT_MD="${OUTPUT_MD:-$TMP_SMOKE/COMPARE_SMOKE_REPORT.md}"
else
  OUT_JSON="${OUTPUT_JSON:-$EVAL_DIR/compare_results.json}"
  OUT_MD="${OUTPUT_MD:-$EVAL_DIR/COMPARE_REPORT.md}"
fi

CORES="$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)"

echo "=== Marrow vs. Lightpanda vs. Headless Chromium — Protocol-Matched 15-Task Agent Benchmark ==="
echo "Marrow:         $MARROW_BIN + $MARROW_DAEMON_BIN"
if [ -x "$LIGHTPANDA" ]; then
  echo "Lightpanda:     $LIGHTPANDA ($("$LIGHTPANDA" version 2>/dev/null || echo unknown))"
else
  echo "Lightpanda:     not present (skipping Lightpanda modes)"
  LIGHTPANDA="none"
fi
echo "Chromium:       $CHROMIUM ($("$CHROMIUM" --version 2>/dev/null || echo unknown))"
if [ -n "$PLAYWRIGHT_MCP" ] && [ -x "$PLAYWRIGHT_MCP" ]; then
  echo "Playwright MCP: $PLAYWRIGHT_MCP ($("$PLAYWRIGHT_MCP" --version 2>/dev/null || echo unknown))"
else
  echo "Playwright MCP: not present (install @playwright/mcp in /tmp/pw-mcp-bench to enable @playwright/mcp modes)"
  PLAYWRIGHT_MCP="none"
fi
echo "Node:           $(node --version)"
echo "Host:           $(uname -srm) · $CORES cores"

node "$EVAL_DIR/compare_engines.mjs" \
  --marrow "$MARROW_BIN" \
  --marrowd "$MARROW_DAEMON_BIN" \
  --lightpanda "$LIGHTPANDA" \
  --chromium "$CHROMIUM" \
  --playwright-mcp "$PLAYWRIGHT_MCP" \
  --out-json "$OUT_JSON" \
  --out-md "$OUT_MD" \
  "${EXTRA_ARGS[@]}"
