<p align="center">
  <img src="assets/marrow-logo.png" alt="Marrow" width="140" />
</p>

<h1 align="center">Marrow</h1>

<p align="center">
  A headless browser for AI agents, written in <a href="https://github.com/anomalyco/blood">Blood</a>.<br/>
  10,000 encrypted profiles at rest. Own HTML parser, DOM, JS engine, and multiplexed HTTP/2 stack. No Chromium.
</p>

---

Marrow keeps 10,000 isolated browser profiles in a single encrypted vault and mounts a profile into
memory only while an agent uses it.

- `marrowd` is the daemon. It listens on a private Unix socket (`0600`) and shards profiles across
  CPU-pinned worker lanes.
- `marrow` is the CLI client and a concurrent, multiplexed MCP server (`marrow mcp`).

## Build

Needs Linux (x86-64 or ARM64), Blood 0.0.25, clang, and SQLite headers (`libsqlite3-dev`).

```sh
tools/vendor_boringssl.sh   # once: builds the pinned BoringSSL (also needs cmake, ninja, and go)
tools/build.sh              # writes build/marrow and build/marrowd
```

## Use

```sh
export MARROW_MASTER_KEY='at least 16 characters, kept somewhere safe'
build/marrowd &
build/marrow profile create --count 10000 --proxies proxies.txt
build/marrow open p1 https://example.com
build/marrow act p1 click @e1
build/marrow act p1 click @e2 --no-snapshot
build/marrow stats
```

There is no way to recover a vault without its key.

| Command | What it does |
|---|---|
| `profile create --count N [--proxies FILE]` | Creates profiles. Proxies are assigned round-robin |
| `profile show P` | Settings and state counts (never prints cookie values or proxy secrets) |
| `open P URL [--tier auto\|1\|2\|3]` | Opens a page and returns an accessibility snapshot |
| `snapshot P` | Returns the current page as a compact tree with `@eN` refs |
| `act P click\|submit REF [--no-snapshot]` | Clicks or submits; returns a new snapshot or compact `{ok,url,changed,events}` |
| `act P type\|select REF VALUE [--no-snapshot]` | Types or selects; returns a new snapshot or compact status |
| `act P eval EXPR` | Runs JavaScript, waits for promises, and returns JSON |
| `fetch P METHOD URL [--json J]` | Sends one HTTP request with the profile's cookies and proxy |
| `evict P`, `console P`, `stats`, `mcp` | Unmount profile, console log, live stats, concurrent MCP server |

Results are JSON on stdout. Errors are JSON on stderr, with exit status 1.

**MCP (`marrow mcp`).** Reads JSON-RPC requests concurrently without head-of-line blocking,
multiplexes in-flight calls by request id over a single persistent Unix socket to `marrowd`, and
streams responses as they complete. Both `open` and `act` accept `"snapshot": false` when a caller
only needs the compact acknowledgement.

**Tiers.** Tier 1 is HTTP only. Tier 2 runs the page. `auto` starts a JavaScript engine only when the
page has scripts or when an action needs one. Tier 3 hands the URL to a `HeavyBrowserAdapter`
(`daemon/heavy.blood`); **none is included**, so `--tier 3` returns an error until you write one.

**CDP.** `marrowd --cdp-port N` serves DevTools commands on loopback. The address contains a secret
and is written to `<socket>.cdp`. It answers commands but sends no events, so Puppeteer and
Playwright cannot attach to it.

## Architecture

- **Sharded worker lanes.** `marrowd` shards profiles across `N` CPU-pinned worker lanes
  (`hash(profile) % N`) with cooperative per-lane async I/O. Each mounted profile's DOM and JS VM
  stay thread-local with zero cross-lane lock contention.
- **Dirty tracking & batched WAL writer.** Pure read and snapshot operations never re-encrypt or
  touch SQLite. Dirty profile snapshots are AES-256-GCM encrypted and group-committed by a dedicated
  WAL writer (`journal_mode=WAL`, `synchronous=NORMAL`) before replying, with explicit flush on
  eviction and clean shutdown.
- **Pooled HTTP/2 multiplexing.** Concurrent HTTPS requests to the same origin share pooled HTTP/2
  connections with stream multiplexing, flow control, and `GOAWAY`/`RST_STREAM` handling, alongside
  HTTP/1.1 keep-alive connection reuse.
- **Fast JS & DOM execution.** Script-free pages use a zero-allocation VM shell. Scripted pages
  clone a pre-booted, GC-compacted VM snapshot (`BootSnap`) and execute on a custom bytecode VM with
  versioned shape/dictionary caches, inline transition caching, and an O(1) compiler binding table.

## Marrow says what it is

