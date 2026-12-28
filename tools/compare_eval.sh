#!/usr/bin/env bash
# Reproducible Multi-Engine WebArena-Style Agent Benchmark Runner:
#   Marrow (`build/marrowd` + `build/marrow`) vs. Lightpanda 1.0.11 vs. Headless Chromium 161.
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
CHROMIUM="${CHROMIUM:-/usr/local/bin/chrome-headless-shell}"

for bin in "$MARROW_BIN" "$MARROW_DAEMON_BIN" "$LIGHTPANDA" "$CHROMIUM"; do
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

echo "=== Marrow vs. Lightpanda vs. Headless Chromium — WebArena-Style Agent Benchmark ==="
echo "Marrow:     $MARROW_BIN + $MARROW_DAEMON_BIN"
echo "Lightpanda: $LIGHTPANDA ($("$LIGHTPANDA" version 2>/dev/null || echo unknown))"
echo "Chromium:   $CHROMIUM ($("$CHROMIUM" --version 2>/dev/null || echo unknown))"
echo "Node:       $(node --version)"
echo "Host:       $(uname -srm) · $(nproc) cores"

node "$EVAL_DIR/compare_engines.mjs" \
  --marrow "$MARROW_BIN" \
  --marrowd "$MARROW_DAEMON_BIN" \
  --lightpanda "$LIGHTPANDA" \
  --chromium "$CHROMIUM" \
  --out-json "$OUT_JSON" \
  --out-md "$OUT_MD" \
  "${EXTRA_ARGS[@]}"
