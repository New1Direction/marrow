#!/usr/bin/env bash
# Reproducible 40-task Live-Site + .marrowtrace Agent Eval Bundle runner & offline verifier.
# Usage:
#   tools/eval_bundle.sh --verify-offline              # Fast CI/gate check (zero network, zero Chromium)
#   tools/eval_bundle.sh --run [--dry-run] [--cohort A|B|all] [--only ID1,ID2]
# Environment overrides:
#   MARROW_BIN, MARROW_DAEMON_BIN, MARROW_TIER3_BIN
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EVAL_DIR="$ROOT/eval/agent-eval"

# Resolve Marrow binaries cleanly (supports running from main checkout OR sibling worktree).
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
    echo "error: marrow binary not found (set MARROW_BIN or run tools/build.sh)" >&2
    exit 2
  fi
fi
if [ -z "${MARROW_DAEMON_BIN:-}" ]; then
  if [ -x "$ROOT/build/marrowd" ]; then
    MARROW_DAEMON_BIN="$ROOT/build/marrowd"
  elif [ -n "$COMMON_ROOT" ] && [ -x "$COMMON_ROOT/build/marrowd" ]; then
    MARROW_DAEMON_BIN="$COMMON_ROOT/build/marrowd"
  else
    echo "error: marrowd binary not found (set MARROW_DAEMON_BIN or run tools/build.sh)" >&2
    exit 2
  fi
fi
export MARROW_BIN MARROW_DAEMON_BIN

MODE=""
EXTRA_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --verify-offline)
      MODE="verify"
      ;;
    --run)
      MODE="run"
      ;;
    -h|--help)
      sed -n '2,8p' "$0"
      exit 0
      ;;
    *)
      EXTRA_ARGS+=("$arg")
      ;;
  esac
done

if [ -z "$MODE" ]; then
  echo "usage: $0 --verify-offline | --run [--dry-run] [--cohort A|B|all] [--only ID,...]" >&2
  exit 2
fi

if [ "$MODE" = "verify" ]; then
  exec node "$EVAL_DIR/verify_traces.mjs" --marrow "$MARROW_BIN" --marrowd "$MARROW_DAEMON_BIN" --eval-dir "$EVAL_DIR" "${EXTRA_ARGS[@]}"
fi

node "$EVAL_DIR/run_eval.mjs" --marrow "$MARROW_BIN" --marrowd "$MARROW_DAEMON_BIN" --out-dir "$EVAL_DIR" "${EXTRA_ARGS[@]}"
exec node "$EVAL_DIR/verify_traces.mjs" --marrow "$MARROW_BIN" --marrowd "$MARROW_DAEMON_BIN" --eval-dir "$EVAL_DIR"
