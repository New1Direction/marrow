#!/usr/bin/env node
// Real Autonomous Frontier-LLM Agent Benchmark (Target #5):
//   Marrow Native MCP (`marrow mcp --profile core`)
//   vs. Headless Chrome / Chromium via official `@playwright/mcp`
//
// Runs a real autonomous frontier LLM (`claude-sonnet-5-6` via Claude Code CLI in strict
// MCP-only mode: `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`) across all 15
// WebArena/Mind2Web-modeled workflows in `eval/agent-eval/server.mjs`.
//
// Zero fabricated metrics, zero scripted tool calls, zero engine-specific selector cheating:
//   - Identical model ID, system prompt, task prompts, turn cap, and timeout for both engines.
//   - Fresh isolated browser state + `server.stats.reset()` before EVERY task.
//   - Independent ground-truth verification (live DOM/storage/IDB eval + server stats + answer check).
//   - Exact provider-reported token usage (`input_tokens`, `cache_creation_input_tokens`,
//     `cache_read_input_tokens`, `output_tokens`) and `total_cost_usd` directly from the LLM CLI.
//   - Live full process-tree browser + MCP server memory (`phys_footprint` / `PSS` + `RSS`).
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { startEvalServers } from './server.mjs';
import { CdpClient } from '../../bench/compare/lib/cdp.mjs';
import {
  collectTreePids,
  median,
  round2,
  sampleMemory,
  sha256,
  summarize,
} from '../../bench/compare/lib/metrics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';

// Published Anthropic list pricing (USD per 1M tokens) for transparent cost formulas.
const MODEL_PRICING = Object.freeze({
  'claude-sonnet-5-6': {
    input_per_1m: 2.0,
    cache_write_1h_per_1m: 4.0,
    cache_write_5m_per_1m: 2.5,
    cache_read_per_1m: 0.1,
    output_per_1m: 10.0,
  },
  'claude-sonnet-4-6': {
    input_per_1m: 3.0,
    cache_write_1h_per_1m: 6.0,
    cache_write_5m_per_1m: 3.75,
    cache_read_per_1m: 0.3,
    output_per_1m: 15.0,
  },
  'claude-haiku-4-5': {
    input_per_1m: 1.0,
    cache_write_1h_per_1m: 2.0,
    cache_write_5m_per_1m: 1.25,
    cache_read_per_1m: 0.1,
    output_per_1m: 5.0,
  },
});

// Identical word-for-word system prompt passed to BOTH engines (zero engine-specific coaching).
const SYSTEM_PROMPT = [
  'You are an autonomous browser agent executing a reproducible web workflow benchmark.',
  'Complete the requested web workflow using ONLY the available browser MCP tools.',
  'Do not ask clarifying questions. Perform every required browser action, verify the final state on the page, and reply with a concise final answer containing every requested value or confirmation.',
  'Be efficient with tokens and tool calls: use compact/interactive/diff/markdown/tables/no-snapshot options when your tools support them, and avoid unnecessary extra clicks.',
  'If a browser tool requires a "profile" parameter, use "p1".',
].join(' ');

const activeProcs = new Set();
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    for (const p of activeProcs) {
      try {
        for (const pid of collectTreePids([p.pid])) {
          try { process.kill(pid, 'SIGKILL'); } catch {}
        }
        p.kill('SIGKILL');
      } catch {}
    }
    process.exit(130);
  });
}

const USER_HOME_PREFIX_RX = new RegExp('^/' + 'Users/[^/]+');
const LINUX_HOME_PREFIX_RX = new RegExp('^/' + 'home/[^/]+');
const USER_HOME_ANY_RX = new RegExp('/' + 'Users/[^/\\s"\']+', 'g');
const LINUX_HOME_ANY_RX = new RegExp('/' + 'home/[^/\\s"\']+', 'g');

function findGitCommonRoot(dir) {
  try {
    const out = execFileSync('git', ['-C', dir, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim();
    if (out) return path.resolve(dir, out, '..');
  } catch {}
  return null;
}

function portablePath(filePath) {
  if (!filePath) return '';
  const abs = path.resolve(filePath);
  const roots = [REPO_ROOT, findGitCommonRoot(REPO_ROOT)].filter(Boolean);
  for (const root of roots) {
    const rel = path.relative(root, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
  }
  return abs
    .replace(USER_HOME_PREFIX_RX, '$HOME')
    .replace(LINUX_HOME_PREFIX_RX, '$HOME');
}

function sanitizeText(str) {
  return String(str || '')
    .replace(USER_HOME_ANY_RX, '$HOME')
    .replace(LINUX_HOME_ANY_RX, '$HOME');
}

function resolveRepoBinary(envKey, relPath) {
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) return path.resolve(process.env[envKey]);
  const local = path.join(REPO_ROOT, relPath);
  if (fs.existsSync(local)) return local;
  const common = findGitCommonRoot(REPO_ROOT);
  if (common) {
    const shared = path.join(common, relPath);
    if (fs.existsSync(shared)) return shared;
  }
  return local;
}

function resolveExecutable(explicit, envKey, candidates, whichName) {
  const list = [explicit, process.env[envKey], ...candidates].filter(Boolean);
  for (const c of list) {
    if (fs.existsSync(c)) return path.resolve(c);
  }
  if (whichName) {
    try {
      const found = execFileSync('which', [whichName], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (found && fs.existsSync(found)) return found;
    } catch {}
  }
  return '';
}

function parseArgs(argv) {
  const smoke = argv.includes('--smoke');
  const args = {
    smoke,
    model: process.env.AGENT_EVAL_MODEL || 'claude-sonnet-5-6',
    maxTurns: Number(process.env.AGENT_EVAL_MAX_TURNS || 15),
    timeoutMs: Number(process.env.AGENT_EVAL_TIMEOUT_MS || 90000),
    marrowProfile: process.env.AGENT_EVAL_MARROW_PROFILE || 'core',
    engines: ['marrow-mcp', 'chromium-pw-mcp'],
    only: smoke ? new Set(['T01_ecom_search_filter_sort', 'T15_iframe_same_origin_payment']) : null,
    claude: '',
    marrow: '',
    marrowd: '',
    chromium: '',
    playwrightMcp: '',
    outJson: '',
    outMd: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--smoke') continue;
    else if (a === '--model') args.model = argv[++i];
    else if (a === '--max-turns') args.maxTurns = Number(argv[++i]);
    else if (a === '--timeout-ms') args.timeoutMs = Number(argv[++i]);
    else if (a === '--marrow-profile') args.marrowProfile = argv[++i];
    else if (a === '--engines') args.engines = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--only') args.only = new Set(argv[++i].split(',').map(s => s.trim()).filter(Boolean));
    else if (a === '--claude') args.claude = argv[++i];
    else if (a === '--marrow') args.marrow = argv[++i];
    else if (a === '--marrowd') args.marrowd = argv[++i];
    else if (a === '--chromium') args.chromium = argv[++i];
    else if (a === '--playwright-mcp') args.playwrightMcp = argv[++i];
    else if (a === '--out-json') args.outJson = path.resolve(argv[++i]);
    else if (a === '--out-md') args.outMd = path.resolve(argv[++i]);
    else throw new Error(`Unknown flag: ${a}`);
  }
  args.claude = resolveExecutable(args.claude, 'CLAUDE_BIN', [path.join(os.homedir(), '.local/bin/claude')], 'claude');
  args.marrow = args.marrow ? path.resolve(args.marrow) : resolveRepoBinary('MARROW_BIN', 'build/marrow');
  args.marrowd = args.marrowd ? path.resolve(args.marrowd) : resolveRepoBinary('MARROW_DAEMON_BIN', 'build/marrowd');
  args.chromium = resolveExecutable(
    args.chromium,
    'CHROMIUM',
    IS_DARWIN
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/local/bin/chrome-headless-shell', '/usr/bin/chromium', '/usr/bin/google-chrome'],
    null,
  );
  args.playwrightMcp = resolveExecutable(
    args.playwrightMcp,
    'PLAYWRIGHT_MCP',
    [
      '/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp',
      '/tmp/pw-mcp-bench/node_modules/.bin/playwright-mcp',
    ],
    'playwright-mcp',
  );
  if (!args.outJson) {
    args.outJson = path.join(__dirname, smoke ? 'agent_eval_smoke_results.json' : 'agent_eval_results.json');
  }
  if (!args.outMd) {
    args.outMd = path.join(__dirname, smoke ? 'AGENT_EVAL_SMOKE_REPORT.md' : 'AGENT_EVAL_REPORT.md');
  }
  for (const [label, binPath] of [
    ['claude CLI', args.claude],
    ['marrow', args.marrow],
    ['marrowd', args.marrowd],
    ['chromium/chrome', args.chromium],
    ['@playwright/mcp', args.playwrightMcp],
  ]) {
    if (!binPath || !fs.existsSync(binPath)) {
      throw new Error(`Missing required executable for ${label}: ${binPath || '(not found)'}`);
    }
  }
  return args;
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolvePort(port));
    });
  });
}

