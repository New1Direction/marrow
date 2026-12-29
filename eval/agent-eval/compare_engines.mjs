#!/usr/bin/env node
// Reproducible Protocol-Matched Multi-Engine WebArena-Style Agent Benchmark:
//   Suite A — CDP vs. CDP (15 tasks):
//     - Marrow Native CDP (`DOM.getOuterHTML` & `Accessibility.getFullAXTree`)
//     - Lightpanda 1.0.11 CDP (`DOM.getOuterHTML` & `Accessibility.getFullAXTree`)
//     - Headless Chromium / Chrome CDP (`DOM.getOuterHTML` & `Accessibility.getFullAXTree`)
//   Suite B — MCP vs. MCP (15 tasks):
//     - Marrow Native MCP (`marrow mcp --profile core`) — low-token compact mode
//       (`-i --diff` / `markdown` / `tables` / `scope` / `act --settled`)
//     - Marrow Native MCP (`marrow mcp --profile core`) — default snapshot mode
//     - Headless Chromium / Chrome via official `@playwright/mcp` (stdio JSON-RPC MCP)
//     - Lightpanda 1.0.11 via official `@playwright/mcp --cdp-endpoint`
//
// Runs 15 representative multi-step WebArena / Mind2Web-modeled workflows against the
// exact same local `eval/agent-eval/server.mjs` across 3 interleaved rounds (rotated order).
// Zero fabricated metrics: every pass/fail, wall ms, full process-tree memory
// (Linux /proc PSS & RSS, or macOS proc_pid_rusage phys_footprint & RSS),
// UTF-8 payload byte count, token estimate (`ceil(bytes/4)`), and cost projection is computed
// directly from live execution of the real binaries.
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { startEvalServers } from './server.mjs';
import { CdpClient } from '../../bench/compare/lib/cdp.mjs';
import { McpClient } from '../../bench/compare/lib/mcp.mjs';
import {
  collectTreePids,
  diffCpu,
  getClkTck,
  median,
  round2,
  sampleCpu,
  sampleMemory,
  sha256,
  summarize,
} from '../../bench/compare/lib/metrics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';

const PRICING = Object.freeze({
  frontier_per_1m_usd: 3.00,
  fast_per_1m_usd: 0.50,
  frontier_label: '$3.00 / 1M input tokens (frontier-tier uncached)',
  fast_label: '$0.50 / 1M input tokens (fast-tier uncached)',
});

const CDP_MODES = [
  'marrow-cdp-dom',
  'marrow-cdp-ax',
  'lightpanda-cdp-dom',
  'lightpanda-cdp-ax',
  'chromium-cdp-dom',
  'chromium-cdp-ax',
];

const MCP_MODES = [
  'marrow-mcp-compact',
  'marrow-mcp-default',
  'chromium-pw-mcp',
  'lightpanda-pw-mcp',
];

const activeProcs = new Set();
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    for (const p of activeProcs) {
      try { p.kill('SIGKILL'); } catch {}
    }
    process.exit(130);
  });
}

function findGitCommonRoot(dir) {
  try {
    const out = execFileSync('git', ['-C', dir, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim();
    if (out) return path.resolve(dir, out, '..');
  } catch {}
  return null;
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

function resolvePlaywrightMcp(explicit) {
  const candidates = [
    explicit,
    process.env.PLAYWRIGHT_MCP,
    '/tmp/pw-mcp-bench/node_modules/.bin/playwright-mcp',
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === 'none') return '';
    if (fs.existsSync(c)) return path.resolve(c);
  }
  try {
    const found = execFileSync('which', ['playwright-mcp'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (found && fs.existsSync(found)) return found;
  } catch {}
  return '';
}

const USER_HOME_PREFIX_RX = new RegExp('^/' + 'Users/[^/]+');
const LINUX_HOME_PREFIX_RX = new RegExp('^/' + 'home/[^/]+');
const USER_HOME_ANY_RX = new RegExp('/' + 'Users/[^/\\s"\']+', 'g');
const LINUX_HOME_ANY_RX = new RegExp('/' + 'home/[^/\\s"\']+', 'g');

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

function parseArgs(argv) {
  const smoke = argv.includes('--smoke');
  const args = {
    smoke,
    rounds: smoke ? 1 : 3,
    only: null,
    modes: null,
    marrow: process.env.MARROW_BIN || process.env.MARROW || '',
    marrowd: process.env.MARROW_DAEMON_BIN || process.env.MARROWD || '',
    lightpanda: process.env.LIGHTPANDA !== undefined ? process.env.LIGHTPANDA : '/usr/local/bin/lightpanda',
    chromium: process.env.CHROMIUM || (IS_DARWIN
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/local/bin/chrome-headless-shell'),
    playwrightMcp: '',
    outJson: '',
    outMd: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--smoke') continue;
    if (a === '--rounds') args.rounds = Number(argv[++i]);
    else if (a === '--only') args.only = new Set(argv[++i].split(',').map(s => s.trim()).filter(Boolean));
    else if (a === '--modes') args.modes = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--marrow') args.marrow = argv[++i];
    else if (a === '--marrowd') args.marrowd = argv[++i];
    else if (a === '--lightpanda') args.lightpanda = argv[++i];
    else if (a === '--chromium') args.chromium = argv[++i];
    else if (a === '--playwright-mcp') args.playwrightMcp = argv[++i];
    else if (a === '--out-json') args.outJson = path.resolve(argv[++i]);
    else if (a === '--out-md') args.outMd = path.resolve(argv[++i]);
    else throw new Error(`Unknown flag: ${a}`);
  }
  args.marrow = args.marrow ? path.resolve(args.marrow) : resolveRepoBinary('MARROW_BIN', 'build/marrow');
  args.marrowd = args.marrowd ? path.resolve(args.marrowd) : resolveRepoBinary('MARROW_DAEMON_BIN', 'build/marrowd');
  args.chromium = path.resolve(args.chromium);
  if (args.lightpanda === 'none' || args.lightpanda === '') {
    args.lightpanda = '';
  } else {
    args.lightpanda = path.resolve(args.lightpanda);
    if (!fs.existsSync(args.lightpanda)) args.lightpanda = '';
  }
  args.playwrightMcp = resolvePlaywrightMcp(args.playwrightMcp);

  if (!args.modes) {
    args.modes = [
      'marrow-cdp-dom',
      'marrow-cdp-ax',
      ...(args.lightpanda ? ['lightpanda-cdp-dom', 'lightpanda-cdp-ax'] : []),
      'chromium-cdp-dom',
      'chromium-cdp-ax',
      'marrow-mcp-compact',
      'marrow-mcp-default',
      ...(args.playwrightMcp ? ['chromium-pw-mcp'] : []),
      ...(args.playwrightMcp && args.lightpanda ? ['lightpanda-pw-mcp'] : []),
    ];
  }

  if (!args.outJson) {
    args.outJson = path.join(__dirname, smoke ? 'compare_smoke_results.json' : 'compare_results.json');
  }
  if (!args.outMd) {
    args.outMd = path.join(__dirname, smoke ? 'COMPARE_SMOKE_REPORT.md' : 'COMPARE_REPORT.md');
  }
  for (const [k, p] of Object.entries({
    marrow: args.marrow,
    marrowd: args.marrowd,
    chromium: args.chromium,
  })) {
    if (!fs.existsSync(p)) throw new Error(`Missing required binary for ${k}: ${p}`);
  }
  if (args.modes.some(m => m.startsWith('lightpanda-')) && !args.lightpanda) {
    throw new Error('Lightpanda mode requested but lightpanda binary not found');
  }
  if (args.modes.some(m => m.endsWith('-pw-mcp')) && !args.playwrightMcp) {
    throw new Error('@playwright/mcp mode requested but playwright-mcp binary not found (install into /tmp/pw-mcp-bench or pass --playwright-mcp)');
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

function spawnTracked(bin, args, env, stdio = ['ignore', 'pipe', 'pipe'], extraOpts = {}) {
  const proc = spawn(bin, args, { env, stdio, ...extraOpts });
  activeProcs.add(proc);
  proc.err = '';
  if (proc.stderr) {
    proc.stderr.on('data', d => { proc.err = (proc.err + d.toString('utf8')).slice(-2000); });
  }
  if (proc.stdin) proc.stdin.on('error', () => {});
  proc.on('error', e => { proc.err += e.message; });
  proc.finished = new Promise(res => {
    proc.on('close', (code, signal) => {
      activeProcs.delete(proc);
      res({ code, signal });
    });
  });
  return proc;
}

async function killTree(procs, timeoutMs = 4000) {
  const roots = procs.filter(Boolean);
  for (const p of roots) {
    if (p.stdin && !p.stdin.destroyed) {
      try { p.stdin.end(); } catch {}
    }
  }
  for (const p of roots) {
    if (p.exitCode === null && p.signalCode === null) {
      try { p.kill('SIGTERM'); } catch {}
    }
  }
  const killer = setTimeout(() => {
    for (const p of roots) {
      for (const pid of collectTreePids([p.pid])) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      if (p.exitCode === null && p.signalCode === null) {
        try { p.kill('SIGKILL'); } catch {}
      }
    }
  }, timeoutMs);
  await Promise.all(roots.map(p => p.finished.catch(() => {})));
  clearTimeout(killer);
  await sleep(80);
}

function collectBinaryMetadata(args) {
  const safeExec = (bin, argv) => {
    try { return execFileSync(bin, argv, { encoding: 'utf8', timeout: 5000 }).trim(); }
    catch (e) { return String(e.stdout || e.stderr || '').trim(); }
  };
  const gitCommit = (() => {
    for (const dir of [path.resolve(path.dirname(args.marrow), '..'), REPO_ROOT]) {
      try {
        const rev = execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
        if (rev) return rev;
      } catch {}
    }
    return 'unknown';
  })();
  const marrowVer = safeExec(args.marrow, ['--version']);
  const chVer = safeExec(args.chromium, ['--version']);
  const meta = {
    git_commit: gitCommit,
    marrow: {
      path: portablePath(args.marrow),
      version: `${marrowVer} (${gitCommit})`,
      sha256: sha256(fs.readFileSync(args.marrow)),
      size_bytes: fs.statSync(args.marrow).size,
    },
    marrowd: {
      path: portablePath(args.marrowd),
      sha256: sha256(fs.readFileSync(args.marrowd)),
      size_bytes: fs.statSync(args.marrowd).size,
    },
    lightpanda: args.lightpanda ? {
      path: portablePath(args.lightpanda),
      version: `Lightpanda ${safeExec(args.lightpanda, ['version'])}`,
      sha256: sha256(fs.readFileSync(args.lightpanda)),
      size_bytes: fs.statSync(args.lightpanda).size,
    } : null,
    chromium: {
      path: portablePath(args.chromium),
      version: chVer,
      sha256: sha256(fs.readFileSync(args.chromium)),
      size_bytes: fs.statSync(args.chromium).size,
    },
    playwright_mcp: args.playwrightMcp ? {
      path: portablePath(args.playwrightMcp),
      version: `@playwright/mcp ${safeExec(args.playwrightMcp, ['--version'])}`,
    } : null,
  };
  return meta;
}

// =============================================================================
// Raw Stdio JSON-RPC MCP Client for `@playwright/mcp`
// =============================================================================
class PlaywrightMcpClient {
  constructor(proc) {
    this.proc = proc;
    this.seq = 0;
    this.pending = new Map();
    this.broken = false;
    const rl = createInterface({ input: proc.stdout });
    rl.on('line', line => {
      if (!line.trim()) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (!Object.hasOwn(msg, 'id')) return;
      const w = this.pending.get(msg.id);
      if (!w) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        w.reject(new Error(`Playwright MCP RPC error: ${JSON.stringify(msg.error)}`));
      } else {
        w.resolve(msg.result);
      }
    });
    proc.on('close', () => {
      this.broken = true;
      for (const [, w] of this.pending) {
        w.reject(new Error(`Playwright MCP exited: ${proc.err || 'no stderr'}`));
      }
      this.pending.clear();
    });
  }

  rpc(method, params = {}, notify = false, timeoutMs = 15000) {
    if (this.broken || this.proc.exitCode !== null || this.proc.signalCode !== null) {
      return Promise.reject(new Error('Playwright MCP unavailable'));
    }
    const id = ++this.seq;
    const payload = notify
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id, method, params };
    const line = JSON.stringify(payload) + '\n';
    if (notify) {
      this.proc.stdin.write(line);
      return Promise.resolve(null);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Playwright MCP timeout (${timeoutMs}ms) on ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject: e => { clearTimeout(timer); reject(e); },
      });
      this.proc.stdin.write(line);
    });
  }

  async init() {
    const res = await this.rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'marrow-eval-compare', version: '1.0' },
    });
    await this.rpc('notifications/initialized', {}, true);
    return res?.serverInfo || {};
  }

  async callTool(name, args, timeoutMs = 15000) {
    const res = await this.rpc('tools/call', { name, arguments: args }, false, timeoutMs);
    const text = (res?.content || [])
      .map(c => (typeof c.text === 'string' ? c.text : JSON.stringify(c)))
      .join('\n');
    const bytes = Buffer.byteLength(text, 'utf8');
    if (res?.isError) {
      const firstErr = text.split('\n').find(l => l.trim() && !l.startsWith('###')) || text;
      const e = new Error(sanitizeText(firstErr).slice(0, 260));
      e.toolBytes = bytes;
      e.toolText = text;
      throw e;
    }
    return { text, bytes };
  }
}

