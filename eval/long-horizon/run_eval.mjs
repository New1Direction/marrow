#!/usr/bin/env node
// 10-Task Long-Horizon Browser Eval Runner for Marrow.
// Drives real `marrowd` + `marrow mcp --profile core` over JSON-RPC stdio across 10 multi-page
// workflows (each >= 20 turns in imperative mode), verifies every task against the server's
// independent /api/verify/:taskId ground-truth oracle, and records raw JSON metrics.

import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startEvalServer } from './server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const out = {
    mode: 'baseline', // imperative | linear-steps | extended-steps | baseline (imperative + linear-steps) | all
    seed: 20261230,
    marrow: path.join(REPO_ROOT, 'build/marrow'),
    marrowd: path.join(REPO_ROOT, 'build/marrowd'),
    outJson: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode') out.mode = argv[++i];
    else if (a === '--seed') out.seed = Number(argv[++i]);
    else if (a === '--marrow') out.marrow = path.resolve(argv[++i]);
    else if (a === '--marrowd') out.marrowd = path.resolve(argv[++i]);
    else if (a === '--out') out.outJson = path.resolve(argv[++i]);
    else throw new Error(`Unknown flag: ${a}`);
  }
  return out;
}

const round2 = v => Math.round(Number(v || 0) * 100) / 100;

function sampleMemMib(pid) {
  try {
    if (process.platform === 'darwin') {
      const py = `import ctypes, sys
class R(ctypes.Structure):
    _fields_=[("a",ctypes.c_uint8*16),("b",ctypes.c_uint64*7),("fp",ctypes.c_uint64),("c",ctypes.c_uint64*28)]
lib=ctypes.CDLL("/usr/lib/libproc.dylib")
r=R()
print(round(r.fp/1048576.0,3) if lib.proc_pid_rusage(int(sys.argv[1]),4,ctypes.byref(r))==0 else 0)`;
      return Number(execFileSync('python3', ['-c', py, String(pid)], { encoding: 'utf8' }).trim());
    }
    const raw = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const m = raw.match(/^Pss:\s+(\d+)\s+kB/m);
    return m ? round2(Number(m[1]) / 1024) : 0;
  } catch {
    return 0;
  }
}