function getJson(url) {
  return new Promise((resolveJson, reject) => {
    const req = http.get(url, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} from ${url}`));
        try { resolveJson(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error(`HTTP timeout: ${url}`)));
  });
}

function spawnTracked(bin, argv, opts = {}) {
  const proc = spawn(bin, argv, opts);
  activeProcs.add(proc);
  proc.errBuf = '';
  if (proc.stderr) {
    proc.stderr.on('data', d => { proc.errBuf = (proc.errBuf + d.toString('utf8')).slice(-3000); });
  }
  proc.finished = new Promise(res => {
    proc.on('close', (code, signal) => {
      activeProcs.delete(proc);
      res({ code, signal });
    });
  });
  return proc;
}

async function killTree(procs, timeoutMs = 3000) {
  const roots = procs.filter(Boolean);
  for (const p of roots) {
    if (p.exitCode === null && p.signalCode === null) {
      for (const pid of collectTreePids([p.pid])) {
        try { process.kill(pid, 'SIGTERM'); } catch {}
      }
      try { p.kill('SIGTERM'); } catch {}
    }
  }
  await Promise.race([
    Promise.all(roots.map(p => p.finished.catch(() => {}))),
    sleep(timeoutMs),
  ]);
  for (const p of roots) {
    for (const pid of collectTreePids([p.pid])) {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    if (p.exitCode === null && p.signalCode === null) {
      try { p.kill('SIGKILL'); } catch {}
    }
  }
  await Promise.race([
    Promise.all(roots.map(p => p.finished.catch(() => {}))),
    sleep(1000),
  ]);
  await sleep(120);
}

// Find MCP server child processes spawned by claude (excluding claude itself) so memory reflects
// the complete Browser + MCP Server process tree without charging Claude CLI's own memory.
function findMcpChildPids(claudePid) {
  if (!Number.isInteger(claudePid) || claudePid <= 0) return [];
  const tree = collectTreePids([claudePid]);
  tree.delete(claudePid);
  if (!tree.size) return [];
  try {
    const out = execFileSync('ps', ['-o', 'pid=,args=', '-p', [...tree].join(',')], {
      encoding: 'utf8',
      timeout: 4000,
    });
    const matched = [];
    for (const line of out.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      const cmd = m[2];
      if (cmd.includes('marrow') || cmd.includes('playwright-mcp') || cmd.includes('chrome') || cmd.includes('Chrome')) {
        matched.push(pid);
      }
    }
    return matched;
  } catch {
    return [];
  }
}

function safeExec(bin, argv, timeout = 8000) {
  try { return execFileSync(bin, argv, { encoding: 'utf8', timeout }).trim(); }
  catch (e) { return String(e.stdout || e.stderr || '').trim(); }
}

function probeMcpSchema(bin, argv) {
  return new Promise(resolve => {
    const proc = spawn(bin, argv, { stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} resolve({ tools: 0, bytes: 0 }); }, 10000);
    proc.stdout.on('data', d => {
      buf += d.toString('utf8');
      for (const line of buf.split('\n')) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 2 && msg.result?.tools) {
            clearTimeout(timer);
            try { proc.kill('SIGTERM'); } catch {}
            resolve({ tools: msg.result.tools.length, bytes: Buffer.byteLength(line, 'utf8') });
          }
        } catch {}
      }
    });
    proc.on('close', () => { clearTimeout(timer); resolve({ tools: 0, bytes: 0 }); });
    proc.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '1.0' } } }) + '\n' +
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n' +
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n'
    );
  });
}

// =============================================================================
// 15 Autonomous WebArena / Mind2Web-Style Workflows (Identical Prompts & Verifiers)
// =============================================================================
function buildAutonomousTasks(mainOrigin) {
  const normalizeText = text =>
    String(text || '')
      .replace(/(\d),(?=\d{3}\b)/g, '$1')
      .toLowerCase();
  const hasAll = (text, needles) => {
    const low = normalizeText(text);
    return needles.every(n => low.includes(normalizeText(n)));
  };
  return [
    {
      id: 'T01_ecom_search_filter_sort',
      category: 'E-Commerce',
      title: 'Search catalog, filter Electronics, sort price ascending',
      prompt: `Open ${mainOrigin}/shop. Search for "keyboard", filter Category to "Electronics", and sort by "Price: Low to High". Report the number of matching products and the cheapest product's exact name and price.`,
      verifyExpr: "({ summary: document.getElementById('shop-summary')?.textContent || '', count: document.querySelectorAll('#product-list li').length })",
      verifyDom(v) {
        return Boolean(v && v.count === 3 && v.summary.includes('Showing 3 products') && v.summary.includes('Compact 65% Keyboard ($79)'));
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['3', 'Compact 65% Keyboard', '79']);
      },
    },
    {
      id: 'T02_ecom_variant_cart_promo',
      category: 'E-Commerce',
      title: 'Select variants, persist cart in localStorage, apply SAVE20 promo & checkout',
      prompt: `Open ${mainOrigin}/shop/product/kb-pro. Select Switch Type "Tactile Brown", Color "Slate", set Quantity to 2, and click "Add to Cart". Then open ${mainOrigin}/shop/cart, apply promo code "SAVE20", click "Place Order", and report the order confirmation ID and final discounted total.`,
      verifyExpr: "({ items: document.getElementById('cart-items')?.textContent || '', totals: document.getElementById('cart-totals')?.textContent || '', receipt: document.getElementById('order-receipt')?.textContent || '' })",
      verifyDom(v) {
        return Boolean(
          v &&
          v.items.includes('2x Pro 75% Mechanical Keyboard (Tactile Brown, Slate)') &&
          v.totals.includes('Total: $230.40') &&
          v.receipt.includes('Confirmed #ORD-9042 Total $230.40')
        );
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['ORD-9042', '230.40']);
      },
    },
    {
      id: 'T03_ecom_order_history',
      category: 'E-Commerce',
      title: 'Filter order history table to Delivered and inspect tracking',
      prompt: `Open ${mainOrigin}/shop/account/orders. Filter Order Status to "Delivered", view the tracking details for ORD-1001, and report the Delivered order IDs along with ORD-1001's tracking status.`,
      verifyExpr: "({ rows: Array.from(document.querySelectorAll('#orders-body tr')).map(tr => tr.children[0]?.textContent || ''), track: document.getElementById('track-detail')?.textContent || '' })",
      verifyDom(v) {
        return Boolean(
          v &&
          Array.isArray(v.rows) &&
          v.rows.length === 2 &&
          v.rows.includes('ORD-1001') &&
          v.rows.includes('ORD-1003') &&
          !v.rows.includes('ORD-1002') &&
          v.track.includes('Delivered to Front Desk')
        );
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['ORD-1001', 'ORD-1003', 'Front Desk']);
      },
    },
    {
      id: 'T04_ecom_interactive_diff_loop',
      category: 'E-Commerce',
      title: '5-step interactive shopping loop (search, filter, add to cart, checkout)',
      prompt: `Open ${mainOrigin}/shop. Search for "mouse", filter Category to "Electronics", add "Precision Wireless Mouse" to the cart, then click "Checkout Cart" and report the exact checkout confirmation message.`,
      verifyExpr: "({ cart: document.getElementById('cart-count')?.textContent || '', msg: document.getElementById('checkout-msg')?.textContent || '' })",
      verifyDom(v) {
        return Boolean(v && v.cart === '1' && v.msg === 'Order confirmed: 1 item(s) ($89)');
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['1', '89']);
      },
    },
    {
      id: 'T05_ecom_markdown_compare',
      category: 'E-Commerce',
      title: 'Extract product comparison guide & 3-model spec matrix',
      prompt: `Open ${mainOrigin}/shop/compare. Read the comparison article and specification matrix, and report: (1) the article title, (2) all 3 keyboard model names with their prices and battery life, and (3) the wired USB-C polling rate.`,
      verifyExpr: "({ h1: document.querySelector('article h1')?.textContent || '', rows: document.querySelectorAll('article table tbody tr').length })",
      verifyDom(v) {
        return Boolean(v && v.h1.includes("2026 Mechanical Keyboard Buyer's Comparison") && v.rows === 3);
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['Compact 65%', 'Pro 75%', 'Ergonomic Split', '79', '144', '219', '120', '240', '180', '1000']);
      },
    },
    {
      id: 'T06_saas_idb_persist_reload',
      category: 'SaaS Admin',
      title: 'IndexedDB CRUD (create 2 records, approve, persist across full reload)',
      prompt: `Open ${mainOrigin}/saas/workspace. Wait for the workspace to finish loading, then: (1) save a record titled "Q4 Audit" with status "draft", (2) save a second record titled "SOC2 Review" with status "review", (3) click "Approve Q4 Audit", and (4) reload ${mainOrigin}/saas/workspace and report both persisted records and their final statuses.`,
      verifyExpr: "({ ready: document.getElementById('idb-ready')?.textContent || '', list: document.getElementById('rec-list')?.textContent || '' })",
      verifyDom(v, _srvStats, toolCalls) {
        const navCount = toolCalls.filter(tc => {
          const n = tc.name;
          const inp = JSON.stringify(tc.input || '');
          return (n === 'open' || n === 'browser_navigate') && inp.includes('/saas/workspace');
        }).length;
        const evalReload = toolCalls.some(tc => /reload|\.goto\(|location\.(href|assign|replace)/i.test(JSON.stringify(tc.input || '')));
        return Boolean(
          v &&
          v.ready === 'ready:2' &&
          v.list.includes('Q4 Audit:approved') &&
          v.list.includes('SOC2 Review:review') &&
          (navCount >= 2 || evalReload)
        );
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['Q4 Audit', 'approved', 'SOC2 Review', 'review']);
      },
    },
    {
      id: 'T07_saas_bulk_table_filter',
      category: 'SaaS Admin',
      title: 'Filter 30-member user directory (Admin + Active) and extract table',
      prompt: `Open ${mainOrigin}/saas/users. Filter Role Filter to "Admin" and Status Filter to "Active". Report the exact count of matching users and list every matching user ID (USR-...).`,
      verifyExpr: "({ rows: Array.from(document.querySelectorAll('#u-tbody tr')).map(tr => [tr.children[0]?.textContent, tr.children[2]?.textContent, tr.children[3]?.textContent]) })",
      verifyDom(v) {
        return Boolean(
          v &&
          Array.isArray(v.rows) &&
          v.rows.length === 4 &&
          v.rows.every(r => r[1] === 'Admin' && r[2] === 'Active')
        );
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['4', 'USR-107', 'USR-113', 'USR-119', 'USR-125']);
      },
    },
    {
      id: 'T08_saas_semantic_form_entry',
      category: 'SaaS Admin',
      title: 'Complete 5-field organization onboarding form and submit workspace',
      prompt: `Open ${mainOrigin}/saas/onboarding. Fill the onboarding form with Organization Name "Acme Corp", Admin Password "WorkspacePass2026!", Billing Email "billing@acme.test", Primary Region "us-east-1", and domain "acme.cloudops.test". Click "Save Workspace" (not Save Draft) and report the resulting status message.`,
      verifyExpr: "document.getElementById('onb-status')?.textContent || ''",
      verifyDom(v) {
        return v === 'saved:Acme Corp|billing@acme.test|us-east-1|acme.cloudops.test|pw:set';
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['Acme Corp', 'saved']);
      },
    },
    {
      id: 'T09_repo_browse_files',
      category: 'Code Repo',
      title: 'Switch git branch to release-2.0, navigate into src/engine.ts, read source',
      prompt: `Open ${mainOrigin}/git/acme/core. Switch the branch to "release-2.0" (click "Go to Branch"), open "src/engine.ts", and report the branch shown in the heading and the value of ENGINE_VERSION.`,
      verifyExpr: "({ h1: document.querySelector('article h1')?.textContent || '', code: document.querySelector('article code')?.textContent || '' })",
      verifyDom(v) {
        return Boolean(v && v.h1.includes('src/engine.ts (release-2.0)') && v.code.includes('ENGINE_VERSION = "2.0.0"'));
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['release-2.0', '2.0.0']);
      },
    },
    {
      id: 'T10_repo_filter_comment_issue',
      category: 'Code Repo',
      title: 'Filter open issues, navigate to #104, POST comment & verify server persistence',
      prompt: `Open ${mainOrigin}/git/acme/core/issues. Filter to "open" issues matching "memory", open issue #104, post the exact comment "Verified RSS drops below 260 MB after trim.", and verify the comment appears on the page.`,
      verifyExpr: "document.getElementById('comments-box')?.textContent || ''",
      verifyDom(v, srvStats) {
        return Boolean(
          typeof v === 'string' &&
          v.includes('Verified RSS drops below 260 MB after trim.') &&
          srvStats.repoComments.length === 1 &&
          srvStats.repoComments[0].includes('Verified RSS drops below 260 MB after trim.')
        );
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['Verified RSS drops below 260 MB after trim']);
      },
    },
    {
      id: 'T11_repo_label_triage',
      category: 'Code Repo',
      title: 'Apply issue labels (bug, p1-high) and assign to alice',
      prompt: `Open ${mainOrigin}/git/acme/core/issues/107. Check both "bug" and "p1-high" labels, set Assignee to "alice", click "Apply Triage", and report the updated triage summary.`,
      verifyExpr: "document.getElementById('triage-summary')?.textContent || ''",
      verifyDom(v) {
        return v === 'Labels: bug,p1-high | Assignee: alice';
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['bug', 'p1-high', 'alice']);
      },
    },
    {
      id: 'T12_repo_markdown_readme',
      category: 'Code Repo',
      title: 'Extract repository README & release compatibility table',
      prompt: `Open ${mainOrigin}/git/acme/core/readme. Read the README and release compatibility table, and report: (1) the Quick Start CLI command, and (2) the versions, platforms, memory caps, and statuses from the release table.`,
      verifyExpr: "({ h1: document.querySelector('article h1')?.textContent || '', rows: document.querySelectorAll('article table tbody tr').length })",
      verifyDom(v) {
        return Boolean(v && v.h1.includes('acme/core') && v.rows === 2);
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['acme-core start --workers 4 --vault ./state.db', 'v2.0.0', 'Linux ARM64', '256', 'v1.9.0', 'Linux x86_64', '384']);
      },
    },
    {
      id: 'T13_forum_search_upvote_reply',
      category: 'Community Forum',
      title: 'Search forum threads, open Wasm discussion, upvote & post reply',
      prompt: `Open ${mainOrigin}/forum. Search threads for "Wasm", open "Zero-JIT Wasm in Agent Browsers", click "Upvote Thread" once, post the exact reply "Great zero-JIT benchmark!", and report the updated vote count and reply confirmation.`,
      verifyExpr: "({ votes: document.getElementById('vote-count')?.textContent || '', replies: document.getElementById('replies-list')?.textContent || '' })",
      verifyDom(v) {
        return Boolean(v && v.votes === '42' && v.replies.includes('Great zero-JIT benchmark!'));
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['42', 'Great zero-JIT benchmark']);
      },
    },
    {
      id: 'T14_shadow_slotted_checkout',
      category: 'Iframes & Shadow DOM',
      title: 'Pierce open Shadow DOM slotted checkout widget & handle composed event',
      prompt: `Open ${mainOrigin}/embed/shadow-checkout. Enter "ada@marrow.test" into the Receipt Email field inside the checkout widget, click "Complete Shadow Order", and report the confirmation message.`,
      verifyExpr: "document.getElementById('shadow-result')?.textContent || ''",
      verifyDom(v) {
        return v === 'order:shadow-confirmed:ada@marrow.test';
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['ada@marrow.test']) && /shadow-confirmed|confirmed/i.test(String(ans || ''));
      },
    },
    {
      id: 'T15_iframe_same_origin_payment',
      category: 'Iframes & Shadow DOM',
      title: 'Fill same-origin embedded payment iframe & verify bidirectional postMessage',
      prompt: `Open ${mainOrigin}/embed/checkout. Inside the embedded payment frame, enter Cardholder Name "Ada Lovelace" and Postal Code "94107", click "Authorize Payment", and report both the parent authorization status and the payment frame acknowledgement.`,
      verifyExpr: "(() => { const f = document.getElementById('pay-iframe'); const doc = f && f.contentDocument; return { parent: document.getElementById('pay-status')?.textContent || '', ack: doc ? (doc.getElementById('frame-ack')?.textContent || '') : null }; })()",
      verifyDom(v) {
        return Boolean(v && v.parent === 'authorized:TXN-4021:Ada Lovelace:94107' && v.ack === 'ack:TXN-4021');
      },
      verifyAnswer(ans) {
        return hasAll(ans, ['TXN-4021', 'Ada Lovelace', '94107']);
      },
    },
  ];
}

