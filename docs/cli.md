# Marrow CLI, Daemon, MCP & RPC Reference

Complete command-line, daemon, progressive 31-tool MCP, and JSON-RPC surface for Marrow `v0.8.0`.

All `marrow` commands emit JSON on stdout (exit `0`). Errors emit structured JSON on stderr (exit `1` for runtime errors, `2` for usage errors).

---

## 1. Global Client Flags & Environment

```sh
marrow [--socket PATH | --remote HOST:PORT [--tls-ca FILE] [--tls-client-cert FILE --tls-client-key FILE] [--auth-token-file FILE]] COMMAND
```

| Flag | Environment Variable | Default / Purpose |
|---|---|---|
| `--socket PATH` | `MARROW_SOCKET` | Local private Unix socket (`/tmp/marrowd.sock`, mode `0600`) |
| `--remote HOST:PORT` | `MARROW_REMOTE` | Remote fail-closed TLS/mTLS + Bearer `marrowd` endpoint |
| `--tls-ca FILE` | `MARROW_TLS_CA` | Trusted CA bundle for `--remote` TLS server verification |
| `--tls-client-cert FILE` | `MARROW_TLS_CLIENT_CERT` | Client certificate for optional mTLS |
| `--tls-client-key FILE` | `MARROW_TLS_CLIENT_KEY` | Client private key for optional mTLS |
| `--auth-token-file FILE` | `MARROW_AUTH_TOKEN_FILE` / `MARROW_AUTH_TOKEN` | Bearer token (`>= 24` chars) for `--remote` RPC |
| `--version` / `-V` | — | Print `marrow 0.8.0` |
| `--help` / `-h` | — | Print CLI usage |

---

## 2. Daemon (`marrowd`) Flags & Environment

```sh
export MARROW_MASTER_KEY='at-least-16-characters-stored-safely'
marrowd [OPTIONS]
```

There is no key recovery if `MARROW_MASTER_KEY` is lost.

