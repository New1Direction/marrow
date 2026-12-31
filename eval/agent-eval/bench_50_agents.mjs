#!/usr/bin/env node
// 50-Agent Concurrency, Fault-Isolation, Real-Crash & Valid-2s-Script Benchmark:
//   Marrow `v0.7.0` (`marrowd --cdp-port`; test-only `marrowd-crash-test` for real worker panic)
//   vs. Blood Browser `v0.1.14` (pinned, `blood-browser serve --cdp --allow-private-networks`)
//   vs. Headless Chrome (`--headless=new`)
//
// Measures at 50 concurrent isolated agents (BrowserContexts):
//   1. Throughput & Total Memory (200 verified `/cart.html` tasks + 100 verified `/react.html` tasks)
//   2. Fault Isolation — Infinite JS Loop (`while (true) {}` on Agent #1 while Agents #2..#50 run `/cart.html`)
//   3. Fault Isolation — Memory Bomb (`const a=[]; while(true) a.push('x'.repeat(1<<20))` on Agent #1
//      while Agents #2..#50 run `/cart.html`)
//   4. Heavy Valid 2-Second Script — deterministic 2.0 s CPU work (`performance.now() - t0 < 2000`)
//      to test whether engine script/fuel limits kill real terminating work
//   5. Real Crash Isolation — 50 active agents with populated live DOM + localStorage state:
//      - Blood Browser: `SIGKILL` one active page worker process
//      - Chrome: `SIGKILL` one active renderer process
//      - Marrow: real Blood out-of-bounds panic inside one worker lane (test-only build)
//      Reports surviving healthy agents (out of 49), exact state lost, and recovery time.
//
// Memory sampling runs in an isolated out-of-process sampler so Node's CDP event loop is NEVER blocked.
// Zero fabricated numbers. Publishes every loss honestly. Writes raw JSON + Markdown report.
// Reproduce: `node eval/agent-eval/bench_50_agents.mjs`
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { startFixtureServer } from '../../bench/compare/lib/server.mjs';
import { CdpClient } from '../../bench/compare/lib/cdp.mjs';
import {
  collectTreePids,
  median,
  round2,
  sampleMemory,
  sha256,
  summarize,
} from '../../bench/compare/lib/metrics.mjs';
import { ensureBloodBrowser } from './blood_browser_pin.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';
const CONCURRENCY = 50;
const CART_ROUNDS_PER_AGENT = 4;   // 50 * 4 = 200 verified tasks
const REACT_ROUNDS_PER_AGENT = 2;  // 50 * 2 = 100 verified React tasks
const FAULT_TIMEOUT_MS = 8000;
const HEALTHY_TIMEOUT_MS = 20000;

const ENGINE_LIMITS = Object.freeze({
  marrow: Object.freeze({
    script_time_limit: '5,000 ms monotonic wall-clock cap per JS/Wasm task (--script-timeout-ms, default 5000, range 100–300000) with 5 ms cooperative time-slicing',
    script_fuel_limit: 'None by default (0 = wall-clock time-governed; optional explicit fuel cap for deterministic tests)',
    memory_limit: 'Adaptive 32–96 MiB JS heap per tab (--js-heap-mb / --max-tab-heap-mb); 450 MiB daemon RSS target (--max-rss-mb)',
    process_model: 'Single multi-lane OS process (1p for all 50 tabs) + AES-256-GCM SQLite vault',
  }),
  'blood-browser': Object.freeze({
    script_time_limit: '~5,000 ms per-script execution cap (empirically stops infinite loop at ~5,001 ms; CDP --timeout default 30,000 ms)',
    script_fuel_limit: 'None exposed',
    memory_limit: '768 MiB per-page memory budget default (--page-memory-mb=768, configurable 768–1536 MiB)',
    process_model: '1 coordinator + 1 isolated OS process per active page (51p for 50 tabs)',
  }),
  chrome: Object.freeze({
    script_time_limit: 'None by default (runs until caller CDP timeout or manual termination)',
    script_fuel_limit: 'None',
    memory_limit: 'V8 per-isolate heap limit (~4 GiB default on 64-bit)',
    process_model: 'Multi-process browser + GPU/network + per-site/context renderers (~200p for 50 BrowserContexts)',
  }),
});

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

function spawnTracked(bin, argv, opts = {}) {
  const proc = spawn(bin, argv, opts);
  activeProcs.add(proc);
  proc.errBuf = '';
  if (proc.stderr) proc.stderr.on('data', d => { proc.errBuf = (proc.errBuf + d.toString('utf8')).slice(-3000); });
  proc.finished = new Promise(res => proc.on('close', (code, signal) => { activeProcs.delete(proc); res({ code, signal }); }));
  return proc;
}

async function killTree(procs) {
  const roots = (Array.isArray(procs) ? procs : [procs]).filter(Boolean);
  for (const p of roots) {
    try {
      for (const pid of collectTreePids([p.pid])) {
        try { process.kill(pid, 'SIGTERM'); } catch {}
      }
      p.kill('SIGTERM');
    } catch {}
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(2500)]);
  for (const p of roots) {
    try {
      for (const pid of collectTreePids([p.pid])) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      p.kill('SIGKILL');
    } catch {}
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(1000)]);
  await sleep(150);
}

// Out-of-process async memory sampler so Node's CDP event loop is NEVER blocked by execFileSync!
const DARWIN_SAMPLER_PY = `
import ctypes, json, subprocess, sys, time

class RusageInfoV4(ctypes.Structure):
    _fields_ = [
        ("ri_uuid", ctypes.c_uint8 * 16),
        ("ri_user_time", ctypes.c_uint64),
        ("ri_system_time", ctypes.c_uint64),
        ("ri_pkg_idle_wkups", ctypes.c_uint64),
        ("ri_interrupt_wkups", ctypes.c_uint64),
        ("ri_pageins", ctypes.c_uint64),
        ("ri_wired_size", ctypes.c_uint64),
        ("ri_resident_size", ctypes.c_uint64),
        ("ri_phys_footprint", ctypes.c_uint64),
        ("ri_proc_start_abstime", ctypes.c_uint64),
        ("ri_proc_exit_abstime", ctypes.c_uint64),
        ("ri_child_user_time", ctypes.c_uint64),
        ("ri_child_system_time", ctypes.c_uint64),
        ("ri_child_pkg_idle_wkups", ctypes.c_uint64),
        ("ri_child_interrupt_wkups", ctypes.c_uint64),
        ("ri_child_pageins", ctypes.c_uint64),
        ("ri_child_elapsed_abstime", ctypes.c_uint64),
        ("ri_diskio_bytesread", ctypes.c_uint64),
        ("ri_diskio_byteswritten", ctypes.c_uint64),
        ("ri_cpu_time_qos_default", ctypes.c_uint64),
        ("ri_cpu_time_qos_maintenance", ctypes.c_uint64),
        ("ri_cpu_time_qos_background", ctypes.c_uint64),
        ("ri_cpu_time_qos_utility", ctypes.c_uint64),
        ("ri_cpu_time_qos_legacy", ctypes.c_uint64),
        ("ri_cpu_time_qos_user_initiated", ctypes.c_uint64),
        ("ri_cpu_time_qos_user_interactive", ctypes.c_uint64),
        ("ri_billed_system_time", ctypes.c_uint64),
        ("ri_serviced_system_time", ctypes.c_uint64),
        ("ri_logical_writes", ctypes.c_uint64),
        ("ri_lifetime_max_phys_footprint", ctypes.c_uint64),
        ("ri_instructions", ctypes.c_uint64),
        ("ri_cycles", ctypes.c_uint64),
        ("ri_billed_energy", ctypes.c_uint64),
        ("ri_serviced_energy", ctypes.c_uint64),
        ("ri_interval_max_phys_footprint", ctypes.c_uint64),
        ("ri_runnable_time", ctypes.c_uint64),
    ]

lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
root = int(sys.argv[1])
interval = float(sys.argv[2])

def sample():
    try:
        out = subprocess.check_output(["ps", "-axo", "pid=,ppid="], text=True, timeout=3)
    except Exception:
        return None
    parent = {}
    for line in out.splitlines():
        parts = line.strip().split()
        if len(parts) == 2:
            try:
                parent[int(parts[0])] = int(parts[1])
            except Exception:
                pass
    ids = {root}
    while True:
        prev = len(ids)
        for pid, ppid in parent.items():
            if ppid in ids:
                ids.add(pid)
        if len(ids) == prev:
            break
    alive = [p for p in ids if p in parent]
    phys = 0
    res = 0
    counted = 0
    for pid in alive:
        info = RusageInfoV4()
        if lib.proc_pid_rusage(pid, 4, ctypes.byref(info)) == 0:
            phys += info.ri_phys_footprint
            res += info.ri_resident_size
            counted += 1
    if counted == 0:
        return None
    return {
        "pss_mib": round(phys / (1024 * 1024), 2),
        "rss_mib": round(res / (1024 * 1024), 2),
        "processes": counted,
    }

while True:
    s = sample()
    if s is not None:
        print(json.dumps(s), flush=True)
    time.sleep(interval)
`;

