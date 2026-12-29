# Real-World Open-Web Compatibility Audit (250 Public Sites)

Measured live crawl of **250 diverse public websites** across 15 categories using Marrow's pure-Blood Tier-2 engine with its honest default `Marrow/0.1` User-Agent (zero UA spoofing, zero stealth flags, zero CAPTCHA/Turnstile/bot-check bypasses). The original 50 public sites (`#1..#50`) and Phase 8 100-site corpus (`#1..#100`) are preserved verbatim for apples-to-apples historical tracking, alongside 150 new public sites (`#101..#250`) spanning developer docs & registries, cloud & AI platforms, SaaS marketing & productivity apps, modern web frameworks, e-commerce catalogs, global news & science publishing, reference encyclopedias, tech blogs & forums, open-source project portals, and government & universities.

## Methodology

- **Harness**: [`tools/web_audit.mjs`](../tools/web_audit.mjs) drives an isolated `marrowd` instance (`--threads 4 --max-workers 16 --settle-ms 1500`, `open --tier 2` + `console` + DOM readiness probe + `evict` via JSON-RPC, automatic crash detection/restart accounting).
- **Honest Identity**: Strict default `Marrow/0.1` UA with `Accept-Encoding: gzip, deflate, br`; HTTP 401/403/503 responses and anti-bot / Cloudflare Turnstile interstitials are logged transparently as `http_4xx_5xx` / `challenge_flagged` and never bypassed.
- **Historical Checkpoints**:
  - **Pre-Phase 7 (`c9bf882`)**: 50 sites (`2026-12-28T20:35:27Z`).
  - **Phase 7 (`v0.3.0`, `ab275cd`)**: 50 sites (`2026-12-28T21:12:56Z`).
  - **Phase 8 (`c6baa02`)**: 100 sites (`2026-12-28T23:45:24Z`).
  - **250-Site Baseline (`1774a3b`, `main`)**: 250 sites run live at `2026-12-29T16:21:18.898Z`. In the unrecovered baseline pass, `marrowd` crashed on `#113 graphql.org/learn/` (layout cache bounds panic) and `#79 www.figma.com` (unhandled promise rejection GC panic), leaving `181/250` opened; re-running the affected `#112..#175` slice cleanly yields the fair merged `1774a3b` baseline of **`235/250` opened**, **`2` daemon crashes**, and **`134/210 (63.8%)` clean 2xx**.
  - **Track 1B (`feat/webfit-250`)**: 250 sites run live at `2026-12-29T19:06:35.426Z` (`--concurrency 2 --timeout-ms 32000`).

## Summary: Apples-to-Apples Trajectory (`#1..#50`, `#1..#100`, and Full `#1..#250`)

### 50-Site & 100-Site Historical Progression

| Metric | Pre-P7 (`c9bf882`, 50) | Phase 7 (`ab275cd`, 50) | Phase 8 (`#1..#50`) | `1774a3b` (`#1..#50`) | **Track 1B (`#1..#50`)** | Phase 8 (`#1..#100`) | `1774a3b` (`#1..#100`) | **Track 1B (`#1..#100`)** |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Opened without transport/timeout error | 48 | 49 | 50 | 50 | **50 (100%)** | 100 | 99 | **100 (100%)** |
| HTTP 2xx responses | 45 | 46 | 47 | 47 | **47** | 90 | 89 | **91** |
| HTTP 4xx/5xx (bot-walled) | 3 | 3 | 3 | 3 | 3 | 10 | 10 | 9 |
| Scripts halted (heap/fuel cap) | 5 | 5 | 2 | 2 | **0** | 8 | 5 | **3** |
| DOM `readyState === "complete"` | 43 | 43 | 43 | 43 | **49** | 84 | 82 | **94** |
| **Clean 2xx sites (0 JS errors)** | 32 (71.1%) | 35 (76.1%) | 38 (80.9%) | 39/47 (83.0%) | **41/47 (87.2%)** | 60/90 (66.7%) | 69/89 (77.5%) | **76/91 (83.5%)** |
| Sites with >= 1 JS console error | 14 | 14 | 12 | 11 | **9** | 37 | 27 | **22** |

### Full 250-Site Honest-UA Scorecard (`1774a3b` Baseline vs. Track 1B `feat/webfit-250`)

| Metric | `1774a3b` Raw Pass | `1774a3b` Fair Merged Baseline | **Track 1B (`feat/webfit-250`)** | Delta vs. Fair Baseline |
|---|---:|---:|---:|---:|
| Total public sites crawled | 250 | 250 | **250** | 0 |
| **`marrowd` crashes / panics** | 1 (cascaded) | **2** | **0** | **-2** |
| **Opened without crash/transport/timeout error** | 181 (72.4%) | 235 (94.0%) | **246 (98.4%)** | **+11** |
| HTTP 2xx responses | 161 | 210 | **219** | **+9** |
| HTTP 4xx/5xx responses (bot-walled) | 20 | 25 | 27 | **+2** |
| Network / timeout / crash failures | 69 | 15 | **4** | **-11** |
| Anti-bot / challenge interstitials flagged | 2 | 2 | 3 | +1 |
| **Scripts halted (heap/fuel cap)** | 8 | 17 | **9** | **-8** |
| DOM `readyState === "complete"` | 156 | 197 | **221** | **+24** |
| **Clean 2xx sites with 0 JS errors** | 112/161 (69.6%) | 134/210 (63.8%) | **161/219 (73.5%)** | **+27 sites (+9.7 pp)** |
| Sites with >= 1 JS console error | 65 | 97 | **79** | **-18** |

*Note on raw total console error count (`527` -> `1059`): just as in Phase 8, recovering previously crashed/timed-out/halted heavy SPAs (`azure.microsoft.com`, `rei.com`, `postman.com`, `gog.com`, `atlassian.com`, `notion.so`, `theverge.com`, `newyorker.com`, `abc.net.au/news`) allows full client bundles to execute and emit downstream runtime logs where previously zero scripts finished. Simultaneously, **`27` net additional 2xx sites reached 0 JS errors** (`24` baseline-erroring 2xx sites burned down directly to `0`), `marrowd` crashes fell **`2 -> 0`**, script halts fell **`17 -> 9`** (**`0`** in `#1..#50`), and `readyState === "complete"` jumped **`197 -> 221`**.*

Live DOM feature census (Track 1B across 250 sites): **177 `<iframe>`**, **17 `<dialog>`**, and **119 `[popover]`** elements (**56 / 5 / 109** in `#1..#50`, **73 / 9 / 110** in `#1..#100`).

## Real-World Root Causes Burned Down (Track 1B Pure-Blood Fixes)

