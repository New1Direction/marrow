# Real-Site *Operating* Verification Suite (20 Diverse Public Websites)

> "Opening a website and successfully operating it are different milestones."

Measured live multi-step agent operating run across **20 distinct, honest-UA-accessible public websites** using Marrow's pure-Blood Tier-2 engine (`open`, `snapshot`, `act type`, `act submit`, `act click`, `snapshot --format markdown|tables`, `console`, `evict`) with Marrow's strict default `Marrow/0.1` User-Agent (zero UA spoofing, zero stealth flags, zero CAPTCHA/Turnstile bypasses).

## Methodology

- **Harness**: [`tools/web_operate_audit.mjs`](../tools/web_operate_audit.mjs) driving an isolated `marrowd` instance (`--threads 4 --max-workers 16 --settle-ms 1500`) over Unix-socket JSON-RPC.
- **Measured At**: `2026-12-29T23:40:22.155Z` (branch `feat/webfit-operate` (base `7a21095`), timeout `32000ms` per RPC step).
- **Real Operational Outcomes Required**: Every site must complete a 2–4 step live workflow (real form fill + submit, live search results verification, real link click + URL navigation, and live structured `markdown`/`tables` extraction matching live ground truth).
- **Token Accounting**: Exact UTF-8 byte count / 4 (`Math.ceil(bytes / 4)`) across all JSON-RPC snapshot, action, and extracted markdown/table payloads consumed by the agent per workflow.

## Live Scorecard

| Metric | Measured Live Result |
|---|---:|
| **Real public sites operated** | **20** (20 distinct domains) |
| **End-to-end operational pass rate** | **20/20 (100.0%)** |
| Passed with 0 JS console errors | 16/20 |
| **`marrowd` crashes / panics** | **0** |
| Total workflow steps passed | 73/73 |
| Median / p95 workflow wall time | 1988 ms / 5313 ms |
| Total wall time (all 20 sites) | 61.9 s |
| Total / median agent tokens per workflow | 939,931 / 25,288 tok |
| Peak `marrowd` RSS during suite | 110.5 MiB |
| Post-suite idle `marrowd` RSS (all profiles evicted) | 53.0 MiB |

## Per-Site Live Operating Results (20/20 Sites)

