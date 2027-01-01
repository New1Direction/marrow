# Optional Bloodwright Integration (Separate Scoreboard)

Marrow can run as an optional, zero-Chromium-fallback CDP browser backend inside [Bloodwright](https://github.com/Thimorrow/bloodwright), an independent Blood-native Playwright runner.

> **Scoreboard separation:** Official Microsoft Playwright (`docs/playwright.md`) is Marrow's authoritative compatibility target. Bloodwright conformance results are tracked separately here and are never combined with Official Microsoft Playwright scores.

> **No runtime dependency:** Bloodwright is an optional external verification harness. Neither `marrow` nor `marrowd` depends on Bloodwright at build time or runtime.

## Developer Experience

Apply the upstreamable optional backend patch ([`tools/verify/patches/bloodwright-marrow-backend.patch`](../tools/verify/patches/bloodwright-marrow-backend.patch)) to a pinned Bloodwright checkout (`989301e4a16a2a4d886c6492b03297f381061e29`):

```bash
git clone https://github.com/Thimorrow/bloodwright.git
cd bloodwright
git checkout 989301e4a16a2a4d886c6492b03297f381061e29
git apply /path/to/marrow/tools/verify/patches/bloodwright-marrow-backend.patch
```

Then point `MARROW_BROWSER` at Marrow's native `marrowd` binary (and poison Chromium env vars to prove zero fallback):

```bash
export MARROW_BROWSER=/path/to/marrow/build/marrowd
export CHROMIUM=/nonexistent/chromium-disabled
export BLOOD_CHROMIUM_FULL=/nonexistent/chromium-disabled
export CHROMIUM_HEADED=/nonexistent/chromium-disabled

./pw test --browser marrow
./pw conformance --browser marrow
./pw conformance --browser marrow --extended
```

All existing Bloodwright backends (`chromium`, `firefox`, `webkit`, `blood`) are preserved unchanged.

## Backend Identity & Anti-Fallback Verification

The patch adds `client/test/marrow-browser-native.test.js`, which disables `CHROMIUM` / `BLOOD_CHROMIUM_FULL` / `CHROMIUM_HEADED`, launches Marrow via Bloodwright's `--browser marrow` driver, verifies:

1. `Browser.getVersion` identifies Marrow (`product` / `userAgent` contains `Marrow`, not `HeadlessChrome` or `BloodBrowser`).
2. Executable path matches `MARROW_BROWSER` (with recorded SHA-256).
3. Interactive DOM click, `:hover`, navigation, and deterministic shutdown (`Browser.close`) execute natively against `marrowd` with zero Chromium process spawned.

## Separate Bloodwright Conformance Scoreboard

Measured on Apple M4 MacBook Air (macOS ARM64), Bloodwright `989301e` + `feat/marrow-backend` patch, pinned Playwright `4222ebe7f99e30789ee65f29b14ac9f29f7ff9bd` (`1.66.1`):

| Suite | Marrow (Tier 2 native, Chromium poisoned) | Blood Browser v0.1.14 | Headless Chromium | Notes |
|---|---:|---:|---:|---|
| Native identity test (`marrow-browser-native.test.js`) | **2 / 2 (100%)** (202 ms) | N/A | N/A | `CHROMIUM` disabled; verifies `Marrow` product + shutdown |
| Baseline conformance (`./pw conformance`) | **11 / 11 (100%)** | 11 / 11 (100%) | 11 / 11 (100%) | `locator-list`, `locator-evaluate`, `locator-click` |
| `examples/import.spec.ts` | 0 / 2 (browser steps 100%, API check 403) | 2 / 2 (347 ms) | 2 / 2 (1.1 s) | Intentional security policy: all browser steps (`setInputFiles`, UTF-8 `grüße.txt`/`Hallo 🐝`, `filechooser`, `page.route({times:1})`, in-page `HttpOnly` cookie POST `201`) pass; Node-side `context.request.get('/inbox')` receives `403` because Marrow intentionally redacts `HttpOnly` cookie values from CDP `Storage.getCookies`. |

Reproduce all ecosystem checks in one command:

```bash
bash tools/verify/run_ecosystem_conformance.sh --marrowd ./build/marrowd --bloodwright-dir /path/to/bloodwright
```