| # | Observed Failure Signature / Root Cause | Affected Real Sites | Pure-Blood Fix & Files |
|---:|---|---|---|
| 1 | **`marrowd` panic**: unhandled promise rejection GC sweep freed unrooted rejected promises before `hook("rejected", ...)` (`index 4294967295 out of bounds`) | `www.figma.com` | Root all `lost` unhandled promises in `vm.roots` before iterating hooks + bounds check in `Vm.promise_state` (`dom/tab.blood`, `dom/iframe.blood`, `dom/worker_api.blood`, `js/promise.blood`). |
| 2 | **`marrowd` panic**: detached/appended DOM node ID exceeded cached `LayoutCache.boxes`/`styles` (`index 1026 out of bounds`) | `graphql.org/learn/` | Bounds-guarded `cache.boxes[id]` / `cache.styles[id]` across all 11 layout, occlusion, visibility, and hit-test entrypoints (`dom/layout.blood`). |
| 3 | **Settle infinite hang**: perpetual `setInterval` / `requestAnimationFrame` loops bypassed `settle_budget` | `nytimes.com`, `abc.net.au/news`, `newyorker.com` | Enforce `settle_budget` at the top of `Tab.settle()` and `Tab.step_run()` stage 3 before timer/rAF/worker/broadcast pumps (`dom/tab.blood`). |
| 4 | **O(N^2) stylesheet re-parsing & eviction RSS retention**: repeated layout invalidations re-parsed `<style>` sheets and `Tab.close()` waited until frame return to drop VM buffers | `scientificamerican.com`, multi-site audits, `scale_gate.sh` | FNV-1a `style_sig` stylesheet parse cache + O(1) `map_push_u32` move (`dom/layout.blood`); `Vm.release_memory()` on `Tab.close()` (`js/vm.blood`, `dom/tab.blood`); zero-closure `Window.prototype` lazy Proxy cutting `scale_gate.sh` peak RSS below `main` (`252.2-254.9 MiB < 260 MiB`). |
| 5 | **Rive / Emscripten Wasm memory cap**: `WebAssembly.Memory(): initial size (262..266 pages) exceeds runtime limit (256 pages)` | `vite.dev`, `vitest.dev`, `neon.tech`, `1password.com`, `aws.amazon.com` | Raised `WASM_DEFAULT_MAX_PAGES` `256 -> 512` (32 MiB, still bounded by `vm.h.cap / 65536`) (`js/wasm.blood`). |
| 6 | **Inline Blob Workers & Worker globals**: stripped `Function.prototype.toString()` broke `URL.createObjectURL(new Blob([fn]))`; Workers missed `WorkerGlobalScope`, `OffscreenCanvas`, `indexedDB`, `SubtleCrypto`, `DOMMatrix` | `render.com`, `central.sonatype.com`, `patagonia.com`, `spectrum.ieee.org`, `openstreetmap.org`, `quantamagazine.org`, `propublica.org`, `berkeley.edu`, `mastodon.social` | Surgical `keep_src` for inline Blob/Worker scripts while preserving source release on ordinary bundles; `WorkerGlobalScope` / `DedicatedWorkerGlobalScope` / `WorkerNavigator` + worker-safe lazy exports; bumped `MAX_WORKER_FUEL` `25M -> 100M` (`dom/tab.blood`, `dom/extras.js`, `dom/worker_api.blood`). |
| 7 | **ECMAScript Annex B HTML comments & `Date.getYear/setYear`**: `<!--` / `-->` comments in classic scripts threw `SyntaxError`; legacy analytics called `Date.prototype.getYear()` | `slashdot.org`, `amazon.com`, `ethz.ch`, `apple.com` | Lexer Annex B B.1.3 `<!--` and BOL/post-newline `-->` gated on `!is_module` (preserving mid-line `n --> 0` and rejecting in ESM); Annex B `Date.prototype.getYear` / `setYear` (`js/lexer.blood`, `js/parser.blood`, `js/lib_date.blood`, `js/realm.blood`). |
| 8 | **OneTrust / Osano CMP infinite recursion**: monkey-patched `Element.prototype.setAttribute` / `getAttribute` triggered stack overflow inside `style`, `dataset`, `className`, `baseURI`, reflected attributes | `slack.com`, `render.com`, `central.sonatype.com`, `spectrum.ieee.org`, `linuxfoundation.org` | Captured primordial `_elGetAttr`/`_elSetAttr`/`_elRemAttr`/`_elHasAttr`/`_elAttrNames` for internal DOM reflections and `$.query`/`$.attr` in `Document.prototype.baseURI` (`dom/prelude.js`). |
| 9 | **Vue 3 Proxy `[[Get]]` invariant & Transcend `airgap.js` WebIDL descriptors**: non-writable/non-configurable internal slots broke Vue Proxies; privacy shims read `Object.getOwnPropertyDescriptor(Proto, prop).get` | `nuxt.com`, `rei.com`, `alpinejs.dev`, `patreon.com`, `canva.com` | Configurable/writable internal slots (`LS`, `HANDLERS`, `ID_DESC`, `cache()`); 21 WebIDL prototype getters (`NodeList.length`, `NamedNodeMap.length`, `Navigator`, `Attr`, `Request`, `Response`, `XMLHttpRequest`, `ValidityState`, `Event.isTrusted`, `window.closed/document`, `SVGElement.dataset`, etc.); un-bound `NamedNodeMap` Proxy iterator for `Array.prototype.values` polyfills (`dom/prelude.js`, `dom/extras.js`). |
| 10 | **Eager `Response.body` consumption**: accessing `res.body` immediately marked `bodyUsed = true` before reading | `nuxt.com` | Lazy `ReadableStream` `pull(c)` in `Response.prototype.body` so `bodyUsed` stays `false` until bytes are consumed (`dom/prelude.js`). |
| 11 | **Native BoringSSL WebCrypto `SubtleCrypto.digest`**: missing `crypto.subtle.digest('SHA-*', data)` | `datadoghq.com`, analytics/integrity libs | Added `mw_sha384` / `mw_sha512` in `native/shim.c`, bound in `vault/sys.blood`, exposed `$.plat(430)` in `dom/bridge.blood`, wired `SubtleCrypto` SHA-1/256/384/512 in `dom/platform.js`. |
| 12 | **CSSOM Geometry, `Intl.Locale`, `URL.username/password`, & Tier-2 Web APIs**: missing `DOMMatrix`/`DOMPoint`/`DOMQuad`/`WebKitCSSMatrix`, `Intl.Locale` + `longOffset`, `URL` credential setters, CSSOM rule subclasses, `CSS.highlights`, `Performance` as `EventTarget`, `HTMLInputElement.valueAsNumber` setter, cross-document auto-adopt, `blob:` dynamic ESM `import()`, and HTML-as-JS classic `<script src>` MIME skip | `openai.com`, `aws.amazon.com`, `cloud.google.com`, `abc.net.au/news`, `stanford.edu`, `whatwg.org`, `css-tricks.com` | Full Pure-Blood/DOM implementations in `js/lib_url.blood`, `dom/intl.js`, `dom/platform.js`, `dom/extras.js`, `dom/prelude.js`, and `dom/tab.blood`. |

## Top Remaining Error Buckets Across All 250 Public Sites (Track 1B)

