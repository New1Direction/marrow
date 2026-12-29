# Real-World Open-Web Compatibility Audit (250 Public Sites)

Measured live crawl of **250 diverse public websites** across 15 categories using Marrow's pure-Blood Tier-2 engine with its honest default `Marrow/0.1` User-Agent (zero UA spoofing, zero stealth flags, zero CAPTCHA/Turnstile/bot-check bypasses). The original 50 public sites (`#1..#50`) and Phase 8 100-site corpus (`#1..#100`) are preserved verbatim for apples-to-apples historical tracking, alongside 150 public sites (`#101..#250`) spanning developer docs & registries, cloud & AI platforms, SaaS marketing & productivity apps, modern web frameworks, e-commerce catalogs, global news & science publishing, reference encyclopedias, tech blogs & forums, open-source project portals, and government & universities.

For live **multi-step operational** verification (form fill + submit, search queries, pagination, link click navigation, and live ground-truth markdown extraction across 20 diverse public websites), see [`docs/web_operate.md`](web_operate.md).

## Methodology

- **Harness**: [`tools/web_audit.mjs`](../tools/web_audit.mjs) drives an isolated `marrowd` instance (`--threads 4 --max-workers 16 --settle-ms 1500`, `open --tier 2` + `console` + DOM readiness probe + `evict` via JSON-RPC, automatic crash detection/restart accounting).
- **Honest Identity**: Strict default `Marrow/0.1` UA with `Accept-Encoding: gzip, deflate, br`; HTTP 401/403/503 responses and anti-bot / Cloudflare Turnstile interstitials are logged transparently as `http_4xx_5xx` / `challenge_flagged` and never bypassed.
- **Historical Checkpoints**:
  - **Pre-Phase 7 (`c9bf882`)**: 50 sites (`2026-12-28T20:35:27Z`).
  - **Phase 7 (`v0.3.0`, `ab275cd`)**: 50 sites (`2026-12-28T21:12:56Z`).
  - **Phase 8 (`c6baa02`)**: 100 sites (`2026-12-28T23:45:24Z`).
  - **250-Site Baseline (`1774a3b`, `main`)**: 250 sites run live at `2026-12-29T16:21:18.898Z` (fair merged baseline: `235/250` opened, `2` daemon crashes, `134/210 (63.8%)` clean 2xx).
  - **Track 1B (`7a21095`, `main`)**: 250 sites run live at `2026-12-29T19:06:35.426Z` (`246/250` opened, `0` crashes, `161/219 (73.5%)` clean 2xx, `9` halted, `1,059` total JS errors).
  - **Review Fix #2 (`feat/webfit-operate`)**: 250 sites run live at `2026-12-29T23:12:14.518Z` (`--concurrency 2 --timeout-ms 32000`).

## Summary: Apples-to-Apples Trajectory (`#1..#50`, `#1..#100`, and Full `#1..#250`)

### 50-Site & 100-Site Historical Progression

| Metric | Pre-P7 (50) | Phase 7 (50) | `1774a3b` (50) | Track 1B (50) | **Review Fix #2 (50)** | Phase 8 (100) | `1774a3b` (100) | Track 1B (100) | **Review Fix #2 (100)** |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Opened without transport/timeout error | 48 | 49 | 50 | 50 | **50 (100%)** | 100 | 99 | 100 | **100 (100%)** |
| HTTP 2xx responses | 45 | 46 | 47 | 47 | **47** | 90 | 89 | 91 | **91** |
| HTTP 4xx/5xx (bot-walled) | 3 | 3 | 3 | 3 | 3 | 10 | 10 | 9 | 9 |
| **Scripts halted (heap/fuel cap)** | 5 | 5 | 2 | 0 | **0** | 8 | 5 | 3 | **0** |
| DOM `readyState === "complete"` | 43 | 43 | 43 | 49 | **50** | 84 | 82 | 94 | **96** |
| **Clean 2xx sites (0 JS errors)** | 32 (71.1%) | 35 (76.1%) | 39/47 (83.0%) | 41/47 (87.2%) | **41/47 (87.2%)** | 60/90 (66.7%) | 69/89 (77.5%) | 76/91 (83.5%) | **79/91 (86.8%)** |
| Sites with >= 1 JS console error | 14 | 14 | 11 | 9 | **9** | 37 | 27 | 22 | **19** |

### Full 250-Site Honest-UA Scorecard (`1774a3b` -> Track 1B `7a21095` -> Review Fix #2)

| Metric | `1774a3b` Fair Baseline | Track 1B (`7a21095`) | **Review Fix #2 (`feat/webfit-operate`)** | Delta vs. `7a21095` | Delta vs. `1774a3b` |
|---|---:|---:|---:|---:|---:|
| Total public sites crawled | 250 | 250 | **250** | 0 | 0 |
| **`marrowd` crashes / panics** | 2 | **0** | **0** | **0** | **-2** |
| **Opened without crash/transport/timeout error** | 235 (94.0%) | 246 (98.4%) | **246 (98.4%)** | **+0** | **+11** |
| HTTP 2xx responses | 210 | 219 | **221** | +2 | +11 |
| HTTP 4xx/5xx responses (bot-walled) | 25 | 27 | 25 | -2 | 0 |
| Network / timeout / crash failures | 15 | 4 | **4** | 0 | **-11** |
| Anti-bot / challenge interstitials flagged | 2 | 3 | 2 | -1 | 0 |
| **Scripts halted (heap/fuel cap)** | 17 | 9 | **2** | **-7 (-77.8%)** | **-15 (-88.2%)** |
| DOM `readyState === "complete"` | 197 | 221 | **228** | **+7** | **+31** |
| **Clean 2xx sites with 0 JS errors** | 134/210 (63.8%) | 161/219 (73.5%) | **173/221 (78.3%)** | **+12 sites (+4.8 pp)** | **+39 sites (+14.5 pp)** |
| Noisy 2xx sites (>= 1 JS error) | 76 | 58 | **48** | **-10** | **-28** |
| Sites with >= 1 JS console error (all HTTP) | 97 | 79 | **68** | **-11** | **-29** |
| **Total JS console errors across all 250 sites** | 527* | 1,059 | **202** | **-857 (-80.9%)** | **-325** |

*Note: `1774a3b` total JS errors (527) excluded scripts on the 15 crashed/timed-out sites; Review Fix #2 cuts total JS console errors across all 250 sites by **80.9%** (`1,059 -> 202`), slashes script halts from `9 -> 2` (**`0` halts across the entire Top-100 corpus**), raises `readyState === "complete"` to `228/250`, and lifts clean zero-error 2xx sites from `161/219 (73.5%)` -> **`173/221 (78.3%)`** (`79/91 = 86.8%` in Top 100, `41/47 = 87.2%` in Top 50).*