| Flag | Environment Variable | Default / Purpose |
|---|---|---|
| `--socket PATH` | — | Private Unix socket path (`/tmp/marrowd.sock`, mode `0600`) |
| `--vault PATH` | `MARROW_VAULT` | AES-256-GCM SQLite WAL vault (`$HOME/.marrow/vault.db`, mode `0600`) |
| `--max-workers N` | — | Max concurrently mounted profiles (`64`, range `1..4096`) |
| `--threads N` | — | Sharded worker lanes (default `clamp(ncpu + ncpu/2, 4, 24)`, range `1..256`) |
| `--worker-procs N` | — | Isolated worker child process pool cap (`8` default; starts with `0` idle workers and scales lazily on first tab up to `N`; `0` selects legacy single-process mode) |
| `--seed-tools FILE` | — | Preload a verified portable tool/flow pack (`marrow.toolpack.v1`, `marrow.flowpack.v1`, or `marrow.pack.v1`) into the encrypted vault at startup (repeatable; fail-closed on SHA-256 tamper or credential/SSRF violation) |
| `--isolate-tabs` | — | Dedicate one isolated OS worker process per mounted tab (`49/49` crash survival; empty workers are reclaimed on `evict`) |
| `--max-rss-mb N` | — | Soft RSS ceiling for idle vaulted tab eviction (`450` MiB) |
| `--js-heap-mb N` | — | Base per-tab JS heap limit under load (`32` MiB) |
| `--max-tab-heap-mb N` | — | Adaptive per-tab JS heap ceiling on light loads (`96` MiB, scales down to `--js-heap-mb`) |
| `--settle-ms N` | — | Default navigation settle window (`1500` ms) |
| `--cdp-port N` | — | Enable loopback RFC 6455 WebSocket CDP (`127.0.0.1`); writes secret path to `<socket>.cdp` (`0600`) |
| `--metrics-port N` | — | Enable opt-in loopback-only Prometheus `/metrics` & `/healthz` (`0` extra threads) |
| `--max-checkpoints N` | — | Max live in-memory checkpoints (`64`, range `1..1024`) |
| `--max-checkpoint-mb N` | — | Max memory budget for live checkpoints (`128` MiB) |
| `--max-speculative N` | — | Max concurrent speculative branches (`64`) |
| `--listen HOST:PORT` | — | Enable fail-closed BoringSSL TLS + Bearer network RPC (requires `--tls-cert`, `--tls-key`, and auth token) |
| `--tls-cert FILE` / `--tls-key FILE` | — | Server TLS certificate and private key for `--listen` |
| `--tls-client-ca FILE` | — | Optional CA bundle enforcing strict mTLS client certificate verification |
| `--auth-token-file FILE` | `MARROW_AUTH_TOKEN` | Mode-`0600` Bearer token file (`>= 24` chars) for `--listen` |
| `--tier3-bin PATH` | `MARROW_TIER3_BIN` | Opt-in Tier-3 browser executable (set `MARROW_TIER3_NO_SANDBOX=1` on Ubuntu 24.04 AppArmor hosts) |
| `--tier3-cdp WS_OR_HTTP_URL` | `MARROW_TIER3_CDP` | Opt-in Tier-3 CDP endpoint |
| `--auto-escalate` | `MARROW_AUTO_ESCALATE=1` | Enable policy-driven Tier-2 -> Tier-3 auto-escalation |
| `--auto-demote` / `--no-auto-demote` | `MARROW_AUTO_DEMOTE=1\|0` | Auto-demote back to Tier 2 on ordinary navigations (default `on`) |
| `--escalate-domains H1,H2` | `MARROW_ESCALATE_DOMAINS` | Comma-separated hostnames always escalated to Tier 3 |
| `--policy FILE` | — | Load initial declarative Guardian session policy JSON |
| `--sanitize-default` | — | Enable `--sanitize` prompt-injection stripping on all snapshots by default |
| `--no-wasm` | `MARROW_NO_WASM=1` | Disable optional WebAssembly runtime completely |
| `--record TAPE` / `--replay TAPE` | — | Record or replay deterministic offline execution tapes |
| `--replay-seed N` | `MARROW_REPLAY_SEED` | Deterministic PRNG seed for replay |
| — | `MARROW_CA_FILE` | Extra trusted CA bundle for outbound HTTPS |
| — | `MARROW_BUNDLE_KEY` | Default independent passphrase (`>= 16` chars) for `.marrowprofile` export/import |

**Crash recovery & what is lost in a crash (`--worker-procs` / `--isolate-tabs`):**
- When an isolated worker process crashes (`SIGKILL`, OOM, or panic), in-flight requests fail immediately with `-32025` (`replayed: false`) — clicks, form submits, and purchases are **never** replayed automatically.
- **Preserved (restored from encrypted vault):** last URL, cookies, and committed `localStorage`/`sessionStorage`/`IndexedDB`.
- **Lost in a crash:** unsaved in-memory JavaScript variables and closures, unsaved form field drafts, uncommitted DOM mutations, and in-flight network/action state. The next reply on a restored tab sets `tab_restored: true`, `unsaved_state_lost: true`, and `recovery_notice` (and prepends `[WARNING: ...]` in MCP).
- **Crash-loop protection:** innocent neighbor tabs restore immediately onto healthy shared worker(s), while the crashing tab reopens in its own dedicated worker after exponential backoff (`500 ms -> 1.5 s -> 4 s -> 10 s`). If a tab crashes twice within 60 seconds, automatic reopening stops (`-32026`, `crash_loop_quarantined`) until you call `open` with a different URL.

---

## 3. CLI Commands by Workflow

### Diagnostics & Lifecycle

