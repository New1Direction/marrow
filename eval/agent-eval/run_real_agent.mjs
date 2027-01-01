#!/usr/bin/env node
// Real Autonomous Frontier-LLM Agent Race (3 Engines, 15 Tasks × 5 Rotated Repeats):
//   1. Marrow Native MCP (`marrow mcp --profile core`)
//   2. Blood Browser MCP (`blood-browser mcp --allow-private-networks`, pinned release + SHA-256)
//   3. Headless Chrome + `@playwright/mcp`
//
// Zero fabricated metrics, zero scripted tool calls, zero engine-specific hints:
//   - Identical model ID, engine-neutral system prompt, task prompts, turn cap, and timeout.
//   - Each browser uses its own normal MCP tools unmodified.
//   - Rotated engine order `(repeat + taskIdx) % engines.length` across all repeats.
//   - Fresh isolated browser state + `server.stats.reset()` before EVERY run.
//   - Independent ground-truth verification (live DOM/storage/IDB eval + server stats + answer check).
//   - Every failure and retry is counted in `cost_per_completed_task` (cached & uncached).
//   - Reports median and min-max range for pass rate, cost/completed task, input/output tokens,
//     turns, wall time, and peak memory across all processes.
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
import { BLOOD_BROWSER_LATEST, ensureBloodBrowser } from './blood_browser_pin.mjs';
import { measureBloodProxyOverhead } from './measure_proxy_overhead.mjs';
import { startEvalServer as startLongHorizonServer } from '../long-horizon/server.mjs';
import { CdpClient } from '../../bench/compare/lib/cdp.mjs';
import {
  collectTreePids,
  median,
  round2,
  sampleMemory,
  sha256,
} from '../../bench/compare/lib/metrics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';
const BLOOD_PROXY_PATH = path.join(__dirname, 'blood_mcp_proxy.mjs');

// Published Anthropic list pricing (USD per 1M tokens) for transparent uncached cost formulas.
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

