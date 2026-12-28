---
name: marrow
description: Drive Marrow (`marrow` CLI, `marrow auth mint`, `marrow batch`, `marrow checkpoint`, `marrow policy`, `marrow preview`, `marrow trace`, `marrow connect`, and `marrow mcp`), a headless agent browser with isolated AES-256-GCM encrypted profiles (cookies, storage, IndexedDB), semantic locators across Shadow DOM & iframes on both Tier 2 and Tier 3, Markdown/table/interactive/diff accessibility snapshots, prompt-injection sanitizer, declarative session policies & dry-run preview, policy-driven Tier-2 <-> Tier-3 auto-escalation/demotion (incl. nested/module iframes), honest human-interactive "Mint Once, Vault Forever" auth handoff, state effects ledger, idempotency keys, live state checkpointing & speculative exploration, streaming JSONL batch & `.marrowtrace` time-travel flight recorder, cooperative `wait`, Tier 1 `fetch`, loopback Prometheus `/metrics`, and actionable error diagnostics. Use when automating web tasks, inspecting pages, minting authenticated sessions, managing multi-profile sessions, enforcing security policies, running speculative branches, or calling Marrow MCP/connector tools.
---

# Marrow

Marrow is a headless browser built specifically for AI agents. `marrowd` runs the daemon over a private Unix socket (`0600`) with sharded worker lanes and an AES-256-GCM encrypted SQLite vault; `marrow` is the CLI client, streaming JSONL batch runner (`marrow batch`), time-travel flight recorder (`marrow trace`), and unified connector entrypoint (`marrow connect mcp|recodeing|cdp`, alias `marrow mcp`).

Results are JSON on stdout; errors are JSON on stderr with non-zero exit status.

## Starting the Daemon

```sh
export MARROW_MASTER_KEY='at-least-16-chars-stored-safely'
marrowd --socket /tmp/marrowd.sock --vault ~/.marrow/vault.db \
  [--cdp-port 9222] [--metrics-port 9464] \
  [--policy policy.json] [--sanitize-default] \
  [--max-checkpoints 64] [--max-checkpoint-mb 128] [--max-speculative 64] \
  [--tier3-bin PATH | --tier3-cdp WS_OR_HTTP_URL] [--auto-escalate] [--no-auto-demote] [--escalate-domains a.com,b.com] \
  [--no-wasm] [--record TAPE.jsonl | --replay TAPE.jsonl] &
```

There is no key recovery. Pass `--socket PATH` (or `MARROW_SOCKET`) to `marrow` when using a non-default socket. On Ubuntu 24.04 AppArmor hosts, set `MARROW_TIER3_NO_SANDBOX=1` when using `--tier3-bin`.

## Recommended Low-Token Agent Loop

Minimize tokens and avoid polling loops by combining semantic locators, `--format markdown|tables`, `-i` (`--interactive`), `--no-snapshot`, `--diff`, `--sanitize`, `--effects`, `--idempotency-key`, `preview`, and `wait`:

1. **Create or inspect profiles:**
   ```sh
   marrow profile create --count 10 [--proxies proxies.txt]
   marrow profile show p1
   ```
   Profiles (`p1`, `p2`, ...) have isolated cookies, `localStorage`, `sessionStorage`, `IndexedDB`, and optional proxy. `profile show` reports counts and settings only—never cookie values or proxy credentials.

2. **Open a page:**
   - Reading articles/docs at lowest token cost (56–58% smaller than HTML/a11y):
     `marrow open p1 https://example.com --format markdown --main-only`
   - Extracting structured tables (captions/headers/rows, passwords masked):
     `marrow open p1 https://example.com --format tables`
   - Need interactive controls (`@eN` refs) with untrusted-page sanitization:
     `marrow open p1 https://example.com -i --sanitize --untrusted-boundaries`
   - Need only status/URL without a tree:
     `marrow open p1 https://example.com --no-snapshot`

