# Playwright CDP Conformance Score (Marrow Tier 2 vs. Chrome)

Official Playwright `chromium-page` and `chromium-library` suites executed over Chrome DevTools Protocol (`connectOverCDP`) against **Marrow Tier 2 only** (zero Tier 3, zero `--auto-escalate`) vs. headless Chrome on the same machine.

> **Scoring rule:** `Score = tests both pass / tests Chrome passes`. Skips, crashes, timeouts, and missing tests all count as misses. Zero Playwright test assertions, prompts, timeouts, or skip lists were modified.

## Environment & Provenance

- **Commit:** `b78b6d947660f93407e23b8a150441d6c1d029bc`
- **Date (UTC):** `2026-12-31T09:15:04.914Z`
- **Marrow:** `marrowd 0.7.0` (Tier 2 only; SHA-256 `b0f8be0072230ffc...`)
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
| `page` | **866 / 2620** | **33.05%** | 19 skipped, 5 timedOut, 9 failed | 1147 timedOut, 567 failed, 40 skipped | 265.73s / 1741.52s |
| `library` | **1014 / 2542** | **39.89%** | 91 failed, 90 skipped, 4 timedOut | 977 failed, 434 timedOut, 117 skipped | 425.71s / 5274.84s |
| **Combined (`page + library`)** | **1880 / 5162** | **36.42%** | 100 failed, 109 skipped, 9 timedOut | 1544 failed, 1581 timedOut, 157 skipped | — |

## Top Failure Root Causes (Combined, Chrome-Passing Tests)

| Count | Failure Signature | Sample Test |
|---:|---|---|
| 1128 | `[timedOut] Error: page.setContent: Test timeout of Nms exceeded. \| - setting frame content, waiting until "load"` | `library/beforeunload.spec.ts::BU-008 should not stall on click when dismissing beforeunload` |
| 232 | `[failed] Error: expect(received).toBe(expected) // Object.is equality` | `library/browsercontext-add-cookies.spec.ts::CO-025 should isolate cookies in browser contexts` |
| 157 | `[skipped] test skipped on Marrow` | `library/browsercontext-basic.spec.ts::BC-026 should emulate navigator.onLine across navigations` |
| 137 | `[failed] Error: browserContext.newPage: Protocol error (Runtime.addBinding): 'Runtime.addBinding' wasn't found` | `library/browsercontext-add-init-script.spec.ts::IS-025 should work without navigation, after all bindings` |
| 110 | `[failed] Error: expect(received).toEqual(expected) // deep equality` | `library/browsercontext-add-cookies.spec.ts::CO-022 should set cookies with SameSite attribute and no secure attribute` |
| 109 | `[timedOut] Test timeout of Nms exceeded.` | `library/browsercontext-device.spec.ts::device › DV-003 should scroll to click` |
| 85 | `[failed] Error: expect(received).toContain(expected) // indexOf` | `library/browsercontext-user-agent.spec.ts::UA-006 should work for navigator.userAgentData and sec-ch-ua headers` |
| 77 | `[timedOut] Error: page.setContent: Target page, context or browser has been closed \| - setting frame content, waiting until "load"` | `library/browsercontext-basic.spec.ts::BC-003 should be able to hover across browser contexts in parallel` |
| 75 | `[failed] Error: browserContext._showRecorder: Protocol error (Runtime.addBinding): 'Runtime.addBinding' wasn't found` | `library/selector-generator.spec.ts::selector generator › GN-028 should prefer button over inner span` |
| 69 | `[timedOut] Error: page.waitForEvent: Test timeout of Nms exceeded.` | `library/browsercontext-add-init-script.spec.ts::IS-026 should work without navigation in popup` |
| 64 | `[failed] Error: browserType.launch: Target page, context or browser has been closed` | `library/beforeunload.spec.ts::BU-001 should close browser with beforeunload page` |
| 55 | `[failed] Error: browserType.connect: Target page, context or browser has been closed` | `library/browsertype-connect.spec.ts::BT-094 should filter local paths from unsafe launch options` |
| 49 | `[failed] Error: page.exposeFunction: Protocol error (Runtime.addBinding): 'Runtime.addBinding' wasn't found` | `library/chromium/bfcache.spec.ts::CR-042 bindings should work after restoring from bfcache` |
| 45 | `[failed] Error: browserType.launchPersistentContext: Target page, context or browser has been closed` | `library/browsercontext-base-url.spec.ts::NA-091 should construct a new URL when a baseURL in browserType.launchPersistentContext is passed to page.goto` |
| 42 | `[failed] Error: Protocol error (Browser.getVersion): Internal server error, session closed. Failed to launch browser.` | `library/browsercontext-reuse.spec.ts::reuse connect › BC-073 should re-add binding after reset` |
| 38 | `[failed] Error: page.evaluate: Execution context was destroyed, most likely because of a navigation.` | `library/browsercontext-service-worker-policy.spec.ts::WO-028 should allow cache-only service worker navigation while offline` |
| 37 | `[failed] Error: page.routeWebSocket: Protocol error (Runtime.addBinding): 'Runtime.addBinding' wasn't found` | `library/har-websocket.spec.ts::HA-109 should still capture websocket when route passes messages through` |
| 31 | `[failed] TypeError: Cannot read properties of null (reading 'status')` | `library/browsercontext-credentials.spec.ts::AU-003 should work with setHTTPCredentials and multiple credentials` |
| 31 | `[failed] Error: browserType.launch: Failed to launch the browser process.` | `library/browsercontext-fetch.spec.ts::FE-169 should work with connectOverCDP` |
| 29 | `[failed] Error: page.evaluateHandle: TypeError: Cannot read properties of null (reading 'appendChild')` | `library/browsercontext-user-agent.spec.ts::UA-002 should work for subframes` |
| 23 | `[timedOut] Error: browserContext.waitForEvent: Test timeout of Nms exceeded.` | `library/browsercontext-events.spec.ts::BC-035 console event should work in popup 2` |
| 21 | `[timedOut] (no error message)` | `library/inspector/console-api.spec.ts::IN-046 should support playwright.$, playwright.$$` |
| 21 | `[timedOut] "beforeAll" hook timeout of Nms exceeded.` | `library/trace-viewer.spec.ts::TV-001 should show empty trace viewer` |
| 19 | `[failed] Error: expect(locator).toHaveText(expected) failed` | `library/browsercontext-proxy.spec.ts::PR-039 should isolate proxy credentials between contexts on navigation` |
| 18 | `[timedOut] Error: page.waitForRequest: Test timeout of Nms exceeded.` | `library/browsercontext-dsf.spec.ts::DV-009 should fetch lodpi assets @smoke` |