| # | Site | Archetype | Steps | Result | HTTP | JS Errs | Time (ms) | Tokens | Final URL | Ground Truth / Root Cause |
|---:|---|---|---:|:---:|---:|---:|---:|---:|---|---|
| 1 | Wikipedia (`en.wikipedia.org`) | Search + Article Extraction | 4/4 | **PASS** | 200 | 42 | 3830 | 124,770 | `en.wikipedia.org/wiki/WebAssembly` | md=93839B, verified W3C/binary instruction format |
| 2 | PyPI (`pypi.org`) | Registry Tab Switching + Release Detail | 4/4 | **PASS** | 200 | 0 | 12463 | 31,280 | `pypi.org/project/requests/2.34.2/` | ver=/project/requests/2.34.2/, md=6549B, verified pip install |
| 3 | DuckDuckGo HTML (`html.duckduckgo.com`) | Web Search Form + Results Extraction | 3/3 | **PASS** | 200 | 0 | 692 | 4,275 | `html.duckduckgo.com/html/` | md=6233B, links=41, verified sqlite.org hit |
| 4 | pkg.go.dev (`pkg.go.dev`) | Registry Search + Package Docs | 4/4 | **PASS** | 200 | 0 | 1809 | 121,475 | `pkg.go.dev/net/http` | md=179251B, verified Package http docs |
| 5 | arXiv (`arxiv.org`) | Academic Search + Paper Abstract | 4/4 | **PASS** | 200 | 0 | 1988 | 7,269 | `arxiv.org/abs/1706.03762` | md=7274B, verified Attention Is All You Need (Vaswani) |
| 6 | IETF Datatracker (`datatracker.ietf.org`) | Standards Search + Spec Table & Doc | 4/4 | **PASS** | 200 | 0 | 2218 | 40,505 | `datatracker.ietf.org/doc/rfc8259/` | md=29823B, verified RFC 8259 JSON spec (T. Bray) |
| 7 | Hacker News (`news.ycombinator.com`) | Pagination + Thread Navigation | 3/3 | **PASS** | 200 | 0 | 671 | 30,123 | `news.ycombinator.com/item?id=51102346` | p2->id=51102346, md=21930B |
| 8 | Lobsters (`lobste.rs`) | Section Filter + Discussion Navigation | 3/3 | **PASS** | 200 | 0 | 522 | 28,563 | `lobste.rs/s/my0gqz/linux_man_pages_are_no_longer` | thread=/s/my0gqz/linux_man_pages_are_no_longer_maintained, md=22321B |
| 9 | GitHub (`github.com`) | Code Forge Navigation + File Read | 3/3 | **PASS** | 200 | 0 | 4720 | 6,494 | `github.com/sqlite/sqlite/blob/master/README.md` | md=570B, verified SQLite README.md |
| 10 | docs.rs (`docs.rs`) | Crate Search + Rust API Docs | 4/4 | **PASS** | 200 | 0 | 1670 | 9,142 | `docs.rs/serde/latest/serde/` | md=5747B, verified serde serialization docs |
| 11 | RubyGems (`rubygems.org`) | Registry Search + Gem Detail | 4/4 | **PASS** | 200 | 0 | 1326 | 8,651 | `rubygems.org/gems/rack` | md=1434B, verified rack gem page |
| 12 | Hex.pm (`hex.pm`) | Registry Search + Package Detail | 4/4 | **PASS** | 200 | 2 | 1875 | 11,793 | `hex.pm/packages/phoenix` | md=2090B, verified phoenix Elixir package |
| 13 | Packagist (`packagist.org`) | Registry Search + Package Detail | 4/4 | **PASS** | 200 | 0 | 4114 | 22,698 | `packagist.org/packages/monolog/monolog` | md=18812B, verified monolog/monolog composer package |
| 14 | MDN Web Docs (`developer.mozilla.org`) | Documentation Tree Navigation | 3/3 | **PASS** | 200 | 0 | 2708 | 74,461 | `developer.mozilla.org/en-US/docs/Web/API/Fetch_A` | md=5425B, verified Fetch API Request/Response docs |
| 15 | Python Docs (`docs.python.org`) | Multi-Hop Docs Navigation | 4/4 | **PASS** | 200 | 0 | 5313 | 35,007 | `docs.python.org/3/library/json.html` | md=31773B, verified json.dumps & json.loads |
| 16 | The Rust Book (`doc.rust-lang.org`) | Multi-Hop Book Chapter Navigation | 4/4 | **PASS** | 200 | 0 | 822 | 25,288 | `doc.rust-lang.org/book/ch04-01-what-is-ownership` | md=27560B, verified Rust Ownership Rules |
| 17 | W3C Standards (`www.w3.org`) | Standards Portal Navigation | 3/3 | **PASS** | 200 | 0 | 3887 | 264,812 | `www.w3.org/TR/` | nav=/TR/, md=343203B |
| 18 | PubMed (NCBI) (`pubmed.ncbi.nlm.nih.gov`) | Biomedical Search + Article Abstract | 4/4 | **PASS** | 200 | 0 | 5024 | 22,679 | `pubmed.ncbi.nlm.nih.gov/28375731/` | pmid=28375731, md=9720B |
| 19 | Arch Linux Packages (`archlinux.org`) | Package Search + Structured Table + Detail | 4/4 | **PASS** | 200 | 1 | 1429 | 9,347 | `archlinux.org/packages/extra/x86_64/ripgrep/` | pkg=/packages/extra/x86_64/ripgrep/, md=2863B |
| 20 | Wiktionary (`en.wiktionary.org`) | Dictionary Search + Entry Extraction | 3/3 | **PASS** | 200 | 31 | 4023 | 61,299 | `en.wiktionary.org/wiki/ephemeral` | md=12538B, verified English definition of ephemeral |

## Honest Failure Analysis

All 20 real-world public operating workflows passed end-to-end with `0` daemon crashes and honest `Marrow/0.1` identity.

## Reproducing Locally

```bash
sh tools/build.sh
node tools/web_operate_audit.mjs --out /tmp/web_operate.json --md docs/web_operate.md
```
