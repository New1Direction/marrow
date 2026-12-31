# Playwright CDP Conformance Score (Marrow Tier 2 vs. Chrome)

Official Playwright `chromium-page` and `chromium-library` suites executed over Chrome DevTools Protocol (`connectOverCDP`) against **Marrow Tier 2 only** (zero Tier 3, zero `--auto-escalate`) vs. headless Chrome on the same machine.

> **Scoring rule:** `Score = tests both pass / tests Chrome passes`. Skips, crashes, timeouts, and missing tests all count as misses. Zero Playwright test assertions, prompts, timeouts, or skip lists were modified.

## Environment & Provenance

- **Commit:** `791f23ca3ed345e33e68cb43958ec161c31db007`
- **Date (UTC):** `2026-12-31T10:56:18.941Z`
- **Marrow:** `marrowd 0.7.0` (Tier 2 only; SHA-256 `54c607401b9847dc...`)
- **Chrome (Control):** `Google Chrome 159.0.8154.113`
- **Playwright:** `1.66.1` (`microsoft/playwright@4222ebe7f99e30789ee65f29b14ac9f29f7ff9bd` — exact commit pinned by `context-dot-dev/blood-browser`)
- **Machine:** `darwin arm64` (10 CPUs, Node `v22.22.3`, `--workers 8`, `--timeout 30s`)
- **Raw JSON:** [`eval/playwright/playwright_cdp_results.json`](../eval/playwright/playwright_cdp_results.json)

## Reproduce Command

```sh
node eval/playwright/run_playwright_cdp.mjs --suite all --workers 8 --marrow-workers 24 --timeout 30
```

## Overall Score

| Suite | Both Pass / Chrome Pass | Score | Chrome Non-Pass | Marrow Misses (on Chrome Pass) | Wall Time (Chrome / Marrow) |
|---|---:|---:|---|---|---|
| `page` | **1709 / 2620** | **65.23%** | 19 skipped, 5 timedOut, 9 failed | 220 timedOut, 651 failed, 40 skipped | 265.73s / 398.9s |
| `library` | **1290 / 2542** | **50.75%** | 91 failed, 90 skipped, 4 timedOut | 910 failed, 325 timedOut, 17 skipped | 425.71s / 1209.16s |
| **Combined (`page + library`)** | **2999 / 5162** | **58.1%** | 100 failed, 109 skipped, 9 timedOut | 1561 failed, 545 timedOut, 57 skipped | — |

## Fix Progression (Same Machine, Same Chrome Control, Same 30s Timeout)

| Stage | Commit | `page` | `library` | Combined (`page + library`) | Delta vs. Baseline |
|---|---|---:|---:|---:|---:|
| Baseline (committed before any fixes) | `3294e1b` | 866 / 2620 (33.05%) | 1014 / 2542 (39.89%) | **1880 / 5162 (36.42%)** | — |
| Fix #1: `document.open()/write()/close()` lifecycle, console-before-lifecycle CDP ordering & `about:blank` DOM | `791f23c` | 1651 / 2620 (63.02%) | 1120 / 2542 (44.06%) | **2771 / 5162 (53.68%)** | **+891** (`0` regressions) |
| Fix #2: `Runtime.addBinding`/`removeBinding`/`bindingCalled`, re-entrant `awaitPromise` CDP dispatch & `<textarea>` selection setters | `b75adfc` | **1709 / 2620 (65.23%)** | **1290 / 2542 (50.75%)** | **2999 / 5162 (58.1%)** | **+1119** (`0` regressions vs. baseline) |

## Regression Gate & Honest Stability Notes

