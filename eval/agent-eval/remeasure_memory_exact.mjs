#!/usr/bin/env node
// Zero-API-Cost Exact-PID Memory Remeasurement for PR #31:
//   Replays all 15 local workflows (T01..T15) and all 10 live public sites (S01..S10)
//   deterministically over MCP (ZERO paid LLM calls) using exact-PID process-tree
//   accounting:
//     - Marrow Cold / Local: ONLY `marrowd` + `marrow` (2p)
//     - Marrow Warm:         ONLY `marrowd` + `marrow` (2p, explicitly excluding `node swarm_mcp_bridge.mjs`)
//     - Blood Browser:       ONLY `blood-browser` + `blood-browser __cdp-page` (2p, explicitly excluding `node blood_mcp_proxy.mjs`)
//     - Chrome:              Chrome process tree + `@playwright/mcp` (exact)
//
// Writes `eval/agent-eval/memory_remeasure_results.json`.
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
import { ensureBloodBrowser } from './blood_browser_pin.mjs';
import { collectTreePids, median, round2, sampleMemory } from '../../bench/compare/lib/metrics.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';
const SWARM_BRIDGE = path.join(__dirname, 'swarm_mcp_bridge.mjs');

const activeProcs = new Set();
function spawnTracked(bin, argv, opts = {}) {
  const proc = spawn(bin, argv, opts);
  activeProcs.add(proc);
  proc.errBuf = '';
  if (proc.stderr) proc.stderr.on('data', d => { proc.errBuf = (proc.errBuf + d.toString('utf8')).slice(-2000); });
  proc.finished = new Promise(res => proc.on('close', (code, signal) => { activeProcs.delete(proc); res({ code, signal }); }));
  return proc;
}
async function killTree(procs) {
  const roots = (Array.isArray(procs) ? procs : [procs]).filter(Boolean);
  for (const p of roots) {
    for (const pid of collectTreePids([p.pid])) try { process.kill(pid, 'SIGTERM'); } catch {}
    try { p.kill('SIGTERM'); } catch {}
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(2000)]);
  for (const p of roots) {
    for (const pid of collectTreePids([p.pid])) try { process.kill(pid, 'SIGKILL'); } catch {}
    try { p.kill('SIGKILL'); } catch {}
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(800)]);
}

function getFreePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.unref();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}
function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = '';
      r.on('data', d => { b += d; });
      r.on('end', () => {
        if (r.statusCode !== 200) return rej(new Error(`HTTP ${r.statusCode}`));
        try { res(JSON.parse(b)); } catch (e) { rej(e); }
      });
    });
    req.on('error', rej);
    req.setTimeout(5000, () => req.destroy(new Error('HTTP timeout')));
  });
}