function parsePlaywrightEvalResult(text) {
  const m = text.match(/### Result\r?\n([\s\S]*?)(?:\r?\n### |\r?\n*$)/);
  if (!m) throw new Error(`Could not parse browser_evaluate result: ${text.slice(0, 200)}`);
  return JSON.parse(m[1].trim());
}

function pwHasInlineObservation(text) {
  return text.includes('```yaml') || text.includes('### Snapshot changes since');
}

function findFrameRefInSnapshot(snapshotText, role, label) {
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(`${esc(role)}\\s+"${esc(label)}"[^\\n]*\\[ref=([^\\]]+)\\]`);
  const m = snapshotText.match(rx);
  if (!m) throw new Error(`Playwright snapshot missing ${role} "${label}" ref`);
  return m[1];
}

// =============================================================================
// 15 WebArena / Mind2Web-Modeled Multi-Step Tasks (Exact Parity Across Engines)
// =============================================================================
function buildCompareTasks(mainOrigin) {
  return [
    // --- 1. E-Commerce / Shopping (5 tasks) ---
    {
      id: 'T01_ecom_search_filter_sort',
      evalId: 'A01_ecom_search_filter_sort',
      category: 'E-Commerce',
      title: 'Search catalog, filter Electronics, sort price ascending',
      steps: [
        { kind: 'open', url: `${mainOrigin}/shop`, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'label="Search"', cdpSel: '#shop-q', value: 'keyboard', marrow: { snapshot: false }, observe: false },
        { kind: 'select', marrowRef: 'label="Category"', cdpSel: '#shop-cat', value: 'Electronics', marrow: { snapshot: false }, observe: false },
        { kind: 'select', marrowRef: 'label="Sort By"', cdpSel: '#shop-sort', value: 'price-asc', marrow: { snapshot: false }, observe: false },
        { kind: 'observe', marrow: { scope: '#shop-summary' }, pwScope: '#shop-summary', observe: true },
      ],
      verifyExpr: "({ summary: document.getElementById('shop-summary')?.textContent || '', count: document.querySelectorAll('#product-list li').length })",
      verify(v) {
        return v && v.count === 3 &&
          v.summary.includes('Showing 3 products') &&
          v.summary.includes('Compact 65% Keyboard ($79)');
      },
    },
    {
      id: 'T02_ecom_variant_cart_promo',
      evalId: 'A02_ecom_variant_cart_promo',
      category: 'E-Commerce',
      title: 'Select variants, persist cart in localStorage, apply SAVE20 promo & checkout',
      steps: [
        { kind: 'open', url: `${mainOrigin}/shop/product/kb-pro`, marrow: { interactive: true }, observe: true },
        { kind: 'select', marrowRef: 'label="Switch Type"', cdpSel: '#sw-sel', value: 'Tactile Brown', marrow: { snapshot: false }, observe: false },
        { kind: 'select', marrowRef: 'label="Color"', cdpSel: '#col-sel', value: 'Slate', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'label="Quantity"', cdpSel: '#qty-in', value: '2', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Add to Cart"]', cdpSel: '#add-var-btn', marrow: { snapshot: false }, observe: false },
        { kind: 'open', url: `${mainOrigin}/shop/cart`, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'placeholder="Enter promo code"', cdpSel: '#promo-in', value: 'SAVE20', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Apply Promo"]', cdpSel: '#apply-promo', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Place Order"]', cdpSel: '#place-order', marrow: { diff: true }, observe: true },
      ],
      verifyExpr: "({ items: document.getElementById('cart-items')?.textContent || '', totals: document.getElementById('cart-totals')?.textContent || '', receipt: document.getElementById('order-receipt')?.textContent || '' })",
      verify(v) {
        return v &&
          v.items.includes('2x Pro 75% Mechanical Keyboard (Tactile Brown, Slate)') &&
          v.totals.includes('Total: $230.40') &&
          v.receipt.includes('Confirmed #ORD-9042 Total $230.40');
      },
    },
    {
      id: 'T03_ecom_order_history',
      evalId: 'A04_ecom_order_history',
      category: 'E-Commerce',
      title: 'Filter order history table to Delivered and inspect tracking',
      steps: [
        { kind: 'open', url: `${mainOrigin}/shop/account/orders`, marrow: { interactive: true }, observe: true },
        { kind: 'select', marrowRef: 'label="Order Status"', cdpSel: '#ord-filter', value: 'Delivered', marrow: { snapshot: false }, observe: false },
        { kind: 'observe', marrow: { format: 'tables' }, observe: true },
        { kind: 'click', marrowRef: 'role=button[name="View Tracking ORD-1001"]', cdpSel: '#track-1001', marrow: { diff: true }, observe: true },
      ],
      verifyExpr: "({ rows: Array.from(document.querySelectorAll('#orders-body tr')).map(tr => tr.children[0]?.textContent || ''), track: document.getElementById('track-detail')?.textContent || '' })",
      verify(v) {
        return v &&
          Array.isArray(v.rows) &&
          v.rows.length === 2 &&
          v.rows.includes('ORD-1001') &&
          v.rows.includes('ORD-1003') &&
          !v.rows.includes('ORD-1002') &&
          v.track.includes('Delivered to Front Desk');
      },
    },
    {
      id: 'T04_ecom_interactive_diff_loop',
      evalId: 'A05_ecom_interactive_diff_loop',
      category: 'E-Commerce',
      title: '5-step interactive shopping loop observing every step (-i --diff)',
      steps: [
        { kind: 'open', url: `${mainOrigin}/shop`, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'label="Search"', cdpSel: '#shop-q', value: 'mouse', marrow: { interactive: true, diff: true }, observe: true },
        { kind: 'select', marrowRef: 'label="Category"', cdpSel: '#shop-cat', value: 'Electronics', marrow: { interactive: true, diff: true }, observe: true },
        { kind: 'click', marrowRef: 'role=button[name="Add Precision Wireless Mouse"]', cdpSel: 'button[data-add="ms-ergo"]', marrow: { interactive: true, diff: true }, observe: true },
        { kind: 'click', marrowRef: 'role=button[name="Checkout Cart"]', cdpSel: '#checkout-now', marrow: { diff: true }, observe: true },
      ],
      verifyExpr: "({ cart: document.getElementById('cart-count')?.textContent || '', msg: document.getElementById('checkout-msg')?.textContent || '' })",
      verify(v) {
        return v && v.cart === '1' && v.msg === 'Order confirmed: 1 item(s) ($89)';
      },
    },
    {
      id: 'T05_ecom_markdown_compare',
      evalId: 'A06_ecom_markdown_compare',
      category: 'E-Commerce',
      title: 'Extract product comparison guide & 3-model spec matrix',
      steps: [
        { kind: 'open', url: `${mainOrigin}/shop/compare`, marrow: { format: 'markdown', main_only: true }, observe: true },
        // Marrow compact mode extracts structured JSON table in a 2nd read; CDP, default MCP, and PW-MCP already received full page in step 1.
        { kind: 'observe', marrow: { format: 'tables' }, observe: true, cdpObserve: false, defaultObserve: false, pwObserve: false },
      ],
      verifyExpr: "({ h1: document.querySelector('article h1')?.textContent || '', rows: document.querySelectorAll('article table tbody tr').length })",
      verify(v) {
        return v && v.h1.includes("2026 Mechanical Keyboard Buyer's Comparison") && v.rows === 3;
      },
    },

    // --- 2. SaaS Admin / IndexedDB / Tables (3 tasks) ---
    {
      id: 'T06_saas_idb_persist_reload',
      evalId: 'A07_saas_idb_persist_reload',
      category: 'SaaS Admin',
      title: 'IndexedDB CRUD (create 2 records, approve, persist across full reload)',
      steps: [
        { kind: 'open', url: `${mainOrigin}/saas/workspace`, marrow: { interactive: true }, observe: true },
        { kind: 'waitText', text: 'ready:0', observe: false },
        { kind: 'type', marrowRef: 'label="Record Title"', cdpSel: '#rec-title', value: 'Q4 Audit', marrow: { snapshot: false }, observe: false },
        { kind: 'select', marrowRef: 'label="Record Status"', cdpSel: '#rec-status', value: 'draft', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Save Record"]', cdpSel: '#rec-save', marrow: { snapshot: false }, observe: false },
        { kind: 'waitText', text: 'ready:1', observe: false },
        { kind: 'type', marrowRef: 'label="Record Title"', cdpSel: '#rec-title', value: 'SOC2 Review', marrow: { snapshot: false }, observe: false },
        { kind: 'select', marrowRef: 'label="Record Status"', cdpSel: '#rec-status', value: 'review', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Save Record"]', cdpSel: '#rec-save', marrow: { snapshot: false }, observe: false },
        { kind: 'waitText', text: 'ready:2', observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Approve Q4 Audit"]', cdpSel: '#rec-approve-first', marrow: { snapshot: false }, observe: false },
        { kind: 'waitText', text: 'Q4 Audit:approved', observe: false },
        { kind: 'open', url: `${mainOrigin}/saas/workspace`, marrow: { snapshot: false }, observe: false },
        { kind: 'waitText', text: 'ready:2', marrow: { snapshot: true }, observe: true },
      ],
      verifyExpr: "({ ready: document.getElementById('idb-ready')?.textContent || '', list: document.getElementById('rec-list')?.textContent || '' })",
      verify(v) {
        return v && v.ready === 'ready:2' &&
          v.list.includes('Q4 Audit:approved') &&
          v.list.includes('SOC2 Review:review');
      },
    },
    {
      id: 'T07_saas_bulk_table_filter',
      evalId: 'A08_saas_bulk_table_filter',
      category: 'SaaS Admin',
      title: 'Filter 30-member user directory (Admin + Active) and extract table',
      steps: [
        { kind: 'open', url: `${mainOrigin}/saas/users`, marrow: { interactive: true }, observe: true },
        { kind: 'select', marrowRef: 'label="Role Filter"', cdpSel: '#u-role', value: 'Admin', marrow: { snapshot: false }, observe: false },
        { kind: 'select', marrowRef: 'label="Status Filter"', cdpSel: '#u-stat', value: 'Active', marrow: { snapshot: false }, observe: false },
        { kind: 'observe', marrow: { format: 'tables' }, observe: true },
      ],
      verifyExpr: "({ rows: Array.from(document.querySelectorAll('#u-tbody tr')).map(tr => [tr.children[0]?.textContent, tr.children[2]?.textContent, tr.children[3]?.textContent]) })",
      verify(v) {
        return v && Array.isArray(v.rows) && v.rows.length === 4 &&
          v.rows.every(r => r[1] === 'Admin' && r[2] === 'Active');
      },
    },
    {
      id: 'T08_saas_semantic_form_entry',
      evalId: 'A09_saas_semantic_form_entry',
      category: 'SaaS Admin',
      title: 'Complete 5-field organization onboarding form and submit workspace',
      steps: [
        { kind: 'open', url: `${mainOrigin}/saas/onboarding`, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'label="Organization Name"', cdpSel: '#org-name', value: 'Acme Corp', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'label="Admin Password"', cdpSel: '#org-pw', value: 'WorkspacePass2026!', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'label="Billing Email"', cdpSel: '#org-email', value: 'billing@acme.test', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'label="Primary Region"', cdpSel: '#org-reg', value: 'us-east-1', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'placeholder="acme.cloudops.test"', cdpSel: '#org-domain', value: 'acme.cloudops.test', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Save Workspace", exact=true]', cdpSel: '#btn-save-ws', marrow: { diff: true }, observe: true },
      ],
      verifyExpr: "document.getElementById('onb-status')?.textContent || ''",
      verify(v) {
        return v === 'saved:Acme Corp|billing@acme.test|us-east-1|acme.cloudops.test|pw:set';
      },
    },

    // --- 3. Code Repo / Issue Triage (4 tasks) ---
    {
      id: 'T09_repo_browse_files',
      evalId: 'A12_repo_browse_files',
      category: 'Code Repo',
      title: 'Switch git branch to release-2.0, navigate into src/engine.ts, read source',
      steps: [
        { kind: 'open', url: `${mainOrigin}/git/acme/core`, marrow: { interactive: true }, observe: true },
        { kind: 'select', marrowRef: 'label="Switch Branch"', cdpSel: '#branch-sel', value: 'release-2.0', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Go to Branch"]', cdpSel: '#go-branch', expectNav: true, marrow: { interactive: true }, observe: true },
        { kind: 'click', marrowRef: 'text="src/engine.ts"', cdpSel: '#file-tree a[href*="src/engine.ts"]', expectNav: true, marrow: { snapshot: false }, observe: false },
        { kind: 'observe', marrow: { format: 'markdown', main_only: true }, observe: true },
      ],
      verifyExpr: "({ h1: document.querySelector('article h1')?.textContent || '', code: document.querySelector('article code')?.textContent || '' })",
      verify(v) {
        return v && v.h1.includes('src/engine.ts (release-2.0)') && v.code.includes('ENGINE_VERSION = "2.0.0"');
      },
    },
    {
      id: 'T10_repo_filter_comment_issue',
      evalId: 'A13_repo_filter_comment_issue',
      category: 'Code Repo',
      title: 'Filter open issues, navigate to #104, POST comment & verify server persistence',
      steps: [
        { kind: 'open', url: `${mainOrigin}/git/acme/core/issues`, marrow: { interactive: true }, observe: true },
        { kind: 'select', marrowRef: 'label="State"', cdpSel: '#iss-st', value: 'open', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'label="Filter Issues"', cdpSel: '#iss-q', value: 'memory', marrow: { interactive: true, diff: true }, observe: true },
        { kind: 'click', marrowRef: 'role=link[name="#104 Reduce worker memory RSS during idle eviction"]', cdpSel: '#iss-list a[href="/git/acme/core/issues/104"]', expectNav: true, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'label="Add a comment"', cdpSel: '#c-input', value: 'Verified RSS drops below 260 MB after trim.', marrow: { snapshot: false }, observe: false },
        // Marrow compact mode uses deterministic `act --settled` to wait for the POST fetch + DOM settle in 1 tool call!
        { kind: 'click', marrowRef: 'role=button[name="Post Comment"]', cdpSel: '#c-submit', marrow: { settled: true, interactive: true }, observe: false, compactObserve: true },
        { kind: 'waitText', text: 'Verified RSS drops below 260 MB', marrow: { snapshot: true }, skipOnCompact: true, observe: true },
      ],
      verifyExpr: "document.getElementById('comments-box')?.textContent || ''",
      verify(v, srvStats) {
        return typeof v === 'string' &&
          v.includes('Verified RSS drops below 260 MB after trim.') &&
          srvStats.repoComments.length === 1;
      },
    },
    {
      id: 'T11_repo_label_triage',
      evalId: 'A14_repo_label_triage',
      category: 'Code Repo',
      title: 'Apply issue labels (bug, p1-high) and assign to alice',
      steps: [
        { kind: 'open', url: `${mainOrigin}/git/acme/core/issues/107`, marrow: { interactive: true }, observe: true },
        { kind: 'click', marrowRef: '#lbl-bug', cdpSel: '#lbl-bug', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: '#lbl-p1', cdpSel: '#lbl-p1', marrow: { snapshot: false }, observe: false },
        { kind: 'select', marrowRef: 'label="Assignee"', cdpSel: '#assign-sel', value: 'alice', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Apply Triage"]', cdpSel: '#apply-triage', marrow: { diff: true }, observe: true },
      ],
      verifyExpr: "document.getElementById('triage-summary')?.textContent || ''",
      verify(v) {
        return v === 'Labels: bug,p1-high | Assignee: alice';
      },
    },
    {
      id: 'T12_repo_markdown_readme',
      evalId: 'A15_repo_markdown_readme',
      category: 'Code Repo',
      title: 'Extract repository README & release compatibility table',
      steps: [
        { kind: 'open', url: `${mainOrigin}/git/acme/core/readme`, marrow: { format: 'markdown', main_only: true }, observe: true },
        { kind: 'observe', marrow: { format: 'tables' }, observe: true, cdpObserve: false, defaultObserve: false, pwObserve: false },
      ],
      verifyExpr: "({ h1: document.querySelector('article h1')?.textContent || '', rows: document.querySelectorAll('article table tbody tr').length })",
      verify(v) {
        return v && v.h1.includes('acme/core') && v.rows === 2;
      },
    },

    // --- 4. Community Forum (1 task) ---
    {
      id: 'T13_forum_search_upvote_reply',
      evalId: 'A17_forum_search_upvote_reply',
      category: 'Community Forum',
      title: 'Search forum threads, open Wasm discussion, upvote & post reply',
      steps: [
        { kind: 'open', url: `${mainOrigin}/forum`, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'label="Search Threads"', cdpSel: '#f-q', value: 'Wasm', marrow: { interactive: true, diff: true }, observe: true },
        { kind: 'click', marrowRef: 'text="Zero-JIT Wasm in Agent Browsers"', cdpSel: '#f-list a[href="/forum/thread/wasm"]', expectNav: true, marrow: { interactive: true }, observe: true },
        { kind: 'click', marrowRef: 'role=button[name="Upvote Thread"]', cdpSel: '#upvote-btn', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'label="Write Reply"', cdpSel: '#reply-in', value: 'Great zero-JIT benchmark!', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Post Reply"]', cdpSel: '#reply-btn', marrow: { diff: true }, observe: true },
      ],
      verifyExpr: "({ votes: document.getElementById('vote-count')?.textContent || '', replies: document.getElementById('replies-list')?.textContent || '' })",
      verify(v) {
        return v && v.votes === '42' && v.replies.includes('Great zero-JIT benchmark!');
      },
    },

    // --- 5. Iframes & Shadow DOM (2 tasks) ---
    {
      id: 'T14_shadow_slotted_checkout',
      evalId: 'A23_shadow_slotted_checkout',
      category: 'Iframes & Shadow DOM',
      title: 'Pierce open Shadow DOM slotted checkout widget & handle composed event',
      steps: [
        { kind: 'open', url: `${mainOrigin}/embed/shadow-checkout`, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'label="Receipt Email"', cdpShadow: { host: '#checkout-host', sel: '#sh-mail' }, value: 'ada@marrow.test', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Complete Shadow Order"]', cdpShadow: { host: '#checkout-host', sel: '#sh-go' }, marrow: { diff: true }, observe: true },
      ],
      verifyExpr: "document.getElementById('shadow-result')?.textContent || ''",
      verify(v) {
        return v === 'order:shadow-confirmed:ada@marrow.test';
      },
    },
    {
      id: 'T15_iframe_same_origin_payment',
      evalId: 'A21_iframe_same_origin_payment',
      category: 'Iframes & Shadow DOM',
      title: 'Fill same-origin embedded payment iframe & verify bidirectional postMessage',
      steps: [
        { kind: 'open', url: `${mainOrigin}/embed/checkout`, marrow: { interactive: true }, observe: true },
        { kind: 'type', marrowRef: 'label="Cardholder Name"', cdpFrame: { frame: '#pay-iframe', sel: '#card-holder' }, pwFrame: { role: 'textbox', label: 'Cardholder Name' }, value: 'Ada Lovelace', marrow: { snapshot: false }, observe: false },
        { kind: 'type', marrowRef: 'label="Postal Code"', cdpFrame: { frame: '#pay-iframe', sel: '#card-zip' }, pwFrame: { role: 'textbox', label: 'Postal Code' }, value: '94107', marrow: { snapshot: false }, observe: false },
        { kind: 'click', marrowRef: 'role=button[name="Authorize Payment"]', cdpFrame: { frame: '#pay-iframe', sel: '#auth-pay' }, pwFrame: { role: 'button', label: 'Authorize Payment' }, waitPostMsg: 'authorized:TXN-4021:Ada Lovelace:94107', marrow: { settled: true, interactive: true }, observe: true },
      ],
      verifyExpr: "(() => { const f = document.getElementById('pay-iframe'); const doc = f && f.contentDocument; return { parent: document.getElementById('pay-status')?.textContent || '', ack: doc ? (doc.getElementById('frame-ack')?.textContent || '') : null }; })()",
      verify(v) {
        return v && v.parent === 'authorized:TXN-4021:Ada Lovelace:94107' && v.ack === 'ack:TXN-4021';
      },
    },
  ];
}

// =============================================================================
// Engine Launchers & Protocol-Matched Step Drivers
// =============================================================================
async function launchBenchEngine(mode, taskCount, args) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `marrow-eval-cmp-${mode}-`));
  fs.chmodSync(workDir, 0o700);
  const baseEnv = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
  };
  if (process.env.LD_LIBRARY_PATH) baseEnv.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH;

  const procs = [];
  const cdps = [];
  const t0 = performance.now();

  try {
    // -------------------------------------------------------------------------
    // 1. Marrow Native MCP (`marrow-mcp-compact` & `marrow-mcp-default`)
    // -------------------------------------------------------------------------
    if (mode === 'marrow-mcp-compact' || mode === 'marrow-mcp-default') {
      const isCompact = mode === 'marrow-mcp-compact';
      const sock = path.join(workDir, 'm.sock');
      const vault = path.join(workDir, 'vault.db');
      const daemonEnv = { ...baseEnv, MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
      const daemon = spawnTracked(args.marrowd, ['--socket', sock, '--vault', vault, '--threads', '4', '--max-workers', '32'], daemonEnv);
      procs.push(daemon);
      for (let i = 0; i < 400 && !fs.existsSync(sock) && daemon.exitCode === null; i++) await sleep(10);
      if (!fs.existsSync(sock)) throw new Error(`marrowd failed to bind socket: ${daemon.err}`);

      const mcpProc = spawnTracked(args.marrow, ['--socket', sock, 'mcp', '--profile', 'core'], baseEnv, ['pipe', 'pipe', 'pipe']);
      procs.push(mcpProc);
      const mcp = new McpClient(mcpProc, 'p1');
      await mcp.init();
      await mcp.tool('profile_create', { count: taskCount });
      const bootMs = round2(performance.now() - t0);
      const rootPids = procs.map(p => p.pid);
      const idleMem = sampleMemory(rootPids);

      const evictProfile = profile => new Promise(resolve => {
        const s = net.connect(sock, () => {
          s.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'evict', params: { profile } })}\n`);
        });
        s.on('data', () => { try { s.end(); } catch {} resolve(); });
        s.on('error', () => resolve());
        s.setTimeout(2000, () => { try { s.destroy(); } catch {} resolve(); });
      });

      return {
        mode,
        protocol: 'mcp',
        engine: 'marrow',
        obsMode: isCompact ? 'mcp-compact' : 'mcp-default',
        bootMs,
        idleMem,
        rootPids,
        async runTask(task, idx, srvStats) {
          const profile = `p${idx + 1}`;
          let totalBytes = 0;
          let obsSteps = 0;
          const stepMetrics = [];
          const tTask0 = performance.now();
          let errMsg = null;
          let passed = false;

          try {
            for (const step of task.steps) {
              if (isCompact && step.skipOnCompact) continue;
              if (!isCompact && step.kind === 'observe' && step.defaultObserve === false) continue;

              const tS0 = performance.now();
              const opts = isCompact ? (step.marrow || {}) : {};
              const didObserve = isCompact
                ? Boolean(step.compactObserve !== undefined ? step.compactObserve : step.observe)
                : true;
              let res;
              if (step.kind === 'open') {
                res = await mcp.toolWithBytes('open', { profile, url: step.url, ...opts });
              } else if (step.kind === 'type') {
                res = await mcp.toolWithBytes('act', { profile, action: 'type', ref: step.marrowRef, value: step.value, ...opts });
              } else if (step.kind === 'select') {
                res = await mcp.toolWithBytes('act', { profile, action: 'select', ref: step.marrowRef, value: step.value, ...opts });
              } else if (step.kind === 'click') {
                res = await mcp.toolWithBytes('act', { profile, action: 'click', ref: step.marrowRef, ...opts });
              } else if (step.kind === 'observe') {
                res = await mcp.toolWithBytes('snapshot', { profile, ...opts });
              } else if (step.kind === 'waitText') {
                res = await mcp.toolWithBytes('wait', { profile, text: step.text, timeout_ms: 5000, ...opts });
              }
              const bytes = res.bytes;
              totalBytes += bytes;
              if (didObserve) obsSteps++;
              stepMetrics.push({ kind: step.kind, observe: didObserve, bytes, ms: round2(performance.now() - tS0) });
            }

            const verifyRaw = await mcp.tool('act', { profile, action: 'eval', ref: task.verifyExpr });
            const verifyVal = JSON.parse(verifyRaw).value;
            passed = Boolean(task.verify(verifyVal, srvStats));
            if (!passed) errMsg = `verification mismatch: ${JSON.stringify(verifyVal).slice(0, 220)}`;
          } catch (e) {
            errMsg = sanitizeText(e.message || e).slice(0, 280);
          }

          const wallMs = round2(performance.now() - tTask0);
          const mem = sampleMemory(rootPids);
          await evictProfile(profile);
          return {
            id: task.id,
            category: task.category,
            passed,
            error: errMsg,
            wall_ms: wallMs,
            bytes: totalBytes,
            tokens_est: Math.ceil(totalBytes / 4),
            obs_steps: obsSteps,
            steps: stepMetrics,
            memory: mem,
          };
        },
        async stop() {
          await killTree(procs);
          fs.rmSync(workDir, { recursive: true, force: true });
        },
      };
    }

    // -------------------------------------------------------------------------
    // 2. Official `@playwright/mcp` (Chromium & Lightpanda)
    // -------------------------------------------------------------------------
    if (mode === 'chromium-pw-mcp' || mode === 'lightpanda-pw-mcp') {
      const isLightpanda = mode === 'lightpanda-pw-mcp';
      let pwArgs;
      if (isLightpanda) {
        const port = await getFreePort();
        const lp = spawnTracked(
          args.lightpanda,
          ['serve', '--host', '127.0.0.1', '--port', String(port), '--cdp-max-connections', '64'],
          baseEnv,
        );
        procs.push(lp);
        let ver = null;
        for (let i = 0; i < 400 && lp.exitCode === null; i++) {
          try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; }
          catch { await sleep(15); }
        }
        if (!ver) throw new Error(`lightpanda CDP failed to start: ${lp.err}`);
        pwArgs = [
          '--cdp-endpoint', `http://127.0.0.1:${port}`,
          '--timeout-action', '3000',
          '--timeout-navigation', '4000',
        ];
      } else {
        pwArgs = [
          '--executable-path', args.chromium,
          '--headless',
          '--no-sandbox',
          '--isolated',
          '--timeout-action', '5000',
          '--timeout-navigation', '10000',
        ];
      }

      const pwProc = spawnTracked(args.playwrightMcp, pwArgs, baseEnv, ['pipe', 'pipe', 'pipe'], { cwd: workDir });
      procs.push(pwProc);
      const pw = new PlaywrightMcpClient(pwProc);
      await pw.init();

      // Warm browser launch on Chromium so bootMs includes Chromium startup (fair to marrowd + chrome CDP boot)
      if (!isLightpanda) {
        await pw.callTool('browser_navigate', { url: 'about:blank' }, 15000);
      }

      const bootMs = round2(performance.now() - t0);
      const rootPids = procs.map(p => p.pid);
      const idleMem = sampleMemory(rootPids);

      return {
        mode,
        protocol: 'mcp',
        engine: isLightpanda ? 'lightpanda' : 'chromium',
        obsMode: 'playwright-mcp',
        bootMs,
        idleMem,
        rootPids,
        async runTask(task, idx, srvStats) {
          let totalBytes = 0;
          let obsSteps = 0;
          const stepMetrics = [];
          let errMsg = null;
          let passed = false;
          let activeMem = null;
          let openedIsolatedTab = false;

          // Uncounted isolated tab setup on Chromium (mirrors Target.createBrowserContext / profile_create)
          if (!isLightpanda) {
            try {
              await pw.callTool('browser_tabs', {
                action: 'new',
                isolatedContext: `t${idx + 1}`,
                url: 'about:blank',
              }, 10000);
              openedIsolatedTab = true;
            } catch (e) {
              errMsg = sanitizeText(e.message || e).slice(0, 280);
            }
          }

          const tTask0 = performance.now();
          let lastSnapText = '';
          let wallMs = 0;

          try {
            if (errMsg) throw new Error(errMsg);
            for (const step of task.steps) {
              if (step.kind === 'observe' && step.pwObserve === false) continue;

              const tS0 = performance.now();
              const shouldObserve = step.pwObserve !== undefined ? step.pwObserve : Boolean(step.observe);
              let stepBytes = 0;

              const resolvePwTarget = () => {
                if (step.pwFrame) {
                  return findFrameRefInSnapshot(lastSnapText, step.pwFrame.role, step.pwFrame.label);
                }
                if (step.cdpShadow) return step.cdpShadow.sel;
                return step.cdpSel;
              };

              if (step.kind === 'open') {
                const r = await pw.callTool('browser_navigate', { url: step.url }, isLightpanda ? 5000 : 12000);
                stepBytes += r.bytes;
                if (shouldObserve && !pwHasInlineObservation(r.text)) {
                  const s = await pw.callTool('browser_snapshot', {}, 10000);
                  stepBytes += s.bytes;
                  lastSnapText = s.text;
                } else if (pwHasInlineObservation(r.text)) {
                  lastSnapText = r.text;
                }
              } else if (step.kind === 'type') {
                const target = resolvePwTarget();
                const r = await pw.callTool('browser_type', { target, text: step.value }, 10000);
                stepBytes += r.bytes;
                if (shouldObserve && !pwHasInlineObservation(r.text)) {
                  const s = await pw.callTool('browser_snapshot', {}, 10000);
                  stepBytes += s.bytes;
                  lastSnapText = s.text;
                }
              } else if (step.kind === 'select') {
                const target = resolvePwTarget();
                const r = await pw.callTool('browser_select_option', { target, values: [step.value] }, 10000);
                stepBytes += r.bytes;
                if (shouldObserve && !pwHasInlineObservation(r.text)) {
                  const s = await pw.callTool('browser_snapshot', {}, 10000);
                  stepBytes += s.bytes;
                  lastSnapText = s.text;
                }
              } else if (step.kind === 'click') {
                const target = resolvePwTarget();
                const r = await pw.callTool('browser_click', { target }, 10000);
                stepBytes += r.bytes;
                if (step.waitPostMsg) {
                  const w = await pw.callTool('browser_wait_for', { text: step.waitPostMsg, time: 4 }, 8000);
                  stepBytes += w.bytes;
                  await sleep(10);
                }
                if (shouldObserve && !pwHasInlineObservation(r.text)) {
                  const s = await pw.callTool('browser_snapshot', {}, 10000);
                  stepBytes += s.bytes;
                  lastSnapText = s.text;
                }
              } else if (step.kind === 'observe') {
                const sArgs = step.pwScope ? { target: step.pwScope } : {};
                const s = await pw.callTool('browser_snapshot', sArgs, 10000);
                stepBytes += s.bytes;
                lastSnapText = s.text;
              } else if (step.kind === 'waitText') {
                const w = await pw.callTool('browser_wait_for', { text: step.text, time: 5 }, 10000);
                stepBytes += w.bytes;
                if (shouldObserve && !pwHasInlineObservation(w.text)) {
                  const s = await pw.callTool('browser_snapshot', {}, 10000);
                  stepBytes += s.bytes;
                  lastSnapText = s.text;
                }
              }

              totalBytes += stepBytes;
              if (shouldObserve) obsSteps++;
              stepMetrics.push({ kind: step.kind, observe: shouldObserve, bytes: stepBytes, ms: round2(performance.now() - tS0) });
            }

            // Strict final DOM + server state verification (uncounted)
            const vRes = await pw.callTool('browser_evaluate', {
              format: 'json',
              function: `() => (${task.verifyExpr})`,
            }, 10000);
            const verifyVal = parsePlaywrightEvalResult(vRes.text);
            passed = Boolean(task.verify(verifyVal, srvStats));
            if (!passed) errMsg = `verification mismatch: ${JSON.stringify(verifyVal).slice(0, 220)}`;
          } catch (e) {
            if (typeof e.toolBytes === 'number') totalBytes += e.toolBytes;
            errMsg = sanitizeText(e.message || e).slice(0, 280);
          } finally {
            wallMs = round2(performance.now() - tTask0);
            activeMem = sampleMemory(rootPids);
            if (openedIsolatedTab) {
              try { await pw.callTool('browser_tabs', { action: 'close' }, 5000); } catch {}
            }
          }

          return {
            id: task.id,
            category: task.category,
            passed,
            error: errMsg,
            wall_ms: wallMs,
            bytes: totalBytes,
            tokens_est: Math.ceil(totalBytes / 4),
            obs_steps: obsSteps,
            steps: stepMetrics,
            memory: activeMem,
          };
        },
        async stop() {
          await killTree(procs);
          fs.rmSync(workDir, { recursive: true, force: true });
        },
      };
    }

    // -------------------------------------------------------------------------
    // 3. Native CDP Engines (`marrow-cdp-*`, `lightpanda-cdp-*`, `chromium-cdp-*`)
    // -------------------------------------------------------------------------
    const isMarrowCdp = mode.startsWith('marrow-cdp-');
    const isLightpanda = mode.startsWith('lightpanda-');
    const obsMode = mode.endsWith('-ax') ? 'ax' : 'dom';
    const port = await getFreePort();
    let daemon;
    let ver = null;

    if (isMarrowCdp) {
      const sock = path.join(workDir, 'm.sock');
      const vault = path.join(workDir, 'vault.db');
      const daemonEnv = { ...baseEnv, MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
      daemon = spawnTracked(
        args.marrowd,
        ['--socket', sock, '--vault', vault, '--threads', '4', '--max-workers', '32', '--cdp-port', String(port)],
        daemonEnv,
      );
      procs.push(daemon);
      const cdpFile = `${sock}.cdp`;
      for (let i = 0; i < 400 && !fs.existsSync(cdpFile) && daemon.exitCode === null; i++) {
        await sleep(10);
      }
      if (!fs.existsSync(cdpFile)) throw new Error(`marrowd CDP failed to start: ${daemon.err}`);
      const cdpUrl = new URL(fs.readFileSync(cdpFile, 'utf8').trim());
      const token = cdpUrl.pathname.split('/')[1];
      ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
    } else if (isLightpanda) {
      daemon = spawnTracked(
        args.lightpanda,
        ['serve', '--host', '127.0.0.1', '--port', String(port), '--cdp-max-connections', '64'],
        baseEnv,
      );
      procs.push(daemon);
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; }
        catch { await sleep(15); }
      }
      if (!ver) throw new Error(`${mode} CDP failed to start: ${daemon.err}`);
    } else {
      const needsHeadlessNew = !path.basename(args.chromium).includes('headless-shell');
      const chromeArgs = [
        ...(needsHeadlessNew ? ['--headless=new'] : []),
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-background-networking',
        '--disable-default-apps',
        '--disable-extensions',
        '--metrics-recording-only',
        '--no-first-run',
        '--remote-debugging-address=127.0.0.1',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${workDir}/profile`,
      ];
      daemon = spawnTracked(args.chromium, chromeArgs, baseEnv);
      procs.push(daemon);
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; }
        catch { await sleep(15); }
      }
      if (!ver) throw new Error(`${mode} CDP failed to start: ${daemon.err}`);
    }

    const bootMs = round2(performance.now() - t0);
    const rootPids = procs.map(p => p.pid);
    const idleMem = sampleMemory(rootPids);

    // Chromium shares one multiplexed browser WS cleanly; Lightpanda and Marrow CDP use 1 WS per context.
    const perTaskWs = isLightpanda || isMarrowCdp;
    let sharedCdp = null;
    if (!perTaskWs) {
      sharedCdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
      cdps.push(sharedCdp);
    }

    const observeCdp = async (cdp, sessionId) => {
      if (obsMode === 'dom') {
        const doc = await cdp.send('DOM.getDocument', { depth: -1 }, sessionId);
        const html = await cdp.send('DOM.getOuterHTML', { nodeId: doc.root.nodeId }, sessionId);
        return Buffer.byteLength(html.outerHTML, 'utf8');
      }
      const ax = await cdp.send('Accessibility.getFullAXTree', {}, sessionId);
      return Buffer.byteLength(JSON.stringify(ax), 'utf8');
    };

    const resolveTargetExpr = step => {
      if (step.cdpShadow) {
        return `(() => {
          const host = document.querySelector(${JSON.stringify(step.cdpShadow.host)});
          if (!host || !host.shadowRoot) throw new Error('missing shadowRoot on ' + ${JSON.stringify(step.cdpShadow.host)});
          const el = host.shadowRoot.querySelector(${JSON.stringify(step.cdpShadow.sel)});
          if (!el) throw new Error('missing shadow element ' + ${JSON.stringify(step.cdpShadow.sel)});
          return el;
        })()`;
      }
      if (step.cdpFrame) {
        return `(() => {
          const fr = document.querySelector(${JSON.stringify(step.cdpFrame.frame)});
          if (!fr) throw new Error('missing iframe ' + ${JSON.stringify(step.cdpFrame.frame)});
          const doc = fr.contentDocument;
          if (!doc) throw new Error('iframe ' + ${JSON.stringify(step.cdpFrame.frame)} + ' contentDocument is null (sub-document not loaded)');
          const el = doc.querySelector(${JSON.stringify(step.cdpFrame.sel)});
          if (!el) throw new Error('missing iframe element ' + ${JSON.stringify(step.cdpFrame.sel)});
          return el;
        })()`;
      }
      return `(() => {
        const el = document.querySelector(${JSON.stringify(step.cdpSel)});
        if (!el) throw new Error('missing element ' + ${JSON.stringify(step.cdpSel)});
        return el;
      })()`;
    };

    const cdpClickAsync = async (cdp, sessionId, targetExpr, expectNav) => {
      const expr = `new Promise((res, rej) => { try { const el = ${targetExpr}; el.click(); setTimeout(() => res(true), 0); } catch (e) { rej(e); } })`;
      try {
        const r = await cdp.send('Runtime.evaluate', {
          expression: expr,
          returnByValue: true,
          awaitPromise: true,
        }, sessionId);
        if (r && r.exceptionDetails) {
          const desc = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'JS exception';
          if (expectNav && /Execution context|navigated/i.test(desc)) return;
          throw new Error(desc);
        }
      } catch (e) {
        if (expectNav && /Execution context|navigated/i.test(String(e.message || e))) return;
        throw e;
      }
    };

    const waitBodyText = async (cdp, sessionId, needle, timeoutMs = 5000) => {
      const r = await cdp.send('Runtime.evaluate', {
        expression: `new Promise((res, rej) => {
          const needle = ${JSON.stringify(needle)};
          const deadline = Date.now() + ${Number(timeoutMs)};
          const check = () => {
            if ((document.body && document.body.textContent || '').includes(needle)) return res(true);
            if (Date.now() >= deadline) return rej(new Error('waitText timeout for ' + JSON.stringify(needle)));
            setTimeout(check, 5);
          };
          check();
        })`,
        returnByValue: true,
        awaitPromise: true,
      }, sessionId, timeoutMs + 2000);
      if (r && r.exceptionDetails) {
        const desc = r.exceptionDetails.exception?.description || r.exceptionDetails.text || `waitText timeout for ${JSON.stringify(needle)}`;
        throw new Error(desc);
      }
      if (r?.result?.value !== true) {
        throw new Error(`waitText timeout for ${JSON.stringify(needle)}`);
      }
    };

    return {
      mode,
      protocol: 'cdp',
      engine: isMarrowCdp ? 'marrow' : (isLightpanda ? 'lightpanda' : 'chromium'),
      obsMode: `cdp-${obsMode}`,
      bootMs,
      idleMem,
      rootPids,
      async runTask(task, _idx, srvStats) {
        const cdp = perTaskWs ? await CdpClient.connect(ver.webSocketDebuggerUrl) : sharedCdp;
        if (perTaskWs) cdps.push(cdp);
        const { browserContextId } = await cdp.send('Target.createBrowserContext');
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);

        let totalBytes = 0;
        let obsSteps = 0;
        const stepMetrics = [];
        const tTask0 = performance.now();
        let errMsg = null;
        let passed = false;
        let activeMem = null;
        let wallMs = 0;

        try {
          for (const step of task.steps) {
            const tS0 = performance.now();
            const shouldObserve = step.cdpObserve !== undefined ? step.cdpObserve : Boolean(step.observe);

            if (step.kind === 'open') {
              await cdp.navigate(step.url, sessionId);
            } else if (step.kind === 'type') {
              const target = resolveTargetExpr(step);
              await cdp.evalJson(
                `(() => { const el = ${target}; el.value = ${JSON.stringify(step.value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
                sessionId,
              );
            } else if (step.kind === 'select') {
              const target = resolveTargetExpr(step);
              await cdp.evalJson(
                `(() => { const el = ${target}; el.value = ${JSON.stringify(step.value)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
                sessionId,
              );
            } else if (step.kind === 'click') {
              const target = resolveTargetExpr(step);
              if (step.expectNav) {
                const loadP = cdp.waitEvent(
                  m => m.sessionId === sessionId && m.method === 'Page.loadEventFired',
                  10000,
                );
                loadP.catch(() => {});
                await cdpClickAsync(cdp, sessionId, target, true);
                await loadP;
              } else {
                await cdpClickAsync(cdp, sessionId, target, false);
              }
              if (step.waitPostMsg) {
                await waitBodyText(cdp, sessionId, step.waitPostMsg, 4000);
                await sleep(10);
              }
            } else if (step.kind === 'waitText') {
              await waitBodyText(cdp, sessionId, step.text, 5000);
            }

            let bytes = 0;
            if (shouldObserve) {
              bytes = await observeCdp(cdp, sessionId);
              totalBytes += bytes;
              obsSteps++;
            }
            stepMetrics.push({ kind: step.kind, observe: shouldObserve, bytes, ms: round2(performance.now() - tS0) });
          }

          const verifyVal = await cdp.evalJson(task.verifyExpr, sessionId);
          passed = Boolean(task.verify(verifyVal, srvStats));
          if (!passed) errMsg = `verification mismatch: ${JSON.stringify(verifyVal).slice(0, 220)}`;
        } catch (e) {
          errMsg = sanitizeText(e.message || e).slice(0, 280);
        } finally {
          wallMs = round2(performance.now() - tTask0);
          activeMem = sampleMemory(rootPids);
          try { await cdp.send('Target.closeTarget', { targetId }); } catch {}
          try { await cdp.send('Target.disposeBrowserContext', { browserContextId }); } catch {}
          if (perTaskWs) cdp.close();
        }

        return {
          id: task.id,
          category: task.category,
          passed,
          error: errMsg,
          wall_ms: wallMs,
          bytes: totalBytes,
          tokens_est: Math.ceil(totalBytes / 4),
          obs_steps: obsSteps,
          steps: stepMetrics,
          memory: activeMem,
        };
      },
      async stop() {
        for (const c of cdps) c.close();
        await killTree(procs);
        fs.rmSync(workDir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    for (const c of cdps) c.close();
    await killTree(procs);
    fs.rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

function rotateOrder(list, r) {
  const shift = r % list.length;
  return [...list.slice(shift), ...list.slice(0, shift)];
}

function costUsd(tokens, ratePer1M) {
  return round2((tokens / 1_000_000) * ratePer1M);
}

function computeSubset(tasksSummary, runs, subsetModes) {
  const active = subsetModes.filter(m => runs.some(r => r.mode === m));
  const passingModes = active.filter(m => tasksSummary.some(t => t.by_mode[m]?.passed));
  const commonTasks = passingModes.length
    ? tasksSummary.filter(t => passingModes.every(m => t.by_mode[m]?.passed === true))
    : [];
  const commonIds = new Set(commonTasks.map(t => t.id));
  const byMode = {};
  for (const mode of active) {
    const modeRuns = runs.filter(r => r.mode === mode);
    const runWalls = modeRuns.map(r =>
      round2(r.tasks.filter(t => commonIds.has(t.id)).reduce((a, x) => a + x.wall_ms, 0))
    );
    const taskWalls = commonTasks.map(t => t.by_mode[mode]?.wall_ms_median || 0);
    const totalBytes = commonTasks.reduce((a, t) => a + (t.by_mode[mode]?.bytes || 0), 0);
    const totalTokens = commonTasks.reduce((a, t) => a + (t.by_mode[mode]?.tokens_est || 0), 0);
    const avgBytes = commonTasks.length ? Math.round(totalBytes / commonTasks.length) : 0;
    const avgTokens = commonTasks.length ? Math.round(totalTokens / commonTasks.length) : 0;

    byMode[mode] = {
      total_wall_ms_median: round2(median(runWalls) || 0),
      task_wall_ms_median: round2(median(taskWalls) || 0),
      total_bytes: totalBytes,
      total_tokens_est: totalTokens,
      avg_bytes_per_task: avgBytes,
      avg_tokens_per_task: avgTokens,
      cost_1k_runs_frontier_usd: costUsd(totalTokens * 1000, PRICING.frontier_per_1m_usd),
      cost_1k_runs_fast_usd: costUsd(totalTokens * 1000, PRICING.fast_per_1m_usd),
      cost_1k_tasks_frontier_usd: costUsd(avgTokens * 1000, PRICING.frontier_per_1m_usd),
      cost_100k_tasks_frontier_usd: costUsd(avgTokens * 100000, PRICING.frontier_per_1m_usd),
      cost_100k_tasks_fast_usd: costUsd(avgTokens * 100000, PRICING.fast_per_1m_usd),
    };
  }
  return {
    modes: active,
    passing_modes: passingModes,
    task_count: commonTasks.length,
    task_ids: commonTasks.map(t => t.id),
    by_mode: byMode,
  };
}

// =============================================================================
// Markdown Report Renderer (Separate Protocol-Matched CDP vs CDP & MCP vs MCP)
// =============================================================================
function renderMarkdown(report) {
  const {
    environment: env,
    binaries: bins,
    summary,
    cdp_common_subset: cdpCommon,
    mcp_common_subset: mcpCommon,
    tasks_summary: perTask,
    pricing,
  } = report;
  const memLabel = env.platform === 'darwin' ? 'Phys Footprint' : 'PSS';
  const modeLabel = {
    'marrow-cdp-dom': 'Marrow Native CDP (DOM)',
    'marrow-cdp-ax': 'Marrow Native CDP (AX)',
    'lightpanda-cdp-dom': 'Lightpanda 1.0.11 CDP (DOM)',
    'lightpanda-cdp-ax': 'Lightpanda 1.0.11 CDP (AX)',
    'chromium-cdp-dom': `${env.platform === 'darwin' ? 'Chrome Headless' : 'Headless Chromium'} CDP (DOM)`,
    'chromium-cdp-ax': `${env.platform === 'darwin' ? 'Chrome Headless' : 'Headless Chromium'} CDP (AX)`,
    'marrow-mcp-compact': 'Marrow Native MCP (`-i --diff` / `markdown` / `tables` / `act --settled`)',
    'marrow-mcp-default': 'Marrow Native MCP (Default Snapshot)',
    'chromium-pw-mcp': `${env.platform === 'darwin' ? 'Chrome Headless' : 'Headless Chromium'} via \`@playwright/mcp\``,
    'lightpanda-pw-mcp': 'Lightpanda 1.0.11 via `@playwright/mcp --cdp-endpoint`',
  };
  const modes = report.config.modes;
  const cdpModes = modes.filter(m => CDP_MODES.includes(m));
  const mcpModes = modes.filter(m => MCP_MODES.includes(m));
  const ratioStr = (num, den) => (den > 0 && num > 0 ? `${(num / den).toFixed(1)}x` : '—');
  const fmtInt = n => (typeof n === 'number' ? n.toLocaleString('en-US') : '—');
  const fmtUsd = n => (typeof n === 'number' ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');

  const lines = [];
  lines.push('# Protocol-Matched 15-Task WebArena-Style Agent Benchmark: CDP-vs-CDP & MCP-vs-MCP');
  lines.push('');
  lines.push(`> Generated directly from [\`${path.basename(report.output_json)}\`](./${path.basename(report.output_json)}) · Mode: \`${report.mode}\` · Interleaved rounds: \`${report.config.rounds}\` · Recorded: \`${report.started_at}\` -> \`${report.finished_at}\``);
  lines.push('');
  lines.push('## 1. Environment & Binary Provenance');
  lines.push('');
  lines.push('| Property | Value |');
  lines.push('|---|---|');
  lines.push(`| Host / OS | \`${env.platform}\` \`${env.arch}\`, kernel \`${env.kernel}\` |`);
  lines.push(`| CPU & Memory | ${env.cpu_cores} cores, ${env.total_ram_gib} GiB RAM, \`CLK_TCK=${env.clk_tck}\`, Node.js \`${env.node_version}\` |`);
  lines.push(`| Memory Metric | ${env.platform === 'darwin' ? 'macOS `proc_pid_rusage` (`ri_phys_footprint` + `ri_resident_size` / `ps` RSS across full process tree, 16 KiB pages)' : 'Linux `/proc/<pid>/smaps_rollup` (`Pss` + `Rss` across full process tree, 4 KiB pages)'} |`);
  lines.push(`| Fixture Server | Local \`127.0.0.1\` [\`eval/agent-eval/server.mjs\`](./server.mjs) (15 multi-step WebArena/Mind2Web workflows across 5 domains, \`Cache-Control: no-store\`) |`);
  lines.push(`| Marrow | \`${bins.marrow.version}\` · \`marrow\` \`${bins.marrow.sha256.slice(0, 12)}\` · \`marrowd\` \`${bins.marrowd.sha256.slice(0, 12)}\` |`);
  if (bins.lightpanda) {
    lines.push(`| Lightpanda | \`${bins.lightpanda.version}\` · \`${bins.lightpanda.path}\` · SHA-256 \`${bins.lightpanda.sha256.slice(0, 12)}\` |`);
  }
  lines.push(`| Chromium / Chrome | \`${bins.chromium.version}\` · \`${bins.chromium.path}\` · SHA-256 \`${bins.chromium.sha256.slice(0, 12)}\` |`);
  if (bins.playwright_mcp) {
    lines.push(`| Playwright MCP | \`${bins.playwright_mcp.version}\` (stdio JSON-RPC MCP, installed out-of-tree) |`);
  }
  lines.push(`| Token & Cost Formula | \`ceil(utf8_bytes / 4)\` per step · Frontier: ${pricing.frontier_label} · Fast: ${pricing.fast_label} |`);
  lines.push('');

  // --- SECTION 2: CDP vs CDP ---
  if (cdpModes.length > 0) {
    const marrowDomCommon = cdpCommon.by_mode['marrow-cdp-dom'];
    lines.push('## 2. Protocol-Matched Suite A — CDP vs. CDP (All 15 WebArena-Style Workflows)');
    lines.push('');
    lines.push(`> **Strict apples-to-apples CDP parity**: Every engine drives the exact same 15 workflows over raw Chrome DevTools Protocol (\`DOM.getDocument\`+\`DOM.getOuterHTML\` for DOM mode; \`Accessibility.getFullAXTree\` for AX mode). Common-passing subset below covers the **${cdpCommon.task_count}/${report.config.task_count}** tasks passed by all CDP engines (full 15/15 Marrow CDP vs. Chromium CDP totals follow immediately).`);
    lines.push('');
    lines.push(`| CDP Engine / Extraction | Verified Pass Rate | Common ${cdpCommon.task_count}-Task Wall (ms, med) | Median Task Wall (ms) | Active ${memLabel} / RSS (MiB) | Peak ${memLabel} (MiB) | Procs | Common ${cdpCommon.task_count}-Task Payload | Est. Tokens | vs. Marrow CDP DOM | Cost / 1,000 Runs ($3/1M) | Cost / 1,000 Runs ($0.50/1M) |`);
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const m of cdpModes) {
      const s = summary[m];
      const c = cdpCommon.by_mode[m];
      if (!s || !c) continue;
      lines.push(
        `| ${modeLabel[m] || m} | **${s.passed_tasks}/${s.total_tasks}** (${s.pass_rate_pct}%) | ` +
        `${c.total_wall_ms_median} | ${c.task_wall_ms_median} | ` +
        `${s.active_pss_mib_median} / ${s.active_rss_mib_median} | ${s.peak_pss_mib_median} | ${s.processes_median} | ` +
        `${fmtInt(c.total_bytes)} B | **${fmtInt(c.total_tokens_est)}** | ` +
        `${m === 'marrow-cdp-dom' ? '1.0x' : ratioStr(c.total_tokens_est, marrowDomCommon?.total_tokens_est || 0)} | ` +
        `**${fmtUsd(c.cost_1k_runs_frontier_usd)}** | ${fmtUsd(c.cost_1k_runs_fast_usd)} |`
      );
    }
    lines.push('');

    lines.push('### Full 15/15 CDP Totals (Marrow Native CDP vs. Headless Chromium CDP)');
    lines.push('');
    lines.push(`| CDP Engine / Extraction | Verified | Total 15-Task Wall (ms, med) | Active ${memLabel} / RSS (MiB) | Total 15-Task Payload | Est. Tokens | Cost / 1,000 15-Task Runs ($3/1M) | Cost / 100,000 Tasks ($3/1M) |`);
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const m of ['marrow-cdp-dom', 'marrow-cdp-ax', 'chromium-cdp-dom', 'chromium-cdp-ax']) {
      const s = summary[m];
      if (!s) continue;
      const avgTok = Math.round(s.total_tokens_est / Math.max(1, s.total_tasks));
      lines.push(
        `| ${modeLabel[m]} | **${s.passed_tasks}/${s.total_tasks}** | ${s.total_wall_ms_median} | ` +
        `${s.active_pss_mib_median} / ${s.active_rss_mib_median} | ${fmtInt(s.total_bytes)} B | **${fmtInt(s.total_tokens_est)}** | ` +
        `**${fmtUsd(s.cost_1k_runs_frontier_usd)}** | ${fmtUsd(costUsd(avgTok * 100000, pricing.frontier_per_1m_usd))} |`
      );
    }
    lines.push('');
  }

  // --- SECTION 3: MCP vs MCP ---
  if (mcpModes.length > 0) {
    const marrowCompactCommon = mcpCommon.by_mode['marrow-mcp-compact'];
    lines.push('## 3. Protocol-Matched Suite B — MCP vs. MCP (All 15 WebArena-Style Workflows)');
    lines.push('');
    lines.push(`> **Strict apples-to-apples MCP parity**: Every engine is driven over stdio JSON-RPC Model Context Protocol (MCP 2025-06-18). Marrow runs native \`marrow mcp --profile core\` in BOTH low-token compact mode (\`-i --diff\` / \`markdown\` / \`tables\` / \`act --settled\`) and out-of-the-box default snapshot mode. Headless Chromium and Lightpanda are driven via official \`${bins.playwright_mcp?.version || '@playwright/mcp'}\` over stdio JSON-RPC. Every MCP tool response byte delivered to the client is counted identically across all engines. Common-passing subset below covers the **${mcpCommon.task_count}/${report.config.task_count}** tasks passed by all passing MCP engines (failing engines are reported honestly with 0 fabricated numbers).`);
    lines.push('');
    lines.push(`| MCP Engine / Mode | Verified Pass Rate | 15-Task Wall (ms, med) | Median Task Wall (ms) | Active ${memLabel} / RSS (MiB) | Peak ${memLabel} (MiB) | Procs | 15-Task MCP Payload | Est. Input Tokens | vs. Marrow Compact | Cost / 1,000 Runs ($3/1M) | Cost / 1,000 Runs ($0.50/1M) |`);
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const m of mcpModes) {
      const s = summary[m];
      const c = mcpCommon.by_mode[m];
      if (!s) continue;
      const isPassing = s.passed_tasks > 0;
      const wallCol = isPassing && c ? c.total_wall_ms_median : `${s.total_wall_ms_median}*`;
      const taskWallCol = isPassing && c ? c.task_wall_ms_median : '—';
      const bytesCol = isPassing ? `${fmtInt(s.total_bytes)} B` : `${fmtInt(s.total_bytes)} B (errors)`;
      const tokCol = isPassing ? `**${fmtInt(s.total_tokens_est)}**` : `— (0/${s.total_tasks} pass)`;
      const vsCol = !isPassing
        ? 'N/A (FAIL)'
        : (m === 'marrow-mcp-compact' ? '1.0x' : ratioStr(s.total_tokens_est, marrowCompactCommon?.total_tokens_est || summary['marrow-mcp-compact']?.total_tokens_est || 0));
      const costF = isPassing ? `**${fmtUsd(s.cost_1k_runs_frontier_usd)}**` : 'N/A';
      const costFast = isPassing ? fmtUsd(s.cost_1k_runs_fast_usd) : 'N/A';
      lines.push(
        `| ${modeLabel[m] || m} | **${s.passed_tasks}/${s.total_tasks}** (${s.pass_rate_pct}%) | ` +
        `${wallCol} | ${taskWallCol} | ` +
        `${s.active_pss_mib_median} / ${s.active_rss_mib_median} | ${s.peak_pss_mib_median} | ${s.processes_median} | ` +
        `${bytesCol} | ${tokCol} | ${vsCol} | ${costF} | ${costFast} |`
      );
    }
    lines.push('');

    lines.push('### Projected MCP Dollar Impact at Scale (100,000 Agent Tasks — Passing MCP Engines)');
    lines.push('');
    lines.push('| MCP Engine / Mode | Avg Bytes / Task | Avg Est. Tokens / Task | Cost / 1,000 Tasks ($3/1M) | Cost / 100,000 Tasks ($3/1M) | Cost / 100,000 Tasks ($0.50/1M) |');
    lines.push('|---|---:|---:|---:|---:|---:|');
    for (const m of mcpModes) {
      const s = summary[m];
      const c = mcpCommon.by_mode[m];
      if (!s || !c || s.passed_tasks === 0) continue;
      lines.push(
        `| ${modeLabel[m] || m} | ${fmtInt(c.avg_bytes_per_task)} B | **${fmtInt(c.avg_tokens_per_task)}** | ` +
        `${fmtUsd(c.cost_1k_tasks_frontier_usd)} | **${fmtUsd(c.cost_100k_tasks_frontier_usd)}** | ${fmtUsd(c.cost_100k_tasks_fast_usd)} |`
      );
    }
    lines.push('');
  }

  // --- SECTION 4: Per-Task Breakdown (CDP vs CDP) ---
  if (cdpModes.length > 0) {
    lines.push(`## 4. Per-Task Breakdown — CDP vs. CDP (${report.config.rounds}-Round Medians)`);
    lines.push('');
    const shortHdr = {
      'marrow-cdp-dom': 'Marrow CDP DOM',
      'marrow-cdp-ax': 'Marrow CDP AX',
      'lightpanda-cdp-dom': 'Lightpanda DOM',
      'lightpanda-cdp-ax': 'Lightpanda AX',
      'chromium-cdp-dom': 'Chromium DOM',
      'chromium-cdp-ax': 'Chromium AX',
    };
    lines.push(`| Task ID | Domain | ${cdpModes.map(m => `${shortHdr[m] || m} (Pass / ms / Tok)`).join(' | ')} |`);
    lines.push(`|---|---|${cdpModes.map(() => '---').join('|')}|`);
    for (const t of perTask) {
      const cols = cdpModes.map(m => {
        const r = t.by_mode[m];
        if (!r) return '—';
        if (!r.passed) return `**FAIL** (${r.wall_ms_median} ms)`;
        return `PASS · ${r.wall_ms_median} ms · **${fmtInt(r.tokens_est)}**`;
      });
      lines.push(`| \`${t.id}\` | ${t.category} | ${cols.join(' | ')} |`);
    }
    lines.push('');
  }

  // --- SECTION 5: Per-Task Breakdown (MCP vs MCP) ---
  if (mcpModes.length > 0) {
    lines.push(`## 5. Per-Task Breakdown — MCP vs. MCP (${report.config.rounds}-Round Medians)`);
    lines.push('');
    const shortHdr = {
      'marrow-mcp-compact': 'Marrow MCP Compact',
      'marrow-mcp-default': 'Marrow MCP Default',
      'chromium-pw-mcp': 'Chromium `@playwright/mcp`',
      'lightpanda-pw-mcp': 'Lightpanda `@playwright/mcp`',
    };
    lines.push(`| Task ID | Domain | ${mcpModes.map(m => `${shortHdr[m] || m} (Pass / ms / Tok)`).join(' | ')} |`);
    lines.push(`|---|---|${mcpModes.map(() => '---').join('|')}|`);
    for (const t of perTask) {
      const cols = mcpModes.map(m => {
        const r = t.by_mode[m];
        if (!r) return '—';
        if (!r.passed) return `**FAIL** (${r.wall_ms_median} ms)`;
        return `PASS · ${r.wall_ms_median} ms · **${fmtInt(r.tokens_est)}**`;
      });
      lines.push(`| \`${t.id}\` | ${t.category} | ${cols.join(' | ')} |`);
    }
    lines.push('');
  }

  // --- SECTION 6: Observed Failures ---
  const failures = perTask.flatMap(t =>
    modes.map(m => ({ id: t.id, mode: m, rec: t.by_mode[m] })).filter(x => x.rec && !x.rec.passed)
  );
  if (failures.length > 0) {
    lines.push('## 6. Observed Failures (Exact Live Root Causes)');
    lines.push('');
    // Group repeated identical errors by mode for clean readability while listing every affected task
    const byModeErr = new Map();
    for (const f of failures) {
      const firstLine = String(f.rec.error || 'unknown error').split('\n')[0].trim();
      const key = `${f.mode}|||${firstLine}`;
      if (!byModeErr.has(key)) byModeErr.set(key, { mode: f.mode, err: firstLine, ids: [] });
      byModeErr.get(key).ids.push(f.id);
    }
    for (const g of byModeErr.values()) {
      const idStr = g.ids.length === perTask.length
        ? `All ${g.ids.length}/${perTask.length} tasks (\`${g.ids[0]}\` .. \`${g.ids[g.ids.length - 1]}\`)`
        : g.ids.map(x => `\`${x}\``).join(', ');
      lines.push(`- **\`${g.mode}\`** (${idStr}): \`${g.err}\``);
    }
    lines.push('');
  }

  // --- SECTION 7: Capability Matrix ---
  lines.push('## 7. Native Agent Browser Capability Matrix');
  lines.push('');
  lines.push('| Capability | Marrow | Lightpanda 1.0.11 | Headless Chromium / Chrome |');
  lines.push('|---|---|---|---|');
  lines.push('| Native MCP 2025-06-18 server (zero Node/Playwright wrapper) | **Native** (`marrow mcp`) | None (fails `@playwright/mcp --cdp-endpoint`) | Via external `@playwright/mcp` |');
  lines.push('| Deterministic `act --settled` quiescence + redacted semantic diff | **Native** | None | Heuristic settle timer only |');
  lines.push('| Prompt-injection CSS/layout/bidi sanitizer &amp; `--taint-wrap` | **Native** (Tier 2 &amp; Tier 3) | None | None |');
  lines.push('| Speculative dry-run action preview (`preview` / `act --dry-run`) | **Native** | None | None |');
  lines.push('| Live + AES-256-GCM durable checkpoints &amp; 1-to-N speculative forks | **Native** | None | None |');
  lines.push('| 10,000 isolated encrypted profiles in single `vault.db` (`AES-256-GCM`) | **Native** | In-memory contexts only | Unencrypted `user-data-dir` per profile |');
  lines.push('| Same-origin &amp; cross-origin `<iframe>` sub-document execution &amp; `postMessage` | **Native** (Tier 2) | Not loaded (`contentDocument === null`) | **Native** |');
  lines.push('| Low-token native read modes (`-i --diff`, `--format markdown --main-only`, `--format tables`) | **Native** | Raw CDP DOM / AX only | Full YAML snapshots via `@playwright/mcp` |');
  lines.push('| Always-on pixel / GPU / WebGL visual rendering | Opt-in Tier-3 auto-escalation | None | **Native** |');
  lines.push('');

  // --- SECTION 8: Methodology ---
  lines.push('## 8. Methodology & Reproducibility');
  lines.push('');
  lines.push('- **True Protocol Parity (CDP-vs-CDP and MCP-vs-MCP)**:');
  lines.push('  - **CDP-vs-CDP**: Marrow Native CDP (`marrowd --cdp-port`), Lightpanda 1.0.11 CDP, and Headless Chromium CDP execute the identical 15 workflows using `Page.navigate`, `Runtime.evaluate`, `DOM.getDocument`+`DOM.getOuterHTML` (DOM mode), and `Accessibility.getFullAXTree` (AX mode). On blind (`observe: false`) steps, all three CDP engines pay **0 observation bytes**.');
  lines.push('  - **MCP-vs-MCP**: Marrow Native MCP (`marrow mcp --profile core`, tested in both compact low-token mode and out-of-the-box default snapshot mode) is compared directly against official `@playwright/mcp` driving Headless Chromium (and honestly tested against Lightpanda via `--cdp-endpoint`) over stdio JSON-RPC. Because `@playwright/mcp` v0.0.88 writes full navigation snapshots to `.playwright-mcp/*.yml` file links instead of inline text, on `observe: true` steps where an action returns only a file pointer (no inline YAML or `### Snapshot changes since` diff), the driver invokes `browser_snapshot` (scoped with `target` where applicable, e.g., `#shop-summary` on `T01`) so the LLM actually receives the observation over MCP without double-counting when `@playwright/mcp` already emits an inline diff. Every MCP tool response byte is counted identically across all engines.');
  lines.push(`- **Full Process-Tree Memory**: Live memory is sampled while each task's tab/context/profile is mounted across the entire descendant process tree (${env.platform === 'darwin' ? '`proc_pid_rusage` `ri_phys_footprint` + `ri_resident_size`' : 'Linux `/proc/<pid>/smaps_rollup` `Pss` + `Rss`'} summing daemon + MCP server + all browser/renderer/utility children).`);
  lines.push('- **Interleaved Rounds**: Execution order across all modes is rotated every round to eliminate thermal or OS page-cache drift.');
  lines.push('- **Zero Fabricated Metrics**: Every figure in this document is generated programmatically from `compare_results.json`.');
  lines.push('');
  lines.push('### Reproduce');
  lines.push('');
  lines.push('```sh');
  lines.push('# Optional: install official @playwright/mcp out-of-tree for MCP-vs-MCP comparison:');
  lines.push('mkdir -p /tmp/pw-mcp-bench && (cd /tmp/pw-mcp-bench && npm init -y && npm install @playwright/mcp)');
  lines.push('');
  lines.push('# Fast 1-round smoke run:');
  lines.push('bash tools/compare_eval.sh --smoke');
  lines.push('');
  lines.push('# Full 3-round interleaved benchmark regenerating compare_results.json & COMPARE_REPORT.md:');
  lines.push('bash tools/compare_eval.sh');
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}

// =============================================================================
// Main Runner
// =============================================================================
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const binsMeta = collectBinaryMetadata(args);
  const srv = await startEvalServers({ mainPort: 0, partnerPort: 0 });
  const allTasks = buildCompareTasks(srv.mainOrigin);
  const tasks = args.only ? allTasks.filter(t => args.only.has(t.id) || args.only.has(t.evalId)) : allTasks;
  if (!tasks.length) throw new Error('No tasks matched --only filter');

  const report = {
    schema_version: 2,
    mode: args.smoke ? 'smoke' : 'final',
    started_at: new Date().toISOString(),
    finished_at: null,
    output_json: portablePath(args.outJson),
    environment: {
      platform: os.platform(),
      arch: os.arch(),
      kernel: os.release(),
      cpu_cores: os.availableParallelism(),
      total_ram_gib: round2(os.totalmem() / (1024 ** 3)),
      clk_tck: getClkTck(),
      node_version: process.version,
      memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss',
    },
    binaries: binsMeta,
    pricing: PRICING,
    config: {
      rounds: args.rounds,
      modes: args.modes,
      cdp_modes: args.modes.filter(m => CDP_MODES.includes(m)),
      mcp_modes: args.modes.filter(m => MCP_MODES.includes(m)),
      task_count: tasks.length,
      tasks: tasks.map(t => ({ id: t.id, eval_id: t.evalId, category: t.category, title: t.title })),
    },
    runs: [],
    summary: {},
    cdp_common_subset: {},
    mcp_common_subset: {},
    common_subset: {},
    tasks_summary: [],
  };

  try {
    console.log(`[compare-eval] Mode=${report.mode} rounds=${args.rounds} tasks=${tasks.length} modes=${args.modes.join(',')}`);
    console.log(`[compare-eval] Marrow:         ${binsMeta.marrow.version}`);
    if (binsMeta.lightpanda) console.log(`[compare-eval] Lightpanda:     ${binsMeta.lightpanda.version}`);
    console.log(`[compare-eval] Chromium:       ${binsMeta.chromium.version}`);
    if (binsMeta.playwright_mcp) console.log(`[compare-eval] Playwright MCP: ${binsMeta.playwright_mcp.version}`);

    for (let r = 0; r < args.rounds; r++) {
      const order = rotateOrder(args.modes, r);
      for (const mode of order) {
        const handle = await launchBenchEngine(mode, tasks.length, args);
        const cpuBefore = sampleCpu(handle.rootPids);
        const results = [];
        try {
          for (let idx = 0; idx < tasks.length; idx++) {
            const task = tasks[idx];
            srv.stats.reset();
            const res = await handle.runTask(task, idx, srv.stats);
            results.push(res);
          }
          const cpuAfter = sampleCpu(handle.rootPids);
          const cpu = diffCpu(cpuBefore, cpuAfter);
          const passedCount = results.filter(x => x.passed).length;
          const totalWall = round2(results.reduce((a, x) => a + x.wall_ms, 0));
          const totalBytes = results.reduce((a, x) => a + x.bytes, 0);
          const peakPss = round2(Math.max(...results.map(x => x.memory.pss_mib), handle.idleMem.pss_mib));
          const medPss = round2(median(results.map(x => x.memory.pss_mib)));
          const medRss = round2(median(results.map(x => x.memory.rss_mib)));
          const medProcs = Math.round(median(results.map(x => x.memory.processes)));

          report.runs.push({
            round: r + 1,
            mode,
            protocol: handle.protocol,
            engine: handle.engine,
            obs_mode: handle.obsMode,
            boot_ms: handle.bootMs,
            idle_memory: handle.idleMem,
            cpu,
            passed: passedCount,
            total: results.length,
            total_wall_ms: totalWall,
            total_bytes: totalBytes,
            total_tokens_est: Math.ceil(totalBytes / 4),
            active_pss_mib_median: medPss,
            active_rss_mib_median: medRss,
            peak_pss_mib: peakPss,
            processes_median: medProcs,
            tasks: results,
          });

          const memTag = IS_DARWIN ? 'Footprint' : 'PSS';
          console.log(
            `  r=${r + 1}/${args.rounds} ${mode.padEnd(20)} ${String(passedCount).padStart(2)}/${results.length} PASS ` +
            `wall=${String(totalWall).padStart(8)}ms bytes=${String(totalBytes).padStart(8)} ` +
            `tok=${String(Math.ceil(totalBytes / 4)).padStart(7)} ` +
            `${memTag}=${medPss}MiB(pk=${peakPss}) RSS=${medRss}MiB(${medProcs}p)`
          );
        } finally {
          await handle.stop();
        }
      }
    }

    // Aggregate per-task across rounds
    report.tasks_summary = tasks.map(task => {
      const byMode = {};
      for (const mode of args.modes) {
        const samples = report.runs
          .filter(run => run.mode === mode)
          .map(run => run.tasks.find(t => t.id === task.id))
          .filter(Boolean);
        const passedAll = samples.length > 0 && samples.every(s => s.passed);
        const walls = samples.map(s => s.wall_ms);
        const bytesList = samples.map(s => s.bytes);
        const medBytes = Math.round(median(bytesList) || 0);
        byMode[mode] = {
          passed: passedAll,
          passed_rounds: samples.filter(s => s.passed).length,
          rounds: samples.length,
          wall_ms_median: round2(median(walls) || 0),
          wall_ms: summarize(walls),
          bytes: medBytes,
          tokens_est: Math.ceil(medBytes / 4),
          obs_steps: samples[0]?.obs_steps ?? 0,
          error: samples.find(s => s.error)?.error || null,
        };
      }
      return {
        id: task.id,
        eval_id: task.evalId,
        category: task.category,
        title: task.title,
        all_engines_passed: args.modes.every(m => byMode[m]?.passed === true),
        by_mode: byMode,
      };
    });

    // Aggregate per-mode full summary
    for (const mode of args.modes) {
      const modeRuns = report.runs.filter(r => r.mode === mode);
      const passedTasks = report.tasks_summary.filter(t => t.by_mode[mode]?.passed).length;
      const totalBytes = report.tasks_summary.reduce((a, t) => a + (t.by_mode[mode]?.bytes || 0), 0);
      const totalTokens = report.tasks_summary.reduce((a, t) => a + (t.by_mode[mode]?.tokens_est || 0), 0);
      const totalWallMed = round2(median(modeRuns.map(r => r.total_wall_ms)) || 0);
      const activePssMed = round2(median(modeRuns.map(r => r.active_pss_mib_median)) || 0);
      const activeRssMed = round2(median(modeRuns.map(r => r.active_rss_mib_median)) || 0);
      const peakPssMed = round2(median(modeRuns.map(r => r.peak_pss_mib)) || 0);
      const idlePssMed = round2(median(modeRuns.map(r => r.idle_memory.pss_mib)) || 0);
      const bootMsMed = round2(median(modeRuns.map(r => r.boot_ms)) || 0);
      const procsMed = Math.round(median(modeRuns.map(r => r.processes_median)) || 0);
      const cpuMsMed = round2(median(modeRuns.map(r => r.cpu.total_ms)) || 0);

      report.summary[mode] = {
        protocol: modeRuns[0]?.protocol || (CDP_MODES.includes(mode) ? 'cdp' : 'mcp'),
        rounds: modeRuns.length,
        passed_tasks: passedTasks,
        total_tasks: tasks.length,
        pass_rate_pct: round2((passedTasks / tasks.length) * 100),
        boot_ms_median: bootMsMed,
        total_wall_ms_median: totalWallMed,
        idle_pss_mib_median: idlePssMed,
        active_pss_mib_median: activePssMed,
        active_rss_mib_median: activeRssMed,
        peak_pss_mib_median: peakPssMed,
        processes_median: procsMed,
        cpu_total_ms_median: cpuMsMed,
        total_bytes: totalBytes,
        total_tokens_est: totalTokens,
        cost_1k_runs_frontier_usd: costUsd(totalTokens * 1000, PRICING.frontier_per_1m_usd),
        cost_1k_runs_fast_usd: costUsd(totalTokens * 1000, PRICING.fast_per_1m_usd),
      };
    }

    report.cdp_common_subset = computeSubset(report.tasks_summary, report.runs, report.config.cdp_modes);
    report.mcp_common_subset = computeSubset(report.tasks_summary, report.runs, report.config.mcp_modes);
    report.common_subset = computeSubset(report.tasks_summary, report.runs, args.modes);

    report.finished_at = new Date().toISOString();
    fs.writeFileSync(args.outJson, JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(args.outMd, renderMarkdown(report));

    console.log(`\n[compare-eval] Wrote JSON: ${args.outJson}`);
    console.log(`[compare-eval] Wrote MD:   ${args.outMd}`);

    // Hard verification checks: Marrow (CDP & MCP) and Chromium (CDP & PW-MCP) must pass 100% of tasks!
    for (const mustPass of [
      'marrow-cdp-dom',
      'marrow-cdp-ax',
      'chromium-cdp-dom',
      'chromium-cdp-ax',
      'marrow-mcp-compact',
      'marrow-mcp-default',
      'chromium-pw-mcp',
    ]) {
      if (report.summary[mustPass] && report.summary[mustPass].passed_tasks !== tasks.length) {
        const failed = report.tasks_summary
          .filter(t => !t.by_mode[mustPass]?.passed)
          .map(t => `${t.id}: ${t.by_mode[mustPass]?.error}`);
        throw new Error(`${mustPass} passed ${report.summary[mustPass].passed_tasks}/${tasks.length} tasks! Failures: ${failed.join(' ; ')}`);
      }
    }
  } finally {
    await srv.close();
  }
}

main().catch(err => {
  console.error('[compare-eval] FATAL:', err);
  process.exit(1);
});
