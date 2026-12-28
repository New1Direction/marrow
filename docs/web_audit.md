# Real-World Open-Web Compatibility Audit

Measured live crawl of **50 diverse public websites** across 8 categories using Marrow's Tier-2 engine with its honest default `Marrow/0.1` User-Agent (zero UA spoofing, zero CAPTCHA/Turnstile/bot-check bypasses).

## Methodology

- **Harness**: [`tools/web_audit.mjs`](../tools/web_audit.mjs) drives a fresh isolated `marrowd` instance per run (`--settle-ms 400`, per-site 20s timeout, one clean profile per site, `open` + `console` + DOM readiness probe via JSON-RPC).
- **Honest Identity**: Strict default `Marrow/0.1` UA; HTTP 403 / Cloudflare Turnstile / anti-bot interstitials are recorded honestly as `http_4xx_5xx` / `challenge_flagged` and never bypassed.
- **Baseline (`BEFORE`)**: Commit `c9bf882` (before Phase 7 Track 2 changes), run at `2026-12-28T20:35:27.540Z`.
- **Post-Fix (`AFTER`)**: Branch `feat/openweb` (after Wasm SIMD128, cooperative Web Workers, native depth-4 nested & child module iframes, `<dialog>` + Popover API, and real-audit Web API burn-down fixes), run at `2026-12-28T21:12:56.386Z`.

## Summary: Before vs. After (50 Public Sites)

| Metric | Before (`c9bf882`) | After (`feat/openweb`) | Delta |
|---|---:|---:|---:|
| Total public sites crawled | 50 | 50 | 0 |
| Opened without transport/timeout error | 48 | 49 | +1 |
| HTTP 2xx responses | 45 | 46 | +1 |
| HTTP 4xx/5xx responses (incl. bot-walled 403s) | 3 | 3 | 0 |
| Network/timeout failures | 2 | 1 | -1 |
| Anti-bot / challenge interstitials flagged | 1 | 1 | 0 |
| DOM `readyState === "complete"` | 43 | 43 | 0 |
| **Clean 2xx sites with 0 JS errors** | **32** | **35** | **+3** |
| Sites with >= 1 JS console error | 14 | 14 | 0 |
| Scripts halted (32 MiB heap cap / fuel cap) | 5 | 5 | 0 |
| **Total JS console errors across all 50 sites** | **85** | **67** | **-18 (-21.2%)** |

Live DOM feature census across the 50 crawled sites (post-fix): **7 `<iframe>`**, **11 `<dialog>`**, and **10 `[popover]`** elements present in real initial page DOMs.

## Measured Error Burn-Down (Baseline Failures Fixed)

Every Web API fix landed in Track 2 was traced directly to observed runtime errors in the 50-site `BEFORE` crawl:

| Baseline Failure Pattern | Affected Site(s) | Baseline Hits | Post-Fix Hits | Root Cause & Fix |
|---|---|---:|---:|---|
| `Element.prototype.removeAttributeNode` / live `NamedNodeMap` | `linear.app` | 22 | **0** | Missing `removeAttributeNode` / `setAttributeNode` and static `element.attributes` snapshot broke DOM sanitization & hydration (`linear.app` dropped `23 -> 1` errors). Implemented lazy `Attr` + live `NamedNodeMap` proxy in `dom/extras.js`. |
| `ReferenceError: escape / unescape is not defined` | `gitlab.com`, `arstechnica.com`, `www.rfc-editor.org`, `www.nasa.gov` | 6 | **0** | Missing Annex B global `escape()` / `unescape()` (`www.rfc-editor.org` `1 -> 0`, `gitlab.com` no longer halted). Added native UTF-16/Latin-1 implementations in `js/lib_core.blood`. |
| `ReferenceError: BroadcastChannel is not defined` | `www.npr.org` | 5 | **0** | Missing same-origin in-tab `BroadcastChannel` (`www.npr.org` `11 -> 8`). Added lazy `BroadcastChannel` with structured clone delivery in `dom/extras.js`. |
| `TypeError: Cannot redefine property: _as` (`document.adoptedStyleSheets`) | `linear.app` | 1 | **0** | `cache(this, '_as', ...)` defined non-configurable `_as`, causing setter assignment `document.adoptedStyleSheets = [...]` to throw. Fixed property definition in `dom/prelude.js`. |
| `SyntaxError: Unsupported Unicode property: Cased` (`\p{Cased}`) | `nodejs.org` | 1 | **0** | Regex Unicode property parser lacked `Cased` (`nodejs.org` `1 -> 0`). Added `Cased` alias (`Lu \| Ll \| Lt`) in `js/regex.blood`. |
| `Iterator.prototype.find` (`undefined is not a function`) | `astro.build` | 1 | **0** | Astro's bundle called `querySelectorAll(...).values().find(...)` (`astro.build` `1 -> 0`). Added lazy ES2025 `Iterator.prototype` helpers (`map`, `filter`, `take`, `drop`, `flatMap`, `find`, `some`, `every`, `forEach`, `reduce`, `toArray`) in `dom/extras.js`. |
| `Date.prototype.toGMTString` (`undefined is not a function`) | `www.bbc.com` | 1 | **0** | Missing Annex B alias `Date.prototype.toGMTString === Date.prototype.toUTCString`. Wired in `js/realm.blood`. |
| `ReferenceError: event is not defined` (`window.event`) | `www.nasa.gov` | 1 | **0** | Legacy inline/listener code referenced global `window.event` during dispatch (`www.nasa.gov` `6 -> 3`). Bound/restored `W.event` around event dispatch in `dom/prelude.js` & `dom/extras.js`. |
| `MessageChannel` / `MessagePort` (`undefined is not a function`) | `arstechnica.com` | 1 | **0** | Scheduler/hydration code expected `MessageChannel` (`arstechnica.com` `5 -> 4`). Added lazy `MessageChannel` + `MessagePort` in `dom/extras.js`. |
| `DOMTokenList.prototype.supports` (`relList.supports('modulepreload')`) | Modern bundlers (Vite / modulepreload checks) | verified | **0** | Added lazy `DOMTokenList.prototype.supports()` for `<link rel>`, `<a rel>`, and `<iframe sandbox>` in `dom/extras.js`. |