| Command | Description |
|---|---|
| `marrow doctor [--json] [--human] [--strict] [--socket P] [--vault P] [--cdp-file P]` | 100% read-only environment & daemon probe (`0600` checks, RSS/uptime, Tier-3 detection, Wasm, MCP profile; zero secret leaks; `--strict` exits `1` if `ok: false`) |
| `marrow stats` | Live daemon RSS, heap, uptime, worker/mount counts, evictions, escalations, and swap latency |
| `marrow console P [--lease-token TOK]` | Secret-redacted page console and JS error log |
| `marrow evict P [--effects] [--idempotency-key K] [--lease-token TOK]` | Flush dirty state to encrypted vault and unmount live tab to free RAM |

### Profiles, Portable Bundles & Bookmarks

| Command | Description |
|---|---|
| `marrow profile create --count N [--proxies FILE]` | Create `N` isolated profiles (`p1`..`pN`), assigning proxies round-robin |
| `marrow profile show P` | Profile settings and state counts (never prints cookie values or proxy secrets) |
| `marrow profile export P --out FILE [--passphrase-env VAR] [--include-checkpoints] [--no-proxy] [--lease-token TOK]` | Seal cookies, storage, IndexedDB, optional proxy, and optional durable checkpoints into a mode-`0600` AES-256-GCM `.marrowprofile` bundle using an independent PBKDF2-HMAC-SHA256 passphrase (`>= 16` chars) |
| `marrow profile import FILE [--as P] [--passphrase-env VAR] [--overwrite] [--lease-token TOK]` | Verify header AAD + GCM tag and import a `.marrowprofile` bundle under this daemon's `MARROW_MASTER_KEY` |
| `marrow bookmarks import <FILE\|->` | Parse Netscape `bookmarks.html` (nested folders) or plain link lists into secret-redacted `http(s)` JSON bookmarks |

### Navigation, Reading & Visual Grounding

| Command | Description |
|---|---|
| `marrow open P URL [--tier auto\|auto-escalate\|1\|2\|3] [--auto-escalate] [--auto-adapt] [--no-shared-tools] [--require-visual] [--download-dir DIR] [--no-snapshot] [-i\|--interactive] [--diff] [--format a11y\|markdown\|tables] [--main-only] [--sanitize] [--untrusted-boundaries] [--taint-wrap] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK]` | Navigate profile `P` to `URL` and return compact snapshot or outcome (`--auto-adapt` invokes Adaptive Toolsmith on blocked/empty shells; `--download-dir` captures `<a download>` / attachment responses locally) |
| `marrow snapshot P [-i\|--interactive] [--diff] [--format a11y\|markdown\|tables] [--main-only] [--scope TARGET] [--geometry] [--sanitize] [--untrusted-boundaries] [--taint-wrap] [--lease-token TOK]` | Return full a11y tree, interactive controls (`-i`), delta (`--diff`), zero-JS CommonMark (`markdown`), structured JSON tables (`tables`), subtree (`--scope`), or bounding boxes (`--geometry`) |
| `marrow visual P [--format svg\|png] [--width W] [--height H] [--no-som] [-o\|--out FILE] [--lease-token TOK]` | Render `<4 ms` zero-Chromium Tier-2 Set-of-Marks wireframe SVG (`~2.0 ms`) or RFC 2083 PNG (`~3.4–3.8 ms`) from live CSS layout + Canvas framebuffer (all text redacted) |
| `marrow screenshot P [--out FILE] [--full-page] [--auto-escalate] [--require-visual] [--effects] [--lease-token TOK]` | Capture a mode-`0600` pixel PNG screenshot (or base64) via opt-in Tier 3 |
| `marrow fetch P METHOD URL [--json J \| --body T] [--header 'K: V']... [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK]` | Tier-1 HTTP request using the profile's cookies, proxy, and active policy (strips `set-cookie` & `authorization` from response headers) |

### Actions, Deterministic Quiescence, Previews & API Observation