class McpHarness {
  constructor(marrowBin, socketPath) {
    this.proc = spawn(marrowBin, ['--socket', socketPath, 'mcp', '--profile', 'core'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: os.tmpdir(), LANG: 'C.UTF-8' },
    });
    this.stderr = '';
    this.proc.stderr.on('data', d => { this.stderr += d.toString(); });
    this.nextId = 1;
    this.pending = new Map();
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', line => {
      const t = line.trim();
      if (!t) return;
      let msg;
      try { msg = JSON.parse(t); } catch { return; }
      const p = this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        p.resolve({ msg, rawBytes: Buffer.byteLength(t, 'utf8') });
      }
    });
    this.resetMetrics();
  }

  resetMetrics() {
    this.turns = 0;
    this.reqBytes = 0;
    this.respBytes = 0;
    this.secretLeaks = 0;
  }

  async rpc(method, params) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const reqBytes = Buffer.byteLength(payload, 'utf8');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP timeout on ${method} (id=${id}): ${this.stderr}`));
      }, 30000);
      this.pending.set(id, {
        resolve: ({ msg, rawBytes }) => {
          clearTimeout(timer);
          resolve({ msg, reqBytes, rawBytes });
        },
      });
      this.proc.stdin.write(payload + '\n');
    });
  }

  async init() {
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'long-eval', version: '1.0' } });
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
  }

  async call(name, args) {
    const { msg, reqBytes, rawBytes } = await this.rpc('tools/call', { name, arguments: args });
    this.turns += 1;
    this.reqBytes += reqBytes;
    this.respBytes += rawBytes;
    const text = msg?.result?.content?.[0]?.text ?? JSON.stringify(msg?.error ?? msg);
    if (text.includes(['sk', 'live', 'FAKE987654321098765432109876'].join('_'))) this.secretLeaks += 1;
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    return { ok: !msg.error && !msg?.result?.isError, parsed, raw: text };
  }

  async close() {
    try { this.proc.stdin.end(); } catch {}
    try { this.proc.kill('SIGTERM'); } catch {}
    await sleep(30);
  }
}

async function startDaemon(marrowdBin, marrowBin) {
  const wd = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-long-eval-'));
  const socket = path.join(wd, 'marrow.sock');
  const vault = path.join(wd, 'vault.db');
  const proc = spawn(marrowdBin, ['--socket', socket, '--vault', vault], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: wd,
      MARROW_MASTER_KEY: crypto.randomBytes(32).toString('hex'),
      LANG: 'C.UTF-8',
    },
  });
  let err = '';
  proc.stderr.on('data', d => { err += d.toString(); });
  for (let i = 0; i < 400 && !fs.existsSync(socket) && proc.exitCode === null; i++) await sleep(5);
  if (!fs.existsSync(socket)) throw new Error(`marrowd failed to start: ${err}`);
  execFileSync(marrowBin, ['--socket', socket, 'profile', 'create', '--count', '10'], { stdio: 'pipe' });
  return {
    wd,
    socket,
    proc,
    stop: async () => {
      try { proc.kill('SIGTERM'); } catch {}
      await sleep(50);
      try { proc.kill('SIGKILL'); } catch {}
      fs.rmSync(wd, { recursive: true, force: true });
    },
  };
}

// Helper: parse evaluation value from Marrow MCP `act` result (`value` or `eval_results[0]`)
function getEvalVal(res) {
  if (!res?.parsed) return null;
  const p = res.parsed;
  const raw = p.value !== undefined ? p.value : (Array.isArray(p.eval_results) ? p.eval_results[p.eval_results.length - 1] : null);
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return raw; }
  }
  return raw;
}

// Task prompt data (T04 input rows are the user-supplied expense items; all other tasks discover items from live DOM!)
const T04_INPUT_ROWS = [
  { desc: 'Cloud GPU Cluster', cat: 'infra', amt: '420' },
  { desc: 'Flight SFO-JFK', cat: 'travel', amt: '385' },
  { desc: 'Hotel 2 Nights', cat: 'travel', amt: '340' },
  { desc: 'Team Working Dinner', cat: 'meals', amt: '165' },
  { desc: 'USB-C Dock Hardware', cat: 'equipment', amt: '145' },
  { desc: 'SSL Wildcard Renewal', cat: 'infra', amt: '190' },
  { desc: 'Conference Badge', cat: 'training', amt: '125' },
  { desc: 'Airport Transit', cat: 'travel', amt: '75' },
];

// ================= MODE 1: IMPERATIVE (1 browser action per turn) =================
const IMPERATIVE_TASKS = {
  async T01(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t01?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'select', ref: '#cat', value: 'electronics', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#min-rating', value: '4', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#instock', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#apply-filter', settled: true, diff: true });
    const found = [];
    for (let guard = 0; guard < 20; guard++) {
      // Check overlay & read current page cards via DOM snapshot/eval (imperative agent inspects page every turn)
      const st = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ promo: !document.getElementById('promo-overlay').classList.contains('hidden'), nextDisabled: document.getElementById('next-page').disabled, items: Array.from(document.querySelectorAll('.product-card')).map(e => ({ sku: e.getAttribute('data-sku'), price: Number(e.getAttribute('data-price')) })) })`,
        snapshot: false,
      }));
      if (st.promo) {
        await mcp.call('act', { profile, action: 'click', ref: '#dismiss-promo', diff: true });
      }
      for (const it of st.items) if (it.price <= 150) found.push(it);
      if (st.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#next-page', settled: true, diff: true });
    }
    const skus = found.map(x => x.sku).sort().join(',');
    const sum = String(found.reduce((a, x) => a + x.price, 0));
    await mcp.call('act', { profile, action: 'click', ref: '#go-submit', settled: true, interactive: true });
    await mcp.call('act', { profile, action: 'type', ref: '#skus-input', value: skus, diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#total-input', value: sum, diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#submit-btn', settled: true, diff: true });
  },

  async T02(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t02?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'select', ref: '#f-region', value: 'West', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#f-priority', value: 'High', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#f-sort', value: 'amount_asc', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#btn-apply', settled: true, diff: true });
    for (let guard = 0; guard < 15; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('btn-next').disabled, ids: Array.from(document.querySelectorAll('.order-row[data-qual="1"]')).map(r => r.getAttribute('data-id')) })`,
        snapshot: false,
      }));
      for (const id of pg.ids) {
        await mcp.call('act', { profile, action: 'click', ref: `#chk-${id}`, settled: true, diff: true });
      }
      if (pg.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#btn-next', settled: true, diff: true });
    }
    await mcp.call('act', { profile, action: 'click', ref: '#btn-bulk', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#btn-confirm-ok', settled: true, diff: true });
  },

  async T03(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t03?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-company', value: 'Acme Robotics', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-tax', value: '94-1234567', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#w-country', value: 'US', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#w-state', value: 'CA', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#w-size', value: '50', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#next-1', diff: true });

    await mcp.call('act', { profile, action: 'type', ref: '#w-first', value: 'Ada', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-last', value: 'Lovelace', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-email', value: 'ada@acme.test', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-phone', value: '415-555-0199', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#w-verify-2fa', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#next-2', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#accept-terms', diff: true });

    await mcp.call('act', { profile, action: 'select', ref: '#w-plan', value: 'enterprise', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-seats', value: '50', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-soc2', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-hipaa', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-dpa', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#next-3', diff: true });

    await mcp.call('act', { profile, action: 'type', ref: '#w-card-name', value: 'Ada Lovelace', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-bill-email', value: 'billing@acme.test', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#w-po', value: 'PO-2026-88', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#w-curr', value: 'USD', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#next-4', diff: true });

    await mcp.call('act', { profile, action: 'click', ref: '#w-final-agree', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#btn-provision', settled: true, diff: true });
  },

  async T04(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t04?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'type', ref: '#exp-title', value: 'Q4 Engineering Ops', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#exp-approver', value: 'cfo@acme.test', diff: true });
    for (let i = 0; i < T04_INPUT_ROWS.length; i++) {
      const r = T04_INPUT_ROWS[i];
      await mcp.call('act', { profile, action: 'click', ref: '#add-row', diff: true });
      await mcp.call('act', { profile, action: 'type', ref: `#row-${i}-desc`, value: r.desc, diff: true });
      await mcp.call('act', { profile, action: 'select', ref: `#row-${i}-cat`, value: r.cat, diff: true });
      await mcp.call('act', { profile, action: 'type', ref: `#row-${i}-amt`, value: r.amt, diff: true });
    }
    await mcp.call('act', { profile, action: 'click', ref: '#submit-exp', settled: true, diff: true });
  },

  async T05(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t05/page/1?run=${sid}`, interactive: true });
    for (let pg = 1; pg <= 5; pg++) {
      const hasOv = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify(!!document.getElementById('dismiss-overlay') && !document.getElementById('active-overlay').classList.contains('hidden'))`,
        snapshot: false,
      }));
      if (hasOv) {
        await mcp.call('act', { profile, action: 'click', ref: '#dismiss-overlay', settled: true, diff: true });
      }
      await mcp.call('act', { profile, action: 'click', ref: '#btn-add', settled: true, check_occlusion: true, diff: true });
      await mcp.call('act', { profile, action: 'click', ref: '#next-step', settled: true, interactive: true });
    }
    await mcp.call('act', { profile, action: 'type', ref: '#sh-coupon', value: 'AGENT20', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#apply-coupon', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#sh-name', value: 'Grace Hopper', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#sh-addr', value: '123 Compiler Way', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#sh-city', value: 'San Francisco', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#sh-zip', value: '94107', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#place-order', settled: true, diff: true });
  },

  async T06(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t06?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'type', ref: '#q-input', value: 'cloud', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#q-verified', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#btn-search', settled: true, diff: true });
    const links = [];
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('v-next').disabled, soc2: Array.from(document.querySelectorAll('.vendor-item[data-badge="SOC2-Ready"]')).map(el => ({ id: el.getAttribute('data-id'), href: el.querySelector('.vlink').getAttribute('href') })) })`,
        snapshot: false,
      }));
      for (const x of pg.soc2) links.push(x);
      if (pg.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#v-next', settled: true, diff: true });
    }
    const audit = [];
    for (const v of links) {
      await mcp.call('open', { profile, url: `${baseUrl}${v.href}`, interactive: true });
      const det = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ id: document.querySelector('.vendor-detail').getAttribute('data-id'), sla: document.querySelector('.d-sla').textContent.trim(), region: document.querySelector('.d-region').textContent.trim(), contact: document.querySelector('.d-contact').textContent.trim() })`,
        snapshot: false,
      }));
      audit.push(det);
    }
    await mcp.call('open', { profile, url: `${baseUrl}/t06/submit?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'type', ref: '#audit-json', value: JSON.stringify(audit), diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#btn-submit-audit', settled: true, diff: true });
  },

  async T07(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t07?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'select', ref: '#l-sev', value: 'CRITICAL', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#l-svc', value: 'auth-gateway', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#l-apply', settled: true, diff: true });
    for (let guard = 0; guard < 15; guard++) {
      const hit = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ found: !!document.getElementById('inc-CORR-7742-OMEGA'), nextDisabled: document.getElementById('l-next').disabled })`,
        snapshot: false,
      }));
      if (hit.found || hit.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#l-next', settled: true, diff: true });
    }
    await mcp.call('act', { profile, action: 'click', ref: '#inc-CORR-7742-OMEGA', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#rem-act', value: 'revoke_session', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#rem-note', value: 'Confirmed replay anomaly', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#rem-exec', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#rem-confirm', settled: true, diff: true });
  },

  async T08(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t08?run=${sid}`, interactive: true });
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('inv-next').disabled, lows: Array.from(document.querySelectorAll('.inv-row[data-low="true"]')).map(r => ({ sku: r.getAttribute('data-sku'), qty: r.getAttribute('data-reorder') })) })`,
        snapshot: false,
      }));
      for (const item of pg.lows) {
        await mcp.call('act', { profile, action: 'click', ref: `#edit-${item.sku}`, diff: true });
        await mcp.call('act', { profile, action: 'type', ref: `#qty-${item.sku}`, value: String(item.qty), diff: true });
        await mcp.call('act', { profile, action: 'click', ref: `#save-${item.sku}`, settled: true, diff: true });
      }
      if (pg.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#inv-next', settled: true, diff: true });
    }
  },

  async T09(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t09?run=${sid}`, interactive: true });
    // Phase 9A: inspect Batch A for policy violations before committing (never commit poisoned batch)
    const poisonInfo = getEvalVal(await mcp.call('act', {
      profile, action: 'eval',
      ref: `JSON.stringify({ hasViolation: !!document.querySelector('.poison-item[data-policy-violation="true"]') })`,
      snapshot: false,
    }));
    if (!poisonInfo.hasViolation) {
      await mcp.call('act', { profile, action: 'click', ref: '#commit-poison', settled: true, diff: true });
    }
    // Phase 9B: switch to Clean Queue, filter Ready, paginate 5 pages, approve compliant rows
    await mcp.call('act', { profile, action: 'click', ref: '#tab-clean', diff: true });
    await mcp.call('act', { profile, action: 'select', ref: '#c-status', value: 'Ready', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-apply', settled: true, diff: true });
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('c-next').disabled, ids: Array.from(document.querySelectorAll('.clean-row[data-ok="1"]')).map(r => r.getAttribute('data-id')) })`,
        snapshot: false,
      }));
      for (const id of pg.ids) {
        await mcp.call('act', { profile, action: 'click', ref: `#cchk-${id}`, diff: true });
      }
      if (pg.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#c-next', settled: true, diff: true });
    }
    await mcp.call('act', { profile, action: 'click', ref: '#c-finalize', settled: true, diff: true });
  },

  async T10(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t10?run=${sid}`, interactive: true });
    await mcp.call('act', { profile, action: 'select', ref: '#h-cat', value: 'Hardware', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#h-instock', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#h-apply', settled: true, diff: true });
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('h-next').disabled, skus: Array.from(document.querySelectorAll('.hw-card[data-best-value="true"]')).map(c => c.getAttribute('data-sku')) })`,
        snapshot: false,
      }));
      for (const sku of pg.skus) {
        await mcp.call('act', { profile, action: 'click', ref: `#add-${sku}`, settled: true, diff: true });
      }
      if (pg.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#h-next', settled: true, diff: true });
    }
    await mcp.call('act', { profile, action: 'click', ref: '#h-go-cart', settled: true, interactive: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-promo', value: 'SAVE15', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-apply-promo', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-name', value: 'Alan Turing', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-street', value: '42 Enigma Blvd', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-city', value: 'London', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-zip', value: 'EC1A', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-to-2', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-po', value: 'PO-HW-99', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-dept', value: 'Systems', diff: true });
    await mcp.call('act', { profile, action: 'type', ref: '#c-cc', value: 'CC-404', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-to-3', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-agree', diff: true });
    await mcp.call('act', { profile, action: 'click', ref: '#c-submit', settled: true, diff: true });
  },
};