| Hits | Sites | Error Signature |
|---:|---:|---|
| 17 | 17 | `[Cloudflare Turnstile] Unhandled error: TypeError , with debug info: u8cOF23H5Tc8sAbBbkkz1j8peH5W3hHPeutYiFRYCMA=$56z+Ib` |
| 11 | 11 | `Page scripts stopped: JavaScript heap limit exceeded` |
| 43 | 10 | `TypeError: undefined is not a function` |
| 40 | 5 | `Uncaught Error: Minified React error #418; visit <url> for the full message or use the non-minified dev environment for` |
| 68 | 4 | `Uncaught Subresource timed out (<url>` |
| 9 | 4 | `Uncaught (in promise) TypeError: Failed to fetch at marrow:prelude:1:1 at onFetch (marrow:prelude:1:1)` |
| 30 | 3 | `Uncaught RangeError: Invalid time value at ft (<url> at l (<url> at x (<url> at <url> at eval:1541:33` |
| 27 | 3 | `TypeError: Cannot read property 'document' of null` |
| 13 | 3 | `Uncaught Failed to fetch module: <url>` |
| 7 | 3 | `ReferenceError: jQuery is not defined` |
| 4 | 3 | `Uncaught RangeError: Maximum call stack size exceeded` |
| 5 | 2 | `TypeError: Cannot read property 'split' of undefined` |
| 4 | 2 | `Uncaught Error: Blocked a frame with origin "<url>" from accessing a cross-origin frame. at DOMException (marrow:prelude` |
| 2 | 2 | `TypeError: Cannot read property '1' of null` |
| 2 | 2 | `Uncaught Error: Minified React error #425; visit <url> for the full message or use the non-minified dev environment for` |

## Honest Breakdown of Bot-Walled, Non-Opened & Remaining Gaps

1. **Bot-walled HTTP 401/403/503 responses (27/250 sites)** & **anti-bot interstitials (3 flagged)**:
   Marrow strictly presents its honest `Marrow/0.1` User-Agent and never spoofs headers or solves/bypasses Turnstile/CAPTCHA challenges. Bot-walled domains: `apnews.com` (403), `www.npmjs.com` (403), `stackoverflow.com/questions` (403), `www.ebay.com` (403), `www.etsy.com` (403), `bookshop.org` (403), `www.economist.com` (403), `www.reuters.com` (401), `www.nih.gov` (403), `jsr.io` (403), `www.snowflake.com/en` (403), `www.canva.com` (403), `www.newegg.com` (403), `www.bhphotovideo.com` (403), `www.lego.com/en-us` (403), `www.microcenter.com` (403), `www.nytimes.com` (403), `www.bloomberg.com` (403), `www.ft.com` (403), `www.theatlantic.com` (403), `www.scientificamerican.com` (403), `www.britannica.com` (403), `www.merriam-webster.com` (403), `lemmy.world` (403), `medium.com` (403), `www.blender.org` (403), `www.ox.ac.uk` (403).
2. **Non-opened sites (4/250)**:
   - `#178 https://www.cnn.com/`: `timeout (32000ms)`
   - `#208 https://www.reddit.com/`: `timeout (32000ms)`
   - `#214 https://css-tricks.com/`: `timeout (32000ms)`
   - `#217 https://rachelbythebay.com/w/`: `network: cannot resolve rachelbythebay.com`
3. **Scripts halted under heap/fuel limits (9/250 sites, `0` in `#1..#50`)**:
   `#68 www.theverge.com`, `#70 www.wired.com`, `#79 www.figma.com`, `#117 openai.com`, `#120 aws.amazon.com`, `#128 www.databricks.com`, `#177 www.washingtonpost.com`, `#213 hashnode.com`, `#221 www.linuxfoundation.org`.
4. **Remaining Tier-2 open-web gaps for future tracks**:
   - **React hydration mismatches (`#418` / `#425`)** on locale/timezone/viewport-sensitive SSR pages (`notion.so`, `washingtonpost.com`, `stripe.com`).
   - **Third-party analytics / CORS `Failed to fetch` console noise** from offline or blocked telemetry endpoints (`dw.com`, `datadoghq.com`) and subresource timeout caps on >150-asset marketing portals (`atlassian.com`, `substack.com`).
   - **Ultra-heavy >2 MiB inline-worker source extraction** (`rei.com`) and inline HTML attribute handler edge syntax (`postman.com`).

## Cohort A: Original 50 Public Sites (`#1..#50`, `1774a3b` -> Track 1B)

