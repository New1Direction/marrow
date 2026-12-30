<h1 align="center">
  <img src="assets/marrow-banner.webp" alt="Marrow" width="100%" />
</h1>

<p align="center">
  A headless browser built for AI agents and high-concurrency swarms, written in <a href="https://github.com/anomalyco/blood">Blood</a> &amp; C11. Marrow keeps 10,000 encrypted browser profiles in one vault, executes modern SPAs natively with zero Chromium in Tier 1 and Tier 2, and escalates to an opt-in Tier-3 browser only when full pixel rendering is required.
</p>

<p align="center">
  <strong>Pure Blood + C11</strong> · <strong>Linux x86_64/arm64 &amp; macOS Apple Silicon</strong> · <strong>100% Tested Test262 ES2025</strong> · <strong>100% html5lib</strong> · <strong>Zero Chromium in Tier 1/2</strong>
</p>

---

## Install

**1. Prebuilt binaries** (Linux `x86_64`/`aarch64` & macOS Apple Silicon `darwin/arm64`, fail-closed SHA-256 verification + read-only `marrow doctor`):

```sh
curl -fsSL https://new1direction.github.io/marrow/install.sh | bash
```

**2. Distroless multi-arch OCI container** (~17 MiB compressed, `linux/amd64` + `linux/arm64`, non-root `10001:10001`, `--read-only` rootfs):

```sh
docker run -d --name marrowd --read-only \
  --tmpfs /run/marrow:uid=10001,gid=10001,mode=0700 \
  -v marrow-vault:/var/lib/marrow \
  -e MARROW_MASTER_KEY="replace-with-strong-random-key-32-chars" \
  ghcr.io/new1direction/marrow:latest
```

**3. Zero-dependency native SDKs & connectors:** TypeScript/JS [`@marrow/sdk`](sdk/js/README.md) (Node.js 20+ ESM), Python [`marrow-browser`](sdk/python/README.md) (sync + `asyncio`, Python 3.10+), drop-in [MCP / Recodeing / Playwright / Puppeteer connectors](connectors/README.md), and 5 verified framework starters in [`examples/`](examples/README.md).

## Quickstart

```sh
export MARROW_MASTER_KEY='at-least-16-characters-stored-safely'
marrowd &
marrow doctor --json
marrow profile create --count 10
marrow open p1 https://example.com -i --sanitize
marrow preview p1 click 'role=button[name="Checkout"]'
marrow act p1 click 'role=button[name="Checkout"]' --settled --diff --idempotency-key step-1
marrow open p1 https://example.com/docs --format markdown --main-only
marrow mcp --profile core   # 5-tool MCP 2025-06-18 server (-91.5% schema) + on-demand 31-tool catalog
```

```js
// TypeScript / JavaScript (@marrow/sdk — zero runtime deps, lazy daemon startup)
import { createMarrow } from '@marrow/sdk';

const marrow = createMarrow();
try {
  await marrow.createProfiles(1);
  const page = await marrow.session('p1').open('https://example.com', {
    format: 'markdown', mainOnly: true, sanitize: true,
  });
  console.log(page.markdown);
} finally {
  await marrow.close();
}
```

```python
# Python (marrow-browser — zero runtime deps, sync + AsyncMarrow)
from marrow_browser import Marrow

with Marrow() as m:
    m.create_profiles(1)
    page = m.session("p1").open("https://example.com", format="markdown", main_only=True, sanitize=True)
    print(page["markdown"])
```

## Why AI Agents & Swarms Pick Marrow

### 1. Built for Agent Swarms

<p align="center">
  <img src="assets/agent-swarms.webp" alt="Agent Swarms — Marrow agents working in parallel at browser terminals" width="600" />
</p>

- **10,000 encrypted `0600` profiles** in one SQLite WAL vault (`vault.db`), mounted only while in use (zero-write clean reads).
- **Copy-on-Write auth forking (`0.45 µs`/worker)** via `marrow session freeze|fork` with scoped HTTP verbs and origins.
- **Shared public asset & compiled-JS `Unit` caches** (RFC 9111 SSRF-checked: `95%` asset hits, `92.7%` JS unit hits, `0` private leaks).

