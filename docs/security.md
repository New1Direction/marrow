# Marrow Security Model

Marrow treats untrusted web pages, third-party scripts, and hostile redirects as adversarial by default. For vulnerability reporting and supported versions, see [`SECURITY.md`](../SECURITY.md).

---

## 1. Threat Model & Honest Identity

Marrow is an **honest headless agent browser**, never an anti-bot evasion tool:
- **Identity:** Sends `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)`, exposes `navigator.webdriver === true`, uses its own BoringSSL TLS and HTTP/2 settings, and rejects `--preset` with a usage error.
- **Bot gates & Adaptive Toolsmith:** When a site answers with a bot check or interstitial, Marrow sets `"challenge": true` and never solves CAPTCHAs, spoofs fingerprints, or harvests bot-check clearance cookies. Opt-in Adaptive Toolsmith (`open --auto-adapt`, `marrow tool`) sends strictly honest `Marrow/0.1` headers with zero cookies/`Authorization`, probes at most 6 same-origin sanctioned public feeds/endpoints (JSON-LD, `Accept: application/json`, RSS/Atom, `/llms.txt`, sitemaps), runs declarative `GET`/`HEAD` recipes only (zero `eval`/shell/JS), and stops honestly with `blocked_human_required` (`0` saved tools) when no sanctioned path exists.
- **Adversarial web assumptions:** Any page text, DOM attribute, hidden CSS element, redirect target, iframe, Web Worker, or WebAssembly module may attempt prompt injection, SSRF, credential exfiltration, or resource exhaustion.

---

## 2. Encryption at Rest & Least-Privilege File Modes

- **AES-256-GCM SQLite WAL Vault (`vault/store.blood`):** All cookies, `localStorage`, `sessionStorage`, `IndexedDB` databases (up to 50 MB/origin), proxy credentials, last URLs, `--durable` checkpoints (16/profile LRU, GCM AAD bound), durable `--idempotency-key` receipts (64/profile, SHA-256 key hashes, GCM AAD bound), the shared Adaptive Toolsmith `tool_registry` (256-entry LRU, keyed-hash PK + AAD, mandatory live self-test & leaf-path relevance verification before save, seq-ordered WAL writes/deletes), and the shared Saved Workflows `workflow_registry` (128-entry LRU, keyed-hash PK + AAD, seq-ordered WAL writes/deletes) are encrypted at rest with `MARROW_MASTER_KEY` (`>= 16` chars). Zero plaintext secrets appear in `vault.db`, `vault.db-wal`, or `vault.db-shm`. There is no key recovery.
- **Mode `0600` & `O_NOFOLLOW`:** Vault databases, Unix sockets, `<socket>.cdp` discovery files, PNG/SVG outputs, `.marrowprofile` bundles, `.marrowtrace` artifacts, replay tapes, JSONL batch outputs, and redirected logs are created mode `0600` (`O_NOFOLLOW` where reading caller-supplied sensitive files). Core dumps are disabled (`RLIMIT_CORE = 0`).
- **Read-only diagnostics (`marrow doctor`):** Inspects `mode_ok` on socket, vault, and `.cdp` files without creating files, opening SQLite, or echoing keys/tokens.

---

## 3. High-Confidence Secret Redaction (`dom/redact.blood`)

All agent-facing outputs pass through Marrow's pure-Blood high-confidence secret redactor (`[REDACTED_SECRET]`):
- **Covered surfaces:** Snapshots (`a11y`, `-i`, `--diff`), `--format markdown`, `--format tables`, Tier-2 `marrow visual` SVG/PNG text labels, `observe api` ring buffer (URLs, headers, JSON bodies), native dialogs/downloads/popups & anti-stuck actionability diagnostics, Adaptive Toolsmith extracted JSON/RSS/`llms.txt`/sitemap/JSON-LD outputs, `console`, `--effects` ledgers, error diagnostics, replay tapes, `.marrowtrace` / swarm trace hubs, `/metrics`, connector logs, and Tier-3 process `argv`.
- **Masked credentials:** Password inputs render as `"•••"`. Cookie values, `Authorization` headers, `Set-Cookie` tokens (irreversibly hashed to `rpl_<16hex>` in traces), bare JWTs, API keys, `MARROW_MASTER_KEY`, `MARROW_AUTH_TOKEN`, bundle passphrases, lease fencing tokens, CDP tokens, and proxy userinfo are never emitted.
- **CDP cookie redaction:** `Network.getCookies` and `Storage.getCookies` return full cookie metadata with `value: ""` and `redacted: true` so plaintext cookie secrets stay sealed in the vault.