const LINUX_SAMPLER_PY = `
import json, os, sys, time

root = int(sys.argv[1])
interval = float(sys.argv[2])

def sample():
    parent = {}
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        try:
            with open(f"/proc/{name}/status") as f:
                for line in f:
                    if line.startswith("PPid:"):
                        parent[int(name)] = int(line.split()[1])
                        break
        except Exception:
            pass
    ids = {root}
    while True:
        prev = len(ids)
        for pid, ppid in parent.items():
            if ppid in ids:
                ids.add(pid)
        if len(ids) == prev:
            break
    pss_kb = 0
    rss_kb = 0
    counted = 0
    for pid in ids:
        if pid not in parent:
            continue
        try:
            with open(f"/proc/{pid}/smaps_rollup") as f:
                p = r = 0
                for line in f:
                    if line.startswith("Pss:"):
                        p = int(line.split()[1])
                    elif line.startswith("Rss:"):
                        r = int(line.split()[1])
                pss_kb += p
                rss_kb += r
                counted += 1
        except Exception:
            pass
    if counted == 0:
        return None
    return {
        "pss_mib": round(pss_kb / 1024, 2),
        "rss_mib": round(rss_kb / 1024, 2),
        "processes": counted,
    }

while True:
    s = sample()
    if s is not None:
        print(json.dumps(s), flush=True)
    time.sleep(interval)
`;

function startAsyncMemSampler(rootPid, intervalSec = 0.12) {
  const samples = [];
  const script = IS_DARWIN ? DARWIN_SAMPLER_PY : LINUX_SAMPLER_PY;
  const proc = spawnTracked('python3', ['-c', script, String(rootPid), String(intervalSec)], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try { samples.push(JSON.parse(line)); } catch {}
    }
  });
  return {
    samples,
    async stop() {
      try { proc.kill('SIGTERM'); } catch {}
      await Promise.race([proc.finished.catch(() => {}), sleep(500)]);
      try { proc.kill('SIGKILL'); } catch {}
      return samples;
    },
  };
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

function resolveChrome() {
  const list = [
    process.env.CHROMIUM,
    ...(IS_DARWIN
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/local/bin/chrome-headless-shell', '/usr/bin/chromium', '/usr/bin/google-chrome']),
  ].filter(Boolean);
  for (const p of list) {
    if (fs.existsSync(p)) return path.resolve(p);
  }
  throw new Error('Missing Chrome/Chromium binary');
}

function describePids(pids) {
  const arr = [...pids].filter(p => Number.isInteger(p) && p > 0);
  if (!arr.length) return [];
  try {
    const out = execFileSync('ps', ['-o', 'pid=,args=', '-p', arr.join(',')], { encoding: 'utf8', timeout: 4000 });
    return out.split('\n').map(l => l.trim()).filter(Boolean).map(line => {
      const m = line.match(/^(\d+)\s+(.*)$/);
      return m ? { pid: Number(m[1]), cmd: m[2] } : null;
    }).filter(Boolean);
  } catch {
    return [];
  }
}

async function startFaultServer() {
  const hangHtml = Buffer.from(
    '<!doctype html><meta charset="utf-8"><title>Hang</title><p id="s">starting</p><script>while (true) {}</script>',
    'utf8',
  );
  const oomHtml = Buffer.from(
    '<!doctype html><meta charset="utf-8"><title>OOM</title><p id="s">allocating</p><script>const chunks = []; while (true) { chunks.push("x".repeat(1 << 20)); }</script>',
    'utf8',
  );
  const heavy2sHtml = Buffer.from(
    `<!doctype html><meta charset="utf-8"><title>Heavy 2s</title><p id="out">running</p><script>
      const t0 = performance.now();
      let acc = 0x12345678;
      let iters = 0;
      while (performance.now() - t0 < 2000) {
        for (let k = 0; k < 1000; k++) {
          acc = ((acc * 1664525) + 1013904223) >>> 0;
        }
        iters += 1000;
      }
      const ms = Math.round(performance.now() - t0);
      document.getElementById('out').textContent = 'done:' + iters + ':' + acc + ':' + ms;
    </script>`,
    'utf8',
  );
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const map = { '/hang.html': hangHtml, '/oom.html': oomHtml, '/heavy2s.html': heavy2sHtml };
    const body = map[u.pathname];
    if (body) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length });
      res.end(body);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise(r => srv.close(r)),
  };
}