| Command | Description |
|---|---|
| `marrow act P click\|submit\|clear REF [--check-occlusion] [--force] [--download-dir DIR] [--settled] [--max-ms MS] [--quiet-ms MS] [--no-snapshot] [-i] [--diff] [--sanitize] [--untrusted-boundaries] [--taint-wrap] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK] [--dry-run]` | Auto-scroll and click, submit, or clear (`input`, `textarea`, `contenteditable`) via `@eN`, `snap-ref:...`, semantic locator, or CSS selector; `--check-occlusion` rejects occluded clicks with exact `occluded_by` (`--force` bypasses); surfaces redacted `popup_opened`, `dialogs`, `downloads`, HTML5 validation errors, and anti-stuck `diagnostics` on blocked/no-op actions |
| `marrow act P --steps JSON\|--steps-file FILE [--settled] [--no-snapshot] [-i] [--diff] [--dry-run] [same flags]` | Execute 1..64 actions and bounded control-flow steps (`click`, `type`, `clear`, `select`, `submit`, `eval`, `open`, `wait`, `extract`, `if`, `while`, `repeat`, `for_each`, `assert`) in one RPC with a single final snapshot/diff. Loops enforce per-step action/HTTP `require_approval` (`-32017`, single-use tokens) and batch `idempotency_key` checks. **`on_fail: "rollback"` and `rollback_on_error: true` restore local tab state only (DOM, JS heap, timers, storage, cookies) and cannot undo server-side HTTP mutations already sent.** |
| `marrow act P type\|select REF VALUE [same flags]` | Type into inputs/`textarea`/`contenteditable` or select native `<select>` / ARIA `combobox`/`listbox`/`menu` options; returns candidate previews or redacted anti-stuck diagnostics on ambiguous, stale, hidden, disabled, or invalid targets |
| `marrow act P eval EXPR [--settled] [--max-ms MS] [--quiet-ms MS] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK] [--dry-run]` | Evaluate JavaScript, await promises, and return `{"value": ...}` |
| `marrow tab list\|switch\|close P [TAB_ID] [--lease-token TOK]` | Inspect, switch between, or close popup tabs opened by `<a target="_blank">` or `window.open(...)` |
| `marrow dialog policy P accept\|dismiss [--prompt TEXT] [--lease-token TOK]` | Configure native JS `alert`/`confirm`/`prompt` handling policy and optional prompt response (all recorded dialog text is secret-redacted) |
| `marrow preview P click\|submit\|type\|select\|eval ... [--snapshot] [-i] [--sanitize] [--untrusted-boundaries] [--taint-wrap] [--lease-token TOK]` | Speculative dry-run on an ephemeral in-memory fork: reports predicted DOM, storage, cookie, network, and approval effects with zero live or external mutations |
| `marrow wait P [--selector S] [--text T] [--url U] [--idle] [--timeout-ms MS] [--snapshot\|-i\|--diff] [--sanitize] [--untrusted-boundaries] [--taint-wrap] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK]` | Cooperative non-blocking wait (AND semantics across conditions; defaults to `--idle`) |
| `marrow observe api [subscribe\|drain\|clear] P [--url GLOB] [--method M] [--status CODE] [--limit N] [--peek] [--subscribe] [--clear] [--reset-filter] [--include-non-json] [--max-entries N] [--max-bytes N] [--since-seq N] [--lease-token TOK]` | Network-first structured JSON API observation from bounded per-tab ring buffer (URLs, headers, and bodies secret-redacted) |

### Adaptive Toolsmith & Shared Registry (`marrow tool`)

