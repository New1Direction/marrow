<p align="center">
  <img src="assets/marrow-logo.png" alt="Marrow" width="140" />
</p>

<h1 align="center">Marrow</h1>

<p align="center">
  A headless browser for AI agents, written in <a href="https://github.com/anomalyco/blood">Blood</a> &amp; C11 — running natively on Linux (<code>x86_64</code>/<code>arm64</code>) &amp; macOS Apple Silicon (<code>darwin/arm64</code>).<br/>
  10,000 encrypted profiles at rest. 100% html5lib HTML parser &amp; exact React 18/19 SSR hydration fidelity, Chromium-conformance verified DOM &amp; Events (<code>pkg/verify</code>, Custom Elements v1 + <code>attachInternals()</code>, Constructable <code>CSSStyleSheet</code>/<code>adoptedStyleSheets</code>, O(1) <code>HTMLStyleElement.sheet</code>, headless Canvas 2D metrics &amp; framebuffer, CSS Flex/Grid geometry + <code>elementFromPoint</code> occlusion + Tier-2 Set-of-Marks SVG/PNG visual capture, nested &amp; cross-origin iframes, Shadow DOM slots/events, <code>&lt;dialog&gt;</code> &amp; Popover API, SVG/MathML namespaces, <code>TreeWalker</code>/<code>NodeIterator</code>, <code>URLPattern</code>, <code>CompressionStream</code>, firewall-enforced cooperative Web Workers, encrypted IndexedDB + <code>BroadcastChannel</code>, WebSocket &amp; SSE), pure-Blood RFC 7932 Brotli (<code>br</code>) + HTTP/2 HPACK &amp; idempotent retry + HTTPS/SOCKS5 authenticated proxies + CoW session profiles + shared public asset/JS unit caches + origin rate-limit scheduler + adaptive per-tab JS heap ceiling &amp; subresource deadlines, zero-JIT PIC bytecode VM (<strong>100.00% Test262 Core &amp; 100.00% Expanded ES2025</strong>, Unicode 17.0.0, circular ESM, safe call-stack trampoline, <code>WeakRef</code>/<code>FinalizationRegistry</code>, direct <code>eval</code>, BigInt, WebAssembly + SIMD128), high-confidence secret redactor, safe snapshot refs (<code>snap-ref:</code> + geometry), deterministic <code>act --settled</code> quiescence &amp; network-first <code>observe api</code>, bookmark import, prompt-injection sanitizer + <code>--taint-wrap</code> &amp; capability-scoped swarm egress firewall with speculative dry-run preview, policy-driven Tier-2 &lt;-&gt; Tier-3 auto-escalation/demotion with full Tier-3 parity &amp; honest human-interactive <code>auth mint</code> ("Mint Once, Vault Forever"), fail-closed BoringSSL TLS/mTLS + Bearer network RPC &amp; AES-256-GCM portable <code>.marrowprofile</code> export/import, profile pools &amp; atomic fencing leases, 1-to-N speculative fan-out, AES-256-GCM durable checkpoints &amp; durable idempotency across restarts, semantic locators, Markdown/table read modes, multi-agent causal <code>.marrowtrace</code> flight recorder &amp; offline HTML inspector, 40-task eval bundle, 3-engine protocol-matched WebArena &amp; real autonomous <code>claude-sonnet-4-6</code> LLM benchmarks, 100-site honest-UA live open-web audit, 5 verified framework starters, minimal multi-arch distroless OCI container (<code>ghcr.io/new1direction/marrow</code>), streaming JSONL batch, loopback Prometheus <code>/metrics</code>, zero-dep native TypeScript/JS (<code>@marrow/sdk</code>) &amp; Python (<code>marrow-browser</code>) SDKs, progressive 31-tool MCP (<code>--profile core|standard|full</code>) / Recodeing / Playwright / Puppeteer connectors, and full WebSocket CDP.
</p>

---

Marrow keeps 10,000 isolated browser profiles in a single encrypted vault and mounts a profile into
memory only while an agent uses it. Tier 1 and Tier 2 contain zero Chromium.

- `marrowd` is the daemon. It listens on a private Unix socket (`0600`) and shards profiles across
  CPU-pinned worker lanes, with optional fail-closed BoringSSL TLS/mTLS + Bearer network RPC
  (`--listen`), loopback CDP (`--cdp-port`), Prometheus telemetry (`--metrics-port`), declarative
  session policies (`--policy`), atomic profile leases, and opt-in Tier-3 fallback.
- `marrow` is the CLI client (local `--socket` or remote `--remote` TLS/mTLS + Bearer), read-only
  diagnostics probe (`marrow doctor --json`), streaming JSONL batch runner (`marrow batch`),
  time-travel flight recorder (`marrow trace`), and unified connector entrypoint
  (`marrow connect mcp|recodeing|cdp`, with `marrow mcp --profile core|standard|full`).
- Zero-dependency native SDKs live in [`sdk/js/`](sdk/js/README.md) (`@marrow/sdk`) and
  [`sdk/python/`](sdk/python/README.md) (`marrow-browser`, sync + async) with lazy startup,
  persistent multiplexed local/remote TLS sockets, and OpenAI / Anthropic / Vercel AI tool adapters;
  copy-paste verified starter templates live in [`examples/`](examples/README.md).
- [`skills/marrow/SKILL.md`](skills/marrow/SKILL.md) (plus [`docs/llms.txt`](docs/llms.txt) and
  [`docs/llms-full.txt`](docs/llms-full.txt)) teaches coding and autonomous agents Marrow's
  low-token CLI, semantic locator, Markdown/tables, `act --settled`, `observe api`, Tier-2 `visual`,
  policy/preview/firewall, `auth mint`, leasing, checkpointing, remote TLS/portable profiles,
  multi-agent trace, SDK, and progressive 31-tool MCP workflows.

## Install

On Linux (`x86_64` or `aarch64`) or macOS Apple Silicon (`darwin/arm64`), install stripped release
binaries with strict fail-closed SHA-256 verification and an automatic read-only `marrow doctor`
probe:

```sh
curl -fsSL https://new1direction.github.io/marrow/install.sh | bash
```

Or run the minimal non-root distroless multi-arch OCI container (~17 MiB compressed, `linux/amd64` +
`linux/arm64`, zero shell/apt, `--read-only` rootfs compatible):

```sh
docker run -d --name marrowd --read-only \
  --tmpfs /run/marrow:uid=10001,gid=10001,mode=0700 \
  -v marrow-vault:/var/lib/marrow \
  -e MARROW_MASTER_KEY="replace-with-strong-random-key-32-chars" \
  ghcr.io/new1direction/marrow:latest
```

See [`docs/install.sh`](docs/install.sh) for installer flags,
[`docs/platforms.md`](docs/platforms.md) for multi-arch Linux (`x86_64` / `arm64`), native macOS
Apple Silicon (`darwin/arm64`), container security hardening, and automated release pipelines
(`.github/workflows/release.yml`), and [`docs/verification.md`](docs/verification.md) for the
enforceable `pkg/verify` + Chromium conformance verification gate.

## Build

Needs Linux (`x86_64` or `arm64`) or macOS 15+ Apple Silicon (`darwin/arm64`), Blood 0.0.25,
clang/gcc, and SQLite headers (`libsqlite3-dev` on Linux; Xcode CLT on macOS).

```sh
tools/vendor_boringssl.sh   # once: builds the pinned BoringSSL (also needs cmake, ninja, and go)
tools/build.sh              # writes build/marrow and build/marrowd
tools/release.sh --check    # optional: stripped release binaries, SHA256SUMS, @marrow/connectors tarball
```

## Use

```sh
export MARROW_MASTER_KEY='at least 16 characters, kept somewhere safe'
build/marrowd [--policy policy.json] [--sanitize-default] [--metrics-port 9464] &
build/marrow doctor --json
build/marrow profile create --count 10000 --proxies proxies.txt
build/marrow profile show p1
build/marrow profile export p1 --out p1.marrowprofile --include-checkpoints --no-proxy
build/marrow profile import p1.marrowprofile --as p2 --overwrite
build/marrow lease acquire --pool workers --owner agent-1 --ttl-ms 60000
build/marrow open p1 https://example.com --format markdown --main-only
build/marrow open p1 https://example.com -i --sanitize --untrusted-boundaries --effects
build/marrow auth mint p1 https://app.example.com/login --cdp http://127.0.0.1:9222 --wait-url /dashboard
build/marrow preview p1 click 'role=button[name="Checkout"]'
build/marrow act p1 click 'role=button[name="Checkout", exact=true]' --diff --idempotency-key step-1
build/marrow act p1 type 'label="Email"' "ada@example.com" --no-snapshot
build/marrow wait p1 --text "Saved" --timeout-ms 5000 --diff
build/marrow checkpoint create p1 --label before-submit --durable
build/marrow checkpoint fork p1 --count 8 --policy readonly
build/marrow checkpoint discard-all p1
build/marrow mcp --profile core
build/marrow trace record --out run.marrowtrace --input batch.jsonl
build/marrow trace inspect run.marrowtrace
build/marrow stats
```

There is no way to recover a vault without its key.