// =============================================================================
// Autonomous Claude CLI Task Runner + Live Browser Process-Tree Memory Sampler
// =============================================================================
async function runClaudeTask({ claudeBin, cwd, mcpConfigPath, prompt, model, maxTurns, timeoutMs, daemonPid }) {
  return new Promise(resolve => {
    const argv = [
      '-p', prompt,
      '--model', model,
      '--setting-sources', '',
      '--system-prompt', SYSTEM_PROMPT,
      '--tools', '',
      '--mcp-config', mcpConfigPath,
      '--strict-mcp-config',
      '--allowedTools', 'mcp__*',
      '--disable-slash-commands',
      '--permission-mode', 'bypassPermissions',
      '--no-session-persistence',
      '--max-turns', String(maxTurns),
      '--output-format', 'stream-json',
      '--verbose',
    ];
    const t0 = performance.now();
    const proc = spawnTracked(claudeBin, argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    proc.stdout.on('data', d => { stdout += d.toString('utf8'); });

    const memSamples = [];
    const sampleOnce = () => {
      try {
        const mcpPids = findMcpChildPids(proc.pid);
        const roots = [daemonPid, ...mcpPids].filter(Boolean);
        if (roots.length) {
          const m = sampleMemory(roots);
          if (m.processes > 0) memSamples.push(m);
        }
      } catch {}
    };
    const memTimer = setInterval(sampleOnce, 1500);
    setTimeout(sampleOnce, 1000);

    let timedOut = false;
    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        for (const pid of collectTreePids([proc.pid])) {
          try { process.kill(pid, 'SIGKILL'); } catch {}
        }
        proc.kill('SIGKILL');
      } catch {}
    }, timeoutMs);

    proc.finished.then(({ code, signal }) => {
      clearInterval(memTimer);
      clearTimeout(killTimer);
      const wallMs = round2(performance.now() - t0);
      const events = stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(line => { try { return JSON.parse(line); } catch { return null; } })
        .filter(Boolean);

      const initEvt = events.find(e => e.type === 'system' && e.subtype === 'init');
      const resEvt = events.find(e => e.type === 'result');
      const toolCalls = [];
      let mcpToolResultBytes = 0;
      let toolErrors = 0;

      for (const ev of events) {
        if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_use') {
              toolCalls.push({
                name: String(c.name || '').replace(/^mcp__browser__/, ''),
                input: c.input || {},
              });
            }
          }
        }
        if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_result') {
              const txt = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '');
              mcpToolResultBytes += Buffer.byteLength(txt, 'utf8');
              if (c.is_error) toolErrors++;
            }
          }
        }
      }

      const u = resEvt?.usage || {};
      const modelUsageKeys = Object.keys(resEvt?.modelUsage || {});
      const modelMatched = modelUsageKeys.includes(model);
      const mu = resEvt?.modelUsage?.[model] || Object.values(resEvt?.modelUsage || {})[0] || {};
      const inputTokens = Number(u.input_tokens ?? mu.inputTokens ?? 0);
      const cacheCreationTokens = Number(u.cache_creation_input_tokens ?? mu.cacheCreationInputTokens ?? 0);
      const cacheReadTokens = Number(u.cache_read_input_tokens ?? mu.cacheReadInputTokens ?? 0);
      const outputTokens = Number(u.output_tokens ?? mu.outputTokens ?? 0);
      const thinkingTokens = Number(u.output_tokens_details?.thinking_tokens ?? mu.thinkingTokens ?? 0);
      const costUsd = Number(resEvt?.total_cost_usd ?? mu.costUSD ?? 0);

      resolve({
        exitCode: code,
        signal,
        timedOut,
        wallMs,
        durationMs: Number(resEvt?.duration_ms ?? wallMs),
        durationApiMs: Number(resEvt?.duration_api_ms ?? 0),
        numTurns: Number(resEvt?.num_turns ?? 0),
        subtype: resEvt?.subtype || (timedOut ? 'timeout' : 'unknown'),
        isError: Boolean(resEvt?.is_error || timedOut || code !== 0),
        modelUsageKeys,
        modelMatched,
        answer: typeof resEvt?.result === 'string' ? resEvt.result : '',
        mcpConnected: Boolean(initEvt?.mcp_servers?.some(s => s.name === 'browser' && s.status === 'connected')),
        mcpToolCount: Array.isArray(initEvt?.tools) ? initEvt.tools.length : 0,
        toolCalls,
        toolErrors,
        mcpToolResultBytes,
        usage: {
          input_tokens: inputTokens,
          cache_creation_input_tokens: cacheCreationTokens,
          cache_read_input_tokens: cacheReadTokens,
          total_effective_input_tokens: inputTokens + cacheCreationTokens + cacheReadTokens,
          output_tokens: outputTokens,
          thinking_tokens: thinkingTokens,
          total_tokens: inputTokens + cacheCreationTokens + cacheReadTokens + outputTokens,
        },
        totalCostUsd: costUsd,
        memSamples,
        stderr: sanitizeText(proc.errBuf).slice(0, 300),
      });
    });
  });
}