| Command | Description |
|---|---|
| `marrow tool list [--origin ORIGIN]` | List verified, secret-free declarative domain tools from the shared AES-256-GCM registry |
| `marrow tool show ID` / `delete ID` | Inspect or delete a saved tool recipe (seq-ordered WAL durable deletion) |
| `marrow tool discover P URL [--max-probes N] [--lease-token TOK]` | Probe bounded (`<= 6`) same-origin sanctioned public paths (JSON-LD, `Accept: application/json`, RSS/Atom, `/llms.txt`, sitemaps) under honest `Marrow/0.1` UA |
| `marrow tool build P (--file F \| --json J \| URL) [--lease-token TOK]` | Validate and live self-test a declarative `GET`/`HEAD` tool recipe before saving to the encrypted shared registry |
| `marrow tool test P (ID \| --file F \| --json J) [--url URL] [--lease-token TOK]` | Live self-test a saved or candidate recipe without mutating speculative profiles |
| `marrow tool run P ID [URL] [--lease-token TOK]` | Execute a verified domain tool under full firewall, SSRF, and origin-pinning checks |
| `marrow tool adapt P URL [--no-shared-tools] [--lease-token TOK]` | End-to-end saved-tool reuse, bounded discovery, self-test, auto-repair, or honest `blocked_human_required` stop |
| `marrow tool export [--origin O] [--id ID] [--include-degraded] [-o FILE]` | Export verified, secret-free tools as a SHA-256-verified `marrow.toolpack.v1` JSON pack (mode `0600` when writing `--out`) |
| `marrow tool import (FILE \| --file F \| --json J) [--overwrite]` | Verify SHA-256 hashes and re-validate every entry through `validate_domain_tool` before importing into the shared AES-256-GCM registry |

### Saved Workflow Recipes (`marrow flow` — `login` | `search` | `checkout`)

| Command | Description |
|---|---|
| `marrow flow list [--origin ORIGIN] [--kind login\|search\|checkout]` | List verified, secret-free saved workflow recipes from the encrypted AES-256-GCM `workflow_registry` |
| `marrow flow show ID` / `delete ID [--profile P]` | Inspect or durably delete a saved workflow recipe (speculative/CoW profiles blocked with `-32015`) |
| `marrow flow create P (--file F \| --json J) [--param k=v]... [--secret-env k=ENV]... [--lease-token TOK]` | Validate, live self-test (preview-only with `0` live orders on `checkout`), and save an encrypted parameterized workflow recipe |
| `marrow flow test P (ID \| --file F \| --json J) [--param k=v]... [--secret-env k=ENV]... [--dry-run] [--lease-token TOK]` | Live self-test a saved or candidate workflow recipe (`read_only` on `checkout` — rejects `--approve` with `-32602`, `0` live orders) |
| `marrow flow run P [ID] [--origin O --kind K] [--param k=v]... [--secret-env k=ENV]... [--dry-run] [--approve --idempotency-key KEY] [--lease-token TOK]` | Execute a saved parameterized workflow (`checkout` returns `requires_approval: true` preview with `0` mutations unless `--approve` AND durable `--idempotency-key` are supplied) |
| `marrow flow export [--origin O] [--kind K] [--id ID] [--include-degraded] [-o FILE]` | Export verified, secret-free workflow recipes as a SHA-256-verified `marrow.flowpack.v1` JSON pack (mode `0600` when writing `--out`) |
| `marrow flow import (FILE \| --file F \| --json J) [--overwrite]` | Verify SHA-256 hashes and re-validate every entry through `validate_workflow_recipe` before importing into the shared AES-256-GCM registry |

### Swarm Leases, CoW Auth Forking & Checkpoints