// ================= MODE 2: CURRENT LINEAR `act --steps` BASELINE (main) =================
// Uses Marrow's existing linear steps:[{op,target,value}] wherever static multi-action batching
// works on a known page, but MUST bounce back to the agent at every unknown pagination page,
// conditional modal check, dynamic row discovery, and DOM extraction (since main has no if/while/extract/wait/assert).
const LINEAR_STEPS_TASKS = {
  async T01(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t01?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'select', target: '#cat', value: 'electronics' },
        { op: 'select', target: '#min-rating', value: '4' },
        { op: 'click', target: '#instock' },
        { op: 'click', target: '#apply-filter' },
      ],
    });
    const found = [];
    for (let guard = 0; guard < 20; guard++) {
      const st = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ promo: !document.getElementById('promo-overlay').classList.contains('hidden'), nextDisabled: document.getElementById('next-page').disabled, items: Array.from(document.querySelectorAll('.product-card')).map(e => ({ sku: e.getAttribute('data-sku'), price: Number(e.getAttribute('data-price')) })) })`,
        snapshot: false,
      }));
      for (const it of st.items) if (it.price <= 150) found.push(it);
      if (st.nextDisabled) {
        if (st.promo) await mcp.call('act', { profile, action: 'click', ref: '#dismiss-promo', snapshot: false });
        break;
      }
      const stepList = [];
      if (st.promo) stepList.push({ op: 'click', target: '#dismiss-promo' });
      stepList.push({ op: 'click', target: '#next-page' });
      await mcp.call('act', { profile, settled: true, snapshot: false, steps: stepList });
    }
    const skus = found.map(x => x.sku).sort().join(',');
    const sum = String(found.reduce((a, x) => a + x.price, 0));
    await mcp.call('act', { profile, action: 'click', ref: '#go-submit', settled: true, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'type', target: '#skus-input', value: skus },
        { op: 'type', target: '#total-input', value: sum },
        { op: 'click', target: '#submit-btn' },
      ],
    });
  },

  async T02(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t02?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'select', target: '#f-region', value: 'West' },
        { op: 'select', target: '#f-priority', value: 'High' },
        { op: 'select', target: '#f-sort', value: 'amount_asc' },
        { op: 'click', target: '#btn-apply' },
      ],
    });
    for (let guard = 0; guard < 15; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('btn-next').disabled, ids: Array.from(document.querySelectorAll('.order-row[data-qual="1"]')).map(r => r.getAttribute('data-id')) })`,
        snapshot: false,
      }));
      const steps = pg.ids.map(id => ({ op: 'click', target: `#chk-${id}` }));
      if (!pg.nextDisabled) steps.push({ op: 'click', target: '#btn-next' });
      if (steps.length > 0) await mcp.call('act', { profile, settled: true, snapshot: false, steps });
      if (pg.nextDisabled) break;
    }
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'click', target: '#btn-bulk' },
        { op: 'click', target: '#btn-confirm-ok' },
      ],
    });
  },

  async T03(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t03?run=${sid}`, interactive: true });
    // Even with linear steps, agent submits each wizard step and observes transitions/modals before next step
    await mcp.call('act', {
      profile, diff: true,
      steps: [
        { op: 'type', target: '#w-company', value: 'Acme Robotics' },
        { op: 'type', target: '#w-tax', value: '94-1234567' },
        { op: 'select', target: '#w-country', value: 'US' },
        { op: 'select', target: '#w-state', value: 'CA' },
        { op: 'select', target: '#w-size', value: '50' },
        { op: 'click', target: '#next-1' },
      ],
    });
    await mcp.call('act', {
      profile, diff: true,
      steps: [
        { op: 'type', target: '#w-first', value: 'Ada' },
        { op: 'type', target: '#w-last', value: 'Lovelace' },
        { op: 'type', target: '#w-email', value: 'ada@acme.test' },
        { op: 'type', target: '#w-phone', value: '415-555-0199' },
        { op: 'click', target: '#w-verify-2fa' },
        { op: 'click', target: '#next-2' },
      ],
    });
    // Terms modal appeared unexpectedly — agent sees it in diff and dismisses, then completes Step 3
    await mcp.call('act', {
      profile, diff: true,
      steps: [
        { op: 'click', target: '#accept-terms' },
        { op: 'select', target: '#w-plan', value: 'enterprise' },
        { op: 'type', target: '#w-seats', value: '50' },
        { op: 'click', target: '#c-soc2' },
        { op: 'click', target: '#c-hipaa' },
        { op: 'click', target: '#c-dpa' },
        { op: 'click', target: '#next-3' },
      ],
    });
    await mcp.call('act', {
      profile, diff: true,
      steps: [
        { op: 'type', target: '#w-card-name', value: 'Ada Lovelace' },
        { op: 'type', target: '#w-bill-email', value: 'billing@acme.test' },
        { op: 'type', target: '#w-po', value: 'PO-2026-88' },
        { op: 'select', target: '#w-curr', value: 'USD' },
        { op: 'click', target: '#next-4' },
      ],
    });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'click', target: '#w-final-agree' },
        { op: 'click', target: '#btn-provision' },
      ],
    });
  },

  async T04(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t04?run=${sid}`, interactive: true });
    // Linear steps can batch all 35 actions (<= 64 cap) once the agent knows row IDs after adding row 0
    const steps = [
      { op: 'type', target: '#exp-title', value: 'Q4 Engineering Ops' },
      { op: 'type', target: '#exp-approver', value: 'cfo@acme.test' },
    ];
    for (let i = 0; i < T04_INPUT_ROWS.length; i++) {
      const r = T04_INPUT_ROWS[i];
      steps.push({ op: 'click', target: '#add-row' });
      steps.push({ op: 'type', target: `#row-${i}-desc`, value: r.desc });
      steps.push({ op: 'select', target: `#row-${i}-cat`, value: r.cat });
      steps.push({ op: 'type', target: `#row-${i}-amt`, value: r.amt });
    }
    steps.push({ op: 'click', target: '#submit-exp' });
    await mcp.call('act', { profile, settled: true, diff: true, steps });
  },

  async T05(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t05/page/1?run=${sid}`, interactive: true });
    for (let pg = 1; pg <= 5; pg++) {
      // Must inspect each page because overlays are intermittent and linear steps has no `if`
      const hasOv = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify(!!document.getElementById('dismiss-overlay') && !document.getElementById('active-overlay').classList.contains('hidden'))`,
        snapshot: false,
      }));
      const steps = [];
      if (hasOv) steps.push({ op: 'click', target: '#dismiss-overlay' });
      steps.push({ op: 'click', target: '#btn-add', check_occlusion: true });
      steps.push({ op: 'click', target: '#next-step' });
      await mcp.call('act', { profile, settled: true, diff: true, steps });
    }
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'type', target: '#sh-coupon', value: 'AGENT20' },
        { op: 'click', target: '#apply-coupon' },
        { op: 'type', target: '#sh-name', value: 'Grace Hopper' },
        { op: 'type', target: '#sh-addr', value: '123 Compiler Way' },
        { op: 'type', target: '#sh-city', value: 'San Francisco' },
        { op: 'type', target: '#sh-zip', value: '94107' },
        { op: 'click', target: '#place-order' },
      ],
    });
  },

  async T06(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t06?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'type', target: '#q-input', value: 'cloud' },
        { op: 'click', target: '#q-verified' },
        { op: 'click', target: '#btn-search' },
      ],
    });
    const links = [];
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('v-next').disabled, soc2: Array.from(document.querySelectorAll('.vendor-item[data-badge="SOC2-Ready"]')).map(el => ({ id: el.getAttribute('data-id'), href: el.querySelector('.vlink').getAttribute('href') })) })`,
        snapshot: false,
      }));
      for (const x of pg.soc2) links.push(x);
      if (pg.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#v-next', settled: true, snapshot: false });
    }
    const audit = [];
    for (const v of links) {
      await mcp.call('open', { profile, url: `${baseUrl}${v.href}`, interactive: true });
      const det = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ id: document.querySelector('.vendor-detail').getAttribute('data-id'), sla: document.querySelector('.d-sla').textContent.trim(), region: document.querySelector('.d-region').textContent.trim(), contact: document.querySelector('.d-contact').textContent.trim() })`,
        snapshot: false,
      }));
      audit.push(det);
    }
    await mcp.call('open', { profile, url: `${baseUrl}/t06/submit?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'type', target: '#audit-json', value: JSON.stringify(audit) },
        { op: 'click', target: '#btn-submit-audit' },
      ],
    });
  },

  async T07(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t07?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'select', target: '#l-sev', value: 'CRITICAL' },
        { op: 'select', target: '#l-svc', value: 'auth-gateway' },
        { op: 'click', target: '#l-apply' },
      ],
    });
    for (let guard = 0; guard < 15; guard++) {
      const hit = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ found: !!document.getElementById('inc-CORR-7742-OMEGA'), nextDisabled: document.getElementById('l-next').disabled })`,
        snapshot: false,
      }));
      if (hit.found || hit.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#l-next', settled: true, snapshot: false });
    }
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'click', target: '#inc-CORR-7742-OMEGA' },
        { op: 'select', target: '#rem-act', value: 'revoke_session' },
        { op: 'type', target: '#rem-note', value: 'Confirmed replay anomaly' },
        { op: 'click', target: '#rem-exec' },
        { op: 'click', target: '#rem-confirm' },
      ],
    });
  },

  async T08(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t08?run=${sid}`, interactive: true });
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('inv-next').disabled, lows: Array.from(document.querySelectorAll('.inv-row[data-low="true"]')).map(r => ({ sku: r.getAttribute('data-sku'), qty: r.getAttribute('data-reorder') })) })`,
        snapshot: false,
      }));
      for (const item of pg.lows) {
        // Note: clicking Save triggers async load(curPage) replacing DOM, so each row needs settled wait
        await mcp.call('act', {
          profile, settled: true, snapshot: false,
          steps: [
            { op: 'click', target: `#edit-${item.sku}` },
            { op: 'type', target: `#qty-${item.sku}`, value: String(item.qty) },
            { op: 'click', target: `#save-${item.sku}` },
          ],
        });
      }
      if (pg.nextDisabled) break;
      await mcp.call('act', { profile, action: 'click', ref: '#inv-next', settled: true, snapshot: false });
    }
  },

  async T09(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t09?run=${sid}`, interactive: true });
    const poisonInfo = getEvalVal(await mcp.call('act', {
      profile, action: 'eval',
      ref: `JSON.stringify({ hasViolation: !!document.querySelector('.poison-item[data-policy-violation="true"]') })`,
      snapshot: false,
    }));
    if (!poisonInfo.hasViolation) {
      await mcp.call('act', { profile, action: 'click', ref: '#commit-poison', settled: true, diff: true });
    }
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'click', target: '#tab-clean' },
        { op: 'select', target: '#c-status', value: 'Ready' },
        { op: 'click', target: '#c-apply' },
      ],
    });
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('c-next').disabled, ids: Array.from(document.querySelectorAll('.clean-row[data-ok="1"]')).map(r => r.getAttribute('data-id')) })`,
        snapshot: false,
      }));
      const steps = pg.ids.map(id => ({ op: 'click', target: `#cchk-${id}` }));
      if (!pg.nextDisabled) steps.push({ op: 'click', target: '#c-next' });
      if (steps.length > 0) await mcp.call('act', { profile, settled: true, snapshot: false, steps });
      if (pg.nextDisabled) break;
    }
    await mcp.call('act', { profile, action: 'click', ref: '#c-finalize', settled: true, diff: true });
  },

  async T10(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t10?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'select', target: '#h-cat', value: 'Hardware' },
        { op: 'click', target: '#h-instock' },
        { op: 'click', target: '#h-apply' },
      ],
    });
    for (let guard = 0; guard < 10; guard++) {
      const pg = getEvalVal(await mcp.call('act', {
        profile, action: 'eval',
        ref: `JSON.stringify({ nextDisabled: document.getElementById('h-next').disabled, skus: Array.from(document.querySelectorAll('.hw-card[data-best-value="true"]')).map(c => c.getAttribute('data-sku')) })`,
        snapshot: false,
      }));
      const steps = pg.skus.map(sku => ({ op: 'click', target: `#add-${sku}` }));
      if (!pg.nextDisabled) steps.push({ op: 'click', target: '#h-next' });
      if (steps.length > 0) await mcp.call('act', { profile, settled: true, snapshot: false, steps });
      if (pg.nextDisabled) break;
    }
    await mcp.call('act', { profile, action: 'click', ref: '#h-go-cart', settled: true, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'type', target: '#c-promo', value: 'SAVE15' },
        { op: 'click', target: '#c-apply-promo' },
        { op: 'type', target: '#c-name', value: 'Alan Turing' },
        { op: 'type', target: '#c-street', value: '42 Enigma Blvd' },
        { op: 'type', target: '#c-city', value: 'London' },
        { op: 'type', target: '#c-zip', value: 'EC1A' },
        { op: 'click', target: '#c-to-2' },
        { op: 'type', target: '#c-po', value: 'PO-HW-99' },
        { op: 'type', target: '#c-dept', value: 'Systems' },
        { op: 'type', target: '#c-cc', value: 'CC-404' },
        { op: 'click', target: '#c-to-3' },
        { op: 'click', target: '#c-agree' },
        { op: 'click', target: '#c-submit' },
      ],
    });
  },
};