---

## 4. Prompt-Injection Defense (`--sanitize` & `--taint-wrap`)

- **CSS & Layout Sanitizer (`dom/sanitize.blood`, `daemon/heavy_parity.blood`):** Passing `--sanitize` (or daemon `--sanitize-default`) evaluates Marrow's real CSS cascade and box layout on Tier 2 — and live `getComputedStyle` + `getBoundingClientRect` on Tier 3 — across light DOM, Shadow DOM, and iframes to strip:
  - `display:none`, `visibility:hidden`, `opacity <= 0.02`, `font-size <= 0.5px`
  - `0x0`/`1x1` `overflow:hidden` clipping, `clip`/`clip-path`, `scale(0)`, and far off-screen boxes
  - Same-color foreground/background camouflage (skipping `background-image` elements to avoid false positives on styled cards/buttons)
  - Invisible and bidirectional Unicode spoofing characters
  - Emits safe `security` metadata without echoing stripped payloads.
- **Untrusted Taint Boundaries (`--taint-wrap` / `--untrusted-boundaries`, `dom/taint.blood`):** Wraps page-sourced text, Markdown, and snapshots inside cryptographically random per-snapshot nonce boundaries, neutralizes attacker attempts to spoof closing delimiters (including case variants, zero-width/bidi obfuscation, and reflected nonce tokens), emits bounded `InjectionWarning` metadata (`MAX_INJECTION_WARNINGS = 32`), and passes all wrapped output through `dom/redact.blood`.
- **Positive-Control Attack Proofs (`firewall_gate.sh`, `guardian_gate.sh`, `reliability-1000`):** Every egress-firewall and prompt-injection security gate runs each adversarial attack page **unprotected first** (proving live loopback exfiltration across `fetch`/XHR/beacon/redirect/WS/SSE = `7–9` requests / `2.0–2.5 KB` and raw hidden prompt-injection exposure = `8–10` raw hits), resets counters to `0`, and re-runs the identical page under protection — proving **`0` connections / `0` bytes** and **`0` leaked payloads** (not vacuous no-op tests).

---

## 5. Swarm Egress Firewall, Guardian Policy & Transactional `dry-run`

### Capability-Scoped Swarm Egress Firewall (`net/firewall.blood`)
- Default permissive when unset (`0` hot-path overhead); **strictly fail-closed** whenever a `CapabilityPolicy` is active.
- Enforced directly inside `marrow.net` **before** any DNS resolution (`Sys.resolve`) or TCP socket creation (`Sys.dial`) — including on every redirect hop (`evilConns=0`, `evilBytes=0` verified in `tools/firewall_gate.sh` and `tools/platform_gate.sh`).
- **Transactional commit gate (`marrow firewall policy|pending|approve|reject|ledger`):** Suspends gated mutations into a bounded pending queue (`MAX_FW_PENDING = 256`) until explicitly committed via `firewall approve` or dropped via `firewall reject`, backed by an automatic SHA-256 idempotency ledger (`MAX_FW_LEDGER = 512`).

### Declarative Guardian Session Policy (`daemon/policy.blood`)
- Configured via daemon `--policy FILE` or live `marrow policy set|show|clear`.
- Enforces `allow_domains` / `deny_domains` wildcards, `domain_methods`, literal + DNS SSRF `block_private_ips` (applies to direct connections; `socks5h://` resolves hostnames on the proxy by design), `max_requests_per_action`, and single-use `require_approval` tokens (`-32016 PolicyBlocked`, `-32017 ApprovalRequired`) uniformly across Tier 1, Tier 2 (incl. `WebSocket`, `EventSource`, iframes, and Web Workers), Tier-3 handoffs, and CDP.