| Command | What it does |
|---|---|
| `doctor [--json] [--human] [--strict] [--socket P] [--vault P] [--cdp-file P]` | Strictly read-only environment & daemon self-diagnostics (`0600` permission checks, RSS/uptime, Tier 3, Wasm, MCP profile; zero secret leaks) |
| `profile create --count N [--proxies FILE]` | Creates profiles. Proxies are assigned round-robin |
| `profile show P` | Settings and state counts (never prints cookie values or proxy secrets) |
| `profile export P --out FILE [--passphrase-env VAR] [--include-checkpoints] [--no-proxy] [--lease-token TOK]` | Exports an isolated profile (cookies, storage, IndexedDB, optional durable checkpoints) to a mode-`0600` AES-256-GCM `.marrowprofile` bundle encrypted under an independent PBKDF2-HMAC-SHA256 passphrase |
| `profile import FILE [--as P] [--passphrase-env VAR] [--overwrite] [--lease-token TOK]` | Verifies header AAD + GCM tag and imports a `.marrowprofile` bundle into this daemon's vault (re-encrypted under the local `MARROW_MASTER_KEY`) |
| `lease acquire\|renew\|release\|list` | Atomic exclusive profile pools & monotonic-TTL fencing leases (`--pool`, `--profile`, `--owner`, `--ttl-ms`, `--auto-create`, `--evict`; `-32018` fencing across all profile ops) |
| `open P URL [--tier auto\|auto-escalate\|1\|2\|3] [--auto-escalate] [--require-visual] [-i] [--diff] [--format a11y\|markdown\|tables] [--main-only] [--sanitize] [--untrusted-boundaries] [--no-snapshot] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK]` | Opens a page and returns an a11y, interactive, delta, Markdown, or structured tables snapshot (with optional sanitization, fencing, and auto-escalation) |
| `snapshot P [-i] [--diff] [--format a11y\|markdown\|tables] [--main-only] [--scope TARGET] [--sanitize] [--untrusted-boundaries] [--lease-token TOK]` | Returns the page tree, interactive controls (`-i`), delta (`--diff`), zero-JS CommonMark (`markdown`), structured JSON tables (`tables`), or subtree (`--scope`) |
| `act P click\|submit TARGET [-i] [--diff] [--no-snapshot] [--sanitize] [--untrusted-boundaries] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK] [--dry-run]` | Clicks or submits via `@eN`, semantic locator (`role=`, `label=`, `placeholder=`, `text=`, `testid=`, piercing Shadow DOM & iframes), or CSS selector |
| `act P type\|select TARGET VALUE [-i] [--diff] [--no-snapshot] [--sanitize] [--untrusted-boundaries] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK] [--dry-run]` | Types or selects; returns structured candidate previews on ambiguous/unmatched locators, stale refs, hidden/disabled targets, or script errors |
| `act P eval EXPR [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK] [--dry-run]` | Runs JavaScript, waits for promises, and returns JSON |
| `preview P click\|submit\|type\|select\|eval ... [--snapshot] [-i] [--sanitize] [--untrusted-boundaries] [--lease-token TOK]` | Speculative dry-run preview on an ephemeral fork: predicts exact DOM/storage/network/approval effects with zero live mutations or mutating network traffic |
| `policy set\|show\|clear [--profile P] [--file F \| --json J] [--all] [--lease-token TOK]` | Manages declarative session policies (domain/method rules, SSRF `block_private_ips`, request budgets, `require_approval` with `-32016`/`-32017`) |
| `wait P [--selector S] [--text T] [--url U] [--idle] [--timeout-ms MS] [--snapshot\|-i\|--diff] [--sanitize] [--untrusted-boundaries] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK]` | Cooperatively waits without polling or blocking sibling profiles (`--selector` supports semantic locators & CSS) |
| `screenshot P [--out FILE] [--full-page] [--auto-escalate] [--require-visual] [--effects] [--lease-token TOK]` | Captures a mode-`0600` PNG screenshot (or base64), optionally auto-escalating to Tier 3 |
| `auth mint P URL [--cdp WS_OR_HTTP_URL \| --bin PATH [--user-data-dir DIR] [--headed]] [--origins O1,O2] [--wait-url U] [--wait-selector S] [--wait-cookie C] [--timeout-ms MS] [--effects] [--approval-token T] [--lease-token TOK]` | Honest human-interactive "Mint Once, Vault Forever" login handoff: imports strictly origin-scoped cookies (`HttpOnly`/`SameSite`), `localStorage`, `sessionStorage`, and `IndexedDB` into the AES-256-GCM vault and immediately demotes to zero-Chromium Tier 2 |
| `fetch P METHOD URL [--json J \| --body T] [--header 'K: V'] [--effects] [--idempotency-key K] [--approval-token T] [--lease-token TOK]` | Sends one HTTP request with the profile's cookies, proxy, and active session policy |
| `checkpoint create\|list\|restore\|delete\|fork\|promote\|discard\|discard-all` | Captures live or `--durable` AES-256-GCM vault checkpoints, atomically fans out 1..32 speculative branches (`--count N --policy readonly\|offline`), promotes winners, or discards all branches |
| `batch` / `jsonl [--input F] [--output F] [--max-inflight N] [--ordered] [--stop-on-error] [--timeout-ms MS] [--record T] [--replay T]` | High-throughput streaming JSONL batch executor with bounded backpressure, cancellation, and offline deterministic replay |
| `trace record\|inspect\|replay\|fork` | Self-contained mode-`0600` `.marrowtrace` flight recorder: offline zero-daemon inspection, tamper-evident hashes, byte-identical step replay (0 sockets), and step-level speculative forking |
| `mcp [--profile core\|standard\|full]`, `connect mcp\|recodeing\|cdp` | Progressive MCP 2025-06-18 (`core` 5 tools / -91.4% payload, `standard` 11, `full` 31 incl. `visual` & `api_*` + `marrow://tools/catalog`), Recodeing (31 tools), and loopback CDP discovery (supports `--remote` TLS/mTLS + Bearer) |
| `bookmarks import <FILE\|->` | Parses Netscape `bookmarks.html` (nested folders) or plain link lists into secret-redacted `http(s)` JSON bookmarks |
| `evict P [--effects] [--idempotency-key K] [--lease-token TOK]`, `console P`, `stats`, `--version` | Unmount profile, redacted console log, live stats, version |

Results are JSON on stdout. Errors are JSON on stderr, with exit status 1.

## Capabilities

### What's New in `v0.4.0+` (`f2fc720`): 100.00% Test262 ES2025, >1,133 React/s (<173 MiB PSS) & >1,615 React/s Apple M4, Stage-2 Swarm Firewall/CoW/Quiesce & Stage-3 Platform/Visual/Swarm Trace

- **100.00% Test262 Core & Expanded ES2025 (`tools/t262max_gate.sh`).**
  Achieves **100.00% Core Test262** (`34,250/34,250`, `0` fail) and **100.00% Expanded ES2025**
  (`35,844/35,844`, `0` fail) in pure Blood with full TypedArray intrinsic & detached-buffer
  hardening, static `.rodata` Unicode 17.0.0 tables (`js/unicode_data.blood`, 0 B per-VM heap),
  RegExp `/v` `unicodeSets` + `\A`/`\z`/`\Z`, mapped `arguments`, Proxy invariants, `AsyncGenerator`/
  `for-await-of`, and full Unicode `String` casing & normalization.
- **>1,133 React Tasks/s Under 173 MiB PSS (Linux ARM64) & >1,615 React/s (Apple M4).**
  Across VM, DOM bridge, unit cache, and daemon worker lanes, 50-concurrent-agent React 100-Item
  SPA throughput reaches **1,133.7/s @ 172.8 MiB PSS** (CDP) and **1,092.7/s @ 194.7 MiB PSS**
  (MCP) on 8-vCPU Linux ARM64 ([`bench/compare/RESULTS.md`](bench/compare/RESULTS.md)), and
  **1,615.5/s @ 223.6 MiB phys_footprint** (CDP) / **1,457.8/s** (MCP) natively on Apple M4
  `darwin/arm64` ([`bench/compare/M4_AIR_RESULTS.md`](bench/compare/M4_AIR_RESULTS.md)).
- **Stage-2 Swarm Efficiency, Quiescence & Egress Firewall.**
  - **CoW Sessions, Shared Caches & Origin Rate-Limiter (`tools/cowcache_gate.sh`):** copy-on-write
    session forking (`vault/cow_session.blood`), RFC 9111 SSRF-checked shared public asset cache &
    compiled JS unit cache (`net/shared_cache.blood`, `js/unit_cache.blood`; 95% public asset hits,
    92.7% unit hits, 0 private-cache leaks), and adaptive per-origin rate-limit scheduling.
  - **Deterministic Quiescence & Network-First API Observation (`tools/quiesce_gate.sh`):**
    `act --settled` waits deterministically for network/timer/microtask quiescence without polling;
    `observe api` (MCP `api_subscribe`, `api_drain`, `api_clear`) streams structured JSON API
    traffic directly to agents with secret redaction.
  - **Capability-Scoped Swarm Egress Firewall & Taint Wrapping (`tools/firewall_gate.sh`):**
    fail-closed swarm egress firewall (`net/firewall.blood`), transactional dry-run/idempotency
    freeze, and `--taint-wrap` untrusted-content boundary isolation (`dom/taint.blood`, `evilConns=0`).
- **Stage-3 Platform, Tier-2 Visual SoM & Multi-Agent Causal Trace Inspector.**
  - **Tier-2 Platform Hardening (`tools/platform_gate.sh`, 73/73):** nested & cross-origin
    `<iframe>` execution and `postMessage`, encrypted `IndexedDB` + cross-tab `BroadcastChannel`,
    and firewall-enforced cooperative Web Workers (`evilConns=0`, `evilBytes=0`).
  - **CSS Flex/Grid Occlusion & Tier-2 Visual SoM Capture (`tools/visual_gate.sh`, 15/15):**
    CSS Flex/Grid geometry, `elementFromPoint` hit-testing & occlusion checks (`check_occlusion`),
    headless Canvas 2D framebuffer, and zero-Chromium Tier-2 Set-of-Marks SVG (`~2 ms`) & PNG
    (`~3.4–3.8 ms`) visual capture via CLI & 31st MCP tool `visual` (`0` Tier-3 escalations).
  - **Multi-Agent Causal `.marrowtrace` Hub & Offline HTML Inspector (`tools/tracehub_gate.sh`, 39/39):**
    merges concurrent multi-worker `.marrowtrace` artifacts into a single causal DAG with SHA-256
    tamper verification, secret redaction, and self-contained offline HTML timeline inspection.
- **Verified Chromium Conformance (`pkg/verify` & [`docs/verification.md`](docs/verification.md)) & Native macOS Apple Silicon (`darwin/arm64`).**
  Blood's official `pkg/verify` (`test_only: true`, zero release binary leakage audited via
  `tools/verify/binary_audit.mjs`) and enforceable `tools/verify_gate.sh` (`doctor`, `quick`,
  `full`, `replay`, `audit`) pair formal proofs with live Tier-2 vs pinned Chromium parity
  (1,470/1,470 `dom_moves_parity`), 10/10 mutant kills, 15/15 tamper tests, native `darwin/arm64`
  FFI/Mach/`kqueue` support (`tools/darwin_gate.sh`, 30/30), high-confidence secret redactor, safe
  snapshot refs (`snap-ref:` + geometry), authenticated HTTPS/SOCKS5 proxies, and bookmark import.

### Multi-Arch Distribution, Cluster Networking, Open-Web Expansion & Ecosystem Starters

- **Minimal Multi-Arch OCI Container & Automated Release Pipeline ([`docs/platforms.md`](docs/platforms.md)).**
  Root [`Dockerfile`](Dockerfile) builds hardened non-root (`UID 10001:10001`, zero shell/apt,
  `--read-only` rootfs compatible, `0700` data/runtime dirs, `tini` PID 1, exec-form `HEALTHCHECK`
  via `marrow doctor --strict`) distroless images for both `linux/arm64` (**17.09 MiB** compressed)
  and `linux/amd64` (**16.69 MiB** compressed, including native ARM64->x86_64 cross-compilation via
  Debian Trixie multiarch + `clang`/`lld`). [`.github/workflows/release.yml`](.github/workflows/release.yml)
  builds native `x86_64` + `arm64` Linux tarballs + unified `SHA256SUMS`, publishes multi-arch
  `ghcr.io/new1direction/marrow`, and guards optional npm (`@marrow/sdk`, `@marrow/connectors`) and
  PyPI (`marrow-browser`) publishes.
- **Fail-Closed BoringSSL TLS/mTLS + Bearer Network RPC & Portable Encrypted Profiles.**
  - `marrowd --listen HOST:PORT --tls-cert FILE --tls-key FILE [--tls-client-ca FILE] (--auth-token-file FILE | MARROW_AUTH_TOKEN=...)`
    runs non-blocking inside `marrowd`'s single `epoll` reactor (`0` extra threads; `0` open TCP
    ports when `--listen` is omitted). Strictly fail-closed: refuses plaintext or unauthenticated
    startup, requires a `>= 24`-char token (`0600`/`0400` file check), enforces constant-time
    SHA-256 + `CRYPTO_memcmp` verification (`-32019` / HTTP `401`), supports both persistent
    multiplexed TLS JSON-RPC streams (`auth.bearer`) and hardened HTTP/1.1 `POST /rpc`
    (`Authorization: Bearer`, rejecting `Transfer-Encoding`/duplicate headers/`obs-fold`), optional
    strict mTLS (`SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT`), remote server-path isolation
    (`-32602`), and 0 token logging across CLI (`--remote`), `@marrow/sdk` (`node:tls`), and
    `marrow-browser` (`ssl`).
  - `marrow profile export` / `import` (`.marrowprofile`) seals a profile's cookies (`HttpOnly`/
    `SameSite`), `localStorage`, `sessionStorage`, `IndexedDB`, proxy (`--no-proxy`), and optional
    durable checkpoints into a mode-`0600` (`O_NOFOLLOW`) AES-256-GCM bundle with a 32-byte
    authenticated header AAD, random 16-byte salt + 12-byte nonce, and PBKDF2-HMAC-SHA256
    (`100,000` iters) from an independent caller passphrase (`>= 16` chars, never the vault master
    key), enabling zero-shared-key profile mobility across pods with completely different
    `MARROW_MASTER_KEY`s while enforcing lease fencing (`-32018`) and speculative guards (`-32015`).