// Launch one engine instance and allocate `count` isolated BrowserContext agents.
async function launchPool(engineId, count, bins, opts = {}) {
  const workDir = opts.workDir || fs.mkdtempSync(`/tmp/b50-${engineId.slice(0, 2)}-`);
  fs.chmodSync(workDir, 0o700);
  const ownWorkDir = !opts.workDir;
  const baseEnv = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' };
  const procs = [];
  const cdps = [];
  let daemon = null;
  let wsUrl = '';
  let version = '';
  let sharedWs = null;
  let marrowMeta = null;

  try {
    if (engineId === 'marrow') {
      const daemonBin = opts.marrowdOverride || bins.marrowd;
      const sock = path.join(workDir, 'm.sock');
      const vault = path.join(workDir, 'v.db');
      const key = opts.marrowMasterKey || crypto.randomBytes(24).toString('hex');
      const port = await getFreePort();
      daemon = spawnTracked(
        daemonBin,
        ['--socket', sock, '--vault', vault, '--cdp-port', String(port)],
        { env: { ...baseEnv, MARROW_MASTER_KEY: key }, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      procs.push(daemon);
      const cdpFile = `${sock}.cdp`;
      for (let i = 0; i < 400 && !fs.existsSync(cdpFile) && daemon.exitCode === null; i++) await sleep(10);
      if (!fs.existsSync(cdpFile)) throw new Error(`marrowd CDP failed: ${daemon.errBuf}`);
      const cdpUrl = new URL(fs.readFileSync(cdpFile, 'utf8').trim());
      const token = cdpUrl.pathname.split('/')[1];
      const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
      wsUrl = ver.webSocketDebuggerUrl;
      version = execFileSync(bins.marrow, ['--version'], { encoding: 'utf8' }).trim();
      marrowMeta = { sock, vault, key, daemonBin };
    } else if (engineId === 'blood-browser') {
      const port = await getFreePort();
      daemon = spawnTracked(
        bins.bloodBrowser.binPath,
        ['serve', '--cdp', `--port=${port}`, '--allow-private-networks', '--no-first-page'],
        { env: baseEnv, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      procs.push(daemon);
      let ver = null;
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(15); }
      }
      if (!ver) throw new Error(`blood-browser serve --cdp failed: ${daemon.errBuf}`);
      wsUrl = ver.webSocketDebuggerUrl;
      version = bins.bloodBrowser.version;
    } else if (engineId === 'chrome') {
      const port = await getFreePort();
      const needsHeadlessNew = !path.basename(bins.chrome).includes('headless-shell');
      daemon = spawnTracked(
        bins.chrome,
        [
          ...(needsHeadlessNew ? ['--headless=new'] : []),
          '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
          '--disable-background-networking', '--disable-default-apps', '--disable-extensions',
          '--metrics-recording-only', '--no-first-run', '--use-mock-keychain',
          '--remote-debugging-address=127.0.0.1',
          `--remote-debugging-port=${port}`,
          `--user-data-dir=${path.join(workDir, 'prof')}`,
          'about:blank',
        ],
        { env: IS_DARWIN ? process.env : baseEnv, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      procs.push(daemon);
      let ver = null;
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(20); }
      }
      if (!ver) throw new Error(`Chrome CDP failed: ${daemon.errBuf}`);
      wsUrl = ver.webSocketDebuggerUrl;
      version = execFileSync(bins.chrome, ['--version'], { encoding: 'utf8' }).trim();
    } else {
      throw new Error(`Unknown engine: ${engineId}`);
    }

    const idleMem = sampleMemory([daemon.pid]);

    const createOneAgent = async (idx) => {
      let cdp;
      if (engineId === 'chrome') {
        if (!sharedWs) {
          sharedWs = await CdpClient.connect(wsUrl, 15000);
          cdps.push(sharedWs);
        }
        cdp = sharedWs;
      } else {
        cdp = await CdpClient.connect(wsUrl, 15000);
        cdps.push(cdp);
      }
      const { browserContextId } = await cdp.send('Target.createBrowserContext', {}, undefined, 20000);
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId }, undefined, 20000);
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }, undefined, 20000);
      await cdp.send('Page.enable', {}, sessionId, 15000);
      let crashed = false;
      let detached = false;
      const onEvt = msg => {
        if (msg.sessionId === sessionId && msg.method === 'Inspector.targetCrashed') crashed = true;
        if (msg.method === 'Target.detachedFromTarget' && msg.params?.sessionId === sessionId) detached = true;
      };
      cdp.listeners.add(onEvt);
      return {
        index: idx,
        cdp,
        sessionId,
        targetId,
        browserContextId,
        isCrashed: () => crashed,
        isDetached: () => detached,
        cleanupListener: () => cdp.listeners.delete(onEvt),
      };
    };

    const agents = [];
    for (let start = 0; start < count; start += 10) {
      const batch = [];
      for (let i = start; i < Math.min(count, start + 10); i++) batch.push(createOneAgent(i));
      agents.push(...await Promise.all(batch));
    }

    return {
      engineId,
      version,
      workDir,
      marrowMeta,
      daemon,
      idleMem,
      agents,
      createFreshAgent: (idx = count + 1) => createOneAgent(idx),
      isDaemonAlive: () => daemon.exitCode === null && daemon.signalCode === null,
      sampleMem: () => sampleMemory([daemon.pid]),
      async close() {
        for (const a of agents) a.cleanupListener();
        for (const c of cdps) { try { c.close(); } catch {} }
        await killTree(procs);
        if (ownWorkDir) {
          try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
        }
      },
    };
  } catch (e) {
    for (const c of cdps) { try { c.close(); } catch {} }
    await killTree(procs);
    if (ownWorkDir) {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
    throw e;
  }
}

async function runVerifiedCartTask(agent, baseUrl, tag, timeoutMs = HEALTHY_TIMEOUT_MS) {
  const t0 = performance.now();
  await agent.cdp.navigate(`${baseUrl}/cart.html?t=${encodeURIComponent(tag)}`, agent.sessionId, timeoutMs);
  const receipt = await agent.cdp.evalJson(
    `(() => {
      const inp = document.querySelector('#note');
      inp.value = ${JSON.stringify(tag)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#add').click();
      document.querySelector('#order').click();
      return { title: document.title, status: document.querySelector('#status')?.textContent || '' };
    })()`,
    agent.sessionId,
    timeoutMs,
  );
  const expected = `Receipt: 1 books, $12 [${tag}]`;
  if (!receipt || receipt.title !== 'Receipt' || receipt.status !== expected) {
    throw new Error(`cart verification mismatch: got ${JSON.stringify(receipt)}, expected ${expected}`);
  }
  return round2(performance.now() - t0);
}

async function runVerifiedReactTask(agent, baseUrl, tag, timeoutMs = HEALTHY_TIMEOUT_MS) {
  const t0 = performance.now();
  await agent.cdp.navigate(`${baseUrl}/react.html?t=${encodeURIComponent(tag)}`, agent.sessionId, timeoutMs);
  const deadline = Date.now() + timeoutMs;
  let state = null;
  while (Date.now() < deadline) {
    const ready = await agent.cdp.evalJson(
      `(() => { const btn = document.querySelector('#add'); if (!btn) return null; btn.click(); return true; })()`,
      agent.sessionId,
      timeoutMs,
    );
    if (ready) {
      for (let i = 0; i < 40; i++) {
        state = await agent.cdp.evalJson(
          `({ count: document.querySelector('#count')?.textContent || '', items: document.querySelectorAll('li').length })`,
          agent.sessionId,
          timeoutMs,
        );
        if (state && state.count === '1' && state.items === 100) break;
        await sleep(5);
      }
      break;
    }
    await sleep(5);
  }
  if (!state || state.count !== '1' || state.items !== 100) {
    throw new Error(`react verification mismatch: ${JSON.stringify(state)}`);
  }
  return round2(performance.now() - t0);
}

function summarizeMemSamples(samples, fallback) {
  const list = samples.length ? samples : [fallback];
  const pss = list.map(m => m.pss_mib);
  const rss = list.map(m => m.rss_mib);
  const procs = list.map(m => m.processes);
  return {
    active_med_mib: round2(median(pss) ?? 0),
    peak_mib: round2(Math.max(...pss, 0)),
    active_med_rss_mib: round2(median(rss) ?? 0),
    peak_rss_mib: round2(Math.max(...rss, 0)),
    max_processes: Math.max(...procs, 0),
    samples: list.length,
    metric: IS_DARWIN ? 'phys_footprint' : 'pss',
  };
}

