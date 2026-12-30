#!/usr/bin/env bash
# One-command local verification runner for the four standalone pure-Blood Marrow libraries:
#   1. marrow-intl      (libs/marrow-intl)
#   2. marrow-encoding  (libs/marrow-encoding)
#   3. marrow-shape     (libs/marrow-shape)
#   4. marrow-raster    (libs/marrow-raster)
#
# Usage:
#   tools/verify/run_four_libs.sh [--suite SUITE] [--case CASE_ID] [--out-dir DIR]
#                                 [--chromium BIN] [--fonts DIR] [--wpt DIR]
#
# Suites:
#   standalone   Build & test all 4 standalone packages + benchmarks + examples
#   consumers    Verify clean external .Path & local Git-tag consumers (each + all-four)
#   purity       Verify zero FFI / native ICU/CoreText/HarfBuzz/FreeType/Skia linkage
#   intl         Run live Marrow Tier 2 vs Chromium parity for marrow-intl (15 cases)
#   encoding     Run live Marrow Tier 2 vs Chromium parity for marrow-encoding (17 cases)
#   shape        Run live Marrow Tier 2 vs Chromium parity for marrow-shape (10 cases)
#   raster       Run live Marrow Tier 2 vs Chromium parity for marrow-raster (7 cases)
#   parity       Run all 4 live Chromium parity suites (49 cases)
#   wpt          Run WPT encoding, streams, HTML charset, CSS text & Canvas 2D suites
#   gates        Run workspace blood check, blood test, tamper & diff-router self-tests
#   bench        Run paired no-use vs active-use & combined multilingual benchmark
#   audit        Run binary purity audit + tamper self-test + contract coverage check
#   all          Run standalone, consumers, purity, gates, parity, and audit
#
# Single-case replay:
#   tools/verify/run_four_libs.sh --case s3_toronto_dst
#   tools/verify/run_four_libs.sh --case p6_chunked_decoding
#   tools/verify/run_four_libs.sh --case measure_arabic_joining_marks
#   tools/verify/run_four_libs.sh --case p7_canvas_3x3_exact_pixels
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BLOOD="${BLOOD:-blood}"
SUITE="all"
CASE_ID=""
OUT_DIR="${MARROW_VERIFY_OUT:-$ROOT/build/verify/four-libs}"
FONTS_DIR="${MARROW_FONTS_DIR:-$HOME/.marrow-four-libs/fonts}"
WPT_DIR="${MARROW_WPT_DIR:-$HOME/.marrow-four-libs/corpora/wpt}"

if [[ -n "${CHROMIUM:-}" ]]; then
  CHROME_BIN="$CHROMIUM"
elif [[ "$(uname -s)" = "Darwin" && -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]]; then
  CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
else
  CHROME_BIN="/usr/local/bin/chrome-headless-shell"
fi

usage() {
  sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --suite) SUITE="$2"; shift 2 ;;
    --case) CASE_ID="$2"; shift 2 ;;
    --out-dir) OUT_DIR="$2"; shift 2 ;;
    --chromium) CHROME_BIN="$2"; shift 2 ;;
    --fonts) FONTS_DIR="$2"; shift 2 ;;
    --wpt) WPT_DIR="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "run_four_libs.sh: unknown option '$1'" >&2; usage; exit 2 ;;
  esac
done

mkdir -p "$OUT_DIR"

if [[ -n "$CASE_ID" ]]; then
  echo "=== Single-case replay: $CASE_ID ==="
  exec node "$ROOT/tools/verify/replay_case.mjs" \
    --case "$CASE_ID" \
    --marrow "$ROOT/build/marrow" \
    --marrowd "$ROOT/build/marrowd" \
    --chromium "$CHROME_BIN" \
    --out "$OUT_DIR/replay_${CASE_ID//[:\/]/_}.json"
fi

run_standalone() {
  echo "=== [standalone] Check, test, and build all 4 pure-Blood libraries ==="
  for lib in marrow-intl marrow-encoding marrow-shape marrow-raster; do
    echo "--- libs/$lib ---"
    (
      cd "$ROOT/libs/$lib"
      "$BLOOD" check
      BLOOD_NO_VERDICT_CACHE=1 "$BLOOD" test
    )
  done
}

