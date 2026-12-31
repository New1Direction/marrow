#!/usr/bin/env bash
# Builds a strictly test-only Marrow daemon (`build/marrowd-crash-test`) inside an isolated
# temporary staging copy with a single worker-lane panic trigger (out-of-bounds `Vec` index panic on CDP
# `Runtime.evaluate("__MARROW_TEST_ONLY_WORKER_PANIC__")`).
# Production sources and `build/marrowd` remain 100% untouched and contain zero panic hooks.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-$ROOT/build/marrowd-crash-test}"

if [ -n "${BLOOD:-}" ]; then
  BLOOD_BIN="$BLOOD"
elif command -v blood >/dev/null 2>&1; then
  BLOOD_BIN="$(command -v blood)"
elif [ -x "$HOME/.marrow-four-libs/toolchain/v0.0.25/blood" ]; then
  BLOOD_BIN="$HOME/.marrow-four-libs/toolchain/v0.0.25/blood"
else
  echo "ERROR: blood compiler not found (set BLOOD=/path/to/blood)" >&2
  exit 1
fi

TMP_STAGE="$(mktemp -d /tmp/marrow-crash-stage-XXXXXX)"
TMP_HOME="$(mktemp -d /tmp/marrow-crash-home-XXXXXX)"
cleanup() {
  rm -rf "$TMP_STAGE" "$TMP_HOME"
}
trap cleanup EXIT

# Stage clean regular-file build tree (Blood rejects symlinked manifests/sources)
for item in package.blood package.lock workspace.blood cli daemon dom js net vault libs native; do
  if [ -e "$ROOT/$item" ]; then
    cp -R "$ROOT/$item" "$TMP_STAGE/$item"
  fi
done
if [ ! -e "$TMP_STAGE/native/vendor" ] && [ -d "$HOME/.marrow-four-libs/vendor-darwin" ]; then
  cp -R "$HOME/.marrow-four-libs/vendor-darwin" "$TMP_STAGE/native/vendor"
fi
if [ -d "$HOME/.blood" ]; then
  ln -s "$HOME/.blood" "$TMP_HOME/.blood"
fi
if [ -d "$HOME/.cache" ]; then
  ln -s "$HOME/.cache" "$TMP_HOME/.cache"
fi

# Inject test-only worker-lane panic inside cdp_runtime_eval (temp copy ONLY!)
python3 - "$TMP_STAGE/daemon/cdp.blood" <<'PY'
import sys
p = sys.argv[1]
src = open(p, "r", encoding="utf-8").read()
needle = '    check_ctx_id(t, p, "contextId")?\n    let expr: str = text_param(p, "expression")\n'
hook = needle + '    if expr == "__MARROW_TEST_ONLY_WORKER_PANIC__" { let crash_v: Vec<u8> = []; let _ = crash_v[1] }\n'
if src.count(needle) != 1:
    raise SystemExit(f"ERROR: expected exactly 1 cdp_runtime_eval match, found {src.count(needle)}")
open(p, "w", encoding="utf-8").write(src.replace(needle, hook, 1))
PY

mkdir -p "$(dirname "$OUT")"
(
  cd "$TMP_STAGE"
  HOME="$TMP_HOME" "$BLOOD_BIN" build marrow.daemon.main --opt=s -o "$OUT"
)
chmod +x "$OUT"
echo "Built test-only crash daemon: $OUT"