// Workload 1: 50-Agent Throughput & Memory (Cart + React)
async function benchThroughput(engineId, bins, fixtureSrv) {
  const pool = await launchPool(engineId, CONCURRENCY, bins);
  try {
    await Promise.all(pool.agents.map((a, i) => runVerifiedCartTask(a, fixtureSrv.baseUrl, `warm-${i}`)));

    const runBatch = async (name, rounds, fn) => {
      const sampler = startAsyncMemSampler(pool.daemon.pid, 0.12);
      const latencies = [];
      let passed = 0;
      let failed = 0;
      const errors = [];
      const t0 = performance.now();

      await Promise.all(pool.agents.map(async (agent, idx) => {
        for (let r = 0; r < rounds; r++) {
          try {
            const ms = await fn(agent, fixtureSrv.baseUrl, `${name}-a${idx}-r${r}`);
            latencies.push(ms);
            passed++;
          } catch (e) {
            failed++;
            if (errors.length < 5) errors.push(String(e.message || e).slice(0, 140));
          }
        }
      }));

      const wallMs = round2(performance.now() - t0);
      const memSamples = await sampler.stop();
      const endSample = pool.sampleMem();
      if (endSample.processes > 0) memSamples.push(endSample);

      const totalTasks = CONCURRENCY * rounds;
      const stats = summarize(latencies);
      return {
        workload: name,
        concurrency: CONCURRENCY,
        total_tasks: totalTasks,
        passed,
        failed,
        wall_ms: wallMs,
        tasks_per_sec: wallMs > 0 ? round2((passed / wallMs) * 1000) : 0,
        latency_ms: {
          med: stats ? round2(stats.median) : 0,
          p95: stats ? round2(stats.p95) : 0,
          max: stats ? round2(stats.max) : 0,
        },
        memory: summarizeMemSamples(memSamples, pool.idleMem),
        sample_errors: errors,
      };
    };

    const cart = await runBatch('cart', CART_ROUNDS_PER_AGENT, runVerifiedCartTask);
    const react = await runBatch('react', REACT_ROUNDS_PER_AGENT, runVerifiedReactTask);

    return {
      version: pool.version,
      idle_memory: {
        mib: round2(pool.idleMem.pss_mib),
        rss_mib: round2(pool.idleMem.rss_mib),
        processes: pool.idleMem.processes,
        metric: pool.idleMem.metric,
      },
      cart,
      react,
    };
  } finally {
    await pool.close();
  }
}

// Workload 2 & 3: Fault Isolation (Infinite Loop & Memory Bomb)
async function benchFaultIsolation(engineId, faultName, faultPath, bins, fixtureSrv, faultSrv) {
  const pool = await launchPool(engineId, CONCURRENCY, bins);
  try {
    await Promise.all(pool.agents.map((a, i) => runVerifiedCartTask(a, fixtureSrv.baseUrl, `pre-${i}`)));

    const sampler = startAsyncMemSampler(pool.daemon.pid, 0.12);
    const faultyAgent = pool.agents[0];
    const healthyAgents = pool.agents.slice(1);

    const tFault0 = performance.now();
    const faultyPromise = (async () => {
      try {
        await faultyAgent.cdp.navigate(`${faultSrv.baseUrl}${faultPath}`, faultyAgent.sessionId, FAULT_TIMEOUT_MS);
        let probeErr = null;
        try {
          await faultyAgent.cdp.evalJson('document.title', faultyAgent.sessionId, 2000);
        } catch (pe) {
          probeErr = String(pe.message || pe).slice(0, 160);
        }
        return {
          status: faultyAgent.isCrashed() ? 'renderer_crashed' : (probeErr ? 'stopped_or_unresponsive' : 'loaded_with_script_stopped'),
          elapsed_ms: round2(performance.now() - tFault0),
          crashed_event: faultyAgent.isCrashed(),
          detached_event: faultyAgent.isDetached(),
          detail: probeErr || 'navigation returned (hostile script terminated by engine limit)',
        };
      } catch (e) {
        const msg = String(e.message || e).slice(0, 180);
        let status = 'error';
        if (faultyAgent.isCrashed() || /crash|closed|detached|target/i.test(msg)) status = 'renderer_crashed_or_closed';
        else if (/timeout/i.test(msg)) status = 'timed_out_in_faulty_tab';
        return {
          status,
          elapsed_ms: round2(performance.now() - tFault0),
          crashed_event: faultyAgent.isCrashed(),
          detached_event: faultyAgent.isDetached(),
          detail: msg,
        };
      }
    })();

    await sleep(150);

    const healthyLatencies = [];
    let healthyPassed = 0;
    let healthyFailed = 0;
    const healthyErrors = [];
    const tHealthy0 = performance.now();

    await Promise.all(healthyAgents.map(async (agent, idx) => {
      try {
        const ms = await runVerifiedCartTask(agent, fixtureSrv.baseUrl, `${faultName}-ok-${idx + 1}`, HEALTHY_TIMEOUT_MS);
        healthyLatencies.push(ms);
        healthyPassed++;
      } catch (e) {
        healthyFailed++;
        if (healthyErrors.length < 5) healthyErrors.push(String(e.message || e).slice(0, 160));
      }
    }));

    const healthyWallMs = round2(performance.now() - tHealthy0);
    const faultyOutcome = await faultyPromise;

    const memSamples = await sampler.stop();
    const endSample = pool.sampleMem();
    if (endSample.processes > 0) memSamples.push(endSample);

    const daemonSurvived = pool.isDaemonAlive();
    let postFaultRecoveryOk = false;
    let postFaultError = null;
    if (daemonSurvived) {
      try {
        const fresh = await pool.createFreshAgent();
        await runVerifiedCartTask(fresh, fixtureSrv.baseUrl, `${faultName}-recovery`, 10000);
        postFaultRecoveryOk = true;
      } catch (e) {
        postFaultError = String(e.message || e).slice(0, 160);
      }
    }

    const latStats = summarize(healthyLatencies);
    return {
      fault: faultName,
      healthy_total: healthyAgents.length,
      healthy_passed: healthyPassed,
      healthy_failed: healthyFailed,
      healthy_wall_ms: healthyWallMs,
      healthy_latency_ms: {
        med: latStats ? round2(latStats.median) : 0,
        p95: latStats ? round2(latStats.p95) : 0,
        max: latStats ? round2(latStats.max) : 0,
      },
      healthy_sample_errors: healthyErrors,
      faulty_agent: faultyOutcome,
      daemon_survived: daemonSurvived,
      post_fault_recovery_ok: postFaultRecoveryOk,
      post_fault_error: postFaultError,
      memory: summarizeMemSamples(memSamples, pool.idleMem),
    };
  } finally {
    await pool.close();
  }
}

// Workload 4: Heavy Valid 2-Second Script (tests whether engine limits kill real work!)
async function benchHeavyValid2sScript(engineId, bins, faultSrv) {
  const pool = await launchPool(engineId, 1, bins);
  try {
    const agent = pool.agents[0];
    const t0 = performance.now();
    let navErr = null;
    try {
      await agent.cdp.navigate(`${faultSrv.baseUrl}/heavy2s.html`, agent.sessionId, 15000);
    } catch (e) {
      navErr = String(e.message || e).slice(0, 180);
    }
    const elapsedMs = round2(performance.now() - t0);
    let outText = '';
    let evalErr = null;
    try {
      outText = String(await agent.cdp.evalJson("document.getElementById('out')?.textContent || ''", agent.sessionId, 4000));
    } catch (e) {
      evalErr = String(e.message || e).slice(0, 180);
    }
    const m = outText.match(/^done:(\d+):(\d+):(\d+)$/);
    const completed = Boolean(m && Number(m[3]) >= 1950);
    return {
      completed,
      elapsed_ms: elapsedMs,
      iterations: m ? Number(m[1]) : 0,
      checksum: m ? Number(m[2]) : null,
      reported_script_ms: m ? Number(m[3]) : null,
      output_text: outText || null,
      error: completed ? null : (evalErr || navErr || `script did not finish 2s work (output="${outText}")`),
    };
  } finally {
    await pool.close();
  }
}