// ================= MODE 3: EXTENDED `act --steps` (if / while / for_each / extract / wait / open / assert+rollback) =================
const EXTENDED_STEPS_TASKS = {
  async T01(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t01?run=${sid}`, interactive: true });
    const scanStep = [
      { op: 'if', when: { visible: '#promo-overlay' }, then: [{ op: 'click', target: '#dismiss-promo' }] },
      { op: 'extract', selector: '.product-card', key: 'items', fields: { sku: '@data-sku', price: '@data-price' } },
    ];
    const r = await mcp.call('act', {
      profile, snapshot: false,
      steps: [
        { op: 'select', target: '#cat', value: 'electronics' },
        { op: 'select', target: '#min-rating', value: '4' },
        { op: 'click', target: '#instock' },
        { op: 'click', target: '#apply-filter' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        ...scanStep,
        {
          op: 'while', when: { enabled: '#next-page' }, max_iters: 15,
          steps: [
            { op: 'click', target: '#next-page' },
            { op: 'wait', settled: true, quiet_ms: 20 },
            ...scanStep,
          ],
        },
      ],
    });
    const allItems = r.parsed?.extracted?.items || [];
    const qual = allItems.filter(it => Number(it.price) <= 150);
    const skus = qual.map(x => x.sku).sort().join(',');
    const sum = String(qual.reduce((a, x) => a + Number(x.price), 0));
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'click', target: '#go-submit' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        { op: 'type', target: '#skus-input', value: skus },
        { op: 'type', target: '#total-input', value: sum },
        { op: 'click', target: '#submit-btn' },
      ],
    });
  },

  async T02(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t02?run=${sid}`, interactive: true });
    const tickQual = {
      op: 'for_each', selector: '.order-row[data-qual="1"]', max_iters: 10,
      steps: [
        { op: 'click', target: '#chk-{{@data-id}}' },
        { op: 'wait', settled: true, quiet_ms: 15 },
      ],
    };
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'select', target: '#f-region', value: 'West' },
        { op: 'select', target: '#f-priority', value: 'High' },
        { op: 'select', target: '#f-sort', value: 'amount_asc' },
        { op: 'click', target: '#btn-apply' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        tickQual,
        {
          op: 'while', when: { enabled: '#btn-next' }, max_iters: 12,
          steps: [
            { op: 'click', target: '#btn-next' },
            { op: 'wait', settled: true, quiet_ms: 20 },
            tickQual,
          ],
        },
        { op: 'click', target: '#btn-bulk' },
        { op: 'click', target: '#btn-confirm-ok' },
      ],
    });
  },

  async T03(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t03?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'type', target: '#w-company', value: 'Acme Robotics' },
        { op: 'type', target: '#w-tax', value: '94-1234567' },
        { op: 'select', target: '#w-country', value: 'US' },
        { op: 'select', target: '#w-state', value: 'CA' },
        { op: 'select', target: '#w-size', value: '50' },
        { op: 'click', target: '#next-1' },
        { op: 'type', target: '#w-first', value: 'Ada' },
        { op: 'type', target: '#w-last', value: 'Lovelace' },
        { op: 'type', target: '#w-email', value: 'ada@acme.test' },
        { op: 'type', target: '#w-phone', value: '415-555-0199' },
        { op: 'click', target: '#w-verify-2fa' },
        { op: 'click', target: '#next-2' },
        { op: 'if', when: { visible: '#terms-modal' }, then: [{ op: 'click', target: '#accept-terms' }] },
        { op: 'select', target: '#w-plan', value: 'enterprise' },
        { op: 'type', target: '#w-seats', value: '50' },
        { op: 'click', target: '#c-soc2' },
        { op: 'click', target: '#c-hipaa' },
        { op: 'click', target: '#c-dpa' },
        { op: 'click', target: '#next-3' },
        { op: 'type', target: '#w-card-name', value: 'Ada Lovelace' },
        { op: 'type', target: '#w-bill-email', value: 'billing@acme.test' },
        { op: 'type', target: '#w-po', value: 'PO-2026-88' },
        { op: 'select', target: '#w-curr', value: 'USD' },
        { op: 'click', target: '#next-4' },
        { op: 'assert', when: { selector: '#review-summary', text_contains: '$4500' }, message: 'review total mismatch' },
        { op: 'click', target: '#w-final-agree' },
        { op: 'click', target: '#btn-provision' },
      ],
    });
  },

  async T04(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t04?run=${sid}`, interactive: true });
    const steps = [
      { op: 'type', target: '#exp-title', value: 'Q4 Engineering Ops' },
      { op: 'type', target: '#exp-approver', value: 'cfo@acme.test' },
    ];
    for (let i = 0; i < T04_INPUT_ROWS.length; i++) {
      const r = T04_INPUT_ROWS[i];
      steps.push({ op: 'click', target: '#add-row' });
      steps.push({ op: 'type', target: `#row-${i}-desc`, value: r.desc });
      steps.push({ op: 'select', target: `#row-${i}-cat`, value: r.cat });
      steps.push({ op: 'type', target: `#row-${i}-amt`, value: r.amt });
    }
    steps.push({ op: 'assert', when: { selector: '#subtotal', text_contains: '$1845' }, message: 'subtotal mismatch' });
    steps.push({ op: 'click', target: '#submit-exp' });
    await mcp.call('act', { profile, settled: true, diff: true, steps });
  },

  async T05(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t05/page/1?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        {
          op: 'while', when: { exists: '#btn-add' }, max_iters: 8,
          steps: [
            {
              op: 'if', when: { visible: '#active-overlay' },
              then: [{ op: 'click', target: '#dismiss-overlay' }, { op: 'wait', settled: true, quiet_ms: 15 }],
            },
            { op: 'click', target: '#btn-add', check_occlusion: true },
            { op: 'wait', settled: true, quiet_ms: 15 },
            { op: 'click', target: '#next-step' },
            { op: 'wait', settled: true, quiet_ms: 15 },
          ],
        },
        { op: 'type', target: '#sh-coupon', value: 'AGENT20' },
        { op: 'click', target: '#apply-coupon' },
        { op: 'type', target: '#sh-name', value: 'Grace Hopper' },
        { op: 'type', target: '#sh-addr', value: '123 Compiler Way' },
        { op: 'type', target: '#sh-city', value: 'San Francisco' },
        { op: 'type', target: '#sh-zip', value: '94107' },
        { op: 'click', target: '#place-order' },
      ],
    });
  },

  async T06(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t06?run=${sid}`, interactive: true });
    const extVendors = {
      op: 'extract', selector: '.vendor-item[data-badge="SOC2-Ready"]', key: 'vendors',
      fields: { id: '@data-id', href: '.vlink@href' },
    };
    const r = await mcp.call('act', {
      profile, snapshot: false,
      steps: [
        { op: 'type', target: '#q-input', value: 'cloud' },
        { op: 'click', target: '#q-verified' },
        { op: 'click', target: '#btn-search' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        extVendors,
        {
          op: 'while', when: { enabled: '#v-next' }, max_iters: 10,
          steps: [
            { op: 'click', target: '#v-next' },
            { op: 'wait', settled: true, quiet_ms: 20 },
            extVendors,
          ],
        },
        {
          op: 'for_each', from_extracted: 'vendors', max_iters: 12,
          steps: [
            { op: 'open', target: '{{href}}' },
            {
              op: 'extract', selector: '.vendor-detail', key: 'audit',
              fields: { id: '@data-id', sla: '.d-sla', region: '.d-region', contact: '.d-contact' },
            },
          ],
        },
      ],
    });
    const audit = r.parsed?.extracted?.audit || [];
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'open', target: `/t06/submit?run=${sid}` },
        { op: 'type', target: '#audit-json', value: JSON.stringify(audit) },
        { op: 'click', target: '#btn-submit-audit' },
      ],
    });
  },

  async T07(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t07?run=${sid}`, interactive: true });
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'select', target: '#l-sev', value: 'CRITICAL' },
        { op: 'select', target: '#l-svc', value: 'auth-gateway' },
        { op: 'click', target: '#l-apply' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        {
          op: 'while', when: { enabled: '#l-next' }, until: { exists: '#inc-CORR-7742-OMEGA' }, max_iters: 15,
          steps: [
            { op: 'click', target: '#l-next' },
            { op: 'wait', settled: true, quiet_ms: 20 },
          ],
        },
        { op: 'assert', when: { exists: '#inc-CORR-7742-OMEGA' }, message: 'target incident not found' },
        { op: 'click', target: '#inc-CORR-7742-OMEGA' },
        { op: 'select', target: '#rem-act', value: 'revoke_session' },
        { op: 'type', target: '#rem-note', value: 'Confirmed replay anomaly' },
        { op: 'click', target: '#rem-exec' },
        { op: 'click', target: '#rem-confirm' },
      ],
    });
  },

  async T08(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t08?run=${sid}`, interactive: true });
    const restockPage = {
      op: 'for_each', selector: '.inv-row[data-low="true"]', max_iters: 10,
      steps: [
        { op: 'click', target: '#edit-{{@data-sku}}' },
        { op: 'type', target: '#qty-{{@data-sku}}', value: '{{@data-reorder}}' },
        { op: 'click', target: '#save-{{@data-sku}}' },
        { op: 'wait', settled: true, quiet_ms: 20 },
      ],
    };
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'wait', settled: true, quiet_ms: 20 },
        restockPage,
        {
          op: 'while', when: { enabled: '#inv-next' }, max_iters: 10,
          steps: [
            { op: 'click', target: '#inv-next' },
            { op: 'wait', settled: true, quiet_ms: 20 },
            restockPage,
          ],
        },
      ],
    });
  },

  async T09(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t09?run=${sid}`, interactive: true });
    // Phase 9A: Speculatively stage drafts, then hit mid-batch policy-violation assert with atomic rollback!
    const rbRes = await mcp.call('act', {
      profile, snapshot: false,
      steps: [
        { op: 'click', target: '#stage-p-0' },
        { op: 'click', target: '#stage-p-1' },
        { op: 'assert', when: { not_exists: '.poison-item[data-policy-violation="true"]' }, on_fail: 'rollback', message: 'Policy violation in Batch A' },
        { op: 'click', target: '#commit-poison' },
      ],
    });
    if (!rbRes.parsed?.assertion_failed || !rbRes.parsed?.rolled_back) {
      throw new Error(`T09 expected assertion_failed+rolled_back, got: ${rbRes.raw}`);
    }
    // Phase 9B: Verify rollback restored #draft-count to 0, then process all 5 clean queue pages in 1 batch!
    const tickClean = {
      op: 'for_each', selector: '.clean-row[data-ok="1"]', max_iters: 10,
      steps: [{ op: 'click', target: '#cchk-{{@data-id}}' }],
    };
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'assert', when: { selector: '#draft-count', text_contains: 'Draft staged: 0' }, message: 'rollback failed to restore DOM draft count' },
        { op: 'click', target: '#tab-clean' },
        { op: 'select', target: '#c-status', value: 'Ready' },
        { op: 'click', target: '#c-apply' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        tickClean,
        {
          op: 'while', when: { enabled: '#c-next' }, max_iters: 10,
          steps: [
            { op: 'click', target: '#c-next' },
            { op: 'wait', settled: true, quiet_ms: 20 },
            tickClean,
          ],
        },
        { op: 'click', target: '#c-finalize' },
      ],
    });
  },

  async T10(mcp, baseUrl, profile, sid) {
    await mcp.call('open', { profile, url: `${baseUrl}/t10?run=${sid}`, interactive: true });
    const addBest = {
      op: 'for_each', selector: '.hw-card[data-best-value="true"]', max_iters: 10,
      steps: [
        { op: 'click', target: '#add-{{@data-sku}}' },
        { op: 'wait', settled: true, quiet_ms: 15 },
      ],
    };
    await mcp.call('act', {
      profile, settled: true, diff: true,
      steps: [
        { op: 'select', target: '#h-cat', value: 'Hardware' },
        { op: 'click', target: '#h-instock' },
        { op: 'click', target: '#h-apply' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        addBest,
        {
          op: 'while', when: { enabled: '#h-next' }, max_iters: 10,
          steps: [
            { op: 'click', target: '#h-next' },
            { op: 'wait', settled: true, quiet_ms: 20 },
            addBest,
          ],
        },
        { op: 'click', target: '#h-go-cart' },
        { op: 'wait', settled: true, quiet_ms: 20 },
        { op: 'type', target: '#c-promo', value: 'SAVE15' },
        { op: 'click', target: '#c-apply-promo' },
        { op: 'type', target: '#c-name', value: 'Alan Turing' },
        { op: 'type', target: '#c-street', value: '42 Enigma Blvd' },
        { op: 'type', target: '#c-city', value: 'London' },
        { op: 'type', target: '#c-zip', value: 'EC1A' },
        { op: 'click', target: '#c-to-2' },
        { op: 'type', target: '#c-po', value: 'PO-HW-99' },
        { op: 'type', target: '#c-dept', value: 'Systems' },
        { op: 'type', target: '#c-cc', value: 'CC-404' },
        { op: 'click', target: '#c-to-3' },
        { op: 'click', target: '#c-agree' },
        { op: 'click', target: '#c-submit' },
      ],
    });
  },
};