### Speculative Dry-Run Preview & Isolated Forks
- `marrow preview` / `act --dry-run` executes on an ephemeral in-memory fork under an egress mutation firewall, returning exact predicted DOM, storage, cookie, network, and approval effects with zero live DOM, vault, disk download, or external server mutations.
- `checkpoint fork --speculative` / `--count N` enforces `readonly` (blocks `POST`/`PUT`/`PATCH`/`DELETE`, `WebSocket`, durable writes, `--download-dir`, `tool.create` shared-registry mutations, export, and Tier-3 escalation with `-32015 SpeculativeBlocked`) or `offline` (blocks all network incl. `EventSource`) and never writes to SQLite until promoted.
- **Metadata SSRF, download & remote-path guards:** Always-on literal + DNS cloud-metadata SSRF blocking (`Client.check_metadata_ssrf`) and strict canonical-origin pinning run before every Toolsmith probe, self-test, run, and redirect hop (`ssrf_bytes=0`). Toolsmith enforces strict `exact_path` -> `parameterized_path` -> `site_index` leaf-path relevance verification so generic `/llms.txt` or `/sitemap.xml` entries never intercept unrelated leaf URLs or falsely increment `pass_count`. Local `--download-dir` is cleared on every exit/error/cancel/staged path, `data:` download decodes are bounded to `16 MiB`, and remote TLS connections reject server-side `out`/`path`/`download_dir`/`download_out` arguments with `-32602` across all profile methods.