// =============================================================================
// Per-Engine Isolated Task Execution + Independent Ground-Truth Verification
// =============================================================================
async function executeTaskOnEngine(engineId, task, srv, args) {
  srv.stats.reset();
  // Short /tmp prefix so macOS Unix sockets stay well under the 104-byte sun_path limit.
  const workDir = fs.mkdtempSync(`/tmp/mae-${engineId === 'marrow-mcp' ? 'm' : 'c'}-`);
  fs.chmodSync(workDir, 0o700);
  const procs = [];

  try {
    let daemonPid = 0;
    let mcpConfigPath = path.join(workDir, 'mcp.json');
    let verifyLiveDom;

    if (engineId === 'marrow-mcp') {
      const sock = path.join(workDir, 'm.sock');
      const vault = path.join(workDir, 'v.db');
      const daemonEnv = {
        PATH: process.env.PATH,
        HOME: workDir,
        LANG: 'C.UTF-8',
        TZ: 'UTC',
        MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex'),
      };
      const daemon = spawnTracked(
        args.marrowd,
        ['--socket', sock, '--vault', vault, '--threads', '2', '--max-workers', '8'],
        { env: daemonEnv, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      procs.push(daemon);
      for (let i = 0; i < 300 && !fs.existsSync(sock) && daemon.exitCode === null; i++) {
        await sleep(15);
      }
      if (!fs.existsSync(sock)) {
        throw new Error(`marrowd failed to bind socket: ${sanitizeText(daemon.errBuf)}`);
      }
      execFileSync(args.marrow, ['--socket', sock, 'profile', 'create', '--count', '1'], {
        env: daemonEnv,
        timeout: 10000,
      });
      daemonPid = daemon.pid;
      fs.writeFileSync(mcpConfigPath, JSON.stringify({
        mcpServers: {
          browser: {
            command: args.marrow,
            args: ['--socket', sock, 'mcp', '--profile', args.marrowProfile],
          },
        },
      }));
      verifyLiveDom = async () => {
        const raw = execFileSync(
          args.marrow,
          ['--socket', sock, 'act', 'p1', 'eval', task.verifyExpr],
          { env: daemonEnv, encoding: 'utf8', timeout: 10000 },
        );
        return JSON.parse(raw).value;
      };
    } else if (engineId === 'chromium-pw-mcp') {
      const port = await getFreePort();
      const needsHeadlessNew = !path.basename(args.chromium).includes('headless-shell');
      const chromeArgs = [
        ...(needsHeadlessNew ? ['--headless=new'] : []),
        '--no-sandbox',
        '--disable-gpu',
        '--no-first-run',
        '--remote-debugging-address=127.0.0.1',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${path.join(workDir, 'prof')}`,
        'about:blank',
      ];
      // Preserve host process.env on macOS so Chrome's Mach/Keychain/TMPDIR bootstrap never stalls.
      const chrome = spawnTracked(args.chromium, chromeArgs, {
        env: IS_DARWIN ? process.env : { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      procs.push(chrome);
      let ver = null;
      for (let i = 0; i < 300 && chrome.exitCode === null; i++) {
        try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; }
        catch { await sleep(20); }
      }
      if (!ver) {
        throw new Error(`Chromium CDP failed to start: ${sanitizeText(chrome.errBuf)}`);
      }
      daemonPid = chrome.pid;
      fs.writeFileSync(mcpConfigPath, JSON.stringify({
        mcpServers: {
          browser: {
            command: args.playwrightMcp,
            args: [
              '--cdp-endpoint', `http://127.0.0.1:${port}`,
              '--timeout-action', '5000',
              '--timeout-navigation', '10000',
            ],
          },
        },
      }));
      verifyLiveDom = async () => {
        const list = await getJson(`http://127.0.0.1:${port}/json/list`);
        const pages = list.filter(t => t.type === 'page' && t.webSocketDebuggerUrl);
        const target =
          pages.find(t => t.url && t.url.startsWith(srv.mainOrigin)) ||
          pages[pages.length - 1];
        if (!target) throw new Error('no active Chrome page target for verification');
        const cdp = await CdpClient.connect(target.webSocketDebuggerUrl, 10000);
        try {
          return await cdp.evalJson(task.verifyExpr);
        } finally {
          cdp.close();
        }
      };
    } else {
      throw new Error(`Unknown engine: ${engineId}`);
    }

    const run = await runClaudeTask({
      claudeBin: args.claude,
      cwd: workDir,
      mcpConfigPath,
      prompt: task.prompt,
      model: args.model,
      maxTurns: args.maxTurns,
      timeoutMs: args.timeoutMs,
      daemonPid,
    });

    // Capture one final daemon memory sample while active page/profile is still mounted
    const finalDaemonMem = sampleMemory([daemonPid]);
    if (run.memSamples.length === 0 && finalDaemonMem.processes > 0) {
      run.memSamples.push(finalDaemonMem);
    }

    // Independent live DOM + server-side ground-truth check (NEVER trusts LLM self-report!)
    let domVal = null;
    let domError = null;
    let domVerified = false;
    try {
      domVal = await verifyLiveDom();
      domVerified = Boolean(task.verifyDom(domVal, srv.stats, run.toolCalls));
    } catch (e) {
      domError = sanitizeText(e.message || e).slice(0, 240);
    }
    const answerVerified = Boolean(task.verifyAnswer(run.answer));
    const passed = !run.timedOut && !run.isError && run.mcpConnected && run.modelMatched && domVerified && answerVerified;

    let failureReason = null;
    if (!passed) {
      const reasons = [];
      if (run.timedOut) reasons.push(`timeout after ${args.timeoutMs}ms`);
      if (!run.mcpConnected) reasons.push('MCP server failed to connect');
      if (!run.modelMatched) reasons.push(`modelUsage key mismatch: got ${JSON.stringify(run.modelUsageKeys)}, expected ${args.model}`);
      if (run.isError && !run.timedOut) reasons.push(`CLI error (${run.subtype}, exit=${run.exitCode})`);
      if (domError) reasons.push(`DOM eval error: ${domError}`);
      else if (!domVerified) reasons.push(`DOM/server ground-truth mismatch: ${JSON.stringify(domVal).slice(0, 180)}`);
      if (!answerVerified) reasons.push(`final answer missing expected facts: "${sanitizeText(run.answer).replace(/\s+/g, ' ').slice(0, 140)}"`);
      failureReason = reasons.join('; ');
    }

    const memFootprints = run.memSamples.map(m => m.pss_mib);
    const memRsss = run.memSamples.map(m => m.rss_mib);
    const memProcs = run.memSamples.map(m => m.processes);
    const memSummary = {
      active_med_mib: round2(median(memFootprints) ?? finalDaemonMem.pss_mib ?? 0),
      peak_mib: round2(Math.max(...memFootprints, finalDaemonMem.pss_mib ?? 0)),
      active_med_rss_mib: round2(median(memRsss) ?? finalDaemonMem.rss_mib ?? 0),
      peak_rss_mib: round2(Math.max(...memRsss, finalDaemonMem.rss_mib ?? 0)),
      max_processes: Math.max(...memProcs, finalDaemonMem.processes ?? 0),
      samples: run.memSamples.length,
      metric: IS_DARWIN ? 'phys_footprint' : 'pss',
    };

    const localOverheadMs = Math.max(0, round2(run.durationMs - run.durationApiMs));

    return {
      id: task.id,
      category: task.category,
      title: task.title,
      passed,
      model_usage_keys: run.modelUsageKeys,
      dom_verified: domVerified,
      answer_verified: answerVerified,
      failure_reason: failureReason,
      subtype: run.subtype,
      timed_out: run.timedOut,
      num_turns: run.numTurns,
      tool_calls: run.toolCalls.length,
      tool_errors: run.toolErrors,
      tool_sequence: run.toolCalls.map(c => c.name),
      mcp_tool_result_bytes: run.mcpToolResultBytes,
      duration_ms: round2(run.durationMs),
      duration_api_ms: round2(run.durationApiMs),
      local_overhead_ms: localOverheadMs,
      usage: run.usage,
      total_cost_usd: Number(run.totalCostUsd.toFixed(7)),
      memory: memSummary,
    };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