run_purity() {
  echo "=== [purity] Verify zero FFI & zero native ICU/CoreText/HarfBuzz/FreeType/Skia links ==="
  for lib in marrow-intl marrow-encoding marrow-shape marrow-raster; do
    if grep -Eq '^\s*ffi\s*:' "$ROOT/libs/$lib/package.blood"; then
      echo "FAIL: libs/$lib/package.blood declares FFI!" >&2
      exit 1
    fi
    if grep -rnE '\bextern\s+"C"|\b@ffi\b' "$ROOT/libs/$lib/src/" >/dev/null 2>&1; then
      echo "FAIL: libs/$lib/src contains FFI declarations!" >&2
      exit 1
    fi
  done
  local tmpd
  tmpd="$(mktemp -d)"
  trap 'rm -rf "$tmpd"' RETURN
  for lib in marrow-intl marrow-encoding marrow-shape marrow-raster; do
    local bin="$tmpd/$lib"
    (cd "$ROOT/libs/$lib/examples/basic" && "$BLOOD" build --opt=s -o "$bin")
    local links
    if [[ "$(uname -s)" = "Darwin" ]]; then
      links="$(otool -L "$bin")"
    else
      links="$(readelf -d "$bin" | grep NEEDED || true)"
    fi
    if printf '%s\n' "$links" | grep -iEq 'libicu|coretext|harfbuzz|freetype|skia|chromium|pango|cairo'; then
      echo "FAIL: $lib links forbidden native library:" >&2
      printf '%s\n' "$links" >&2
      exit 1
    fi
    echo "ok   $lib standalone binary pure ($(wc -c < "$bin" | tr -d ' ') B)"
  done
  if [[ -x "$ROOT/build/marrowd" ]]; then
    local dlinks
    if [[ "$(uname -s)" = "Darwin" ]]; then
      dlinks="$(otool -L "$ROOT/build/marrowd")"
    else
      dlinks="$(readelf -d "$ROOT/build/marrowd" | grep NEEDED || true)"
    fi
    if printf '%s\n' "$dlinks" | grep -iEq 'libicu|coretext|harfbuzz|freetype|skia|chromium|pango|cairo'; then
      echo "FAIL: build/marrowd links forbidden native library:" >&2
      printf '%s\n' "$dlinks" >&2
      exit 1
    fi
    echo "ok   build/marrowd pure of ICU/CoreText/HarfBuzz/FreeType/Skia"
  fi
}