- **Pure-Blood Open-Web Mastery & 100-Site Live Audit ([`docs/web_audit.md`](docs/web_audit.md)).**
  - **100-site honest-UA live audit (`tools/web_audit.mjs`):** strict default `Marrow/0.1` UA (zero
    stealth/Turnstile bypasses) opened **100/100 sites with 0 timeouts or network failures**
    (`#1..#50` baseline improved from `48 -> 49 -> 50/50` opened, `32 -> 35 -> 38/47` clean 2xx
    zero-error sites — **80.9%** — with errors across the 48 comparable non-timeout sites cut
    `63 -> 24` (**-61.9%**), including `www.bbc.com/news` `27 -> 0`, `linear.app` `23 -> 0`, and
    `supabase.com` `22s TIMEOUT -> HTTP 200`; across all 100 sites: **90 HTTP 2xx**, **60/90**
    zero-error clean 2xx, `10` honest bot-walled 401/403/503s).
  - **Adaptive Per-Tab JS Heap, Relief GC, Subresource Deadlines & Pure-Blood RFC 7932 Brotli (`br`):**
    `--max-tab-heap-mb` (default `96` MiB on light loads, smoothly scaling down to `--js-heap-mb 32`
    as live tabs or daemon RSS rise), post-compile script-source release, 60% relief GC + dead-pool
    tail trimming (cutting `scale_gate.sh` peak RSS `258.3 -> 235.3 MB`), bounded per-subresource
    fetch deadlines (`subresource_ms=4000`, `subresource_budget_ms=10000`) + HTML5 `report()`
    re-entrancy guard, and a zero-C-dep RFC 7932 Brotli decoder (`net/brotli.blood`) with the exact
    122,784 B Appendix A static dictionary, all 121 transforms, decompression-bomb + zero-progress
    loop guards, and `Accept-Encoding: gzip, deflate, br` over HTTP/1.1 & HTTP/2.
  - **100% html5lib & Exact React 18/19 SSR Hydration Fidelity:** `3,549/3,549` (**100.00%**) live
    `html5lib` tree-construction compliance (including bogus `<?...>` comments, foreign attribute
    namespace adjustment, and `<select><selectedcontent>` option cloning), unmerged comment-split
    text nodes + `normalize()`/`wholeText`/`isEqualNode()`, inert `<template>.content` + HTML5
    script already-started tracking + Pure-Blood cross-document `import_from()`, zero-overhead
    side-table SVG/MathML namespaces (`createElementNS`/`*AttributeNS`/`MathMLElement`), WHATWG
    element/attribute local-name validation, raw-text `<noscript>` serialization, and full WHATWG
    `TreeWalker`/`NodeIterator`.
  - **Pure-Blood Custom Elements v1, CSSOM, `URLPattern` & Compression Streams:** lazy-allocated
    Custom Elements v1 registry (`dom/custom_elements.blood`, WHATWG PCEN validation, shadow-including
    upgrade & lifecycle callbacks, `attachInternals()` with closed `shadowRoot`, `CustomStateSet` +
    `:state(...)`, `FormData`/validity, and ARIAMixin in snapshots), Constructable `CSSStyleSheet` &
    `document`/`shadowRoot.adoptedStyleSheets` cascaded in `dom/layout.blood` (including `:host` /
    `:host(...)` and `--sanitize` hidden-text detection), writable `Element.part`, Pure-Blood
    `CSS.supports()`/`CSS.escape()`, bounded-step WHATWG `URLPattern` (`dom/url_pattern.blood`),
    `CompressionStream`/`DecompressionStream` (`gzip`/`deflate`/`deflate-raw`, 32 MiB cap) +
    `Blob.stream()`, `requestIdleCallback`, `scheduler.yield`/`postTask`, `document.fonts`,
    `PerformanceObserver` (`navigation`/`resource`/`mark`/`measure`), and full checkpoint isolation.
  - **Pure-Blood JS Engine Mastery (100.00% Test262 Core & Expanded ES2025):** ECMA-262 §16.2.1.5.2
    circular ESM hoisted exports & SCC `cycle_root` TDZ, safe deep call-stack (`MAX_DEPTH=300`,
    `MAX_FRAMES=6000`, zero-C-stack iterative trampoline for `.Bound`/`call`/`apply`), strict
    `ArraySetLength` & O(1) sparse huge arrays, real GC-swept `WeakRef` & `FinalizationRegistry`
    (**74/74 = 100%** Test262, checkpoint-isolated), all 7 ES2025 `Set` methods, `Object.groupBy`/
    `Map.groupBy`, `Promise.try`/`withResolvers`, `Array.fromAsync`, `Error.isError`/`stack`
    accessor, `RegExp.escape`, `Math.sumPrecise`, static `.rodata` Unicode 17.0.0 tables, RegExp
    `/d` `hasIndices` + duplicate named groups + Unicode properties + `/v` `unicodeSets`, mapped
    `arguments`, Proxy invariants, all 7 well-known `Symbol.*` hooks, TypedArray intrinsic &
    detached-buffer hardening, and full direct/indirect `eval` lexical scoping (**34,250/34,250 =
    100.00%** Test262 Core; **35,844/35,844 = 100.00%** Expanded ES2025).
  - **Pure C11 Wasm SIMD128 (`native/wasm.c`), Cooperative Web Workers & Depth-4 Nested/Module Iframes:**
    full Fixed-Width SIMD128 (`v128`/`0x7B`, all `0xFD` opcodes, 0 warnings under `-pedantic`),
    cooperative per-lane `new Worker(...)` (`0` extra OS threads, `MAX_WORKERS=8`, full firewalls),
    depth-4 nested same-origin & child `<script type="module">` iframes, and native `<dialog>` /
    Popover API.
- **5 Verified Copy-Paste Framework Starters ([`examples/`](examples/README.md)).** Runnable,
  CI-verified starter kits (`tools/ecosystem_gate.sh`, 5/5 PASS with zero paid API keys) for
  [Claude Code MCP (`--profile core`)](examples/claude-code-mcp/README.md),
  [Vercel AI SDK (`asTools` + `preview()` guardrail)](examples/vercel-ai-sdk/README.md),
  [OpenAI Agents (Python + JS lease-isolated fan-out)](examples/openai-agents/README.md),
  [LangGraph (`SIGKILL` durable checkpoint recovery)](examples/langgraph/README.md), and
  [Vercel Labs `fx` / Unix Coding Agents](examples/fx-agent/README.md).

### Swarm Ops, Native SDKs, Onboarding & Endurance

- **3-Second Install, `marrow doctor --json` & Progressive MCP Profiles.** [`docs/install.sh`](docs/install.sh)
  downloads Linux `x86_64`/`aarch64` tarballs + `SHA256SUMS` and fails closed on checksum mismatch
  or missing entries before extracting. `marrow doctor --json` (`cli/doctor.blood`) performs a 100%
  read-only probe of socket/remote TLS, vault/`.cdp` permissions (`0600`), daemon RSS & uptime,
  master-key presence (never value), Tier-3 binaries (redacting CDP URL tokens), Wasm, and MCP
  profile. `marrow mcp --profile core|standard|full` (or `MARROW_MCP_PROFILE`) trims `tools/list`
  from 31 tools to 11 tools (`standard`) or 5 essential tools (`2,718 B`, **-91.4%**) while exposing
  read-only `marrow://tools/catalog` and allowing on-demand `tools/call` on all 31 canonical tools.
- **Profile Pools, Atomic Fencing Leases, 1-to-N Speculative Fan-Out & Durable Vault State.**
  - `marrow lease acquire|renew|release|list` (`daemon/lease.blood`) coordinates multi-agent swarms
    over named profile pools with atomic acquisition, monotonic-TTL expiry, optional `--auto-create`,
    `release --evict`, constant-time 128-bit fencing tokens (`-32018 profile_leased`), zero-lock
    fast path when unused, and zero token exposure in `lease.list` or errors.
  - `marrow checkpoint fork P --count N --policy readonly|offline` fans out 1..32 isolated
    speculative branches round-robin across all worker lanes in one atomic call (`~10 ms` for 10
    branches), inheriting full authenticated cookies, storage, IndexedDB, DOM, and JS heap under an
    egress mutation firewall (`-32015`, 0 vault writes); `marrow checkpoint discard-all P` tears
    down all branches atomically.
  - `marrow checkpoint create P --durable` and `--idempotency-key` persist AES-256-GCM encrypted
    state (`checkpoints` bounded 16/profile LRU; `idempotency` bounded 64/profile, SHA-256 key
    hashes, GCM AAD bound) inside `vault.db` (`0600`, zero plaintext in `vault.db`/`-wal`/`-shm`) so
    checkpoints and deduplicated retries survive `SIGKILL` and daemon restarts cleanly.
- **Zero-Dependency Native SDKs (`@marrow/sdk` & `marrow-browser`).**
  - [`sdk/js/`](sdk/js/README.md) (`@marrow/sdk`, ESM + `index.d.ts`, 0 runtime deps) and
    [`sdk/python/`](sdk/python/README.md) (`marrow-browser`, sync `Marrow` + async `AsyncMarrow`,
    `py.typed`, 0 runtime deps) start lazily (0 processes/sockets on import/construct), multiplex
    concurrent agents over one persistent Unix socket, propagate `AbortSignal` / `asyncio.Task`
    cancellation to real `cancel` RPCs, support leases, 1-to-N fan-out, durable checkpoints,
    pipelined `batch`/`batchStream`, and emit OpenAI / Anthropic / Vercel AI tool adapters.
- **Verified Endurance & CI Budgets.** Automated 1,000-step single-profile marathon (`+0.04 MiB` PSS
  drift, `0` FD/thread leaks, `2,469 steps/s`), 64-agent × 10-wave barrier swarm capacity (`640/640`
  verified, `0` cross-profile leaks, `111.17 MiB` peak active PSS, `0` FD/thread leaks), and
  startup/cold-boot/binary-size budgets (`marrow --version` `1.30 ms`, `marrow doctor` `1.41 ms`,
  `marrowd` cold boot `14.90 ms`, `12.87 MiB` idle PSS, stripped `marrow` `3.32 MiB` / `marrowd`
  `7.44 MiB`), backed by GitHub Actions CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

### Tier-3 Parity, Human-Interactive Auth Mint & Reproducible Agent Eval

- **Tier-3 Security, Semantic Locator, Low-Token Read Mode & Diff Parity + Nested/Module-Iframe
  Auto-Escalation.** Escalated Tier-3 tabs now share Tier 2's full CLI/RPC/MCP surface via a
  self-contained CDP-side extractor (`daemon/heavy_parity.blood`) with zero idle overhead when
  Tier 3 is unused:
  - `--sanitize`, `--untrusted-boundaries`, and daemon `--sanitize-default` evaluate live
    `getComputedStyle` & `getBoundingClientRect` across open `ShadowRoot`s and recursive
    same-origin `<iframe>`s to strip all hidden, `opacity:0`, `font-size:0`, zero-box clipped,
    `clip`/`clip-path`, `scale(0)`, off-screen, color-camouflaged, bidi/zero-width, and
    boundary-spoofed injection vectors while preserving gradient/hero elements and masking
    passwords as `"•••"`.
  - Semantic locators (`role=`, `label=`, `placeholder=`, `text=`, `testid=`) work across `act`,
    `wait --selector`, and `snapshot --scope` (piercing open `ShadowRoot` `<slot>`s and recursive
    same-origin `<iframe>`s including grandchild frames) with exact `locator_ambiguous` /
    `locator_unmatched` candidate previews and detached `@eN` `stale_ref` detection.
  - `--format markdown [--main-only]` and `--format tables` (with `--sanitize` and password
    masking), plus `-i` and `--diff` (including seamless cross-tier Tier-2 -> Tier-3 `open --diff`
    with zero unsanitized baseline leak in `delta.removed`).
  - Automatic Tier-2 wall detection (`dom/iframe.blood`, `daemon/escalate.blood`) now detects
    `nested_iframe` (live visible grandchild `<iframe>`) and `module_iframe` (active
    `<script type="module">` in a script-enabled child frame) with zero false positives on
    single-level classic iframes, top-level ES modules, `<template>`, or inert sandboxed frames.