## Per-File Breakdown: `page`

| Spec File | Both / Chrome | % | Marrow Misses |
|---|---:|---:|---|
| `page/elementhandle-bounding-box.spec.ts` | 1/9 | 11.1% | 8 timedOut |
| `page/elementhandle-click.spec.ts` | 6/9 | 66.7% | 1 failed, 2 timedOut |
| `page/elementhandle-content-frame.spec.ts` | 0/5 | 0.0% | 5 failed |
| `page/elementhandle-convenience.spec.ts` | 5/15 | 33.3% | 9 timedOut, 1 failed |
| `page/elementhandle-eval-on-selector.spec.ts` | 0/6 | 0.0% | 6 timedOut |
| `page/elementhandle-misc.spec.ts` | 3/10 | 30.0% | 3 failed, 4 timedOut |
| `page/elementhandle-owner-frame.spec.ts` | 0/7 | 0.0% | 6 failed, 1 timedOut |
| `page/elementhandle-press.spec.ts` | 0/5 | 0.0% | 5 timedOut |
| `page/elementhandle-query-selector.spec.ts` | 0/6 | 0.0% | 6 timedOut |
| `page/elementhandle-screenshot.spec.ts` | 1/19 | 5.3% | 6 failed, 12 timedOut |
| `page/elementhandle-scroll-into-view.spec.ts` | 0/10 | 0.0% | 1 failed, 8 timedOut, 1 skipped |
| `page/elementhandle-select-text.spec.ts` | 2/5 | 40.0% | 3 failed |
| `page/elementhandle-type.spec.ts` | 0/5 | 0.0% | 5 timedOut |
| `page/elementhandle-wait-for-element-state.spec.ts` | 0/12 | 0.0% | 11 timedOut, 1 failed |
| `page/eval-on-selector-all.spec.ts` | 0/9 | 0.0% | 9 timedOut |
| `page/eval-on-selector.spec.ts` | 4/26 | 15.4% | 22 timedOut |
| `page/expect-boolean.spec.ts` | 11/86 | 12.8% | 75 timedOut |
| `page/expect-builtins.spec.ts` | 278/278 | 100.0% | — |
| `page/expect-matcher-result.spec.ts` | 1/5 | 20.0% | 4 timedOut |
| `page/expect-misc.spec.ts` | 8/62 | 12.9% | 53 timedOut, 1 failed |
| `page/expect-timeout.spec.ts` | 1/15 | 6.7% | 14 timedOut |
| `page/expect-to-have-accessible.spec.ts` | 0/15 | 0.0% | 15 timedOut |
| `page/expect-to-have-text.spec.ts` | 0/29 | 0.0% | 29 timedOut |
| `page/expect-to-have-value.spec.ts` | 0/11 | 0.0% | 11 timedOut |
| `page/expect-with-snapshot.spec.ts` | 0/14 | 0.0% | 14 timedOut |
| `page/frame-evaluate.spec.ts` | 2/13 | 15.4% | 10 failed, 1 timedOut |
| `page/frame-frame-element.spec.ts` | 0/6 | 0.0% | 4 failed, 2 timedOut |
| `page/frame-goto.spec.ts` | 0/4 | 0.0% | 4 failed |
| `page/frame-hierarchy.spec.ts` | 3/13 | 23.1% | 9 failed, 1 timedOut |
| `page/interception.spec.ts` | 4/12 | 33.3% | 6 failed, 1 timedOut, 1 skipped |
| `page/jshandle-as-element.spec.ts` | 1/4 | 25.0% | 1 failed, 2 timedOut |
| `page/jshandle-evaluate.spec.ts` | 2/2 | 100.0% | — |
| `page/jshandle-json-value.spec.ts` | 3/3 | 100.0% | — |
| `page/jshandle-properties.spec.ts` | 6/8 | 75.0% | 2 timedOut |
| `page/jshandle-to-string.spec.ts` | 2/6 | 33.3% | 4 failed |
| `page/locator-any-frame.spec.ts` | 5/51 | 9.8% | 5 timedOut, 41 failed |
| `page/locator-click.spec.ts` | 2/5 | 40.0% | 1 failed, 2 timedOut |
| `page/locator-convenience.spec.ts` | 12/22 | 54.5% | 2 failed, 8 timedOut |
| `page/locator-element-handle.spec.ts` | 0/5 | 0.0% | 5 timedOut |
| `page/locator-evaluate.spec.ts` | 0/5 | 0.0% | 5 timedOut |
| `page/locator-frame.spec.ts` | 6/25 | 24.0% | 14 timedOut, 5 failed |
| `page/locator-highlight.spec.ts` | 0/1 | 0.0% | 1 timedOut |
| `page/locator-is-visible.spec.ts` | 1/11 | 9.1% | 10 timedOut |
| `page/locator-list.spec.ts` | 0/1 | 0.0% | 1 timedOut |
| `page/locator-misc-1.spec.ts` | 4/13 | 30.8% | 5 failed, 4 timedOut |
| `page/locator-misc-2.spec.ts` | 1/17 | 5.9% | 12 timedOut, 4 failed |
| `page/locator-query.spec.ts` | 0/26 | 0.0% | 24 timedOut, 2 failed |
| `page/locator-wait-for-function.spec.ts` | 0/11 | 0.0% | 11 timedOut |
| `page/matchers.misc.spec.ts` | 2/2 | 100.0% | — |
| `page/network-post-data.spec.ts` | 0/4 | 0.0% | 4 failed |
| `page/page-add-init-script-callback.spec.ts` | 2/12 | 16.7% | 10 failed |
| `page/page-add-init-script.spec.ts` | 9/11 | 81.8% | 2 failed |
| `page/page-add-locator-handler.spec.ts` | 7/14 | 50.0% | 5 failed, 2 timedOut |
| `page/page-add-script-tag.spec.ts` | 8/12 | 66.7% | 4 failed |
| `page/page-add-style-tag.spec.ts` | 4/8 | 50.0% | 4 failed |
| `page/page-aria-snapshot-ai.spec.ts` | 1/47 | 2.1% | 40 timedOut, 6 failed |
| `page/page-aria-snapshot-json.spec.ts` | 0/11 | 0.0% | 11 timedOut |
| `page/page-aria-snapshot.spec.ts` | 1/47 | 2.1% | 46 timedOut |
| `page/page-autowaiting-basic.spec.ts` | 0/12 | 0.0% | 12 timedOut |
| `page/page-autowaiting-no-hang.spec.ts` | 5/11 | 45.5% | 4 timedOut, 2 failed |
| `page/page-basic.spec.ts` | 11/20 | 55.0% | 7 timedOut, 2 failed |
| `page/page-cache-storage.spec.ts` | 0/1 | 0.0% | 1 failed |
| `page/page-check.spec.ts` | 0/17 | 0.0% | 17 timedOut |
| `page/page-click-during-navigation.spec.ts` | 1/1 | 100.0% | — |
| `page/page-click-react.spec.ts` | 1/3 | 33.3% | 1 timedOut, 1 failed |
| `page/page-click-scroll.spec.ts` | 0/11 | 0.0% | 9 timedOut, 2 skipped |
| `page/page-click-timeout-1.spec.ts` | 1/3 | 33.3% | 2 timedOut |
| `page/page-click-timeout-2.spec.ts` | 2/2 | 100.0% | — |
| `page/page-click-timeout-3.spec.ts` | 3/4 | 75.0% | 1 timedOut |
| `page/page-click-timeout-4.spec.ts` | 1/3 | 33.3% | 1 failed, 1 timedOut |
| `page/page-click.spec.ts` | 21/92 | 22.8% | 13 failed, 58 timedOut |
| `page/page-dialog.spec.ts` | 2/13 | 15.4% | 5 failed, 6 timedOut |
| `page/page-dispatchevent.spec.ts` | 9/17 | 52.9% | 3 timedOut, 5 failed |
| `page/page-drag.spec.ts` | 0/20 | 0.0% | 20 skipped |
| `page/page-drop.spec.ts` | 0/7 | 0.0% | 7 timedOut |
| `page/page-emulate-media.spec.ts` | 3/12 | 25.0% | 8 failed, 1 timedOut |
| `page/page-evaluate-callback.spec.ts` | 1/23 | 4.3% | 16 failed, 6 timedOut |
| `page/page-evaluate-handle.spec.ts` | 11/11 | 100.0% | — |
| `page/page-evaluate-no-stall.spec.ts` | 1/3 | 33.3% | 1 failed, 1 timedOut |
| `page/page-evaluate.spec.ts` | 86/100 | 86.0% | 11 failed, 3 timedOut |
| `page/page-event-console.spec.ts` | 8/20 | 40.0% | 11 failed, 1 timedOut |
| `page/page-event-load.spec.ts` | 1/2 | 50.0% | 1 failed |
| `page/page-event-network.spec.ts` | 4/8 | 50.0% | 2 failed, 2 timedOut |
| `page/page-event-pageerror.spec.ts` | 2/14 | 14.3% | 5 failed, 7 timedOut |
| `page/page-event-popup.spec.ts` | 0/13 | 0.0% | 11 timedOut, 2 failed |
| `page/page-event-request.spec.ts` | 5/17 | 29.4% | 8 failed, 4 timedOut |
| `page/page-expose-function.spec.ts` | 0/22 | 0.0% | 22 failed |
| `page/page-filechooser.spec.ts` | 5/27 | 18.5% | 18 timedOut, 3 failed, 1 skipped |
| `page/page-fill.spec.ts` | 5/41 | 12.2% | 5 failed, 31 timedOut |
| `page/page-focus.spec.ts` | 0/12 | 0.0% | 12 timedOut |
| `page/page-goto.spec.ts` | 45/70 | 64.3% | 20 failed, 5 timedOut |
| `page/page-history.spec.ts` | 7/13 | 53.8% | 3 failed, 3 timedOut |
| `page/page-keyboard.spec.ts` | 14/52 | 26.9% | 17 failed, 21 timedOut |
| `page/page-leaks.spec.ts` | 0/4 | 0.0% | 4 timedOut |
| `page/page-listeners.spec.ts` | 3/3 | 100.0% | — |
| `page/page-localstorage.spec.ts` | 9/9 | 100.0% | — |
| `page/page-mouse.spec.ts` | 1/16 | 6.3% | 12 failed, 3 timedOut |
| `page/page-navigation.spec.ts` | 2/4 | 50.0% | 2 timedOut |
| `page/page-network-idle.spec.ts` | 3/14 | 21.4% | 8 timedOut, 3 failed |
| `page/page-network-request.spec.ts` | 5/30 | 16.7% | 21 failed, 3 timedOut, 1 skipped |
| `page/page-network-response.spec.ts` | 5/28 | 17.9% | 18 failed, 2 skipped, 3 timedOut |
| `page/page-network-sizes.spec.ts` | 2/13 | 15.4% | 11 failed |
| `page/page-request-continue.spec.ts` | 8/39 | 20.5% | 22 failed, 9 timedOut |
| `page/page-request-fallback.spec.ts` | 2/14 | 14.3% | 11 failed, 1 timedOut |
| `page/page-request-fulfill.spec.ts` | 2/23 | 8.7% | 15 failed, 6 timedOut |
| `page/page-request-gc.spec.ts` | 0/1 | 0.0% | 1 failed |
| `page/page-request-intercept.spec.ts` | 1/14 | 7.1% | 9 failed, 1 skipped, 3 timedOut |
| `page/page-route.spec.ts` | 7/57 | 12.3% | 38 failed, 11 timedOut, 1 skipped |
| `page/page-screenshot.spec.ts` | 34/71 | 47.9% | 11 timedOut, 26 failed |
| `page/page-select-option.spec.ts` | 23/34 | 67.6% | 3 failed, 8 timedOut |
| `page/page-set-content.spec.ts` | 2/18 | 11.1% | 14 timedOut, 2 failed |
| `page/page-set-extra-http-headers.spec.ts` | 5/5 | 100.0% | — |
| `page/page-set-input-files.spec.ts` | 1/20 | 5.0% | 10 failed, 9 timedOut |
| `page/page-strict.spec.ts` | 0/10 | 0.0% | 10 timedOut |
| `page/page-transition.spec.ts` | 0/1 | 0.0% | 1 timedOut |
| `page/page-wait-for-function.spec.ts` | 24/26 | 92.3% | 1 timedOut, 1 failed |
| `page/page-wait-for-load-state.spec.ts` | 4/18 | 22.2% | 3 failed, 11 timedOut |
| `page/page-wait-for-navigation.spec.ts` | 5/15 | 33.3% | 3 failed, 7 timedOut |
| `page/page-wait-for-request.spec.ts` | 3/8 | 37.5% | 5 timedOut |
| `page/page-wait-for-response.spec.ts` | 4/8 | 50.0% | 4 timedOut |
| `page/page-wait-for-selector-1.spec.ts` | 8/17 | 47.1% | 6 timedOut, 3 failed |
| `page/page-wait-for-selector-2.spec.ts` | 6/33 | 18.2% | 25 timedOut, 2 failed |
| `page/page-wait-for-url.spec.ts` | 4/11 | 36.4% | 2 failed, 5 timedOut |
| `page/queryselector.spec.ts` | 4/17 | 23.5% | 13 timedOut |
| `page/retarget.spec.ts` | 0/15 | 0.0% | 15 timedOut |
| `page/selectors-css.spec.ts` | 6/27 | 22.2% | 1 failed, 19 timedOut, 1 skipped |
| `page/selectors-frame.spec.ts` | 10/35 | 28.6% | 15 timedOut, 10 failed |
| `page/selectors-get-by.spec.ts` | 0/27 | 0.0% | 27 timedOut |
| `page/selectors-misc.spec.ts` | 1/21 | 4.8% | 3 failed, 17 timedOut |
| `page/selectors-register.spec.ts` | 6/6 | 100.0% | — |
| `page/selectors-role.spec.ts` | 1/16 | 6.3% | 15 timedOut |
| `page/selectors-text.spec.ts` | 1/22 | 4.5% | 18 timedOut, 3 failed |
| `page/to-match-aria-snapshot.spec.ts` | 0/36 | 0.0% | 36 timedOut |
| `page/wheel.spec.ts` | 0/7 | 0.0% | 7 timedOut |
| `page/workers.spec.ts` | 0/25 | 0.0% | 9 skipped, 8 failed, 8 timedOut |