| Command | Description |
|---|---|
| `marrow lease acquire [--pool NAME] [--profile P] [--owner OWNER] [--ttl-ms MS] [--auto-create]` | Atomically lease a profile from a named pool with monotonic TTL and constant-time 128-bit fencing token |
| `marrow lease renew P --token TOK [--ttl-ms MS]` | Extend active lease TTL |
| `marrow lease release P --token TOK [--evict]` | Release lease (optional `--evict` flushes & frees tab RAM) |
| `marrow lease list [--pool NAME]` | List active leases (strictly omits `lease_token`) |
| `marrow session freeze P [--label LABEL] [--out FILE] [--lease-token TOK]` | Freeze an authenticated profile into an immutable AES-256-GCM CoW `SessionSeed` |
| `marrow session fork SEED_ID [--count N] [--verb-scope readonly\|write_allowed] [--origin-scope ORIGIN]... [--name NAME]` | Fork `N` isolated CoW worker overlays in O(1) (`0.45 µs`/worker) with scoped HTTP verbs & origins |
| `marrow session release (WORKER \| --seed SEED_ID)` | Release a forked CoW worker or an entire seed family |
| `marrow checkpoint create P [--label L] [--durable] [--lease-token TOK]` | Capture live in-memory tab state (DOM, JS heap, IDB, timers, Wasm) or `--durable` AES-256-GCM vault checkpoint (16/profile LRU, survives `SIGKILL`) |
| `marrow checkpoint list [P] [--lease-token TOK]` | List live and durable checkpoints |
| `marrow checkpoint restore P CP_ID [--lease-token TOK]` | Atomically restore live or durable checkpoint |
| `marrow checkpoint delete CP_ID [--lease-token TOK]` | Delete checkpoint from memory and vault |
| `marrow checkpoint fork P [CP_ID] [--count N] [--policy readonly\|offline] [--into TARGET] [--speculative] [--net-policy readonly\|offline\|live] [--lease-token TOK]` | Atomically fan out `1..32` speculative branches across worker lanes (`0` SQLite writes, egress mutation firewall) |
| `marrow checkpoint promote SPEC_P [--into PARENT] [--lease-token TOK]` | Promote winning speculative branch to vaulted parent |
| `marrow checkpoint discard SPEC_P` / `discard-all P` | Discard one or all speculative branches atomically |

### Guardian Policy, Swarm Egress Firewall & Auth Mint

| Command | Description |
|---|---|
| `marrow policy set [--profile P] (--file F \| --json J) [--lease-token TOK]` | Configure declarative Guardian policy (allow/deny domains, methods, SSRF `block_private_ips`, request budgets, `require_approval`) |
| `marrow policy show [--profile P]` / `clear [--profile P \| --all]` | Inspect or clear session policies |
| `marrow firewall policy [--profile P] [--file F \| --json J \| --clear [--all]] [--lease-token TOK]` | Configure or inspect fail-closed capability-scoped Swarm Egress Firewall (`net/firewall.blood`) |
| `marrow firewall pending [--profile P]` | List mutations paused awaiting transactional commit approval |
| `marrow firewall approve MUTATION_ID` / `reject MUTATION_ID` | Commit or reject a queued mutation atomically |
| `marrow firewall ledger [--profile P] [--limit N]` | Inspect bounded secret-redacted firewall & SHA-256 idempotency ledger |
| `marrow auth mint P URL [--cdp WS_OR_HTTP \| --bin PATH [--user-data-dir DIR] [--headed]] [--origins O1,O2] [--wait-url U] [--wait-selector S] [--wait-cookie C] [--timeout-ms MS] [--effects] [--approval-token T] [--lease-token TOK]` | Honest human-interactive login handoff: extracts origin-scoped cookies, `localStorage`, `sessionStorage`, and `IndexedDB` into vault and immediately demotes to zero-Chromium Tier 2 |

### Streaming Batch, Deterministic Replay & Multi-Agent Traces

| Command | Description |
|---|---|
| `marrow batch` (alias `marrow jsonl`) `[--input F] [--output F] [--max-inflight N] [--ordered] [--stop-on-error] [--timeout-ms MS] [--record TAPE] [--replay TAPE]` | Pipelined streaming JSONL batch executor over one socket with bounded backpressure, `depends_on`, inline `cancel`/`cancel_all`, and zero-socket offline replay |
| `marrow trace record --out F.marrowtrace [--input BATCH.jsonl] [--replay-seed N] [--live] [--worker-id ID] [--parent-seed S] [--parent-profile P]` | Record self-contained mode-`0600` secret-scrubbed, SHA-256 tamper-evident `.marrowtrace` artifact |
| `marrow trace inspect F.marrowtrace [--step N] [-o\|--out INSPECTOR.html]` | 100% offline zero-daemon inspection or self-contained HTML/SVG timeline export |
| `marrow trace replay F.marrowtrace [--step N] [--format a11y\|markdown\|tables] [--main-only]` | Byte-identical zero-socket offline step replay |
| `marrow trace fork F.marrowtrace --step N --profile P [--into TARGET] [--speculative] [--net-policy readonly\|offline\|live] [--checkpoint L]` | Fork a live speculative branch directly from a recorded trace step |
| `marrow trace swarm-merge T1 [T2...] -o SWARM.marrowtrace` | Merge concurrent worker traces into a single causal DAG with SHA-256 chain |
| `marrow trace swarm-verify SWARM.marrowtrace` | Independently verify multi-agent trace integrity and redaction invariants offline |