### 2. Token & Action Reliability
- **Low-token reading & atomic actions:** `-i --diff` snapshots, zero-JS `--format markdown --main-only`, `--format tables`, and atomic `act --steps` batching (`1..64` sequential actions in one RPC) cut prompt and output tokens dramatically.
- **Deterministic settling & APIs:** `act --settled` waits natively for network/timer/microtask/DOM quiescence without `sleep` polling; `observe api` streams secret-redacted JSON API traffic directly to agents.
- **Guarded actions, anti-stuck & visual grounding:** live DOM-verified `snap-ref:` staleness guards, semantic locators piercing Shadow DOM & iframes, CSS Flex/Grid occlusion checks (`--check-occlusion` / `--force`), auto-scroll, native popups/dialogs/downloads (`marrow tab`, `marrow dialog`, `--download-dir`), `contenteditable`, ARIA comboboxes, HTML5 validation diagnostics, and `<4 ms` zero-Chromium Tier-2 Visual Set-of-Marks SVG/PNG capture (`marrow visual`).
- **Adaptive Toolsmith & Saved Flows (`open --auto-adapt`, `marrow tool`, `marrow flow`):** probes bounded same-origin public feeds/APIs with leaf-path relevance verification (`0` wrong-page leaks) and shares encrypted declarative `GET`/`HEAD` tools (`marrow://tools/registry`) plus parameterized `login`/`search`/`checkout` workflows (`marrow://flows/registry`, `secret_env`-only, mandatory checkout `--approve` + durable `--idempotency-key`).

<p align="center">
  <img src="assets/checkpoint-replay.webp" alt="Checkpoint &amp; Replay — one checkpoint branches into three timelines" width="600" />
</p>

- **Swarm coordination & durability:** atomic 128-bit fencing leases (`-32018`), 1-to-32 speculative lane forks, `SIGKILL`-safe AES-256-GCM durable checkpoints & idempotency, streaming JSONL batch, fail-closed TLS/mTLS remote RPC, and portable `.marrowprofile` bundles.
- **Offline multi-agent debugging:** `.marrowtrace` causal DAG merger, SHA-256 tamper verifier, byte-identical offline replay (`0` sockets), and self-contained HTML/SVG inspector.

### 3. Defense-in-Depth Security
- **Encrypted & redacted by default:** AES-256-GCM at rest (`0600` vault, sockets, traces, bundles) plus a high-confidence secret redactor across snapshots, Markdown, tables, visual renders, API streams, traces, and logs.
- **Prompt-injection & egress defenses:** `--sanitize` strips CSS/layout-hidden, camouflaged, and bidi-spoofed payloads across Tier 2 & Tier 3; `--taint-wrap` adds cryptographic untrusted boundaries; fail-closed Swarm Egress Firewall (`evilConns=0`) and transactional `preview` / `--dry-run` gate risky mutations.
- **Honest authentication & identity:** human-in-the-loop `marrow auth mint` ("Mint Once, Vault Forever") imports origin-scoped sessions and demotes immediately to zero-Chromium Tier 2; boringly honest `Marrow/0.1` UA (`navigator.webdriver === true`, `"challenge": true`, zero stealth or CAPTCHA bypasses).

### 4. Spec-Grade Engine & Native Speed
- **100% of Tested Test262 Core (`34,250/34,250`; `3,665` unsupported skipped) & Expanded ES2025 (`35,844/35,844`; `2,071` unsupported skipped — `UNSUPPORTED` in [`bench/test262.blood`](bench/test262.blood))** on a zero-JIT 2-tier PIC bytecode VM with Unicode 17.0.0 `.rodata` tables, circular ESM, `WeakRef`/`FinalizationRegistry`, and `BigInt`.
- **100.00% `html5lib` (`3,549/3,549`) & modern platform APIs:** exact React 18/19 SSR hydration, nested & cross-origin iframes, Custom Elements v1 + Constructable CSSOM, encrypted `IndexedDB` + `BroadcastChannel`, cooperative Web Workers, and Wasm + Fixed-Width SIMD128.
- **Pure-Blood transport, 250-site honest-UA audit & continuous verification:** pure-Blood RFC 7932 Brotli (`br`), pooled HTTP/2, authenticated HTTPS/SOCKS5 proxies, adaptive per-tab JS heap, `246/250` public sites opened (`0` crashes, `173/221 = 78.3%` clean 2xx; [`docs/web_audit.md`](docs/web_audit.md)), `20/20` live multi-step public-site operating workflows ([`docs/web_operate.md`](docs/web_operate.md)), and live pinned-Chromium conformance via Blood `pkg/verify` (`tools/verify_gate.sh`).

## Headline Benchmarks

### 50-Agent Head-to-Head (4-Round Medians)

