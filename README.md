# Marrow

A headless browser for AI agents, written in [Blood](https://github.com/anomalyco/blood). It keeps
10,000 isolated profiles in an encrypted file, and brings a profile into memory only while an agent
uses it. It has its own HTML parser, DOM and JavaScript engine. It contains no Chromium.

- `marrowd` is the daemon. It listens on a private Unix socket.
- `marrow` is the command line, and also an MCP server (`marrow mcp`).

## Build

Needs Linux on x86-64, Blood 0.0.25, clang and the SQLite headers (`libsqlite3-dev`).

```sh
tools/vendor_boringssl.sh   # once: builds the pinned BoringSSL (also needs cmake, ninja and go)
tools/build.sh              # writes build/marrow and build/marrowd
```

## Use

```sh
export MARROW_MASTER_KEY='at least 16 characters, kept somewhere safe'
build/marrowd &
build/marrow profile create --count 10000 --proxies proxies.txt
build/marrow open p1 https://example.com
build/marrow act p1 click @e1
build/marrow stats
```

There is no way to recover a vault without its key.

| Command | What it does |
|---|---|
| `profile create --count N [--proxies FILE]` | Creates profiles. Proxies are assigned in turn |
| `profile show P` | Settings, and how much state it holds |
| `open P URL [--tier auto\|1\|2\|3]` | Opens a page and returns a snapshot |
| `snapshot P` | The page as a compact tree. Controls have refs such as `@e1` |
| `act P click\|submit REF`, `act P type\|select REF VALUE` | Acts, then returns a new snapshot |
| `act P eval EXPR` | Runs JavaScript, waits for promises, returns JSON |
| `fetch P METHOD URL [--json J]` | One request with the profile's cookies and proxy |
| `evict P`, `console P`, `stats`, `mcp` | Unmount, console log, figures, MCP server |

Results are JSON on stdout. Errors are JSON on stderr, with exit status 1.

**Tiers.** Tier 1 is HTTP only. Tier 2 runs the page. `auto` starts a JavaScript engine only when the
page has scripts, or when an action needs one. Tier 3 hands the URL to a `HeavyBrowserAdapter`
(`daemon/heavy.blood`); **none is included**, so `--tier 3` returns an error until you write one.

**CDP.** `marrowd --cdp-port N` serves DevTools commands on loopback. The address contains a secret
and is written to `<socket>.cdp`. It answers commands but sends no events, so Puppeteer and
Playwright cannot attach to it.

## Marrow says what it is

Its user agent is `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)`,
`navigator.webdriver` is `true`, and its TLS and HTTP/2 settings are its own. It has no browser
impersonation presets, no invented fingerprints, and no harvesting of bot-check clearance cookies.
When a site answers with a bot check, the result has `"challenge": true`. Sites that block automated
browsers will block this one.

## Security

- Cookies, storage, proxy addresses and last pages are encrypted with AES-256-GCM.
- The vault, socket, CDP file and any redirected log are mode `0600`. Core dumps are off.
- Cookie values and proxy credentials are never printed. Snapshots mask password fields. Code run
  with `eval` can read whatever a page's own scripts can.
- Proxies always receive host names, never addresses. A proxy that fails is an error, never a direct
  connection.
- Pages are held to the same-origin policy, CORS and `SameSite`. A script that loops forever or uses
  too much memory is stopped, and its page stays readable.

## Checks

| Gate | Command | Last result |
|---|---|---|
| Unit tests | `blood test` | 49 of 49 |
| 1. Vault | `build/vault_gate` | 10,000 profiles; read p95 36 µs, write p95 69 µs; mode `0600` |
| 1. Transport | `tools/net_gate.sh` | 19 of 19 |
| 2. JavaScript | `tools/t262_core.sh TEST262_DIR` | 95.53%: 32,427 of 33,945 run, no crashes. 3,893 skipped |
| 3. DOM and SPA | `tools/dom_gate.sh` | 42 of 42 |
| 3. HTML parsing | `build/htmltests FILES` (WPT) | 3,840 of 3,862 |
| 4. Scale | `tools/scale_gate.sh` | 329 MB peak; report in `build/scale_report.json` |
| Daemon, CLI, MCP, CDP | `tools/control_gate.sh` | 60 of 60 |

The scale gate fills a vault with 10,000 profiles of about 24 KB each. Each round then runs 50 React
tabs, 500 simultaneous HTTP/2 requests and 1,000 mount and evict cycles, all at the same time. It reads memory
from `/proc`. Three rounds on 4 cores: peak 329 MB, 3 KB more in use after round 3 than round 1 with
everything unmounted, no errors in 4,850 checked clicks. With all cores busy, a click took 323 ms at
the median and 1,030 ms at p95; on an idle machine it takes about 10 ms.

`test262` percentages leave out tests for features Marrow does not have. The list is `UNSUPPORTED` in
`bench/test262.blood`.

## Known gaps

- Some large sites log script errors. Wikipedia articles load and read correctly but log two.
- `import` between modules, including `import()`, does not work. A module with no imports runs.
- No `BigInt`, `WebAssembly`, workers or canvas. Direct `eval` cannot see local variables.
- Typed arrays copy an `ArrayBuffer` instead of sharing it.
- No layout, so sizes and positions are zero, and visibility comes only from `hidden`, `display` and
  `visibility`, not from what covers what.
- Each HTTP/2 request uses its own connection at a time. Connections are reused, not multiplexed.
- 50 heavy pages can need more than 500 MB: react.dev alone took about 46 MB. Above `--max-rss-mb`
  (450 by default) idle tabs are saved and unmounted, and reload when next used. That can lose page
  state that lives only in memory.

## Layout

`vault/` profiles and cookies · `net/` HTTP, TLS and proxies · `js/` engine · `dom/` pages ·
`daemon/` `marrowd` · `cli/` client and MCP · `native/` C bindings · `bench/`, `tools/` checks.
`js/lib_*.blood` and `dom/bridge.blood` are generated from `tools/gen/*.spec`, and
`dom/prelude.blood` from `dom/prelude.js`.