- **Honest Human-Interactive Auth Mint ("Mint Once, Vault Forever").** `marrow auth mint` (RPC
  `auth.mint`, MCP/Recodeing 21st tool `auth_mint`) lets a human complete SSO, MFA, passkey, or
  bot-check login once in a real browser and immediately hands off the authenticated session to
  Marrow's zero-Chromium Tier-2/Tier-1 runtime:
  - **Attach mode (`--cdp ws://... | http://127.0.0.1:PORT`):** connects to the user's running
    browser (loopback-only `/json/version` discovery), opens strictly ONE tab, waits cooperatively
    (`--wait-url`, `--wait-selector`, `--wait-cookie`, `--timeout-ms`, never blocking sibling
    profiles on the lane), extracts strictly origin-scoped state, closes ONLY the tab Marrow
    created, and disconnects without ever killing the user's browser.
  - **Managed mode (`--bin PATH [--user-data-dir DIR] [--headed]`):** launches a clean browser
    process (omitting `--headless=new` when `--headed`, zero stealth or fingerprint-spoofing
    flags, never deleting a user-supplied `--user-data-dir`), imports state, and cleanly reaps the
    entire browser process group.
  - **All 4 stores vaulted & auto-demoted:** extracts strictly origin-scoped cookies (including
    `HttpOnly`/`Secure`/`SameSite`), `localStorage`, `sessionStorage`, and full `IndexedDB`
    databases/object stores/indexes/records (including `Date`/`Uint8Array` payloads) into Marrow's
    v2 AES-256-GCM encrypted `mode 0600` vault, immediately demotes to Tier 2, returns secret-free
    counts with scrubbed `origin + path` `final_url`, and enforces speculative `-32015` and
    Guardian policy/SSRF `-32016`/`-32017` checks on initial, explicit, and post-redirect URLs.
- **40-Task Reproducible Live-Site + `.marrowtrace` Agent Eval Bundle.** Committed in
  [`eval/agent-eval/`](eval/agent-eval/) with full measured provenance in
  [`eval/agent-eval/EVAL_REPORT.md`](eval/agent-eval/EVAL_REPORT.md) and verified offline in CI via
  `bash tools/eval_bundle.sh --verify-offline` (`282/282 PASS`, zero network, zero Chromium):
  - **40/40 PASS** (`0` FAIL, `0` CHALLENGE) against integrated `main` (`51c2567`) — **30/30**
    WebArena/Online-Mind2Web-modeled multi-step workflows (E-Commerce, SaaS/IndexedDB/Guardian,
    Code Repo/Issues, Forum/SSE/WS/Sanitizer, Iframes/Shadow DOM, Tier-3 Auto-Escalation/Parity &
    Auth Mint; median wall **3.97 ms**) plus **10/10** live public-web tasks with Marrow's honest
    `Marrow/0.1` User-Agent (Wikipedia, Hacker News, GitHub, MDN, PyPI JSON API, docs.rs,
    Lobsters, W3C, RFC 8259, HTTPBin/Example.org; median wall **279.85 ms**).
  - **Token efficiency (live-measured vs. actual DOM HTML & full a11y):** `119,208` Marrow tokens
    vs. `458,466` raw HTML tokens (**3.85x smaller**; **4.54x** on live public web) and `211,349`
    full a11y tokens (**1.77x smaller**; **2.12x** on live public web), backed by 40 compact,
    secret-scrubbed `.marrowtrace` artifacts (**869.7 KB** total, `0` secret leaks).

### Modern Web Compatibility, Guardian Security, Auto-Escalation & Ergonomics

- **Modern Web Compatibility (Tier 2, Zero Chromium).** Full top-level-owned `<iframe>` lifecycle
  (same-origin `contentDocument`/`contentWindow` + site-isolated cross-origin child VMs, `srcdoc`,
  `data:`, `sandbox` enforcement, origin-checked `postMessage`, unified `@eN` refs across frames),
  open/closed Shadow DOM `<slot>` projection and retargeted `composedPath()` event propagation,
  in-page RFC 6455 `WebSocket` and W3C `EventSource` (SSE) multiplexed cooperatively into worker
  lanes with proxy/TLS/speculative/policy enforcement, and encrypted W3C `IndexedDB` stored in
  Marrow's AES-256-GCM vault (v2 payload, 50 MB/origin quota, isolated across checkpoints/forks and
  offline replays).
- **Guardian: Prompt-Injection Sanitizer, Session Policy Engine & Speculative Dry-Run Preview.**
  `--sanitize` (or daemon `--sanitize-default`) uses Marrow's real CSS cascade & box layout
  (including Shadow DOM scoped `<style>` and iframes) to strip hidden/deceptive text (`display:none`,
  `visibility:hidden`, `opacity<=0.02`, `font-size<=0.5px`, `0x0`/`1x1` `overflow:hidden` clipping,
  `clip`/`clip-path`/`scale(0)`, far off-screen boxes, same-color foreground/background camouflage,
  and invisible/bidi Unicode spoofing characters) while emitting safe `security` metadata without
  echoing hidden payloads; `--untrusted-boundaries` adds per-snapshot cryptographic nonces and
  neutralizes spoofed delimiters. The declarative policy engine (`--policy FILE` or live `policy
  set|show|clear`) enforces domain allow/deny wildcards, per-domain method rules, literal + DNS
  SSRF `block_private_ips`, `max_requests_per_action`, and single-use human-in-the-loop
  `require_approval` tokens (`-32016 PolicyBlocked`, `-32017 ApprovalRequired`) across Tier 1,
  Tier 2 (including `WebSocket`, `EventSource`, and iframes), Tier 3 handoffs, and CDP.
  `act --dry-run` / `marrow preview` / MCP `preview` runs an action on an ephemeral in-memory fork
  under an egress mutation firewall and reports predicted DOM, storage, cookie, network, and
  approval effects while leaving live DOM, vault, and external servers 100% untouched.
- **Policy-Driven Automatic Tier-2 <-> Tier-3 Escalation & Demotion.** Opt-in `--auto-escalate`
  (or `--tier auto-escalate`, `--require-visual`, `--escalate-domains`, or daemon
  `--auto-escalate`) detects WebGL/canvas-heavy apps, `nested_iframe`, `module_iframe`,
  `application/pdf`, `challenge: true` bot gates, visual screenshot requests, and configured
  domains; hands off cookies/storage to an isolated Tier-3 browser under active Guardian policy
  checks with full Tier-3 parity (`--sanitize`, semantic locators, `--format markdown|tables`,
  `-i`/`--diff`); reports structured `escalation` provenance (`from_tier`, `to_tier`, `reason`,
  `auto`, `escalated`); and automatically demotes back to Tier 2 (`--auto-demote`, default on) on
  the next ordinary navigation, tearing down the Tier-3 process and reclaiming RAM. When
  auto-escalation is off, non-escalated pages emit non-breaking `escalation_suggested` hints.
- **Agent-First Ergonomics & Ops.** First-class semantic locators (`role=...[name="...", exact=true]`,
  `label="..."`, `placeholder="..."`, `text="..."`, `testid="..."`) usable across `act`, `preview`,
  `wait --selector`, and `snapshot --scope`, piercing Shadow DOM slots and same/cross-origin
  iframes with structured `{ref, role, name}` ambiguity/unmatched recovery previews; zero-JS
  `--format markdown [--main-only]` (CommonMark, 56–58% smaller than a11y JSON/HTML) and
  `--format tables` (structured captions/headers/rows with password masking); Time-Travel Flight
  Recorder (`marrow trace record|inspect|replay|fork`) writing self-contained mode-`0600`
  `.marrowtrace` artifacts with secret scrubbing, SHA-256 tamper-evident step digests, offline
  zero-socket step replay, and step-level speculative forking; opt-in loopback-only Prometheus
  `--metrics-port PORT` serving `/metrics` and `/healthz` with zero extra threads and zero idle
  overhead when off; and `tools/release.sh` reproducible stripped release packaging.
- **Zero-JIT Bytecode VM Optimization.** 2-tier Polymorphic Inline Caches (monomorphic inline slots
  -> 4-way `PolyPic` -> megamorphic) with shape/prototype-epoch invalidation, super-op bytecode
  fusions, pre-sized object/array allocation, fast `BigInt` limb operations, O(1) HTML tokenizer
  queue cursors, and hot-path `BootSnap` prelude tuning — lifting single-agent Probe 7 (`BigInt` +
  8 Web APIs) by +77% to overtake V8-based Lightpanda (`641/s` vs. `540/s`) while cutting 50-agent
  React PSS by ~20 MiB (`203.7 MiB` CDP / `224.0 MiB` MCP).

### State Effects, Streaming Batch, Connectors, Checkpointing & WebAssembly

- **State Effects Ledger & Idempotency.** Pass `--effects` (or `"effects": true`) on `open`, `act`,
  `wait`, `fetch`, `screenshot`, or `evict` to attach an exact per-action effects ledger (`dom`,
  `navigation`, `storage`, `cookies`, `network`, `persistence`) and truthful `changed` boolean —
  with cookie values, storage values, and credentials redacted. Pass `--idempotency-key KEY` (or
  `"idempotency_key"`) to deduplicate retries safely (`"deduplicated": true` returns the original
  result without re-executing side effects; reusing a key with different parameters fails closed
  with `-32009`).
- **Streaming JSONL Batch & Deterministic Offline Replay.** `marrow batch` (alias `marrow jsonl`)
  streams newline-delimited commands over a single pipelined Unix socket with bounded memory
  backpressure (`--max-inflight`, `--ordered`, `--stop-on-error`, `depends_on` dependency skipping,
  per-request `timeout_ms`, inline `cancel`/`cancel_all`, and graceful `SIGTERM`/`SIGINT` drain).
  `--record TAPE.jsonl` writes a mode-`0600`, secret-scrubbed deterministic execution tape (HTTP
  fixtures, PRNG seed, virtual clock, and output SHA-256 digest); `--replay TAPE.jsonl` (and
  `marrowd --replay`) replays byte-for-byte deterministically offline with zero network sockets
  (`0` `AF_INET`/`AF_INET6` syscalls) and SQLite vault isolation.
- **Unified Connectors (MCP 2025-06-18, Recodeing, Playwright, Puppeteer).** `marrow connect mcp`
  (alias `marrow mcp --profile core|standard|full`), `marrow connect recodeing`, and
  `marrow connect cdp` share one Blood connector core (`cli/connector.blood`) exposing 31 canonical
  tools (`profile_create`, `profile_get`, `profile_export`, `profile_import`, `open`, `snapshot`,
  `visual`, `act`, `preview`, `wait`, `fetch`, `screenshot`, `auth_mint`, `policy_set`, `policy_get`,
  `policy_clear`, `checkpoint_create`, `checkpoint_list`, `checkpoint_restore`, `checkpoint_delete`,
  `checkpoint_fork`, `checkpoint_promote`, `checkpoint_discard`, `lease_acquire`, `lease_renew`,
  `lease_release`, `lease_list`, `api_subscribe`, `api_drain`, `api_clear`, `stats`) with safety
  annotations, secret redaction, progressive tool profiles (`core` 5 / `standard` 11 / `full` 31),
  remote TLS/mTLS support, and non-blocking multiplexed I/O. MCP 2025-06-18 adds read-only resources
  (`marrow://stats`, `marrow://tools/catalog`, `marrow://profile/{id}/snapshot`,
  `marrow://profile/{id}/console`) and `notifications/cancelled`. Drop-in `playwright-core` and
  `puppeteer-core` adapters live in [`connectors/README.md`](connectors/README.md).