| # | Category | URL | HTTP (Base -> After) | Ready | JS Errors (Base -> After) | Halted | Time (ms) | Nodes | Notes |
|---:|---|---|---:|:---:|---:|:---:|---:|---:|---|
| 1 | News & Media | `https://news.ycombinator.com/` | 200 | complete | 0 | no | 501 | 434 | clean |
| 2 | News & Media | `https://lobste.rs/` | 200 | complete | 0 | no | 392 | 421 | clean |
| 3 | News & Media | `https://www.npr.org/` | 200 | complete | **0 -> 10** | no | 13238 | 1636 | 23 iframe |
| 4 | News & Media | `https://www.bbc.com/news` | 200 | complete | **1 -> 0** | no | 8973 | 232 | fixed 1 -> 0, 3 iframe |
| 5 | News & Media | `https://www.theguardian.com/international` | 200 | complete | 5 | no | 5039 | 1263 | 1 iframe |
| 6 | News & Media | `https://apnews.com/` | 403 | complete | 2 | no | 485 | 10 | HTTP 403, 1 iframe |
| 7 | News & Media | `https://arstechnica.com/` | 200 | complete | 2 | no | 20142 | 389 | 19 iframe |
| 8 | Developer Docs | `https://developer.mozilla.org/en-US/` | 200 | complete | 0 | no | 688 | 186 | clean |
| 9 | Developer Docs | `https://docs.python.org/3/` | 200 | complete | 0 | no | 1871 | 289 | clean |
| 10 | Developer Docs | `https://doc.rust-lang.org/book/` | 200 | complete | 0 | no | 244 | 295 | clean |
| 11 | Developer Docs | `https://nodejs.org/en` | 200 | complete | 0 | no | 1034 | 87 | clean |
| 12 | Developer Docs | `https://go.dev/` | 200 | complete | 0 | no | 1033 | 366 | clean |
| 13 | Developer Docs | `https://www.typescriptlang.org/` | 200 | complete | 0 | no | 1176 | 248 | clean |
| 14 | Developer Docs | `https://sqlite.org/` | 200 | complete | 0 | no | 616 | 190 | clean |
| 15 | Registries | `https://pypi.org/` | 200 | complete | 1 | no | 2346 | 138 | 1 JS err |
| 16 | Registries | `https://crates.io/` | 200 | complete | 0 | no | 1131 | 0 | clean |
| 17 | Registries | `https://www.npmjs.com/` | 403 | complete | 2 | no | 252 | 10 | HTTP 403, 1 iframe |
| 18 | Registries | `https://pkg.go.dev/` | 200 | complete | 0 | no | 774 | 207 | 2 dialog |
| 19 | Registries | `https://rubygems.org/` | 200 | complete | 0 | no | 386 | 77 | 2 dialog |
| 20 | Registries | `https://packagist.org/` | 200 | complete | 0 | no | 1775 | 334 | clean |
| 21 | OSS Forges | `https://github.com/torvalds/linux` | 200 | complete | 0 | no | 1797 | 217 | 9 popover |
| 22 | OSS Forges | `https://gitlab.com/explore` | 200 | complete | 0 | no | 3356 | 376 | 99 popover |
| 23 | OSS Forges | `https://codeberg.org/` | 200 | complete | 0 | no | 1599 | 154 | clean |
| 24 | OSS Forges | `https://sr.ht/` | 200 | complete | 0 | no | 730 | 45 | clean |
| 25 | OSS Forges | `https://www.kernel.org/` | 200 | complete | 0 | no | 212 | 302 | clean |
| 26 | OSS Forges | `https://brew.sh/` | 200 | complete | 0 | no | 227 | 161 | clean |
| 27 | Frameworks | `https://react.dev/` | 200 | complete | 0 | no | 3904 | 246 | clean |
| 28 | Frameworks | `https://vuejs.org/` | 200 | complete | 0 | no | 845 | 238 | 1 iframe |
| 29 | Frameworks | `https://svelte.dev/` | 200 | complete | 0 | no | 1003 | 164 | clean |
| 30 | Frameworks | `https://nextjs.org/` | 200 | complete | 0 | no | 3624 | 132 | clean |
| 31 | Frameworks | `https://astro.build/` | 200 | complete | 0 | no | 590 | 271 | clean |
| 32 | Frameworks | `https://tailwindcss.com/` | 200 | complete | 0 | no | 4033 | 283 | clean |
| 33 | Gov & Reference | `https://en.wikipedia.org/wiki/WebAssembly` | 200 | complete | 0 | no | 1131 | 2193 | clean |
| 34 | Gov & Reference | `https://www.w3.org/` | 200 | complete | 0 | no | 1788 | 267 | clean |
| 35 | Gov & Reference | `https://www.iana.org/` | 200 | complete | 0 | no | 1057 | 103 | clean |
| 36 | Gov & Reference | `https://www.rfc-editor.org/` | 200 | complete | 0 | no | 3265 | 181 | clean |
| 37 | Gov & Reference | `https://www.nasa.gov/` | 200 | complete | 3 | no | 5549 | 223 | 2 iframe |
| 38 | Gov & Reference | `https://www.weather.gov/` | 200 | complete | 0 | no | 839 | 275 | clean |
| 39 | Blogs & Community | `https://jvns.ca/` | 200 | complete | 0 | no | 2524 | 1385 | clean |
| 40 | Blogs & Community | `https://simonwillison.net/` | 200 | complete | 0 | no | 1469 | 838 | clean |
| 41 | Blogs & Community | `https://martinfowler.com/` | 200 | complete | 0 | no | 684 | 398 | clean |
| 42 | Blogs & Community | `https://danluu.com/` | 200 | complete | 0 | no | 342 | 628 | clean |
| 43 | Blogs & Community | `https://dev.to/` | 200 | complete | 0 | no | 6438 | 635 | 1 iframe |
| 44 | Blogs & Community | `https://stackoverflow.com/questions` | 403 | complete | 2 | no | 257 | 0 | challenge, HTTP 403, 1 iframe |
| 45 | SaaS & Marketing | `https://stripe.com/` | 200 | complete | 12 | no | 10735 | 439 | 2 iframe |
| 46 | SaaS & Marketing | `https://linear.app/` | 200 | complete | 0 | no | 5977 | 193 | clean |
| 47 | SaaS & Marketing | `https://vercel.com/` | 200 | complete | 0 | no | 4959 | 284 | 1 popover |
| 48 | SaaS & Marketing | `https://www.cloudflare.com/` | 200 | complete | **1 -> 0** | no | 6285 | 236 | fixed 1 -> 0 |
| 49 | SaaS & Marketing | `https://supabase.com/` | 200 | - | **1 -> 0** | no | 8709 | 286 | fixed 1 -> 0 |
| 50 | SaaS & Marketing | `https://fly.io/` | 200 | complete | 0 | no | 1586 | 233 | 1 iframe, 1 dialog |

## Cohort B: Phase 8 Expansion Sites (`#51..#100`, `1774a3b` -> Track 1B)