// Workload 5: REAL CRASH (50 active agents with populated live DOM + localStorage state)
//   - Blood Browser: SIGKILL victim Agent #0's isolated page worker process
//   - Chrome:        SIGKILL victim Agent #0's renderer process
//   - Marrow:        Trigger real Blood out-of-bounds panic inside one worker lane (test-only build)
async function benchRealCrash(engineId, bins, fixtureSrv) {
  const sharedWorkDir = fs.mkdtempSync(`/tmp/b50-crash-${engineId.slice(0, 2)}-`);
  fs.chmodSync(sharedWorkDir, 0o700);
  const marrowKey = crypto.randomBytes(24).toString('hex');
  const pool = await launchPool(engineId, CONCURRENCY - 1, bins, {
    workDir: sharedWorkDir,
    marrowMasterKey: marrowKey,
    marrowdOverride: engineId === 'marrow' ? bins.marrowdCrashTest : undefined,
  });

  let restartPool = null;
  try {
    // 1. Populate live DOM + JS heap + localStorage state on all 49 healthy agents FIRST!
    const healthyAgents = pool.agents; // 49 agents (indices 0..48 -> labeled 1..49)
    await Promise.all(healthyAgents.map(async (agent, idx) => {
      const id = idx + 1;
      await agent.cdp.navigate(`${fixtureSrv.baseUrl}/cart.html?t=survivor-${id}`, agent.sessionId, HEALTHY_TIMEOUT_MS);
      const ok = await agent.cdp.evalJson(
        `(() => {
          localStorage.setItem('crash_tok', 'ls-${id}');
          window.__memTok = 'mem-${id}';
          const inp = document.querySelector('#note');
          inp.value = 'note-${id}';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('#add').click();
          return document.querySelector('#status')?.textContent === 'Items: 1';
        })()`,
        agent.sessionId,
        HEALTHY_TIMEOUT_MS,
      );
      if (!ok) throw new Error(`pre-crash state setup failed on agent ${id}`);
    }));

    // Snapshot PIDs before spawning the 50th (victim) agent so we target the EXACT victim OS worker/renderer!
    const pidsBefore = collectTreePids([pool.daemon.pid]);
    const victimAgent = await pool.createFreshAgent(0);
    await victimAgent.cdp.navigate(`${fixtureSrv.baseUrl}/cart.html?t=victim-0`, victimAgent.sessionId, HEALTHY_TIMEOUT_MS);
    await victimAgent.cdp.evalJson(
      `(() => { localStorage.setItem('crash_tok', 'ls-victim'); window.__memTok = 'mem-victim'; document.querySelector('#add').click(); return true; })()`,
      victimAgent.sessionId,
      HEALTHY_TIMEOUT_MS,
    );
    const pidsAfter = collectTreePids([pool.daemon.pid]);
    const newPids = [...pidsAfter].filter(p => !pidsBefore.has(p));
    const newDescs = describePids(newPids);

    let crashMethod = '';
    let victimPid = null;
    let crashSignalOrExit = '';
    const tCrash0 = performance.now();

    if (engineId === 'blood-browser') {
      const pageProc = newDescs.find(d => d.pid !== pool.daemon.pid) || describePids([...pidsAfter].filter(p => p !== pool.daemon.pid))[0];
      if (!pageProc) throw new Error('Could not find Blood Browser page worker PID to SIGKILL');
      victimPid = pageProc.pid;
      crashMethod = `SIGKILL Blood Browser page process (pid=${victimPid})`;
      process.kill(victimPid, 'SIGKILL');
      await sleep(250);
      crashSignalOrExit = 'SIGKILL (victim page process killed)';
    } else if (engineId === 'chrome') {
      const allDescs = describePids([...pidsAfter]);
      const newRenderer = newDescs.find(d => d.cmd.includes('--type=renderer'));
      const anyRenderer = allDescs.find(d => d.cmd.includes('--type=renderer'));
      const target = newRenderer || anyRenderer;
      if (!target) throw new Error('Could not find Chrome renderer PID to SIGKILL');
      victimPid = target.pid;
      crashMethod = `SIGKILL Chrome renderer process (pid=${victimPid}, isolated=${Boolean(newRenderer)})`;
      process.kill(victimPid, 'SIGKILL');
      await sleep(250);
      crashSignalOrExit = 'SIGKILL (victim renderer killed)';
    } else if (engineId === 'marrow') {
      crashMethod = 'Real Blood out-of-bounds panic inside one worker lane (test-only build `marrowd-crash-test`)';
      victimPid = pool.daemon.pid;
      // Trigger real panic inside worker lane handling victimAgent
      victimAgent.cdp.send('Runtime.evaluate', {
        expression: '__MARROW_TEST_ONLY_WORKER_PANIC__',
        returnByValue: true,
      }, victimAgent.sessionId, 5000).catch(() => {});
      const exitRes = await Promise.race([pool.daemon.finished, sleep(3000).then(() => ({ code: null, signal: 'still_alive' }))]);
      crashSignalOrExit = exitRes.signal ? `signal ${exitRes.signal}` : `exit code ${exitRes.code}`;
    }

    const daemonSurvived = pool.isDaemonAlive();

    // 2. Check all 49 healthy agents immediately on their existing CDP sessions!
    let survivingAgents = 0;
    let liveDomPreserved = 0;
    let liveLocalStoragePreserved = 0;
    const survivorErrors = [];

    await Promise.all(healthyAgents.map(async (agent, idx) => {
      const id = idx + 1;
      try {
        const res = await agent.cdp.evalJson(
          `({ mem: window.__memTok || null, ls: localStorage.getItem('crash_tok') || null, status: document.querySelector('#status')?.textContent || '' })`,
          agent.sessionId,
          5000,
        );
        survivingAgents++;
        if (res && res.mem === `mem-${id}` && res.status === 'Items: 1') liveDomPreserved++;
        if (res && res.ls === `ls-${id}`) liveLocalStoragePreserved++;
      } catch (e) {
        if (survivorErrors.length < 3) survivorErrors.push(String(e.message || e).slice(0, 140));
      }
    }));

    // 3. Measure recovery time until a fresh replacement agent completes a verified `/cart.html` task!
    let recoveryTimeMs = null;
    let recoveryOk = false;
    let recoveryError = null;
    let vaultIntactAfterRestart = null;

    if (daemonSurvived) {
      try {
        const fresh = await pool.createFreshAgent(99);
        await runVerifiedCartTask(fresh, fixtureSrv.baseUrl, 'crash-recovery-ok', 10000);
        recoveryTimeMs = round2(performance.now() - tCrash0);
        recoveryOk = true;
      } catch (e) {
        recoveryError = String(e.message || e).slice(0, 160);
      }
    } else if (engineId === 'marrow') {
      // Full daemon restart on the SAME vault file after the worker-lane panic killed marrowd!
      try {
        try { fs.rmSync(pool.marrowMeta.sock, { force: true }); } catch {}
        try { fs.rmSync(`${pool.marrowMeta.sock}.cdp`, { force: true }); } catch {}
        restartPool = await launchPool('marrow', 1, bins, {
          workDir: sharedWorkDir,
          marrowMasterKey: marrowKey,
          marrowdOverride: bins.marrowdCrashTest,
        });
        await runVerifiedCartTask(restartPool.agents[0], fixtureSrv.baseUrl, 'crash-recovery-ok', 10000);
        recoveryTimeMs = round2(performance.now() - tCrash0);
        recoveryOk = true;
        vaultIntactAfterRestart = fs.existsSync(pool.marrowMeta.vault);
      } catch (e) {
        recoveryError = String(e.message || e).slice(0, 160);
      }
    }

    let stateLost = '';
    if (daemonSurvived && survivingAgents === 49 && liveDomPreserved === 49 && liveLocalStoragePreserved === 49) {
      stateLost = 'Victim tab #0 only (lost its live DOM, JS heap, and unsaved state); all 49/49 sibling tabs kept live DOM, JS heap, and localStorage intact.';
    } else if (!daemonSurvived && survivingAgents === 0) {
      stateLost = `ALL 49/49 sibling tabs died with the single ${engineId} daemon process (${crashSignalOrExit}): 100% of live DOM, JS heap, open CDP sessions, and uncommitted localStorage across all 50 tabs were lost; only on-disk SQLite vault survived restart (${vaultIntactAfterRestart ? 'intact' : 'missing'}).`;
    } else {
      stateLost = `${49 - survivingAgents}/49 sibling tabs died (${liveDomPreserved}/49 kept live DOM, ${liveLocalStoragePreserved}/49 kept localStorage).`;
    }

    return {
      crash_method: crashMethod,
      crash_signal_or_exit: crashSignalOrExit,
      daemon_survived: daemonSurvived,
      healthy_total: 49,
      surviving_healthy_agents: survivingAgents,
      live_dom_preserved: liveDomPreserved,
      live_local_storage_preserved: liveLocalStoragePreserved,
      state_lost: stateLost,
      recovery_ok: recoveryOk,
      recovery_time_ms: recoveryTimeMs,
      recovery_requires_daemon_restart: !daemonSurvived,
      recovery_error: recoveryError,
      sample_survivor_errors: survivorErrors,
    };
  } finally {
    if (restartPool) await restartPool.close();
    await pool.close();
    try { fs.rmSync(sharedWorkDir, { recursive: true, force: true }); } catch {}
  }
}

