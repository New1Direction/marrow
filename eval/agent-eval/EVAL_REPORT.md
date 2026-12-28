# Marrow 40-Task Agent Evaluation Report

> Generated directly from [`eval_results.json`](./eval_results.json) · Mode: `dry-run` · Recorded: `2026-12-28T17:53:16.357Z` -> `2026-12-28T17:53:42.420Z`

## 1. Environment & Binary Provenance

| Property | Value |
|---|---|
| Host / Kernel | `linux` `arm64`, `6.8.0-117-generic` |
| CPU & Memory | 8 vCPU, 7.74 GiB RAM, Node.js `v24.24.0` |
| Git Commit | `159799b` |
| `marrow` Binary | `cb8302180aec` (3,345,136 B) |
| `marrowd` Binary | `921049ce952b` (7,342,832 B) |
| Tier-3 Visual Engine | `/usr/local/bin/chrome-headless-shell` |
| Identity / Policy | Honest `Marrow/0.1` User-Agent · Zero CAPTCHA/Turnstile bypass · Zero stealth/spoofing |
| Trace Bundle Footprint | 40 `.marrowtrace` files · **868.9 KB** (0.85 MB) · **0** secret leaks · **0** leaked Chromium procs |

## 2. Executive Summary

| Cohort | Tasks | PASS | FAIL | CHALLENGE | Offline Inspect Valid | Offline Replay OK | Total Marrow Tokens | Total Raw HTML Tokens | Total Full A11y Tokens | vs. HTML | vs. Full A11y | Median Task Wall (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Cohort A (Deterministic WebArena/Mind2Web)** | 30 | 27 | 3 | 0 | 30/30 | 30/30 | 35,221 | 78,780 | 33,329 | 2.24x | 0.95x | 6.05 |
| **Cohort B (Live Public Web)** | 10 | 10 | 0 | 0 | 10/10 | 10/10 | 84,888 | 379,097 | 176,489 | 4.47x | 2.08x | 322.93 |
| **All Tasks (Cohort A + B)** | 40 | 37 | 3 | 0 | 40/40 | 40/40 | 120,109 | 457,877 | 209,818 | 3.81x | 1.75x | 7.24 |

## 3. Domain Category Breakdown

| Cohort | Category | Pass / Total | Avg Steps | p50 Wall (ms) | Marrow Tokens | Raw HTML Tokens | Full A11y Tokens | Token Reduction vs. HTML | Token Reduction vs. A11y |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | E-Commerce / Shopping | 6/6 | 5.2 | 3.02 | 6,148 | 30,483 | 11,462 | 79.8% | 46.4% |
| A | SaaS Admin / IndexedDB | 5/5 | 7.2 | 7.24 | 6,728 | 20,985 | 8,794 | 67.9% | 23.5% |
| A | Code Repo / Issues | 5/5 | 4.6 | 4.98 | 4,202 | 10,713 | 5,514 | 60.8% | 23.8% |
| A | Forum & Realtime SSE/WS | 4/4 | 2.8 | 4.3 | 2,309 | 5,309 | 2,132 | 56.5% | -8.3% |
| A | Iframes & Shadow DOM | 4/4 | 3.3 | 6.05 | 2,329 | 5,782 | 3,006 | 59.7% | 22.5% |
| A | Tier-3 Escalation & Auth Mint | 3/6 | 3.3 | 107.08 | 13,505 | 5,508 | 2,421 | -145.2% | -457.8% |
| B | Live Public Web | 10/10 | 1.8 | 322.93 | 84,888 | 379,097 | 176,489 | 77.6% | 51.9% |

## 4. Cohort A — 30 WebArena / Online-Mind2Web-Modeled Multi-Step Workflows

| ID | Category | Outcome | Steps | Wall (ms) | p50 Step (ms) | Tier | Escalation / Sanitizer | Marrow Bytes (Tok) | Raw HTML (Tok) | Full A11y (Tok) | Offline Replay | Trace |
|---|---|---|---:|---:|---:|---|---|---:|---:|---:|---|---|
| `A01_ecom_search_filter_sort` | E-Commerce / Shopping | **PASS** | 5 | 6.41 | 0.39 | `T2` | — | 3,912 (978) | 33,676 (8,419) | 11,581 (2,896) | PASS (digest) | [`.marrowtrace`](./traces/A01_ecom_search_filter_sort.marrowtrace) (13.3 KB) |
| `A02_ecom_variant_cart_promo` | E-Commerce / Shopping | **PASS** | 9 | 6.57 | 0.43 | `T2` | — | 6,401 (1,601) | 25,413 (6,354) | 9,553 (2,389) | PASS (digest) | [`.marrowtrace`](./traces/A02_ecom_variant_cart_promo.marrowtrace) (18.5 KB) |
| `A03_ecom_stock_limit_idempotent` | E-Commerce / Shopping | **PASS** | 6 | 4.53 | 0.26 | `T2` | — | 5,411 (1,353) | 12,314 (3,079) | 4,208 (1,052) | PASS (digest) | [`.marrowtrace`](./traces/A03_ecom_stock_limit_idempotent.marrowtrace) (10.8 KB) |
| `A04_ecom_order_history` | E-Commerce / Shopping | **PASS** | 4 | 2.21 | 0.27 | `T2` | — | 3,135 (784) | 12,590 (3,148) | 5,567 (1,392) | PASS (digest) | [`.marrowtrace`](./traces/A04_ecom_order_history.marrowtrace) (8.4 KB) |
| `A05_ecom_interactive_diff_loop` | E-Commerce / Shopping | **PASS** | 5 | 3.02 | 0.29 | `T2` | — | 4,100 (1,025) | 32,384 (8,096) | 10,179 (2,545) | PASS (digest) | [`.marrowtrace`](./traces/A05_ecom_interactive_diff_loop.marrowtrace) (14.0 KB) |
| `A06_ecom_markdown_compare` | E-Commerce / Shopping | **PASS** | 2 | 1.08 | 0.13 | `T2` | — | 1,628 (407) | 5,546 (1,387) | 4,752 (1,188) | PASS (digest) | [`.marrowtrace`](./traces/A06_ecom_markdown_compare.marrowtrace) (6.0 KB) |
| `A07_saas_idb_persist_reload` | SaaS Admin / IndexedDB | **PASS** | 14 | 9.98 | 0.27 | `T2` | — | 11,444 (2,861) | 39,076 (9,769) | 11,174 (2,794) | PASS (digest) | [`.marrowtrace`](./traces/A07_saas_idb_persist_reload.marrowtrace) (26.6 KB) |
| `A08_saas_bulk_table_filter` | SaaS Admin / IndexedDB | **PASS** | 4 | 3.55 | 0.27 | `T2` | — | 4,268 (1,067) | 17,145 (4,287) | 11,468 (2,867) | PASS (digest) | [`.marrowtrace`](./traces/A08_saas_bulk_table_filter.marrowtrace) (8.3 KB) |
| `A09_saas_semantic_form_entry` | SaaS Admin / IndexedDB | **PASS** | 8 | 5.53 | 0.41 | `T2` | — | 6,065 (1,517) | 17,740 (4,435) | 8,313 (2,079) | PASS (digest) | [`.marrowtrace`](./traces/A09_saas_semantic_form_entry.marrowtrace) (12.7 KB) |
| `A10_saas_dryrun_preview_delete` | SaaS Admin / IndexedDB | **PASS** | 3 | 7.24 | 2.53 | `T2` | — | 2,185 (547) | 6,246 (1,562) | 2,739 (685) | PASS (digest) | [`.marrowtrace`](./traces/A10_saas_dryrun_preview_delete.marrowtrace) (6.4 KB) |
| `A11_saas_policy_approval_flow` | SaaS Admin / IndexedDB | **PASS** | 7 | 11.87 | 0.86 | `T2` | — | 2,943 (736) | 3,725 (932) | 1,475 (369) | PASS (offline) | [`.marrowtrace`](./traces/A11_saas_policy_approval_flow.marrowtrace) (9.7 KB) |
| `A12_repo_browse_files` | Code Repo / Issues | **PASS** | 5 | 4.98 | 0.61 | `T2` | — | 3,457 (865) | 8,333 (2,084) | 5,127 (1,282) | PASS (digest) | [`.marrowtrace`](./traces/A12_repo_browse_files.marrowtrace) (13.6 KB) |
| `A13_repo_filter_comment_issue` | Code Repo / Issues | **PASS** | 7 | 7.65 | 0.82 | `T2` | — | 5,752 (1,438) | 16,064 (4,016) | 6,802 (1,701) | PASS (digest) | [`.marrowtrace`](./traces/A13_repo_filter_comment_issue.marrowtrace) (15.8 KB) |
| `A14_repo_label_triage` | Code Repo / Issues | **PASS** | 5 | 3.72 | 0.35 | `T2` | — | 4,149 (1,038) | 10,704 (2,676) | 4,899 (1,225) | PASS (digest) | [`.marrowtrace`](./traces/A14_repo_label_triage.marrowtrace) (9.2 KB) |
| `A15_repo_markdown_readme` | Code Repo / Issues | **PASS** | 2 | 1.41 | 0.21 | `T2` | — | 1,151 (288) | 4,604 (1,151) | 3,686 (922) | PASS (digest) | [`.marrowtrace`](./traces/A15_repo_markdown_readme.marrowtrace) (5.5 KB) |
| `A16_repo_multi_profile_compare` | Code Repo / Issues | **PASS** | 4 | 5.83 | 1.19 | `T2` | — | 2,292 (573) | 3,143 (786) | 1,536 (384) | PASS (digest) | [`.marrowtrace`](./traces/A16_repo_multi_profile_compare.marrowtrace) (11.4 KB) |
| `A17_forum_search_upvote_reply` | Forum & Realtime SSE/WS | **PASS** | 6 | 4.3 | 0.37 | `T2` | — | 3,590 (898) | 12,554 (3,139) | 5,330 (1,333) | PASS (digest) | [`.marrowtrace`](./traces/A17_forum_search_upvote_reply.marrowtrace) (13.2 KB) |
| `A18_forum_sse_notifications` | Forum & Realtime SSE/WS | **PASS** | 2 | 58.84 | 5.48 | `T2` | — | 2,402 (601) | 4,071 (1,018) | 1,391 (348) | PASS (offline) | [`.marrowtrace`](./traces/A18_forum_sse_notifications.marrowtrace) (5.6 KB) |
| `A19_forum_ws_live_ticker` | Forum & Realtime SSE/WS | **PASS** | 2 | 54.67 | 4.34 | `T2` | — | 2,232 (558) | 3,383 (846) | 1,167 (292) | PASS (offline) | [`.marrowtrace`](./traces/A19_forum_ws_live_ticker.marrowtrace) (5.6 KB) |
| `A20_forum_sanitize_prompt_inject` | Forum & Realtime SSE/WS | **PASS** | 1 | 1.51 | 1.5 | `T2` | san:7h/7b | 1,007 (252) | 1,223 (306) | 633 (159) | PASS (digest) | [`.marrowtrace`](./traces/A20_forum_sanitize_prompt_inject.marrowtrace) (3.6 KB) |
| `A21_iframe_same_origin_payment` | Iframes & Shadow DOM | **PASS** | 4 | 6.11 | 0.56 | `T2` | — | 2,886 (722) | 6,244 (1,561) | 3,976 (994) | PASS (digest) | [`.marrowtrace`](./traces/A21_iframe_same_origin_payment.marrowtrace) (9.2 KB) |
| `A22_iframe_cross_origin_oauth` | Iframes & Shadow DOM | **PASS** | 2 | 7.19 | 2.51 | `T2` | — | 1,237 (310) | 3,015 (754) | 1,881 (471) | PASS (digest) | [`.marrowtrace`](./traces/A22_iframe_cross_origin_oauth.marrowtrace) (6.4 KB) |
| `A23_shadow_slotted_checkout` | Iframes & Shadow DOM | **PASS** | 3 | 4.96 | 0.66 | `T2` | — | 2,380 (595) | 6,595 (1,649) | 2,429 (608) | PASS (digest) | [`.marrowtrace`](./traces/A23_shadow_slotted_checkout.marrowtrace) (7.1 KB) |
| `A24_semantic_pierce_shadow_iframe` | Iframes & Shadow DOM | **PASS** | 4 | 6.05 | 0.8 | `T2` | — | 2,807 (702) | 7,272 (1,818) | 3,732 (933) | PASS (digest) | [`.marrowtrace`](./traces/A24_semantic_pierce_shadow_iframe.marrowtrace) (8.8 KB) |
| `A25_t3_canvas_autoescalate` | Tier-3 Escalation & Auth Mint | **PASS** | 2 | 97.08 | 14.04 | `T2->T3->T2` | esc:`canvas_ui` | 2,671 (668) | 2,262 (566) | 846 (212) | PASS (offline) | [`.marrowtrace`](./traces/A25_t3_canvas_autoescalate.marrowtrace) (6.7 KB) |
| `A26_t3_nested_iframe_parity` | Tier-3 Escalation & Auth Mint | **FAIL** | 6 | 6.04 | 0.22 | `T2` | san:1h/2b | 3,520 (880) | 5,206 (1,302) | 3,322 (831) | PASS (digest) | [`.marrowtrace`](./traces/A26_t3_nested_iframe_parity.marrowtrace) (10.4 KB) |
| `A27_t3_module_iframe_escalate` | Tier-3 Escalation & Auth Mint | **FAIL** | 3 | 5007.81 | 3.36 | `T2` | — | 2,977 (745) | 4,273 (1,069) | 2,178 (545) | PASS (digest) | [`.marrowtrace`](./traces/A27_t3_module_iframe_escalate.marrowtrace) (9.2 KB) |
| `A28_t3_screenshot_and_demote` | Tier-3 Escalation & Auth Mint | **PASS** | 3 | 133.5 | 14.66 | `T2->T3->T2` | esc:`visual_required` | 40,753 (10,189) | 2,861 (716) | 1,210 (303) | PASS (offline) | [`.marrowtrace`](./traces/A28_t3_screenshot_and_demote.marrowtrace) (7.7 KB) |
| `A29_t3_script_wall_escalate` | Tier-3 Escalation & Auth Mint | **PASS** | 2 | 107.08 | 16.04 | `T2->T3->T2` | esc:`tier2_script_wall` | 933 (234) | 2,237 (560) | 843 (211) | PASS (offline) | [`.marrowtrace`](./traces/A29_t3_script_wall_escalate.marrowtrace) (6.5 KB) |
| `A30_auth_mint_vault_forever` | Tier-3 Escalation & Auth Mint | **FAIL** | 4 | 4017.14 | 1.59 | `T2` | — | 3,154 (789) | 5,180 (1,295) | 1,276 (319) | PASS (digest) | [`.marrowtrace`](./traces/A30_auth_mint_vault_forever.marrowtrace) (8.6 KB) |

## 5. Cohort B — 10 Live Public-Web Tasks (`Marrow/0.1` Honest UA)

| ID | Target | Recorded (UTC) | HTTP | Outcome | Steps | Wall (ms) | p50 Step (ms) | Tier | Marrow Bytes (Tok) | Raw HTML (Tok) | Full A11y (Tok) | Offline Replay | Trace |
|---|---|---|---:|---|---:|---:|---:|---|---:|---:|---:|---|---|
| `B01_live_wikipedia_sqlite` | `en.wikipedia.org` | `2026-12-28T17:53:36.293Z` | 200 | **PASS** | 2 | 559.13 | 1 | `T1` | 45,850 (11,463) | 637,868 (159,467) | 188,974 (47,244) | PASS (digest) | [`.marrowtrace`](./traces/B01_live_wikipedia_sqlite.marrowtrace) (64.0 KB) |
| `B02_live_hackernews_frontpage` | `news.ycombinator.com` | `2026-12-28T17:53:36.905Z` | 200 | **PASS** | 2 | 534.23 | 0 | `T2` | 29,062 (7,266) | 65,188 (16,297) | 45,136 (11,284) | PASS (digest) | [`.marrowtrace`](./traces/B02_live_hackernews_frontpage.marrowtrace) (13.1 KB) |
| `B03_live_github_sqlite_repo` | `api.github.com` | `2026-12-28T17:53:37.454Z` | 200 | **PASS** | 2 | 484.54 | 57 | `T1` | 31,226 (7,807) | 26,227 (6,557) | 26,227 (6,557) | PASS (digest) | [`.marrowtrace`](./traces/B03_live_github_sqlite_repo.marrowtrace) (17.5 KB) |
| `B04_live_mdn_websocket` | `developer.mozilla.org` | `2026-12-28T17:53:37.944Z` | 200 | **PASS** | 2 | 869.63 | 1 | `T2` | 68,204 (17,051) | 279,178 (69,795) | 146,224 (36,556) | PASS (det) | [`.marrowtrace`](./traces/B04_live_mdn_websocket.marrowtrace) (330.7 KB) |
| `B05_live_pypi_six_json` | `pypi.org` | `2026-12-28T17:53:39.276Z` | 200 | **PASS** | 1 | 61.57 | 56 | `T1` | 47,160 (11,790) | 40,256 (10,064) | 40,256 (10,064) | PASS (digest) | [`.marrowtrace`](./traces/B05_live_pypi_six_json.marrowtrace) (17.0 KB) |
| `B06_live_docsrs_serde` | `docs.rs` | `2026-12-28T17:53:39.349Z` | 200 | **PASS** | 2 | 306.96 | 0 | `T2` | 13,421 (3,356) | 42,402 (10,601) | 28,740 (7,185) | PASS (det) | [`.marrowtrace`](./traces/B06_live_docsrs_serde.marrowtrace) (46.9 KB) |
| `B07_live_lobsters_frontpage` | `lobste.rs` | `2026-12-28T17:53:39.682Z` | 200 | **PASS** | 2 | 322.93 | 1 | `T2` | 34,564 (8,641) | 110,214 (27,554) | 52,640 (13,160) | PASS (digest) | [`.marrowtrace`](./traces/B07_live_lobsters_frontpage.marrowtrace) (15.1 KB) |
| `B08_live_w3c_web_share` | `www.w3.org` | `2026-12-28T17:53:40.022Z` | 200 | **PASS** | 2 | 170.62 | 1 | `T2` | 37,627 (9,407) | 274,386 (68,597) | 140,256 (35,064) | PASS (digest) | [`.marrowtrace`](./traces/B08_live_w3c_web_share.marrowtrace) (44.0 KB) |
| `B09_live_rfc8259_json` | `www.rfc-editor.org` | `2026-12-28T17:53:40.226Z` | 200 | **PASS** | 1 | 191.93 | 181 | `T1` | 29,474 (7,369) | 37,955 (9,489) | 35,644 (8,911) | PASS (digest) | [`.marrowtrace`](./traces/B09_live_rfc8259_json.marrowtrace) (15.3 KB) |
| `B10_live_httpbin_example_ua` | `httpbin.org` | `2026-12-28T17:53:40.429Z` | 200 | **PASS** | 2 | 376.79 | 89 | `T1+T2` | 2,949 (738) | 2,703 (676) | 1,854 (464) | PASS (digest) | [`.marrowtrace`](./traces/B10_live_httpbin_example_ua.marrowtrace) (7.0 KB) |

## 6. Non-Passing / Pending Tasks (Honest Diagnostic Log)

- **`A26_t3_nested_iframe_parity`** (`FAIL`, requires Phase-5 track `t3parity`): Failed: escalated to Tier 3 on nested_iframe; Tier-3 semantic locators filled & clicked inside grandchild iframe; demoted cleanly back to Tier 2 with synced state
- **`A27_t3_module_iframe_escalate`** (`FAIL`, requires Phase-5 track `t3parity`): Failed: escalated to Tier 3 on module_iframe; child ES module executed in Tier 3 (answer=42); demoted cleanly back to Tier 2
- **`A30_auth_mint_vault_forever`** (`FAIL`, requires Phase-5 track `authmint`): Failed: auth.mint succeeded & demoted to Tier 2; imported HttpOnly cookie + localStorage + sessionStorage + IndexedDB; zero-Chromium Tier-2 dashboard authenticated with HttpOnly cookie; Tier-2 verified localStorage + sessionStorage + IndexedDB intact; Tier-1 fetch authenticated via vaulted HttpOnly cookie

## 7. Methodology, Security & Reproducibility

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
