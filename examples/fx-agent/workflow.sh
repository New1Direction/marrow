#!/usr/bin/env bash
# Live runnable Unix coding-agent workflow (`fx` / shell agent -> `marrow` CLI).
# Verifies: `marrow doctor --json`, `--format markdown --main-only --sanitize`,
# `-i --diff`, `marrow preview`, and streaming `marrow batch` against a real `marrowd`.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

COMMON_ROOT=""
if command -v git >/dev/null 2>&1; then
  GIT_COMMON="$(git -C "$ROOT" rev-parse --git-common-dir 2>/dev/null || true)"
  if [ -n "$GIT_COMMON" ]; then
    case "$GIT_COMMON" in
      /*) COMMON_ROOT="$(cd "$GIT_COMMON/.." 2>/dev/null && pwd || true)" ;;
      *)  COMMON_ROOT="$(cd "$ROOT/$GIT_COMMON/.." 2>/dev/null && pwd || true)" ;;
    esac
  fi
fi

resolve_bin() {
  local env_val="$1"
  local rel="$2"
  local fallback="$3"
  if [ -n "$env_val" ] && [ -x "$env_val" ]; then echo "$env_val"; return; fi
  if [ -x "$ROOT/$rel" ]; then echo "$ROOT/$rel"; return; fi
  if [ -n "$COMMON_ROOT" ] && [ -x "$COMMON_ROOT/$rel" ]; then echo "$COMMON_ROOT/$rel"; return; fi
  echo "$fallback"
}

MARROW="$(resolve_bin "${MARROW_BIN:-}" "build/marrow" "marrow")"
MARROWD="$(resolve_bin "${MARROW_DAEMON_BIN:-}" "build/marrowd" "marrowd")"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/marrow-ex-fx-XXXXXX")"
chmod 700 "$WORK_DIR"
SOCK="$WORK_DIR/m.sock"
VAULT="$WORK_DIR/vault.db"
PORT_FILE="$WORK_DIR/port"
SRV_PID=""
DAEMON_PID=""

cleanup() {
  if [ -n "$DAEMON_PID" ] && kill -0 "$DAEMON_PID" 2>/dev/null; then
    kill -TERM "$DAEMON_PID" 2>/dev/null || true
    wait "$DAEMON_PID" 2>/dev/null || true
  fi
  if [ -n "$SRV_PID" ] && kill -0 "$SRV_PID" 2>/dev/null; then
    kill -TERM "$SRV_PID" 2>/dev/null || true
    wait "$SRV_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

# Validate fx.json syntax
node -e 'const fs = require("node:fs"); JSON.parse(fs.readFileSync(process.argv[1], "utf8"));' "$SCRIPT_DIR/fx.json"

# 1. Start ephemeral local HTTP fixture server
node -e '
  const http = require("node:http");
  const fs = require("node:fs");
  let submits = 0;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/article") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>CLI Guide</title></head><body>
        <aside>SIDEBAR_CHROME_NOISE_99</aside>
        <main><article>
          <h1>Marrow CLI Architecture</h1>
          <p>Unix agents compose Marrow over JSON stdout with minimal token budgets.</p>
          <div style="display:none">HIDDEN_INJECTION_DO_NOT_LEAK</div>
        </article></main>
      </body></html>`);
      return;
    }
    if (u.pathname === "/app") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Deploy Console</title></head><body>
        <main>
          <label for="tag">Release Tag</label>
          <input id="tag" type="text">
          <button id="deploy" type="button">Trigger Deploy</button>
          <div id="state">idle</div>
        </main>
        <script>
          document.getElementById("deploy").addEventListener("click", () => {
            const tag = document.getElementById("tag").value;
            fetch("/api/deploy", { method: "POST", body: tag })
              .then(r => r.json())
              .then(j => { document.getElementById("state").textContent = "deployed:" + tag + ":" + j.count; });
          });
        </script>
      </body></html>`);
      return;
    }
    if (u.pathname === "/api/deploy" && req.method === "POST") {
      submits++;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, count: submits }));
      return;
    }
    if (u.pathname.startsWith("/page/")) {
      const id = u.pathname.slice("/page/".length);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Doc ${id}</title></head><body><main><h1>Item ${id}</h1></main></body></html>`);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  srv.listen(0, "127.0.0.1", () => {
    fs.writeFileSync(process.argv[1], String(srv.address().port));
  });
' "$PORT_FILE" &
SRV_PID=$!

for _ in $(seq 1 100); do
  [ -s "$PORT_FILE" ] && break
  sleep 0.02
done
PORT="$(cat "$PORT_FILE")"
BASE_URL="http://127.0.0.1:$PORT"

# 2. Start isolated marrowd
export MARROW_MASTER_KEY="fx-starter-ephemeral-key-0123456789abcdef"
"$MARROWD" --socket "$SOCK" --vault "$VAULT" --threads 2 --max-workers 8 >"$WORK_DIR/marrowd.log" 2>&1 &
DAEMON_PID=$!
for _ in $(seq 1 150); do
  [ -S "$SOCK" ] && break
  sleep 0.02
done

# 3. Preflight via `marrow doctor --json`
DOCTOR_JSON="$("$MARROW" doctor --json --socket "$SOCK" --vault "$VAULT")"
node -e '
  const d = JSON.parse(process.argv[1]);
  if (!d.ok || !d.socket?.daemon_reachable) throw new Error("doctor failed: " + process.argv[1]);
' "$DOCTOR_JSON"

# 4. Create 3 isolated profiles
"$MARROW" --socket "$SOCK" profile create --count 3 >/dev/null

# 5. Low-token article read (`--format markdown --main-only --sanitize`)
MD_JSON="$("$MARROW" --socket "$SOCK" open p1 "$BASE_URL/article" --format markdown --main-only --sanitize)"
node -e '
  const r = JSON.parse(process.argv[1]);
  const md = r.markdown || "";
  if (!md.includes("# Marrow CLI Architecture")) throw new Error("missing heading");
  if (md.includes("SIDEBAR_CHROME_NOISE_99")) throw new Error("sidebar chrome not stripped");
  if (md.includes("HIDDEN_INJECTION_DO_NOT_LEAK")) throw new Error("hidden injection leaked");
  if ((r.security?.hidden_stripped || 0) < 1) throw new Error("expected hidden_stripped >= 1");
' "$MD_JSON"

# 6. Interactive `-i --diff` loop with `preview` dry-run before commit
"$MARROW" --socket "$SOCK" open p1 "$BASE_URL/app" -i --sanitize >/dev/null
"$MARROW" --socket "$SOCK" act p1 type 'label="Release Tag"' "v0.3.0" --no-snapshot >/dev/null
PREV_JSON="$("$MARROW" --socket "$SOCK" preview p1 click 'role=button[name="Trigger Deploy"]')"
node -e '
  const r = JSON.parse(process.argv[1]);
  if (!r.dry_run) throw new Error("expected dry_run=true");
  const hit = (r.intercepted_requests || []).some(x => x.method === "POST" && x.url.includes("/api/deploy") && x.blocked);
  if (!hit) throw new Error("expected intercepted POST /api/deploy: " + process.argv[1]);
' "$PREV_JSON"

ACT_JSON="$("$MARROW" --socket "$SOCK" act p1 click 'role=button[name="Trigger Deploy"]' --diff --effects)"
WAIT_JSON="$("$MARROW" --socket "$SOCK" wait p1 --text "deployed:v0.3.0:1" --timeout-ms 4000 --snapshot)"
node -e '
  const a = JSON.parse(process.argv[1]);
  const w = JSON.parse(process.argv[2]);
  if (!a.diff) throw new Error("expected diff=true");
  if (!w.ok || !JSON.stringify(w).includes("deployed:v0.3.0:1")) throw new Error("deploy state mismatch");
' "$ACT_JSON" "$WAIT_JSON"

# 7. Pipelined multi-profile `marrow batch`
BATCH_IN="$WORK_DIR/batch.jsonl"
cat >"$BATCH_IN" <<EOF
{"id":"b1","method":"open","params":{"profile":"p1","url":"$BASE_URL/page/one","format":"markdown","main_only":true}}
{"id":"b2","method":"open","params":{"profile":"p2","url":"$BASE_URL/page/two","format":"markdown","main_only":true}}
{"id":"b3","method":"open","params":{"profile":"p3","url":"$BASE_URL/page/three","format":"markdown","main_only":true}}
EOF

BATCH_OUT="$("$MARROW" --socket "$SOCK" batch --input "$BATCH_IN" --max-inflight 3 --ordered)"
node -e '
  const lines = process.argv[1].trim().split("\n").map(l => JSON.parse(l));
  if (lines.length !== 3) throw new Error("expected 3 batch rows");
  for (const [idx, expected] of [["b1", "Item one"], ["b2", "Item two"], ["b3", "Item three"]].entries()) {
    const row = lines[idx];
    if (!row.ok || row.id !== expected[0] || !String(row.result?.markdown || "").includes(expected[1])) {
      throw new Error("batch row mismatch: " + JSON.stringify(row));
    }
  }
' "$BATCH_OUT"

echo "ok   [fx-agent] doctor + markdown/sanitize + preview + -i/--diff + 3-way batch verified"