3. **Target elements with semantic locators, preview risky actions, and act safely:**
   Semantic locators work in `act`, `preview`, `wait --selector`, and `snapshot --scope`, piercing Shadow DOM (`<slot>`) and same/cross-origin `<iframe>`s (alongside `@eN` refs and CSS selectors):
   - `role=button[name="Checkout"]` or `role=button[name="Checkout", exact=true]`
   - `label="Email"` (`<label for>`, wrapping `<label>`, `aria-label`, `aria-labelledby`)
   - `placeholder="Search..."`
   - `text="Continue"` (prefers deepest interactive control / leaf)
   - `testid="pay-btn"` (`data-testid` or `data-test-id`)
   - Intermediate form inputs (no snapshot needed yet):
     ```sh
     marrow act p1 type 'label="Email"' "ada@example.com" --no-snapshot
     marrow act p1 type 'label="Password"' "secret" --no-snapshot
     ```
     Returns compact `{"ok":true,"url":"...","changed":true,"events":[],"effects":{...}}`.
   - Dry-run preview before a consequential click/submit (zero live DOM/vault/server mutations!):
     ```sh
     marrow preview p1 click 'role=button[name="Place Order"]'
     marrow act p1 click @e3 --dry-run
     ```
   - Final action with delta output, exact effects, and idempotency:
     ```sh
     marrow act p1 click 'role=button[name="Checkout", exact=true]' --diff --effects --idempotency-key checkout-1
     ```
     - `--effects` attaches an exact per-action ledger (`dom`, `navigation`, `storage`, `cookies`, `network`, `persistence`) with cookie/storage values redacted and a truthful `changed` flag.
     - `--idempotency-key KEY` prevents duplicate side effects on retries (`"deduplicated": true` replays the original response without re-running the action; reusing the same key with different parameters fails closed with `-32009`).
     - `--approval-token TOKEN` authorizes one single-use step previously gated by `-32017` (`approval_required`).
   - Supported actions: `click`, `type`, `select`, `submit`, `eval`. `act p1 eval "EXPR"` runs JavaScript, awaits returned promises, and outputs `{"value": ...}`.

4. **Wait cooperatively instead of polling:**
   ```sh
   marrow wait p1 --selector 'role=status[name="Saved"]' --timeout-ms 5000
   marrow wait p1 --text "Order confirmed" --timeout-ms 5000 --diff
   marrow wait p1 --url "/checkout/done" --idle --timeout-ms 5000 -i
   ```
   - Conditions (`--selector`, `--text`, `--url`, `--idle`) combine with AND semantics; omitting all defaults to `--idle`.
   - Runs cooperatively inside the lane event loop without blocking other profiles.
   - Add `--snapshot`, `-i`, `--diff`, `--sanitize`, `--untrusted-boundaries`, `--effects`, or `--idempotency-key` in the same round-trip.

5. **Inspect or refresh snapshots:**
   ```sh
   marrow snapshot p1                                       # full accessibility tree
   marrow snapshot p1 -i --sanitize --untrusted-boundaries  # sanitized interactive controls + nonce boundaries
   marrow snapshot p1 --diff                                # delta vs previous snapshot on this tab
   marrow snapshot p1 --scope 'testid="cart-panel"'         # restrict snapshot/markdown/tables to subtree
   marrow snapshot p1 --format markdown --main-only         # zero-JS CommonMark article text
   marrow snapshot p1 --format tables                       # structured JSON tables
   ```

6. **Tier 1 HTTP with profile session (`fetch`):**
   ```sh
   marrow fetch p1 GET https://example.com/api/me
   marrow fetch p1 POST https://example.com/api/items --json '{"name":"book"}' --idempotency-key add-book-1
   ```
   Uses the profile's cookies, proxy, and active session policy directly without mounting a DOM or JS engine. Response headers omit `set-cookie` and `authorization`.

7. **Tier 3 visual fallback, full Tier-3 parity, policy-driven auto-escalation & screenshots:**
   When `marrowd` is configured with `--tier3-bin` (`MARROW_TIER3_BIN`) or `--tier3-cdp` (`MARROW_TIER3_CDP`):
   ```sh
   marrow open p1 https://example.com --tier auto-escalate -i --sanitize
   marrow open p1 https://example.com --require-visual --format markdown --main-only
   marrow screenshot p1 --out /tmp/page.png [--full-page] [--auto-escalate]
   ```
   - Auto-escalation triggers on WebGL/canvas-heavy pages (`canvas_ui`), nested iframes (`nested_iframe`), `<script type="module">` inside child iframes (`module_iframe`), `application/pdf`, `challenge: true` bot checks, `--require-visual`, configured `--escalate-domains`, or `screenshot --auto-escalate`, while respecting Guardian session policies and speculative network policies.
   - Escalated Tier-3 tabs support full Tier-2 parity: `--sanitize` / `--untrusted-boundaries` / `--sanitize-default`, semantic locators (`role=`, `label=`, `placeholder=`, `text=`, `testid=` across open ShadowRoots & recursive same-origin iframes), `--format markdown|tables` (`--main-only`, password `"•••"` masking), `-i`, and `--diff` (including cross-tier Tier-2 -> Tier-3 diff).
   - Subsequent ordinary navigations automatically demote back to Tier 2 (`--auto-demote`, default on) and tear down the Tier-3 process to reclaim RAM.
   - Writes a mode-`0600` PNG file (or returns base64 when `--out` is omitted) while syncing cookies/storage with Marrow's encrypted vault.