Its user agent is `Mozilla/5.0 (compatible; Marrow/0.1; headless agent browser)`,
`navigator.webdriver` is `true`, and its TLS and HTTP/2 settings are its own. It has no browser
impersonation presets, no invented fingerprints, and no harvesting of bot-check clearance cookies.
When a site answers with a bot check, the result has `"challenge": true`. Sites that block automated
browsers will block this one.

## Security

- Cookies, storage, proxy addresses, and last pages are encrypted with AES-256-GCM.
- The vault, socket, CDP file, and any redirected log are mode `0600`. Core dumps are off.
- Cookie values and proxy credentials are never printed. Snapshots mask password fields. Code run
  with `eval` can read whatever a page's own scripts can.
- Proxies always receive host names, never resolved IP addresses. A failing proxy returns an error
  and never falls back to a direct connection.
- Pages are held to the same-origin policy, CORS, and `SameSite`. A script that loops forever or
  exceeds its memory cap is stopped while the page stays readable.

## Performance (50 Concurrent Agents)

Measured with 50 concurrent stdio MCP clients against local fixtures on an 8-core Linux ARM64 host
(4-round medians, 2,200/2,200 tasks verified, zero errors):

| Workload | Throughput (median) | p50 latency | p95 latency | 50-agent live PSS |
|---|---:|---:|---:|---:|
| Reading pages | 8,547/s | 5.2 ms | 8.7 ms | 93.7 MiB |
| Shopping checkout | 5,059/s | 9.0 ms | 13.7 ms | 95.8 MiB |
| Save & reload state | 3,827/s | 11.6 ms | 17.8 ms | 96.0 MiB |
| React interaction (100-item SPA) | 760/s | 57.7 ms | 79.3 ms | 217.8 MiB |

## Checks

| Gate | Command | Last result |
|---|---|---|
| Unit tests | `blood test` | 49 of 49 |
| 1. Vault | `build/vault_gate` | 10,000 profiles; read p50 20 µs / p95 32 µs, write p50 21 µs / p95 26 µs; mode `0600` |
| 1. Transport | `tools/net_gate.sh` | 19 of 19 (HTTP/1.1, pooled HTTP/2 mux, TLS, SOCKS5 & HTTP proxies) |
| 2. JavaScript | `tools/t262_core.sh TEST262_DIR` | 95.53%: 32,427 of 33,945 run, no crashes, 3,893 skipped |
| 3. DOM and SPA | `tools/dom_gate.sh` | 42 of 42 |
| 3. HTML parsing | `build/htmltests FILES` | 3,531 of 3,549 (99.49%, html5lib tree-construction) |
| 4. Scale | `tools/scale_gate.sh` | 252.7 MB peak RSS, 17.3 MB idle, 0 errors; report in `build/scale_report.json` |
| Daemon, CLI, MCP, CDP | `tools/control_gate.sh` | 60 of 60 |

The scale gate fills a vault with 10,000 profiles (~24 KB each), then runs 50 concurrent React tabs,
500 simultaneous HTTP/2 requests, and 1,000+ mount/evict cycles at the same time while reading
memory from `/proc`. Peak RSS was 252.7 MB (17.3 MB idle, `-5,355 KB` net delta across rounds), with
7,137 checked clicks at 14.7 ms median / 129.6 ms p95 under full concurrent load, 130 µs median
profile swap, and 0 errors.

`test262` percentages leave out tests for features Marrow does not have. The list is `UNSUPPORTED` in
`bench/test262.blood`.

## Known gaps

- Some large sites log script errors. Wikipedia articles load and read correctly but log two.
- `import` between modules, including `import()`, does not work. A module with no imports runs.
- No `BigInt`, `WebAssembly`, workers, or canvas. Direct `eval` cannot see local variables.
- Typed arrays copy an `ArrayBuffer` instead of sharing it.
- No layout, so sizes and positions are zero, and visibility comes only from `hidden`, `display`, and
  `visibility`, not from what covers what.
- 50 heavy pages can need more than 500 MB: react.dev alone took about 46 MB. Above `--max-rss-mb`
  (450 by default) idle tabs are saved and unmounted, and reload when next used. That can lose page
  state that lives only in memory.

## Layout

`assets/` logo · `vault/` encrypted profiles and cookies · `net/` HTTP/1.1, multiplexed HTTP/2, TLS,
and proxies · `js/` engine · `dom/` pages and snapshots · `daemon/` sharded `marrowd` · `cli/`
client and concurrent MCP · `native/` C bindings · `bench/`, `tools/` checks.
`js/lib_*.blood` and `dom/bridge.blood` are generated from `tools/gen/*.spec`, and
`dom/prelude.blood` from `dom/prelude.js`.