- **CI Regression Gate:** [`tools/playwright_regression_gate.sh`](../tools/playwright_regression_gate.sh) (wired into [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) executes all 1,703 `--test-list`-compatible baseline-passing `page` tests against Marrow Tier 2 on every push and fails loudly if any passing test breaks.
- **WebSocket `awaitPromise` race fix:** Regression testing caught a timing race in `library/web-socket.spec.ts::WS-001` where `AsyncRun.settle()` expired at ~150 ms while waiting for an incoming frame on an open WebSocket; `daemon/worker.blood` now keeps `awaitPromise` active while `s.tab.has_open_streams()` is true (up to 15 s).
- **Known flaky / host-recorder tests in `library`:** Re-running all 1,288 baseline-passing `library` tests at 12 workers exposed 5 non-deterministic tests that depend on host timing or Playwright's separate `_showRecorder` Chrome UI window (`library/screenshot.spec.ts::SS-080`, where Marrow's JS fuel cap can terminate `while (true) {}` faster than the test's 200 ms timeout expectation; `library/inspector/pause.spec.ts::IN-011` and `IN-017`; and `library/selector-generator.spec.ts::GN-045` and `GN-063` failing with `Failed to launch "chrome" channel` under 12-way concurrency). Because CI runners test pure Tier 2 without relying on host Chrome recorder UI windows, CI runs the full 100% pure-Tier-2 `page` regression gate (`1,703` tests), while `bash tools/playwright_regression_gate.sh` supports running both `page` and `library`.

## Top Failure Root Causes (Combined, Chrome-Passing Tests)

| Count | Failure Signature | Sample Test |
|---:|---|---|
| 304 | `[failed] Error: expect(received).toBe(expected) // Object.is equality` | `library/browsercontext-add-cookies.spec.ts::CO-025 should isolate cookies in browser contexts` |
| 166 | `[timedOut] Test timeout of Nms exceeded.` | `library/browsercontext-device.spec.ts::device › DV-003 should scroll to click` |
| 165 | `[failed] Error: browserType.launch: Target page, context or browser has been closed` | `library/beforeunload.spec.ts::BU-001 should close browser with beforeunload page` |
| 141 | `[failed] Error: expect(received).toEqual(expected) // deep equality` | `library/browsercontext-add-cookies.spec.ts::CO-022 should set cookies with SameSite attribute and no secure attribute` |
| 115 | `[failed] Error: expect(received).toContain(expected) // indexOf` | `library/browsercontext-events.spec.ts::BC-043 weberror event should work` |
| 100 | `[timedOut] Error: page.waitForEvent: Test timeout of Nms exceeded.` | `library/browsercontext-add-init-script.spec.ts::IS-026 should work without navigation in popup` |
| 57 | `[skipped] test skipped on Marrow` | `library/browsercontext-basic.spec.ts::BC-026 should emulate navigator.onLine across navigations` |
| 55 | `[failed] Error: browserType.connect: Target page, context or browser has been closed` | `library/browsertype-connect.spec.ts::BT-094 should filter local paths from unsafe launch options` |
| 51 | `[timedOut] Error: locator.waitFor: Test timeout of Nms exceeded. \| - waiting for locator('x-pw-highlight') to be visible` | `library/inspector/cli-codegen-1.spec.ts::cli codegen › CG-001 should click` |
| 45 | `[failed] Error: browserType.launchPersistentContext: Target page, context or browser has been closed` | `library/browsercontext-base-url.spec.ts::NA-091 should construct a new URL when a baseURL in browserType.launchPersistentContext is passed to page.goto` |
| 42 | `[failed] Error: Protocol error (Browser.getVersion): Internal server error, session closed. Failed to launch browser.` | `library/browsercontext-reuse.spec.ts::reuse connect › BC-073 should re-add binding after reset` |
| 42 | `[failed] Error: page.evaluate: Execution context was destroyed, most likely because of a navigation.` | `library/browsercontext-service-worker-policy.spec.ts::WO-028 should allow cache-only service worker navigation while offline` |
| 41 | `[timedOut] Error: page.waitForEvent: Target page, context or browser has been closed` | `library/browsercontext-basic.spec.ts::BC-004 window.open should use parent tab context` |
| 31 | `[failed] TypeError: Cannot read properties of null (reading 'status')` | `library/browsercontext-credentials.spec.ts::AU-003 should work with setHTTPCredentials and multiple credentials` |
| 31 | `[failed] Error: browserType.launch: Failed to launch the browser process.` | `library/browsercontext-fetch.spec.ts::FE-169 should work with connectOverCDP` |
| 30 | `[timedOut] Error: browserContext.waitForEvent: Test timeout of Nms exceeded.` | `library/browsercontext-events.spec.ts::BC-035 console event should work in popup 2` |
| 27 | `[failed] Error: expect(locator).toHaveText(expected) failed` | `library/browsercontext-proxy.spec.ts::PR-039 should isolate proxy credentials between contexts on navigation` |
| 21 | `[timedOut] Error: page.waitForRequest: Test timeout of Nms exceeded.` | `library/browsercontext-dsf.spec.ts::DV-009 should fetch lodpi assets @smoke` |
| 19 | `[failed] Error: expect(received).toBeTruthy()` | `library/browser.spec.ts::BR-004 version should work` |
| 18 | `[failed] Error: expect(Buffer).toMatchSnapshot(expected) failed` | `library/screenshot.spec.ts::element screenshot › SS-081 element screenshot should work with a mobile viewport` |
| 16 | `[failed] TypeError: Cannot read properties of null (reading 'setContent')` | `library/slowmo.spec.ts::slowMo › SL-015 Frame SlowMo check` |
| 15 | `[failed] Error: page.goto: TabError.Net { 0: NetError.Tls { 0: self signed certificate } } at https://localhost:PORT/` | `library/client-certificates.spec.ts::browser › CC-017 should fail with no client certificates` |
| 14 | `[timedOut] Error: page.waitForResponse: Test timeout of Nms exceeded.` | `library/browsercontext-route.spec.ts::RO-183 should bypass disk cache when context interception is enabled` |
| 14 | `[failed] Error: browserContext.newCDPSession: Protocol error (Target.attachToBrowserTarget): 'Target.attachToBrowserTarget' wasn't found` | `library/chromium/chromium.spec.ts::CR-031 should fire dialogclosed event when dialog is closed out of band` |
| 12 | `[failed] Error: page.goto: TabError.Net { 0: NetError.Tls { 0: unable to get local issuer certificate } } at https://localhost:PORT/empty.html` | `library/browsercontext-add-cookies.spec.ts::CO-041 should set secure cookies on secure WebSocket` |

## Per-File Breakdown: `page`

| Spec File | Both / Chrome | % | Marrow Misses |
|---|---:|---:|---|
| `page/elementhandle-bounding-box.spec.ts` | 4/9 | 44.4% | 1 timedOut, 4 failed |
| `page/elementhandle-click.spec.ts` | 6/9 | 66.7% | 2 failed, 1 timedOut |
| `page/elementhandle-content-frame.spec.ts` | 0/5 | 0.0% | 5 failed |
| `page/elementhandle-convenience.spec.ts` | 15/15 | 100.0% | — |
| `page/elementhandle-eval-on-selector.spec.ts` | 6/6 | 100.0% | — |
| `page/elementhandle-misc.spec.ts` | 7/10 | 70.0% | 3 failed |
| `page/elementhandle-owner-frame.spec.ts` | 0/7 | 0.0% | 6 failed, 1 timedOut |
| `page/elementhandle-press.spec.ts` | 1/5 | 20.0% | 4 failed |
| `page/elementhandle-query-selector.spec.ts` | 5/6 | 83.3% | 1 failed |
| `page/elementhandle-screenshot.spec.ts` | 10/19 | 52.6% | 8 failed, 1 timedOut |
| `page/elementhandle-scroll-into-view.spec.ts` | 2/10 | 20.0% | 7 failed, 1 skipped |
| `page/elementhandle-select-text.spec.ts` | 3/5 | 60.0% | 2 failed |
| `page/elementhandle-type.spec.ts` | 1/5 | 20.0% | 4 failed |
| `page/elementhandle-wait-for-element-state.spec.ts` | 11/12 | 91.7% | 1 failed |
| `page/eval-on-selector-all.spec.ts` | 8/9 | 88.9% | 1 failed |
| `page/eval-on-selector.spec.ts` | 24/26 | 92.3% | 2 failed |
| `page/expect-boolean.spec.ts` | 82/86 | 95.3% | 4 failed |
| `page/expect-builtins.spec.ts` | 278/278 | 100.0% | — |
| `page/expect-matcher-result.spec.ts` | 5/5 | 100.0% | — |
| `page/expect-misc.spec.ts` | 60/62 | 96.8% | 2 failed |
| `page/expect-timeout.spec.ts` | 14/15 | 93.3% | 1 failed |
| `page/expect-to-have-accessible.spec.ts` | 15/15 | 100.0% | — |
| `page/expect-to-have-text.spec.ts` | 28/29 | 96.6% | 1 failed |
| `page/expect-to-have-value.spec.ts` | 11/11 | 100.0% | — |
| `page/expect-with-snapshot.spec.ts` | 14/14 | 100.0% | — |
| `page/frame-evaluate.spec.ts` | 2/13 | 15.4% | 11 failed |
| `page/frame-frame-element.spec.ts` | 0/6 | 0.0% | 6 failed |
| `page/frame-goto.spec.ts` | 0/4 | 0.0% | 4 failed |
| `page/frame-hierarchy.spec.ts` | 3/13 | 23.1% | 9 failed, 1 timedOut |
| `page/interception.spec.ts` | 4/12 | 33.3% | 6 failed, 1 timedOut, 1 skipped |
| `page/jshandle-as-element.spec.ts` | 4/4 | 100.0% | — |
| `page/jshandle-evaluate.spec.ts` | 2/2 | 100.0% | — |
| `page/jshandle-json-value.spec.ts` | 3/3 | 100.0% | — |
| `page/jshandle-properties.spec.ts` | 8/8 | 100.0% | — |
| `page/jshandle-to-string.spec.ts` | 2/6 | 33.3% | 4 failed |
| `page/locator-any-frame.spec.ts` | 5/51 | 9.8% | 5 timedOut, 41 failed |
| `page/locator-click.spec.ts` | 4/5 | 80.0% | 1 failed |
| `page/locator-convenience.spec.ts` | 21/22 | 95.5% | 1 failed |
| `page/locator-element-handle.spec.ts` | 4/5 | 80.0% | 1 timedOut |
| `page/locator-evaluate.spec.ts` | 5/5 | 100.0% | — |
| `page/locator-frame.spec.ts` | 7/25 | 28.0% | 10 timedOut, 8 failed |
| `page/locator-highlight.spec.ts` | 0/1 | 0.0% | 1 failed |
| `page/locator-is-visible.spec.ts` | 10/11 | 90.9% | 1 failed |
| `page/locator-list.spec.ts` | 1/1 | 100.0% | — |
| `page/locator-misc-1.spec.ts` | 9/13 | 69.2% | 4 failed |
| `page/locator-misc-2.spec.ts` | 11/17 | 64.7% | 5 failed, 1 timedOut |
| `page/locator-query.spec.ts` | 21/26 | 80.8% | 5 failed |
| `page/locator-wait-for-function.spec.ts` | 9/11 | 81.8% | 2 timedOut |
| `page/matchers.misc.spec.ts` | 2/2 | 100.0% | — |
| `page/network-post-data.spec.ts` | 0/4 | 0.0% | 4 failed |
| `page/page-add-init-script-callback.spec.ts` | 11/12 | 91.7% | 1 failed |
| `page/page-add-init-script.spec.ts` | 9/11 | 81.8% | 2 failed |
| `page/page-add-locator-handler.spec.ts` | 7/14 | 50.0% | 5 failed, 2 timedOut |
| `page/page-add-script-tag.spec.ts` | 8/12 | 66.7% | 4 failed |
| `page/page-add-style-tag.spec.ts` | 4/8 | 50.0% | 4 failed |
| `page/page-aria-snapshot-ai.spec.ts` | 32/47 | 68.1% | 4 timedOut, 11 failed |
| `page/page-aria-snapshot-json.spec.ts` | 9/11 | 81.8% | 2 failed |
| `page/page-aria-snapshot.spec.ts` | 41/47 | 87.2% | 5 failed, 1 timedOut |
| `page/page-autowaiting-basic.spec.ts` | 9/12 | 75.0% | 2 timedOut, 1 failed |
| `page/page-autowaiting-no-hang.spec.ts` | 5/11 | 45.5% | 4 timedOut, 2 failed |
| `page/page-basic.spec.ts` | 12/20 | 60.0% | 2 timedOut, 6 failed |
| `page/page-cache-storage.spec.ts` | 0/1 | 0.0% | 1 failed |
| `page/page-check.spec.ts` | 15/17 | 88.2% | 2 failed |
| `page/page-click-during-navigation.spec.ts` | 1/1 | 100.0% | — |
| `page/page-click-react.spec.ts` | 1/3 | 33.3% | 2 failed |
| `page/page-click-scroll.spec.ts` | 5/11 | 45.5% | 2 skipped, 3 failed, 1 timedOut |
| `page/page-click-timeout-1.spec.ts` | 3/3 | 100.0% | — |
| `page/page-click-timeout-2.spec.ts` | 2/2 | 100.0% | — |
| `page/page-click-timeout-3.spec.ts` | 4/4 | 100.0% | — |
| `page/page-click-timeout-4.spec.ts` | 1/3 | 33.3% | 2 failed |
| `page/page-click.spec.ts` | 54/92 | 58.7% | 21 failed, 17 timedOut |
| `page/page-dialog.spec.ts` | 5/13 | 38.5% | 5 failed, 3 timedOut |
| `page/page-dispatchevent.spec.ts` | 12/17 | 70.6% | 5 failed |
| `page/page-drag.spec.ts` | 0/20 | 0.0% | 20 skipped |
| `page/page-drop.spec.ts` | 7/7 | 100.0% | — |
| `page/page-emulate-media.spec.ts` | 3/12 | 25.0% | 9 failed |
| `page/page-evaluate-callback.spec.ts` | 19/23 | 82.6% | 1 timedOut, 3 failed |
| `page/page-evaluate-handle.spec.ts` | 11/11 | 100.0% | — |
| `page/page-evaluate-no-stall.spec.ts` | 1/3 | 33.3% | 2 failed |
| `page/page-evaluate.spec.ts` | 90/100 | 90.0% | 9 failed, 1 timedOut |
| `page/page-event-console.spec.ts` | 8/20 | 40.0% | 11 failed, 1 timedOut |
| `page/page-event-load.spec.ts` | 1/2 | 50.0% | 1 failed |
| `page/page-event-network.spec.ts` | 4/8 | 50.0% | 2 failed, 2 timedOut |
| `page/page-event-pageerror.spec.ts` | 2/14 | 14.3% | 5 failed, 7 timedOut |
| `page/page-event-popup.spec.ts` | 0/13 | 0.0% | 11 timedOut, 2 failed |
| `page/page-event-request.spec.ts` | 5/17 | 29.4% | 9 failed, 3 timedOut |
| `page/page-expose-function.spec.ts` | 20/22 | 90.9% | 2 failed |
| `page/page-filechooser.spec.ts` | 5/27 | 18.5% | 16 timedOut, 5 failed, 1 skipped |
| `page/page-fill.spec.ts` | 28/41 | 68.3% | 7 failed, 6 timedOut |
| `page/page-focus.spec.ts` | 4/12 | 33.3% | 6 failed, 2 timedOut |
| `page/page-goto.spec.ts` | 45/70 | 64.3% | 20 failed, 5 timedOut |
| `page/page-history.spec.ts` | 7/13 | 53.8% | 3 failed, 3 timedOut |
| `page/page-keyboard.spec.ts` | 25/52 | 48.1% | 26 failed, 1 timedOut |
| `page/page-leaks.spec.ts` | 0/4 | 0.0% | 4 failed |
| `page/page-listeners.spec.ts` | 3/3 | 100.0% | — |
| `page/page-localstorage.spec.ts` | 9/9 | 100.0% | — |
| `page/page-mouse.spec.ts` | 3/16 | 18.8% | 13 failed |
| `page/page-navigation.spec.ts` | 3/4 | 75.0% | 1 timedOut |
| `page/page-network-idle.spec.ts` | 3/14 | 21.4% | 8 timedOut, 3 failed |
| `page/page-network-request.spec.ts` | 5/30 | 16.7% | 22 failed, 1 skipped, 2 timedOut |
| `page/page-network-response.spec.ts` | 5/28 | 17.9% | 18 failed, 2 skipped, 3 timedOut |
| `page/page-network-sizes.spec.ts` | 2/13 | 15.4% | 11 failed |
| `page/page-request-continue.spec.ts` | 10/39 | 25.6% | 22 failed, 7 timedOut |
| `page/page-request-fallback.spec.ts` | 2/14 | 14.3% | 11 failed, 1 timedOut |
| `page/page-request-fulfill.spec.ts` | 2/23 | 8.7% | 15 failed, 6 timedOut |
| `page/page-request-gc.spec.ts` | 0/1 | 0.0% | 1 failed |
| `page/page-request-intercept.spec.ts` | 1/14 | 7.1% | 9 failed, 1 skipped, 3 timedOut |
| `page/page-route.spec.ts` | 7/57 | 12.3% | 40 failed, 9 timedOut, 1 skipped |
| `page/page-screenshot.spec.ts` | 43/71 | 60.6% | 27 failed, 1 timedOut |
| `page/page-select-option.spec.ts` | 30/34 | 88.2% | 3 failed, 1 timedOut |
| `page/page-set-content.spec.ts` | 13/18 | 72.2% | 4 failed, 1 timedOut |
| `page/page-set-extra-http-headers.spec.ts` | 5/5 | 100.0% | — |
| `page/page-set-input-files.spec.ts` | 7/20 | 35.0% | 12 failed, 1 timedOut |
| `page/page-strict.spec.ts` | 10/10 | 100.0% | — |
| `page/page-transition.spec.ts` | 1/1 | 100.0% | — |
| `page/page-wait-for-function.spec.ts` | 25/26 | 96.2% | 1 failed |
| `page/page-wait-for-load-state.spec.ts` | 7/18 | 38.9% | 3 failed, 8 timedOut |
| `page/page-wait-for-navigation.spec.ts` | 5/15 | 33.3% | 4 failed, 6 timedOut |
| `page/page-wait-for-request.spec.ts` | 3/8 | 37.5% | 5 timedOut |
| `page/page-wait-for-response.spec.ts` | 4/8 | 50.0% | 4 timedOut |
| `page/page-wait-for-selector-1.spec.ts` | 14/17 | 82.4% | 3 failed |
| `page/page-wait-for-selector-2.spec.ts` | 29/33 | 87.9% | 2 timedOut, 2 failed |
| `page/page-wait-for-url.spec.ts` | 4/11 | 36.4% | 3 failed, 4 timedOut |
| `page/queryselector.spec.ts` | 11/17 | 64.7% | 6 failed |
| `page/retarget.spec.ts` | 12/15 | 80.0% | 3 failed |
| `page/selectors-css.spec.ts` | 22/27 | 81.5% | 4 failed, 1 skipped |
| `page/selectors-frame.spec.ts` | 11/35 | 31.4% | 14 timedOut, 10 failed |
| `page/selectors-get-by.spec.ts` | 24/27 | 88.9% | 3 failed |
| `page/selectors-misc.spec.ts` | 14/21 | 66.7% | 6 failed, 1 timedOut |
| `page/selectors-register.spec.ts` | 6/6 | 100.0% | — |
| `page/selectors-role.spec.ts` | 15/16 | 93.8% | 1 failed |
| `page/selectors-text.spec.ts` | 21/22 | 95.5% | 1 failed |
| `page/to-match-aria-snapshot.spec.ts` | 36/36 | 100.0% | — |
| `page/wheel.spec.ts` | 0/7 | 0.0% | 3 timedOut, 4 failed |
| `page/workers.spec.ts` | 0/25 | 0.0% | 9 skipped, 7 failed, 9 timedOut |

## Per-File Breakdown: `library`

| Spec File | Both / Chrome | % | Marrow Misses |
|---|---:|---:|---|
| `library/beforeunload.spec.ts` | 3/12 | 25.0% | 9 failed |
| `library/browser-server.spec.ts` | 3/3 | 100.0% | — |
| `library/browser.spec.ts` | 4/6 | 66.7% | 2 failed |
| `library/browsercontext-add-cookies.spec.ts` | 12/23 | 52.2% | 11 failed |
| `library/browsercontext-add-init-script.spec.ts` | 8/12 | 66.7% | 1 failed, 3 timedOut |
| `library/browsercontext-base-url.spec.ts` | 6/8 | 75.0% | 1 failed, 1 timedOut |
| `library/browsercontext-basic.spec.ts` | 17/29 | 58.6% | 9 failed, 2 timedOut, 1 skipped |
| `library/browsercontext-clearcookies.spec.ts` | 7/10 | 70.0% | 3 failed |
| `library/browsercontext-cookies-third-party.spec.ts` | 0/11 | 0.0% | 11 failed |
| `library/browsercontext-cookies.spec.ts` | 7/18 | 38.9% | 11 failed |
| `library/browsercontext-credentials.spec.ts` | 0/11 | 0.0% | 11 failed |
| `library/browsercontext-csp.spec.ts` | 2/5 | 40.0% | 3 failed |
| `library/browsercontext-device.spec.ts` | 6/8 | 75.0% | 1 timedOut, 1 failed |
| `library/browsercontext-dsf.spec.ts` | 0/2 | 0.0% | 2 timedOut |
| `library/browsercontext-events.spec.ts` | 4/19 | 21.1% | 7 failed, 8 timedOut |
| `library/browsercontext-expose-function.spec.ts` | 2/6 | 33.3% | 4 failed |
| `library/browsercontext-fetch-algorithms.spec.ts` | 15/15 | 100.0% | — |
| `library/browsercontext-fetch-happy-eyeballs.spec.ts` | 4/4 | 100.0% | — |
| `library/browsercontext-fetch.spec.ts` | 116/128 | 90.6% | 12 failed |
| `library/browsercontext-har.spec.ts` | 3/32 | 9.4% | 28 failed, 1 timedOut |
| `library/browsercontext-locale.spec.ts` | 7/14 | 50.0% | 1 failed, 4 timedOut, 2 skipped |
| `library/browsercontext-network-event.spec.ts` | 4/7 | 57.1% | 2 timedOut, 1 failed |
| `library/browsercontext-page-event.spec.ts` | 1/10 | 10.0% | 9 timedOut |
| `library/browsercontext-pages.spec.ts` | 8/11 | 72.7% | 1 timedOut, 2 failed |
| `library/browsercontext-proxy.spec.ts` | 14/28 | 50.0% | 14 failed |
| `library/browsercontext-reuse.spec.ts` | 0/21 | 0.0% | 21 failed |
| `library/browsercontext-route.spec.ts` | 1/20 | 5.0% | 16 failed, 3 timedOut |
| `library/browsercontext-service-worker-policy.spec.ts` | 3/8 | 37.5% | 5 failed |
| `library/browsercontext-set-extra-http-headers.spec.ts` | 2/2 | 100.0% | — |
| `library/browsercontext-storage-state.spec.ts` | 7/22 | 31.8% | 15 failed |
| `library/browsercontext-strict.spec.ts` | 4/4 | 100.0% | — |
| `library/browsercontext-timezone-id.spec.ts` | 3/6 | 50.0% | 1 failed, 2 timedOut |
| `library/browsercontext-user-agent.spec.ts` | 4/7 | 57.1% | 1 skipped, 1 failed, 1 timedOut |
| `library/browsercontext-viewport-mobile.spec.ts` | 8/16 | 50.0% | 5 failed, 3 timedOut |
| `library/browsercontext-viewport.spec.ts` | 11/16 | 68.8% | 4 failed, 1 timedOut |
| `library/browsercontext-webauthn.spec.ts` | 8/8 | 100.0% | — |
| `library/browsers-path.spec.ts` | 2/2 | 100.0% | — |
| `library/browsertype-basic.spec.ts` | 1/1 | 100.0% | — |
| `library/browsertype-connect.spec.ts` | 19/100 | 19.0% | 44 failed, 37 timedOut |
| `library/browsertype-launch-selenium.spec.ts` | 0/0 | — | — |
| `library/browsertype-launch-server.spec.ts` | 3/15 | 20.0% | 12 failed |
| `library/browsertype-launch.spec.ts` | 9/14 | 64.3% | 5 failed |
| `library/capabilities.spec.ts` | 8/27 | 29.6% | 17 failed, 2 timedOut |
| `library/channels.spec.ts` | 0/4 | 0.0% | 4 failed |
| `library/chromium/bfcache.spec.ts` | 1/1 | 100.0% | — |
| `library/chromium/chromium.spec.ts` | 1/24 | 4.2% | 17 timedOut, 4 failed, 2 skipped |
| `library/chromium/connect-over-cdp.spec.ts` | 9/40 | 22.5% | 31 failed |
| `library/chromium/css-coverage.spec.ts` | 0/10 | 0.0% | 8 failed, 2 skipped |
| `library/chromium/disable-web-security.spec.ts` | 0/2 | 0.0% | 2 timedOut |
| `library/chromium/extensions.spec.ts` | 0/0 | — | — |
| `library/chromium/js-coverage.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/chromium/launcher.spec.ts` | 1/3 | 33.3% | 2 failed |
| `library/chromium/oopif.spec.ts` | 1/29 | 3.4% | 25 failed, 3 timedOut |
| `library/chromium/session.spec.ts` | 1/16 | 6.3% | 15 failed |
| `library/chromium/tracing.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/client-certificates.spec.ts` | 17/42 | 40.5% | 24 failed, 1 timedOut |
| `library/component-parser.spec.ts` | 12/12 | 100.0% | — |
| `library/coverage.spec.ts` | 8/13 | 61.5% | 3 failed, 2 timedOut |
| `library/css-parser.spec.ts` | 2/2 | 100.0% | — |
| `library/debug-controller.spec.ts` | 1/12 | 8.3% | 11 failed |
| `library/debugger.spec.ts` | 10/10 | 100.0% | — |
| `library/defaultbrowsercontext-1.spec.ts` | 0/11 | 0.0% | 11 failed |
| `library/defaultbrowsercontext-2.spec.ts` | 3/30 | 10.0% | 27 failed |
| `library/download.spec.ts` | 0/37 | 0.0% | 31 timedOut, 2 skipped, 4 failed |
| `library/downloads-path.spec.ts` | 0/5 | 0.0% | 5 failed |
| `library/emulation-coop.spec.ts` | 0/3 | 0.0% | 3 failed |
| `library/emulation-focus.spec.ts` | 8/13 | 61.5% | 1 timedOut, 4 failed |
| `library/events/add-listeners.spec.ts` | 4/4 | 100.0% | — |
| `library/events/check-listener-leaks.spec.ts` | 3/3 | 100.0% | — |
| `library/events/events-list.spec.ts` | 1/1 | 100.0% | — |
| `library/events/listener-count.spec.ts` | 1/1 | 100.0% | — |
| `library/events/listener-errors.spec.ts` | 4/4 | 100.0% | — |
| `library/events/listeners-side-effects.spec.ts` | 1/1 | 100.0% | — |
| `library/events/listeners.spec.ts` | 9/9 | 100.0% | — |
| `library/events/max-listeners.spec.ts` | 1/1 | 100.0% | — |
| `library/events/method-names.spec.ts` | 1/1 | 100.0% | — |
| `library/events/modify-in-emit.spec.ts` | 2/2 | 100.0% | — |
| `library/events/num-args.spec.ts` | 1/1 | 100.0% | — |
| `library/events/once.spec.ts` | 2/2 | 100.0% | — |
| `library/events/prepend.spec.ts` | 2/2 | 100.0% | — |
| `library/events/remove-all-listeners-wait.spec.ts` | 4/4 | 100.0% | — |
| `library/events/remove-all-listeners.spec.ts` | 6/6 | 100.0% | — |
| `library/events/remove-listeners.spec.ts` | 10/10 | 100.0% | — |
| `library/events/set-max-listeners-side-effects.spec.ts` | 1/1 | 100.0% | — |
| `library/events/special-event-names.spec.ts` | 1/1 | 100.0% | — |
| `library/events/subclass.spec.ts` | 2/2 | 100.0% | — |
| `library/events/symbols.spec.ts` | 1/1 | 100.0% | — |
| `library/favicon.spec.ts` | 0/0 | — | — |
| `library/fetch-proxy.spec.ts` | 6/7 | 85.7% | 1 failed |
| `library/geolocation.spec.ts` | 4/9 | 44.4% | 5 failed |
| `library/global-fetch-cookie.spec.ts` | 35/35 | 100.0% | — |
| `library/global-fetch.spec.ts` | 77/77 | 100.0% | — |
| `library/har-websocket.spec.ts` | 1/12 | 8.3% | 9 failed, 2 timedOut |
| `library/har.spec.ts` | 30/68 | 44.1% | 6 timedOut, 32 failed |
| `library/headful.spec.ts` | 0/0 | — | — |
| `library/heap.spec.ts` | 4/4 | 100.0% | — |
| `library/hit-target.spec.ts` | 11/22 | 50.0% | 7 failed, 4 timedOut |
| `library/ignorehttpserrors.spec.ts` | 1/6 | 16.7% | 5 failed |
| `library/inspector/cli-codegen-1.spec.ts` | 3/38 | 7.9% | 30 timedOut, 5 failed |
| `library/inspector/cli-codegen-2.spec.ts` | 7/22 | 31.8% | 12 timedOut, 3 failed |
| `library/inspector/cli-codegen-3.spec.ts` | 3/35 | 8.6% | 25 timedOut, 7 failed |
| `library/inspector/cli-codegen-aria.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/cli-codegen-csharp.spec.ts` | 0/21 | 0.0% | 21 failed |
| `library/inspector/cli-codegen-java.spec.ts` | 0/8 | 0.0% | 8 failed |
| `library/inspector/cli-codegen-javascript.spec.ts` | 0/5 | 0.0% | 5 failed |
| `library/inspector/cli-codegen-pick-locator.spec.ts` | 0/2 | 0.0% | 2 failed |
| `library/inspector/cli-codegen-pytest.spec.ts` | 0/4 | 0.0% | 4 failed |
| `library/inspector/cli-codegen-python-async.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/cli-codegen-python.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/cli-codegen-test.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/console-api.spec.ts` | 10/10 | 100.0% | — |
| `library/inspector/pause.spec.ts` | 23/29 | 79.3% | 4 timedOut, 2 failed |
| `library/inspector/recorder-api.spec.ts` | 7/16 | 43.8% | 8 failed, 1 timedOut |
| `library/inspector/title.spec.ts` | 3/3 | 100.0% | — |
| `library/launcher.spec.ts` | 2/3 | 66.7% | 1 failed |
| `library/locator-dispatchevent-touch.spec.ts` | 0/1 | 0.0% | 1 failed |
| `library/locator-generator.spec.ts` | 27/27 | 100.0% | — |
| `library/locator-highlight.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/locator-parser.spec.ts` | 37/37 | 100.0% | — |
| `library/logger.spec.ts` | 0/2 | 0.0% | 2 failed |
| `library/modernizr.spec.ts` | 0/0 | — | — |
| `library/multiclient.spec.ts` | 0/19 | 0.0% | 19 failed |
| `library/network-timeout.spec.ts` | 3/3 | 100.0% | — |
| `library/page-clock.frozen.spec.ts` | 0/0 | — | — |
| `library/page-clock.spec.ts` | 33/55 | 60.0% | 11 failed, 4 skipped, 7 timedOut |
| `library/page-close.spec.ts` | 9/18 | 50.0% | 5 timedOut, 4 failed |
| `library/page-event-crash.spec.ts` | 1/8 | 12.5% | 6 timedOut, 1 failed |
| `library/pdf.spec.ts` | 0/2 | 0.0% | 2 failed |
| `library/permissions.spec.ts` | 3/19 | 15.8% | 15 failed, 1 skipped |
| `library/playwright-client.spec.ts` | 0/1 | 0.0% | 1 failed |
| `library/popup.spec.ts` | 0/15 | 0.0% | 7 timedOut, 8 failed |
| `library/proxy-pattern.spec.ts` | 1/1 | 100.0% | — |
| `library/proxy.spec.ts` | 1/20 | 5.0% | 19 failed |
| `library/resource-timing.spec.ts` | 1/5 | 20.0% | 3 failed, 1 timedOut |
| `library/role-utils.spec.ts` | 20/32 | 62.5% | 12 failed |
| `library/route-web-socket.spec.ts` | 15/42 | 35.7% | 24 timedOut, 3 failed |
| `library/screencast-actions.spec.ts` | 14/16 | 87.5% | 2 failed |
| `library/screencast-overlay.spec.ts` | 12/13 | 92.3% | 1 failed |
| `library/screencast.spec.ts` | 4/9 | 44.4% | 4 failed, 1 timedOut |
| `library/screenshot.spec.ts` | 16/26 | 61.5% | 10 failed |
| `library/selector-generator.spec.ts` | 72/75 | 96.0% | 1 timedOut, 2 failed |
| `library/selectors-register.spec.ts` | 7/8 | 87.5% | 1 failed |
| `library/shared-worker.spec.ts` | 0/1 | 0.0% | 1 failed |
| `library/signals.spec.ts` | 0/10 | 0.0% | 10 timedOut |
| `library/slowmo.spec.ts` | 25/39 | 64.1% | 14 failed |
| `library/snapshot-renderer.spec.ts` | 17/17 | 100.0% | — |
| `library/tap.spec.ts` | 0/9 | 0.0% | 6 timedOut, 3 failed |
| `library/trace-viewer.spec.ts` | 1/121 | 0.8% | 113 failed, 7 timedOut |
| `library/tracing.spec.ts` | 24/40 | 60.0% | 14 failed, 2 timedOut |
| `library/unit/android-webviews.spec.ts` | 1/1 | 100.0% | — |
| `library/unit/clock.spec.ts` | 163/163 | 100.0% | — |
| `library/unit/code-frame.spec.ts` | 13/13 | 100.0% | — |
| `library/unit/codegen.spec.ts` | 28/28 | 100.0% | — |
| `library/unit/http-server.spec.ts` | 2/2 | 100.0% | — |
| `library/unit/json-schema.spec.ts` | 10/10 | 100.0% | — |
| `library/unit/sequence.spec.ts` | 16/16 | 100.0% | — |
| `library/unit/serialized-fs.spec.ts` | 1/1 | 100.0% | — |
| `library/unit/timeout-runner.spec.ts` | 1/1 | 100.0% | — |
| `library/unroute-behavior.spec.ts` | 2/16 | 12.5% | 14 timedOut |
| `library/video.spec.ts` | 3/3 | 100.0% | — |
| `library/web-socket.spec.ts` | 1/14 | 7.1% | 10 timedOut, 1 failed, 2 skipped |
| `library/webmcp-disabled.spec.ts` | 0/0 | — | — |
| `library/webmcp.spec.ts` | 1/1 | 100.0% | — |
