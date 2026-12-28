# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately through GitHub Private Vulnerability Reporting:

- **Private Advisory:** https://github.com/New1Direction/marrow/security/advisories/new

**Please do not open public issues or pull requests for security bugs.** Include a minimal reproduction, affected release or commit, and expected vs. observed behavior.

## Supported Versions

| Version | Supported |
|---|---|
| `0.1.x` / `main` | Yes |

## Security Model & In-Scope Guarantees

Marrow treats untrusted web content as adversarial and enforces the following guarantees:

- **Encrypted vault at rest:** Cookies, `localStorage`, `sessionStorage`, `IndexedDB`, proxy addresses, and session state are encrypted with AES-256-GCM.
- **Least-privilege file modes:** Vault databases, Unix sockets, `.cdp` files, screenshots, `.marrowtrace` bundles, replay tapes, JSONL outputs, and logs are created mode `0600`; core dumps are disabled.
- **Zero leaked credentials:** Cookie values, `Authorization` headers, `Set-Cookie` tokens, passwords (`"•••"`), and proxy credentials are never exposed in snapshots, tables, effects ledgers, diagnostics, traces, replay tapes, `/metrics`, connector logs, CDP cookie reads, or Tier-3 process `argv`.
- **Fail-closed proxies & web isolation:** Proxies always receive hostnames (never resolved IPs) and never fall back to direct connections; pages are held to the Same-Origin Policy, CORS, and `SameSite`.
- **SSRF, Guardian policy & speculative firewall:** Declarative policies enforce domain/method rules, literal + DNS SSRF `block_private_ips`, request budgets, and single-use `require_approval` tokens across Tier 1, Tier 2 (`WebSocket`, `EventSource`, iframes), Tier 3 handoffs, and CDP; speculative forks and `--dry-run` previews enforce `readonly`/`offline` egress firewalls without writing to SQLite.
- **Prompt-injection sanitizer:** `--sanitize` strips CSS/layout-hidden, color-camouflaged, and bidi/zero-width deceptive text across light DOM, Shadow DOM, and iframes on Tier 2 and Tier 3 without echoing stripped payloads; `--untrusted-boundaries` adds per-snapshot nonces.
- **Wasm & JS resource caps:** Memory pages, table sizes, call depth, and cooperative fuel/timeout bounds prevent hostile pages from exhausting the daemon.
- **Honest `auth mint`:** Human-in-the-loop only (zero stealth/spoofing), origin-scoped 4-store vault import, loopback-only `--cdp http://...` discovery, scrubbed `final_url`, preserved `--user-data-dir`, and never kills an attached browser.

## Out of Scope

- **Tier-2 `act eval` reading the page's own JS realm:** Caller-supplied JavaScript intentionally accesses the active document's own non-`HttpOnly` JS realm.
- **Caller-supplied unverified binaries/endpoints:** Vulnerabilities inside user-provided `--tier3-bin`, `--bin`, or `--cdp` browser executables.
- **Bot-check & CAPTCHA challenges:** Marrow identifies honestly (`Marrow/0.1`, `navigator.webdriver === true`), reports `"challenge": true`, and does not bypass challenges.