### Unified Connectors

| Command | Description |
|---|---|
| `marrow mcp [--profile core\|standard\|full] [--socket PATH]` | Alias for `marrow connect mcp` |
| `marrow connect mcp [--socket PATH] [--profile core\|standard\|full]` | Progressive MCP 2025-06-18 stdio server (also supports `--remote` TLS/mTLS) |
| `marrow connect recodeing [--socket PATH] [--cdp-file PATH] [--manifest]` | Native Recodeing connector & 31-tool manifest output |
| `marrow connect cdp [--socket PATH] [--cdp-file PATH] [--print-url] [--http] [--json]` | Loopback CDP endpoint discovery from mode-`0600` `<socket>.cdp` |

---

## 4. Semantic Locators & Safe Snapshot Refs

Accepted anywhere `REF`, `--selector`, or `--scope` is used (`act`, `preview`, `wait`, `snapshot`), piercing open Shadow DOM `<slot>`s and same/cross-origin `<iframe>`s:

- `@eN` — compact interactive snapshot reference
- `snap-ref:<page_key>:<snap_seq>:<elem_num>:<guard_hash>` (and `...:f<frame_id>:<elem_num>:<guard_hash>` for iframes) — DOM-verified staleness-guarded reference emitted alongside `@eN`
- `role=button[name="Checkout"]` or `role=button[name="Checkout", exact=true]`
- `label="Email"` (`<label for>`, wrapping `<label>`, `aria-label`, `aria-labelledby`)
- `placeholder="Search..."`
- `text="Continue"`
- `testid="pay-btn"` (`data-testid` / `data-test-id`)
- Any standard CSS selector

---

## 5. Progressive 31-Tool MCP Profiles (`cli/connector.blood`)

Set via `--profile core|standard|full` or `MARROW_MCP_PROFILE`. Supports MCP `2024-11-05`, `2025-03-26`, `2025-06-18`, and `2025-11-25`, non-blocking `ping`, and `notifications/cancelled`.

| Profile | Tools in `tools/list` | Schema Footprint | Notes |
|---|---|---:|---|
| `core` | **5 tools**: `open`, `snapshot`, `act`, `wait`, `fetch` | **2,839 B** (`-91.4%` vs `full`) | Lean schemas with active-profile stickiness, concise interactive/diff defaults & atomic `act` `steps:[...]` batching; all 31+ tools remain callable on demand via `tools/call` |
| `standard` | **11 tools**: `core` + `profile_create`, `profile_get`, `preview`, `checkpoint_create`, `checkpoint_restore`, `stats` | **14,373 B** (`-55.3%` vs `full`) | Balanced multi-profile, dry-run preview & checkpoint workflows |
| `full` *(default)* | **All 31 canonical tools** | **32,152 B** | Complete surface with MCP safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) |

### All 31 Canonical MCP & Recodeing Tools

