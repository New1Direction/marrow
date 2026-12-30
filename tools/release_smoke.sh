#!/usr/bin/env bash
# End-to-end smoke test for stripped release binaries (Linux & macOS).
# Verifies:
#   1. --version matches expected version
#   2. macOS Mach-O minos == 15.0 (otool -l)
#   3. Live marrowd + marrow: Intl, TextDecoder('shift_jis'), and `screenshot --native` PNG
# Usage: bash tools/release_smoke.sh <marrow_bin> <marrowd_bin> <expected_version>
set -euo pipefail

MARROW_BIN="${1:?usage: release_smoke.sh <marrow> <marrowd> <version>}"
MARROWD_BIN="${2:?usage: release_smoke.sh <marrow> <marrowd> <version>}"
EXPECT_VER="${3:?usage: release_smoke.sh <marrow> <marrowd> <version>}"

GOT_CLI="$("$MARROW_BIN" --version)"
GOT_DAEMON="$("$MARROWD_BIN" --version)"
test "$GOT_CLI" = "marrow ${EXPECT_VER}" || { echo "unexpected marrow --version: $GOT_CLI" >&2; exit 1; }
test "$GOT_DAEMON" = "marrowd ${EXPECT_VER}" || { echo "unexpected marrowd --version: $GOT_DAEMON" >&2; exit 1; }

if [ "$(uname -s)" = "Darwin" ]; then
  for b in "$MARROW_BIN" "$MARROWD_BIN"; do
    MINOS="$(otool -l "$b" | awk '/minos/{print $2; exit}')"
    echo "minos check: $(basename "$b") -> ${MINOS}"
    test "$MINOS" = "15.0" || { echo "expected minos 15.0 for $b, got ${MINOS}" >&2; exit 1; }
  done
fi

TMP="$(mktemp -d)"
DPID=""
SPID=""
cleanup() {
  [ -n "$DPID" ] && kill "$DPID" 2>/dev/null || true
  [ -n "$SPID" ] && kill "$SPID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

PORT_FILE="$TMP/port"
python3 - "$PORT_FILE" <<'PY' &
import http.server, socketserver, sys

HTML = b"""<!doctype html><html><head><meta charset="utf-8"><style>
body { margin: 0; padding: 16px; background: #ffffff; color: #111827; font-family: sans-serif; }
#box { width: 240px; padding: 8px; text-align: center; background: #e0f2fe; }
</style></head><body>
<div id="box"><span>Short<br>A much longer second line</span></div>
<div id="out">pending</div>
<canvas id="c" width="120" height="40"></canvas>
<script>
const d = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date('2026-06-15T12:00:00Z'));
const pr = new Intl.PluralRules('en').select(2);
const jp = new TextDecoder('shift_jis').decode(new Uint8Array([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]));
document.getElementById('out').textContent = 'INTL=' + d + ':' + pr + ' SJIS=' + jp;
const ctx = document.getElementById('c').getContext('2d');
ctx.fillStyle = '#2563eb';
ctx.fillRect(0, 0, 120, 40);
</script>
</body></html>"""

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(HTML)))
        self.end_headers()
        self.wfile.write(HTML)
    def log_message(self, *args): pass

srv = socketserver.TCPServer(("127.0.0.1", 0), H)
with open(sys.argv[1], "w") as f:
    f.write(str(srv.server_address[1]))
srv.serve_forever()
PY
SPID=$!

for _ in $(seq 1 50); do
  [ -s "$PORT_FILE" ] && break
  sleep 0.05
done
PORT="$(cat "$PORT_FILE")"

SOCK="$TMP/marrowd.sock"
VAULT="$TMP/vault.db"
MARROW_MASTER_KEY="release-smoke-master-key-0123456789" \
  "$MARROWD_BIN" --socket "$SOCK" --vault "$VAULT" >"$TMP/daemon.log" 2>&1 &
DPID=$!

for _ in $(seq 1 100); do
  if "$MARROW_BIN" --socket "$SOCK" stats >/dev/null 2>&1; then break; fi
  sleep 0.05
done

"$MARROW_BIN" --socket "$SOCK" profile create --count 1 >/dev/null
"$MARROW_BIN" --socket "$SOCK" open p1 "http://127.0.0.1:${PORT}/" >/dev/null
SNAP="$("$MARROW_BIN" --socket "$SOCK" snapshot p1)"
printf '%s\n' "$SNAP" | python3 -c '
import json, sys
s = sys.stdin.read()
assert "INTL=2026-06-15:other" in s, f"Intl check failed: {s[:400]}"
assert "SJIS=\u65e5\u672c\u8a9e" in s, f"Shift_JIS check failed: {s[:400]}"
print("release_smoke: Intl + TextDecoder(shift_jis) OK")
'

SHOT="$TMP/shot.png"
"$MARROW_BIN" --socket "$SOCK" screenshot p1 --native --out "$SHOT" >/dev/null
python3 - "$SHOT" <<'PY'
import struct, sys
b = open(sys.argv[1], "rb").read()
assert b[:8] == b"\x89PNG\r\n\x1a\n", f"bad PNG signature: {b[:8]!r}"
assert b[12:16] == b"IHDR", "missing IHDR"
w, h = struct.unpack(">II", b[16:24])
assert w >= 800 and h >= 600 and len(b) > 1000, f"unexpected PNG: {w}x{h} {len(b)} bytes"
print(f"release_smoke: screenshot --native OK ({w}x{h}, {len(b)} bytes)")
PY