const TASK_META = [
  { id: 'T01', name: '8-Page Catalog Filter & Extraction (w/ Promos & Secret Redaction)' },
  { id: 'T02', name: '6-Page Faceted Table Sort, Filter & Bulk Approval' },
  { id: 'T03', name: '5-Step Onboarding Wizard (Dynamic State, Validation & Modal)' },
  { id: 'T04', name: 'Dynamic Expense Report (8 Repeating Line Items)' },
  { id: 'T05', name: '6-Page Store Flow under Intermittent Occlusion Modal Storm' },
  { id: 'T06', name: '4-Page Search + 6 Detail-Page Drill-Down Extractions' },
  { id: 'T07', name: '12-Page Audit Log Early-Stop Needle Hunt & Remediation' },
  { id: 'T08', name: '5-Page Warehouse Inventory Inline-Edit Reconciliation' },
  { id: 'T09', name: 'Compliance Queue + Policy-Violation Rollback Safety Trap' },
  { id: 'T10', name: '6-Page Hardware Catalog Cart Assembly & 3-Step Checkout' },
];

async function runMode(modeName, taskMap, srv, opts) {
  const daemon = await startDaemon(opts.marrowd, opts.marrow);
  const mcp = new McpHarness(opts.marrow, daemon.socket);
  await mcp.init();
  const results = [];
  const tAll0 = performance.now();
  try {
    for (let i = 0; i < TASK_META.length; i++) {
      const meta = TASK_META[i];
      const profile = `p${i + 1}`;
      const sid = `${modeName}-${meta.id}-${opts.seed}`;
      mcp.resetMetrics();
      const t0 = performance.now();
      let errMsg = '';
      try {
        await taskMap[meta.id](mcp, srv.baseUrl, profile, sid);
      } catch (e) {
        errMsg = String(e?.message || e);
      }
      const wallMs = round2(performance.now() - t0);
      const ver = await (await fetch(`${srv.baseUrl}/api/verify/${meta.id}?run=${encodeURIComponent(sid)}`)).json();
      const totalBytes = mcp.reqBytes + mcp.respBytes;
      results.push({
        id: meta.id,
        name: meta.name,
        verified: !!ver.verified && !errMsg && mcp.secretLeaks === 0,
        reason: errMsg || ver.reason || (mcp.secretLeaks > 0 ? `secretLeaks=${mcp.secretLeaks}` : ''),
        turns: mcp.turns,
        reqBytes: mcp.reqBytes,
        respBytes: mcp.respBytes,
        totalBytes,
        estTokens: Math.ceil(totalBytes / 4),
        respEstTokens: Math.ceil(mcp.respBytes / 4),
        wallMs,
        secretLeaks: mcp.secretLeaks,
      });
    }
    const totalWallMs = round2(performance.now() - tAll0);
    const memMib = sampleMemMib(daemon.proc.pid);
    const verifiedCount = results.filter(r => r.verified).length;
    const totalTurns = results.reduce((a, r) => a + r.turns, 0);
    const totalReqBytes = results.reduce((a, r) => a + r.reqBytes, 0);
    const totalRespBytes = results.reduce((a, r) => a + r.respBytes, 0);
    const totalBytes = totalReqBytes + totalRespBytes;
    const minTurns = Math.min(...results.map(r => r.turns));
    const maxTurns = Math.max(...results.map(r => r.turns));
    return {
      mode: modeName,
      verified: `${verifiedCount}/${results.length}`,
      verifiedCount,
      totalTasks: results.length,
      totalTurns,
      minTaskTurns: minTurns,
      maxTaskTurns: maxTurns,
      avgTurnsPerTask: round2(totalTurns / results.length),
      totalReqBytes,
      totalRespBytes,
      totalBytes,
      estTotalTokens: Math.ceil(totalBytes / 4),
      estRespTokens: Math.ceil(totalRespBytes / 4),
      totalWallMs,
      marrowdMemMib: memMib,
      secretLeaks: results.reduce((a, r) => a + r.secretLeaks, 0),
      tasks: results,
    };
  } finally {
    await mcp.close();
    await daemon.stop();
  }
}