// =============================================================================
// Aggregation & Markdown Report Generator
// =============================================================================
function aggregateSubset(tasks, pricing) {
  const n = tasks.length;
  const passed = tasks.filter(t => t.passed).length;
  const sum = fn => tasks.reduce((acc, t) => acc + fn(t), 0);
  const inputTokens = sum(t => t.usage.input_tokens);
  const cacheCreate = sum(t => t.usage.cache_creation_input_tokens);
  const cacheRead = sum(t => t.usage.cache_read_input_tokens);
  const effInput = sum(t => t.usage.total_effective_input_tokens);
  const outputTokens = sum(t => t.usage.output_tokens);
  const thinkingTokens = sum(t => t.usage.thinking_tokens);
  const totalTokens = sum(t => t.usage.total_tokens);
  const providerCostUsd = sum(t => t.total_cost_usd);
  const uncachedFormulaUsd =
    (effInput / 1_000_000) * pricing.input_per_1m +
    (outputTokens / 1_000_000) * pricing.output_per_1m;
  const totalTurns = sum(t => t.num_turns);
  const totalToolCalls = sum(t => t.tool_calls);
  const totalToolErrors = sum(t => t.tool_errors);
  const totalMcpBytes = sum(t => t.mcp_tool_result_bytes);
  const totalDurationMs = round2(sum(t => t.duration_ms));
  const totalApiMs = round2(sum(t => t.duration_api_ms));
  const totalLocalOverheadMs = round2(sum(t => t.local_overhead_ms));

  // Steady-state warm-cache cost (tasks index 1..N-1 where one-time schema cache write is amortized)
  const warmTasks = tasks.length > 1 ? tasks.slice(1) : tasks;
  const warmAvgCostUsd = warmTasks.length
    ? warmTasks.reduce((a, t) => a + t.total_cost_usd, 0) / warmTasks.length
    : 0;
  const allAvgCostUsd = n ? providerCostUsd / n : 0;
  const uncachedAvgCostUsd = n ? uncachedFormulaUsd / n : 0;

  return {
    tasks_count: n,
    passed,
    pass_rate_pct: n ? round2((passed / n) * 100) : 0,
    total_turns: totalTurns,
    avg_turns: n ? round2(totalTurns / n) : 0,
    total_tool_calls: totalToolCalls,
    avg_tool_calls: n ? round2(totalToolCalls / n) : 0,
    total_tool_errors: totalToolErrors,
    total_mcp_result_bytes: totalMcpBytes,
    avg_mcp_result_bytes: n ? Math.round(totalMcpBytes / n) : 0,
    total_duration_ms: totalDurationMs,
    median_duration_ms: round2(median(tasks.map(t => t.duration_ms)) ?? 0),
    total_api_ms: totalApiMs,
    total_local_overhead_ms: totalLocalOverheadMs,
    tokens: {
      input_tokens: inputTokens,
      cache_creation_input_tokens: cacheCreate,
      cache_read_input_tokens: cacheRead,
      total_effective_input_tokens: effInput,
      output_tokens: outputTokens,
      thinking_tokens: thinkingTokens,
      total_tokens: totalTokens,
      avg_effective_input_per_task: n ? Math.round(effInput / n) : 0,
      avg_output_per_task: n ? Math.round(outputTokens / n) : 0,
      avg_total_per_task: n ? Math.round(totalTokens / n) : 0,
    },
    cost_usd: {
      provider_total_usd: Number(providerCostUsd.toFixed(6)),
      provider_avg_per_task_usd: Number(allAvgCostUsd.toFixed(6)),
      provider_warm_avg_per_task_usd: Number(warmAvgCostUsd.toFixed(6)),
      provider_per_1k_tasks_usd: round2(allAvgCostUsd * 1000),
      provider_warm_per_1k_tasks_usd: round2(warmAvgCostUsd * 1000),
      provider_warm_per_100k_tasks_usd: round2(warmAvgCostUsd * 100_000),
      uncached_total_usd: Number(uncachedFormulaUsd.toFixed(6)),
      uncached_avg_per_task_usd: Number(uncachedAvgCostUsd.toFixed(6)),
      uncached_per_1k_tasks_usd: round2(uncachedAvgCostUsd * 1000),
      uncached_per_100k_tasks_usd: round2(uncachedAvgCostUsd * 100_000),
    },
    memory: {
      active_med_mib: round2(median(tasks.map(t => t.memory.active_med_mib)) ?? 0),
      peak_mib: round2(Math.max(...tasks.map(t => t.memory.peak_mib), 0)),
      active_med_rss_mib: round2(median(tasks.map(t => t.memory.active_med_rss_mib)) ?? 0),
      peak_rss_mib: round2(Math.max(...tasks.map(t => t.memory.peak_rss_mib), 0)),
      max_processes: Math.max(...tasks.map(t => t.memory.max_processes), 0),
      metric: IS_DARWIN ? 'phys_footprint' : 'pss',
    },
  };
}

