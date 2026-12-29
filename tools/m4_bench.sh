#!/usr/bin/env bash
# Native macOS Apple Silicon (darwin/arm64) Reproducible Head-to-Head Benchmark Runner:
#   Marrow Native darwin/arm64 (CDP & MCP)
#   vs. Lightpanda 1.0.11 Native aarch64-macos (CDP, optional if installed)
#   vs. Native macOS Google Chrome Headless (--headless=new, CDP & @playwright/mcp)
#
# Usage:
#   bash tools/m4_bench.sh          # Full 4-round interleaved + 3-round 15-task workflow run
#   bash tools/m4_bench.sh --smoke  # Fast 1-round smoke run -> /tmp output
set -euo pipefail

if [ "$(uname -s)" != "Darwin" ] || [ "$(uname -m)" != "arm64" ]; then
  echo "ERROR: tools/m4_bench.sh must run natively on macOS Apple Silicon (Darwin/arm64)" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MARROW="${MARROW:-$ROOT/build/marrow}"
MARROWD="${MARROWD:-$ROOT/build/marrowd}"
CHROMIUM="${CHROMIUM:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"

LIGHTPANDA="${LIGHTPANDA:-}"
if [ -z "$LIGHTPANDA" ]; then
  if [ -x "/tmp/lp-macos/lightpanda" ]; then
    LIGHTPANDA="/tmp/lp-macos/lightpanda"
  elif command -v lightpanda >/dev/null 2>&1; then
    LIGHTPANDA="$(command -v lightpanda)"
  else
    LIGHTPANDA="none"
  fi
fi

PLAYWRIGHT_MCP="${PLAYWRIGHT_MCP:-}"
if [ -z "$PLAYWRIGHT_MCP" ]; then
  if [ -x "/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp" ]; then
    PLAYWRIGHT_MCP="/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp"
  elif command -v playwright-mcp >/dev/null 2>&1; then
    PLAYWRIGHT_MCP="$(command -v playwright-mcp)"
  else
    PLAYWRIGHT_MCP="none"
  fi
fi

for bin in "$MARROW" "$MARROWD" "$CHROMIUM"; do
  if [ ! -x "$bin" ]; then
    echo "ERROR: required executable not found: $bin" >&2
    exit 1
  fi
done

for bin in "$MARROW" "$MARROWD"; do
  if ! file "$bin" | grep -q 'Mach-O 64-bit executable arm64'; then
    echo "ERROR: $bin is not a native Mach-O arm64 binary: $(file "$bin")" >&2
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

if [ "$SMOKE" -eq 1 ]; then
  TMP_SMOKE="$(mktemp -d "${TMPDIR:-/tmp}/marrow-m4-smoke-XXXXXX")"
  OUT_JSON="${OUTPUT:-$TMP_SMOKE/m4_air_smoke_results.json}"
  OUT_MD="${REPORT:-$TMP_SMOKE/M4_AIR_SMOKE_RESULTS.md}"
else
  OUT_JSON="${OUTPUT:-$ROOT/bench/compare/m4_air_results.json}"
  OUT_MD="${REPORT:-$ROOT/bench/compare/M4_AIR_RESULTS.md}"
fi

echo "=== Native Apple Silicon (darwin/arm64) Head-to-Head Benchmark ==="
echo "Chip:           $(sysctl -n machdep.cpu.brand_string) · $(sysctl -n hw.model) · $(sysctl -n hw.ncpu) cores · $(sysctl -n hw.pagesize)B pages"
echo "Marrow:         $MARROW + $MARROWD ($("$MARROW" --version 2>/dev/null || echo unknown))"
if [ "$LIGHTPANDA" != "none" ] && [ -x "$LIGHTPANDA" ]; then
  echo "Lightpanda:     $LIGHTPANDA ($("$LIGHTPANDA" version 2>/dev/null || echo unknown))"
else
  echo "Lightpanda:     not present (skipping Lightpanda)"
fi
echo "Chrome:         $CHROMIUM ($("$CHROMIUM" --version 2>/dev/null || echo unknown))"
if [ "$PLAYWRIGHT_MCP" != "none" ] && [ -x "$PLAYWRIGHT_MCP" ]; then
  echo "Playwright MCP: $PLAYWRIGHT_MCP ($("$PLAYWRIGHT_MCP" --version 2>/dev/null || echo unknown))"
else
  echo "Playwright MCP: not present (skipping @playwright/mcp)"
fi
echo "Node:           $(node --version)"

MARROW="$MARROW" MARROWD="$MARROWD" LIGHTPANDA="$LIGHTPANDA" CHROMIUM="$CHROMIUM" \
  PLAYWRIGHT_MCP="$PLAYWRIGHT_MCP" OUTPUT="$OUT_JSON" REPORT="$OUT_MD" \
  node "$ROOT/bench/compare/run_m4.mjs" "$@"