### Note on Live-Crawl Variance

Because both runs crawl live public websites with an honest `Marrow/0.1` User-Agent, a handful of sites changed between snapshots due to live content or deeper script execution after earlier errors cleared:

- **`dev.to`**: Timed out on baseline (`0`), opened cleanly `HTTP 200` with `0` JS errors post-fix.
- **`nodejs.org`**, **`astro.build`**, **`www.rfc-editor.org`**: Improved from `1` JS error to **`0` JS errors** (clean 2xx).
- **`linear.app`**: Improved from `23` JS errors to `1` (only the intentional 32 MiB per-tab JS heap cap).
- **`gitlab.com`**: No longer hits the 32 MiB heap cap (`stopped: true -> false`, errors `3 -> 2`).
- **`www.theguardian.com`** (`0 -> 7`), **`stripe.com`** (`1 -> 4`), **`www.cloudflare.com`** (`1 -> 2`), and 403 Turnstile pages **`apnews.com`** / **`www.npmjs.com`** (`0 -> 2`): Live script/bundle variance and deeper script execution surfaced downstream issues (TDZ ordering in bundled ESM chunks, React hydration mismatch `#418`/`#423`, read-only `Element.part` setter, and Turnstile checks on HTTP 403 pages which Marrow intentionally does not bypass).

## Top Error Buckets (Before vs. After)

### Before (`c9bf882`, 85 total errors)

| Hits | Sites | Error Signature |
|---:|---:|---|
| 27 | 7 | `TypeError: undefined is not a function` |
| 5 | 5 | `Page scripts stopped: JavaScript heap limit exceeded` |
| 3 | 3 | `ReferenceError: unescape is not defined` |
| 3 | 2 | `ReferenceError: escape is not defined` |
| 24 | 1 | `Uncaught Error: Minified React error #418; visit <url> for the full message or use the non-minified dev environment for ` |
| 5 | 1 | `ReferenceError: BroadcastChannel is not defined` |
| 2 | 1 | `Uncaught (in promise) undefined` |
| 2 | 1 | `ReferenceError: gtag is not defined` |
| 2 | 1 | `Error fetching xid TypeError: Failed to fetch at marrow:prelude:1:1 at onFetch (marrow:prelude:1:1)` |
| 2 | 1 | `ReferenceError: jQuery is not defined` |
| 1 | 1 | `Uncaught Error: Minified React error #423; visit <url> for the full message or use the non-minified dev environment for ` |
| 1 | 1 | `Unhandled promise rejection RangeError: Maximum call stack size exceeded at Lr (<url> at rn (<url> at <url> at <url> at ` |
| 1 | 1 | `SyntaxError: Invalid regular expression: Unsupported Unicode property: Cased (https://nodejs.` |
| 1 | 1 | `Uncaught (in promise) Error: No ad placements found. at w (<url> at <url>` |
| 1 | 1 | `TypeError: Cannot read property 'cse' of undefined` |

### After (`feat/openweb`, 67 total errors)