class McpClient {
  constructor(proc) {
    this.proc = proc;
    this.id = 1;
    this.pend = new Map();
    this.buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const l = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        if (!l.trim()) continue;
        try {
          const m = JSON.parse(l);
          if (m.id !== undefined && this.pend.has(m.id)) {
            const p = this.pend.get(m.id);
            this.pend.delete(m.id);
            clearTimeout(p.t);
            p.res(m);
          }
        } catch {}
      }
    });
  }
  req(method, params, timeoutMs = 25000) {
    return new Promise((res, rej) => {
      const id = this.id++;
      const t = setTimeout(() => { this.pend.delete(id); rej(new Error(`MCP timeout ${method}`)); }, timeoutMs);
      this.pend.set(id, { res, rej, t });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  async init() {
    await this.req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mem', version: '1' } });
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
  }
  call(name, args = {}) {
    return this.req('tools/call', { name, arguments: args });
  }
}

function exactBinaryPids(rootPid, binaryBaseNames) {
  const tree = collectTreePids([rootPid]);
  if (!tree.size) return [];
  try {
    const out = execFileSync('ps', ['-o', 'pid=,args=', '-p', [...tree].join(',')], { encoding: 'utf8', timeout: 4000 });
    const outPids = [];
    for (const line of out.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      const argv0 = m[2].trim().split(/\s+/)[0] || '';
      const base = path.basename(argv0);
      if (binaryBaseNames.includes(base)) outPids.push(pid);
    }
    return outPids;
  } catch {
    return [];
  }
}

function medRange(vals, digits = 2) {
  const s = vals.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return { median: 0, min: 0, max: 0 };
  const mid = Math.floor(s.length / 2);
  const med = s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  const r = v => Number(v.toFixed(digits));
  return { median: r(med), min: r(s[0]), max: r(s[s.length - 1]) };
}

// Local 15 task URLs + exact Blood Browser read mode recorded in the autonomous race
function localTasks(origin) {
  return [
    { id: 'T01_ecom_search_filter_sort', url: `${origin}/shop`, bbOp: 'tree' },
    { id: 'T02_ecom_variant_cart_promo', url: `${origin}/shop/product/kb-pro`, bbOp: 'tree' },
    { id: 'T03_ecom_order_history', url: `${origin}/shop/account/orders`, bbOp: 'tree' },
    { id: 'T04_ecom_interactive_diff_loop', url: `${origin}/shop`, bbOp: 'tree' },
    { id: 'T05_ecom_markdown_compare', url: `${origin}/shop/compare`, bbOp: 'markdown' },
    { id: 'T06_saas_idb_persist_reload', url: `${origin}/saas/workspace`, bbOp: 'tree' },
    { id: 'T07_saas_bulk_table_filter', url: `${origin}/saas/users`, bbOp: 'tree' },
    { id: 'T08_saas_semantic_form_entry', url: `${origin}/saas/onboarding`, bbOp: 'tree' },
    { id: 'T09_repo_browse_files', url: `${origin}/git/acme/core`, bbOp: 'tree' },
    { id: 'T10_repo_filter_comment_issue', url: `${origin}/git/acme/core/issues`, bbOp: 'tree' },
    { id: 'T11_repo_label_triage', url: `${origin}/git/acme/core/issues/107`, bbOp: 'tree' },
    { id: 'T12_repo_markdown_readme', url: `${origin}/git/acme/core/readme`, bbOp: 'markdown' },
    { id: 'T13_forum_search_upvote_reply', url: `${origin}/forum`, bbOp: 'tree' },
    { id: 'T14_shadow_slotted_checkout', url: `${origin}/embed/shadow-checkout`, bbOp: 'tree' },
    { id: 'T15_iframe_same_origin_payment', url: `${origin}/embed/checkout`, bbOp: 'tree' },
  ];
}

const LIVE_SITES = [
  { id: 'S01_wikipedia_wasm', url: 'https://en.wikipedia.org/wiki/WebAssembly', bbOp: 'markdown' },
  { id: 'S02_pypi_flask', url: 'https://pypi.org/project/flask/', bbOp: 'markdown' },
  { id: 'S03_rubygems_sinatra', url: 'https://rubygems.org/gems/sinatra', bbOp: 'markdown' },
  { id: 'S04_lobsters_top', url: 'https://lobste.rs/', bbOp: 'markdown' },
  { id: 'S05_vite_ssr_docs', url: 'https://vite.dev/guide/ssr', bbOp: 'markdown' },
  { id: 'S06_docsrs_tokio', url: 'https://docs.rs/releases/search?query=tokio', bbOp: 'markdown' },
  { id: 'S07_arxiv_attention', url: 'https://arxiv.org/abs/1706.03762', bbOp: 'markdown' },
  { id: 'S08_github_curl', url: 'https://github.com/curl/curl', bbOp: 'markdown' },
  { id: 'S09_w3c_webdriver', url: 'https://www.w3.org/TR/webdriver2/', bbOp: 'markdown' },
  { id: 'S10_ietf_rfc9110', url: 'https://datatracker.ietf.org/doc/rfc9110/', bbOp: 'markdown' },
];

async function measureOneMarrow(bins, url, sharedDaemon = null) {
  const workDir = fs.mkdtempSync('/tmp/mrm-m-');
  const procs = [];
  try {
    let sock, daemonPid, mcpProc;
    if (!sharedDaemon) {
      sock = path.join(workDir, 'm.sock');
      const env = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
      const d = spawnTracked(bins.marrowd, ['--socket', sock, '--vault', path.join(workDir, 'v.db'), '--threads', '2', '--max-workers', '8'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
      procs.push(d);
      for (let i = 0; i < 300 && !fs.existsSync(sock); i++) await sleep(15);
      daemonPid = d.pid;
      mcpProc = spawnTracked(bins.marrow, ['--socket', sock, 'mcp', '--profile', 'core'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
      procs.push(mcpProc);
    } else {
      daemonPid = sharedDaemon.daemon.pid;
      mcpProc = spawnTracked(process.execPath, [SWARM_BRIDGE, bins.marrow, sharedDaemon.sock], { stdio: ['pipe', 'pipe', 'ignore'] });
      procs.push(mcpProc);
    }
    const cli = new McpClient(mcpProc);
    await cli.init();
    await cli.call('open', { url });
    await cli.call('snapshot', {});
    // Exact PIDs: marrowd + ONLY child `marrow` executable (NEVER `node swarm_mcp_bridge.mjs`!)
    const marrowChildPids = sharedDaemon ? exactBinaryPids(mcpProc.pid, ['marrow']) : [mcpProc.pid];
    const mem = sampleMemory([daemonPid, ...marrowChildPids]);
    return { peak_mib: mem.pss_mib, peak_rss_mib: mem.rss_mib, processes: mem.processes };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

async function measureOneBloodBrowser(bins, url, op, allowPrivate) {
  const workDir = fs.mkdtempSync('/tmp/mrm-b-');
  const procs = [];
  try {
    const argv = ['mcp', ...(allowPrivate ? ['--allow-private-networks'] : [])];
    const p = spawnTracked(bins.bloodBrowser.binPath, argv, {
      cwd: workDir,
      env: { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    procs.push(p);
    const cli = new McpClient(p);
    await cli.init();
    await cli.call('goto', { url });
    await cli.call(op, {});
    // Exact blood-browser process tree ONLY (blood-browser MCP + blood-browser __cdp-page; ZERO Node!)
    const mem = sampleMemory([p.pid]);
    return { peak_mib: mem.pss_mib, peak_rss_mib: mem.rss_mib, processes: mem.processes };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

async function measureOneChrome(bins, url) {
  const workDir = fs.mkdtempSync('/tmp/mrm-c-');
  const procs = [];
  try {
    const port = await getFreePort();
    const needsHeadlessNew = !path.basename(bins.chrome).includes('headless-shell');
    const ch = spawnTracked(bins.chrome, [
      ...(needsHeadlessNew ? ['--headless=new'] : []),
      '--no-sandbox', '--disable-gpu', '--no-first-run', '--use-mock-keychain',
      '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(workDir, 'prof')}`, 'about:blank',
    ], { env: IS_DARWIN ? process.env : { PATH: process.env.PATH, HOME: workDir }, stdio: ['ignore', 'ignore', 'pipe'] });
    procs.push(ch);
    for (let i = 0; i < 300; i++) {
      try { await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(20); }
    }
    const mcp = spawnTracked(bins.pwMcp, ['--cdp-endpoint', `http://127.0.0.1:${port}`, '--timeout-action', '8000', '--timeout-navigation', '15000'], {
      cwd: workDir, stdio: ['pipe', 'pipe', 'ignore'],
    });
    procs.push(mcp);
    const cli = new McpClient(mcp);
    await cli.init();
    await cli.call('browser_navigate', { url });
    await cli.call('browser_snapshot', {});
    const mem = sampleMemory([ch.pid, mcp.pid]);
    return { peak_mib: mem.pss_mib, peak_rss_mib: mem.rss_mib, processes: mem.processes };
  } finally {
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  const bins = {
    marrow: path.join(REPO_ROOT, 'build/marrow'),
    marrowd: path.join(REPO_ROOT, 'build/marrowd'),
    bloodBrowser: ensureBloodBrowser(),
    chrome: IS_DARWIN ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/local/bin/chrome-headless-shell',
    pwMcp: '/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp',
  };

  const srv = await startEvalServers({ mainPort: 0, partnerPort: 0 });
  const localOut = { 'marrow-mcp': [], 'blood-browser-mcp': [], 'chromium-pw-mcp': [] };
  const liveOut = { 'marrow-cold': [], 'blood-browser-mcp': [], 'chromium-pw-mcp': [], 'marrow-warm': [] };

  try {
    console.error('=== 1. Remeasuring 15 local tasks (exact PIDs, $0.00 API) ===');
    for (const t of localTasks(srv.mainOrigin)) {
      const m = await measureOneMarrow(bins, t.url);
      const b = await measureOneBloodBrowser(bins, t.url, t.bbOp, true);
      const c = await measureOneChrome(bins, t.url);
      localOut['marrow-mcp'].push({ id: t.id, ...m });
      localOut['blood-browser-mcp'].push({ id: t.id, bb_op: t.bbOp, ...b });
      localOut['chromium-pw-mcp'].push({ id: t.id, ...c });
      console.error(`  ${t.id.padEnd(32)} marrow=${m.peak_mib}MiB(${m.processes}p) | bb=${b.peak_mib}MiB(${b.processes}p,${t.bbOp}) | chrome=${c.peak_mib}MiB(${c.processes}p)`);
    }

    console.error('\n=== 2. Remeasuring 10 live public sites (exact PIDs, $0.00 API) ===');
    const warmDir = fs.mkdtempSync('/tmp/mrm-warm-');
    const warmSock = path.join(warmDir, 'm.sock');
    const warmEnv = { PATH: process.env.PATH, HOME: warmDir, LANG: 'C.UTF-8', TZ: 'UTC', MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
    const warmDaemon = spawnTracked(bins.marrowd, ['--socket', warmSock, '--vault', path.join(warmDir, 'v.db'), '--threads', '2', '--max-workers', '8'], { env: warmEnv, stdio: ['ignore', 'ignore', 'pipe'] });
    for (let i = 0; i < 300 && !fs.existsSync(warmSock); i++) await sleep(15);
    try {
      for (const s of LIVE_SITES) {
        const mc = await measureOneMarrow(bins, s.url, null);
        const bb = await measureOneBloodBrowser(bins, s.url, s.bbOp, false);
        const cr = await measureOneChrome(bins, s.url);
        const mw = await measureOneMarrow(bins, s.url, { daemon: warmDaemon, sock: warmSock });
        liveOut['marrow-cold'].push({ id: s.id, ...mc });
        liveOut['blood-browser-mcp'].push({ id: s.id, ...bb });
        liveOut['chromium-pw-mcp'].push({ id: s.id, ...cr });
        liveOut['marrow-warm'].push({ id: s.id, ...mw });
        console.error(`  ${s.id.padEnd(24)} cold=${mc.peak_mib}MiB(${mc.processes}p) | warm=${mw.peak_mib}MiB(${mw.processes}p) | bb=${bb.peak_mib}MiB(${bb.processes}p) | chrome=${cr.peak_mib}MiB(${cr.processes}p)`);
      }
    } finally {
      await killTree([warmDaemon]);
      try { fs.rmSync(warmDir, { recursive: true, force: true }); } catch {}
    }
  } finally {
    await srv.close();
  }

  const summarizeGroup = grp => {
    const out = {};
    for (const [k, arr] of Object.entries(grp)) {
      out[k] = {
        peak_mib: medRange(arr.map(x => x.peak_mib)),
        peak_rss_mib: medRange(arr.map(x => x.peak_rss_mib)),
        max_processes: Math.max(...arr.map(x => x.processes)),
      };
    }
    return out;
  };

  const report = {
    schema_version: 1,
    recorded_at: new Date().toISOString(),
    reproduce: 'node eval/agent-eval/remeasure_memory_exact.mjs',
    note: 'Zero-API-cost exact-PID memory remeasurement fixing the PR #31 findMcpChildPids worktree-path substring bug (which had charged Node blood_mcp_proxy.mjs ~12.5 MiB footprint / ~42 MiB RSS onto Blood Browser local runs and Node swarm_mcp_bridge.mjs onto Marrow Warm runs).',
    memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss',
    local_15_summary: summarizeGroup(localOut),
    live_10_summary: summarizeGroup(liveOut),
    local_15: localOut,
    live_10: liveOut,
  };

  const outPath = path.join(__dirname, 'memory_remeasure_results.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({ local_15_summary: report.local_15_summary, live_10_summary: report.live_10_summary }, null, 2));
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