Measured on the `v0.5.0` engine (`f2fc720`) with `Cache-Control: no-store`, 100% DOM outcome verification, and full process-tree memory (`PSS` on 8-vCPU Linux ARM64 in [`RESULTS.md`](bench/compare/RESULTS.md); `phys_footprint` natively on 10-core Apple M4 `darwin/arm64` in [`M4_AIR_RESULTS.md`](bench/compare/M4_AIR_RESULTS.md)):

| Platform & Workload (`N=50`) | Marrow (CDP) | Marrow (MCP) | Lightpanda `1.0.11` (CDP) | Headless Chromium / Chrome (CDP) |
|---|---|---|---|---|
| Linux · Static Read (800/800) | **6,562.8/s** · 99.6 MiB | 5,364.7/s · 115.8 MiB | 1,684.2/s · 143.9 MiB | 345.7/s · 936.3 MiB PSS |
| Linux · Form / Cart (600/600) | **4,080.3/s** · 100.9 MiB | 2,968.6/s · 119.0 MiB | 1,514.4/s · 152.0 MiB | 268.0/s · 1,214.7 MiB PSS |
| Linux · Cookies + Storage (600/600) | **3,711.9/s** · 100.9 MiB | 3,472.6/s · 117.3 MiB | 789.0/s · 153.8 MiB | 159.5/s · 1,315.5 MiB PSS |
| Linux · React 100-Item SPA (400/400) | **1,133.7/s · 172.8 MiB** | **1,092.7/s · 194.7 MiB** | 367.0/s · 232.2 MiB | 178.7/s · 1,789.2 MiB PSS |
| Apple M4 · Static Read (800/800) | 9,033.5/s · **110.8 MiB** | **9,238.8/s** · 162.8 MiB | 3,322.9/s · 125.5 MiB | 58.4/s · 4,035.6 MiB FP |
| Apple M4 · React 100-Item SPA (400/400) | **1,615.5/s · 223.6 MiB** | **1,457.8/s** · 280.8 MiB | 591.2/s · 216.7 MiB | 51.9/s · 5,110.6 MiB FP |

### Real Autonomous `claude-sonnet-5-6` Evals, Real-Site Swarm & 1,000-Task Gauntlet

End-to-end autonomous frontier-LLM head-to-head on unified `a02ea7f` ([`AGENT_EVAL_REPORT.md`](eval/agent-eval/AGENT_EVAL_REPORT.md), identical prompts, `--strict-mcp-config`, independent live DOM/IDB/server verification): Marrow beats Chrome on **every metric** — **3.20× fewer input tokens** (`211k` vs `677k`), **1.15× fewer output tokens** (`6,980` vs `8,035`), **1.53× lower cached USD** (`$0.2515` vs `$0.3846`), **2.91× lower uncached USD** (`$0.4926` vs `$1.4336`), **1.26× faster wall time** (`92.3` vs `116.2 s`), and **26.4× less RAM** (`11.1` vs `293.8 MiB`).

| Metric (15 Autonomous WebArena-Style Tasks) | Marrow Native MCP (`--profile core`) | Headless Chrome `159` (`@playwright/mcp 0.0.88`) | Marrow Advantage |
|---|---:|---:|---:|
| Verified Autonomous Pass Rate | **15/15 (100%)** | **15/15 (100%)** | 100% parity |
| MCP `tools/list` Schema | **5 tools / 2,839 B** | 25 tools / 21,901 B | **7.71× smaller schema** |
| LLM Turns / Tool Calls (Errors) | **69 / 54** (1 err) | 102 / 87 (0 errs) | **1.48× fewer turns** |
| Real Effective Input / Output Tokens | **211,395** / **6,980** | 676,643 / 8,035 | **3.20× in · 1.15× out** |
| Uncached API List-Price USD (`$2/$10`) | **$0.4926** | $1.4336 | **2.91× lower uncached** |
| Provider-Billed USD (1h Prompt Caching) | **$0.2515** | $0.3846 | **1.53× (34.6%) cheaper** |
| Local Browser + MCP Overhead (Total Wall) | **4.10 s** (**92.3 s**) | 28.01 s (116.2 s) | **6.83× overhead · 1.26× wall** |
| Browser + MCP Memory (Med / Peak FP) | **11.13 / 13.75 MiB** (2 procs) | 293.83 / 360.59 MiB (14 procs) | **26.40× less RAM** |