## Per-File Breakdown: `library`

| Spec File | Both / Chrome | % | Marrow Misses |
|---|---:|---:|---|
| `library/beforeunload.spec.ts` | 3/12 | 25.0% | 8 failed, 1 timedOut |
| `library/browser-server.spec.ts` | 3/3 | 100.0% | — |
| `library/browser.spec.ts` | 4/6 | 66.7% | 2 failed |
| `library/browsercontext-add-cookies.spec.ts` | 12/23 | 52.2% | 11 failed |
| `library/browsercontext-add-init-script.spec.ts` | 5/12 | 41.7% | 5 failed, 2 timedOut |
| `library/browsercontext-base-url.spec.ts` | 6/8 | 75.0% | 1 failed, 1 timedOut |
| `library/browsercontext-basic.spec.ts` | 15/29 | 51.7% | 6 timedOut, 7 failed, 1 skipped |
| `library/browsercontext-clearcookies.spec.ts` | 7/10 | 70.0% | 3 failed |
| `library/browsercontext-cookies-third-party.spec.ts` | 0/11 | 0.0% | 11 failed |
| `library/browsercontext-cookies.spec.ts` | 7/18 | 38.9% | 11 failed |
| `library/browsercontext-credentials.spec.ts` | 0/11 | 0.0% | 11 failed |
| `library/browsercontext-csp.spec.ts` | 1/5 | 20.0% | 3 failed, 1 timedOut |
| `library/browsercontext-device.spec.ts` | 4/8 | 50.0% | 4 timedOut |
| `library/browsercontext-dsf.spec.ts` | 0/2 | 0.0% | 2 timedOut |
| `library/browsercontext-events.spec.ts` | 4/19 | 21.1% | 10 timedOut, 5 failed |
| `library/browsercontext-expose-function.spec.ts` | 0/6 | 0.0% | 6 failed |
| `library/browsercontext-fetch-algorithms.spec.ts` | 15/15 | 100.0% | — |
| `library/browsercontext-fetch-happy-eyeballs.spec.ts` | 4/4 | 100.0% | — |
| `library/browsercontext-fetch.spec.ts` | 116/128 | 90.6% | 12 failed |
| `library/browsercontext-har.spec.ts` | 3/32 | 9.4% | 27 failed, 2 timedOut |
| `library/browsercontext-locale.spec.ts` | 7/14 | 50.0% | 1 failed, 4 timedOut, 2 skipped |
| `library/browsercontext-network-event.spec.ts` | 4/7 | 57.1% | 2 timedOut, 1 failed |
| `library/browsercontext-page-event.spec.ts` | 1/10 | 10.0% | 9 timedOut |
| `library/browsercontext-pages.spec.ts` | 5/11 | 45.5% | 4 timedOut, 2 failed |
| `library/browsercontext-proxy.spec.ts` | 14/28 | 50.0% | 14 failed |
| `library/browsercontext-reuse.spec.ts` | 0/21 | 0.0% | 21 failed |
| `library/browsercontext-route.spec.ts` | 1/20 | 5.0% | 16 failed, 3 timedOut |
| `library/browsercontext-service-worker-policy.spec.ts` | 3/8 | 37.5% | 4 failed, 1 timedOut |
| `library/browsercontext-set-extra-http-headers.spec.ts` | 2/2 | 100.0% | — |
| `library/browsercontext-storage-state.spec.ts` | 7/22 | 31.8% | 15 failed |
| `library/browsercontext-strict.spec.ts` | 0/4 | 0.0% | 4 timedOut |
| `library/browsercontext-timezone-id.spec.ts` | 3/6 | 50.0% | 1 failed, 2 timedOut |
| `library/browsercontext-user-agent.spec.ts` | 3/7 | 42.9% | 2 failed, 1 skipped, 1 timedOut |
| `library/browsercontext-viewport-mobile.spec.ts` | 8/16 | 50.0% | 5 failed, 3 timedOut |
| `library/browsercontext-viewport.spec.ts` | 9/16 | 56.3% | 4 failed, 3 timedOut |
| `library/browsercontext-webauthn.spec.ts` | 2/8 | 25.0% | 6 failed |
| `library/browsers-path.spec.ts` | 2/2 | 100.0% | — |
| `library/browsertype-basic.spec.ts` | 1/1 | 100.0% | — |
| `library/browsertype-connect.spec.ts` | 19/100 | 19.0% | 44 failed, 37 timedOut |
| `library/browsertype-launch-selenium.spec.ts` | 0/0 | — | — |
| `library/browsertype-launch-server.spec.ts` | 3/15 | 20.0% | 12 failed |
| `library/browsertype-launch.spec.ts` | 9/14 | 64.3% | 5 failed |
| `library/capabilities.spec.ts` | 6/27 | 22.2% | 15 failed, 6 timedOut |
| `library/channels.spec.ts` | 0/4 | 0.0% | 4 failed |
| `library/chromium/bfcache.spec.ts` | 0/1 | 0.0% | 1 failed |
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
| `library/coverage.spec.ts` | 6/13 | 46.2% | 7 timedOut |
| `library/css-parser.spec.ts` | 2/2 | 100.0% | — |
| `library/debug-controller.spec.ts` | 1/12 | 8.3% | 11 failed |
| `library/debugger.spec.ts` | 0/10 | 0.0% | 10 timedOut |
| `library/defaultbrowsercontext-1.spec.ts` | 0/11 | 0.0% | 11 failed |
| `library/defaultbrowsercontext-2.spec.ts` | 3/30 | 10.0% | 27 failed |
| `library/download.spec.ts` | 0/37 | 0.0% | 31 timedOut, 2 skipped, 4 failed |
| `library/downloads-path.spec.ts` | 0/5 | 0.0% | 5 failed |
| `library/emulation-coop.spec.ts` | 0/3 | 0.0% | 3 failed |
| `library/emulation-focus.spec.ts` | 5/13 | 38.5% | 6 timedOut, 2 failed |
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
| `library/har-websocket.spec.ts` | 0/12 | 0.0% | 10 failed, 2 timedOut |
| `library/har.spec.ts` | 30/68 | 44.1% | 8 timedOut, 30 failed |
| `library/headful.spec.ts` | 0/0 | — | — |
| `library/heap.spec.ts` | 4/4 | 100.0% | — |
| `library/hit-target.spec.ts` | 3/22 | 13.6% | 4 failed, 15 timedOut |
| `library/ignorehttpserrors.spec.ts` | 1/6 | 16.7% | 5 failed |
| `library/inspector/cli-codegen-1.spec.ts` | 0/38 | 0.0% | 38 failed |
| `library/inspector/cli-codegen-2.spec.ts` | 0/22 | 0.0% | 22 failed |
| `library/inspector/cli-codegen-3.spec.ts` | 0/35 | 0.0% | 35 failed |
| `library/inspector/cli-codegen-aria.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/cli-codegen-csharp.spec.ts` | 0/21 | 0.0% | 21 failed |
| `library/inspector/cli-codegen-java.spec.ts` | 0/8 | 0.0% | 8 failed |
| `library/inspector/cli-codegen-javascript.spec.ts` | 0/5 | 0.0% | 5 failed |
| `library/inspector/cli-codegen-pick-locator.spec.ts` | 0/2 | 0.0% | 2 failed |
| `library/inspector/cli-codegen-pytest.spec.ts` | 0/4 | 0.0% | 4 failed |
| `library/inspector/cli-codegen-python-async.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/cli-codegen-python.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/cli-codegen-test.spec.ts` | 0/7 | 0.0% | 7 failed |
| `library/inspector/console-api.spec.ts` | 0/10 | 0.0% | 10 timedOut |
| `library/inspector/pause.spec.ts` | 0/29 | 0.0% | 27 timedOut, 2 failed |
| `library/inspector/recorder-api.spec.ts` | 3/16 | 18.8% | 11 failed, 2 timedOut |
| `library/inspector/title.spec.ts` | 0/3 | 0.0% | 3 failed |
| `library/launcher.spec.ts` | 2/3 | 66.7% | 1 failed |
| `library/locator-dispatchevent-touch.spec.ts` | 0/1 | 0.0% | 1 timedOut |
| `library/locator-generator.spec.ts` | 25/27 | 92.6% | 1 failed, 1 timedOut |
| `library/locator-highlight.spec.ts` | 0/7 | 0.0% | 3 failed, 4 timedOut |
| `library/locator-parser.spec.ts` | 37/37 | 100.0% | — |
| `library/logger.spec.ts` | 0/2 | 0.0% | 2 failed |
| `library/modernizr.spec.ts` | 0/0 | — | — |
| `library/multiclient.spec.ts` | 0/19 | 0.0% | 19 failed |
| `library/network-timeout.spec.ts` | 3/3 | 100.0% | — |
| `library/page-clock.frozen.spec.ts` | 0/0 | — | — |
| `library/page-clock.spec.ts` | 18/55 | 32.7% | 28 failed, 4 skipped, 5 timedOut |
| `library/page-close.spec.ts` | 8/18 | 44.4% | 5 timedOut, 5 failed |
| `library/page-event-crash.spec.ts` | 1/8 | 12.5% | 7 timedOut |
| `library/pdf.spec.ts` | 0/2 | 0.0% | 2 failed |
| `library/permissions.spec.ts` | 3/19 | 15.8% | 15 failed, 1 skipped |
| `library/playwright-client.spec.ts` | 0/1 | 0.0% | 1 failed |
| `library/popup.spec.ts` | 0/15 | 0.0% | 7 timedOut, 8 failed |
| `library/proxy-pattern.spec.ts` | 1/1 | 100.0% | — |
| `library/proxy.spec.ts` | 1/20 | 5.0% | 19 failed |
| `library/resource-timing.spec.ts` | 1/5 | 20.0% | 3 failed, 1 timedOut |
| `library/role-utils.spec.ts` | 1/32 | 3.1% | 4 failed, 27 timedOut |
| `library/route-web-socket.spec.ts` | 1/42 | 2.4% | 34 failed, 7 timedOut |
| `library/screencast-actions.spec.ts` | 13/16 | 81.3% | 2 failed, 1 timedOut |
| `library/screencast-overlay.spec.ts` | 9/13 | 69.2% | 4 timedOut |
| `library/screencast.spec.ts` | 4/9 | 44.4% | 4 failed, 1 timedOut |
| `library/screenshot.spec.ts` | 8/26 | 30.8% | 10 failed, 8 timedOut |
| `library/selector-generator.spec.ts` | 0/75 | 0.0% | 75 failed |
| `library/selectors-register.spec.ts` | 3/8 | 37.5% | 5 timedOut |
| `library/shared-worker.spec.ts` | 0/1 | 0.0% | 1 failed |
| `library/signals.spec.ts` | 0/10 | 0.0% | 10 timedOut |
| `library/slowmo.spec.ts` | 0/39 | 0.0% | 26 timedOut, 13 failed |
| `library/snapshot-renderer.spec.ts` | 17/17 | 100.0% | — |
| `library/tap.spec.ts` | 0/9 | 0.0% | 7 timedOut, 2 failed |
| `library/trace-viewer.spec.ts` | 0/121 | 0.0% | 21 timedOut, 100 skipped |
| `library/tracing.spec.ts` | 20/40 | 50.0% | 13 timedOut, 7 failed |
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
| `library/web-socket.spec.ts` | 0/14 | 0.0% | 2 failed, 10 timedOut, 2 skipped |
| `library/webmcp-disabled.spec.ts` | 0/0 | — | — |
| `library/webmcp.spec.ts` | 1/1 | 100.0% | — |