| Category | Tools (`tool -> daemon RPC`) |
|---|---|
| **Profiles** | `profile_create -> profile.create`, `profile_get -> profile.get`, `profile_export -> profile.export`, `profile_import -> profile.import` |
| **Browse & Ground** | `open -> open`, `snapshot -> snapshot`, `visual -> page.visual`, `act -> act`, `preview -> preview`, `wait -> wait`, `fetch -> fetch`, `screenshot -> screenshot` |
| **API Observation** | `api_subscribe -> api.subscribe`, `api_drain -> api.drain`, `api_clear -> api.clear` |
| **Auth & Policy** | `auth_mint -> auth.mint`, `policy_set -> policy.set`, `policy_get -> policy.get`, `policy_clear -> policy.clear` |
| **Checkpoints & Forks** | `checkpoint_create -> checkpoint.create`, `checkpoint_list -> checkpoint.list`, `checkpoint_restore -> checkpoint.restore`, `checkpoint_delete -> checkpoint.delete`, `checkpoint_fork -> checkpoint.fork`, `checkpoint_promote -> checkpoint.promote`, `checkpoint_discard -> checkpoint.discard` |
| **Swarm Leases & Stats** | `lease_acquire -> lease.acquire`, `lease_renew -> lease.renew`, `lease_release -> lease.release`, `lease_list -> lease.list`, `stats -> stats` |

### Read-Only MCP Resources (Secret-Redacted)

- `marrow://stats` — live daemon stats JSON
- `marrow://tools/catalog` — active profile, profile rosters, and full 31-tool descriptions/annotations
- `marrow://tools/registry` — read-only list of verified, secret-free declarative domain tools shared across agents
- `marrow://flows/registry` — read-only list of verified, secret-free saved multi-step workflows (`login`, `search`, `checkout`) shared across agents
- `marrow://profile/{id}/snapshot` — current snapshot (passwords masked as `"•••"`)
- `marrow://profile/{id}/console` — secret-redacted console & JS error log

---

## 6. Daemon JSON-RPC Surface & Error Codes

In addition to the 31 tool RPCs above (plus on-demand `tools/call` support for `tool_*`, `flow_*`, `tab_*`, and `dialog_policy`), `marrowd` exposes:
- `auth.bearer`, `cancel`, `console`, `evict`, `eval`, `html`, `cdp`, `cdp_init_nav`
- `tab.list`, `tab.switch`, `tab.close`, `dialog.policy`
- `tool.list`, `tool.show`, `tool.discover`, `tool.create`, `tool.test`, `tool.run`, `tool.adapt`, `tool.delete`
- `flow.list`, `flow.show`, `flow.create`, `flow.test`, `flow.run`, `flow.delete`
- `session.freeze`, `session.fork`, `session.release`, `ratelimit.config`
- `firewall.policy`, `firewall.pending`, `firewall.approve`, `firewall.reject`, `firewall.ledger`
- `checkpoint.discard_all`
- `replay.info`, `replay.start_record`, `replay.stop_record`, `replay.start_replay`, `replay.stop_replay`

### Structured Error Codes

| Code / Field | Reason | Recovery |
|---|---|---|
| `-32009` | `idempotency_conflict` | `--idempotency-key` reused with different parameters (incl. across restarts); mint a new key |
| `-32011` | `locator_ambiguous` / `locator_unmatched` | Inspect `error.data.candidates` (`[{ref, role, name}]`) or pass `exact=true` |
| `-32015` | `speculative_blocked` | Speculative branch hit `readonly`/`offline` egress firewall; promote branch or fork with `--net-policy live` |
| `-32016` | `policy_blocked` | Blocked by active Guardian policy or Swarm Egress Firewall rule |
| `-32017` | `approval_required` | Obtain approval and retry once with `--approval-token` from `error.data.approval_token` |
| `-32018` | `profile_leased` | Profile holds an active lease (or pool exhausted); pass `--lease-token`, wait `expires_in_ms`, or use `--auto-create` |
| `-32019` / HTTP `401` | `unauthorized` | Remote TLS endpoint rejected missing/invalid Bearer token |
| `-32022` | `auth_mint_timeout` | `auth mint` timed out before wait criteria met (`0` partial vault writes) |
| `-32602` | Invalid params / path isolation | Schema mismatch, forbidden remote server path, or non-`MARROW_BUNDLE_*` env var |
| `stale_ref: true` | Detached / stale `@eN` or `snap-ref:` | Call `snapshot -i` for fresh refs |
| `occluded_by` | Blocked `--check-occlusion` click | Dismiss covering overlay/modal before retrying |