- **1,000-Task Reliability Gauntlet** ([`RELIABILITY_1000_REPORT.md`](eval/reliability-1000/RELIABILITY_1000_REPORT.md)): **1,000/1,000 (100%)** across 12 hostile classes (`63.98 tasks/s`, `18.29 ms` p50, `fd_delta=0`, `thread_delta=0`, `36/36` wrong-page traps blocked with `0` leaks, positive-control attack proofs: egress `7 reqs / 2,059 B -> 0/0` & prompt-injection `9 raw hits -> 0 leaks`).
- **Real-Site 100-Agent Learning Curve ("Agent #100 vs #1")** ([`TOOLSMITH_100_REPORT.md`](eval/toolsmith-100/TOOLSMITH_100_REPORT.md)): **600/600 (100%)** across 100 isolated profiles on 6 live public sites under honest `Marrow/0.1` UA — Agent #1 `1,838 ms / 7 probes` -> Agents #2..100 **`346 ms` p50 / `0` probes** (**5.31× faster, -99.4% discovery probes**), `20/20` live negative wrong-page traps blocked, `0` cookie leaks, `20.5 MiB` swarm peak FP.
- **Live `claude-sonnet-5-6` Real-Site Cost-Per-Completed-Task** ([`REAL_SITE_SWARM_REPORT.md`](eval/agent-eval/REAL_SITE_SWARM_REPORT.md)): **10/10 (100%)** real public domains (unseen parameterized targets, all attempts counted) — Warm Shared Toolsmith + Saved Flows cut cost to **`$0.0149/task`** cached vs `$0.0218` Cold (**1.46× cheaper**), `$0.0230` vs `$0.0267` uncached, `20t/10c` vs `24t/14c`, `37.5 s` vs `52.9 s`, and `33.9` vs `84.7 MiB` med FP.
- **20-Site Live Operating Suite & 30-Task Reliability Eval**: **20/20 (100%)** multi-step real-site workflows ([`docs/web_operate.md`](docs/web_operate.md), `73/73` steps, `0` crashes) + **30/30 (100%)** `claude-sonnet-5-6` hostile SPA & live-web eval ([`RELIABILITY_EVAL_REPORT.md`](eval/agent-eval/RELIABILITY_EVAL_REPORT.md), `$0.0229/task`, `0` tool errors).

Full benchmark index & reproduce commands: [`docs/benchmarks.md`](docs/benchmarks.md) · 15-task protocol-matched MCP/CDP: [`COMPARE_REPORT.md`](eval/agent-eval/COMPARE_REPORT.md) · 40-task offline-verified bundle: [`EVAL_REPORT.md`](eval/agent-eval/EVAL_REPORT.md) · Honest-UA audits: [`docs/web_audit.md`](docs/web_audit.md) & [`docs/web_operate.md`](docs/web_operate.md).

## Documentation Hub

| Guide | What It Covers |
|---|---|
| [CLI, MCP & RPC Reference](docs/cli.md) | Every `marrow` & `marrowd` command/flag, 31-tool progressive MCP profiles, locators, and RPC error codes |
| [Architecture](docs/architecture.md) | Tiers 1/2/3, worker lanes, dirty-tracked WAL vault, CoW sessions, zero-JIT PIC VM + `UnitCache`, Visual SoM, CDP, Wasm |
| [Security Model](docs/security.md) | Threat model, AES-256-GCM vault, secret redaction, Swarm Firewall & `dry-run`, `--sanitize`/`--taint-wrap`, `auth mint`, TLS/mTLS |
| [Benchmarks](docs/benchmarks.md) & [62 Gates](docs/gates.md) | Complete Linux ARM64, Apple M4, 1,000-task gauntlet, 100-agent Toolsmith & autonomous `claude-sonnet-5-6` numbers plus all 62 verified gates |
| [Verification](docs/verification.md) · [Platforms](docs/platforms.md) · [Web Audit](docs/web_audit.md) | Enforceable `pkg/verify` + Chromium conformance gate, multi-arch Linux/macOS/OCI packaging, Wasm ([`docs/wasm.md`](docs/wasm.md)), live web audit |
| [Changelog](CHANGELOG.md) · [Starters](examples/README.md) · [Agent Skill](skills/marrow/SKILL.md) | Release history (`v0.1.0`–`v0.5.0`), 5 verified framework starters, `SKILL.md` / [`llms.txt`](docs/llms.txt), and [`tools/README.md`](tools/README.md) |

## Honest Known Gaps (`v0.5.0`)