| Hits | Sites | Error Signature |
|---:|---:|---|
| 5 | 5 | `Page scripts stopped: JavaScript heap limit exceeded` |
| 3 | 3 | `TypeError: undefined is not a function` |
| 2 | 2 | `Uncaught Error: Minified React error #423; visit <url> for the full message or use the non-minified dev environment for ` |
| 2 | 2 | `[Cloudflare Turnstile] Unhandled error: TypeError , with debug info: /7zjsLMetxHnZfIOlbzyAhQumF5fexYppV26GSmbNQo=$9jh6zy` |
| 23 | 1 | `Uncaught Error: Minified React error #418; visit <url> for the full message or use the non-minified dev environment for ` |
| 2 | 1 | `Uncaught (in promise) undefined` |
| 2 | 1 | `ReferenceError: gtag is not defined` |
| 2 | 1 | `ReferenceError: Cannot access 'Me' before initialization at default (<url> at i (<url>` |
| 2 | 1 | `TypeError: Cannot read property '0' of undefined` |
| 2 | 1 | `Error fetching xid TypeError: Failed to fetch at marrow:prelude:1:1 at onFetch (marrow:prelude:1:1)` |
| 2 | 1 | `ReferenceError: jQuery is not defined` |
| 1 | 1 | `Uncaught (in promise) RangeError: Invalid array or string length at <url> at <url> at <url> at <url> at <url> at F (<url` |
| 1 | 1 | `TypeError: Cannot read property '1' of null` |
| 1 | 1 | `Unhandled promise rejection RangeError: Maximum call stack size exceeded at Lr (<url> at rn (<url> at <url> at <url> at ` |
| 1 | 1 | `Uncaught InvalidCharacterError: The tag name provided ('_') is not a valid name.` |

## Honest Remaining Open-Web Gaps

1. **32 MiB per-tab JS heap cap (`scripts_stopped`)**: Heavy client-rendered marketing/media bundles (`www.npr.org`, `www.bbc.com`, `arstechnica.com`, `linear.app`, `www.cloudflare.com`) exceed the default 32 MiB Tier-2 VM heap ceiling. Raising per-tab heap is configurable via `Limits`, while the 32 MiB default preserves Marrow's `< 260 MB` 64-tab fleet RSS budget.
2. **React 18 SSR hydration mismatch (`#418` / `#423`)**: `www.bbc.com` and `stripe.com` trigger hydration warnings where server markup diverges from client locale/date/viewport layout calculations.
3. **Anti-bot HTTP 403 / Turnstile interstitials**: `apnews.com`, `www.npmjs.com`, and `stackoverflow.com` gate non-browser UAs with HTTP 403 / Cloudflare Turnstile; Marrow strictly reports these and escalates to Tier 3 when configured rather than spoofing or bypassing.
4. **Minor remaining Web API / ES edge cases**: Read-only `Element.prototype.part` setter (`www.cloudflare.com`), `Array.prototype.push` on frozen/read-only `length` (`gitlab.com`), and live circular ESM TDZ ordering (`www.theguardian.com`).

## Full 50-Site Crawl Table (Before -> After)