8. **Honest human-interactive Auth Mint ("Mint Once, Vault Forever"):**
   When a site requires interactive SSO, MFA, passkey, or human verification, mint the authenticated session once into Marrow's encrypted vault and run all subsequent requests in zero-Chromium Tier 2 / Tier 1:
   ```sh
   # Attach mode: opens ONE tab in user's running Chrome (never kills user's browser; closes only Marrow's tab)
   marrow auth mint p1 https://app.example.com/login \
     --cdp http://127.0.0.1:9222 \
     --wait-url /dashboard --wait-cookie session_id --wait-selector '#app-ready' --timeout-ms 120000

   # Managed mode: launches user-supplied binary (--headed omits --headless=new; --user-data-dir is never deleted)
   marrow auth mint p1 https://app.example.com/login \
     --bin /usr/bin/chromium --headed --user-data-dir ~/.chrome-auth \
     --origins https://app.example.com,https://sso.example.com \
     --wait-url /dashboard --effects
   ```
   - Strictly origin-scoped: imports ONLY cookies (incl. `HttpOnly`/`Secure`/`SameSite`), `localStorage`, `sessionStorage`, and full `IndexedDB` databases/stores/indexes/records belonging to `--origins` (or `[initial_origin, final_origin]`) into the AES-256-GCM `mode 0600` vault and immediately demotes to Tier 2.
   - Cooperative and non-blocking (sibling profiles continue running while waiting); respects Guardian policies (`-32016`/`-32017`) on initial, explicit, and post-redirect URLs and speculative `-32015`; times out cleanly with `-32022` and zero partial vault writes; returns secret-free metadata with scrubbed `origin + path` `final_url`.
   - Strictly human-in-the-loop: zero stealth flags, zero fingerprint spoofing, zero automated CAPTCHA bypass.

9. **Lifecycle & observability:**
   - `marrow console p1` — inspect page console and script error lines.
   - `marrow evict p1 [--effects]` — flush dirty state to the encrypted vault and unmount the live tab to free memory.
   - `marrow stats` — live RSS/heap, mounted workers, evictions, escalations/demotions, and swap latency.
   - `marrowd --metrics-port 9464` — opt-in loopback-only Prometheus `/metrics` and `/healthz` (zero extra threads, rejects browser `Origin` and non-loopback `Host`).

## Guardian: Prompt-Injection Sanitizer, Session Policy & Dry-Run Preview

- **Sanitizer (`--sanitize`, `--untrusted-boundaries`, or daemon `--sanitize-default`):** strips CSS/layout-hidden, `opacity:0`, `font-size:0`, zero-box clipped, off-screen, color-camouflaged, and bidi/zero-width spoofed text across light DOM, Shadow DOM, and iframes on both Tier 2 and Tier 3 without echoing stripped payloads.
- **Declarative session policy (`marrow policy` or daemon `--policy FILE`):**
  ```sh
  marrow policy set [--profile p1] --json '{"allow_domains":["*.example.com"],"block_private_ips":true,"max_requests_per_action":8,"require_approval":[{"name":"charge","methods":["POST"],"url_pattern":"*/pay*"}]}'
  marrow policy show [--profile p1]
  marrow policy clear [--profile p1 | --all]
  ```
  Enforced across Tier 1, Tier 2 (including `WebSocket`, `EventSource`, and iframes), Tier-3 handoffs, and CDP. Blocked requests fail closed with `-32016` (`policy_blocked`); approval-gated actions/requests return `-32017` (`approval_required`) with a single-use `approval_token` to pass via `--approval-token`.

## Live State Checkpointing & Speculative Exploration (`marrow checkpoint`)

Capture complete live tab state (DOM, `@eN` refs, JS heap, closures, `Map`/`Set`, `TypedArray`, `BigInt`, ES module bindings, `IndexedDB`, relative timers, cookies, storage, and WebAssembly linear memory/globals/tables) and explore parallel branches safely:

```sh
marrow checkpoint create p1 --label before-checkout         # -> {"checkpoint_id":"cp1",...}
marrow checkpoint list [p1]
marrow checkpoint restore p1 cp1                            # atomic rollback
marrow checkpoint delete cp1

# Parallel speculative branches (in-memory only, never write SQLite!)
marrow checkpoint fork p1 [cp1] --speculative --net-policy readonly --into try-a
marrow checkpoint fork p1 [cp1] --speculative --net-policy offline  --into try-b
marrow act try-a click @e4 --diff                           # mutating POST/PUT/PATCH/DELETE/WS/Tier-3 -> -32015 SpeculativeBlocked
marrow checkpoint promote try-a [--into p1]                 # atomically commit winner to vaulted parent & discard branch
marrow checkpoint discard try-b                             # immediately free RAM without touching SQLite
```

