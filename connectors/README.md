# Marrow Connectors

Production connectors for **MCP (2025-06-18)**, **Recodeing**, **Playwright**, and **Puppeteer**, built over one canonical Blood connector interface (`cli/connector.blood`) and Marrow's native RFC 6455 WebSocket CDP server (`daemon/cdp.blood`, `daemon/reactor.blood`).

## Native CLI Entrypoints

All native connectors share a single tool catalog, parameter validator, secret redactor, approval summary builder, socket/CDP discovery helper, and non-blocking multiplexed stdio <-> `marrowd` bridge (`cli/connector.blood`):

```sh
# MCP 2025-06-18 server over stdio (100% backwards-compatible alias: `marrow mcp`)
marrow connect mcp [--socket PATH]
marrow mcp [--socket PATH]

# Recodeing native connector (MCP JSON-RPC 2.0 + Recodeing NDJSON bridge)
marrow connect recodeing [--socket PATH] [--cdp-file PATH]
marrow connect recodeing --manifest

# Loopback CDP endpoint discovery (reads mode-0600 `<socket>.cdp` or `MARROW_CDP_FILE`)
marrow connect cdp --print-url          # ws://127.0.0.1:<port>/<token>/devtools/browser/marrow
marrow connect cdp --print-url --http   # http://127.0.0.1:<port>/<token>
marrow connect cdp --json
```

## MCP 2025-06-18 Capabilities

- Methods: `initialize` (`2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`), `ping` (immediate, never HOL-blocked), `tools/list` (with `annotations`: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), `tools/call`, `resources/list`, `resources/templates/list`, `resources/read`, and `notifications/cancelled`.
- Read-only resources (secret-redacted):
  - `marrow://stats`
  - `marrow://profile/{id}/snapshot` (passwords masked as `•••`)
  - `marrow://profile/{id}/console` (cookies, bearer tokens, passwords, and proxy userinfo scrubbed)
- Concurrent multiplexing without head-of-line blocking over a single persistent non-blocking Unix socket to `marrowd`, plus structured `isError` diagnostics.

## Recodeing Connector

See [`recodeing/README.md`](recodeing/README.md) and [`recodeing/manifest.json`](recodeing/manifest.json).

- Emits safety annotations (`read_only`, `idempotent`, `network_access`, `tier`, `profile_isolated`, `effect`) and approval-friendly, secret-redacted summaries.
- Auto-discovers `MARROW_SOCKET` and `MARROW_CDP_FILE` without leaking secret CDP tokens in manifests or discovery output.
- Responds immediately (`-32601`) to stateless discovery probes (`server/discover`) for fast Recodeing MCP startup.

## Playwright & Puppeteer Drop-In Adapters

Install `@marrow/connectors` directly from GitHub Releases (no npm registry required; verify checksums against [`SHA256SUMS`](https://github.com/New1Direction/marrow/releases/download/v0.9.0/SHA256SUMS)):

```sh
npm install https://github.com/New1Direction/marrow/releases/download/v0.9.0/marrow-connectors-0.9.0.tgz
```

Then install whichever upstream JS protocol client you use (no Chromium binary download required):

```sh
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PUPPETEER_SKIP_DOWNLOAD=1 npm install playwright-core puppeteer-core
```

### Playwright (`@marrow/connectors/playwright`)

```js
import { connectMarrow, launchMarrow } from '@marrow/connectors/playwright';

// Option A: attach to an existing `marrowd --cdp-port N` via `<socket>.cdp`
const browser = await connectMarrow({ socket: '/tmp/marrowd.sock' });

// Option B: launch a managed `marrowd` automatically stopped by `browser.close()`
const managed = await launchMarrow({ maxWorkers: 8, threads: 2 });
const context = await managed.newContext();
const page = await context.newPage();
await page.goto('https://example.com');
console.log(await page.title());
await managed.close();
```

### Puppeteer (`@marrow/connectors/puppeteer`)

```js
import { connectMarrow, launchMarrow } from '@marrow/connectors/puppeteer';

const browser = await launchMarrow({ maxWorkers: 8, threads: 2 });
const context = await browser.createBrowserContext();
const page = await context.newPage();
await page.goto('https://example.com');
console.log(await page.title());
await browser.close();
```

## Security & Documented Limitations

- **Cookie redaction on CDP reads**: `Network.getCookies` and `Storage.getCookies` return full cookie metadata (`name`, `domain`, `path`, `expires`, `size`, `httpOnly`, `secure`, `session`, `sameSite`, `redacted: true`) with `value: ""` so plaintext cookie secrets stay sealed in Marrow's AES-256-GCM vault. Cookies set via `context.addCookies()` / `context.setCookie()` / HTTP `Set-Cookie` are still sent normally on outbound HTTP requests and isolated per `BrowserContext`.
- **Screenshots**: Tier 1/2 do not paint pixels (`Page.captureScreenshot` returns an explicit error); use Marrow's opt-in Tier 3 (`marrow screenshot` with `--tier3-bin` / `--tier3-cdp`) when pixel screenshots are needed.
- **Playwright `page.setContent()`**: Playwright implements `setContent()` via `document.open()/write()/close()` and waits for a subsequent `load` lifecycle event by default; pass `{ waitUntil: 'commit' }` (or use CDP `Page.setDocumentContent`) when setting inline HTML directly.
- **Isolated worlds**: Marrow tracks distinct isolated world IDs per `worldName` across navigations for Playwright/Puppeteer utility scripts; in Tier 2, isolated worlds share the tab's DOM and JS realm rather than a separate V8 context.

## Verification

Run the full connectors end-to-end gate (including real `playwright-core` and `puppeteer-core` tests against `marrowd`):

```sh
tools/connectors_gate.sh
```

To reuse pre-installed JS clients instead of installing into a temporary directory, set `MARROW_CONNECTORS_NODE_PATH=/path/to/node_modules`.