| # | Category | URL | HTTP (Base -> After) | Ready | JS Errors (Base -> After) | Halted | Time (ms) | Nodes | Notes |
|---:|---|---|---:|:---:|---:|:---:|---:|---:|---|
| 51 | SaaS & Dev Docs | `https://docs.github.com/en` | 200 | complete | 0 | no | 891 | 169 | 1 dialog |
| 52 | SaaS & Dev Docs | `https://docs.docker.com/` | 200 | complete | 1 | no | 4177 | 174 | 1 iframe, 1 dialog |
| 53 | SaaS & Dev Docs | `https://kubernetes.io/` | 200 | complete | 0 | no | 4338 | 244 | 1 iframe |
| 54 | SaaS & Dev Docs | `https://vite.dev/` | 200 | complete | **10 -> 0** | no | 1482 | 219 | fixed 10 -> 0 |
| 55 | SaaS & Dev Docs | `https://esbuild.github.io/` | 200 | complete | 0 | no | 1772 | 191 | clean |
| 56 | SaaS & Dev Docs | `https://bun.sh/` | 200 | complete | 1 | no | 1260 | 725 | 1 JS err |
| 57 | SaaS & Dev Docs | `https://deno.com/` | 200 | complete | 0 | no | 2136 | 586 | clean |
| 58 | SaaS & Dev Docs | `https://redis.io/` | 200 | complete | 1 | no | 13690 | 765 | 1 JS err |
| 59 | SaaS & Dev Docs | `https://www.postgresql.org/` | 200 | complete | 0 | no | 1827 | 269 | clean |
| 60 | SaaS & Dev Docs | `https://webpack.js.org/` | 200 | complete | 0 | no | 1164 | 527 | clean |
| 61 | E-Commerce & Retail | `https://www.shopify.com/` | 200 | complete | 0 | no | 5755 | 336 | 1 iframe, 1 popover |
| 62 | E-Commerce & Retail | `https://www.ebay.com/` | 403 | complete | 0 | no | 182 | 7 | HTTP 403 |
| 63 | E-Commerce & Retail | `https://www.etsy.com/` | 403 | complete | 1 | no | 557 | 1 | challenge, HTTP 403, 1 iframe |
| 64 | E-Commerce & Retail | `https://www.ikea.com/us/en/` | 200 | complete | 0 | no | 12418 | 820 | clean |
| 65 | E-Commerce & Retail | `https://bandcamp.com/` | 200 | complete | 1 | no | 656 | 179 | 1 JS err |
| 66 | E-Commerce & Retail | `https://bookshop.org/` | 403 | complete | 2 | no | 305 | 10 | HTTP 403, 1 iframe |
| 67 | E-Commerce & Retail | `https://www.target.com/` | 200 | complete | 0 | no | 9059 | 237 | 2 iframe |
| 68 | News & Media | `https://www.theverge.com/` | 200 | halted | 19 | yes | 31602 | 1032 | halted (heap/fuel cap) |
| 69 | News & Media | `https://techcrunch.com/` | 200 | - | **1 -> 0** | no | 11905 | 777 | fixed 1 -> 0 |
| 70 | News & Media | `https://www.wired.com/` | 200 | halted | 2 | yes | 3696 | 368 | halted (heap/fuel cap) |
| 71 | News & Media | `https://www.aljazeera.com/` | 200 | complete | 0 | no | 8408 | 382 | 2 iframe |
| 72 | News & Media | `https://www.nature.com/` | **404 -> 200** | complete | 0 | no | 2550 | 11 | 1 dialog |
| 73 | News & Media | `https://www.economist.com/` | 403 | complete | 2 | no | 365 | 10 | HTTP 403, 1 iframe |
| 74 | News & Media | `https://www.reuters.com/` | 401 | complete | 1 | no | 349 | 7 | HTTP 401, 1 iframe |
| 75 | Dev Tools & Cloud | `https://sentry.io/` | 200 | complete | 0 | no | 3864 | 561 | clean |
| 76 | Dev Tools & Cloud | `https://render.com/` | 200 | complete | **2 -> 0** | no | 6986 | 428 | fixed 2 -> 0, 1 iframe |
| 77 | Dev Tools & Cloud | `https://railway.com/` | 200 | - | 0 | no | 4036 | 275 | clean |
| 78 | Dev Tools & Cloud | `https://neon.tech/` | 200 | complete | **10 -> 0** | no | 4741 | 228 | fixed 10 -> 0 |
| 79 | Dev Tools & Cloud | `https://www.figma.com/` | 200 | halted | 1 | yes | 4635 | 346 | halted (heap/fuel cap) |
| 80 | Dev Tools & Cloud | `https://www.notion.so/` | 200 | complete | **2 -> 261** | no | 12153 | 3 | 1 iframe |
| 81 | Dev Tools & Cloud | `https://planetscale.com/` | 200 | complete | 0 | no | 1473 | 356 | clean |
| 82 | Science & Gov | `https://arxiv.org/` | 200 | complete | 0 | no | 386 | 536 | clean |
| 83 | Science & Gov | `https://pubmed.ncbi.nlm.nih.gov/` | 200 | complete | 0 | no | 1968 | 123 | clean |
| 84 | Science & Gov | `https://www.nih.gov/` | 403 | complete | 0 | no | 105 | 4 | HTTP 403 |
| 85 | Science & Gov | `https://www.noaa.gov/` | 200 | complete | 0 | no | 1832 | 207 | clean |
| 86 | Science & Gov | `https://ocw.mit.edu/` | 200 | complete | 0 | no | 4425 | 1442 | clean |
| 87 | Science & Gov | `https://www.khanacademy.org/` | 200 | complete | 0 | no | 3099 | 168 | clean |
| 88 | Science & Gov | `https://archive.org/` | 200 | complete | **0 -> 2** | no | 14153 | 391 | 1 iframe |
| 89 | OSS Communities | `https://www.mozilla.org/en-US/` | 200 | complete | 0 | no | 1319 | 271 | 1 iframe |
| 90 | OSS Communities | `https://www.debian.org/` | **0 -> 200** | complete | **- -> 0** | no | 198 | 97 | recovered -> 200 clean |
| 91 | OSS Communities | `https://archlinux.org/` | 200 | complete | 0 | no | 911 | 256 | clean |
| 92 | OSS Communities | `https://www.python.org/` | 200 | complete | 0 | no | 2232 | 344 | clean |
| 93 | OSS Communities | `https://www.rust-lang.org/` | 200 | complete | 0 | no | 488 | 110 | clean |
| 94 | OSS Communities | `https://www.gnu.org/` | 200 | complete | 0 | no | 290 | 261 | clean |
| 95 | Frameworks | `https://lit.dev/` | 200 | complete | 0 | no | 847 | 181 | clean |
| 96 | Frameworks | `https://www.solidjs.com/` | 200 | complete | 0 | no | 857 | 317 | 1 iframe |
| 97 | Frameworks | `https://htmx.org/` | 200 | complete | 0 | no | 684 | 141 | 1 iframe |
| 98 | Frameworks | `https://preactjs.com/` | 200 | complete | 0 | no | 965 | 109 | clean |
| 99 | Frameworks | `https://alpinejs.dev/` | 200 | complete | 0 | no | 1499 | 67 | clean |
| 100 | Frameworks | `https://qwik.dev/` | 200 | complete | 0 | no | 931 | 111 | 1 dialog |

## Cohort C: Track 1B 150-Site Expansion (`#101..#250`, `1774a3b` -> Track 1B)