### Saved Workflow Recipes (`vault/workflow.blood`, `dom/workflow.blood`)
- **Zero-secret & zero-code validation (`validate_workflow_recipe`):** Parameterized `login`, `search`, and `checkout` recipes reject literal API keys/secrets, literal password values, Luhn/BIN credit-card PANs, reserved `MARROW_*` env var names, `eval` steps, non-`http(s)` / traversal / metadata URLs, cross-origin steps, unguarded `checkout` steps, and missing `verify` contracts fail-closed (`-32602`, `0` network bytes).
- **Runtime-only `secret_env` & scrubbing:** Credentials are resolved only at execution time from caller-selected env vars (`secret_env`) and scrubbed via exact-value matching + `dom/redact.blood` across outputs, errors, and diagnostics (never written to `vault.db` or JSON responses).
- **Mandatory checkout approval + durable idempotency:** Unapproved `checkout` / `submit_guarded` runs execute in an isolated readonly clone returning `{ ok: true, requires_approval: true, preview: { server_mutations: 0 } }`. `flow.create` and `flow.test` strictly reject `approved: true` (`-32602`, `0` live orders); live approved checkouts run ONLY via `flow.run --approve --idempotency-key KEY` and deduplicate live and across `SIGKILL` restarts (`-32009` on conflicting param reuse).
- **Origin pinning & isolation:** Executes under `Tab.cow_origin_scope` pinning (`cross_origin_redirect` fails closed with `0` bytes to foreign hosts), `CapabilityPolicy` egress firewall (`-32016`), and speculative/CoW isolation (`-32015` on `flow.create`/`delete`, `0` registry mutations on `flow.run`/`test`).
- **Cross-origin `MessagePort` isolation (`dom/extras.js`):** Cross-origin `postMessage` unconditionally wraps payloads in `{ __pm_x: 1, d, p }` and namespaces transferred port maps by `${remoteFrameId}\0${portId}` with sender-frame verification (`mp._rfid === fromFrame`), preventing cross-origin `__pm_p` port spoofing and `__pm_x` port-table hijacking (`webfit250_gate.sh` Check #40).

### Cache, CoW & Lease Isolation
- **`SharedAssetCache` (`net/shared_cache.blood`):** Enforces SSRF/policy checks *before* lookup; caches only public `GET 200 OK` static JS/CSS/Wasm; never caches `Set-Cookie`, `private`/`no-store`/`no-cache`/`max-age=0`, `Vary: Cookie|Authorization|*`, or authenticated requests without explicit `Cache-Control: public`.
- **`UnitCache` (`js/unit_cache.blood`):** Stores immutable compiled bytecode templates only; zero closures, heap objects, or ICs cross profile boundaries.
- **CoW Auth Sessions (`vault/cow_session.blood`):** Immutable encrypted seeds (`MRWSEED\0`) with per-worker `VerbScope` (`readonly` / `write_allowed`) and optional `origin_scope`.
- **Atomic Fencing Leases (`daemon/lease.blood`):** Constant-time 128-bit fencing tokens (`-32018`) enforced on all profile ops and omitted from `lease list` and errors.

---

## 6. Honest Human-Interactive Auth Mint (`marrow auth mint`)

"Mint Once, Vault Forever" lets a human complete SSO, MFA, passkey, or bot-check login in a real browser and immediately hands off the authenticated session to zero-Chromium Tier 2:
- **Attach mode (`--cdp ws://... | http://127.0.0.1:PORT`):** Loopback-only `/json/version` discovery; opens strictly ONE tab, closes only Marrow's tab, and never kills the user's browser.
- **Managed mode (`--bin PATH [--user-data-dir DIR] [--headed]`):** Zero stealth or fingerprint-spoofing flags; preserves user-supplied `--user-data-dir`; reaps the entire browser process group cleanly on completion or shutdown.
- **Strict origin scoping & hygiene:** Extracts only cookies (`HttpOnly`/`Secure`/`SameSite`), `localStorage`, `sessionStorage`, and `IndexedDB` belonging to `--origins` (or `[initial_origin, final_origin]`), scrubs query/fragment tokens from `final_url`, enforces Guardian/SSRF/speculative guards on initial, explicit, and post-redirect URLs, writes zero partial vault state on `-32022` timeout, and demotes immediately to Tier 2.

---

## 7. Fail-Closed Cluster TLS/mTLS & Portable `.marrowprofile` Bundles

- **Remote Network RPC (`marrowd --listen`):** Strictly fail-closed — refuses plaintext or unauthenticated startup; requires `--tls-cert` + `--tls-key` (BoringSSL TLS 1.2/1.3) AND a `>= 24`-char Bearer token (`--auth-token-file` verified mode `0600` or `MARROW_AUTH_TOKEN`); verifies tokens via constant-time SHA-256 + `CRYPTO_memcmp` (`-32019` / HTTP `401`); optional `--tls-client-ca` enforces strict mTLS (`SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT`). Rejects `Transfer-Encoding`/duplicate headers/`obs-fold` on HTTP/1.1 `POST /rpc`, blocks remote server-path access (`-32602`), logs zero tokens, and opens `0` TCP ports when `--listen` is omitted.
- **Portable Encrypted Profiles (`marrow profile export|import`):** Writes mode-`0600` (`O_NOFOLLOW`) `.marrowprofile` bundles (`MAX_PORTABLE_BUNDLE_BYTES = 64 MiB`) sealed with a 32-byte authenticated header AAD, random 16-byte salt + 12-byte nonce, and PBKDF2-HMAC-SHA256 (`100,000` iterations) derived from an independent passphrase (`>= 16` chars, never `MARROW_MASTER_KEY`). Allows zero-shared-key migration across pods while enforcing lease (`-32018`) and speculative (`-32015`) guards.

---

## 8. Proxy, Web Isolation & Resource Caps

- **Fail-closed proxies (`net/proxy.blood`):** Proxies always receive hostnames (never locally resolved IP addresses). A failing proxy returns an error and never falls back to a direct connection.
- **Web security boundaries:** Pages are held to the Same-Origin Policy, CORS, `SameSite`, and iframe `sandbox` restrictions.
- **Hostile-page resource caps:** Adaptive JS heap (`--max-tab-heap-mb 96` scaling to `--js-heap-mb 32`), safe JS call-stack trampoline (`MAX_DEPTH=300`, `MAX_FRAMES=6000`), cooperative JS & Wasm fuel/timeout limits, Wasm caps (16 MiB module, 256 pages, 65,536 stack, 512 depth), Brotli 32 MiB cap + zero-progress loop guard, `MAX_FRAMES=64`, `MAX_WORKERS=8`, `subresource_ms=4000` / `subresource_budget_ms=10000`, and 8 MiB JSON-RPC line cap keep the daemon responsive while leaving pages readable.