run_consumers() {
  echo "=== [consumers] Clean external .Path + combined 4-library consumer outside Marrow tree ==="
  local tmpd
  tmpd="$(mktemp -d)"
  trap 'rm -rf "$tmpd"' RETURN

  # Combined clean external workspace importing all 4 standalone packages via .Path (zero Marrow code!)
  mkdir -p "$tmpd/ext_ws/libs" "$tmpd/ext_ws/app"
  for lib in marrow-intl marrow-encoding marrow-shape marrow-raster; do
    cp -R "$ROOT/libs/$lib" "$tmpd/ext_ws/libs/$lib"
  done
  cat > "$tmpd/ext_ws/workspace.blood" <<'EOF'
Workspace {
    members: [
        "app",
        "libs/marrow-intl",
        "libs/marrow-encoding",
        "libs/marrow-shape",
        "libs/marrow-raster",
    ]
}
EOF
  cat > "$tmpd/ext_ws/app/package.blood" <<'EOF'
Package {
    name: "ext_all_four"
    version: "0.1.0"
    entry: "ext_all_four.main"
    caps: [.Stdio, .Fs]
    deps: [
        Dep { name: "marrow_intl", source: .Path { path: "../libs/marrow-intl" }, caps: [.Fs] }
        Dep { name: "marrow_encoding", source: .Path { path: "../libs/marrow-encoding" }, caps: [] }
        Dep { name: "marrow_shape", source: .Path { path: "../libs/marrow-shape" }, caps: [] }
        Dep { name: "marrow_raster", source: .Path { path: "../libs/marrow-raster" }, caps: [] }
    ]
}
EOF
  cat > "$tmpd/ext_ws/app/main.blood" <<'EOF'
namespace ext_all_four

pub fn main() -> u8 {
    provide { std.sys.Host } {
        let ist: marrow_intl.IntlStore = marrow_intl.IntlStore.new()
        let cat: str = ist.select_plural("pl", false, 2.0, 0, 3, -1, -1)
        let enc: marrow_encoding.Encoding = marrow_encoding.lookup_label("shift_jis") ?? .Utf8
        let cache: marrow_encoding.IndexCache = marrow_encoding.IndexCache.new()
        let dec: marrow_encoding.Decoder = marrow_encoding.Decoder.new(enc, false, false)
        let text: str = dec.decode_to_str(mut cache, [0x4F, 0x4B], true) catch { _ => "" }
        let sst: marrow_shape.ShapeStore = marrow_shape.ShapeStore.new()
        let runs: Vec<marrow_shape.ShapedRun> = marrow_shape.shape_text(mut sst, [], text, 16.0, .Ltr, [])
        let gcount: u64 = if runs.is_empty() { 0 } else { runs[0].glyphs.len() }
        let c: marrow_raster.Canvas = marrow_raster.Canvas.new(16, 16) catch { _ => return 2 }
        c.fill_rect(1.0, 1.0, 4.0, 4.0, marrow_raster.Paint.solid(marrow_raster.Rgba.rgba(255, 0, 0, 255)))
        let png: Vec<u8> = marrow_raster.encode_png(c.surface)
        let ok: bool = cat == "few" && text == "OK" && gcount == 2 && png.len() > 40
        std.sys.Stdio.write_out(std.bytes.of_str("EXT_ALL_FOUR_PATH_OK cat=${cat} txt=${text} glyphs=${gcount} png=${png.len()}\n")) catch { _ => {} }
        if ok { 0 } else { 1 }
    }
}
EOF
  (
    cd "$tmpd/ext_ws/app"
    "$BLOOD" pkg lock
    "$BLOOD" pkg fetch
    "$BLOOD" build ext_all_four.main --opt=s -o "$tmpd/all_four_bin"
    "$tmpd/all_four_bin"
  )

  # Local Git-tag consumer test if all 4 version tags exist
  if git -C "$ROOT" rev-parse --verify marrow-intl-v0.1.0 >/dev/null 2>&1 \
     && git -C "$ROOT" rev-parse --verify marrow-encoding-v0.1.0 >/dev/null 2>&1 \
     && git -C "$ROOT" rev-parse --verify marrow-shape-v0.1.0 >/dev/null 2>&1 \
     && git -C "$ROOT" rev-parse --verify marrow-raster-v0.1.0 >/dev/null 2>&1; then
    mkdir -p "$tmpd/git_four"
    cat > "$tmpd/git_four/package.blood" <<EOF
Package {
    name: "ext_git_four"
    version: "0.1.0"
    entry: "ext_git_four.main"
    caps: [.Stdio, .Fs]
    deps: [
        Dep { name: "marrow_intl", source: .Git { url: "file://$ROOT", tag: "marrow-intl-v0.1.0", path: "libs/marrow-intl" }, caps: [.Fs] }
        Dep { name: "marrow_encoding", source: .Git { url: "file://$ROOT", tag: "marrow-encoding-v0.1.0", path: "libs/marrow-encoding" }, caps: [] }
        Dep { name: "marrow_shape", source: .Git { url: "file://$ROOT", tag: "marrow-shape-v0.1.0", path: "libs/marrow-shape" }, caps: [] }
        Dep { name: "marrow_raster", source: .Git { url: "file://$ROOT", tag: "marrow-raster-v0.1.0", path: "libs/marrow-raster" }, caps: [] }
    ]
    grants: [
        Grant { via: ["marrow_intl", "time"], caps: [.Fs] }
    ]
}
EOF
    cp "$tmpd/ext_ws/app/main.blood" "$tmpd/git_four/main.blood"
    sed -i.bak 's/ext_all_four/ext_git_four/g; s/EXT_ALL_FOUR_PATH_OK/EXT_ALL_FOUR_GIT_OK/g' "$tmpd/git_four/main.blood"
    rm -f "$tmpd/git_four/main.blood.bak"
    (
      cd "$tmpd/git_four"
      "$BLOOD" pkg lock
      "$BLOOD" pkg fetch
      "$BLOOD" build ext_git_four.main --opt=s -o "$tmpd/git_four_bin"
      "$tmpd/git_four_bin"
    )
  fi
}

run_parity_one() {
  local which="$1"
  if [[ ! -x "$ROOT/build/marrowd" ]]; then
    echo "Building shipping build/marrowd (--opt=s)..."
    (cd "$ROOT" && "$BLOOD" build marrow.daemon.main --opt=s -o build/marrowd)
  fi
  case "$which" in
    intl)
      node "$ROOT/tools/verify/intl_parity.mjs" \
        --marrowd "$ROOT/build/marrowd" --chromium "$CHROME_BIN" \
        --out "$OUT_DIR/intl_parity.json"
      ;;
    encoding)
      node "$ROOT/tools/verify/encoding_parity.mjs" \
        --marrowd "$ROOT/build/marrowd" --chromium "$CHROME_BIN" \
        --out "$OUT_DIR/encoding_parity.json"
      ;;
    shape)
      node "$ROOT/tools/verify/shape_parity.mjs" \
        --marrowd "$ROOT/build/marrowd" --chromium "$CHROME_BIN" \
        --fonts "$FONTS_DIR" --out "$OUT_DIR/shape_parity.json"
      ;;
    raster)
      node "$ROOT/tools/verify/raster_parity.mjs" \
        --marrowd "$ROOT/build/marrowd" --chromium "$CHROME_BIN" \
        --fonts "$FONTS_DIR" --diff-dir "$OUT_DIR/diffs" \
        --out "$OUT_DIR/raster_parity.json"
      ;;
  esac
}