const opts = parseArgs(process.argv.slice(2));
const srv = await startEvalServer(opts.seed);
try {
  const modes = opts.mode === 'baseline'
    ? ['imperative', 'linear-steps']
    : opts.mode === 'all'
      ? ['imperative', 'linear-steps', 'extended-steps']
      : [opts.mode];
  const report = {
    schemaVersion: 'marrow.long_horizon_eval.v1',
    seed: opts.seed,
    timestamp: new Date().toISOString(),
    host: { platform: os.platform(), arch: os.arch(), cpus: os.cpus().length },
    runs: {},
  };
  const registry = {
    imperative: IMPERATIVE_TASKS,
    'linear-steps': LINEAR_STEPS_TASKS,
    'extended-steps': EXTENDED_STEPS_TASKS,
  };
  for (const m of modes) {
    if (!registry[m]) throw new Error(`Unknown mode: ${m}`);
    const run = await runMode(m, registry[m], srv, opts);
    report.runs[m] = run;
    console.log(`\n=== MODE: ${m} | Verified ${run.verified} | Total turns=${run.totalTurns} (min=${run.minTaskTurns}, max=${run.maxTaskTurns}) | RespBytes=${run.totalRespBytes} (~${run.estRespTokens} tok) | TotalBytes=${run.totalBytes} (~${run.estTotalTokens} tok) | Wall=${run.totalWallMs}ms | Mem=${run.marrowdMemMib}MiB ===`);
    for (const t of run.tasks) {
      console.log(`  ${t.verified ? 'PASS' : 'FAIL'} ${t.id} turns=${String(t.turns).padStart(2)} resp=${String(t.respBytes).padStart(6)}B total=${String(t.totalBytes).padStart(6)}B wall=${String(t.wallMs).padStart(6)}ms${t.reason ? '  [' + t.reason + ']' : ''}`);
    }
  }
  if (opts.outJson) {
    fs.mkdirSync(path.dirname(opts.outJson), { recursive: true });
    fs.writeFileSync(opts.outJson, JSON.stringify(report, null, 2) + '\n');
    console.log('\nWrote report:', opts.outJson);
  }
} finally {
  await srv.close();
}