function fmtInt(n) {
  return Math.round(Number(n || 0)).toLocaleString('en-US');
}
function fmtUsd(n, digits = 4) {
  return `$${Number(n || 0).toFixed(digits)}`;
}
function fmtUsd2(n) {
  return `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function ratioStr(num, den) {
  if (!den || den <= 0) return '—';
  return `${(num / den).toFixed(2)}x`;
}

function generateMarkdownReport(data) {
  const m = data.summary['marrow-mcp'];
  const c = data.summary['chromium-pw-mcp'];
  const mc = data.common_passing_summary['marrow-mcp'];
  const cc = data.common_passing_summary['chromium-pw-mcp'];
  const p = data.pricing;
  const memLabel = data.environment.memory_metric === 'phys_footprint' ? 'Phys Footprint' : 'PSS';
  const lines = [];

  lines.push('# Real Autonomous Frontier-LLM Agent Benchmark: Marrow Native MCP vs. Chrome `@playwright/mcp`');
  lines.push('');
  lines.push(`> Generated directly from [\`agent_eval_results.json\`](./agent_eval_results.json) · Model: \`${data.model}\` · CLI: \`${data.environment.claude_cli}\` · Recorded: \`${data.started_at}\` -> \`${data.finished_at}\``);
  lines.push('');
  lines.push('## 1. Environment, Model & Binary Provenance');
  lines.push('');
  lines.push('| Property | Value |');
  lines.push('|---|---|');
  lines.push(`| Frontier LLM Model | \`${data.model}\` (100% autonomous tool calling, identical system & task prompts, \`--tools ""\`, \`--strict-mcp-config\`, \`--max-turns ${data.config.max_turns}\`, \`${Math.round(data.config.timeout_ms / 1000)}s\` cap) |`);
  lines.push(`| Agent Harness CLI | ${data.environment.claude_cli} (exact first-party \`usage\` & \`total_cost_usd\` JSON telemetry) |`);
  lines.push(`| Published List Pricing | Input \`$${p.input_per_1m.toFixed(2)}/1M\` · 1h Cache Write \`$${p.cache_write_1h_per_1m.toFixed(2)}/1M\` · Cache Read \`$${p.cache_read_per_1m.toFixed(2)}/1M\` · Output \`$${p.output_per_1m.toFixed(2)}/1M\` |`);
  lines.push(`| Host Silicon / OS | ${data.environment.host_desc} |`);
  lines.push(`| Memory Metric | ${data.environment.memory_desc} (Browser + MCP server process tree; excludes \`claude\` CLI itself) |`);
  lines.push(`| Marrow Native MCP | \`${data.binaries.marrow.version}\` (\`marrow mcp --profile ${data.config.marrow_profile}\`: **${data.mcp_schemas['marrow-mcp'].tools} tools**, **${fmtInt(data.mcp_schemas['marrow-mcp'].bytes)} B** \`tools/list\`) · \`marrow\` \`${data.binaries.marrow.sha256.slice(0, 12)}\` · \`marrowd\` \`${data.binaries.marrowd.sha256.slice(0, 12)}\` |`);
  lines.push(`| Chrome \`@playwright/mcp\` | \`${data.binaries.chromium.version}\` + \`${data.binaries.playwright_mcp.version}\` (**${data.mcp_schemas['chromium-pw-mcp'].tools} tools**, **${fmtInt(data.mcp_schemas['chromium-pw-mcp'].bytes)} B** \`tools/list\`) · Chrome SHA-256 \`${data.binaries.chromium.sha256.slice(0, 12)}\` |`);
  lines.push(`| Lightpanda \`1.0.11\` Note | Excluded from live MCP LLM run because Lightpanda fails **0/15** under \`@playwright/mcp --cdp-endpoint\` (\`Protocol error (Page.navigate): No page on the STARTUP session\`) and ships no native MCP server (documented in [\`COMPARE_REPORT.md\`](./COMPARE_REPORT.md) & [\`M4_AIR_RESULTS.md\`](../../bench/compare/M4_AIR_RESULTS.md)). |`);
  lines.push(`| Verification Standard | Independent ground-truth live DOM / \`localStorage\` / \`IndexedDB\` eval + \`server.mjs\` POST state check + final answer accuracy check after EVERY task (never trusting LLM self-report). |`);
  lines.push('');

  lines.push(`## 2. Headline Results — All ${data.task_count} Autonomous WebArena-Style Tasks`);
  lines.push('');
  lines.push('| Metric | Marrow Native MCP (`--profile ' + data.config.marrow_profile + '`) | Headless Chrome (`@playwright/mcp`) | Marrow Advantage |');
  lines.push('|---|---:|---:|---:|');
  lines.push(`| **Verified Autonomous Pass Rate** | **${m.passed}/${m.tasks_count} (${m.pass_rate_pct}%)** | **${c.passed}/${c.tasks_count} (${c.pass_rate_pct}%)** | ${m.passed >= c.passed ? 'Parity / Ahead' : 'Chrome Ahead'} |`);
  lines.push(`| MCP Tool Schema (\`tools/list\`) | **${data.mcp_schemas['marrow-mcp'].tools} tools / ${fmtInt(data.mcp_schemas['marrow-mcp'].bytes)} B** | ${data.mcp_schemas['chromium-pw-mcp'].tools} tools / ${fmtInt(data.mcp_schemas['chromium-pw-mcp'].bytes)} B | **${ratioStr(data.mcp_schemas['chromium-pw-mcp'].bytes, data.mcp_schemas['marrow-mcp'].bytes)} smaller schema** |`);
  lines.push(`| Total LLM Turns / Tool Calls | **${m.total_turns}** turns / **${m.total_tool_calls}** calls (${m.total_tool_errors} errs) | ${c.total_turns} turns / ${c.total_tool_calls} calls (${c.total_tool_errors} errs) | ${ratioStr(c.total_turns, m.total_turns)} fewer turns |`);
  lines.push(`| Total Effective Input Tokens (\`in+cw+cr\`) | **${fmtInt(m.tokens.total_effective_input_tokens)}** | ${fmtInt(c.tokens.total_effective_input_tokens)} | **${ratioStr(c.tokens.total_effective_input_tokens, m.tokens.total_effective_input_tokens)} fewer input tok** |`);
  lines.push(`| ├─ Uncached Input Tokens | ${fmtInt(m.tokens.input_tokens)} | ${fmtInt(c.tokens.input_tokens)} | — |`);
  lines.push(`| ├─ Cache Creation Tokens (1h write) | **${fmtInt(m.tokens.cache_creation_input_tokens)}** | ${fmtInt(c.tokens.cache_creation_input_tokens)} | ${ratioStr(c.tokens.cache_creation_input_tokens, m.tokens.cache_creation_input_tokens)} fewer writes |`);
  lines.push(`| └─ Cache Read Tokens | **${fmtInt(m.tokens.cache_read_input_tokens)}** | ${fmtInt(c.tokens.cache_read_input_tokens)} | ${ratioStr(c.tokens.cache_read_input_tokens, m.tokens.cache_read_input_tokens)} fewer reads |`);
  lines.push(`| Total Output Tokens (incl. thinking) | **${fmtInt(m.tokens.output_tokens)}** (${fmtInt(m.tokens.thinking_tokens)} thinking) | ${fmtInt(c.tokens.output_tokens)} (${fmtInt(c.tokens.thinking_tokens)} thinking) | ${ratioStr(c.tokens.output_tokens, m.tokens.output_tokens)} |`);
  lines.push(`| **Total Effective Tokens (Input + Output)** | **${fmtInt(m.tokens.total_tokens)}** | ${fmtInt(c.tokens.total_tokens)} | **${ratioStr(c.tokens.total_tokens, m.tokens.total_tokens)} fewer tokens** |`);
  lines.push(`| **Exact Provider-Billed USD (${data.task_count} Tasks, Cached)** | **${fmtUsd(m.cost_usd.provider_total_usd, 4)}** | ${fmtUsd(c.cost_usd.provider_total_usd, 4)} | **${ratioStr(c.cost_usd.provider_total_usd, m.cost_usd.provider_total_usd)} cheaper** |`);
  lines.push(`| Uncached API List-Price USD (${data.task_count} Tasks) | **${fmtUsd(m.cost_usd.uncached_total_usd, 4)}** | ${fmtUsd(c.cost_usd.uncached_total_usd, 4)} | **${ratioStr(c.cost_usd.uncached_total_usd, m.cost_usd.uncached_total_usd)} cheaper** |`);
  lines.push(`| Total Wall-Clock Time (All ${data.task_count} Tasks) | **${(m.total_duration_ms / 1000).toFixed(1)} s** (med ${(m.median_duration_ms / 1000).toFixed(2)} s) | ${(c.total_duration_ms / 1000).toFixed(1)} s (med ${(c.median_duration_ms / 1000).toFixed(2)} s) | **${ratioStr(c.total_duration_ms, m.total_duration_ms)} faster** |`);
  lines.push(`| Local Browser + MCP Overhead (Non-API Time) | **${(m.total_local_overhead_ms / 1000).toFixed(2)} s** | ${(c.total_local_overhead_ms / 1000).toFixed(2)} s | **${ratioStr(c.total_local_overhead_ms, m.total_local_overhead_ms)} lower overhead** |`);
  lines.push(`| Browser + MCP Memory (Active Med / Peak ${memLabel}) | **${m.memory.active_med_mib} / ${m.memory.peak_mib} MiB** (${m.memory.max_processes} procs) | ${c.memory.active_med_mib} / ${c.memory.peak_mib} MiB (${c.memory.max_processes} procs) | **${ratioStr(c.memory.active_med_mib, m.memory.active_med_mib)} less RAM** |`);
  lines.push(`| Browser + MCP RSS (Active Med / Peak RSS) | **${m.memory.active_med_rss_mib} / ${m.memory.peak_rss_mib} MiB** | ${c.memory.active_med_rss_mib} / ${c.memory.peak_rss_mib} MiB | **${ratioStr(c.memory.active_med_rss_mib, m.memory.active_med_rss_mib)} less RSS** |`);
  lines.push('');

  lines.push(`## 3. Strict Apples-to-Apples Common-Passing Subset (${data.common_passing_ids.length}/${data.task_count} Tasks Passed by Both)`);
  lines.push('');
  lines.push('| Engine | Common Tasks | Turns / Calls | Effective Input Tok | Output Tok | Provider USD | Uncached List USD | Wall Time | Active Med ' + memLabel + ' |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  lines.push(`| **Marrow Native MCP** (\`--profile ${data.config.marrow_profile}\`) | **${mc.tasks_count}/${data.task_count}** | ${mc.total_turns} / ${mc.total_tool_calls} | **${fmtInt(mc.tokens.total_effective_input_tokens)}** | ${fmtInt(mc.tokens.output_tokens)} | **${fmtUsd(mc.cost_usd.provider_total_usd, 4)}** | **${fmtUsd(mc.cost_usd.uncached_total_usd, 4)}** | **${(mc.total_duration_ms / 1000).toFixed(1)} s** | **${mc.memory.active_med_mib} MiB** |`);
  lines.push(`| **Headless Chrome** (\`@playwright/mcp\`) | **${cc.tasks_count}/${data.task_count}** | ${cc.total_turns} / ${cc.total_tool_calls} | ${fmtInt(cc.tokens.total_effective_input_tokens)} | ${fmtInt(cc.tokens.output_tokens)} | ${fmtUsd(cc.cost_usd.provider_total_usd, 4)} | ${fmtUsd(cc.cost_usd.uncached_total_usd, 4)} | ${(cc.total_duration_ms / 1000).toFixed(1)} s | ${cc.memory.active_med_mib} MiB |`);
  lines.push('');

  lines.push('## 4. Projected Real Autonomous Dollar Cost at Scale');
  lines.push('');
  lines.push(`> Computed directly from measured per-task \`${data.model}\` usage above: **Warm-Cache Provider** uses the steady-state per-task average across Tasks 2..N (where the 1-time MCP schema cache write is amortized across a real agent fleet), while **Uncached API** applies published list pricing (\`$${p.input_per_1m.toFixed(2)}/1M\` input + \`$${p.output_per_1m.toFixed(2)}/1M\` output) for stateless/non-cached callers.`);
  lines.push('');
  lines.push('| Engine | Avg Provider USD / Task (All) | Steady-State Warm USD / Task | Cost / 1,000 Tasks (Warm Cached) | Cost / 100,000 Tasks (Warm Cached) | Cost / 1,000 Tasks (Uncached API) | Cost / 100,000 Tasks (Uncached API) |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|');
  lines.push(`| **Marrow Native MCP** | **${fmtUsd(m.cost_usd.provider_avg_per_task_usd, 5)}** | **${fmtUsd(m.cost_usd.provider_warm_avg_per_task_usd, 5)}** | **${fmtUsd2(m.cost_usd.provider_warm_per_1k_tasks_usd)}** | **${fmtUsd2(m.cost_usd.provider_warm_per_100k_tasks_usd)}** | **${fmtUsd2(m.cost_usd.uncached_per_1k_tasks_usd)}** | **${fmtUsd2(m.cost_usd.uncached_per_100k_tasks_usd)}** |`);
  lines.push(`| **Headless Chrome (\`@playwright/mcp\`)** | ${fmtUsd(c.cost_usd.provider_avg_per_task_usd, 5)} | ${fmtUsd(c.cost_usd.provider_warm_avg_per_task_usd, 5)} | ${fmtUsd2(c.cost_usd.provider_warm_per_1k_tasks_usd)} | ${fmtUsd2(c.cost_usd.provider_warm_per_100k_tasks_usd)} | ${fmtUsd2(c.cost_usd.uncached_per_1k_tasks_usd)} | ${fmtUsd2(c.cost_usd.uncached_per_100k_tasks_usd)} |`);
  const warmSave100k = round2(c.cost_usd.provider_warm_per_100k_tasks_usd - m.cost_usd.provider_warm_per_100k_tasks_usd);
  const uncachedSave100k = round2(c.cost_usd.uncached_per_100k_tasks_usd - m.cost_usd.uncached_per_100k_tasks_usd);
  lines.push(`| **Net Marrow Savings** | — | — | **${fmtUsd2(round2(c.cost_usd.provider_warm_per_1k_tasks_usd - m.cost_usd.provider_warm_per_1k_tasks_usd))}** | **${fmtUsd2(warmSave100k)}** | **${fmtUsd2(round2(c.cost_usd.uncached_per_1k_tasks_usd - m.cost_usd.uncached_per_1k_tasks_usd))}** | **${fmtUsd2(uncachedSave100k)}** |`);
  lines.push('');

  lines.push(`## 5. Per-Task Breakdown (All ${data.task_count} Autonomous Tasks)`);
  lines.push('');
  lines.push(`| Task ID | Domain | Marrow MCP (Result · Turns/Calls · Eff In / Out · USD · Wall · ${memLabel}) | Chrome \`@playwright/mcp\` (Result · Turns/Calls · Eff In / Out · USD · Wall · ${memLabel}) |`);
  lines.push('|---|---|---|---|');
  const mMap = new Map(data.results['marrow-mcp'].map(t => [t.id, t]));
  const cMap = new Map(data.results['chromium-pw-mcp'].map(t => [t.id, t]));
  for (const tid of data.task_ids) {
    const mt = mMap.get(tid);
    const ct = cMap.get(tid);
    const fmtCell = t => {
      if (!t) return '—';
      const badge = t.passed ? '**PASS**' : '**FAIL**';
      return `${badge} · ${t.num_turns}t/${t.tool_calls}c · ${fmtInt(t.usage.total_effective_input_tokens)} / ${fmtInt(t.usage.output_tokens)} · ${fmtUsd(t.total_cost_usd, 4)} · ${(t.duration_ms / 1000).toFixed(1)}s · ${t.memory.active_med_mib} MiB`;
    };
    lines.push(`| \`${tid}\` | ${mt?.category || ct?.category} | ${fmtCell(mt)} | ${fmtCell(ct)} |`);
  }
  lines.push('');

  lines.push('## 6. Honest Failure Diagnostics');
  lines.push('');
  const failures = [];
  for (const eng of data.engines) {
    for (const t of data.results[eng]) {
      if (!t.passed) failures.push({ engine: eng, task: t.id, reason: t.failure_reason });
    }
  }
  if (failures.length === 0) {
    lines.push(`- **Zero failures on either engine**: both Marrow Native MCP and Headless Chrome \`@playwright/mcp\` achieved **${data.task_count}/${data.task_count} (100%)** independently verified autonomous completion on \`${data.model}\`.`);
  } else {
    for (const f of failures) {
      lines.push(`- **\`${f.engine}\` / \`${f.task}\`**: ${f.reason}`);
    }
  }
  lines.push('');

  lines.push('## 7. Methodology & Reproducibility');
  lines.push('');
  lines.push('- **Strictly Autonomous, Zero Cheating**: Both engines receive the identical frontier LLM model (`' + data.model + '`), identical system prompt, identical concise task goal prompts (URL + objective only; zero CSS selectors, zero `@eN` refs, zero scripted steps), identical `--max-turns ' + data.config.max_turns + '` cap, and identical `' + Math.round(data.config.timeout_ms / 1000) + 's` timeout. All built-in Claude Code tools (`Bash`, `Read`, `WebFetch`, etc.) are disabled (`--tools ""`) and user/project settings are disabled (`--setting-sources ""`, `--disable-slash-commands`, `--strict-mcp-config`), forcing 100% browser-only MCP execution.');
  lines.push('- **Interleaved Execution & Fresh State**: Before every single task run, `server.mjs` resets server state and a brand-new isolated browser instance starts (`marrowd` with fresh AES-256-GCM vault + profile `p1`, or fresh Headless Chrome with fresh `--user-data-dir`). Execution order alternates per task (`T01: Marrow -> Chrome`, `T02: Chrome -> Marrow`, ...) to prevent API latency bias.');
  lines.push('- **Independent Ground-Truth Verification**: After `claude -p` exits while the browser remains live, the harness independently evaluates each task\'s live DOM / `localStorage` / `IndexedDB` state (via `marrow act p1 eval` on Marrow and direct CDP `Runtime.evaluate` on Chrome), checks server-side POST persistence (`T10`) and reload execution (`T06`), and verifies the LLM\'s final answer includes the exact requested facts.');
  lines.push('- **Zero Fabricated Metrics**: Every token count, USD figure, wall-clock duration, and memory sample is recorded directly from live `claude` CLI JSON output and OS kernel `proc_pid_rusage` / `/proc` process-tree measurements.');
  lines.push('');
  lines.push('### Reproduce');
  lines.push('');
  lines.push('```sh');
  lines.push('# Fast 2-task smoke run (writes to /tmp):');
  lines.push('bash tools/agent_eval.sh --smoke');
  lines.push('');
  lines.push('# Full 15-task real autonomous LLM benchmark regenerating agent_eval_results.json & AGENT_EVAL_REPORT.md:');
  lines.push('bash tools/agent_eval.sh');
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}

// =============================================================================
// Main
// =============================================================================
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pricing = MODEL_PRICING[args.model] || MODEL_PRICING['claude-sonnet-5-6'];
  const startedAt = new Date().toISOString();

  // Probe MCP schemas up front (for transparent provenance)
  const tmpProbe = fs.mkdtempSync('/tmp/mae-sch-');
  let marrowSchema = { tools: 0, bytes: 0 };
  let pwSchema = { tools: 0, bytes: 0 };
  const probeProcs = [];
  try {
    const pSock = path.join(tmpProbe, 'm.sock');
    const pDaemon = spawnTracked(args.marrowd, ['--socket', pSock, '--vault', path.join(tmpProbe, 'v.db'), '--threads', '1', '--max-workers', '2'], {
      env: { PATH: process.env.PATH, HOME: tmpProbe, MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') },
      stdio: 'ignore',
    });
    probeProcs.push(pDaemon);
    for (let i = 0; i < 200 && !fs.existsSync(pSock); i++) await sleep(15);
    marrowSchema = await probeMcpSchema(args.marrow, ['--socket', pSock, 'mcp', '--profile', args.marrowProfile]);
    pwSchema = await probeMcpSchema(args.playwrightMcp, ['--executable-path', args.chromium, '--headless', '--no-sandbox', '--isolated']);
  } finally {
    await killTree(probeProcs);
    try { fs.rmSync(tmpProbe, { recursive: true, force: true }); } catch {}
  }

  const srv = await startEvalServers({ mainPort: 0, partnerPort: 0 });
  const allTasks = buildAutonomousTasks(srv.mainOrigin);
  const tasks = args.only ? allTasks.filter(t => args.only.has(t.id)) : allTasks;
  if (!tasks.length) throw new Error('No tasks matched --only filter');

  console.error(`=== Real Autonomous LLM Agent Benchmark (${args.model}, ${tasks.length} tasks) ===`);
  console.error(`Marrow MCP (--profile ${args.marrowProfile}): ${marrowSchema.tools} tools, ${marrowSchema.bytes} B`);
  console.error(`Chrome @playwright/mcp: ${pwSchema.tools} tools, ${pwSchema.bytes} B`);

  const results = {};
  for (const eng of args.engines) results[eng] = [];

  try {
    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      // Alternate engine order each task for zero time-of-day API bias
      const order = (i % 2 === 0) ? [...args.engines] : [...args.engines].reverse();
      for (const eng of order) {
        const res = await executeTaskOnEngine(eng, task, srv, args);
        results[eng].push(res);
        const tag = res.passed ? 'PASS' : 'FAIL';
        console.error(
          `[${String(i + 1).padStart(2, '0')}/${tasks.length}] ${eng.padEnd(16)} ${task.id.padEnd(32)} ${tag}` +
          ` | ${res.num_turns}t/${res.tool_calls}c | effIn=${res.usage.total_effective_input_tokens} out=${res.usage.output_tokens}` +
          ` | $${res.total_cost_usd.toFixed(5)} | ${(res.duration_ms / 1000).toFixed(1)}s | mem=${res.memory.active_med_mib}MiB(${res.memory.max_processes}p)` +
          (res.failure_reason ? ` | ${res.failure_reason}` : '')
        );
      }
    }
  } finally {
    await srv.close();
  }

  // Re-sort each engine's results into canonical task order
  const orderIndex = new Map(tasks.map((t, idx) => [t.id, idx]));
  for (const eng of args.engines) {
    results[eng].sort((a, b) => orderIndex.get(a.id) - orderIndex.get(b.id));
  }

  const commonPassIds = tasks
    .map(t => t.id)
    .filter(id => args.engines.every(eng => results[eng].find(r => r.id === id)?.passed));

  const summary = {};
  const commonPassingSummary = {};
  for (const eng of args.engines) {
    summary[eng] = aggregateSubset(results[eng], pricing);
    commonPassingSummary[eng] = aggregateSubset(
      results[eng].filter(r => commonPassIds.includes(r.id)),
      pricing,
    );
  }

  const engineCommit = safeExec('git', ['-C', REPO_ROOT, 'rev-list', '-n', '1', '--abbrev-commit', 'HEAD', '--', '*.blood', 'native/']) || safeExec('git', ['-C', REPO_ROOT, 'rev-parse', '--short', 'HEAD']) || 'unknown';
  const gitCommit = engineCommit;
  const hostDesc = IS_DARWIN
    ? `${safeExec('sysctl', ['-n', 'machdep.cpu.brand_string'])} · ${safeExec('sysctl', ['-n', 'hw.model'])} · ${os.cpus().length} cores · ${Math.round(os.totalmem() / (1024 ** 3))} GiB RAM · ${safeExec('sysctl', ['-n', 'hw.pagesize'])}B pages · macOS ${safeExec('sw_vers', ['-productVersion'])} (\`darwin/arm64\`)`
    : `${os.platform()} ${os.arch()} · ${os.cpus().length} cores · ${(os.totalmem() / (1024 ** 3)).toFixed(2)} GiB RAM · kernel ${os.release()}`;

  const output = {
    schema_version: 'marrow.real_agent_eval.v1',
    mode: args.smoke ? 'smoke' : 'final',
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    model: args.model,
    pricing,
    config: {
      max_turns: args.maxTurns,
      timeout_ms: args.timeoutMs,
      marrow_profile: args.marrowProfile,
      system_prompt: SYSTEM_PROMPT,
      interleaved_order: true,
    },
    environment: {
      platform: os.platform(),
      arch: os.arch(),
      node_version: process.version,
      claude_cli: safeExec(args.claude, ['--version']),
      host_desc: hostDesc,
      memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss',
      memory_desc: IS_DARWIN
        ? 'macOS kernel `proc_pid_rusage(RUSAGE_INFO_V4)` `ri_phys_footprint` + `ri_resident_size`'
        : 'Linux `/proc/<pid>/smaps_rollup` `Pss` + `Rss`',
    },
    binaries: {
      git_commit: gitCommit,
      marrow: {
        path: portablePath(args.marrow),
        version: `${safeExec(args.marrow, ['--version'])} (${gitCommit})`,
        sha256: sha256(fs.readFileSync(args.marrow)),
      },
      marrowd: {
        path: portablePath(args.marrowd),
        sha256: sha256(fs.readFileSync(args.marrowd)),
      },
      chromium: {
        path: portablePath(args.chromium),
        version: safeExec(args.chromium, ['--version']),
        sha256: sha256(fs.readFileSync(args.chromium)),
      },
      playwright_mcp: {
        path: portablePath(args.playwrightMcp),
        version: `@playwright/mcp ${safeExec(args.playwrightMcp, ['--version'])}`,
      },
    },
    mcp_schemas: {
      'marrow-mcp': marrowSchema,
      'chromium-pw-mcp': pwSchema,
    },
    engines: args.engines,
    task_count: tasks.length,
    task_ids: tasks.map(t => t.id),
    common_passing_ids: commonPassIds,
    summary,
    common_passing_summary: commonPassingSummary,
    results,
  };

  fs.mkdirSync(path.dirname(args.outJson), { recursive: true });
  fs.writeFileSync(args.outJson, JSON.stringify(output, null, 2) + '\n');
  if (args.engines.includes('marrow-mcp') && args.engines.includes('chromium-pw-mcp')) {
    const md = generateMarkdownReport(output);
    fs.mkdirSync(path.dirname(args.outMd), { recursive: true });
    fs.writeFileSync(args.outMd, md);
  }

  console.error(`\nWrote JSON: ${args.outJson}`);
  console.error(`Wrote MD:   ${args.outMd}`);
  for (const eng of args.engines) {
    const s = summary[eng];
    console.error(
      `SUMMARY ${eng.padEnd(16)}: ${s.passed}/${s.tasks_count} PASS | turns=${s.total_turns} calls=${s.total_tool_calls}` +
      ` | effIn=${s.tokens.total_effective_input_tokens} out=${s.tokens.output_tokens}` +
      ` | provider=$${s.cost_usd.provider_total_usd.toFixed(4)} uncached=$${s.cost_usd.uncached_total_usd.toFixed(4)}` +
      ` | wall=${(s.total_duration_ms / 1000).toFixed(1)}s | mem=${s.memory.active_med_mib}MiB`
    );
  }
  process.exit(0);
}

main().catch(err => {
  console.error(`FATAL: ${sanitizeText(err?.stack || err)}`);
  process.exit(1);
});