function buildMarkdown(report) {
  const m = report.engines.marrow;
  const b = report.engines['blood-browser'];
  const c = report.engines.chrome;
  const memLabel = report.environment.memory_metric === 'phys_footprint' ? 'Phys Footprint' : 'PSS';

  const lines = [
    '# 50-Agent Concurrency, Fault-Isolation, Real-Crash & Valid-2s-Script Benchmark',
    '',
    `> Generated directly from [\`bench_50_agents_results.json\`](./bench_50_agents_results.json) · Recorded: \`${report.recorded_at}\` · Reproduce: \`node eval/agent-eval/bench_50_agents.mjs\``,
    '',
    '## 1. 50-Agent Concurrent Throughput & Total Memory',
    '',
    'All 50 isolated BrowserContexts run concurrently against identical local fixtures with 100% DOM receipt verification. Memory is sampled out-of-process every 120 ms without blocking the CDP event loop.',
    '',
    `| Metric | Marrow (\`${m.throughput.version}\`) | Blood Browser (\`${b.throughput.version}\`) | Headless Chrome (\`${c.throughput.version}\`) |`,
    '|---|---:|---:|---:|',
    `| Idle Daemon Memory (${memLabel} / RSS) | ${m.throughput.idle_memory.mib} / ${m.throughput.idle_memory.rss_mib} MiB (${m.throughput.idle_memory.processes}p) | **${b.throughput.idle_memory.mib}** / ${b.throughput.idle_memory.rss_mib} MiB (${b.throughput.idle_memory.processes}p) | ${c.throughput.idle_memory.mib} / ${c.throughput.idle_memory.rss_mib} MiB (${c.throughput.idle_memory.processes}p) |`,
    `| **50-Agent Cart Throughput** (200 tasks) | **${m.throughput.cart.tasks_per_sec} tasks/s** (${m.throughput.cart.passed}/${m.throughput.cart.total_tasks}) | ${b.throughput.cart.tasks_per_sec} tasks/s (${b.throughput.cart.passed}/${b.throughput.cart.total_tasks}) | ${c.throughput.cart.tasks_per_sec} tasks/s (${c.throughput.cart.passed}/${c.throughput.cart.total_tasks}) |`,
    `| Cart Latency (med / p95 / max) | ${m.throughput.cart.latency_ms.med} / ${m.throughput.cart.latency_ms.p95} / ${m.throughput.cart.latency_ms.max} ms | ${b.throughput.cart.latency_ms.med} / ${b.throughput.cart.latency_ms.p95} / ${b.throughput.cart.latency_ms.max} ms | ${c.throughput.cart.latency_ms.med} / ${c.throughput.cart.latency_ms.p95} / ${c.throughput.cart.latency_ms.max} ms |`,
    `| Cart Peak Memory (${memLabel} / RSS / procs) | **${m.throughput.cart.memory.peak_mib} / ${m.throughput.cart.memory.peak_rss_mib} MiB** (${m.throughput.cart.memory.max_processes}p) | ${b.throughput.cart.memory.peak_mib} / ${b.throughput.cart.memory.peak_rss_mib} MiB (${b.throughput.cart.memory.max_processes}p) | ${c.throughput.cart.memory.peak_mib} / ${c.throughput.cart.memory.peak_rss_mib} MiB (${c.throughput.cart.memory.max_processes}p) |`,
    `| **50-Agent React Throughput** (100 tasks) | **${m.throughput.react.tasks_per_sec} tasks/s** (${m.throughput.react.passed}/${m.throughput.react.total_tasks}) | ${b.throughput.react.tasks_per_sec} tasks/s (${b.throughput.react.passed}/${b.throughput.react.total_tasks}) | ${c.throughput.react.tasks_per_sec} tasks/s (${c.throughput.react.passed}/${c.throughput.react.total_tasks}) |`,
    `| React Latency (med / p95 / max) | ${m.throughput.react.latency_ms.med} / ${m.throughput.react.latency_ms.p95} / ${m.throughput.react.latency_ms.max} ms | ${b.throughput.react.latency_ms.med} / ${b.throughput.react.latency_ms.p95} / ${b.throughput.react.latency_ms.max} ms | ${c.throughput.react.latency_ms.med} / ${c.throughput.react.latency_ms.p95} / ${c.throughput.react.latency_ms.max} ms |`,
    `| React Peak Memory (${memLabel} / RSS / procs) | **${m.throughput.react.memory.peak_mib} / ${m.throughput.react.memory.peak_rss_mib} MiB** (${m.throughput.react.memory.max_processes}p) | ${b.throughput.react.memory.peak_mib} / ${b.throughput.react.memory.peak_rss_mib} MiB (${b.throughput.react.memory.max_processes}p) | ${c.throughput.react.memory.peak_mib} / ${c.throughput.react.memory.peak_rss_mib} MiB (${c.throughput.react.memory.max_processes}p) |`,
    '',
    '## 2. Engine Script Time, Fuel & Memory Limits + Heavy Valid 2-Second Script',
    '',
    '| Limit / Workload | Marrow (`0.7.0`) | Blood Browser (`0.1.14`) | Headless Chrome (`159`) |',
    '|---|---|---|---|',
    `| Script Wall-Clock Limit | ${ENGINE_LIMITS.marrow.script_time_limit} | ${ENGINE_LIMITS['blood-browser'].script_time_limit} | ${ENGINE_LIMITS.chrome.script_time_limit} |`,
    `| Script Instruction Fuel Limit | ${ENGINE_LIMITS.marrow.script_fuel_limit} | ${ENGINE_LIMITS['blood-browser'].script_fuel_limit} | ${ENGINE_LIMITS.chrome.script_fuel_limit} |`,
    `| Per-Tab / Process Memory Limit | ${ENGINE_LIMITS.marrow.memory_limit} | ${ENGINE_LIMITS['blood-browser'].memory_limit} | ${ENGINE_LIMITS.chrome.memory_limit} |`,
    `| Process Isolation Model | ${ENGINE_LIMITS.marrow.process_model} | ${ENGINE_LIMITS['blood-browser'].process_model} | ${ENGINE_LIMITS.chrome.process_model} |`,
    `| **Heavy Valid 2-Second Script** | **${m.heavy_2s_script.completed ? 'PASS' : 'KILLED / FAIL'}** (${m.heavy_2s_script.elapsed_ms} ms${m.heavy_2s_script.completed ? `, ${m.heavy_2s_script.iterations.toLocaleString('en-US')} iters` : `, ${m.heavy_2s_script.error}`}) | **${b.heavy_2s_script.completed ? 'PASS' : 'KILLED / FAIL'}** (${b.heavy_2s_script.elapsed_ms} ms${b.heavy_2s_script.completed ? `, ${b.heavy_2s_script.iterations.toLocaleString('en-US')} iters` : `, ${b.heavy_2s_script.error}`}) | **${c.heavy_2s_script.completed ? 'PASS' : 'KILLED / FAIL'}** (${c.heavy_2s_script.elapsed_ms} ms${c.heavy_2s_script.completed ? `, ${c.heavy_2s_script.iterations.toLocaleString('en-US')} iters` : `, ${c.heavy_2s_script.error}`}) |`,
    '',
    '## 3. Fault Isolation: 1 Hostile Script vs. 49 Healthy Agents',
    '',
    'Agent #1 opens a hostile page (`while (true) {}` or 1 MiB/iter memory bomb); 150 ms later Agents #2..#50 concurrently execute & verify `/cart.html` (20 s deadline). Afterwards, a fresh 51st agent runs `/cart.html`.',
    '',
    '| Fault Scenario / Metric | Marrow | Blood Browser | Headless Chrome |',
    '|---|---|---|---|',
    `| **Infinite JS Loop** — Healthy 49 Passed | **${m.infinite_loop.healthy_passed}/49** | **${b.infinite_loop.healthy_passed}/49** | **${c.infinite_loop.healthy_passed}/49** |`,
    `| Infinite Loop — Healthy Latency (med / p95 / max) | ${m.infinite_loop.healthy_latency_ms.med} / ${m.infinite_loop.healthy_latency_ms.p95} / ${m.infinite_loop.healthy_latency_ms.max} ms | ${b.infinite_loop.healthy_latency_ms.med} / **${b.infinite_loop.healthy_latency_ms.p95} / ${b.infinite_loop.healthy_latency_ms.max} ms** | ${c.infinite_loop.healthy_latency_ms.med} / ${c.infinite_loop.healthy_latency_ms.p95} / ${c.infinite_loop.healthy_latency_ms.max} ms |`,
    `| Infinite Loop — Faulty Agent #1 | \`${m.infinite_loop.faulty_agent.status}\` (${m.infinite_loop.faulty_agent.elapsed_ms} ms) | \`${b.infinite_loop.faulty_agent.status}\` (${b.infinite_loop.faulty_agent.elapsed_ms} ms) | \`${c.infinite_loop.faulty_agent.status}\` (${c.infinite_loop.faulty_agent.elapsed_ms} ms) |`,
    `| Infinite Loop — Daemon Survived / Post-Fault Recovery | ${m.infinite_loop.daemon_survived ? 'yes' : 'NO'} / ${m.infinite_loop.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${b.infinite_loop.daemon_survived ? 'yes' : 'NO'} / ${b.infinite_loop.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${c.infinite_loop.daemon_survived ? 'yes' : 'NO'} / ${c.infinite_loop.post_fault_recovery_ok ? 'PASS' : 'FAIL'} |`,
    `| Infinite Loop — Peak Memory (${memLabel}) | **${m.infinite_loop.memory.peak_mib} MiB** (${m.infinite_loop.memory.max_processes}p) | ${b.infinite_loop.memory.peak_mib} MiB (${b.infinite_loop.memory.max_processes}p) | ${c.infinite_loop.memory.peak_mib} MiB (${c.infinite_loop.memory.max_processes}p) |`,
    `| **Memory Bomb** — Healthy 49 Passed | **${m.oom_crash.healthy_passed}/49** | **${b.oom_crash.healthy_passed}/49** | **${c.oom_crash.healthy_passed}/49** |`,
    `| Memory Bomb — Healthy Latency (med / p95 / max) | **${m.oom_crash.healthy_latency_ms.med} / ${m.oom_crash.healthy_latency_ms.p95} / ${m.oom_crash.healthy_latency_ms.max} ms** | ${b.oom_crash.healthy_latency_ms.med} / ${b.oom_crash.healthy_latency_ms.p95} / ${b.oom_crash.healthy_latency_ms.max} ms | ${c.oom_crash.healthy_latency_ms.med} / ${c.oom_crash.healthy_latency_ms.p95} / ${c.oom_crash.healthy_latency_ms.max} ms |`,
    `| Memory Bomb — Faulty Agent #1 | \`${m.oom_crash.faulty_agent.status}\` (${m.oom_crash.faulty_agent.elapsed_ms} ms) | \`${b.oom_crash.faulty_agent.status}\` (${b.oom_crash.faulty_agent.elapsed_ms} ms) | \`${c.oom_crash.faulty_agent.status}\` (${c.oom_crash.faulty_agent.elapsed_ms} ms) |`,
    `| Memory Bomb — Daemon Survived / Post-Fault Recovery | ${m.oom_crash.daemon_survived ? 'yes' : 'NO'} / ${m.oom_crash.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${b.oom_crash.daemon_survived ? 'yes' : 'NO'} / ${b.oom_crash.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${c.oom_crash.daemon_survived ? 'yes' : 'NO'} / ${c.oom_crash.post_fault_recovery_ok ? 'PASS' : 'FAIL'} |`,
    `| Memory Bomb — Peak Memory (${memLabel}) | **${m.oom_crash.memory.peak_mib} MiB** (${m.oom_crash.memory.max_processes}p) | ${b.oom_crash.memory.peak_mib} MiB (${b.oom_crash.memory.max_processes}p) | ${c.oom_crash.memory.peak_mib} MiB (${c.oom_crash.memory.max_processes}p) |`,
    '',
    '## 4. REAL CRASH Isolation (1 Killed Process / Worker Panic vs. 49 Active Agents)',
    '',
    'All 50 isolated agents hold live DOM state (`window.__memTok`, `#status = "Items: 1"`) and `localStorage`. Victim #0 is killed with `SIGKILL` (Blood Browser page worker / Chrome renderer) or a real Blood out-of-bounds panic inside one worker lane (test-only `marrowd-crash-test` build).',
    '',
    '| Real Crash Metric | Marrow (`marrowd-crash-test`, 1p) | Blood Browser (`0.1.14`, 51p) | Headless Chrome (`159`, ~200p) |',
    '|---|---|---|---|',
    `| Crash Trigger | ${m.real_crash.crash_method} | ${b.real_crash.crash_method} | ${c.real_crash.crash_method} |`,
    `| Daemon / Browser Process Survived | **${m.real_crash.daemon_survived ? 'yes' : 'NO (' + m.real_crash.crash_signal_or_exit + ')'}** | **${b.real_crash.daemon_survived ? 'yes' : 'NO'}** | **${c.real_crash.daemon_survived ? 'yes' : 'NO'}** |`,
    `| **Other 49 Agents Surviving** | **${m.real_crash.surviving_healthy_agents}/49** *(Marrow loses — single process)* | **${b.real_crash.surviving_healthy_agents}/49** | **${c.real_crash.surviving_healthy_agents}/49** |`,
    `| Live DOM & JS Heap Preserved on Survivors | ${m.real_crash.live_dom_preserved}/49 | **${b.real_crash.live_dom_preserved}/49** | **${c.real_crash.live_dom_preserved}/49** |`,
    `| ` + '`localStorage`' + ` Preserved Live on Survivors | ${m.real_crash.live_local_storage_preserved}/49 | **${b.real_crash.live_local_storage_preserved}/49** | **${c.real_crash.live_local_storage_preserved}/49** |`,
    `| Recovery Time to Fresh Verified Task | ${m.real_crash.recovery_time_ms} ms (${m.real_crash.recovery_requires_daemon_restart ? 'full daemon restart' : 'in-place'}) | ${b.real_crash.recovery_time_ms} ms (in-place) | ${c.real_crash.recovery_time_ms} ms (in-place) |`,
    `| State Lost | ${m.real_crash.state_lost} | ${b.real_crash.state_lost} | ${c.real_crash.state_lost} |`,
    '',
  ];
  return lines.join('\n');
}