- **Live State Checkpointing & Speculative Exploration.** `marrow checkpoint` captures and restores
  complete live tab state — DOM tree, `@eN` refs, JS heap (closures, `Map`/`Set`, `TypedArray`,
  `BigInt`, generators, ES module live bindings), IndexedDB, relative `setTimeout` timers, cookies,
  storage, and live WebAssembly linear memory/globals/tables — inside a bounded daemon store
  (`--max-checkpoints`, `--max-checkpoint-mb`, `--max-speculative`). `checkpoint fork --speculative`
  spins up parallel branches across CPU lanes under an egress mutation firewall (`readonly` blocks
  mutating `POST`/`PUT`/`PATCH`/`DELETE`, `WebSocket`, and Tier-3 escalation with `-32015
  SpeculativeBlocked`; `offline` blocks all network including `EventSource`; `live` allows all) and
  never writes to SQLite until explicitly promoted via `checkpoint promote` (or discarded cleanly
  via `checkpoint discard`).
- **Optional Zero-Idle-Overhead WebAssembly Runtime (+ SIMD128).** Pure C11 + Blood WebAssembly
  runtime (`native/wasm.c`, `js/wasm.blood`) implementing Core 1.0 + sign-extension, non-trapping
  float-to-int, bulk memory, multi-value, reference types, Fixed-Width SIMD128 (`v128` / all `0xFD`
  opcodes), shared `ArrayBuffer` linear memory, and JS/Streaming APIs (`WebAssembly.validate`,
  `compile`, `instantiate`, `compileStreaming`, `instantiateStreaming`, `Module`, `Instance`,
  `Memory`, `Table`, `Global`). Lazily initialized on first access (`0` idle overhead on non-Wasm
  pages), resource-bounded (memory pages, table size, call depth, 64-bit overflow-safe bounds
  checks, cooperative fuel + cancel), isolated across checkpoints/forks with zero C11 handle leaks,
  and disableable via `--no-wasm` or `MARROW_NO_WASM=1`. Full compatibility matrix and gaps:
  [`docs/wasm.md`](docs/wasm.md).