- `--net-policy readonly` (default for `--speculative`): allows read-only `GET`/`HEAD` only; blocks `POST`/`PUT`/`PATCH`/`DELETE`, `WebSocket`, and Tier-3 escalation with `-32015` (`SpeculativeBlocked`).
- `--net-policy offline`: blocks all network requests (including `EventSource`).
- `--net-policy live`: permits all HTTP methods (explicit opt-in).

## Streaming JSONL Batch & Time-Travel Flight Recorder (`marrow batch` & `marrow trace`)

Stream high-throughput multi-profile workflows over one pipelined Unix socket with bounded memory backpressure:

```sh
marrow batch --input jobs.jsonl --output results.jsonl \
  --max-inflight 32 [--ordered] [--stop-on-error] [--timeout-ms 10000]

# Deterministic offline record & replay (mode-0600 secret-scrubbed tape, zero network sockets on replay)
marrow batch --input jobs.jsonl --record tape.jsonl
marrow batch --input jobs.jsonl --replay tape.jsonl

# Time-Travel Flight Recorder (.marrowtrace: self-contained, secret-scrubbed, tamper-evident)
marrow trace record --out run.marrowtrace --input jobs.jsonl [--replay-seed 1]
marrow trace inspect run.marrowtrace [--step 4]              # 100% offline, zero daemon required
marrow trace replay run.marrowtrace [--step 4] [--format markdown --main-only]
marrow trace fork run.marrowtrace --step 4 --profile p1 --into debug-a --speculative --net-policy offline
```

- Input JSONL lines support `id`, `method`, `params`, optional `timeout_ms`, and `depends_on: ["id1", ...]` (failed dependencies cascade-skip downstream jobs without hitting the network).
- Inline control lines (`{"op":"cancel","id":"..."}` and `{"op":"cancel_all"}`) cooperatively cancel in-flight JS execution and HTTP requests; `SIGTERM`/`SIGINT` triggers a clean drain and flushes valid JSONL.

## Connectors (`marrow connect` & `marrow mcp`)

All native connectors share one canonical Blood interface (`cli/connector.blood`) with 21 tools, safety annotations, secret redaction, and non-blocking multiplexed I/O:

```sh
marrow connect mcp [--socket PATH]                        # MCP 2025-06-18 over stdio (alias: marrow mcp)
marrow connect recodeing [--socket PATH] [--manifest]     # Recodeing native connector / manifest
marrow connect cdp --print-url [--http] [--json]          # Loopback CDP discovery from mode-0600 <socket>.cdp
```

Drop-in `playwright-core` and `puppeteer-core` adapters (`connectMarrow` / `launchMarrow`) are documented in `connectors/README.md`.

### Canonical 21 MCP Tools

| Tool | Key Arguments |
|---|---|
| `profile_create` | `count`, `proxies?` |
| `profile_get` | `profile` |
| `open` | `profile`, `url`, `tier?`, `auto_escalate?`, `require_visual?`, `snapshot?`, `interactive?`, `diff?`, `format?` (`a11y`\|`markdown`\|`tables`), `main_only?`, `sanitize?`, `untrusted_boundaries?`, `effects?`, `idempotency_key?`, `approval_token?` |
| `snapshot` | `profile`, `interactive?`, `diff?`, `format?`, `main_only?`, `scope?`, `sanitize?`, `untrusted_boundaries?` |
| `act` | `profile`, `action` (`click`\|`type`\|`select`\|`submit`\|`eval`), `ref` (`@eN`, semantic locator, or CSS), `value?`, `snapshot?`, `interactive?`, `diff?`, `sanitize?`, `untrusted_boundaries?`, `dry_run?`, `effects?`, `idempotency_key?`, `approval_token?` |
| `preview` | `profile`, `action`, `ref`, `value?`, `snapshot?`, `interactive?`, `sanitize?`, `untrusted_boundaries?` |
| `wait` | `profile`, `selector?`, `text?`, `url?`, `idle?`, `timeout_ms?`, `snapshot?`, `interactive?`, `diff?`, `sanitize?`, `untrusted_boundaries?`, `effects?`, `idempotency_key?`, `approval_token?` |
| `fetch` | `profile`, `url`, `method?`, `headers?`, `body?`, `json?`, `effects?`, `idempotency_key?`, `approval_token?` |
| `screenshot` | `profile`, `out?`, `full_page?`, `auto_escalate?`, `require_visual?`, `effects?` |
| `auth_mint` | `profile`, `url`, `cdp?`, `bin?`, `user_data_dir?`, `headed?`, `origins?`, `wait_url?`, `wait_selector?`, `wait_cookie?`, `timeout_ms?`, `effects?`, `approval_token?` |
| `policy_set` | `policy`, `profile?` |
| `policy_get` | `profile?` |
| `policy_clear` | `profile?`, `all?` |
| `checkpoint_create` | `profile`, `label?` |
| `checkpoint_list` | `profile?` |
| `checkpoint_restore` | `profile`, `checkpoint_id` |
| `checkpoint_delete` | `checkpoint_id` |
| `checkpoint_fork` | `profile`, `checkpoint_id?`, `into?`, `speculative?`, `net_policy?` (`readonly`\|`offline`\|`live`) |
| `checkpoint_promote` | `profile`, `into?` |
| `checkpoint_discard` | `profile` |
| `stats` | `{}` |