| # | Category | URL | HTTP (Base -> After) | Ready | JS Errors (Base -> After) | Halted | Time (ms) | Nodes | Notes |
|---:|---|---|---:|:---:|---:|:---:|---:|---:|---|
| 101 | Developer Docs & Registries | `https://docs.rs/` | 200 | complete | 0 | no | 432 | 83 | clean |
| 102 | Developer Docs & Registries | `https://hex.pm/` | 200 | complete | 0 | no | 883 | 252 | clean |
| 103 | Developer Docs & Registries | `https://www.nuget.org/` | 200 | complete | 0 | no | 1906 | 62 | clean |
| 104 | Developer Docs & Registries | `https://central.sonatype.com/` | 200 | complete | **2 -> 0** | no | 1795 | 207 | fixed 2 -> 0, 1 iframe |
| 105 | Developer Docs & Registries | `https://pub.dev/` | 200 | complete | 0 | no | 883 | 157 | clean |
| 106 | Developer Docs & Registries | `https://jsr.io/` | 403 | complete | 2 | no | 358 | 10 | HTTP 403, 1 iframe |
| 107 | Developer Docs & Registries | `https://hub.docker.com/` | 200 | - | 1 | no | 8159 | 215 | 1 JS err |
| 108 | Developer Docs & Registries | `https://docs.npmjs.com/` | 200 | complete | 1 | no | 2101 | 516 | 1 JS err |
| 109 | Developer Docs & Registries | `https://git-scm.com/doc` | 200 | complete | 0 | no | 396 | 268 | 1 dialog |
| 110 | Developer Docs & Registries | `https://llvm.org/docs/` | 200 | complete | 0 | no | 751 | 722 | clean |
| 111 | Developer Docs & Registries | `https://duckdb.org/docs/` | 200 | complete | 0 | no | 667 | 1173 | clean |
| 112 | Developer Docs & Registries | `https://clickhouse.com/docs` | **0 -> 200** | complete | **- -> 0** | no | 9575 | 284 | recovered -> 200 clean |
| 113 | Developer Docs & Registries | `https://graphql.org/learn/` | **0 -> 200** | complete | **- -> 0** | no | 698 | 186 | recovered -> 200 clean |
| 114 | Developer Docs & Registries | `https://opentelemetry.io/docs/` | **0 -> 200** | complete | **- -> 0** | no | 1997 | 2795 | recovered -> 200 clean, 2 iframe |
| 115 | Developer Docs & Registries | `https://cmake.org/documentation/` | 200 | complete | 0 | no | 1313 | 212 | 1 iframe |
| 116 | Cloud & AI | `https://huggingface.co/` | 200 | complete | 0 | no | 682 | 182 | 1 dialog |
| 117 | Cloud & AI | `https://openai.com/` | 200 | halted | **2 -> 1** | yes | 7156 | 238 | halted (heap/fuel cap), -1 errs |
| 118 | Cloud & AI | `https://www.anthropic.com/` | 200 | complete | 0 | no | 2078 | 127 | clean |
| 119 | Cloud & AI | `https://deepmind.google/` | 200 | complete | 0 | no | 7178 | 243 | 5 iframe |
| 120 | Cloud & AI | `https://aws.amazon.com/` | 200 | halted | **19 -> 1** | yes | 5377 | 187 | halted (heap/fuel cap), -18 errs |
| 121 | Cloud & AI | `https://cloud.google.com/` | 200 | complete | **9 -> 0** | no | 2495 | 2233 | fixed 9 -> 0 |
| 122 | Cloud & AI | `https://azure.microsoft.com/en-us/` | **0 -> 200** | complete | **- -> 21** | no | 23931 | 398 | recovered -> 200 |
| 123 | Cloud & AI | `https://www.digitalocean.com/` | 200 | complete | **1 -> 0** | no | 7427 | 322 | fixed 1 -> 0, 1 iframe |
| 124 | Cloud & AI | `https://www.hetzner.com/` | 200 | complete | 0 | no | 5127 | 233 | clean |
| 125 | Cloud & AI | `https://modal.com/` | 200 | complete | **1 -> 0** | no | 5806 | 288 | fixed 1 -> 0, 1 dialog |
| 126 | Cloud & AI | `https://replicate.com/` | 200 | complete | **2 -> 1** | no | 6878 | 299 | -1 errs |
| 127 | Cloud & AI | `https://ollama.com/` | 200 | complete | 0 | no | 442 | 121 | clean |
| 128 | Cloud & AI | `https://www.databricks.com/` | 200 | halted | **4 -> 2** | yes | 5030 | 750 | halted (heap/fuel cap), -2 errs |
| 129 | Cloud & AI | `https://www.snowflake.com/en/` | 403 | complete | 2 | no | 451 | 10 | HTTP 403, 1 iframe |
| 130 | Cloud & AI | `https://www.netlify.com/` | 200 | complete | 0 | no | 3894 | 223 | 2 iframe, 1 dialog, 1 popover |
| 131 | SaaS & Marketing | `https://slack.com/` | 200 | complete | **1 -> 0** | no | 12250 | 827 | fixed 1 -> 0, 6 iframe |
| 132 | SaaS & Marketing | `https://www.dropbox.com/` | 200 | - | **15 -> 1** | no | 10532 | 424 | -14 errs |
| 133 | SaaS & Marketing | `https://www.atlassian.com/` | 200 | complete | **51 -> 50** | no | 5669 | 535 | -1 errs, 1 iframe |
| 134 | SaaS & Marketing | `https://www.datadoghq.com/` | 200 | complete | **3 -> 208** | no | 6247 | 1253 | 4 iframe |
| 135 | SaaS & Marketing | `https://www.twilio.com/en-us` | 200 | complete | 0 | no | 10682 | 912 | clean |
| 136 | SaaS & Marketing | `https://www.postman.com/` | 200 | - | **0 -> 106** | no | 12755 | 257 | 106 JS err |
| 137 | SaaS & Marketing | `https://posthog.com/` | 200 | - | **0 -> 2** | no | 14028 | 422 | 2 JS err |
| 138 | SaaS & Marketing | `https://www.raycast.com/` | 200 | complete | 0 | no | 8103 | 405 | clean |
| 139 | SaaS & Marketing | `https://resend.com/` | 200 | - | 0 | no | 12279 | 614 | clean |
| 140 | SaaS & Marketing | `https://clerk.com/` | 200 | - | 1 | no | 23956 | 285 | 1 JS err |
| 141 | SaaS & Marketing | `https://www.airtable.com/` | **0 -> 200** | complete | **- -> 0** | no | 12368 | 560 | recovered -> 200 clean |
| 142 | SaaS & Marketing | `https://miro.com/` | 200 | - | **0 -> 2** | no | 10886 | 236 | 2 JS err |
| 143 | SaaS & Marketing | `https://www.canva.com/` | 403 | complete | 3 | no | 443 | 7 | HTTP 403, 1 iframe |
| 144 | SaaS & Marketing | `https://calendly.com/` | 200 | complete | **4 -> 1** | no | 9343 | 359 | -3 errs, 2 iframe |
| 145 | SaaS & Marketing | `https://1password.com/` | 200 | complete | **6 -> 4** | no | 3659 | 275 | -2 errs, 1 iframe |
| 146 | Frameworks | `https://angular.dev/` | 200 | complete | **1 -> 0** | no | 1396 | 114 | fixed 1 -> 0 |
| 147 | Frameworks | `https://nuxt.com/` | 200 | complete | **15 -> 0** | no | 6361 | 355 | fixed 15 -> 0 |
| 148 | Frameworks | `https://remix.run/` | 200 | complete | **5 -> 0** | no | 3805 | 118 | fixed 5 -> 0 |
| 149 | Frameworks | `https://emberjs.com/` | 200 | complete | 0 | no | 1372 | 160 | clean |
| 150 | Frameworks | `https://www.djangoproject.com/` | 200 | complete | 0 | no | 3656 | 190 | clean |
| 151 | Frameworks | `https://rubyonrails.org/` | 200 | complete | 0 | no | 437 | 107 | clean |
| 152 | Frameworks | `https://laravel.com/` | 200 | complete | 0 | no | 2648 | 210 | 2 iframe, 1 dialog |
| 153 | Frameworks | `https://fastapi.tiangolo.com/` | 200 | complete | **1 -> 0** | no | 5248 | 947 | fixed 1 -> 0, 1 iframe |
| 154 | Frameworks | `https://spring.io/` | 200 | complete | 1 | no | 2257 | 212 | 1 JS err |
| 155 | Frameworks | `https://phoenixframework.org/` | 200 | complete | 0 | no | 3244 | 85 | 1 iframe |
| 156 | Frameworks | `https://playwright.dev/` | **0 -> 200** | complete | **- -> 0** | no | 647 | 142 | recovered -> 200 clean |
| 157 | Frameworks | `https://vitest.dev/` | 200 | complete | **10 -> 0** | no | 937 | 117 | fixed 10 -> 0 |
| 158 | Frameworks | `https://storybook.js.org/` | 200 | complete | 0 | no | 5516 | 282 | clean |
| 159 | Frameworks | `https://threejs.org/` | 200 | complete | 0 | no | 901 | 339 | 1 dialog, 1 popover |
| 160 | Frameworks | `https://d3js.org/` | 200 | complete | 0 | no | 909 | 61 | clean |
| 161 | E-Commerce & Retail | `https://www.amazon.com/` | 200 | complete | **4 -> 3** | no | 4865 | 217 | -1 errs, 1 iframe |
| 162 | E-Commerce & Retail | `https://www.walmart.com/` | 200 | complete | 0 | no | 9295 | 159 | 2 iframe |
| 163 | E-Commerce & Retail | `https://www.bestbuy.com/` | 200 | complete | 3 | no | 5413 | 31 | 1 iframe |
| 164 | E-Commerce & Retail | `https://www.newegg.com/` | 403 | complete | 2 | no | 405 | 10 | HTTP 403, 1 iframe |
| 165 | E-Commerce & Retail | `https://www.adafruit.com/` | 200 | complete | 0 | no | 5515 | 146 | clean |
| 166 | E-Commerce & Retail | `https://www.sparkfun.com/` | 200 | complete | 1 | no | 5828 | 1424 | 1 iframe |
| 167 | E-Commerce & Retail | `https://www.bhphotovideo.com/` | 403 | complete | 2 | no | 386 | 10 | HTTP 403, 1 iframe |
| 168 | E-Commerce & Retail | `https://www.rei.com/` | 200 | complete | **17 -> 5** | no | 8088 | 2695 | -12 errs, 1 iframe |
| 169 | E-Commerce & Retail | `https://www.patagonia.com/home/` | 200 | - | **18 -> 1** | no | 12292 | 1496 | -17 errs |
| 170 | E-Commerce & Retail | `https://www.nike.com/` | 200 | complete | **1 -> 5** | no | 9654 | 457 | 3 iframe |
| 171 | E-Commerce & Retail | `https://www.lego.com/en-us` | 403 | complete | 2 | no | 342 | 10 | HTTP 403, 1 iframe |
| 172 | E-Commerce & Retail | `https://www.apple.com/` | 200 | complete | **4 -> 1** | no | 1712 | 859 | -3 errs |
| 173 | E-Commerce & Retail | `https://store.steampowered.com/` | **0 -> 200** | complete | **- -> 0** | no | 3344 | 682 | recovered -> 200 clean |
| 174 | E-Commerce & Retail | `https://www.gog.com/en/` | 200 | complete | **0 -> 89** | no | 16333 | 256 | 89 JS err |
| 175 | E-Commerce & Retail | `https://www.microcenter.com/` | 403 | complete | 2 | no | 450 | 10 | HTTP 403, 1 iframe |
| 176 | News & Media | `https://www.nytimes.com/` | **0 -> 403** | complete | **- -> 0** | no | 450 | 15 | challenge, HTTP 403, 1 iframe |
| 177 | News & Media | `https://www.washingtonpost.com/` | 200 | halted | **4 -> 14** | yes | 8282 | 808 | halted (heap/fuel cap) |
| 178 | News & Media | `https://www.cnn.com/` | 0 | fail | - | no | 32008 | 0 | timeout (32000ms) |
| 179 | News & Media | `https://www.bloomberg.com/` | **200 -> 403** | complete | 1 | no | 5761 | 22 | HTTP 403, 4 iframe |
| 180 | News & Media | `https://www.ft.com/` | 403 | complete | 2 | no | 297 | 32 | HTTP 403, 1 iframe |
| 181 | News & Media | `https://www.theatlantic.com/` | 403 | complete | **42 -> 0** | no | 3556 | 10 | HTTP 403 |
| 182 | News & Media | `https://www.newyorker.com/` | **0 -> 200** | - | **- -> 0** | no | 17225 | 540 | recovered -> 200 clean |
| 183 | News & Media | `https://www.scientificamerican.com/` | **0 -> 403** | complete | **- -> 0** | no | 21511 | 11 | HTTP 403 |
| 184 | News & Media | `https://www.quantamagazine.org/` | 200 | complete | **1 -> 0** | no | 2905 | 426 | fixed 1 -> 0 |
| 185 | News & Media | `https://spectrum.ieee.org/` | 200 | complete | **7 -> 2** | no | 15834 | 709 | -5 errs, 14 iframe |
| 186 | News & Media | `https://www.technologyreview.com/` | 200 | complete | **9 -> 37** | no | 11549 | 70 | 8 iframe |
| 187 | News & Media | `https://www.dw.com/en/top-stories/s-9097` | 200 | complete | **36 -> 37** | no | 4959 | 308 | 5 iframe, 1 popover |
| 188 | News & Media | `https://www.abc.net.au/news` | **0 -> 200** | - | **- -> 0** | no | 8173 | 903 | recovered -> 200 clean |
| 189 | News & Media | `https://www.cbc.ca/news` | 200 | - | **4 -> 1** | no | 12807 | 421 | -3 errs |
| 190 | News & Media | `https://www.propublica.org/` | 200 | complete | **1 -> 0** | no | 5240 | 328 | fixed 1 -> 0, 1 iframe |
| 191 | Reference & Encyclopedias | `https://en.wiktionary.org/wiki/Wiktionary:Main_Page` | 200 | complete | 0 | no | 1712 | 1240 | clean |
| 192 | Reference & Encyclopedias | `https://www.wikidata.org/wiki/Wikidata:Main_Page` | 200 | complete | 0 | no | 1649 | 532 | clean |
| 193 | Reference & Encyclopedias | `https://commons.wikimedia.org/wiki/Main_Page` | 200 | complete | 0 | no | 1413 | 807 | clean |
| 194 | Reference & Encyclopedias | `https://www.britannica.com/` | 403 | complete | 2 | no | 335 | 10 | HTTP 403, 1 iframe |
| 195 | Reference & Encyclopedias | `https://plato.stanford.edu/` | 200 | complete | 0 | no | 460 | 95 | clean |
| 196 | Reference & Encyclopedias | `https://mathworld.wolfram.com/` | 200 | complete | 0 | no | 1332 | 63 | clean |
| 197 | Reference & Encyclopedias | `https://www.merriam-webster.com/` | 403 | complete | 2 | no | 297 | 10 | HTTP 403, 1 iframe |
| 198 | Reference & Encyclopedias | `https://www.oed.com/` | 200 | complete | 1 | no | 3423 | 259 | 1 iframe |
| 199 | Reference & Encyclopedias | `https://caniuse.com/` | 200 | complete | 0 | no | 6354 | 157 | 3 iframe |
| 200 | Reference & Encyclopedias | `https://www.unicode.org/` | 200 | complete | 0 | no | 7567 | 134 | 1 iframe |
| 201 | Reference & Encyclopedias | `https://tc39.es/` | 200 | complete | 0 | no | 438 | 177 | clean |
| 202 | Reference & Encyclopedias | `https://whatwg.org/` | 200 | complete | **1 -> 0** | no | 476 | 24 | fixed 1 -> 0 |
| 203 | Reference & Encyclopedias | `https://www.openstreetmap.org/` | 200 | complete | **1 -> 0** | no | 1748 | 100 | fixed 1 -> 0 |
| 204 | Reference & Encyclopedias | `https://openlibrary.org/` | 200 | complete | 0 | no | 3620 | 211 | 2 iframe |
| 205 | Reference & Encyclopedias | `https://www.gutenberg.org/` | 200 | complete | 0 | no | 87 | 173 | clean |
| 206 | Blogs & Community | `https://lwn.net/` | 200 | complete | 0 | no | 660 | 243 | clean |
| 207 | Blogs & Community | `https://slashdot.org/` | 200 | complete | **3 -> 0** | no | 2863 | 578 | fixed 3 -> 0, 1 iframe |
| 208 | Blogs & Community | `https://www.reddit.com/` | 0 | fail | - | no | 32006 | 0 | timeout (32000ms) |
| 209 | Blogs & Community | `https://lemmy.world/` | 403 | complete | 2 | no | 309 | 10 | HTTP 403, 1 iframe |
| 210 | Blogs & Community | `https://mastodon.social/explore` | 200 | - | **1 -> 0** | no | 11677 | 409 | fixed 1 -> 0 |
| 211 | Blogs & Community | `https://medium.com/` | 403 | complete | 0 | no | 3573 | 11 | HTTP 403 |
| 212 | Blogs & Community | `https://substack.com/` | 200 | complete | 54 | no | 5083 | 76 | 1 iframe |
| 213 | Blogs & Community | `https://hashnode.com/` | 200 | halted | 1 | yes | 1706 | 302 | halted (heap/fuel cap) |
| 214 | Blogs & Community | `https://css-tricks.com/` | **200 -> 0** | fail | **1 -> -** | no | 32007 | 0 | timeout (32000ms) |
| 215 | Blogs & Community | `https://www.smashingmagazine.com/` | 200 | complete | 0 | no | 727 | 437 | clean |
| 216 | Blogs & Community | `https://overreacted.io/` | 200 | complete | 0 | no | 1218 | 64 | clean |
| 217 | Blogs & Community | `https://rachelbythebay.com/w/` | 0 | fail | - | no | 142 | 0 | network: cannot resolve rachelbythebay.com |
| 218 | Blogs & Community | `https://antirez.com/latest/0` | 200 | complete | 0 | no | 2223 | 407 | clean |
| 219 | Blogs & Community | `https://paulgraham.com/articles.html` | 200 | complete | 0 | no | 1278 | 488 | clean |
| 220 | Blogs & Community | `https://www.joelonsoftware.com/` | 200 | - | **11 -> 1** | no | 5168 | 447 | -10 errs |
| 221 | OSS Communities | `https://www.linuxfoundation.org/` | 200 | halted | **4 -> 17** | yes | 4549 | 370 | halted (heap/fuel cap) |
| 222 | OSS Communities | `https://www.apache.org/` | 200 | complete | 0 | no | 1707 | 370 | clean |
| 223 | OSS Communities | `https://www.cncf.io/` | 200 | complete | **1 -> 8** | no | 1131 | 507 | 8 JS err |
| 224 | OSS Communities | `https://www.freebsd.org/` | 200 | complete | 0 | no | 818 | 237 | clean |
| 225 | OSS Communities | `https://www.openbsd.org/` | 200 | complete | 0 | no | 181 | 106 | clean |
| 226 | OSS Communities | `https://fedoraproject.org/` | 200 | complete | 0 | no | 499 | 493 | clean |
| 227 | OSS Communities | `https://ubuntu.com/` | 200 | complete | 0 | no | 8599 | 610 | 1 dialog, 6 popover |
| 228 | OSS Communities | `https://nixos.org/` | 200 | complete | 0 | no | 324 | 126 | clean |
| 229 | OSS Communities | `https://ziglang.org/` | 200 | complete | 0 | no | 664 | 88 | clean |
| 230 | OSS Communities | `https://www.haskell.org/` | 200 | complete | 0 | no | 516 | 347 | clean |
| 231 | OSS Communities | `https://elixir-lang.org/` | 200 | complete | 0 | no | 858 | 231 | 1 iframe |
| 232 | OSS Communities | `https://www.ruby-lang.org/en/` | 200 | complete | 0 | no | 2711 | 191 | 1 dialog |
| 233 | OSS Communities | `https://www.blender.org/` | 403 | complete | 2 | no | 411 | 37 | HTTP 403, 1 iframe |
| 234 | OSS Communities | `https://www.videolan.org/` | 200 | complete | 0 | no | 2771 | 352 | clean |
| 235 | OSS Communities | `https://www.ffmpeg.org/` | 200 | complete | 0 | no | 1678 | 1152 | clean |
| 236 | Gov & Education | `https://www.usa.gov/` | 200 | complete | 0 | no | 1028 | 176 | clean |
| 237 | Gov & Education | `https://www.gov.uk/` | 200 | complete | 0 | no | 3205 | 246 | clean |
| 238 | Gov & Education | `https://www.cdc.gov/` | 200 | complete | **2 -> 1** | no | 4409 | 364 | -1 errs, 1 iframe |
| 239 | Gov & Education | `https://www.fda.gov/` | 200 | complete | 4 | no | 1265 | 287 | 4 JS err |
| 240 | Gov & Education | `https://www.sec.gov/` | 200 | complete | 2 | no | 1645 | 182 | 2 JS err |
| 241 | Gov & Education | `https://www.nist.gov/` | 200 | complete | 2 | no | 1317 | 163 | 3 iframe |
| 242 | Gov & Education | `https://www.nsf.gov/` | 200 | complete | 0 | no | 2299 | 241 | 1 iframe |
| 243 | Gov & Education | `https://www.mit.edu/` | 200 | complete | 0 | no | 1421 | 171 | clean |
| 244 | Gov & Education | `https://www.stanford.edu/` | 200 | complete | **10 -> 1** | no | 10091 | 388 | -9 errs |
| 245 | Gov & Education | `https://www.harvard.edu/` | 200 | complete | 0 | no | 4208 | 224 | clean |
| 246 | Gov & Education | `https://www.berkeley.edu/` | 200 | complete | **1 -> 0** | no | 1299 | 234 | fixed 1 -> 0 |
| 247 | Gov & Education | `https://www.ox.ac.uk/` | 403 | complete | 2 | no | 564 | 10 | HTTP 403, 1 iframe |
| 248 | Gov & Education | `https://www.cam.ac.uk/` | 200 | complete | 0 | no | 1745 | 158 | 2 iframe |
| 249 | Gov & Education | `https://ethz.ch/en.html` | 200 | complete | **2 -> 1** | no | 7302 | 343 | -1 errs, 1 iframe |
| 250 | Gov & Education | `https://www.coursera.org/` | 200 | complete | **0 -> 1** | no | 13574 | 586 | 1 iframe |