**Tiers.** Tier 1 is HTTP only. Tier 2 runs the page natively in Marrow with zero Chromium. `auto`
starts a JavaScript engine only when the page has scripts or when an action needs one. Tier 3 is a
strictly opt-in native Blood + C11 heavy browser adapter (`--tier3-bin PATH` / `MARROW_TIER3_BIN` or
`--tier3-cdp WS_OR_HTTP_URL` / `MARROW_TIER3_CDP`; set `MARROW_TIER3_NO_SANDBOX=1` on Ubuntu 24.04 AppArmor
hosts where unprivileged user namespaces restrict Chromium's sandbox) for pages that require pixel
rendering, screenshots, nested/module iframes, or human-interactive `auth mint`: it launches an
isolated ephemeral `0700` profile (or attaches cleanly to one tab without touching the user's
browser), supports fail-closed proxy auth, syncs cookies and storage bidirectionally with Marrow's
AES-256-GCM vault, serves Marrow's full `@eN`/semantic-locator/sanitized/Markdown/tables/`--diff`
surface, and tears down cleanly on `evict`, auto-demotion, or shutdown. When unconfigured,
`--tier 3` returns a clear error and adds zero overhead to Tier 1/2.

**CDP.** `marrowd --cdp-port N` serves full RFC 6455 WebSocket Chrome DevTools Protocol on loopback
(`127.0.0.1`), authenticated by a secret path written to `<socket>.cdp` (`mode 0600`). It supports
HTTP discovery (`/json/version`, `/json/list`, `/json/new`, `/json/close`), `Target` /
`BrowserContext` lifecycle with flattened `sessionId` routing, async push events (`Page`, `Runtime`,
`DOM`, `Network`, `Target`), and `Browser`, `Target`, `Page`, `Runtime`, `DOM` (including
`getBoxModel`), `Input`, `Network`, `Emulation`, `Accessibility`, and `Storage` domains.

## Architecture

- **Sharded worker lanes.** `marrowd` shards profiles across `N` CPU-pinned worker lanes
  (`hash(profile) % N`) with cooperative per-lane async I/O (HTTP, WebSocket, EventSource, and
  iframes multiplexed in one `poll` loop), non-blocking `wait`, and cooperative cancellation. Each
  mounted profile's DOM, JS VM, and Wasm runtime stay thread-local with zero cross-lane lock
  contention.
- **Dirty tracking & batched WAL writer.** Pure read and snapshot operations never re-encrypt or
  touch SQLite. Dirty profile snapshots (cookies, `localStorage`, `sessionStorage`, `IndexedDB`,
  URL) are AES-256-GCM encrypted and group-committed by a dedicated WAL writer (`journal_mode=WAL`,
  `synchronous=NORMAL`) before replying, with explicit flush on eviction and clean shutdown.
- **Pooled HTTP/2 multiplexing.** Concurrent HTTPS requests to the same origin share pooled HTTP/2
  connections with stream multiplexing, flow control, and `GOAWAY`/`RST_STREAM` handling, alongside
  HTTP/1.1 keep-alive connection reuse.
- **Zero-JIT PIC bytecode VM, ES modules, BigInt & WebAssembly.** Script-free pages use a
  zero-allocation VM shell. Scripted pages clone a pre-booted, GC-compacted VM snapshot
  (`BootSnap`) and run on a custom bytecode VM with 2-tier Polymorphic Inline Caches, super-op
  fusions, versioned shape/dictionary caches, an O(1) compiler binding table, arbitrary-precision
  `BigInt` (`BigInt64Array`/`BigUint64Array`), optional resource-limited WebAssembly, and full ES
  Modules (`import`/`export`, live bindings, cycles, top-level `await`, dynamic `import()`,
  `<script type="module">`, and `<script type="importmap">` with parallel graph fetch).
- **Lazy CSS cascade & box layout.** Geometry-only CSS parser/cascade (`<style>` including Shadow
  DOM scoped stylesheets, `@media`, specificity, `!important`, `calc()`) and block/inline/flex/grid/
  positioned box layout cached by `(dom.version, viewport)` — zero CPU/RAM when geometry or
  `--sanitize` is not queried — powering `getBoundingClientRect()`, `offset*`/`client*`,
  `getComputedStyle()`, `elementFromPoint()`, `DOM.getBoxModel`, overlay occlusion checks, and
  prompt-injection visual deception detection.
- **Modern Web APIs.** Shared `ArrayBuffer`-backed `TypedArray`/`DataView`, streaming
  `TextEncoder`/`TextDecoder`, `FormData`/`Blob`/`File` with binary/multipart `fetch()` & `XHR`,
  spec `AbortController`/`AbortSignal`, BoringSSL-backed `crypto.randomUUID()`/`getRandomValues()`,
  `structuredClone`, `ReadableStream`/`WritableStream`/`TransformStream`, `Range`/`Selection`,
  `XPathEvaluator`, `ResizeObserver`/`IntersectionObserver`, `matchMedia`, `requestAnimationFrame`,
  `ShadowRoot` with `<slot>` projection & event composition, `<iframe>` + `postMessage`,
  `WebSocket`, `EventSource`, encrypted `IndexedDB`, and zero-boot-cost lazy `Intl` & DOM extras.

## Marrow says what it is

Its user agent is `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)`,
`navigator.webdriver` is `true`, and its TLS and HTTP/2 settings are its own. It has no browser
impersonation presets, no invented fingerprints, and no harvesting of bot-check clearance cookies.
When a site answers with a bot check, the result has `"challenge": true`. Sites that block automated
browsers will block this one.

## Security

- Cookies, `localStorage`, `sessionStorage`, `IndexedDB`, proxy addresses, and last pages are
  encrypted with AES-256-GCM.
- The vault, socket, CDP file, screenshots, `.marrowtrace` bundles, replay tapes, JSONL outputs,
  and redirected logs are mode `0600`. Core dumps are off.
- Cookie values, `Authorization` headers, `Set-Cookie` tokens (irreversibly hashed to
  `rpl_<16hex>` in traces), password inputs, and proxy credentials are never printed or exposed in
  effects ledgers, error diagnostics, replay tapes, `.marrowtrace` bundles, Prometheus `/metrics`,
  connector logs, CDP cookie reads/network events, or Tier-3 process argv. Snapshots and table
  extracts mask password fields as `"•••"`.
- Declarative session policies (`allow_domains`, `deny_domains`, `domain_methods`,
  `block_private_ips` with literal + DNS SSRF checks, `max_requests_per_action`, and single-use
  `require_approval` tokens) are enforced uniformly across Tier 1, Tier 2 (including `WebSocket`,
  `EventSource`, and iframes), Tier 3 handoffs, and CDP.
- `--sanitize` strips CSS/layout-hidden, color-camouflaged, and bidi/zero-width spoofed text across
  light DOM, Shadow DOM, and iframes on both Tier 2 and Tier 3 without echoing stripped payloads.
- `auth mint` is strictly human-in-the-loop (zero stealth flags, zero fingerprint spoofing, zero
  CAPTCHA solving), enforces strict origin scoping across cookies/`localStorage`/`sessionStorage`/
  `IndexedDB`, restricts `--cdp http://...` discovery to loopback, scrubs OAuth query/fragment
  tokens from `final_url`, preserves user `--user-data-dir` directories, and never kills an
  attached browser.
- Speculative branches and `--dry-run` previews are isolated from SQLite and enforce their
  configured egress firewall (`readonly` / `offline`) across page navigations, `fetch()`, `XHR`,
  `WebSocket`, `EventSource`, direct `fetch` RPCs, and Tier-3 escalation.
- Proxies always receive host names, never resolved IP addresses. A failing proxy returns an error
  and never falls back to a direct connection.
- Pages are held to the same-origin policy, CORS, and `SameSite`. A script or WebAssembly call that
  loops forever or exceeds its memory/depth cap is stopped while the page stays readable.

## Performance (Marrow vs. Lightpanda vs. Headless Chromium)

Reproducible 4-round interleaved benchmark (`bash tools/compare_bench.sh`, full data and
methodology in [`bench/compare/RESULTS.md`](bench/compare/RESULTS.md)) on an idle 8-vCPU Linux
ARM64 VM (7.74 GiB RAM, `Cache-Control: no-store`, 100% DOM outcome verification, zero errors)
comparing Marrow `0.4.0` (`f2fc720`), Lightpanda `1.0.11`, and Headless Chromium
`161.0.8219.4`:

### 50 Concurrent Agents — Linux ARM64 (4-Round Medians)

| Workload | Marrow (MCP) | Marrow (CDP) | Lightpanda `1.0.11` (CDP) | Headless Chromium `161.0.8219.4` (CDP) |
|---|---|---|---|---|
| 1. Static Read (800/800) | 5,364.7/s · p50 8.2 ms · 115.8 MiB PSS | **6,562.8/s** · p50 6.6 ms · **99.6 MiB PSS** | 1,684.2/s · p50 21.9 ms · 143.9 MiB PSS | 345.7/s · p50 144.3 ms · 936.3 MiB PSS (5,363.7 RSS) |
| 2. Form / Cart (600/600) | 2,968.6/s · p50 16.1 ms · 119.0 MiB PSS | **4,080.3/s** · p50 10.9 ms · **100.9 MiB PSS** | 1,514.4/s · p50 27.7 ms · 152.0 MiB PSS | 268.0/s · p50 185.8 ms · 1,214.7 MiB PSS (5,861.6 RSS) |
| 3. Cookies + Storage (600/600) | 3,472.6/s · p50 13.4 ms · 117.3 MiB PSS | **3,711.9/s** · p50 12.5 ms · **100.9 MiB PSS** | 789.0/s · p50 58.1 ms · 153.8 MiB PSS | 159.5/s · p50 311.4 ms · 1,315.5 MiB PSS (5,867.9 RSS) |
| 4. React 100-Item SPA (400/400) | **1,092.7/s** · p50 39.0 ms · 194.7 MiB PSS | **1,133.7/s** · p50 38.0 ms · **172.8 MiB PSS** | 367.0/s · p50 109.3 ms · 232.2 MiB PSS | 178.7/s · p50 277.4 ms · 1,789.2 MiB PSS (6,648.8 RSS) |

### 50 Concurrent Agents — Native Apple M4 (`darwin/arm64`, 4-Round Medians)

Measured natively on **Apple M4** (`Mac16,10` Mac mini, 10 cores, 16 GiB RAM, 16 KiB pages,
macOS 26.5.1, zero Docker/VM, `proc_pid_rusage` `phys_footprint` + `RSS`; `bash tools/m4_bench.sh`,
full report in [`bench/compare/M4_AIR_RESULTS.md`](bench/compare/M4_AIR_RESULTS.md)):

| Workload (N=50) | Marrow Native (MCP) | Marrow Native (CDP) | Lightpanda `1.0.11` macOS (CDP) | Google Chrome `159` Headless (CDP) |
|---|---|---|---|---|
| 1. Static Read (800/800) | **9,238.8/s** · p50 5.0 ms · 162.8 MiB FP | 9,033.5/s · p50 5.2 ms · **110.8 MiB FP** | 3,322.9/s · p50 13.5 ms · 125.5 MiB FP | 58.4/s · p50 663.4 ms · 4,035.6 MiB FP (15,284.8 RSS) |
| 2. Form / Cart (600/600) | 4,736.4/s · p50 10.2 ms · 170.5 MiB FP | **5,549.5/s** · p50 8.4 ms · **120.0 MiB FP** | 2,913.3/s · p50 16.6 ms · 130.2 MiB FP | 28.0/s · p50 736.5 ms · 4,658.8 MiB FP (15,486.1 RSS) |
| 3. Cookies + Storage (600/600) | **4,387.4/s** · p50 10.9 ms · 173.4 MiB FP | 4,363.0/s · p50 10.6 ms · **121.6 MiB FP** | 1,624.7/s · p50 28.7 ms · 131.1 MiB FP | 41.4/s · p50 1,208.1 ms · 4,571.7 MiB FP (15,149.2 RSS) |
| 4. React 100-Item SPA (400/400) | **1,457.8/s** · p50 31.0 ms · 280.8 MiB FP | **1,615.5/s** · p50 28.3 ms · **223.6 MiB FP** | 591.2/s · p50 69.1 ms · 216.7 MiB FP | 51.9/s · p50 963.1 ms · 5,110.6 MiB FP (15,402.0 RSS) |

### Cold Start, Compatibility, Token Efficiency & Native Capabilities

- **Cold start & idle (Linux ARM64 / Apple M4)**: Linux — Marrow MCP `14.7 ms` / `9.7 MiB PSS` ·
  Marrow CDP `20.2 ms` / `15.8 MiB PSS` · Lightpanda `15.3 ms` / `11.2 MiB` · Chromium `35.3 ms` /
  `106.4 MiB PSS` (`256.9 MiB RSS`). Apple M4 — Marrow MCP `11.8 ms` / `11.0 MiB` FP · Marrow CDP
  `16.4 ms` / `10.9 MiB` FP · Lightpanda `13.4 ms` / `7.0 MiB` FP · Chrome `246.1 ms` / `175.4 MiB`
  FP (`658.2 MiB` RSS).
- **8-probe capability matrix & modern web (1-agent Linux ARM64 medians — 8/8 sweep)**: **8/8 PASS**
  on all three engines, with Marrow leading every workload:
  - React 100-Item SPA (1 agent): Marrow **259.1/s** (`3.8 ms`, `21.3 MiB`) vs. Lightpanda 53.8/s (`18.2 ms`, `32.1 MiB`) vs. Chromium 84.8/s (`10.1 ms`, `298.5 MiB`).
  - ESM + `import()`: Marrow **1,227.3/s** (`17.9 MiB`) vs. Lightpanda 569.7/s (`24.0 MiB`) vs. Chromium 161.5/s (`201.4 MiB`).
  - CSS box layout: Marrow **1,610.8/s** (`18.1 MiB`) vs. Lightpanda 692.1/s (`26.0 MiB`) vs. Chromium 206.5/s (`239.2 MiB`).
  - BigInt + 8 Web APIs: Marrow **717.6/s** (`1.4 ms`, `18.9 MiB`) vs. Lightpanda 543.1/s (`1.8 ms`, `36.8 MiB`) vs. Chromium 124.1/s (`5.9 ms`, `307.4 MiB`).
  - WebAssembly + linear memory: Marrow **1,367.9/s** (`0.7 ms`, `18.7 MiB`) vs. Lightpanda 84.4/s (`11.2 ms`, `37.8 MiB`) vs. Chromium 89.1/s (`14.0 ms`, `272.1 MiB`).
- **5-step agent token efficiency** (all 9 modes verified identical final state):
  `marrow-no-snapshot` **6,337 B** (~1,585 tok — **7.2x** vs. Chromium DOM, **49.1x** vs. Chromium
  AX); `marrow-interactive-diff` **8,527 B** (~2,132 tok — **5.4x** vs. DOM, **36.5x** vs. AX);
  Lightpanda DOM 45,868 B / AX 161,460 B; Chromium DOM 45,863 B / AX 311,173 B. Additionally,
  `--format markdown --main-only` cuts article read payloads by 56–58% vs. full a11y JSON/HTML.
- **Marrow native workflows**: `marrow batch` executes 256/256 verified commands in `17.8 ms`
  (**14,390.1 ops/s**, `23.3 MiB` PSS on Linux; **29,561.2 ops/s** / `8.7 ms` on Apple M4) with
  byte-identical offline `--record`/`--replay`; `marrow checkpoint` creates in `3.04 ms`, restores
  in `3.08 ms`, forks 4 parallel speculative branches in `4.82 ms`, and explores all 4 in `18.66 ms`
  with `0/4` mutating `POST`s reaching the server.
- **40-task end-to-end agent eval (live web + WebArena/Mind2Web workflows)**:
  **40/40 PASS** (`30/30` Cohort A deterministic p50 `3.97 ms`, `10/10` Cohort B live public web
  with honest `Marrow/0.1` UA p50 `279.85 ms`, **3.85x** fewer tokens than raw HTML / **4.54x** on
  live web, **1.77x** fewer than full a11y / **2.12x** on live web, **40/40** `.marrowtrace` files
  verified offline with `0` secret leaks). Full report and reproducible traces:
  [`eval/agent-eval/EVAL_REPORT.md`](eval/agent-eval/EVAL_REPORT.md).

### Protocol-Matched 15-Task WebArena Benchmark (CDP-vs-CDP & MCP-vs-MCP)

Reproducible 3-round interleaved protocol-matched benchmark (`bash tools/compare_eval.sh`, full data
in [`eval/agent-eval/COMPARE_REPORT.md`](eval/agent-eval/COMPARE_REPORT.md)) comparing Marrow
`0.4.0` (`f2fc720`), Lightpanda `1.0.11`, and Headless Chromium `161.0.8219.4` on 8-vCPU Linux
ARM64 across BOTH **CDP-vs-CDP** (common 14/15 passing subset; Lightpanda fails `T15` same-origin
iframe with `contentDocument === null`) and **MCP-vs-MCP** (stdio JSON-RPC MCP 2025-06-18 vs.
official `@playwright/mcp 0.0.88`):

| Protocol / Engine Mode | Verified Pass Rate | Wall (ms, med) | Active PSS / RSS (MiB) | Procs | Payload / Est. Tokens | Cost / 1k Suite Runs ($3/1M) |
|---|---:|---:|---:|---:|---:|---:|
| **MCP** Marrow Native Compact (`-i --diff`/`markdown`/`tables`/`act --settled`) | **15/15 (100%)** | **158.78** (15t) | **23.34 / 28.02** | 2 | 70,985 B / **17,752** | **$53.26** |
| **MCP** Marrow Native Default Snapshot | **15/15 (100%)** | **53.51** (15t) | **23.35 / 28.03** | 2 | 133,371 B / 33,347 | $100.04 |
| **MCP** Headless Chromium 161 (`@playwright/mcp 0.0.88`) | **15/15 (100%)** | 21,148.67 (15t) | 327.10 / 673.46 | 8 | 96,552 B / 24,146 | $72.44 |
| **MCP** Lightpanda 1.0.11 (`@playwright/mcp --cdp-endpoint`) | **0/15 (0%)** | 57.01* | 118.41 / 141.91 | 2 | FAIL (`STARTUP session`) | N/A |
| **CDP** Marrow Native DOM / AX (full 15/15) | **15/15 (100%)** | **94.15 / 86.12** | **21.00 / 20.83** PSS | 1 | 31,925 / **82,582** tok | $95.78 / **$247.75** |
| **CDP** Lightpanda 1.0.11 DOM / AX (14/15; `T15` FAIL) | 14/15 (93.3%) | 81.33 / 79.84 (14t) | 31.77 / 32.21 PSS | 1 | 31,290 / 184,915 (14t) | $93.87 / $554.75 |
| **CDP** Headless Chromium 161 DOM / AX (full 15/15) | **15/15 (100%)** | 403.03 / 412.05 | 171.17 / 172.22 PSS | 6 | 31,925 / 368,378 tok | $95.78 / $1,105.13 |

### Real Autonomous Frontier-LLM Agent Benchmark (`claude-sonnet-4-6`, 15 Tasks)

Reproducible end-to-end autonomous LLM evaluation (`bash tools/agent_eval.sh`, full data and
per-task breakdown in [`eval/agent-eval/AGENT_EVAL_REPORT.md`](eval/agent-eval/AGENT_EVAL_REPORT.md))
running real **`claude-sonnet-4-6`** (`--tools ""`, `--strict-mcp-config`, identical system & task
prompts, interleaved order, independent live DOM/IDB + server POST + answer verification after every
task) on Apple M4 (`darwin/arm64`):

| Metric (All 15 Autonomous WebArena-Style Tasks) | Marrow Native MCP (`--profile core`) | Headless Chrome `159` (`@playwright/mcp 0.0.88`) | Marrow Advantage |
|---|---:|---:|---:|
| **Verified Autonomous Pass Rate** | **15/15 (100%)** | **15/15 (100%)** | 100% parity |
| MCP `tools/list` Schema | **5 tools / 2,718 B** | 25 tools / 21,901 B | **8.06x smaller schema** |
| Total LLM Turns / Tool Calls (Errors) | **96 turns / 81 calls** (4 errs) | 115 turns / 100 calls (10 errs) | **1.20x fewer turns** |
| **Real Provider Effective Input Tokens** (`in+cw+cr`) | **410,245** | 927,827 | **2.26x fewer input tok** |
| Real Provider Output Tokens (Total Tokens) | **12,557** (**422,802** total) | 10,992 (938,819 total) | **2.22x fewer total tok** |
| **Exact Provider-Billed USD (15 Tasks, 1h Cached)** | **$0.7174** ($46.75 / 1k warm) | $0.7533 ($50.28 / 1k warm) | **1.05x cheaper** ($353 / 100k saved) |
| **Uncached List-Price USD (`$3/$15`, 15 Tasks)** | **$1.4191** ($94.61 / 1k tasks) | $2.9484 ($196.56 / 1k tasks) | **2.08x cheaper** ($10,195 / 100k saved) |
| Wall-Clock Time (Local Browser + MCP Overhead) | **191.7 s** (**2.80 s** local) | 210.3 s (14.11 s local) | **1.10x faster** (**5.03x** lower overhead) |
| Browser + MCP Memory (Med / Peak `phys_footprint`) | **9.76 / 11.84 MiB** (2 procs) | 321.05 / 352.56 MiB (14 procs) | **32.89x less RAM** (**69.4x** less RSS) |

## Checks

All 53 gates verified green on integrated `main`:

| # | Gate | Command | Last result |
|---|---|---|---|
| 1 | Build & C11 strict | `tools/build.sh` + `cc -std=c11 -Wall -Wextra -Werror` (`-pedantic` on `wasm.c`) | PASS (0 warnings across all 4 `native/*.c`) |
| 2 | Unit tests | `blood test` | 289 of 289 (Linux ARM64 & native macOS Apple Silicon `darwin/arm64`) |
| 3 | Vault | `build/vault_gate 10000` | 10,000 profiles; read p50 14 µs / p95 28 µs, write p50 22 µs / p95 29 µs; mode `0600` |
| 4 | Transport | `tools/net_gate.sh` | 19 of 19 (HTTP/1.1, pooled HTTP/2 mux, TLS, SOCKS5 & HTTP proxies) |
| 5 | DOM and SPA | `tools/dom_gate.sh` | 42 of 42 |
| 6 | Daemon, CLI, MCP | `tools/control_gate.sh` | 75 of 75 (`-i`/`--diff` snapshots, cooperative `wait`, diagnostics) |
| 7 | Web APIs | `tools/webapi_gate.sh` | 13 of 13 (shared typed arrays, FormData/multipart, Abort, Blob, observers, Intl) |
| 8 | ES Modules | `tools/esm_gate.sh` | 11 of 11 (parallel graph, cycles, live bindings, importmap, dynamic `import()`, TLA, CORS) |
| 9 | Real-site gauntlet | `tools/gauntlet_gate.sh` | 28 of 28 (Wiki, HN, GitHub, Next.js, Vue/Svelte/Alpine, HTMX, BigInt fixtures) |
| 10 | Full CDP | `tools/cdp_gate.sh` | 80 of 80 (HTTP discovery, RFC 6455 WS, Target/Session lifecycle, push events, domains) |
| 11 | Opt-in Tier-3 | `tools/tier3_gate.sh` | 61 of 61 (subprocess supervisor, WS client, vault sync, `@eN` masking, `0600` screenshot) |
| 12 | State Effects & Idempotency | `tools/effects_gate.sh` | 49 of 49 (effects ledger, accurate `changed`, idempotency dedup & `-32009` conflict) |
| 13 | Streaming JSONL & Replay | `tools/jsonl_gate.sh` | 21 of 21 (pipelined batch, bounded backpressure RSS, byte-identical replay, 0 `AF_INET`/`AF_INET6`) |
| 14 | Unified Connectors | `tools/connectors_gate.sh` | 61 of 61 (31-tool MCP 2025-06-18, Recodeing manifest parity, real `playwright-core` & `puppeteer-core`) |
| 15 | Checkpointing & Speculative | `tools/checkpoint_gate.sh` | 71 of 71 (live restore incl. IDB, 4-lane parallel fork `290 ms`, `22 MB` RSS, mutation firewall, vault isolation) |
| 16 | WebAssembly (+ SIMD128) | `tools/wasm_gate.sh` | 56 of 56 (`idle_rss_mb: 16.83`, `gc_rss_delta_mb: 2.24`, OOB/fuel/depth bounds, `--no-wasm`) |
| 17 | Scale | `tools/scale_gate.sh` | **235.3 MB peak RSS** (236.1 MB sampled `< 260 MB`), 20.8 MB idle, `-5,070 KB` delta, 11 threads, 0 errors |
| 18 | JavaScript (Test262 core & ES2025) | `tools/t262_core.sh TEST262_DIR` & `tools/t262max_gate.sh` | **100.00% Core** (`34,250/34,250`), **100.00% Expanded ES2025** (`35,844/35,844`), `0` fail, `0` crashes |
| 19 | HTML parsing (html5lib) | `build/htmltests OUT FILES` | **3,549 of 3,549 (100.00%)** verified live against `html5lib-tests` `tree-construction/*.dat` @ `9329e64` |
| 20 | 50-agent MCP & CDP stress | `bash tools/compare_bench.sh` & `bash tools/m4_bench.sh` (`N=50`, 4 rounds) | 2,400/2,400 verified; Linux React **1,133.7/s @ 172.8 MiB PSS** (CDP) & **1,092.7/s @ 194.7 MiB** (MCP); Apple M4 React **1,615.5/s** (CDP) & **1,457.8/s** (MCP) |
| 21 | Zero-JIT VM Opt & PICs | `tools/vmopt_gate.sh` | PASS (138/138 `marrow.js`, `mono_1M: 26 ms`, `poly4_1M: 24 ms`, `typed_512k: 14 ms`, `bigint_250k: 16 ms`, `snap_clone: 219 µs`) |
| 22 | Web Compatibility | `tools/webcompat_gate.sh` | 117 of 117 (iframes, Shadow DOM slots/events, in-page WS & SSE, encrypted IndexedDB, offline corpus) |
| 23 | Guardian Security & Dry-Run | `tools/guardian_gate.sh` | 36 of 36 (prompt-injection sanitizer, declarative policy `-32016`/`-32017` + SSRF DNS, `--dry-run`/`preview`) |
| 24 | Auto-Escalation & Demotion | `tools/escalate_gate.sh` | 52 of 52 (`real_chromium: true`, WebGL/canvas/PDF/challenge/visual escalation, auto-demotion, policy/speculative guards) |
| 25 | Agent Ergonomics & Ops | `tools/agentops_gate.sh` | 34 of 34 (semantic locators, Markdown/tables, `.marrowtrace` offline replay/fork, loopback `/metrics` + `/healthz`, `release.sh`) |
| 26 | Tier-3 Security & Parity | `tools/t3parity_gate.sh` | 57 of 57 (`real_chromium: true`, 18-vector Tier-3 `--sanitize`, semantic locators, Markdown/tables, cross-tier `--diff`, depth>4 `nested_iframe` & opaque `module_iframe` escalation) |
| 27 | Honest Auth Mint | `tools/authmint_gate.sh` | 36 of 36 (`real_chromium: true`, attach `--cdp` & managed `--bin`/`--headed`/`--user-data-dir`, 4-store origin-scoped vault import, Tier-2 demotion, restart survival, 0 leaks) |
| 28 | 40-Task Eval Bundle (Offline) | `tools/eval_bundle.sh --verify-offline` | 282 of 282 (40/40 live PASS in [`EVAL_REPORT.md`](eval/agent-eval/EVAL_REPORT.md), 40/40 offline `trace inspect` valid, 40/40 zero-network `trace replay` OK, 869.7 KB, 0 secret leaks) |
| 29 | Onboarding & Progressive MCP | `tools/onboarding_gate.sh` | 27 of 27 (`marrow doctor` read-only/0 leaks/`mode_ok`, MCP `core` -89.66% / `standard` -51.25% + `marrow://tools/catalog`, `docs/install.sh` live tarball + fail-closed SHA-256 tamper) |
| 30 | Swarm Ops & Durable State | `tools/swarmops_gate.sh` | 29 of 29 (16-way atomic lease race & `-32018` fencing, 1-to-10 auth fan-out `7 ms` / 0 escaped POSTs / `discard-all`, `SIGKILL` durable AES-256-GCM checkpoints & idempotency, 0 plaintext secrets) |
| 31 | Native SDKs (JS & Python) | `tools/sdk_gate.sh` | 115 of 115 (`@marrow/sdk` 54/54 + `marrow-browser` sync+async 61/61, 0 skipped, 0 runtime deps, 16-way 1-socket mux, live `doctor`/leases/fan-out/durable restart, OpenAI/Anthropic/Vercel tools) |
| 32 | 1,000-Step Marathon | `tools/marathon_gate.sh` | 1,000 of 1,000 verified (`2,415.5 steps/s`, `+0.09 MiB` PSS drift, `18.28 MiB` peak PSS, `0` FD/thread leaks, `0` errors) |
| 33 | 64×10 Swarm Capacity | `tools/swarm_capacity_gate.sh` | 640 of 640 (`64/64` barrier × 10 waves, `0` cross-profile leaks, `110.81 MiB` peak PSS, `0` FD/thread leaks) |
| 34 | Startup, Footprint & Clone Budgets | `tools/budget_gate.sh` | PASS (`marrow --version` `1.29 ms`, `doctor` `1.55 ms`, cold boot `14.11 ms`, idle `13.53 MiB` PSS, stripped `3.32`/`8.50 MiB`, `snap_clone` `223 µs`) |
| 35 | Open-Web Expansion & SIMD128 | `tools/openweb_gate.sh` | 20 of 20 (Wasm SIMD128, cooperative Web Workers + firewalls, depth-4 nested & module iframes, `<dialog>` + Popover API, real-audit Web APIs; see 100-site [`docs/web_audit.md`](docs/web_audit.md)) |
| 36 | Cluster TLS/mTLS & Portable Profiles | `tools/cluster_gate.sh` | 31 of 31 (fail-closed BoringSSL TLS/mTLS + constant-time Bearer, HTTP/1.1 `/rpc` framing, CLI/JS/Python remote mux, Pod A -> Pod B cross-master-key AES-256-GCM `.marrowprofile` hydration, tamper/symlink/env-oracle fail-closed, 0 leaks) |
| 37 | Multi-Arch Distro & OCI Container | `tools/distro_gate.sh` | 10 of 10 (`release.yml` 6 jobs & 25 pinned refs, `@marrow/sdk` & `@marrow/connectors` `npm pack`, `marrow-browser` PEP 639 sdist, live non-root `--read-only` distroless OCI container `17.64 MiB` compressed) |
| 38 | Ecosystem Starters & 3-Engine Eval | `tools/ecosystem_gate.sh` + `tools/compare_eval.sh` | 5 of 5 framework starters PASS (Claude Code MCP, Vercel AI SDK, OpenAI Agents Py+JS, LangGraph `SIGKILL` recovery, `fx` CLI) + 15/15 WebArena benchmark ([`COMPARE_REPORT.md`](eval/agent-eval/COMPARE_REPORT.md)) |
| 39 | Adaptive Heap, Deadlines & Pure-Blood Brotli | `tools/heapnet_gate.sh` | 30 of 30 (45 MiB SPA `17 ms` under 96 MiB adaptive ceiling, 26-tab scale-down to 32 MiB, 30 s stalled subresource `< 8.1 s`, Sentry re-entrancy `2 ms`, H1+H2 RFC 7932 `br` q0..q11 + static dict + 34 MiB bomb/corrupt/loop rejection) |
| 40 | React 18/19 SSR Hydration Fidelity | `tools/hydration_gate.sh` | 21 of 21 (real React 18.3.1 `hydrateRoot`, 0 `#418`/`#423` errors, in-place DOM reuse, Suspense/text comments, SVG/MathML namespaces, inert `<template>` + clone script exec, `TreeWalker`/`NodeIterator`, WHATWG `'_'` tag validation, raw `<noscript>`, interactive clicks) |
| 41 | Custom Elements v1, CSSOM & Platform APIs | `tools/customelem_gate.sh` | 21 of 21 (PCEN + shadow-including upgrade/lifecycle, `attachInternals()`/`:state()`/FormData/ARIA, `CSSStyleSheet`/`adoptedStyleSheets` + `:host` + `--sanitize`, writable `Element.part`, `CSS.supports`/`escape`, `URLPattern`, `CompressionStream`/`DecompressionStream`, `scheduler`, `PerformanceObserver`, checkpoint isolation) |
| 42 | Pure-Blood JS Engine Mastery | `tools/jsengine_gate.sh` | PASS (138/138 `marrow.js` suites + live `marrowd` circular ESM, 1200+ frame recursion/trampoline + `RangeError`, strict `ArraySetLength`/sparse, `WeakRef`/`FinalizationRegistry`, ES2025 `Set`/`groupBy`/`Promise.try`/`fromAsync`, RegExp `/d`/`/v`/dup-groups, `Symbol.*`, direct `eval`) |
| 43 | Chromium Conformance & `pkg/verify` | `tools/verify_gate.sh quick\|full` | PASS (Blood `pkg/verify` `test_only: true`, zero verifier leakage in release binaries, live Chromium parity, 10/10 mutants killed, 15/15 tamper checks) |
| 44 | Native macOS Apple Silicon | `tools/darwin_gate.sh` | 30 of 30 native `darwin/arm64` checks (`Mach-O arm64`, BoringSSL H2 + `/etc/ssl/cert.pem`, `kqueue` Tier-3 `SIGKILL` watchdog, `0` FD leaks) |
| 45 | Open-Web H2/Canvas/WebAPI Burn-Down | `tools/sitezero_gate.sh` | PASS (RFC 7541 `SETTINGS_HEADER_TABLE_SIZE=0`, idempotent GET/HEAD retry, headless Canvas 2D metrics, O(1) `HTMLStyleElement.sheet`, WebAPI globals) |
| 46 | Test262 100.00% Core & ES2025 | `tools/t262max_gate.sh` | PASS (**34,250/34,250** Core, **35,844/35,844** Expanded ES2025, TypedArray hardening, Unicode 17.0.0 `.rodata`) |
| 47 | CoW Sessions, Shared Cache & Rate-Limiter | `tools/cowcache_gate.sh` | PASS (95% public asset hits, 92.7% JS unit hits, 40 bypassed private, 0.45 µs/worker, `0600`) |
| 48 | Quiescence & Network-First API Observer | `tools/quiesce_gate.sh` | 32 of 32 (`act --settled`, `api_subscribe`/`api_drain`/`api_clear`, secret redaction) |
| 49 | Swarm Egress Firewall & Taint Wrap | `tools/firewall_gate.sh` | 65 of 65 (`evilConns=0`, transactional dry-run/idempotency, `--taint-wrap`, 31 MCP tools) |
| 50 | Stage-3 Platform (Iframes, IDB, Workers) | `tools/platform_gate.sh` | 73 of 73 (nested/cross-origin iframes, encrypted IDB + `BroadcastChannel`, firewall-enforced Web Workers, `evilConns=0`) |
| 51 | Tier-2 Visual SoM & Occlusion | `tools/visual_gate.sh` | 15 of 15 (CSS Flex/Grid occlusion, Canvas framebuffer, SVG `~2.0 ms` / PNG `~3.4–3.8 ms`, `visual` MCP tool, 0 Tier-3 escalations) |
| 52 | Multi-Agent Causal Swarm Trace Hub | `tools/tracehub_gate.sh` | 39 of 39 (5-worker causal DAG merge, SHA-256 verifier, 36 secrets redacted, offline HTML inspector) |
| 53 | Real Autonomous Frontier-LLM Eval | `tools/agent_eval.sh` | 15 of 15 PASS on `claude-sonnet-4-6` (**2.26x** fewer input tokens, **2.08x** lower uncached USD, **32.9x** less RAM vs Chrome `@playwright/mcp`; [`AGENT_EVAL_REPORT.md`](eval/agent-eval/AGENT_EVAL_REPORT.md)) |

`test262` percentages leave out tests for features Marrow does not have. The list is `UNSUPPORTED` in
`bench/test262.blood`.

## Known gaps

- **Pixel rendering & media.** Tier 1/2 have no pixel painting, font rasterization, WebGL, video
  codecs, `<canvas>` rendering, or screenshots — use opt-in `--tier 3` or `--auto-escalate` when a
  page requires visual rendering or PNG capture. Note: `chrome-headless-shell` does not bundle
  PDFium for top-level `application/pdf` responses (full Chrome/Chromium renders inline; embedded
  `<object>`/`<embed>` PDFs work in `chrome-headless-shell`). On Ubuntu 24.04 AppArmor hosts, set
  `MARROW_TIER3_NO_SANDBOX=1` if Chromium's user-namespace sandbox is blocked by the host kernel.
- **Iframes, WebSocket, Tier-3 & Auth Mint edges.** Tier-2 iframes natively support recursive
  same-origin nested frames up to `MAX_FRAME_DEPTH=4` (`MAX_FRAMES=64`, `MAX_SUB_DOMS=64`) and
  same-origin child `<script type="module">` execution; nesting deeper than 4, nested frames inside
  cross-origin frames, and cross-origin/opaque-sandbox `<script type="module">` iframes
  auto-escalate cleanly to Tier 3 (`nested_iframe` / `module_iframe`) when configured (or emit
  `escalation_suggested` when unconfigured). Tier-3 CDP-side traversal pierces open `ShadowRoot`s
  and recursive same-origin `<iframe>`s, while respecting browser Same-Origin Policy and closed
  `ShadowRoot` encapsulation. In `auth mint`, `IndexedDB` is extracted from the final active
  authenticated origin (secondary origins in `--origins` extract strictly scoped cookies plus
  best-effort `DOMStorage`), and `--cdp http://...` `/json/version` discovery is loopback-only.
  In-page `WebSocket` implements RFC 6455 without `permessage-deflate`.
- **Sanitizer & SSRF boundaries.** `--sanitize` skips color-camouflage checks on elements with
  `background-image` to prevent false positives on styled buttons/cards. SSRF DNS resolution checks
  for `block_private_ips` apply to direct connections (`socks5h://` proxies resolve hostnames on the
  proxy side by design).
- **WebAssembly post-MVP proposals.** Marrow's optional Wasm runtime implements Core 1.0 +
  sign-extension, non-trapping float-to-int, bulk memory, multi-value, reference types, Fixed-Width
  SIMD128 (`v128` / `0xFD`), and the JS / Streaming APIs under fuel/memory/depth bounds, and
  intentionally omits threads/atomics, WasmGC, exception handling, tail calls, memory64, and JIT
  compilation. See [`docs/wasm.md`](docs/wasm.md).
- **Zero-JIT bytecode VM trade-off.** Marrow's zero-JIT Blood/C11 VM with 2-tier PICs outperforms
  V8-based engines on all 8 web/agent benchmark workloads at much lower memory footprint, while
  heavy pure-CPU JS compute loops (tens of millions of tight arithmetic iterations) still favor
  native JIT compilers.
- **Engine, parser & platform edges.** Test262 Core passes **100.00%** (`34,250/34,250`) and
  Expanded ES2025 passes **100.00%** (`35,844/35,844`, `0` fail); html5lib tree-construction passes
  **100.00%** (`3,549/3,549`). Cooperative Tier-2 Web Workers run per-lane (`MAX_WORKERS=8`, no
  `SharedWorker`/`ServiceWorker`). Runs natively on Linux (`x86_64`/`aarch64`) and macOS Apple
  Silicon (`darwin/arm64`); Intel Macs use the `linux/amd64` OCI container (see
  [`docs/platforms.md`](docs/platforms.md)).
- **Checkpoint boundaries.** Checkpoints capture resting tabs at safe points; live OS sockets
  (including active `WebSocket`/`EventSource` connections) and in-flight network requests are
  intentionally not serialized across checkpoints (and are cancelled cleanly on restore).
- **CDP cookie redaction.** `Network.getCookies` and `Storage.getCookies` return full cookie
  metadata with `value: ""` and `redacted: true` so plaintext cookie secrets stay sealed in the
  AES-256-GCM vault.
- **Memory eviction.** 50 heavy pages can exceed 500 MB (e.g., react.dev alone takes ~46 MB). Above
  `--max-rss-mb` (450 by default), idle vaulted tabs are saved and unmounted, and reload on next
  use, which drops non-persisted in-memory JS state unless explicitly checkpointed.

## Layout

`assets/` logo · `Dockerfile` multi-arch distroless OCI container · `skills/marrow/SKILL.md` agent
skill · `examples/` 5 verified framework starter kits (`README.md`) · `vault/` encrypted profiles,
cookies, IndexedDB, durable checkpoints, durable idempotency, and AES-256-GCM portable bundles
(`portable.blood`) · `net/` HTTP/1.1, multiplexed HTTP/2, TLS, proxies, pure-Blood RFC 7932 Brotli
(`brotli.blood`, `brotli_dict.blood`), WebSocket (`ws.blood`), EventSource (`sse.blood`), and
offline replay tape · `js/` zero-JIT PIC bytecode VM (`ic.blood`), circular ESM (`module.blood`),
`WeakRef`/`FinalizationRegistry`, ES2025 built-ins, `BigInt`, and WebAssembly (+ SIMD128) bridge ·
`dom/` 100%-html5lib HTML parser, DOM, Custom Elements v1 & `ElementInternals`
(`custom_elements.blood`), Constructable CSSOM (`cssom.blood`), WHATWG `URLPattern`
(`url_pattern.blood`), depth-4 nested & module iframes (`iframe.blood`), cooperative per-lane Web
Workers (`worker_api.blood`), Shadow DOM, `<dialog>` & Popover API, IndexedDB (`idb.js`), lazy CSS
layout, prompt-injection sanitizer (`sanitize.blood`), semantic locators (`locator.blood`),
Markdown/tables (`markdown.blood`), state effects, live & durable checkpointing, and snapshots ·
`daemon/` sharded `marrowd` with adaptive per-tab JS heap ceiling (`--max-tab-heap-mb`), fail-closed
TLS/mTLS + Bearer RPC reactor (`reactor.blood`), atomic profile leases (`lease.blood`), session
policy engine (`policy.blood`), auto-escalation (`escalate.blood`), loopback Prometheus metrics
(`metrics.blood`), full CDP, opt-in Tier-3 adapter (`heavy.blood`, `heavy_parity.blood`), and
human-interactive `auth mint` (`auth.blood`) · `cli/` CLI client (Unix + remote TLS), read-only
`doctor.blood`, streaming JSONL batch, `.marrowtrace` flight recorder & multi-agent causal hub
(`trace.blood`, `swarm_trace.blood`), and 31-tool unified progressive connector core (MCP, Recodeing,
CDP) · `connectors/` Recodeing manifest and Playwright/Puppeteer drop-in adapters · `sdk/js/`
zero-dep `@marrow/sdk` (TypeScript/JS) · `sdk/python/` zero-dep `marrow-browser` (Python sync +
async) · `native/` C11 bindings, Wasm + SIMD128 interpreter (`wasm.c`), BoringSSL TLS/mTLS
(`net.c`), and Tier-3 supervisor · `docs/` `install.sh`, `llms.txt`, `llms-full.txt`, `wasm.md`,
`platforms.md`, `web_audit.md` (100 sites), and landing page · `.github/workflows/` `ci.yml` &
multi-arch `release.yml` · `eval/agent-eval/` 40-task reproducible live + `.marrowtrace` eval bundle
(`EVAL_REPORT.md`), 3-engine protocol-matched WebArena benchmark (`COMPARE_REPORT.md`), & real
autonomous `claude-sonnet-4-6` eval (`AGENT_EVAL_REPORT.md`) · `bench/` & `bench/compare/`
reproducible Linux ARM64 (`RESULTS.md`) & Apple M4 (`M4_AIR_RESULTS.md`) benchmarks · `tools/` 53
verification gates, 100-site `web_audit.mjs`, `compare_eval.sh`, `agent_eval.sh`, `m4_bench.sh` &
`release.sh`.
`js/lib_*.blood` and `dom/bridge.blood` are generated from `tools/gen/*.spec`, and
`dom/prelude.blood` / `dom/intl.blood` / `dom/extras.blood` / `dom/idb.blood` / `dom/platform.blood`
from `dom/*.js` via `tools/embed.sh`.

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) for full terms and
[SECURITY.md](SECURITY.md) for vulnerability reporting and security boundaries.