| # | Category | URL | HTTP (Before -> After) | Ready | JS Errors (Before -> After) | Halted | Notes |
|---:|---|---|---:|:---:|---:|:---:|---|
| 1 | News & Media | `https://news.ycombinator.com/` | 200 | complete | 0 | no | clean |
| 2 | News & Media | `https://lobste.rs/` | 200 | complete | 0 | no | clean |
| 3 | News & Media | `https://www.npr.org/` | 200 | halted | **11 -> 8** | yes | -3 errors |
| 4 | News & Media | `https://www.bbc.com/news` | 200 | halted | 27 | yes | 32 MiB heap cap, React #418 |
| 5 | News & Media | `https://www.theguardian.com/international` | 200 | complete | **0 -> 7** | no | +7 errors (live variance), 2 iframe |
| 6 | News & Media | `https://apnews.com/` | 403 | complete | **0 -> 2** | no | HTTP 403, 1 iframe |
| 7 | News & Media | `https://arstechnica.com/` | 200 | halted | **5 -> 4** | yes | -1 errors |
| 8 | Developer Docs | `https://developer.mozilla.org/en-US/` | 200 | complete | 0 | no | clean |
| 9 | Developer Docs | `https://docs.python.org/3/` | 200 | complete | 0 | no | clean |
| 10 | Developer Docs | `https://doc.rust-lang.org/book/` | 200 | complete | 0 | no | clean |
| 11 | Developer Docs | `https://nodejs.org/en` | 200 | complete | **1 -> 0** | no | fixed to 0 errors |
| 12 | Developer Docs | `https://go.dev/` | 200 | complete | 0 | no | clean |
| 13 | Developer Docs | `https://www.typescriptlang.org/` | 200 | complete | 0 | no | clean |
| 14 | Developer Docs | `https://sqlite.org/` | 200 | complete | 0 | no | clean |
| 15 | Registries | `https://pypi.org/` | 200 | complete | 1 | no | 3rd-party ad rejection |
| 16 | Registries | `https://crates.io/` | 200 | complete | 0 | no | clean |
| 17 | Registries | `https://www.npmjs.com/` | 403 | complete | **0 -> 2** | no | HTTP 403, 1 iframe |
| 18 | Registries | `https://pkg.go.dev/` | 200 | complete | 0 | no | 2 dialog |
| 19 | Registries | `https://rubygems.org/` | 200 | complete | 0 | no | 2 dialog |
| 20 | Registries | `https://packagist.org/` | 200 | complete | 0 | no | clean |
| 21 | OSS Forges | `https://github.com/torvalds/linux` | 200 | complete | 0 | no | 9 popover |
| 22 | OSS Forges | `https://gitlab.com/explore` | 200 | complete | **3 -> 2** | no | -1 errors |
| 23 | OSS Forges | `https://codeberg.org/` | 200 | complete | 0 | no | clean |
| 24 | OSS Forges | `https://sr.ht/` | 200 | complete | 0 | no | clean |
| 25 | OSS Forges | `https://www.kernel.org/` | 200 | complete | 0 | no | clean |
| 26 | OSS Forges | `https://brew.sh/` | 200 | complete | 0 | no | clean |
| 27 | Frameworks | `https://react.dev/` | 200 | complete | 0 | no | clean |
| 28 | Frameworks | `https://vuejs.org/` | 200 | complete | 0 | no | 1 iframe |
| 29 | Frameworks | `https://svelte.dev/` | 200 | complete | 0 | no | clean |
| 30 | Frameworks | `https://nextjs.org/` | 200 | complete | 0 | no | clean |
| 31 | Frameworks | `https://astro.build/` | 200 | complete | **1 -> 0** | no | fixed to 0 errors |
| 32 | Frameworks | `https://tailwindcss.com/` | 200 | complete | 0 | no | clean |
| 33 | Gov & Reference | `https://en.wikipedia.org/wiki/WebAssembly` | 200 | complete | 0 | no | 6 dialog |
| 34 | Gov & Reference | `https://www.w3.org/` | 200 | complete | 0 | no | clean |
| 35 | Gov & Reference | `https://www.iana.org/` | 200 | complete | 2 | no | 3rd-party CSE stub |
| 36 | Gov & Reference | `https://www.rfc-editor.org/` | 200 | complete | **1 -> 0** | no | fixed to 0 errors |
| 37 | Gov & Reference | `https://www.nasa.gov/` | 200 | complete | **6 -> 3** | no | -3 errors, 1 iframe |
| 38 | Gov & Reference | `https://www.weather.gov/` | 200 | complete | 0 | no | clean |
| 39 | Blogs & Community | `https://jvns.ca/` | 200 | - | 0 | no | clean |
| 40 | Blogs & Community | `https://simonwillison.net/` | 200 | complete | 0 | no | clean |
| 41 | Blogs & Community | `https://martinfowler.com/` | 200 | complete | 0 | no | clean |
| 42 | Blogs & Community | `https://danluu.com/` | 200 | complete | 0 | no | clean |
| 43 | Blogs & Community | `https://dev.to/` | 0 -> 200 | complete | 0 | no | clean |
| 44 | Blogs & Community | `https://stackoverflow.com/questions` | 403 | complete | 2 | no | challenge, HTTP 403, 1 iframe |
| 45 | SaaS & Marketing | `https://stripe.com/` | 200 | complete | **1 -> 4** | no | +3 errors (deeper hydration / React #423) |
| 46 | SaaS & Marketing | `https://linear.app/` | 200 | halted | **23 -> 1** | yes | -22 errors (only 32 MiB heap cap left) |
| 47 | SaaS & Marketing | `https://vercel.com/` | 200 | complete | 0 | no | clean, 1 popover |
| 48 | SaaS & Marketing | `https://www.cloudflare.com/` | 200 | halted | **1 -> 2** | yes | +1 error (Element.part setter), 32 MiB cap |
| 49 | SaaS & Marketing | `https://supabase.com/` | 0 | - | 0 | no | timeout (22000ms) |
| 50 | SaaS & Marketing | `https://fly.io/` | 200 | complete | 0 | no | 1 dialog |