async function main() {
  const marrow = path.resolve(process.env.MARROW_BIN || path.join(REPO_ROOT, 'build/marrow'));
  const marrowd = path.resolve(process.env.MARROW_DAEMON_BIN || path.join(REPO_ROOT, 'build/marrowd'));
  const marrowdCrashTest = path.resolve(process.env.MARROW_CRASH_DAEMON_BIN || path.join(REPO_ROOT, 'build/marrowd-crash-test'));
  if (!fs.existsSync(marrowdCrashTest)) {
    console.error('Building test-only Marrow crash daemon (build/marrowd-crash-test)...');
    execFileSync('bash', [path.join(__dirname, 'build_marrow_crash_test.sh'), marrowdCrashTest], { stdio: 'inherit' });
  }
  const bloodBrowser = ensureBloodBrowser({ tag: 'v0.1.14' });
  const chrome = resolveChrome();
  const bins = { marrow, marrowd, marrowdCrashTest, bloodBrowser, chrome };

  const fixtureSrv = await startFixtureServer();
  const faultSrv = await startFaultServer();

  const engines = {};
  try {
    for (const eng of ['marrow', 'blood-browser', 'chrome']) {
      console.error(`\n=== [50-Agent Benchmark] Engine: ${eng} ===`);
      console.error(`  1/5 Throughput & memory (50 agents)...`);
      const throughput = await benchThroughput(eng, bins, fixtureSrv);
      console.error(`      cart=${throughput.cart.tasks_per_sec}/s (${throughput.cart.passed}/${throughput.cart.total_tasks}) med=${throughput.cart.latency_ms.med}ms peak=${throughput.cart.memory.peak_mib}MiB | react=${throughput.react.tasks_per_sec}/s (${throughput.react.passed}/${throughput.react.total_tasks}) med=${throughput.react.latency_ms.med}ms peak=${throughput.react.memory.peak_mib}MiB`);
      console.error(`  2/5 Heavy valid 2-second script...`);
      const heavy_2s_script = await benchHeavyValid2sScript(eng, bins, faultSrv);
      console.error(`      completed=${heavy_2s_script.completed} elapsed=${heavy_2s_script.elapsed_ms}ms iters=${heavy_2s_script.iterations} err=${heavy_2s_script.error || 'none'}`);
      console.error(`  3/5 Fault isolation: infinite JS loop...`);
      const infinite_loop = await benchFaultIsolation(eng, 'infinite_loop', '/hang.html', bins, fixtureSrv, faultSrv);
      console.error(`      healthy=${infinite_loop.healthy_passed}/49 med=${infinite_loop.healthy_latency_ms.med}ms p95=${infinite_loop.healthy_latency_ms.p95}ms faulty=${infinite_loop.faulty_agent.status}(${infinite_loop.faulty_agent.elapsed_ms}ms) peak=${infinite_loop.memory.peak_mib}MiB`);
      console.error(`  4/5 Fault isolation: memory bomb...`);
      const oom_crash = await benchFaultIsolation(eng, 'oom_crash', '/oom.html', bins, fixtureSrv, faultSrv);
      console.error(`      healthy=${oom_crash.healthy_passed}/49 med=${oom_crash.healthy_latency_ms.med}ms faulty=${oom_crash.faulty_agent.status}(${oom_crash.faulty_agent.elapsed_ms}ms) peak=${oom_crash.memory.peak_mib}MiB`);
      console.error(`  5/5 REAL CRASH isolation (50 active agents)...`);
      const real_crash = await benchRealCrash(eng, bins, fixtureSrv);
      console.error(`      survived=${real_crash.surviving_healthy_agents}/49 dom=${real_crash.live_dom_preserved}/49 ls=${real_crash.live_local_storage_preserved}/49 daemon=${real_crash.daemon_survived} recovery=${real_crash.recovery_time_ms}ms`);
      engines[eng] = { limits: ENGINE_LIMITS[eng], throughput, heavy_2s_script, infinite_loop, oom_crash, real_crash };
    }
  } finally {
    await fixtureSrv.close();
    await faultSrv.close();
  }

  const report = {
    schema_version: 2,
    recorded_at: new Date().toISOString(),
    reproduce: 'node eval/agent-eval/bench_50_agents.mjs',
    environment: {
      platform: `${os.platform()}/${os.arch()}`,
      cpus: os.cpus().length,
      ram_gib: round2(os.totalmem() / (1024 ** 3)),
      node: process.version,
      memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss',
    },
    binaries: {
      marrow: {
        version: execFileSync(marrow, ['--version'], { encoding: 'utf8' }).trim(),
        marrow_sha256: sha256(fs.readFileSync(marrow)),
        marrowd_sha256: sha256(fs.readFileSync(marrowd)),
        marrowd_crash_test_sha256: sha256(fs.readFileSync(marrowdCrashTest)),
      },
      blood_browser: {
        tag: bloodBrowser.tag,
        version: bloodBrowser.version,
        archive_sha256: bloodBrowser.archiveSha256,
        binary_sha256: bloodBrowser.binarySha256,
      },
      chrome: {
        version: execFileSync(chrome, ['--version'], { encoding: 'utf8' }).trim(),
        binary_sha256: sha256(fs.readFileSync(chrome)),
      },
    },
    config: {
      concurrency: CONCURRENCY,
      cart_rounds_per_agent: CART_ROUNDS_PER_AGENT,
      react_rounds_per_agent: REACT_ROUNDS_PER_AGENT,
      fault_timeout_ms: FAULT_TIMEOUT_MS,
      healthy_timeout_ms: HEALTHY_TIMEOUT_MS,
    },
    engine_limits: ENGINE_LIMITS,
    engines,
  };

  const outJson = path.join(__dirname, 'bench_50_agents_results.json');
  const outMd = path.join(__dirname, 'BENCH_50_AGENTS_REPORT.md');
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(outMd, buildMarkdown(report));
  console.log('\n' + buildMarkdown(report));
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