Live DOM feature census (Review Fix #2 across 250 sites): **204 `<iframe>`**, **23 `<dialog>`**, and **115 `[popover]`** elements (**45 / 11 / 104** in `#1..#50`, **85 / 15 / 106** in `#1..#100`).

## Real-World Root Causes Burned Down (Review Fix #2 Pure-Blood Fixes)

| # | Observed Failure Signature / Root Cause | Affected Real Sites | Pure-Blood Fix & Files |
|---:|---|---|---|
| 1 | **Geometric `IntersectionObserver` bloat & Next.js RSC prefetch storm**: `_entry()` ignored viewport/rootBounds geometry and reported all below-the-fold links as `isIntersecting: true`, causing Next.js/React apps to prefetch 100+ RSC pages simultaneously and blow past 200-370 MiB per tab | `figma.com`, `bandcamp.com`, `hub.docker.com`, `openai.com`, `newyorker.com`, `theverge.com`, `wired.com`, `washingtonpost.com`, heavy `W01..W10` sites | Implemented W3C IntersectionObserver §2.2.3 geometric `rootBounds` + 4-value CSS `rootMargin` intersection rect & `intersectionRatio` calculation (`dom/extras.js`). |
| 2 | **Strong `WeakMap`/`WeakSet` GC retention & 16k shape-table dict spill**: GC marked `WeakMap`/`WeakSet` entries strongly (never reclaiming dead React/Next.js/framework caches) and spilled objects to heap-heavy `Dict` mode at 16,384 shapes | `figma.com`, `hub.docker.com`, `bloomberg.com`, `newyorker.com`, `wired.com`, `theverge.com` (halts `9 -> 2`) | Implemented true ephemeron `WeakMap`/`WeakSet` fixpoint tracing, dead-entry sweeping, and tombstone compaction; raised `MAX_SHAPES` `16_384 -> 65_536` (`js/heap.blood`). |
| 3 | **HTTPS HTTP/2 burst connection exhaustion**: launching >64 concurrent same-origin HTTPS module/classic scripts before ALPN completed opened 64 competing TLS sockets and tripped `max_live` | `substack.com` (54 -> 0 errs), `joelonsoftware.com` (1 -> 0 errs), `theguardian.com` (5 -> 0 errs) | Added `Client.coalesced` burst coalescing behind in-flight TLS/ALPN probes & active `H2Conn` instances with bounded H1 fallback (`net/exchange.blood`, `net/client.blood`). |
| 4 | **Transcend `airgap.js` stack overflow, `Invalid time value`, and XHR `OPENED` errors**: monkey-patched `window.URL` / `Node.prototype.baseURI` / `createElement` re-entered internal DOM/Location paths; `PerformanceEntry` lacked WebIDL prototype getters; `XMLHttpRequest.prototype` lacked `UNSENT..DONE` constants | `1password.com` (4 -> 0), `cncf.io` (8 -> 0), `datadoghq.com` (208 -> 3), `postman.com` (106 -> 2), `linuxfoundation.org` | Captured primordial `_URL`, direct non-re-entrant `Node.prototype.baseURI`, native `$.fragment` in `document.write`, prototype getters on `PerformanceEntry`/`PerformanceResourceTiming`/`PerformanceNavigationTiming`, and `UNSENT..DONE` on `XMLHttpRequest.prototype` (`dom/prelude.js`, `dom/extras.js`, `dom/platform.js`). |
| 5 | **WHATWG §4.12.1.1 sync inline `<script>` & `document.write` script execution**: dynamically appended inline classic `<script>` tags (and `document.write` scripts) were deferred instead of executing synchronously before `appendChild` returned | `dropbox.com` (1 -> 0), `linuxfoundation.org`, Coframe/GTM/Marketo loaders | Added optional `allow_scripts` on `N_DOM_FRAGMENT` and `mark_only` on `N_DOM_SCRIPT`; execute non-empty inline classic `<script>` synchronously in `placed()` (`dom/bridge.blood`, `dom/prelude.js`). |
| 6 | **WHATWG §8.1.7.1.1 lazy inline `on*` attribute compilation**: eager `new Function(code)` on `setAttribute("onerror", ...)` threw spurious `SyntaxError` on non-callable or trailing-comment attributes | `postman.com`, `clerk.com` (1 -> 0), `archive.org` (2 -> 0) | Compile inline `on*` handlers lazily on first dispatch/getter access with trailing `\n` (`dom/prelude.js`). |
| 7 | **WebIDL `[Global=Window]` own lazy globals, `enumerable: true`, & `[Symbol.toStringTag]`**: top-level `var IntersectionObserver = ...` shadowed prototype getters; non-enumerable prototype methods broke Angular Zone.js `for..in` patching; missing `[Symbol.toStringTag]` broke Swiper/Lodash/OneTrust type checks | `css-tricks.com` (timeout -> 0), `gog.com` (89 -> 2), `fda.gov` (4 -> 1), `angular.dev` | Own lazy globals on `W`, WebIDL `wEnum` enumerable prototype methods/accessors + `[Symbol.toStringTag]` across DOM/HTML/SVG/NodeList/RadioNodeList (`dom/prelude.js`, `dom/extras.js`, `dom/platform.js`). |
| 8 | **Transferable `MessagePort` in `postMessage` + Worker `pmUnwrap` zero-copy fast path**: `postMessage(d, origin, [port2])` dropped `MessageEvent.ports`; recursive `pmUnwrap` doubled Worker memory on large search indexes | `iana.org` (0e), `caniuse.com` (0e), `docs.npmjs.com` (1 -> 0), `fastapi.tiangolo.com` | Bidirectional transferable `MessagePort` support across same-origin & cross-origin `postMessage` with HTML5 §9.4.3.2 `onmessage` auto-start; in-place `pmUnwrap` + fast path when no `__pm` markers; `MAX_WORKER_HEAP = 24 MiB`, `MAX_WORKER_FUEL = 250M` (`dom/extras.js`, `dom/prelude.js`, `dom/worker_api.blood`). |
| 9 | **O(1)-depth chained ternary parsing/compilation, CSS Syntax L3 EOF auto-close, & Web API completions**: >400-branch webpack chunk ternaries hit `MAX_NEST`; unclosed `[attr="x"` / `:not([a]` threw `SyntaxError`; missing `FileReader`, `RadioNodeList`, `Intl.supportedValuesOf`, `HTMLLinkElement` reflections, `HTMLOptionElement.label` / `HTMLTimeElement.dateTime` setters, `no-cors` preflight suppression | `walmart.com`, `cdc.gov` (1 -> 0), `apple.com` (1 -> 0), `bandcamp.com` (1 -> 0), `hex.pm`, `pkg.go.dev` (1 -> 0), `spectrum.ieee.org` | Iterative `Parser.conditional` & `Compiler` `.Cond` (`js/parser.blood`, `js/compiler.blood`); CSS Syntax L3 §5.4.8 EOF auto-close (`dom/select.blood`); `FileReader`, `RadioNodeList`, `Intl.supportedValuesOf`, reflected attributes & `no-cors` preflight fix (`dom/extras.js`, `dom/intl.js`, `dom/prelude.js`). |
| 10 | **Per-tab & post-eviction memory retention**: `Vm.release_memory()` left bytecode/IC/DOM maps alive; `Vm.load` pinned dead init string literals; `evict` freed tabs after replying; large pages lacked overall `open_until` deadline & CSS `by_attr` index | Heavy multi-site crawls, `W01..W10` peak footprint, `scale_gate.sh` (`< 260 MiB`), operating suite (`110.5 MiB` peak RSS) | Completed `Vm.release_memory()` + `op_atoms`-only retention (`js/vm.blood`); `BootSnap` shape compaction (`js/heap.blood`, `dom/tab.blood`); `unit_cache` 8 MiB cap + `lines` strip (`js/unit_cache.blood`, `dom/bridge.blood`); immediate `close_all_tabs()` + `Sys.trim()` on `evict` (`daemon/worker.blood`); `RuleIndex.by_attr` + `.Never` skip (`dom/layout.blood`); `open_until` deadline + relief GC (`dom/tab.blood`); snapshot text caps (`dom/snapshot.blood`). |

*(Track 1B's 12 prior Pure-Blood fixes — GC unhandled-rejection rooting, detached layout bounds guards, `settle_budget`, FNV-1a stylesheet parse cache, Wasm 32 MiB memory cap, Blob Workers, Annex B HTML comments & `Date.getYear`, OneTrust primordial attribute hooks, Vue Proxy configurable slots, lazy `Response.body`, BoringSSL `SubtleCrypto.digest`, and CSSOM Geometry / `Intl.Locale` / URL credentials — remain intact and covered by `tools/webfit250_gate.sh`.)*

## Top Remaining Error Buckets Across All 250 Public Sites (Review Fix #2)

| Hits | Sites | Error Signature |
|---:|---:|---|
| 17 | 17 | `[Cloudflare Turnstile] Unhandled error: TypeError , with debug info: BAGcgnXFnjiFYlITHnV/wdcCSj3Bvq757xKUYwAejZY=$WI/I6P` |
| 47 | 8 | `Uncaught Error: Minified React error #418; visit <url> for the full message or use the non-minified dev environment for ` |
| 12 | 8 | `TypeError: undefined is not a function` |
| 4 | 4 | `Uncaught (in promise) TypeError: Failed to fetch at marrow:prelude:1:1 at onFetch (marrow:prelude:1:1)` |
| 7 | 3 | `Uncaught Error: Blocked a frame with origin "<url>" from accessing a cross-origin frame. at DOMException (marrow:prelude` |
| 3 | 3 | `TypeError: Cannot read property 'childNodes' of undefined` |
| 3 | 3 | `Uncaught Error: Minified React error #423; visit <url> for the full message or use the non-minified dev environment for ` |
| 24 | 2 | `TypeError: Cannot read property 'document' of null` |
| 2 | 2 | `TypeError: Cannot read property '1' of null` |
| 2 | 2 | `Uncaught TypeError at QR (<url> at KC (<url> at cfb (<url> at Thb (<url> at Pjb (<url> at vj (<url> at S (<url> at vr (<` |
| 2 | 2 | `Uncaught Error: Minified React error #425; visit <url> for the full message or use the non-minified dev environment for ` |
| 2 | 2 | `ReferenceError: interstitialChallenge is not defined` |
| 2 | 2 | `Uncaught (in promise) Error: '[object HTMLDivElement]' is not a valid selector. at DOMException (marrow:prelude:1:1) at ` |
| 2 | 2 | `Page scripts stopped: JavaScript heap limit exceeded` |
| 2 | 2 | `TypeError: Failed to fetch at marrow:prelude:1:1 at onFetch (marrow:prelude:1:1)` |

## Honest Breakdown of Bot-Walled, Non-Opened & Remaining Gaps

1. **Bot-walled HTTP 401/403/503 responses (25/250 sites)** & **anti-bot interstitials (2 flagged)**:
   Marrow strictly presents its honest `Marrow/0.1` User-Agent and never spoofs headers or solves/bypasses Turnstile/CAPTCHA challenges. Bot-walled domains: `apnews.com` (403), `www.npmjs.com` (403), `stackoverflow.com/questions` (403), `www.ebay.com` (403), `www.etsy.com` (403), `bookshop.org` (403), `www.economist.com` (403), `www.reuters.com` (401), `www.nih.gov` (403), `jsr.io` (403), `www.snowflake.com/en/` (403), `www.canva.com` (403), `www.newegg.com` (403), `www.bhphotovideo.com` (403), `www.lego.com/en-us` (403), `www.microcenter.com` (403), `www.bloomberg.com` (403), `www.ft.com` (403), `www.scientificamerican.com` (403), `www.britannica.com` (403), `www.merriam-webster.com` (403), `lemmy.world` (403), `medium.com` (403), `www.blender.org` (403), `www.ox.ac.uk` (403).
2. **Non-opened sites (4/250)**:
   - `#178 https://www.cnn.com/`: `timeout (32000ms)`
   - `#181 https://www.theatlantic.com/`: `timeout (32000ms)`
   - `#208 https://www.reddit.com/`: `timeout (32000ms)`
   - `#217 https://rachelbythebay.com/w/`: `network: cannot resolve rachelbythebay.com`
3. **Scripts halted under heap/fuel limits (2/250 sites, `0` in `#1..#100`)**:
   `#128 www.databricks.com`, `#213 hashnode.com`.
4. **Remaining Tier-2 open-web gaps for future tracks**:
   - **React hydration mismatches (`#418` / `#423` / `#425`)** on locale/timezone/viewport-sensitive SSR pages (`stripe.com`, `washingtonpost.com`, `theverge.com`, `notion.so`, `walmart.com`, `abc.net.au/news`, `stanford.edu`).
   - **Akamai / third-party sensor & ad-tech runtime edge calls** (`TypeError: undefined is not a function` on `fda.gov`, `sec.gov`, `bestbuy.com`, `rei.com`, `npr.org`).
   - **Nested `about:blank` iframes inside cross-origin child frame VMs** (`bbc.com/news`, `technologyreview.com` Piano.io frames) and third-party CORS/telemetry `Failed to fetch` console noise (`dw.com`, `gog.com`, `arstechnica.com`).
   - **Ultra-heavy news/portal pages exceeding 32s wall-clock budget** (`cnn.com` 2.85 MB inline CSS + 6,173 DOM nodes; `reddit.com` anti-bot PoW redirect loop, intentionally not bypassed).

## Cohort A: Original 50 Public Sites (`#1..#50`, `7a21095` -> Review Fix #2)

| # | Category | URL | HTTP (`7a21095` -> After) | Ready | JS Errors (`7a21095` -> After) | Halted | Time (ms) | Nodes | Notes |
|---:|---|---|---:|:---:|---:|:---:|---:|---:|---|
| 1 | News & Media | `https://news.ycombinator.com/` | 200 | complete | 0 | no | 443 | 431 | clean |
| 2 | News & Media | `https://lobste.rs/` | 200 | complete | 0 | no | 246 | 422 | clean |
| 3 | News & Media | `https://www.npr.org/` | 200 | complete | **10 -> 7** | no | 12670 | 1477 | -3 errs, 8 iframe |
| 4 | News & Media | `https://www.bbc.com/news` | 200 | complete | **0 -> 8** | no | 12515 | 241 | 12 iframe |
| 5 | News & Media | `https://www.theguardian.com/international` | 200 | complete | **5 -> 0** | no | 3008 | 1268 | fixed 5 -> 0, 2 iframe |
| 6 | News & Media | `https://apnews.com/` | 403 | complete | 2 | no | 391 | 10 | HTTP 403, 1 iframe |
| 7 | News & Media | `https://arstechnica.com/` | 200 | complete | **2 -> 3** | no | 19690 | 382 | 12 iframe |
| 8 | Developer Docs | `https://developer.mozilla.org/en-US/` | 200 | complete | 0 | no | 885 | 186 | clean |
| 9 | Developer Docs | `https://docs.python.org/3/` | 200 | complete | 0 | no | 1778 | 298 | clean |
| 10 | Developer Docs | `https://doc.rust-lang.org/book/` | 200 | complete | 0 | no | 125 | 295 | clean |
| 11 | Developer Docs | `https://nodejs.org/en` | 200 | complete | 0 | no | 1048 | 87 | clean |
| 12 | Developer Docs | `https://go.dev/` | 200 | complete | 0 | no | 1258 | 366 | clean |
| 13 | Developer Docs | `https://www.typescriptlang.org/` | 200 | complete | 0 | no | 1185 | 248 | clean |
| 14 | Developer Docs | `https://sqlite.org/` | 200 | complete | 0 | no | 660 | 190 | clean |
| 15 | Registries | `https://pypi.org/` | 200 | complete | 1 | no | 1936 | 138 | 1 JS err |
| 16 | Registries | `https://crates.io/` | 200 | complete | 0 | no | 1002 | 0 | clean |
| 17 | Registries | `https://www.npmjs.com/` | 403 | complete | 2 | no | 455 | 10 | HTTP 403, 1 iframe |
| 18 | Registries | `https://pkg.go.dev/` | 200 | complete | 0 | no | 980 | 207 | clean, 2 dialog |
| 19 | Registries | `https://rubygems.org/` | 200 | complete | 0 | no | 292 | 76 | clean, 2 dialog |
| 20 | Registries | `https://packagist.org/` | 200 | complete | 0 | no | 1730 | 334 | clean |
| 21 | OSS Forges | `https://github.com/torvalds/linux` | 200 | complete | 0 | no | 3663 | 217 | clean, 9 popover |
| 22 | OSS Forges | `https://gitlab.com/explore` | 200 | complete | 0 | no | 5670 | 380 | clean, 94 popover |
| 23 | OSS Forges | `https://codeberg.org/` | 200 | complete | 0 | no | 1981 | 154 | clean |
| 24 | OSS Forges | `https://sr.ht/` | 200 | complete | 0 | no | 831 | 45 | clean |
| 25 | OSS Forges | `https://www.kernel.org/` | 200 | complete | 0 | no | 171 | 302 | clean |
| 26 | OSS Forges | `https://brew.sh/` | 200 | complete | 0 | no | 510 | 161 | clean |
| 27 | Frameworks | `https://react.dev/` | 200 | complete | 0 | no | 3870 | 246 | clean |
| 28 | Frameworks | `https://vuejs.org/` | 200 | complete | 0 | no | 876 | 205 | clean, 1 iframe |
| 29 | Frameworks | `https://svelte.dev/` | 200 | complete | 0 | no | 847 | 164 | clean |
| 30 | Frameworks | `https://nextjs.org/` | 200 | complete | 0 | no | 1834 | 132 | clean |
| 31 | Frameworks | `https://astro.build/` | 200 | complete | 0 | no | 590 | 271 | clean |
| 32 | Frameworks | `https://tailwindcss.com/` | 200 | complete | 0 | no | 4718 | 282 | clean |
| 33 | Gov & Reference | `https://en.wikipedia.org/wiki/WebAssembly` | 200 | complete | 0 | no | 3462 | 2221 | clean, 6 dialog |
| 34 | Gov & Reference | `https://www.w3.org/` | 200 | complete | 0 | no | 1736 | 267 | clean |
| 35 | Gov & Reference | `https://www.iana.org/` | 200 | complete | 0 | no | 3292 | 103 | clean |
| 36 | Gov & Reference | `https://www.rfc-editor.org/` | 200 | complete | 0 | no | 3171 | 181 | clean |
| 37 | Gov & Reference | `https://www.nasa.gov/` | 200 | complete | 3 | no | 4771 | 188 | 1 iframe |
| 38 | Gov & Reference | `https://www.weather.gov/` | 200 | complete | 0 | no | 993 | 275 | clean |
| 39 | Blogs & Community | `https://jvns.ca/` | 200 | complete | 0 | no | 3549 | 1385 | clean |
| 40 | Blogs & Community | `https://simonwillison.net/` | 200 | complete | 0 | no | 1898 | 819 | clean |
| 41 | Blogs & Community | `https://martinfowler.com/` | 200 | complete | 0 | no | 761 | 398 | clean |
| 42 | Blogs & Community | `https://danluu.com/` | 200 | complete | 0 | no | 281 | 628 | clean |
| 43 | Blogs & Community | `https://dev.to/` | 200 | complete | 0 | no | 6230 | 647 | clean, 1 iframe |
| 44 | Blogs & Community | `https://stackoverflow.com/questions` | 403 | complete | 2 | no | 347 | 0 | HTTP 403, challenge, 1 iframe |
| 45 | SaaS & Marketing | `https://stripe.com/` | 200 | complete | 12 | no | 13540 | 431 | 2 iframe |
| 46 | SaaS & Marketing | `https://linear.app/` | 200 | complete | 0 | no | 5533 | 193 | clean |
| 47 | SaaS & Marketing | `https://vercel.com/` | 200 | complete | 0 | no | 4768 | 284 | clean, 1 popover |
| 48 | SaaS & Marketing | `https://www.cloudflare.com/` | 200 | complete | 0 | no | 8384 | 229 | clean |
| 49 | SaaS & Marketing | `https://supabase.com/` | 200 | complete | 0 | no | 8028 | 285 | clean, 1 iframe |
| 50 | SaaS & Marketing | `https://fly.io/` | 200 | complete | 0 | no | 7255 | 233 | clean, 2 iframe, 1 dialog |

## Cohort B: Phase 8 Expansion (`#51..#100`, `7a21095` -> Review Fix #2)

| # | Category | URL | HTTP (`7a21095` -> After) | Ready | JS Errors (`7a21095` -> After) | Halted | Time (ms) | Nodes | Notes |
|---:|---|---|---:|:---:|---:|:---:|---:|---:|---|
| 51 | SaaS & Dev Docs | `https://docs.github.com/en` | 200 | complete | 0 | no | 693 | 169 | clean, 1 dialog |
| 52 | SaaS & Dev Docs | `https://docs.docker.com/` | 200 | complete | 1 | no | 7725 | 174 | 1 JS err, 1 iframe, 1 dialog |
| 53 | SaaS & Dev Docs | `https://kubernetes.io/` | 200 | complete | 0 | no | 4235 | 244 | clean, 1 iframe |
| 54 | SaaS & Dev Docs | `https://vite.dev/` | 200 | complete | 0 | no | 1374 | 219 | clean |
| 55 | SaaS & Dev Docs | `https://esbuild.github.io/` | 200 | complete | 0 | no | 1776 | 191 | clean |
| 56 | SaaS & Dev Docs | `https://bun.sh/` | 200 | complete | 1 | no | 1217 | 725 | 1 JS err |
| 57 | SaaS & Dev Docs | `https://deno.com/` | 200 | complete | 0 | no | 3658 | 574 | clean |
| 58 | SaaS & Dev Docs | `https://redis.io/` | 200 | complete | 1 | no | 9199 | 765 | 1 JS err |
| 59 | SaaS & Dev Docs | `https://www.postgresql.org/` | 200 | complete | 0 | no | 1837 | 269 | clean |
| 60 | SaaS & Dev Docs | `https://webpack.js.org/` | 200 | complete | 0 | no | 1551 | 922 | clean |
| 61 | E-Commerce & Retail | `https://www.shopify.com/` | 200 | complete | 0 | no | 10132 | 336 | clean, 1 iframe, 1 popover |
| 62 | E-Commerce & Retail | `https://www.ebay.com/` | 403 | complete | 0 | no | 323 | 7 | HTTP 403 |
| 63 | E-Commerce & Retail | `https://www.etsy.com/` | 403 | complete | 1 | no | 566 | 1 | HTTP 403, challenge, 1 iframe |
| 64 | E-Commerce & Retail | `https://www.ikea.com/us/en/` | 200 | complete | 0 | no | 13767 | 753 | clean |
| 65 | E-Commerce & Retail | `https://bandcamp.com/` | 200 | complete | **1 -> 0** | no | 5596 | 591 | fixed 1 -> 0, 3 iframe |
| 66 | E-Commerce & Retail | `https://bookshop.org/` | 403 | complete | 2 | no | 545 | 10 | HTTP 403, 1 iframe |
| 67 | E-Commerce & Retail | `https://www.target.com/` | 200 | - | 0 | no | 13989 | 243 | clean |
| 68 | News & Media | `https://www.theverge.com/` | 200 | complete | **19 -> 20** | no | 18180 | 866 | - |
| 69 | News & Media | `https://techcrunch.com/` | 200 | complete | 0 | no | 12134 | 753 | clean, 21 iframe |
| 70 | News & Media | `https://www.wired.com/` | 200 | - | **2 -> 1** | no | 22016 | 386 | -1 errs |
| 71 | News & Media | `https://www.aljazeera.com/` | 200 | complete | 0 | no | 7884 | 380 | clean, 3 iframe |
| 72 | News & Media | `https://www.nature.com/` | 200 | complete | 0 | no | 2373 | 11 | clean, 1 dialog |
| 73 | News & Media | `https://www.economist.com/` | 403 | complete | 2 | no | 444 | 10 | HTTP 403, 1 iframe |
| 74 | News & Media | `https://www.reuters.com/` | 401 | complete | 1 | no | 526 | 7 | HTTP 401, 1 iframe |
| 75 | Dev Tools & Cloud | `https://sentry.io/` | 200 | complete | 0 | no | 2906 | 560 | clean |
| 76 | Dev Tools & Cloud | `https://render.com/` | 200 | complete | 0 | no | 7903 | 428 | clean, 1 iframe |
| 77 | Dev Tools & Cloud | `https://railway.com/` | 200 | - | 0 | no | 5121 | 275 | clean |
| 78 | Dev Tools & Cloud | `https://neon.tech/` | 200 | complete | 0 | no | 2165 | 206 | clean |
| 79 | Dev Tools & Cloud | `https://www.figma.com/` | 200 | - | **1 -> 0** | no | 10420 | 366 | fixed 1 -> 0 |
| 80 | Dev Tools & Cloud | `https://www.notion.so/` | 200 | complete | **261 -> 1** | no | 21271 | 170 | -260 errs, 1 iframe, 1 popover |
| 81 | Dev Tools & Cloud | `https://planetscale.com/` | 200 | complete | 0 | no | 1374 | 356 | clean |
| 82 | Science & Gov | `https://arxiv.org/` | 200 | complete | 0 | no | 599 | 536 | clean |
| 83 | Science & Gov | `https://pubmed.ncbi.nlm.nih.gov/` | 200 | complete | 0 | no | 2081 | 123 | clean |
| 84 | Science & Gov | `https://www.nih.gov/` | 403 | complete | 0 | no | 112 | 4 | HTTP 403 |
| 85 | Science & Gov | `https://www.noaa.gov/` | 200 | complete | 0 | no | 2008 | 207 | clean |
| 86 | Science & Gov | `https://ocw.mit.edu/` | 200 | complete | 0 | no | 4425 | 1442 | clean |
| 87 | Science & Gov | `https://www.khanacademy.org/` | 200 | complete | 0 | no | 4834 | 168 | clean |
| 88 | Science & Gov | `https://archive.org/` | 200 | complete | **2 -> 0** | no | 7571 | 369 | fixed 2 -> 0, 1 iframe |
| 89 | OSS Communities | `https://www.mozilla.org/en-US/` | 200 | complete | 0 | no | 3128 | 271 | clean, 1 iframe |
| 90 | OSS Communities | `https://www.debian.org/` | 200 | complete | 0 | no | 292 | 97 | clean |
| 91 | OSS Communities | `https://archlinux.org/` | 200 | complete | 0 | no | 1213 | 256 | clean |
| 92 | OSS Communities | `https://www.python.org/` | 200 | complete | 0 | no | 4643 | 341 | clean |
| 93 | OSS Communities | `https://www.rust-lang.org/` | 200 | complete | 0 | no | 525 | 110 | clean |
| 94 | OSS Communities | `https://www.gnu.org/` | 200 | complete | 0 | no | 329 | 261 | clean |
| 95 | Frameworks | `https://lit.dev/` | 200 | complete | 0 | no | 1294 | 181 | clean |
| 96 | Frameworks | `https://www.solidjs.com/` | 200 | complete | 0 | no | 1399 | 317 | clean, 1 iframe |
| 97 | Frameworks | `https://htmx.org/` | 200 | complete | 0 | no | 719 | 141 | clean, 1 iframe |
| 98 | Frameworks | `https://preactjs.com/` | 200 | complete | 0 | no | 1952 | 120 | clean |
| 99 | Frameworks | `https://alpinejs.dev/` | 200 | complete | 0 | no | 771 | 67 | clean |
| 100 | Frameworks | `https://qwik.dev/` | 200 | complete | 0 | no | 559 | 111 | clean, 1 dialog |

## Cohort C: 250-Site Expansion (`#101..#250`, `7a21095` -> Review Fix #2)

| # | Category | URL | HTTP (`7a21095` -> After) | Ready | JS Errors (`7a21095` -> After) | Halted | Time (ms) | Nodes | Notes |
|---:|---|---|---:|:---:|---:|:---:|---:|---:|---|
| 101 | Developer Docs & Registries | `https://docs.rs/` | 200 | complete | 0 | no | 483 | 83 | clean |
| 102 | Developer Docs & Registries | `https://hex.pm/` | 200 | complete | 0 | no | 786 | 252 | clean |
| 103 | Developer Docs & Registries | `https://www.nuget.org/` | 200 | complete | 0 | no | 2214 | 62 | clean |
| 104 | Developer Docs & Registries | `https://central.sonatype.com/` | 200 | complete | 0 | no | 2711 | 207 | clean, 1 iframe |
| 105 | Developer Docs & Registries | `https://pub.dev/` | 200 | complete | 0 | no | 907 | 157 | clean |
| 106 | Developer Docs & Registries | `https://jsr.io/` | 403 | complete | 2 | no | 519 | 10 | HTTP 403, 1 iframe |
| 107 | Developer Docs & Registries | `https://hub.docker.com/` | 200 | complete | **1 -> 0** | no | 12626 | 211 | fixed 1 -> 0, 1 iframe |
| 108 | Developer Docs & Registries | `https://docs.npmjs.com/` | 200 | complete | **1 -> 0** | no | 2566 | 515 | fixed 1 -> 0 |
| 109 | Developer Docs & Registries | `https://git-scm.com/doc` | 200 | complete | 0 | no | 395 | 268 | clean, 1 dialog |
| 110 | Developer Docs & Registries | `https://llvm.org/docs/` | 200 | complete | 0 | no | 981 | 722 | clean |
| 111 | Developer Docs & Registries | `https://duckdb.org/docs/` | 200 | complete | 0 | no | 691 | 1173 | clean |
| 112 | Developer Docs & Registries | `https://clickhouse.com/docs` | 200 | complete | 0 | no | 9406 | 284 | clean |
| 113 | Developer Docs & Registries | `https://graphql.org/learn/` | 200 | complete | 0 | no | 722 | 186 | clean |
| 114 | Developer Docs & Registries | `https://opentelemetry.io/docs/` | 200 | complete | 0 | no | 4929 | 2795 | clean, 3 iframe |
| 115 | Developer Docs & Registries | `https://cmake.org/documentation/` | 200 | complete | 0 | no | 5472 | 212 | clean, 2 iframe |
| 116 | Cloud & AI | `https://huggingface.co/` | 200 | complete | 0 | no | 664 | 182 | clean, 1 dialog |
| 117 | Cloud & AI | `https://openai.com/` | 200 | - | **1 -> 0** | no | 13141 | 238 | fixed 1 -> 0 |
| 118 | Cloud & AI | `https://www.anthropic.com/` | 200 | complete | 0 | no | 3873 | 127 | clean |
| 119 | Cloud & AI | `https://deepmind.google/` | 200 | complete | 0 | no | 9619 | 243 | clean, 5 iframe |
| 120 | Cloud & AI | `https://aws.amazon.com/` | 200 | complete | 1 | no | 12880 | 199 | 1 JS err, 1 iframe |
| 121 | Cloud & AI | `https://cloud.google.com/` | 200 | complete | 0 | no | 4352 | 2244 | clean |
| 122 | Cloud & AI | `https://azure.microsoft.com/en-us/` | 200 | interactive | **21 -> 0** | no | 20273 | 398 | fixed 21 -> 0 |
| 123 | Cloud & AI | `https://www.digitalocean.com/` | 200 | complete | 0 | no | 8789 | 322 | clean, 1 iframe |
| 124 | Cloud & AI | `https://www.hetzner.com/` | 200 | complete | 0 | no | 5240 | 233 | clean |
| 125 | Cloud & AI | `https://modal.com/` | 200 | complete | 0 | no | 4153 | 270 | clean, 1 dialog |
| 126 | Cloud & AI | `https://replicate.com/` | 200 | complete | 1 | no | 5914 | 299 | 1 JS err |
| 127 | Cloud & AI | `https://ollama.com/` | 200 | complete | 0 | no | 597 | 121 | clean |
| 128 | Cloud & AI | `https://www.databricks.com/` | 200 | halted | **2 -> 3** | yes | 17022 | 750 | halted (heap/fuel cap) |
| 129 | Cloud & AI | `https://www.snowflake.com/en/` | 403 | complete | 2 | no | 670 | 10 | HTTP 403, 1 iframe |
| 130 | Cloud & AI | `https://www.netlify.com/` | 200 | complete | 0 | no | 6820 | 223 | clean, 3 iframe, 1 dialog, 1 popover |
| 131 | SaaS & Marketing | `https://slack.com/` | 200 | complete | 0 | no | 14410 | 827 | clean, 8 iframe |
| 132 | SaaS & Marketing | `https://www.dropbox.com/` | 200 | complete | **1 -> 0** | no | 15581 | 427 | fixed 1 -> 0, 1 iframe |
| 133 | SaaS & Marketing | `https://www.atlassian.com/` | 200 | - | **50 -> 1** | no | 13619 | 490 | -49 errs |
| 134 | SaaS & Marketing | `https://www.datadoghq.com/` | 200 | complete | **208 -> 3** | no | 10549 | 1266 | -205 errs, 6 iframe |
| 135 | SaaS & Marketing | `https://www.twilio.com/en-us` | 200 | complete | 0 | no | 12119 | 912 | clean |
| 136 | SaaS & Marketing | `https://www.postman.com/` | 200 | complete | **106 -> 2** | no | 13512 | 258 | -104 errs, 2 iframe |
| 137 | SaaS & Marketing | `https://posthog.com/` | 200 | complete | 2 | no | 9655 | 422 | - |
| 138 | SaaS & Marketing | `https://www.raycast.com/` | 200 | complete | 0 | no | 2122 | 405 | clean |
| 139 | SaaS & Marketing | `https://resend.com/` | 200 | complete | 0 | no | 6371 | 599 | clean, 1 iframe |
| 140 | SaaS & Marketing | `https://clerk.com/` | 200 | complete | **1 -> 0** | no | 14068 | 285 | fixed 1 -> 0 |
| 141 | SaaS & Marketing | `https://www.airtable.com/` | 200 | complete | 0 | no | 12751 | 560 | clean |
| 142 | SaaS & Marketing | `https://miro.com/` | 200 | - | **2 -> 4** | no | 19749 | 233 | - |
| 143 | SaaS & Marketing | `https://www.canva.com/` | 403 | complete | 3 | no | 1221 | 7 | HTTP 403, 1 iframe |
| 144 | SaaS & Marketing | `https://calendly.com/` | 200 | - | 1 | no | 9217 | 352 | 1 JS err |
| 145 | SaaS & Marketing | `https://1password.com/` | 200 | complete | **4 -> 0** | no | 5292 | 275 | fixed 4 -> 0, 1 iframe |
| 146 | Frameworks | `https://angular.dev/` | 200 | - | **0 -> 1** | no | 6060 | 114 | 1 JS err |
| 147 | Frameworks | `https://nuxt.com/` | 200 | complete | 0 | no | 3662 | 331 | clean |
| 148 | Frameworks | `https://remix.run/` | 200 | complete | 0 | no | 4588 | 122 | clean |
| 149 | Frameworks | `https://emberjs.com/` | 200 | complete | 0 | no | 1815 | 160 | clean |
| 150 | Frameworks | `https://www.djangoproject.com/` | 200 | complete | 0 | no | 3241 | 190 | clean |
| 151 | Frameworks | `https://rubyonrails.org/` | 200 | complete | 0 | no | 468 | 107 | clean |
| 152 | Frameworks | `https://laravel.com/` | 200 | complete | 0 | no | 3797 | 210 | clean, 2 iframe, 1 dialog |
| 153 | Frameworks | `https://fastapi.tiangolo.com/` | 200 | complete | **0 -> 1** | no | 5723 | 946 | 1 JS err |
| 154 | Frameworks | `https://spring.io/` | 200 | complete | 1 | no | 3877 | 212 | 1 JS err |
| 155 | Frameworks | `https://phoenixframework.org/` | 200 | complete | 0 | no | 6422 | 87 | clean, 1 iframe |
| 156 | Frameworks | `https://playwright.dev/` | 200 | complete | 0 | no | 685 | 142 | clean |
| 157 | Frameworks | `https://vitest.dev/` | 200 | complete | 0 | no | 1085 | 117 | clean |
| 158 | Frameworks | `https://storybook.js.org/` | 200 | complete | 0 | no | 4674 | 273 | clean |
| 159 | Frameworks | `https://threejs.org/` | 200 | complete | 0 | no | 1181 | 339 | clean, 1 dialog, 1 popover |
| 160 | Frameworks | `https://d3js.org/` | 200 | complete | 0 | no | 1261 | 61 | clean |
| 161 | E-Commerce & Retail | `https://www.amazon.com/` | 200 | complete | **3 -> 2** | no | 4957 | 337 | -1 errs, 1 iframe |
| 162 | E-Commerce & Retail | `https://www.walmart.com/` | 200 | complete | **0 -> 7** | no | 11759 | 5 | 2 iframe |
| 163 | E-Commerce & Retail | `https://www.bestbuy.com/` | 200 | complete | 3 | no | 4196 | 31 | 1 iframe |
| 164 | E-Commerce & Retail | `https://www.newegg.com/` | 403 | complete | 2 | no | 429 | 10 | HTTP 403, 1 iframe |
| 165 | E-Commerce & Retail | `https://www.adafruit.com/` | 200 | complete | 0 | no | 2865 | 146 | clean |
| 166 | E-Commerce & Retail | `https://www.sparkfun.com/` | 200 | complete | 1 | no | 5824 | 1424 | 1 JS err, 1 iframe |
| 167 | E-Commerce & Retail | `https://www.bhphotovideo.com/` | 403 | complete | 2 | no | 328 | 10 | HTTP 403, 1 iframe |
| 168 | E-Commerce & Retail | `https://www.rei.com/` | 200 | complete | **5 -> 4** | no | 6577 | 2606 | -1 errs, 1 iframe |
| 169 | E-Commerce & Retail | `https://www.patagonia.com/home/` | 200 | complete | 1 | no | 16435 | 1496 | 1 JS err, 7 iframe |
| 170 | E-Commerce & Retail | `https://www.nike.com/` | 200 | complete | **5 -> 4** | no | 10138 | 405 | -1 errs, 4 iframe |
| 171 | E-Commerce & Retail | `https://www.lego.com/en-us` | 403 | complete | 2 | no | 425 | 10 | HTTP 403, 1 iframe |
| 172 | E-Commerce & Retail | `https://www.apple.com/` | 200 | complete | **1 -> 0** | no | 1736 | 859 | fixed 1 -> 0 |
| 173 | E-Commerce & Retail | `https://store.steampowered.com/` | 200 | complete | 0 | no | 2444 | 667 | clean |
| 174 | E-Commerce & Retail | `https://www.gog.com/en/` | 200 | complete | **89 -> 2** | no | 12993 | 260 | -87 errs |
| 175 | E-Commerce & Retail | `https://www.microcenter.com/` | 403 | complete | 2 | no | 369 | 10 | HTTP 403, 1 iframe |
| 176 | News & Media | `https://www.nytimes.com/` | **403 -> 200** | - | **0 -> 9** | no | 13652 | 265 | - |
| 177 | News & Media | `https://www.washingtonpost.com/` | 200 | - | 14 | no | 12966 | 818 | - |
| 178 | News & Media | `https://www.cnn.com/` | FAIL | - | - | no | 31905 | 0 | timeout (32000ms) |
| 179 | News & Media | `https://www.bloomberg.com/` | 403 | complete | **1 -> 0** | no | 20005 | 20 | HTTP 403 |
| 180 | News & Media | `https://www.ft.com/` | 403 | complete | 2 | no | 534 | 32 | HTTP 403, 1 iframe |
| 181 | News & Media | `https://www.theatlantic.com/` | **403 -> FAIL** | - | - | no | 31898 | 0 | timeout (32000ms) |
| 182 | News & Media | `https://www.newyorker.com/` | 200 | - | 0 | no | 13382 | 537 | clean |
| 183 | News & Media | `https://www.scientificamerican.com/` | 403 | complete | 0 | no | 239 | 11 | HTTP 403 |
| 184 | News & Media | `https://www.quantamagazine.org/` | 200 | complete | 0 | no | 2664 | 426 | clean |
| 185 | News & Media | `https://spectrum.ieee.org/` | 200 | complete | **2 -> 1** | no | 10933 | 718 | -1 errs, 6 iframe |
| 186 | News & Media | `https://www.technologyreview.com/` | 200 | - | **37 -> 19** | no | 12897 | 615 | -18 errs |
| 187 | News & Media | `https://www.dw.com/en/top-stories/s-9097` | 200 | complete | **37 -> 2** | no | 18289 | 317 | -35 errs, 5 iframe, 1 popover |
| 188 | News & Media | `https://www.abc.net.au/news` | 200 | complete | **0 -> 1** | no | 6777 | 870 | 1 JS err |
| 189 | News & Media | `https://www.cbc.ca/news` | 200 | complete | 1 | no | 8613 | 415 | 1 JS err, 12 iframe |
| 190 | News & Media | `https://www.propublica.org/` | 200 | complete | 0 | no | 5013 | 328 | clean, 2 iframe |
| 191 | Reference & Encyclopedias | `https://en.wiktionary.org/wiki/Wiktionary:Main_Page` | 200 | complete | 0 | no | 1331 | 1240 | clean |
| 192 | Reference & Encyclopedias | `https://www.wikidata.org/wiki/Wikidata:Main_Page` | 200 | complete | 0 | no | 1582 | 532 | clean |
| 193 | Reference & Encyclopedias | `https://commons.wikimedia.org/wiki/Main_Page` | 200 | complete | 0 | no | 1242 | 794 | clean |
| 194 | Reference & Encyclopedias | `https://www.britannica.com/` | 403 | complete | 2 | no | 391 | 10 | HTTP 403, 1 iframe |
| 195 | Reference & Encyclopedias | `https://plato.stanford.edu/` | 200 | complete | 0 | no | 523 | 95 | clean |
| 196 | Reference & Encyclopedias | `https://mathworld.wolfram.com/` | 200 | complete | 0 | no | 1351 | 63 | clean |
| 197 | Reference & Encyclopedias | `https://www.merriam-webster.com/` | 403 | complete | 2 | no | 365 | 10 | HTTP 403, 1 iframe |
| 198 | Reference & Encyclopedias | `https://www.oed.com/` | 200 | complete | 1 | no | 3892 | 259 | 1 JS err, 1 iframe |
| 199 | Reference & Encyclopedias | `https://caniuse.com/` | 200 | complete | 0 | no | 5002 | 157 | clean, 4 iframe |
| 200 | Reference & Encyclopedias | `https://www.unicode.org/` | 200 | complete | 0 | no | 8039 | 134 | clean, 1 iframe |
| 201 | Reference & Encyclopedias | `https://tc39.es/` | 200 | complete | 0 | no | 392 | 187 | clean |
| 202 | Reference & Encyclopedias | `https://whatwg.org/` | 200 | complete | 0 | no | 338 | 24 | clean |
| 203 | Reference & Encyclopedias | `https://www.openstreetmap.org/` | 200 | complete | 0 | no | 2120 | 100 | clean |
| 204 | Reference & Encyclopedias | `https://openlibrary.org/` | 200 | complete | 0 | no | 2940 | 211 | clean, 2 iframe |
| 205 | Reference & Encyclopedias | `https://www.gutenberg.org/` | 200 | complete | 0 | no | 92 | 173 | clean |
| 206 | Blogs & Community | `https://lwn.net/` | 200 | complete | 0 | no | 372 | 243 | clean |
| 207 | Blogs & Community | `https://slashdot.org/` | 200 | complete | 0 | no | 2756 | 577 | clean, 1 iframe |
| 208 | Blogs & Community | `https://www.reddit.com/` | FAIL | - | - | no | 31904 | 0 | timeout (32000ms) |
| 209 | Blogs & Community | `https://lemmy.world/` | 403 | complete | 2 | no | 315 | 10 | HTTP 403, 1 iframe |
| 210 | Blogs & Community | `https://mastodon.social/explore` | 200 | - | 0 | no | 16217 | 45 | clean |
| 211 | Blogs & Community | `https://medium.com/` | 403 | complete | 0 | no | 3473 | 11 | HTTP 403 |
| 212 | Blogs & Community | `https://substack.com/` | 200 | complete | **54 -> 0** | no | 3458 | 91 | fixed 54 -> 0, 1 iframe |
| 213 | Blogs & Community | `https://hashnode.com/` | 200 | halted | 1 | yes | 4651 | 302 | halted (heap/fuel cap), 1 JS err |
| 214 | Blogs & Community | `https://css-tricks.com/` | **0 -> 200** | complete | 0 | no | 4478 | 424 | fixed timeout -> 0, 2 iframe |
| 215 | Blogs & Community | `https://www.smashingmagazine.com/` | 200 | complete | 0 | no | 742 | 437 | clean |
| 216 | Blogs & Community | `https://overreacted.io/` | 200 | complete | 0 | no | 595 | 64 | clean |
| 217 | Blogs & Community | `https://rachelbythebay.com/w/` | FAIL | - | - | no | 99 | 0 | network: cannot resolve rachelbythebay.com |
| 218 | Blogs & Community | `https://antirez.com/latest/0` | 200 | complete | 0 | no | 1970 | 407 | clean |
| 219 | Blogs & Community | `https://paulgraham.com/articles.html` | 200 | complete | 0 | no | 697 | 488 | clean |
| 220 | Blogs & Community | `https://www.joelonsoftware.com/` | 200 | - | **1 -> 0** | no | 2789 | 447 | fixed 1 -> 0 |
| 221 | OSS Communities | `https://www.linuxfoundation.org/` | 200 | complete | **17 -> 3** | no | 4391 | 357 | -14 errs, 1 iframe |
| 222 | OSS Communities | `https://www.apache.org/` | 200 | complete | 0 | no | 704 | 370 | clean |
| 223 | OSS Communities | `https://www.cncf.io/` | 200 | complete | **8 -> 0** | no | 1495 | 452 | fixed 8 -> 0 |
| 224 | OSS Communities | `https://www.freebsd.org/` | 200 | complete | 0 | no | 777 | 237 | clean |
| 225 | OSS Communities | `https://www.openbsd.org/` | 200 | complete | 0 | no | 114 | 106 | clean |
| 226 | OSS Communities | `https://fedoraproject.org/` | 200 | complete | 0 | no | 545 | 493 | clean |
| 227 | OSS Communities | `https://ubuntu.com/` | 200 | complete | 0 | no | 1540 | 609 | clean, 1 dialog, 6 popover |
| 228 | OSS Communities | `https://nixos.org/` | 200 | complete | 0 | no | 325 | 126 | clean |
| 229 | OSS Communities | `https://ziglang.org/` | 200 | complete | 0 | no | 579 | 88 | clean |
| 230 | OSS Communities | `https://www.haskell.org/` | 200 | complete | 0 | no | 537 | 347 | clean |
| 231 | OSS Communities | `https://elixir-lang.org/` | 200 | complete | 0 | no | 855 | 231 | clean, 1 iframe |
| 232 | OSS Communities | `https://www.ruby-lang.org/en/` | 200 | complete | 0 | no | 2682 | 191 | clean, 1 dialog |
| 233 | OSS Communities | `https://www.blender.org/` | 403 | complete | 2 | no | 299 | 37 | HTTP 403, 1 iframe |
| 234 | OSS Communities | `https://www.videolan.org/` | 200 | complete | 0 | no | 2976 | 353 | clean |
| 235 | OSS Communities | `https://www.ffmpeg.org/` | 200 | complete | 0 | no | 1686 | 1152 | clean |
| 236 | Gov & Education | `https://www.usa.gov/` | 200 | complete | 0 | no | 1160 | 176 | clean |
| 237 | Gov & Education | `https://www.gov.uk/` | 200 | complete | 0 | no | 3222 | 245 | clean |
| 238 | Gov & Education | `https://www.cdc.gov/` | 200 | complete | **1 -> 0** | no | 2721 | 364 | fixed 1 -> 0, 1 iframe |
| 239 | Gov & Education | `https://www.fda.gov/` | 200 | complete | **4 -> 1** | no | 4434 | 310 | -3 errs |
| 240 | Gov & Education | `https://www.sec.gov/` | 200 | complete | **2 -> 1** | no | 1395 | 182 | -1 errs |
| 241 | Gov & Education | `https://www.nist.gov/` | 200 | complete | 2 | no | 1119 | 163 | 3 iframe |
| 242 | Gov & Education | `https://www.nsf.gov/` | 200 | complete | 0 | no | 2161 | 241 | clean, 1 iframe |
| 243 | Gov & Education | `https://www.mit.edu/` | 200 | complete | 0 | no | 1526 | 171 | clean |
| 244 | Gov & Education | `https://www.stanford.edu/` | 200 | complete | 1 | no | 7671 | 388 | 1 JS err |
| 245 | Gov & Education | `https://www.harvard.edu/` | 200 | complete | 0 | no | 2756 | 224 | clean |
| 246 | Gov & Education | `https://www.berkeley.edu/` | 200 | complete | 0 | no | 992 | 234 | clean |
| 247 | Gov & Education | `https://www.ox.ac.uk/` | 403 | complete | 2 | no | 642 | 10 | HTTP 403, 1 iframe |
| 248 | Gov & Education | `https://www.cam.ac.uk/` | 200 | complete | 0 | no | 1786 | 158 | clean, 2 iframe |
| 249 | Gov & Education | `https://ethz.ch/en.html` | 200 | complete | 1 | no | 5471 | 343 | 1 JS err, 1 iframe |
| 250 | Gov & Education | `https://www.coursera.org/` | 200 | complete | 1 | no | 13068 | 586 | 1 JS err, 3 iframe |