MCP 2025-06-18 also supports `ping`, `notifications/cancelled`, and read-only secret-redacted resources:
- `marrow://stats`
- `marrow://profile/{id}/snapshot`
- `marrow://profile/{id}/console`

## Self-Correcting on Errors

Failed calls return structured diagnostics (in `error.data` on CLI/RPC, or JSON error content in MCP):
- `reason: "locator_ambiguous"` / `"locator_unmatched"` (`-32011`): inspect `candidates` (`[{"ref":"@eN","role":"...","name":"..."}]`) and immediately act on a returned `@eN` ref or narrow with `exact=true` without another snapshot.
- `reason: "stale_ref"` (`stale_ref: true`): DOM node was detached, page navigated, or profile was evicted and reloaded. Call `snapshot -i` to obtain fresh `@eN` refs.
- `reason: "selector_unmatched"`: no element matched the CSS selector. Use `wait --selector ...` or inspect `snapshot -i`.
- `reason: "element_hidden"` / `"element_disabled"`: wait for the control to become visible/enabled or satisfy prerequisite form fields.
- `reason: "script_error"`: check `recent_errors` (sanitized excerpts from the page's runtime error log) or run `console P`.
- `reason: "speculative_blocked"` (`-32015`): speculative branch tried an external mutation, WebSocket, or Tier-3 escalation disallowed by its `net_policy`; promote the branch or fork with `--net-policy live`.
- `reason: "policy_blocked"` (`-32016`): blocked by active session policy (`rule`, `method`, `url`). Adjust policy or stay within allowed domains/methods.
- `reason: "approval_required"` (`-32017`): requires explicit human/coordinator approval; obtain consent and retry once with `--approval-token` (`approval_token` from `error.data`).
- `-32022` (`auth_mint_timeout`): `auth mint` exceeded `--timeout-ms` waiting for `pending` criteria; zero partial state was written to the vault.
- `-32009`: `--idempotency-key` reused with different parameters; mint a fresh key for the new operation.

## Verification & Eval Bundles

- Run `bash tools/eval_bundle.sh --verify-offline` to verify all 40 committed `.marrowtrace` agent evaluation workflows (`eval/agent-eval/EVAL_REPORT.md`) 100% offline with zero network and zero Chromium.
- Head-to-head engine benchmarks live in `bench/compare/RESULTS.md`.

## Tiers, Identity & Security

- **Tiers (`open --tier`):** `auto` (default, skips JS on script-free pages), `auto-escalate` (policy-driven Tier-2 <-> Tier-3 escalation and demotion), `1` (HTTP only), `2` (Marrow native DOM/JS/Wasm engine), `3` (opt-in heavy browser via `--tier3-bin`/`--tier3-cdp` for visual rendering and screenshots).
- **Zero-write clean reads:** pure reads never re-encrypt or touch SQLite; only dirty mutations commit through the batched WAL writer.
- **Privacy & vault invariants:** cookies, storage, IndexedDB, proxies, and last URLs are encrypted at rest with AES-256-GCM (`0600` files); password fields render as `"•••"` in all snapshots, diffs, and table extracts; cookie values and proxy credentials are never logged, emitted in effects/tapes/traces/metrics, or returned on CDP reads.
- **Honest identity:** Marrow identifies itself as `Marrow/0.1` with `navigator.webdriver === true` and has no impersonation presets (`--preset` is rejected). Responses containing bot-check gates include `"challenge": true`.
