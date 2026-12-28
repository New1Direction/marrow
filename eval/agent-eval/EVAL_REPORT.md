# Marrow 40-Task Agent Evaluation Report

> Generated directly from [`eval_results.json`](./eval_results.json) · Mode: `final` · Recorded: `2026-12-28T18:05:13.288Z` -> `2026-12-28T18:05:21.448Z`

## 1. Environment & Binary Provenance

| Property | Value |
|---|---|
| Host / Kernel | `linux` `arm64`, `6.8.0-117-generic` |
| CPU & Memory | 8 vCPU, 7.74 GiB RAM, Node.js `v24.24.0` |
| Git Commit | `51c2567` |
| `marrow` Binary | `6638f86272a1` (3,345,136 B) |
| `marrowd` Binary | `fa7460efc07f` (7,604,976 B) |
| Tier-3 Visual Engine | `/usr/local/bin/chrome-headless-shell` |
| Identity / Policy | Honest `Marrow/0.1` User-Agent · Zero CAPTCHA/Turnstile bypass · Zero stealth/spoofing |
| Trace Bundle Footprint | 40 `.marrowtrace` files · **869.7 KB** (0.85 MB) · **0** secret leaks · **0** leaked Chromium procs |

## 2. Executive Summary

| Cohort | Tasks | PASS | FAIL | CHALLENGE | Offline Inspect Valid | Offline Replay OK | Total Marrow Tokens | Total Raw HTML Tokens | Total Full A11y Tokens | vs. HTML | vs. Full A11y | Median Task Wall (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Cohort A (Deterministic WebArena/Mind2Web)** | 30 | 30 | 0 | 0 | 30/30 | 30/30 | 35,779 | 79,406 | 34,882 | 2.22x | 0.97x | 3.97 |
| **Cohort B (Live Public Web)** | 10 | 10 | 0 | 0 | 10/10 | 10/10 | 83,429 | 379,060 | 176,467 | 4.54x | 2.12x | 279.85 |
| **All Tasks (Cohort A + B)** | 40 | 40 | 0 | 0 | 40/40 | 40/40 | 119,208 | 458,466 | 211,349 | 3.85x | 1.77x | 4.89 |

## 3. Domain Category Breakdown

| Cohort | Category | Pass / Total | Avg Steps | p50 Wall (ms) | Marrow Tokens | Raw HTML Tokens | Full A11y Tokens | Token Reduction vs. HTML | Token Reduction vs. A11y |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | E-Commerce / Shopping | 6/6 | 5.2 | 2.51 | 6,148 | 30,483 | 11,462 | 79.8% | 46.4% |
| A | SaaS Admin / IndexedDB | 5/5 | 7.2 | 2.99 | 6,728 | 20,985 | 8,794 | 67.9% | 23.5% |
| A | Code Repo / Issues | 5/5 | 4.6 | 3.9 | 4,202 | 10,713 | 5,514 | 60.8% | 23.8% |
| A | Forum & Realtime SSE/WS | 4/4 | 2.8 | 3.64 | 2,309 | 5,309 | 2,132 | 56.5% | -8.3% |
| A | Iframes & Shadow DOM | 4/4 | 3.3 | 3.97 | 2,329 | 5,782 | 3,006 | 59.7% | 22.5% |
| A | Tier-3 Escalation & Auth Mint | 6/6 | 3.3 | 90.8 | 14,063 | 6,134 | 3,974 | -129.3% | -253.9% |
| B | Live Public Web | 10/10 | 1.8 | 279.85 | 83,429 | 379,060 | 176,467 | 78.0% | 52.7% |

## 4. Cohort A — 30 WebArena / Online-Mind2Web-Modeled Multi-Step Workflows

| ID | Category | Outcome | Steps | Wall (ms) | p50 Step (ms) | Tier | Escalation / Sanitizer | Marrow Bytes (Tok) | Raw HTML (Tok) | Full A11y (Tok) | Offline Replay | Trace |
|---|---|---|---:|---:|---:|---|---|---:|---:|---:|---|---|
| `A01_ecom_search_filter_sort` | E-Commerce / Shopping | **PASS** | 5 | 5.4 | 0.35 | `T2` | — | 3,912 (978) | 33,676 (8,419) | 11,581 (2,896) | PASS (digest) | [`.marrowtrace`](./traces/A01_ecom_search_filter_sort.marrowtrace) (13.3 KB) |
| `A02_ecom_variant_cart_promo` | E-Commerce / Shopping | **PASS** | 9 | 4.03 | 0.25 | `T2` | — | 6,401 (1,601) | 25,413 (6,354) | 9,553 (2,389) | PASS (digest) | [`.marrowtrace`](./traces/A02_ecom_variant_cart_promo.marrowtrace) (18.5 KB) |
| `A03_ecom_stock_limit_idempotent` | E-Commerce / Shopping | **PASS** | 6 | 3.49 | 0.36 | `T2` | — | 5,411 (1,353) | 12,314 (3,079) | 4,208 (1,052) | PASS (digest) | [`.marrowtrace`](./traces/A03_ecom_stock_limit_idempotent.marrowtrace) (10.8 KB) |
| `A04_ecom_order_history` | E-Commerce / Shopping | **PASS** | 4 | 1.96 | 0.24 | `T2` | — | 3,135 (784) | 12,590 (3,148) | 5,567 (1,392) | PASS (digest) | [`.marrowtrace`](./traces/A04_ecom_order_history.marrowtrace) (8.4 KB) |
| `A05_ecom_interactive_diff_loop` | E-Commerce / Shopping | **PASS** | 5 | 2.51 | 0.29 | `T2` | — | 4,100 (1,025) | 32,384 (8,096) | 10,179 (2,545) | PASS (digest) | [`.marrowtrace`](./traces/A05_ecom_interactive_diff_loop.marrowtrace) (14.0 KB) |
| `A06_ecom_markdown_compare` | E-Commerce / Shopping | **PASS** | 2 | 0.78 | 0.1 | `T2` | — | 1,628 (407) | 5,546 (1,387) | 4,752 (1,188) | PASS (digest) | [`.marrowtrace`](./traces/A06_ecom_markdown_compare.marrowtrace) (6.0 KB) |
| `A07_saas_idb_persist_reload` | SaaS Admin / IndexedDB | **PASS** | 14 | 8.63 | 0.36 | `T2` | — | 11,444 (2,861) | 39,076 (9,769) | 11,174 (2,794) | PASS (digest) | [`.marrowtrace`](./traces/A07_saas_idb_persist_reload.marrowtrace) (26.6 KB) |
| `A08_saas_bulk_table_filter` | SaaS Admin / IndexedDB | **PASS** | 4 | 2.19 | 0.23 | `T2` | — | 4,268 (1,067) | 17,145 (4,287) | 11,468 (2,867) | PASS (digest) | [`.marrowtrace`](./traces/A08_saas_bulk_table_filter.marrowtrace) (8.3 KB) |
| `A09_saas_semantic_form_entry` | SaaS Admin / IndexedDB | **PASS** | 8 | 3.1 | 0.23 | `T2` | — | 6,065 (1,517) | 17,740 (4,435) | 8,313 (2,079) | PASS (digest) | [`.marrowtrace`](./traces/A09_saas_semantic_form_entry.marrowtrace) (12.7 KB) |
| `A10_saas_dryrun_preview_delete` | SaaS Admin / IndexedDB | **PASS** | 3 | 2.64 | 1.2 | `T2` | — | 2,185 (547) | 6,246 (1,562) | 2,739 (685) | PASS (digest) | [`.marrowtrace`](./traces/A10_saas_dryrun_preview_delete.marrowtrace) (6.4 KB) |
| `A11_saas_policy_approval_flow` | SaaS Admin / IndexedDB | **PASS** | 7 | 2.99 | 0.26 | `T2` | — | 2,943 (736) | 3,725 (932) | 1,475 (369) | PASS (offline) | [`.marrowtrace`](./traces/A11_saas_policy_approval_flow.marrowtrace) (9.7 KB) |
| `A12_repo_browse_files` | Code Repo / Issues | **PASS** | 5 | 4.54 | 0.89 | `T2` | — | 3,457 (865) | 8,333 (2,084) | 5,127 (1,282) | PASS (digest) | [`.marrowtrace`](./traces/A12_repo_browse_files.marrowtrace) (13.6 KB) |
| `A13_repo_filter_comment_issue` | Code Repo / Issues | **PASS** | 7 | 4.66 | 0.59 | `T2` | — | 5,752 (1,438) | 16,064 (4,016) | 6,802 (1,701) | PASS (digest) | [`.marrowtrace`](./traces/A13_repo_filter_comment_issue.marrowtrace) (15.8 KB) |
| `A14_repo_label_triage` | Code Repo / Issues | **PASS** | 5 | 3.14 | 0.47 | `T2` | — | 4,149 (1,038) | 10,704 (2,676) | 4,899 (1,225) | PASS (digest) | [`.marrowtrace`](./traces/A14_repo_label_triage.marrowtrace) (9.2 KB) |
| `A15_repo_markdown_readme` | Code Repo / Issues | **PASS** | 2 | 0.83 | 0.11 | `T2` | — | 1,151 (288) | 4,604 (1,151) | 3,686 (922) | PASS (digest) | [`.marrowtrace`](./traces/A15_repo_markdown_readme.marrowtrace) (5.5 KB) |
| `A16_repo_multi_profile_compare` | Code Repo / Issues | **PASS** | 4 | 3.9 | 0.81 | `T2` | — | 2,292 (573) | 3,143 (786) | 1,536 (384) | PASS (digest) | [`.marrowtrace`](./traces/A16_repo_multi_profile_compare.marrowtrace) (11.4 KB) |
| `A17_forum_search_upvote_reply` | Forum & Realtime SSE/WS | **PASS** | 6 | 3.64 | 0.22 | `T2` | — | 3,590 (898) | 12,554 (3,139) | 5,330 (1,333) | PASS (digest) | [`.marrowtrace`](./traces/A17_forum_search_upvote_reply.marrowtrace) (13.2 KB) |
| `A18_forum_sse_notifications` | Forum & Realtime SSE/WS | **PASS** | 2 | 58.57 | 3.36 | `T2` | — | 2,402 (601) | 4,071 (1,018) | 1,391 (348) | PASS (offline) | [`.marrowtrace`](./traces/A18_forum_sse_notifications.marrowtrace) (5.6 KB) |
| `A19_forum_ws_live_ticker` | Forum & Realtime SSE/WS | **PASS** | 2 | 49.55 | 4.36 | `T2` | — | 2,232 (558) | 3,383 (846) | 1,167 (292) | PASS (offline) | [`.marrowtrace`](./traces/A19_forum_ws_live_ticker.marrowtrace) (5.6 KB) |
| `A20_forum_sanitize_prompt_inject` | Forum & Realtime SSE/WS | **PASS** | 1 | 0.97 | 0.96 | `T2` | san:7h/7b | 1,007 (252) | 1,223 (306) | 633 (159) | PASS (digest) | [`.marrowtrace`](./traces/A20_forum_sanitize_prompt_inject.marrowtrace) (3.6 KB) |
| `A21_iframe_same_origin_payment` | Iframes & Shadow DOM | **PASS** | 4 | 3.32 | 0.21 | `T2` | — | 2,886 (722) | 6,244 (1,561) | 3,976 (994) | PASS (digest) | [`.marrowtrace`](./traces/A21_iframe_same_origin_payment.marrowtrace) (9.2 KB) |
| `A22_iframe_cross_origin_oauth` | Iframes & Shadow DOM | **PASS** | 2 | 4.89 | 1.75 | `T2` | — | 1,237 (310) | 3,015 (754) | 1,881 (471) | PASS (digest) | [`.marrowtrace`](./traces/A22_iframe_cross_origin_oauth.marrowtrace) (6.4 KB) |
| `A23_shadow_slotted_checkout` | Iframes & Shadow DOM | **PASS** | 3 | 3.97 | 0.61 | `T2` | — | 2,380 (595) | 6,595 (1,649) | 2,429 (608) | PASS (digest) | [`.marrowtrace`](./traces/A23_shadow_slotted_checkout.marrowtrace) (7.1 KB) |
| `A24_semantic_pierce_shadow_iframe` | Iframes & Shadow DOM | **PASS** | 4 | 4.38 | 0.49 | `T2` | — | 2,807 (702) | 7,272 (1,818) | 3,732 (933) | PASS (digest) | [`.marrowtrace`](./traces/A24_semantic_pierce_shadow_iframe.marrowtrace) (8.8 KB) |
| `A25_t3_canvas_autoescalate` | Tier-3 Escalation & Auth Mint | **PASS** | 2 | 64.17 | 13.16 | `T2->T3->T2` | esc:`canvas_ui` | 2,671 (668) | 2,262 (566) | 846 (212) | PASS (offline) | [`.marrowtrace`](./traces/A25_t3_canvas_autoescalate.marrowtrace) (6.7 KB) |
| `A26_t3_nested_iframe_parity` | Tier-3 Escalation & Auth Mint | **PASS** | 6 | 163.97 | 23.66 | `T2->T3->T2` | esc:`nested_iframe`, san:3h/6b | 4,987 (1,247) | 7,636 (1,909) | 9,015 (2,254) | PASS (offline) | [`.marrowtrace`](./traces/A26_t3_nested_iframe_parity.marrowtrace) (11.1 KB) |
| `A27_t3_module_iframe_escalate` | Tier-3 Escalation & Auth Mint | **PASS** | 3 | 90.8 | 22.87 | `T2->T3->T2` | esc:`module_iframe` | 3,468 (867) | 4,273 (1,069) | 2,622 (656) | PASS (offline) | [`.marrowtrace`](./traces/A27_t3_module_iframe_escalate.marrowtrace) (9.4 KB) |
| `A28_t3_screenshot_and_demote` | Tier-3 Escalation & Auth Mint | **PASS** | 3 | 103.63 | 13.54 | `T2->T3->T2` | esc:`visual_required` | 40,753 (10,189) | 2,861 (716) | 1,210 (303) | PASS (offline) | [`.marrowtrace`](./traces/A28_t3_screenshot_and_demote.marrowtrace) (7.7 KB) |
| `A29_t3_script_wall_escalate` | Tier-3 Escalation & Auth Mint | **PASS** | 2 | 71.71 | 12.76 | `T2->T3->T2` | esc:`tier2_script_wall` | 933 (234) | 2,237 (560) | 843 (211) | PASS (offline) | [`.marrowtrace`](./traces/A29_t3_script_wall_escalate.marrowtrace) (6.5 KB) |
| `A30_auth_mint_vault_forever` | Tier-3 Escalation & Auth Mint | **PASS** | 4 | 271.69 | 0.6 | `AuthMint->T2` | — | 3,432 (858) | 5,254 (1,314) | 1,350 (338) | PASS (offline) | [`.marrowtrace`](./traces/A30_auth_mint_vault_forever.marrowtrace) (8.5 KB) |

## 5. Cohort B — 10 Live Public-Web Tasks (`Marrow/0.1` Honest UA)

| ID | Target | Recorded (UTC) | HTTP | Outcome | Steps | Wall (ms) | p50 Step (ms) | Tier | Marrow Bytes (Tok) | Raw HTML (Tok) | Full A11y (Tok) | Offline Replay | Trace |
|---|---|---|---:|---|---:|---:|---:|---|---:|---:|---:|---|---|
| `B01_live_wikipedia_sqlite` | `en.wikipedia.org` | `2026-12-28T18:05:16.259Z` | 200 | **PASS** | 2 | 456.5 | 0 | `T1` | 45,850 (11,463) | 637,868 (159,467) | 188,974 (47,244) | PASS (digest) | [`.marrowtrace`](./traces/B01_live_wikipedia_sqlite.marrowtrace) (64.0 KB) |
| `B02_live_hackernews_frontpage` | `news.ycombinator.com` | `2026-12-28T18:05:16.740Z` | 200 | **PASS** | 2 | 475.14 | 0 | `T2` | 28,950 (7,238) | 65,048 (16,262) | 45,026 (11,257) | PASS (digest) | [`.marrowtrace`](./traces/B02_live_hackernews_frontpage.marrowtrace) (13.1 KB) |
| `B03_live_github_sqlite_repo` | `api.github.com` | `2026-12-28T18:05:17.226Z` | 200 | **PASS** | 2 | 537.99 | 57 | `T1` | 31,226 (7,807) | 26,227 (6,557) | 26,227 (6,557) | PASS (digest) | [`.marrowtrace`](./traces/B03_live_github_sqlite_repo.marrowtrace) (17.5 KB) |
| `B04_live_mdn_websocket` | `developer.mozilla.org` | `2026-12-28T18:05:17.769Z` | 200 | **PASS** | 2 | 886.78 | 1 | `T2` | 68,214 (17,054) | 279,178 (69,795) | 146,244 (36,561) | PASS (det) | [`.marrowtrace`](./traces/B04_live_mdn_websocket.marrowtrace) (330.7 KB) |
| `B05_live_pypi_six_json` | `pypi.org` | `2026-12-28T18:05:19.037Z` | 200 | **PASS** | 1 | 206.69 | 204 | `T1` | 47,160 (11,790) | 40,256 (10,064) | 40,256 (10,064) | PASS (digest) | [`.marrowtrace`](./traces/B05_live_pypi_six_json.marrowtrace) (17.0 KB) |
| `B06_live_docsrs_serde` | `docs.rs` | `2026-12-28T18:05:19.249Z` | 200 | **PASS** | 2 | 171.09 | 0 | `T2` | 13,421 (3,356) | 42,402 (10,601) | 28,740 (7,185) | PASS (det) | [`.marrowtrace`](./traces/B06_live_docsrs_serde.marrowtrace) (46.9 KB) |
| `B07_live_lobsters_frontpage` | `lobste.rs` | `2026-12-28T18:05:19.437Z` | 200 | **PASS** | 2 | 279.85 | 0 | `T2` | 28,827 (7,207) | 110,206 (27,552) | 52,640 (13,160) | PASS (digest) | [`.marrowtrace`](./traces/B07_live_lobsters_frontpage.marrowtrace) (15.0 KB) |
| `B08_live_w3c_web_share` | `www.w3.org` | `2026-12-28T18:05:19.728Z` | 200 | **PASS** | 2 | 93.64 | 0 | `T2` | 37,627 (9,407) | 274,386 (68,597) | 140,256 (35,064) | PASS (digest) | [`.marrowtrace`](./traces/B08_live_w3c_web_share.marrowtrace) (44.0 KB) |
| `B09_live_rfc8259_json` | `www.rfc-editor.org` | `2026-12-28T18:05:19.847Z` | 200 | **PASS** | 1 | 152.44 | 150 | `T1` | 29,474 (7,369) | 37,955 (9,489) | 35,644 (8,911) | PASS (digest) | [`.marrowtrace`](./traces/B09_live_rfc8259_json.marrowtrace) (15.3 KB) |
| `B10_live_httpbin_example_ua` | `httpbin.org` | `2026-12-28T18:05:20.006Z` | 200 | **PASS** | 2 | 426.51 | 75 | `T1+T2` | 2,949 (738) | 2,703 (676) | 1,854 (464) | PASS (digest) | [`.marrowtrace`](./traces/B10_live_httpbin_example_ua.marrowtrace) (7.0 KB) |

## 6. Methodology, Security & Reproducibility

- **Zero Fabricated Metrics**: Every latency, byte count, token estimate (`ceil(utf8_bytes / 4)`), HTTP status, escalation reason, sanitizer count, and `.marrowtrace` file comes directly from live execution of the exact Marrow binaries recorded above.
- **Honest Baseline Accounting**: For every HTML navigation, action, preview, or snapshot step, `raw_html_bytes` is measured from live `html` RPC output and `full_a11y_bytes` from default un-filtered `snapshot` RPC output on the exact same page states in an isolated pass (so `--diff` state and task timings are never perturbed). This directly compares Marrow's low-token primitives (`--no-snapshot`, `-i`, `--diff`, `--format markdown --main-only`, `--format tables`, `--scope`) against reading the live DOM or full accessibility tree per step. For Tier-1 JSON/text `fetch` tasks (`B03`, `B05`), both raw and baseline equal the exact fetched response body; `A28` includes a 38 KB inline base64 PNG screenshot payload.
- **Honest Public-Web Identity**: Cohort B executes live against bot-friendly public websites with Marrow's honest `Marrow/0.1` User-Agent and zero anti-bot evasion. PyPI HTML pages currently serve a Fastly JS challenge, so `B05` targets PyPI's official public JSON API (`https://pypi.org/pypi/six/json`) cleanly instead of attempting any challenge bypass.
- **Offline Verification Semantics**: Every `.marrowtrace` is verified offline with zero network via zero-daemon `marrow trace inspect` (`integrity.valid === true`) AND `marrow trace replay` (`offline === true`, zero sockets). Single-stream Tier-1/2 traces assert exact `digest_matched === true`; multi-subresource live docs sites (`B04` MDN, `B06` docs.rs) have non-deterministic live network subresource completion order in `effects.network.requests` and are verified byte-identical across repeated offline replays (`det`); Tier-3 Chromium handoff tasks (`A25`–`A30`) and dynamic random `approval_token` (`A11`) replay deterministically offline on Tier-2 fixtures without spawning Chromium or contacting any network.
- **Secret Scrubbing Audit**: All test password inputs, `HttpOnly` session cookies, bearer headers, and `auth.mint` vault tokens/IDB secrets are verified absent (`0` leaks) across all 40 `.marrowtrace` files, `eval_results.json`, and `EVAL_REPORT.md`.

### Reproduce & Verify

```sh
# Fast 100% offline verification of all 40 committed .marrowtrace files (zero network, zero Chromium):
bash tools/eval_bundle.sh --verify-offline

# Full live regeneration of all 40 tasks + traces + report inside Linux ARM64:
bash tools/eval_bundle.sh --run
```