run_gates() {
  echo "=== [gates] Workspace blood check, blood test, and verification self-tests ==="
  (
    cd "$ROOT"
    "$BLOOD" check
    BLOOD_NO_VERDICT_CACHE=1 "$BLOOD" test
    node tools/verify/observe.test.mjs
    node tools/verify/stats.test.mjs
    node tools/verify/diff_router.test.mjs
    node tools/verify/tamper_tests.mjs --out "$OUT_DIR/tamper_tests.json"
  )
}

run_wpt() {
  echo "=== [wpt] Real-browser WPT suites (encoding, HTML charset, CSS text, Canvas 2D) ==="
  if [[ ! -d "$WPT_DIR/resources" ]]; then
    echo "BLOCKED: WPT corpus not found at $WPT_DIR (pass --wpt DIR)" >&2
    exit 3
  fi
  local enc_files=()
  while IFS= read -r f; do enc_files+=("$f"); done < <(cd "$WPT_DIR" && find encoding -maxdepth 2 \( -name "*.any.js" -o -name "*.window.js" \) | sort | head -n 40)
  node "$ROOT/tools/verify/run_wpt.mjs" --wpt "$WPT_DIR" --marrowd "$ROOT/build/marrowd" --out "$OUT_DIR/wpt_encoding.json" "${enc_files[@]}"
  local cs_files=()
  while IFS= read -r f; do cs_files+=("$f"); done < <(cd "$WPT_DIR" && grep -rl "testharness.js" html/syntax/charset/ | sort)
  node "$ROOT/tools/verify/run_wpt.mjs" --wpt "$WPT_DIR" --marrowd "$ROOT/build/marrowd" --out "$OUT_DIR/wpt_html_charset.json" "${cs_files[@]}"
  local c2d_files=()
  for d in drawing-rectangles-to-the-canvas pixel-manipulation transformations compositing fill-and-stroke-styles the-canvas-state; do
    while IFS= read -r f; do c2d_files+=("$f"); done < <(cd "$WPT_DIR" && find "html/canvas/element/$d" -maxdepth 1 -name "2d.*.html" ! -name "*-ref.html" | sort | head -n 15)
  done
  node "$ROOT/tools/verify/run_wpt.mjs" --wpt "$WPT_DIR" --marrowd "$ROOT/build/marrowd" --timeout 5000 --out "$OUT_DIR/wpt_canvas.json" "${c2d_files[@]}"
}

run_audit() {
  echo "=== [audit] Diff contract routing + tamper tests + hygiene ==="
  (
    cd "$ROOT"
    node tools/verify/tamper_tests.mjs --out "$OUT_DIR/tamper_tests.json"
    node tools/verify/diff_router.test.mjs
    bash tools/verify_gate.sh quick --base a6b8c13 --head HEAD --dry-run || true
  )
}

case "$SUITE" in
  standalone) run_standalone ;;
  consumers) run_consumers ;;
  purity) run_purity ;;
  intl|encoding|shape|raster) run_parity_one "$SUITE" ;;
  parity)
    run_parity_one intl
    run_parity_one encoding
    run_parity_one shape
    run_parity_one raster
    ;;
  wpt) run_wpt ;;
  gates) run_gates ;;
  bench)
    node "$ROOT/tools/verify/four_libs_bench.mjs" \
      --marrowd "$ROOT/build/marrowd" --chromium "$CHROME_BIN" \
      --fonts "$FONTS_DIR" --out "$OUT_DIR/four_libs_bench.json"
    ;;
  audit) run_audit ;;
  all)
    run_standalone
    run_purity
    run_consumers
    run_gates
    run_parity_one intl
    run_parity_one encoding
    run_parity_one shape
    run_parity_one raster
    run_audit
    ;;
  *)
    echo "run_four_libs.sh: unknown suite '$SUITE'" >&2
    usage
    exit 2
    ;;
esac
echo "=== run_four_libs.sh ($SUITE) DONE ==="