- **Full pixel painting, WebGL & media:** Tier 1/2 include CSS Flex/Grid layout geometry, headless Canvas 2D metrics & framebuffer, and deterministic Tier-2 Set-of-Marks SVG/PNG wireframes (`marrow visual`), not full GPU/Skia pixel painting, font rasterization, WebGL, inline PDF rendering, or video codecs. Enable opt-in `--tier 3` / `--auto-escalate` when real browser rendering is required (on Ubuntu 24.04 AppArmor hosts, set `MARROW_TIER3_NO_SANDBOX=1`).
- **Iframe & Worker bounds:** Tier 2 natively runs nested same-origin & cross-origin iframes (`MAX_FRAME_DEPTH=4`, `MAX_FRAMES=64`) and cooperative per-lane Web Workers (`MAX_WORKERS=8`, no `SharedWorker`/`ServiceWorker`). Deeper nesting or cross-origin/opaque `<script type="module">` child frames auto-escalate cleanly to Tier 3; in-page `WebSocket` omits `permessage-deflate`.
- **Wasm & zero-JIT trade-offs:** Optional C11 Wasm supports Core 1.0 + Fixed-Width SIMD128 under bounded memory/fuel caps and intentionally omits threads/atomics, WasmGC, exceptions, tail calls, memory64, and JIT ([`docs/wasm.md`](docs/wasm.md)). Heavy CPU-only tight JS loops still favor native JIT compilers, and unimplemented JS proposals are explicitly skipped via `UNSUPPORTED` in [`bench/test262.blood`](bench/test262.blood).
- **Honest identity & bot gates:** Marrow identifies honestly as `Marrow/0.1` (`navigator.webdriver === true`, `"challenge": true` on bot walls) and never spoofs fingerprints or bypasses CAPTCHAs; use human-interactive `marrow auth mint` for SSO/MFA login handoff.
- **Operational boundaries:** Live OS sockets are not serialized across checkpoints; CDP `getCookies` redacts `value: ""`; above `--max-rss-mb` (450 MiB default), idle vaulted tabs evict and reload on demand; Intel Macs run the `linux/amd64` OCI image ([`docs/platforms.md`](docs/platforms.md)).

## Repo Layout

```text
marrow/
├── main.blood & cli/       # CLI client, doctor, JSONL batch, .marrowtrace hub, 31-tool MCP/Recodeing/CDP core
├── daemon/                 # Sharded marrowd reactor, worker lanes, leases, policy, CDP, Tier-3 parity, auth mint
├── dom/                    # 100%-html5lib parser, DOM, Custom Elements, CSSOM, Flex/Grid layout, Visual SoM, sanitizer
├── js/                     # Zero-JIT PIC bytecode VM, UnitCache, circular ESM, ES2025, Unicode 17.0.0, Wasm bridge
├── net/                    # HTTP/1.1, pooled HTTP/2, BoringSSL TLS, RFC 7932 Brotli, proxies, firewall, shared cache
├── vault/                  # AES-256-GCM SQLite WAL vault, CoW sessions, portable .marrowprofile, bookmarks, IDB
├── native/                 # Strict C11 shims (TLS/mTLS, kqueue/epoll, Tier-3 supervisor, Wasm + SIMD128 interpreter)
├── sdk/ & connectors/      # Zero-dep @marrow/sdk (JS/TS), marrow-browser (Python), Recodeing/Playwright/Puppeteer
├── examples/ & skills/     # 5 verified AI framework starters + agent SKILL.md
├── docs/                   # CLI, architecture, security, benchmarks, gates, verification, platforms, wasm, web audit
├── bench/ & eval/          # Reproducible Linux/M4 benchmarks, 40-task trace bundle, 15-task WebArena & LLM evals
├── tools/                  # Build/release scripts, 62 verification gates, pkg/verify conformance & mutation harnesses
└── Dockerfile              # Multi-arch distroless OCI image (linux/amd64 + linux/arm64)
```

## Build from Source

Requires Linux (`x86_64`/`arm64`) or macOS 15+ Apple Silicon (`darwin/arm64`), Blood `0.0.25`, `clang`/`gcc`, and SQLite headers (`libsqlite3-dev` on Linux; Xcode CLT on macOS):

```sh
tools/vendor_boringssl.sh   # once: builds pinned BoringSSL (needs cmake, ninja, go)
tools/build.sh              # writes build/marrow and build/marrowd
blood test                  # 317/317 unit & pkg/verify tests
tools/release.sh --check    # optional: stripped release tarballs & SHA256SUMS
```

## License

Licensed under the Apache License, Version 2.0. See [`LICENSE`](LICENSE) for full terms and [`SECURITY.md`](SECURITY.md) for vulnerability reporting.