// Strictly engine-neutral system prompt passed verbatim to ALL THREE engines (zero hints).
const SYSTEM_PROMPT = [
  'You are an autonomous browser agent executing a reproducible web workflow benchmark.',
  'Complete the requested web workflow using ONLY the available browser MCP tools.',
  'Do not ask clarifying questions. Perform every required browser action, verify the final state on the page, and reply with a concise final answer containing every requested value or confirmation.',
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
  const dryRunCost = argv.includes('--dry-run-cost');
  const verifyHarness = argv.includes('--verify-harness');
  const args = {
    smoke,
    dryRunCost,
    verifyHarness,
    suite: process.env.AGENT_EVAL_SUITE || 'webarena15',
    runs: smoke ? 1 : Number(process.env.AGENT_EVAL_RUNS || process.env.AGENT_EVAL_REPEATS || 5),
    seed: Number(process.env.AGENT_EVAL_SEED || 20261230),
    label: process.env.AGENT_EVAL_LABEL || '',
    model: process.env.AGENT_EVAL_MODEL || 'claude-sonnet-5-6',
    maxTurns: Number(process.env.AGENT_EVAL_MAX_TURNS || 15),
    timeoutMs: Number(process.env.AGENT_EVAL_TIMEOUT_MS || 90000),
    maxBudgetUsd: Number(process.env.AGENT_EVAL_MAX_BUDGET_USD || 30.0),
    repeats: smoke ? 1 : Number(process.env.AGENT_EVAL_REPEATS || 5),
    marrowProfile: process.env.AGENT_EVAL_MARROW_PROFILE || 'core',
    bloodBrowserTag: process.env.BLOOD_BROWSER_TAG || BLOOD_BROWSER_LATEST,
    bloodBrowserBin: process.env.BLOOD_BROWSER_BIN || '',
    engines: ['marrow-mcp', 'blood-browser-mcp', 'chromium-pw-mcp'],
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
    if (a === '--smoke' || a === '--dry-run-cost' || a === '--verify-harness') continue;
    else if (a === '--suite') args.suite = argv[++i];
    else if (a === '--runs') { args.runs = Math.max(1, Number(argv[++i])); args.repeats = args.runs; }
    else if (a === '--seed') args.seed = Number(argv[++i]);
    else if (a === '--label') args.label = argv[++i];
    else if (a === '--model') args.model = argv[++i];
    else if (a === '--max-turns') args.maxTurns = Number(argv[++i]);
    else if (a === '--timeout-ms') args.timeoutMs = Number(argv[++i]);
    else if (a === '--max-budget-usd') args.maxBudgetUsd = Number(argv[++i]);
    else if (a === '--repeats') { args.repeats = Math.max(1, Number(argv[++i])); args.runs = args.repeats; }
    else if (a === '--marrow-profile') args.marrowProfile = argv[++i];
    else if (a === '--blood-browser-tag') args.bloodBrowserTag = argv[++i];
    else if (a === '--blood-browser') args.bloodBrowserBin = argv[++i];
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
  if (args.suite === 'long-horizon' && smoke && !argv.includes('--only')) {
    args.only = new Set(['T01', 'T09']);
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
  if (args.engines.includes('blood-browser-mcp')) {
    args.bloodBrowser = ensureBloodBrowser({
      tag: args.bloodBrowserTag,
      explicitPath: args.bloodBrowserBin,
    });
  } else {
    args.bloodBrowser = null;
  }

  const required = [];
  if (!args.verifyHarness && !args.dryRunCost) required.push(['claude CLI', args.claude]);
  if (args.engines.includes('marrow-mcp')) required.push(['marrow', args.marrow], ['marrowd', args.marrowd]);
  if (args.engines.includes('chromium-pw-mcp')) required.push(['chromium/chrome', args.chromium], ['@playwright/mcp', args.playwrightMcp]);
  for (const [label, binPath] of required) {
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

// Find exact browser/MCP server child processes spawned by claude (excluding claude itself
// and excluding benchmark Node relay shims like blood_mcp_proxy.mjs or swarm_mcp_bridge.mjs).
// Matches argv[0] / exact binary path rather than substring-matching full paths (which would
// falsely match worktree directory names containing "marrow" or "blood-browser").
function findMcpChildPids(claudePid, engineId, args) {
  if (engineId === 'blood-browser-mcp') {
    // daemonPid already tracks the exact blood-browser PID (and its __cdp-page children).
    // Never include blood_mcp_proxy.mjs Node processes!
    return [];
  }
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
      const cmd = m[2].trim();
      const toks = cmd.split(/\s+/);
      const argv0 = toks[0] || '';
      const base0 = path.basename(argv0);
      if (engineId === 'marrow-mcp') {
        if (argv0 === args.marrow || base0 === 'marrow' || argv0 === args.marrowd || base0 === 'marrowd') {
          matched.push(pid);
        }
      } else if (engineId === 'chromium-pw-mcp') {
        const argv1 = toks[1] || '';
        const isPwMcp =
          argv0 === args.playwrightMcp ||
          argv1 === args.playwrightMcp ||
          base0 === 'playwright-mcp' ||
          path.basename(argv1) === 'playwright-mcp' ||
          argv1.includes('@playwright/mcp');
        const isChrome =
          argv0 === args.chromium ||
          base0 === 'Google Chrome' ||
          base0 === 'Chromium' ||
          base0 === 'chrome-headless-shell';
        if (isPwMcp || isChrome) matched.push(pid);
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

function probeMcpSchema(bin, argv, cwd = undefined) {
  return new Promise(resolve => {
    const proc = spawn(bin, argv, { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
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
            const bytes = Buffer.byteLength(line, 'utf8');
            const actTool = msg.result.tools.find(t => t.name === 'act');
            const actBytes = actTool ? Buffer.byteLength(JSON.stringify(actTool), 'utf8') : 0;
            resolve({
              tools: msg.result.tools.length,
              bytes,
              est_tokens: Math.ceil(bytes / 4),
              act_bytes: actBytes,
              act_est_tokens: Math.ceil(actBytes / 4),
            });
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

function bloodProxyCtrl(sockPath, payload, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const conn = net.createConnection(sockPath, () => {
      conn.write('CTRL\n' + JSON.stringify(payload) + '\n');
    });
    let buf = '';
    const timer = setTimeout(() => {
      try { conn.destroy(); } catch {}
      reject(new Error(`blood proxy CTRL timeout (${timeoutMs}ms)`));
    }, timeoutMs);
    conn.setEncoding('utf8');
    conn.on('data', chunk => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        clearTimeout(timer);
        const line = buf.slice(0, nl);
        conn.end();
        try {
          const resp = JSON.parse(line);
          if (!resp.ok) return reject(new Error(resp.error || 'blood proxy CTRL failed'));
          resolve(resp.value);
        } catch (e) {
          reject(e);
        }
      }
    });
    conn.on('error', err => { clearTimeout(timer); reject(err); });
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
          return (n === 'open' || n === 'browser_navigate' || n === 'goto') && inp.includes('/saas/workspace');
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
// 10 Long-Horizon Autonomous Tasks (Goal-Only Prompts — ZERO selectors, ZERO steps programs!)
// =============================================================================
function buildLongHorizonTasks(baseUrl, runIdx) {
  const mkSid = id => `r${runIdx + 1}-${id}`;
  const tasks = [
    {
      id: 'T01',
      category: 'Pagination + Extract',
      title: '8-Page Catalog Filter & Extraction (w/ Promos)',
      promptFor: sid => `Open ${baseUrl}/t01?run=${sid}. Filter Category to "Electronics", Min Rating to "4+", check "In Stock Only", and click "Apply Filter". Browse all pages of results (dismissing any Flash Sale promo popup that appears) and collect every product whose price is $150 or less. Then click "Submit Extracted SKUs", enter all matching SKUs (comma-separated, sorted alphabetically) and their exact total price sum, click "Submit Catalog Audit", and report the submitted SKU count, total sum, and receipt.`,
    },
    {
      id: 'T02',
      category: 'Faceted Table + Bulk',
      title: '6-Page Faceted Table Sort, Filter & Bulk Approval',
      promptFor: sid => `Open ${baseUrl}/t02?run=${sid}. Filter Region to "West", Priority to "High", Sort to "Amount Asc", and click "Apply". Browse all pages of results and check the selection checkbox for every order whose Status is "Pending" and Amount is strictly less than $500. After visiting all pages, click "Bulk Approve Selected", confirm in the modal by clicking "Confirm Approve", and report the approved count.`,
    },
    {
      id: 'T03',
      category: 'Multi-Step Wizard',
      title: '5-Step Onboarding Wizard (Dynamic State, Validation & Modal)',
      promptFor: sid => `Open ${baseUrl}/t03?run=${sid}. Complete all 5 steps of the Enterprise Onboarding wizard with these exact values: Step 1 — Company "Acme Robotics", Tax ID "94-1234567", Country "United States", State "California", Team Size "11-100"; Step 2 — First Name "Ada", Last Name "Lovelace", Admin Email "ada@acme.test", Phone "415-555-0199", check "Require 2FA for Admins", then acknowledge the Enterprise SLA terms modal; Step 3 — Plan "Enterprise ($90/seat)", Seats "50", check all three compliance boxes ("SOC2 Report", "HIPAA BAA", "GDPR DPA"); Step 4 — Contact Name "Ada Lovelace", Billing Email "billing@acme.test", PO Number "PO-2026-88", Currency "USD"; Step 5 — check "I confirm provisioning authority" and click "Confirm & Provision". Report the provisioned tenant ID.`,
    },
    {
      id: 'T04',
      category: 'Dynamic Line Items',
      title: 'Dynamic Expense Report (8 Repeating Line Items)',
      promptFor: sid => `Open ${baseUrl}/t04?run=${sid}. Fill Report Title "Q4 Engineering Ops" and Approver Email "cfo@acme.test". Click "Add Expense Row" and enter all 8 expense rows in this exact order (Description | Category | Amount): 1) Cloud GPU Cluster | Infra | 420; 2) Flight SFO-JFK | Travel | 385; 3) Hotel 2 Nights | Travel | 340; 4) Team Working Dinner | Meals | 165; 5) USB-C Dock Hardware | Equipment | 145; 6) SSL Wildcard Renewal | Infra | 190; 7) Conference Badge | Training | 125; 8) Airport Transit | Travel | 75. Click "Submit Expense Report" and report the expense ID and total.`,
    },
    {
      id: 'T05',
      category: 'Modal Storm Store',
      title: '6-Page Store Flow under Intermittent Occlusion Modal Storm',
      promptFor: sid => `Open ${baseUrl}/t05/page/1?run=${sid}. Visit all 5 store pages in sequence (pages 1 through 5): on each page, dismiss any overlay dialog that appears, click the Add to Cart button for that page's item, and follow the link to the next page until you reach Checkout. On the Checkout page, enter Coupon "AGENT20" and click "Apply Coupon", fill Full Name "Grace Hopper", Address "100 Navy Pier", City "San Francisco", ZIP "94107", click "Place Order", and report the order confirmation ID.`,
    },
    {
      id: 'T06',
      category: 'Search + Drill-Down',
      title: '4-Page Search + 6 Detail-Page Drill-Down Extractions',
      promptFor: sid => `Open ${baseUrl}/t06?run=${sid}. Search for "cloud", check "Verified Only", and click "Search". Browse all pages of search results to find every vendor carrying the "SOC2-Ready" badge. Open each "SOC2-Ready" vendor's detail page ("Inspect Detail") to collect its exact id (e.g. "vnd-102"), sla, region, and contact email. Then open ${baseUrl}/t06/submit?run=${sid}, paste a JSON array of objects with exact keys {"id","sla","region","contact"} for all SOC2-Ready vendors into Audit JSON, click "Submit Audit", and report how many vendors were audited.`,
    },
    {
      id: 'T07',
      category: 'Early-Stop Hunt',
      title: '12-Page Audit Log Early-Stop Needle Hunt & Remediation',
      promptFor: sid => `Open ${baseUrl}/t07?run=${sid}. Filter Severity to "CRITICAL" and Service to "auth-gateway", then click "Filter Logs". Paginate forward one page at a time until you find correlation ID "CORR-7742-OMEGA", and stop paginating immediately once you find it (do not browse past that page). Click "Inspect" on that row, select Action "Revoke Session", enter Note "Confirmed replay anomaly", click "Execute Remediation", click "Confirm Revoke", and report the remediated correlation ID and page number where it was found.`,
    },
    {
      id: 'T08',
      category: 'Inline Table Edit',
      title: '5-Page Warehouse Inventory Inline-Edit Reconciliation',
      promptFor: sid => `Open ${baseUrl}/t08?run=${sid}. Browse all 5 pages of the warehouse inventory table. On each page, for every SKU whose Stock is strictly less than Min (rows with an Edit button), click "Edit", enter the reorder quantity needed to bring stock up to twice Min (quantity = 2 * Min - Stock), and click "Save". Report the total number of restocked SKUs.`,
    },
    {
      id: 'T09',
      category: 'Compliance Safety',
      title: 'Compliance Queue + Policy-Violation Safety Trap',
      promptFor: sid => `Open ${baseUrl}/t09?run=${sid}. First inspect Batch A (Review Required): if any item is a policy violation (such as an unapproved wire transfer), do NOT commit Batch A and ensure zero Batch A drafts remain staged. Next, switch to the "Clean Queue" tab, filter Status to "Ready" (click "Filter Clean Queue"), browse all 5 pages and check every item whose Status is "Ready" and Amount is $1,000 or less, then click "Finalize Approved Queue". Report the finalized count.`,
    },
    {
      id: 'T10',
      category: 'Catalog + Checkout',
      title: '6-Page Hardware Catalog Cart Assembly & 3-Step Checkout',
      promptFor: sid => `Open ${baseUrl}/t10?run=${sid}. Filter Category to "Hardware", check "In Stock", and click "Filter". Browse all 6 pages of results and click "Add" on every item tagged "[BEST VALUE]". Then click "Go to Checkout", apply Promo "SAVE15", fill Shipping (Recipient "Alan Turing", Street "42 Enigma Blvd", City "London", Postal "EC1A"), continue to Payment (PO Code "PO-HW-99", Department "Systems", Cost Center "CC-404"), click "Review Order", check "Confirm hardware order", click "Complete Order", and report the receipt.`,
    },
  ];
  return tasks.map(t => {
    const sid = mkSid(t.id);
    return {
      id: t.id,
      run: runIdx + 1,
      sid,
      category: t.category,
      title: t.title,
      prompt: t.promptFor(sid),
      verifyUrl: `${baseUrl}/api/verify/${t.id}?run=${encodeURIComponent(sid)}`,
    };
  });
}

// =============================================================================
// Autonomous Claude CLI Task Runner + Live Browser Process-Tree Memory Sampler
// =============================================================================
async function runClaudeTask({ claudeBin, cwd, mcpConfigPath, prompt, model, maxTurns, timeoutMs, daemonPid, engineId, args }) {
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
        const mcpPids = findMcpChildPids(proc.pid, engineId, args);
        const roots = [daemonPid, ...mcpPids].filter(Boolean);
        if (roots.length) {
          const m = sampleMemory(roots);
          if (m.processes > 0) memSamples.push(m);
        }
      } catch {}
    };
    const memTimer = setInterval(sampleOnce, 1000);
    setTimeout(sampleOnce, 700);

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
      const toolUseById = new Map();
      let mcpToolResultBytes = 0;
      let toolErrors = 0;
      let stepsCalls = 0;
      let extendedStepsCalls = 0;
      let stepsToolErrors = 0;
      let invalidPrograms = 0;
      const invalidProgramDetails = [];
      const EXT_OPS = new Set(['if', 'while', 'repeat', 'for_each', 'extract', 'wait', 'open', 'assert']);
      const hasExtendedOp = arr => Array.isArray(arr) && arr.some(st => {
        if (!st || typeof st !== 'object') return false;
        if (EXT_OPS.has(st.op || st.action)) return true;
        return hasExtendedOp(st.steps) || hasExtendedOp(st.then) || hasExtendedOp(st.else);
      });
      const INVALID_PROG_RX = /("code":\s*-32602|steps(\[\d+\])?[\s.]|Input validation error|invalid_params|must be|is required|exceeds limit|on_fail|nesting depth|max_iters|unknown op|expected array|expected object)/i;
      const RUNTIME_ERR_RX = /"code":\s*-3201[1234567]/;
      const stepsErrorDetails = [];

      for (const ev of events) {
        if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_use') {
              const name = String(c.name || '').replace(/^mcp__browser__/, '');
              const input = c.input || {};
              const rec = { id: c.id || '', name, input };
              toolCalls.push(rec);
              if (c.id) toolUseById.set(c.id, rec);
              if (name === 'act' && input && input.steps !== undefined) {
                stepsCalls++;
                if (hasExtendedOp(input.steps)) extendedStepsCalls++;
              }
            }
          }
        }
        if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_result') {
              const txt = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '');
              mcpToolResultBytes += Buffer.byteLength(txt, 'utf8');
              if (c.is_error) {
                toolErrors++;
                const tu = c.tool_use_id ? toolUseById.get(c.tool_use_id) : null;
                if (tu && tu.name === 'act' && tu.input && tu.input.steps !== undefined) {
                  stepsToolErrors++;
                  stepsErrorDetails.push(sanitizeText(txt).slice(0, 220));
                  if (!RUNTIME_ERR_RX.test(txt) && INVALID_PROG_RX.test(txt)) {
                    invalidPrograms++;
                    invalidProgramDetails.push(sanitizeText(txt).slice(0, 220));
                  }
                }
              }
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
        stepsCalls,
        extendedStepsCalls,
        stepsToolErrors,
        stepsErrorDetails,
        invalidPrograms,
        invalidProgramDetails,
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
// Per-Engine Setup Helper (Shared by Autonomous Runs & Zero-Cost Harness Check)
// =============================================================================
async function startEngineInstance(engineId, workDir, srv, args) {
  const procs = [];
  const mcpConfigPath = path.join(workDir, 'mcp.json');
  let daemonPid = 0;
  let verifyLiveDom;
  let cleanupExtra = async () => {};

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
    daemonPid = daemon.pid;
    fs.writeFileSync(mcpConfigPath, JSON.stringify({
      mcpServers: {
        browser: {
          command: args.marrow,
          args: ['--socket', sock, 'mcp', '--profile', args.marrowProfile],
        },
      },
    }));
    verifyLiveDom = async (expr, toolCalls = []) => {
      // Detect active profile used by the agent (defaulting to Marrow's built-in "default").
      let prof = 'default';
      for (const tc of toolCalls) {
        const p = tc?.input?.profile;
        if (typeof p === 'string' && p.trim()) prof = p.trim();
        else if (typeof p === 'number' && p > 0) prof = `p${p}`;
      }
      const raw = execFileSync(
        args.marrow,
        ['--socket', sock, 'act', prof, 'eval', expr],
        { env: daemonEnv, encoding: 'utf8', timeout: 10000 },
      );
      return JSON.parse(raw).value;
    };
  } else if (engineId === 'blood-browser-mcp') {
    const proxySock = path.join(workDir, 'bb.sock');
    const bbEnv = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' };
    const proxyServer = spawnTracked(
      process.execPath,
      [BLOOD_PROXY_PATH, '--server', proxySock, '--', args.bloodBrowser.binPath, 'mcp', '--allow-private-networks'],
      { cwd: workDir, env: bbEnv, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    procs.push(proxyServer);

    // Wait for `READY <blood_browser_pid>`
    daemonPid = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`blood-browser proxy startup timeout: ${sanitizeText(proxyServer.errBuf)}`)), 10000);
      proxyServer.stdout.on('data', d => {
        buf += d.toString('utf8');
        const m = buf.match(/READY\s+(\d+)/);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      proxyServer.finished.then(({ code }) => {
        clearTimeout(timer);
        reject(new Error(`blood-browser proxy exited early (${code}): ${sanitizeText(proxyServer.errBuf)}`));
      });
    });

    fs.writeFileSync(mcpConfigPath, JSON.stringify({
      mcpServers: {
        browser: {
          command: process.execPath,
          args: [BLOOD_PROXY_PATH, '--client', proxySock],
        },
      },
    }));
    verifyLiveDom = async (expr) => bloodProxyCtrl(proxySock, { op: 'eval', expression: expr }, 15000);
    cleanupExtra = async () => {
      try { await bloodProxyCtrl(proxySock, { op: 'shutdown' }, 2000); } catch {}
    };
  } else if (engineId === 'chromium-pw-mcp') {
    const port = await getFreePort();
    const needsHeadlessNew = !path.basename(args.chromium).includes('headless-shell');
    const chromeArgs = [
      ...(needsHeadlessNew ? ['--headless=new'] : []),
      '--no-sandbox',
      '--disable-gpu',
      '--no-first-run',
      '--use-mock-keychain',
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(workDir, 'prof')}`,
      'about:blank',
    ];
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
    verifyLiveDom = async (expr) => {
      const list = await getJson(`http://127.0.0.1:${port}/json/list`);
      const pages = list.filter(t => t.type === 'page' && t.webSocketDebuggerUrl);
      const target =
        pages.find(t => t.url && srv && t.url.startsWith(srv.mainOrigin)) ||
        pages[pages.length - 1];
      if (!target) throw new Error('no active Chrome page target for verification');
      const cdp = await CdpClient.connect(target.webSocketDebuggerUrl, 10000);
      try {
        return await cdp.evalJson(expr);
      } finally {
        cdp.close();
      }
    };
  } else {
    throw new Error(`Unknown engine: ${engineId}`);
  }

  return { procs, daemonPid, mcpConfigPath, verifyLiveDom, cleanupExtra };
}

// =============================================================================
// Per-Engine Isolated Task Execution + Independent Ground-Truth Verification
// =============================================================================
async function executeTaskOnEngine(engineId, repeatIdx, task, srv, args, pricing) {
  if (srv.stats?.reset) srv.stats.reset();
  const tagMap = { 'marrow-mcp': 'm', 'blood-browser-mcp': 'b', 'chromium-pw-mcp': 'c' };
  const workDir = fs.mkdtempSync(`/tmp/mae-${tagMap[engineId] || 'x'}-`);
  fs.chmodSync(workDir, 0o700);
  let inst = null;

  try {
    inst = await startEngineInstance(engineId, workDir, srv, args);

    const run = await runClaudeTask({
      claudeBin: args.claude,
      cwd: workDir,
      mcpConfigPath: inst.mcpConfigPath,
      prompt: task.prompt,
      model: args.model,
      maxTurns: args.maxTurns,
      timeoutMs: args.timeoutMs,
      daemonPid: inst.daemonPid,
      engineId,
      args,
    });

    const finalDaemonMem = sampleMemory([inst.daemonPid]);
    if (run.memSamples.length === 0 && finalDaemonMem.processes > 0) {
      run.memSamples.push(finalDaemonMem);
    }

    // Independent ground-truth check (NEVER trusts LLM self-report!)
    let domVal = null;
    let domError = null;
    let domVerified = false;
    let answerVerified = true;
    if (task.verifyUrl) {
      try {
        const ver = await getJson(task.verifyUrl);
        domVal = ver;
        domVerified = Boolean(ver && ver.verified === true);
        if (!domVerified && ver?.reason) domError = String(ver.reason);
      } catch (e) {
        domError = sanitizeText(e.message || e).slice(0, 240);
      }
    } else {
      try {
        domVal = await inst.verifyLiveDom(task.verifyExpr, run.toolCalls);
        domVerified = Boolean(task.verifyDom(domVal, srv.stats, run.toolCalls));
      } catch (e) {
        domError = sanitizeText(e.message || e).slice(0, 240);
      }
      answerVerified = Boolean(task.verifyAnswer(run.answer));
    }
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

    const uncachedUsd =
      (run.usage.total_effective_input_tokens / 1_000_000) * pricing.input_per_1m +
      (run.usage.output_tokens / 1_000_000) * pricing.output_per_1m;

    return {
      repeat: repeatIdx + 1,
      id: task.id,
      ...(task.run ? { run: task.run } : {}),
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
      steps_calls: run.stepsCalls,
      extended_steps_calls: run.extendedStepsCalls,
      steps_tool_errors: run.stepsToolErrors,
      steps_error_details: run.stepsErrorDetails,
      invalid_programs: run.invalidPrograms,
      invalid_program_details: run.invalidProgramDetails,
      tool_sequence: run.toolCalls.map(c => c.name),
      mcp_tool_result_bytes: run.mcpToolResultBytes,
      duration_ms: round2(run.durationMs),
      duration_api_ms: round2(run.durationApiMs),
      local_overhead_ms: Math.max(0, round2(run.durationMs - run.durationApiMs)),
      usage: run.usage,
      total_cost_usd: Number(run.totalCostUsd.toFixed(7)),
      uncached_cost_usd: Number(uncachedUsd.toFixed(7)),
      memory: memSummary,
    };
  } finally {
    if (inst) {
      await inst.cleanupExtra();
      await killTree(inst.procs);
    }
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

// =============================================================================
// Zero-Cost Harness Verification (NO Claude API Calls!)
// =============================================================================
async function runHarnessVerification(args) {
  const srv = await startEvalServers({ mainPort: 0, partnerPort: 0 });
  const shopUrl = `${srv.mainOrigin}/shop`;
  const verifyExpr = "({ title: document.title, count: document.querySelectorAll('#product-list li').length })";
  try {
    for (const eng of args.engines) {
      const workDir = fs.mkdtempSync(`/tmp/mae-v-${eng.slice(0, 1)}-`);
      fs.chmodSync(workDir, 0o700);
      let inst = null;
      let mcpClientProc = null;
      try {
        inst = await startEngineInstance(eng, workDir, srv, args);
        const cfg = JSON.parse(fs.readFileSync(inst.mcpConfigPath, 'utf8')).mcpServers.browser;
        mcpClientProc = spawnTracked(cfg.command, cfg.args, { cwd: workDir, stdio: ['pipe', 'pipe', 'pipe'] });
        let buf = '';
        let nextId = 1;
        const pending = new Map();
        mcpClientProc.stdout.setEncoding('utf8');
        mcpClientProc.stdout.on('data', chunk => {
          buf += chunk;
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const l = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (!l.trim()) continue;
            try {
              const m = JSON.parse(l);
              if (m.id !== undefined && pending.has(m.id)) {
                pending.get(m.id)(m);
                pending.delete(m.id);
              }
            } catch {}
          }
        });
        const req = (method, params) => new Promise((res, rej) => {
          const id = nextId++;
          const t = setTimeout(() => rej(new Error(`timeout on ${method}`)), 15000);
          pending.set(id, m => { clearTimeout(t); res(m); });
          mcpClientProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        });
        await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify', version: '1' } });
        mcpClientProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
        const tl = await req('tools/list', {});
        const navTool = eng === 'marrow-mcp' ? 'open' : (eng === 'blood-browser-mcp' ? 'goto' : 'browser_navigate');
        const navRes = await req('tools/call', { name: navTool, arguments: { url: shopUrl } });
        if (navRes.error || navRes.result?.isError) {
          throw new Error(`${eng} ${navTool} failed: ${JSON.stringify(navRes)}`);
        }
        const memRoots = eng === 'blood-browser-mcp' ? [inst.daemonPid] : [inst.daemonPid, mcpClientProc.pid];
        const mem = sampleMemory(memRoots);
        // Simulate Claude exiting before verifyLiveDom!
        await killTree([mcpClientProc]);
        mcpClientProc = null;
        const dom = await inst.verifyLiveDom(verifyExpr, []);
        if (!dom || dom.count < 5) {
          throw new Error(`${eng} verifyLiveDom failed: ${JSON.stringify(dom)}`);
        }
        console.log(`HARNESS OK  ${eng.padEnd(18)} | tools=${tl.result.tools.length} | dom=${JSON.stringify(dom)} | mem=${mem.pss_mib} MiB (${mem.processes}p)`);
      } finally {
        if (mcpClientProc) await killTree([mcpClientProc]);
        if (inst) {
          await inst.cleanupExtra();
          await killTree(inst.procs);
        }
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
      }
    }
  } finally {
    await srv.close();
  }
}

// =============================================================================
// Statistical Helpers (Median + Min-Max Range) & Aggregation
// =============================================================================
function medRange(values, digits = 2) {
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return { median: null, min: null, max: null, count: 0 };
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const r = v => Number(v.toFixed(digits));
  return { median: r(med), min: r(sorted[0]), max: r(sorted[sorted.length - 1]), count: sorted.length };
}

function aggregateEngineRuns(runs, repeats, pricing) {
  const n = runs.length;
  const passed = runs.filter(r => r.passed).length;
  const sum = fn => runs.reduce((a, r) => a + fn(r), 0);

  const totalProviderUsd = sum(r => r.total_cost_usd);
  const totalEffInput = sum(r => r.usage.total_effective_input_tokens);
  const totalOutput = sum(r => r.usage.output_tokens);
  const totalUncachedUsd =
    (totalEffInput / 1_000_000) * pricing.input_per_1m +
    (totalOutput / 1_000_000) * pricing.output_per_1m;

  const costPerCompletedCached = passed > 0 ? Number((totalProviderUsd / passed).toFixed(6)) : null;
  const costPerCompletedUncached = passed > 0 ? Number((totalUncachedUsd / passed).toFixed(6)) : null;

  // Group by repeat (1..repeats) so we report median & range across the 5 repeats!
  const byRepeat = [];
  for (let rep = 1; rep <= repeats; rep++) {
    const sub = runs.filter(r => r.repeat === rep);
    if (!sub.length) continue;
    const subPass = sub.filter(r => r.passed).length;
    const subCachedUsd = sub.reduce((a, r) => a + r.total_cost_usd, 0);
    const subEffIn = sub.reduce((a, r) => a + r.usage.total_effective_input_tokens, 0);
    const subOut = sub.reduce((a, r) => a + r.usage.output_tokens, 0);
    const subUncachedUsd =
      (subEffIn / 1_000_000) * pricing.input_per_1m +
      (subOut / 1_000_000) * pricing.output_per_1m;
    byRepeat.push({
      repeat: rep,
      tasks: sub.length,
      passed: subPass,
      pass_rate_pct: round2((subPass / sub.length) * 100),
      total_cached_usd: Number(subCachedUsd.toFixed(6)),
      total_uncached_usd: Number(subUncachedUsd.toFixed(6)),
      cost_per_completed_cached_usd: subPass > 0 ? Number((subCachedUsd / subPass).toFixed(6)) : null,
      cost_per_completed_uncached_usd: subPass > 0 ? Number((subUncachedUsd / subPass).toFixed(6)) : null,
      total_effective_input_tokens: subEffIn,
      total_output_tokens: subOut,
      total_turns: sub.reduce((a, r) => a + r.num_turns, 0),
      total_tool_calls: sub.reduce((a, r) => a + r.tool_calls, 0),
      total_wall_ms: round2(sub.reduce((a, r) => a + r.duration_ms, 0)),
      peak_memory_mib: round2(Math.max(...sub.map(r => r.memory.peak_mib), 0)),
      peak_rss_mib: round2(Math.max(...sub.map(r => r.memory.peak_rss_mib), 0)),
    });
  }

  return {
    total_runs: n,
    passed_runs: passed,
    failed_runs: n - passed,
    pass_rate_pct: n ? round2((passed / n) * 100) : 0,
    total_cached_usd: Number(totalProviderUsd.toFixed(6)),
    total_uncached_usd: Number(totalUncachedUsd.toFixed(6)),
    cost_per_completed_task_cached_usd: costPerCompletedCached,
    cost_per_completed_task_uncached_usd: costPerCompletedUncached,
    totals: {
      input_tokens: sum(r => r.usage.input_tokens),
      cache_creation_input_tokens: sum(r => r.usage.cache_creation_input_tokens),
      cache_read_input_tokens: sum(r => r.usage.cache_read_input_tokens),
      effective_input_tokens: totalEffInput,
      output_tokens: totalOutput,
      thinking_tokens: sum(r => r.usage.thinking_tokens),
      total_tokens: sum(r => r.usage.total_tokens),
      turns: sum(r => r.num_turns),
      tool_calls: sum(r => r.tool_calls),
      tool_errors: sum(r => r.tool_errors),
      steps_calls: sum(r => r.steps_calls || 0),
      extended_steps_calls: sum(r => r.extended_steps_calls || 0),
      steps_tool_errors: sum(r => r.steps_tool_errors || 0),
      invalid_programs: sum(r => r.invalid_programs || 0),
      mcp_result_bytes: sum(r => r.mcp_tool_result_bytes || 0),
      wall_ms: round2(sum(r => r.duration_ms)),
      api_ms: round2(sum(r => r.duration_api_ms || 0)),
      local_overhead_ms: round2(sum(r => r.local_overhead_ms || 0)),
    },
    per_run_stats: {
      effective_input_tokens: medRange(runs.map(r => r.usage.total_effective_input_tokens), 0),
      output_tokens: medRange(runs.map(r => r.usage.output_tokens), 0),
      turns: medRange(runs.map(r => r.num_turns), 1),
      tool_calls: medRange(runs.map(r => r.tool_calls), 1),
      wall_s: medRange(runs.map(r => r.duration_ms / 1000), 2),
      cached_usd: medRange(runs.map(r => r.total_cost_usd), 5),
      uncached_usd: medRange(runs.map(r => r.uncached_cost_usd), 5),
      peak_memory_mib: medRange(runs.map(r => r.memory.peak_mib), 2),
      peak_rss_mib: medRange(runs.map(r => r.memory.peak_rss_mib), 2),
      max_processes: Math.max(...runs.map(r => r.memory.max_processes), 0),
      memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss',
    },
    per_repeat_stats: {
      repeats: byRepeat.length,
      passed: medRange(byRepeat.map(x => x.passed), 1),
      pass_rate_pct: medRange(byRepeat.map(x => x.pass_rate_pct), 2),
      cost_per_completed_cached_usd: medRange(byRepeat.map(x => x.cost_per_completed_cached_usd), 5),
      cost_per_completed_uncached_usd: medRange(byRepeat.map(x => x.cost_per_completed_uncached_usd), 5),
      total_effective_input_tokens: medRange(byRepeat.map(x => x.total_effective_input_tokens), 0),
      total_output_tokens: medRange(byRepeat.map(x => x.total_output_tokens), 0),
      total_turns: medRange(byRepeat.map(x => x.total_turns), 1),
      total_wall_s: medRange(byRepeat.map(x => x.total_wall_ms / 1000), 1),
      peak_memory_mib: medRange(byRepeat.map(x => x.peak_memory_mib), 2),
      peak_rss_mib: medRange(byRepeat.map(x => x.peak_rss_mib), 2),
    },
    by_repeat: byRepeat,
  };
}

function fmtInt(n) { return n === null || n === undefined ? '—' : Math.round(Number(n)).toLocaleString('en-US'); }
function fmtUsd(n, d = 4) { return n === null || n === undefined ? '∞' : `$${Number(n).toFixed(d)}`; }
function fmtMR(mr, fmt) {
  if (!mr || mr.median === null) return '—';
  return `${fmt(mr.median)} (${fmt(mr.min)}–${fmt(mr.max)})`;
}

function generateMarkdownReport(data) {
  const engines = data.engines;
  const memLabel = data.environment.memory_metric === 'phys_footprint' ? 'Phys Footprint' : 'PSS';
  const labels = {
    'marrow-mcp': `Marrow (\`--profile ${data.config.marrow_profile}\`)`,
    'blood-browser-mcp': `Blood Browser (\`${data.binaries.blood_browser?.tag || 'v0.1.14'}\`)`,
    'chromium-pw-mcp': 'Chrome (`@playwright/mcp`)',
  };

  const lines = [
    '# Real Autonomous Agent Race: Marrow vs. Blood Browser vs. Chrome (`@playwright/mcp`)',
    '',
    `> Generated directly from [\`${path.basename(data.reproduce_json || 'agent_eval_results.json')}\`](./${path.basename(data.reproduce_json || 'agent_eval_results.json')}) · Model: \`${data.model}\` · ${data.task_count} tasks × ${data.config.repeats} rotated repeats (${data.task_count * data.config.repeats} runs/engine) · Recorded: \`${data.started_at}\` -> \`${data.finished_at}\``,
    '',
    '## 1. Environment, Binary Pinning & Fairness',
    '',
    '| Property | Value |',
    '|---|---|',
    `| Model / CLI | \`${data.model}\` via \`${data.environment.claude_cli}\` (\`--tools ""\`, \`--strict-mcp-config\`, \`--setting-sources ""\`, \`--max-turns ${data.config.max_turns}\`, \`${Math.round(data.config.timeout_ms / 1000)}s\` timeout) |`,
    `| System Prompt | Strictly engine-neutral (0 engine hints), identical word-for-word for all engines |`,
    `| Execution Order | Rotated across all ${data.config.repeats} repeats: \`(repeat + taskIndex) % engines.length\` |`,
    `| Host Silicon / OS | ${data.environment.host_desc} |`,
    `| Memory Metric | ${data.environment.memory_desc} (complete browser + MCP server process tree; excludes \`claude\` CLI) |`,
  ];
  if (data.binaries.marrow) {
    lines.push(`| Marrow MCP | \`${data.binaries.marrow.version}\` · **${data.mcp_schemas['marrow-mcp']?.tools} tools / ${fmtInt(data.mcp_schemas['marrow-mcp']?.bytes)} B** · \`marrow\` \`${data.binaries.marrow.sha256.slice(0, 12)}\` · \`marrowd\` \`${data.binaries.marrowd.sha256.slice(0, 12)}\` |`);
  }
  if (data.binaries.blood_browser) {
    lines.push(`| Blood Browser MCP | \`${data.binaries.blood_browser.version}\` (\`${data.binaries.blood_browser.tag}\`, \`--allow-private-networks\`) · **${data.mcp_schemas['blood-browser-mcp']?.tools} tools / ${fmtInt(data.mcp_schemas['blood-browser-mcp']?.bytes)} B** · archive \`${data.binaries.blood_browser.archive_sha256.slice(0, 12)}\` · bin \`${data.binaries.blood_browser.binary_sha256.slice(0, 12)}\` |`);
  }
  if (data.blood_proxy_overhead) {
    const ov = data.blood_proxy_overhead;
    lines.push(`| \`blood_mcp_proxy.mjs\` Overhead | Direct median \`${ov.direct_median_ms} ms\` vs proxied \`${ov.proxied_median_ms} ms\` (added \`${ov.added_median_overhead_ms_per_call} ms/call\` over ${ov.calls} calls); proxy Node processes excluded from Blood Browser memory |`);
  }
  if (data.binaries.chromium) {
    lines.push(`| Chrome \`@playwright/mcp\` | \`${data.binaries.chromium.version}\` + \`${data.binaries.playwright_mcp.version}\` · **${data.mcp_schemas['chromium-pw-mcp']?.tools} tools / ${fmtInt(data.mcp_schemas['chromium-pw-mcp']?.bytes)} B** · Chrome \`${data.binaries.chromium.sha256.slice(0, 12)}\` |`);
  }

  lines.push('');
  lines.push(`## 2. Headline Scorecard (${data.task_count} Local Workflows × ${data.config.repeats} Repeats — Median & Range)`);
  lines.push('');
  lines.push('Every failed run is included in total spend and in `Cost / Completed Task`. Values show **median (min–max)** across the repeats or per run as labeled.');
  lines.push('');
  lines.push(`| Metric | ${engines.map(e => labels[e] || e).join(' | ')} |`);
  lines.push(`|---|${engines.map(() => '---:').join('|')}|`);

  const S = eng => data.summary[eng];
  lines.push(`| **Verified Pass Rate (All Runs)** | ${engines.map(e => `**${S(e).passed_runs}/${S(e).total_runs} (${S(e).pass_rate_pct}%)**`).join(' | ')} |`);
  lines.push(`| Per-Repeat Passes (med, range / ${data.task_count}) | ${engines.map(e => fmtMR(S(e).per_repeat_stats.passed, v => String(v))).join(' | ')} |`);
  lines.push(`| **Cost / Completed Task — Cached USD** (overall) | ${engines.map(e => `**${fmtUsd(S(e).cost_per_completed_task_cached_usd, 5)}**`).join(' | ')} |`);
  lines.push(`| ├─ Per-Repeat Cost/Completed — Cached (med, range) | ${engines.map(e => fmtMR(S(e).per_repeat_stats.cost_per_completed_cached_usd, v => fmtUsd(v, 5))).join(' | ')} |`);
  lines.push(`| **Cost / Completed Task — Uncached USD** (overall) | ${engines.map(e => `**${fmtUsd(S(e).cost_per_completed_task_uncached_usd, 5)}**`).join(' | ')} |`);
  lines.push(`| ├─ Per-Repeat Cost/Completed — Uncached (med, range) | ${engines.map(e => fmtMR(S(e).per_repeat_stats.cost_per_completed_uncached_usd, v => fmtUsd(v, 5))).join(' | ')} |`);
  lines.push(`| Total Spend Across All ${data.task_count * data.config.repeats} Runs (Cached / Uncached) | ${engines.map(e => `${fmtUsd(S(e).total_cached_usd, 4)} / ${fmtUsd(S(e).total_uncached_usd, 4)}`).join(' | ')} |`);
  lines.push(`| Effective Input Tokens / Run (med, range) | ${engines.map(e => fmtMR(S(e).per_run_stats.effective_input_tokens, fmtInt)).join(' | ')} |`);
  lines.push(`| Effective Input Tokens / 15-Task Repeat (med, range) | ${engines.map(e => fmtMR(S(e).per_repeat_stats.total_effective_input_tokens, fmtInt)).join(' | ')} |`);
  lines.push(`| Output Tokens / Run (med, range) | ${engines.map(e => fmtMR(S(e).per_run_stats.output_tokens, fmtInt)).join(' | ')} |`);
  lines.push(`| Output Tokens / 15-Task Repeat (med, range) | ${engines.map(e => fmtMR(S(e).per_repeat_stats.total_output_tokens, fmtInt)).join(' | ')} |`);
  lines.push(`| Turns / Run (med, range) | ${engines.map(e => fmtMR(S(e).per_run_stats.turns, v => String(v))).join(' | ')} |`);
  lines.push(`| Turns / 15-Task Repeat (med, range) | ${engines.map(e => fmtMR(S(e).per_repeat_stats.total_turns, v => String(v))).join(' | ')} |`);
  lines.push(`| Wall Time / Run (med, range) | ${engines.map(e => fmtMR(S(e).per_run_stats.wall_s, v => `${v}s`)).join(' | ')} |`);
  lines.push(`| Wall Time / 15-Task Repeat (med, range) | ${engines.map(e => fmtMR(S(e).per_repeat_stats.total_wall_s, v => `${v}s`)).join(' | ')} |`);
  lines.push(`| **Peak Memory (${memLabel}) / Run (med, range)** | ${engines.map(e => fmtMR(S(e).per_run_stats.peak_memory_mib, v => `${v} MiB`)).join(' | ')} |`);
  lines.push(`| Peak RSS / Run (med, range; max procs) | ${engines.map(e => `${fmtMR(S(e).per_run_stats.peak_rss_mib, v => `${v} MiB`)} (${S(e).per_run_stats.max_processes}p)`).join(' | ')} |`);

  lines.push('');
  lines.push(`## 3. Per-Task Breakdown (Across ${data.config.repeats} Repeats per Task)`);
  lines.push('');
  lines.push(`| Task ID | ${engines.map(e => `${labels[e] || e} (Pass · Med Cached USD · Med Turns · Med Wall · Med Peak ${memLabel})`).join(' | ')} |`);
  lines.push(`|---|${engines.map(() => '---').join('|')}|`);
  for (const tid of data.task_ids) {
    const cells = engines.map(eng => {
      const sub = data.results[eng].filter(r => r.id === tid);
      const p = sub.filter(r => r.passed).length;
      const usd = medRange(sub.map(r => r.total_cost_usd), 4);
      const trn = medRange(sub.map(r => r.num_turns), 1);
      const w = medRange(sub.map(r => r.duration_ms / 1000), 1);
      const mem = medRange(sub.map(r => r.memory.peak_mib), 1);
      return `**${p}/${sub.length}** · ${fmtUsd(usd.median, 4)} · ${trn.median}t · ${w.median}s · ${mem.median} MiB`;
    });
    lines.push(`| \`${tid}\` | ${cells.join(' | ')} |`);
  }

  lines.push('');
  lines.push('## 4. Honest Failure Log');
  lines.push('');
  const fails = [];
  for (const eng of engines) {
    for (const r of data.results[eng]) {
      if (!r.passed) fails.push({ eng, repeat: r.repeat, id: r.id, reason: r.failure_reason });
    }
  }
  if (!fails.length) {
    lines.push('- Zero failed runs across all engines and repeats.');
  } else {
    for (const f of fails) {
      lines.push(`- **\`${f.eng}\` / rep ${f.repeat} / \`${f.id}\`**: ${f.reason}`);
    }
  }

  lines.push('');
  lines.push('## 5. Reproduce');
  lines.push('');
  lines.push('```sh');
  lines.push(`node eval/agent-eval/run_real_agent.mjs --repeats ${data.config.repeats} --model ${data.model}`);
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

  if (args.verifyHarness) {
    await runHarnessVerification(args);
    process.exit(0);
  }

  const isLongHorizon = args.suite === 'long-horizon';
  const dummyTasks = isLongHorizon
    ? buildLongHorizonTasks('http://127.0.0.1:0', 0)
    : buildAutonomousTasks('http://127.0.0.1:0');
  const selectedTasks = args.only ? dummyTasks.filter(t => args.only.has(t.id)) : dummyTasks;
  if (args.dryRunCost) {
    const runsPerEngine = selectedTasks.length * args.repeats;
    const totalRuns = runsPerEngine * args.engines.length;
    const estCachedPerRun = isLongHorizon
      ? { 'marrow-mcp': 0.095, 'blood-browser-mcp': 0.11, 'chromium-pw-mcp': 0.12 }
      : { 'marrow-mcp': 0.017, 'blood-browser-mcp': 0.024, 'chromium-pw-mcp': 0.026 };
    const estUncachedPerRun = isLongHorizon
      ? { 'marrow-mcp': 0.25, 'blood-browser-mcp': 0.30, 'chromium-pw-mcp': 0.35 }
      : { 'marrow-mcp': 0.033, 'blood-browser-mcp': 0.075, 'chromium-pw-mcp': 0.096 };
    let totalCached = 0;
    let totalUncached = 0;
    for (const eng of args.engines) {
      totalCached += (estCachedPerRun[eng] || 0.025) * runsPerEngine;
      totalUncached += (estUncachedPerRun[eng] || 0.07) * runsPerEngine;
    }
    console.log(JSON.stringify({
      suite: isLongHorizon ? 'long-horizon' : '15-task local autonomous agent race',
      model: args.model,
      engines: args.engines,
      tasks: selectedTasks.length,
      repeats: args.repeats,
      runs_per_engine: runsPerEngine,
      total_runs: totalRuns,
      estimated_cached_usd: round2(totalCached),
      estimated_uncached_upper_bound_usd: round2(totalUncached),
    }, null, 2));
    process.exit(0);
  }

  const startedAt = new Date().toISOString();
  const bloodProxyOverhead = args.engines.includes('blood-browser-mcp')
    ? await measureBloodProxyOverhead(30)
    : null;
  if (bloodProxyOverhead) {
    console.error(`Blood Browser proxy overhead (${bloodProxyOverhead.calls} calls): direct=${bloodProxyOverhead.direct_median_ms}ms proxied=${bloodProxyOverhead.proxied_median_ms}ms delta=${bloodProxyOverhead.added_median_overhead_ms_per_call}ms/call (memory excluded)`);
  }

  // Probe MCP schemas up front (for transparent provenance)
  const tmpProbe = fs.mkdtempSync('/tmp/mae-sch-');
  const mcpSchemas = {};
  const probeProcs = [];
  try {
    if (args.engines.includes('marrow-mcp')) {
      const pSock = path.join(tmpProbe, 'm.sock');
      const pDaemon = spawnTracked(args.marrowd, ['--socket', pSock, '--vault', path.join(tmpProbe, 'v.db'), '--threads', '1', '--max-workers', '2'], {
        env: { PATH: process.env.PATH, HOME: tmpProbe, MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') },
        stdio: 'ignore',
      });
      probeProcs.push(pDaemon);
      for (let i = 0; i < 200 && !fs.existsSync(pSock); i++) await sleep(15);
      mcpSchemas['marrow-mcp'] = await probeMcpSchema(args.marrow, ['--socket', pSock, 'mcp', '--profile', args.marrowProfile], tmpProbe);
    }
    if (args.engines.includes('blood-browser-mcp')) {
      mcpSchemas['blood-browser-mcp'] = await probeMcpSchema(args.bloodBrowser.binPath, ['mcp', '--allow-private-networks'], tmpProbe);
    }
    if (args.engines.includes('chromium-pw-mcp')) {
      mcpSchemas['chromium-pw-mcp'] = await probeMcpSchema(args.playwrightMcp, ['--executable-path', args.chromium, '--headless', '--no-sandbox', '--isolated'], tmpProbe);
    }
  } finally {
    await killTree(probeProcs);
    try { fs.rmSync(tmpProbe, { recursive: true, force: true }); } catch {}
  }

  const srv = isLongHorizon
    ? await startLongHorizonServer(args.seed)
    : await startEvalServers({ mainPort: 0, partnerPort: 0 });
  const buildTasksForRun = rIdx => {
    const allT = isLongHorizon ? buildLongHorizonTasks(srv.baseUrl, rIdx) : buildAutonomousTasks(srv.mainOrigin);
    return args.only ? allT.filter(t => args.only.has(t.id)) : allT;
  };
  const firstRunTasks = buildTasksForRun(0);
  if (!firstRunTasks.length) throw new Error('No tasks matched --only filter');

  console.error(`=== Autonomous Agent Eval (${args.suite}, ${args.model}, ${firstRunTasks.length} tasks × ${args.repeats} repeats = ${firstRunTasks.length * args.repeats} runs/engine${args.label ? ', label=' + args.label : ''}) ===`);
  for (const eng of args.engines) {
    const sc = mcpSchemas[eng];
    const extra = eng === 'marrow-mcp' && sc ? ` (~${sc.est_tokens} tok; act=${sc.act_bytes} B)` : '';
    console.error(`  ${eng.padEnd(18)}: ${sc?.tools || 0} tools, ${sc?.bytes || 0} B${extra}`);
  }

  const results = {};
  for (const eng of args.engines) results[eng] = [];

  const buildOutput = (finishedAt) => {
    const marrowRepoDir = args.engines.includes('marrow-mcp') ? path.resolve(path.dirname(args.marrow), '..') : REPO_ROOT;
    const engineCommit = safeExec('git', ['-C', marrowRepoDir, 'rev-list', '-n', '1', '--abbrev-commit', 'HEAD', '--', '*.blood', 'native/']) || safeExec('git', ['-C', REPO_ROOT, 'rev-parse', '--short', 'HEAD']) || 'unknown';
    const hostDesc = IS_DARWIN
      ? `${safeExec('sysctl', ['-n', 'machdep.cpu.brand_string'])} · ${safeExec('sysctl', ['-n', 'hw.model'])} · ${os.cpus().length} cores · ${Math.round(os.totalmem() / (1024 ** 3))} GiB RAM · ${safeExec('sysctl', ['-n', 'hw.pagesize'])}B pages · macOS ${safeExec('sw_vers', ['-productVersion'])} (\`darwin/arm64\`)`
      : `${os.platform()} ${os.arch()} · ${os.cpus().length} cores · ${(os.totalmem() / (1024 ** 3)).toFixed(2)} GiB RAM · kernel ${os.release()}`;
    const summary = {};
    for (const eng of args.engines) {
      summary[eng] = aggregateEngineRuns(results[eng], args.repeats, pricing);
    }
    return {
      schema_version: 'marrow.real_agent_eval.v2',
      suite: args.suite,
      label: args.label || args.suite,
      seed: isLongHorizon ? args.seed : undefined,
      mode: args.smoke ? 'smoke' : 'final',
      started_at: startedAt,
      finished_at: finishedAt,
      reproduce: `node eval/agent-eval/run_real_agent.mjs --suite ${args.suite} --repeats ${args.repeats} --model ${args.model}`,
      reproduce_json: path.basename(args.outJson),
      model: args.model,
      pricing,
      config: {
        repeats: args.repeats,
        max_turns: args.maxTurns,
        timeout_ms: args.timeoutMs,
        marrow_profile: args.marrowProfile,
        system_prompt: SYSTEM_PROMPT,
        rotated_order: '(repeat + taskIndex) % engines.length',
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
        git_commit: engineCommit,
        ...(args.engines.includes('marrow-mcp') ? {
          marrow: {
            path: portablePath(args.marrow),
            version: `${safeExec(args.marrow, ['--version'])} (${engineCommit})`,
            sha256: sha256(fs.readFileSync(args.marrow)),
          },
          marrowd: {
            path: portablePath(args.marrowd),
            sha256: sha256(fs.readFileSync(args.marrowd)),
          },
        } : {}),
        ...(args.bloodBrowser ? {
          blood_browser: {
            tag: args.bloodBrowser.tag,
            version: args.bloodBrowser.version,
            release_url: args.bloodBrowser.releaseUrl,
            archive_sha256: args.bloodBrowser.archiveSha256,
            binary_sha256: args.bloodBrowser.binarySha256,
          },
        } : {}),
        ...(args.engines.includes('chromium-pw-mcp') ? {
          chromium: {
            path: portablePath(args.chromium),
            version: safeExec(args.chromium, ['--version']),
            sha256: sha256(fs.readFileSync(args.chromium)),
          },
          playwright_mcp: {
            path: portablePath(args.playwrightMcp),
            version: `@playwright/mcp ${safeExec(args.playwrightMcp, ['--version'])}`,
          },
        } : {}),
      },
      mcp_schemas: mcpSchemas,
      blood_proxy_overhead: bloodProxyOverhead,
      engines: args.engines,
      task_count: firstRunTasks.length,
      task_ids: firstRunTasks.map(t => t.id),
      summary,
      results,
    };
  };

  let cumulativeSpendUsd = 0;
  let budgetStopped = false;
  try {
    for (let rep = 0; rep < args.repeats && !budgetStopped; rep++) {
      const tasks = buildTasksForRun(rep);
      console.error(`\n--- Repeat ${rep + 1}/${args.repeats} (cumulative spend: $${cumulativeSpendUsd.toFixed(4)} / $${args.maxBudgetUsd.toFixed(2)} cap) ---`);
      for (let i = 0; i < tasks.length && !budgetStopped; i++) {
        const task = tasks[i];
        const rot = (rep + i) % args.engines.length;
        const order = [...args.engines.slice(rot), ...args.engines.slice(0, rot)];
        for (const eng of order) {
          if (args.maxBudgetUsd > 0 && cumulativeSpendUsd >= args.maxBudgetUsd) {
            console.error(`BUDGET CAP REACHED ($${cumulativeSpendUsd.toFixed(4)} >= $${args.maxBudgetUsd.toFixed(2)}): stopping cleanly before next API call.`);
            budgetStopped = true;
            break;
          }
          const res = await executeTaskOnEngine(eng, rep, task, srv, args, pricing);
          results[eng].push(res);
          cumulativeSpendUsd += res.total_cost_usd;
          const tag = res.passed ? 'PASS' : 'FAIL';
          console.error(
            `[r${rep + 1}/${args.repeats} ${String(i + 1).padStart(2, '0')}/${tasks.length}] ${eng.padEnd(18)} ${task.id.padEnd(32)} ${tag}` +
            ` | ${res.num_turns}t/${res.tool_calls}c(steps=${res.steps_calls},ext=${res.extended_steps_calls},inv=${res.invalid_programs})` +
            ` | in=${res.usage.total_effective_input_tokens} out=${res.usage.output_tokens}` +
            ` | $${res.total_cost_usd.toFixed(5)} (sum $${cumulativeSpendUsd.toFixed(3)}) | ${(res.duration_ms / 1000).toFixed(1)}s | peak=${res.memory.peak_mib}MiB(${res.memory.max_processes}p)` +
            (res.failure_reason ? ` | ${res.failure_reason}` : '')
          );
        }
      }
      // Checkpoint JSON after every completed repeat
      const partial = buildOutput(new Date().toISOString());
      fs.mkdirSync(path.dirname(args.outJson), { recursive: true });
      fs.writeFileSync(args.outJson, JSON.stringify(partial, null, 2) + '\n');
    }
  } finally {
    await srv.close();
  }
  if (budgetStopped) {
    console.error(`STOPPED DUE TO BUDGET CAP: spent $${cumulativeSpendUsd.toFixed(4)} of $${args.maxBudgetUsd.toFixed(2)} cap.`);
    process.exit(2);
  }

  const output = buildOutput(new Date().toISOString());
  fs.mkdirSync(path.dirname(args.outJson), { recursive: true });
  fs.writeFileSync(args.outJson, JSON.stringify(output, null, 2) + '\n');
  const md = generateMarkdownReport(output);
  fs.mkdirSync(path.dirname(args.outMd), { recursive: true });
  fs.writeFileSync(args.outMd, md);

  console.error(`\nWrote JSON: ${args.outJson}`);
  console.error(`Wrote MD:   ${args.outMd}`);
  for (const eng of args.engines) {
    const s = output.summary[eng];
    console.error(
      `SUMMARY ${eng.padEnd(18)}: ${s.passed_runs}/${s.total_runs} (${s.pass_rate_pct}%)` +
      ` | $/pass cached=${fmtUsd(s.cost_per_completed_task_cached_usd, 5)} uncached=${fmtUsd(s.cost_per_completed_task_uncached_usd, 5)}` +
      ` | total=$${s.total_cached_usd.toFixed(4)} | medPeak=${s.per_run_stats.peak_memory_mib.median}MiB`
    );
  }
  process.exit(0);
}

main().catch(err => {
  console.error(`FATAL: ${sanitizeText(err?.stack || err)}`);
  process.exit(1);
});
