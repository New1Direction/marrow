#!/usr/bin/env node
// 50-Agent Concurrency & Fault-Isolation Benchmark:
//   Marrow `v0.7.0` (`marrowd --cdp-port`)
//   vs. Blood Browser `v0.1.14` (pinned, `blood-browser serve --cdp --allow-private-networks`)
//   vs. Headless Chrome (`--headless=new`)
//
// Measures at 50 concurrent isolated agents (BrowserContexts):
//   1. Throughput & Total Memory (200 verified `/cart.html` tasks + 100 verified `/react.html` tasks)
//   2. Fault Isolation — Infinite JS Loop (`while (true) {}` on Agent #1 while Agents #2..#50 run `/cart.html`)
//   3. Fault Isolation — Crash / Memory Bomb (`const a=[]; while(true) a.push('x'.repeat(1<<20))` on Agent #1
//      while Agents #2..#50 run `/cart.html`)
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

function startAsyncMemSampler(rootPid, intervalSec = 0.15) {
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

async function startFaultServer() {
  const hangHtml = Buffer.from(
    '<!doctype html><meta charset="utf-8"><title>Hang</title><p id="s">starting</p><script>while (true) {}</script>',
    'utf8',
  );
  const oomHtml = Buffer.from(
    '<!doctype html><meta charset="utf-8"><title>OOM</title><p id="s">allocating</p><script>const chunks = []; while (true) { chunks.push("x".repeat(1 << 20)); }</script>',
    'utf8',
  );
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/hang.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': hangHtml.length });
      res.end(hangHtml);
      return;
    }
    if (u.pathname === '/oom.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': oomHtml.length });
      res.end(oomHtml);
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
async function launchPool(engineId, count, bins) {
  const workDir = fs.mkdtempSync(`/tmp/b50-${engineId.slice(0, 2)}-`);
  fs.chmodSync(workDir, 0o700);
  const baseEnv = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' };
  const procs = [];
  const cdps = [];
  let daemon = null;
  let wsUrl = '';
  let version = '';
  let sharedWs = null;

  try {
    if (engineId === 'marrow') {
      const sock = path.join(workDir, 'm.sock');
      const vault = path.join(workDir, 'v.db');
      const port = await getFreePort();
      daemon = spawnTracked(
        bins.marrowd,
        ['--socket', sock, '--vault', vault, '--cdp-port', String(port)],
        { env: { ...baseEnv, MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') }, stdio: ['ignore', 'ignore', 'pipe'] },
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
      daemon,
      idleMem,
      agents,
      createFreshAgent: () => createOneAgent(count + 1),
      isDaemonAlive: () => daemon.exitCode === null && daemon.signalCode === null,
      sampleMem: () => sampleMemory([daemon.pid]),
      async close() {
        for (const a of agents) a.cleanupListener();
        for (const c of cdps) { try { c.close(); } catch {} }
        await killTree(procs);
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
      },
    };
  } catch (e) {
    for (const c of cdps) { try { c.close(); } catch {} }
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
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
  // Wait for React useEffect fetch('/items') to render #add and 100 <li> items, then click #add and verify #count === '1'.
  const deadline = Date.now() + timeoutMs;
  let state = null;
  while (Date.now() < deadline) {
    const ready = await agent.cdp.evalJson(
      `(() => {
        const btn = document.querySelector('#add');
        if (!btn) return null;
        btn.click();
        return true;
      })()`,
      agent.sessionId,
      timeoutMs,
    );
    if (ready) {
      // Wait 1 tick for React state update to commit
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
    // 1 warmup round across all 50 agents so all 50 pages are active and hydrated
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
      // Always capture one final exact sample right after the batch while all 50 pages remain open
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

// Workload 2 & 3: Fault Isolation (Agent #1 opens hostile page while Agents #2..#50 run /cart.html)
async function benchFaultIsolation(engineId, faultName, faultPath, bins, fixtureSrv, faultSrv) {
  const pool = await launchPool(engineId, CONCURRENCY, bins);
  try {
    // Prime all 50 contexts cleanly once before injecting fault on Agent #0
    await Promise.all(pool.agents.map((a, i) => runVerifiedCartTask(a, fixtureSrv.baseUrl, `pre-${i}`)));

    const sampler = startAsyncMemSampler(pool.daemon.pid, 0.12);
    const faultyAgent = pool.agents[0];
    const healthyAgents = pool.agents.slice(1); // 49 agents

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

    // Give the faulty page 150ms head start so it is actively looping / allocating while the 49 run!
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

function buildMarkdown(report) {
  const m = report.engines.marrow;
  const b = report.engines['blood-browser'];
  const c = report.engines.chrome;
  const memLabel = report.environment.memory_metric === 'phys_footprint' ? 'Phys Footprint' : 'PSS';

  const lines = [
    '# 50-Agent Concurrency & Fault-Isolation Benchmark: Marrow vs. Blood Browser vs. Chrome',
    '',
    `> Generated directly from [\`bench_50_agents_results.json\`](./bench_50_agents_results.json) · Recorded: \`${report.recorded_at}\` · Reproduce: \`node eval/agent-eval/bench_50_agents.mjs\``,
    '',
    '## 1. 50-Agent Concurrent Throughput & Total Memory',
    '',
    'All 50 isolated BrowserContexts run concurrently against identical local fixtures with 100% DOM receipt verification. Memory is sampled out-of-process every 120 ms without blocking the CDP event loop.',
    '',
    `| Metric | Marrow (\`${m.throughput.version}\`) | Blood Browser (\`${b.throughput.version}\`) | Headless Chrome (\`${c.throughput.version}\`) |`,
    '|---|---:|---:|---:|',
    `| Idle Daemon Memory (${memLabel} / RSS) | ${m.throughput.idle_memory.mib} / ${m.throughput.idle_memory.rss_mib} MiB (${m.throughput.idle_memory.processes}p) | ${b.throughput.idle_memory.mib} / ${b.throughput.idle_memory.rss_mib} MiB (${b.throughput.idle_memory.processes}p) | ${c.throughput.idle_memory.mib} / ${c.throughput.idle_memory.rss_mib} MiB (${c.throughput.idle_memory.processes}p) |`,
    `| **50-Agent Cart Throughput** (200 tasks) | **${m.throughput.cart.tasks_per_sec} tasks/s** (${m.throughput.cart.passed}/${m.throughput.cart.total_tasks}) | **${b.throughput.cart.tasks_per_sec} tasks/s** (${b.throughput.cart.passed}/${b.throughput.cart.total_tasks}) | **${c.throughput.cart.tasks_per_sec} tasks/s** (${c.throughput.cart.passed}/${c.throughput.cart.total_tasks}) |`,
    `| Cart Latency (med / p95 / max) | ${m.throughput.cart.latency_ms.med} / ${m.throughput.cart.latency_ms.p95} / ${m.throughput.cart.latency_ms.max} ms | ${b.throughput.cart.latency_ms.med} / ${b.throughput.cart.latency_ms.p95} / ${b.throughput.cart.latency_ms.max} ms | ${c.throughput.cart.latency_ms.med} / ${c.throughput.cart.latency_ms.p95} / ${c.throughput.cart.latency_ms.max} ms |`,
    `| Cart Peak Memory (${memLabel} / RSS / procs) | **${m.throughput.cart.memory.peak_mib} / ${m.throughput.cart.memory.peak_rss_mib} MiB** (${m.throughput.cart.memory.max_processes}p) | ${b.throughput.cart.memory.peak_mib} / ${b.throughput.cart.memory.peak_rss_mib} MiB (${b.throughput.cart.memory.max_processes}p) | ${c.throughput.cart.memory.peak_mib} / ${c.throughput.cart.memory.peak_rss_mib} MiB (${c.throughput.cart.memory.max_processes}p) |`,
    `| **50-Agent React Throughput** (100 tasks) | **${m.throughput.react.tasks_per_sec} tasks/s** (${m.throughput.react.passed}/${m.throughput.react.total_tasks}) | **${b.throughput.react.tasks_per_sec} tasks/s** (${b.throughput.react.passed}/${b.throughput.react.total_tasks}) | **${c.throughput.react.tasks_per_sec} tasks/s** (${c.throughput.react.passed}/${c.throughput.react.total_tasks}) |`,
    `| React Latency (med / p95 / max) | ${m.throughput.react.latency_ms.med} / ${m.throughput.react.latency_ms.p95} / ${m.throughput.react.latency_ms.max} ms | ${b.throughput.react.latency_ms.med} / ${b.throughput.react.latency_ms.p95} / ${b.throughput.react.latency_ms.max} ms | ${c.throughput.react.latency_ms.med} / ${c.throughput.react.latency_ms.p95} / ${c.throughput.react.latency_ms.max} ms |`,
    `| React Peak Memory (${memLabel} / RSS / procs) | **${m.throughput.react.memory.peak_mib} / ${m.throughput.react.memory.peak_rss_mib} MiB** (${m.throughput.react.memory.max_processes}p) | ${b.throughput.react.memory.peak_mib} / ${b.throughput.react.memory.peak_rss_mib} MiB (${b.throughput.react.memory.max_processes}p) | ${c.throughput.react.memory.peak_mib} / ${c.throughput.react.memory.peak_rss_mib} MiB (${c.throughput.react.memory.max_processes}p) |`,
    '',
    '## 2. Fault Isolation: 1 Hostile Agent vs. 49 Healthy Agents',
    '',
    'Agent #1 opens a hostile page (`while (true) {}` or 1 MiB/iter memory bomb); 150 ms later Agents #2..#50 concurrently execute & verify `/cart.html` (20 s deadline). Afterwards, a fresh 51st agent runs `/cart.html` to verify server recovery.',
    '',
    '| Fault Scenario / Metric | Marrow | Blood Browser | Headless Chrome |',
    '|---|---|---|---|',
    `| **Infinite JS Loop** — Healthy 49 Passed | **${m.infinite_loop.healthy_passed}/49** | **${b.infinite_loop.healthy_passed}/49** | **${c.infinite_loop.healthy_passed}/49** |`,
    `| Infinite Loop — Healthy Latency (med / p95 / max) | ${m.infinite_loop.healthy_latency_ms.med} / ${m.infinite_loop.healthy_latency_ms.p95} / ${m.infinite_loop.healthy_latency_ms.max} ms | ${b.infinite_loop.healthy_latency_ms.med} / ${b.infinite_loop.healthy_latency_ms.p95} / ${b.infinite_loop.healthy_latency_ms.max} ms | ${c.infinite_loop.healthy_latency_ms.med} / ${c.infinite_loop.healthy_latency_ms.p95} / ${c.infinite_loop.healthy_latency_ms.max} ms |`,
    `| Infinite Loop — Faulty Agent #1 | \`${m.infinite_loop.faulty_agent.status}\` (${m.infinite_loop.faulty_agent.elapsed_ms} ms) | \`${b.infinite_loop.faulty_agent.status}\` (${b.infinite_loop.faulty_agent.elapsed_ms} ms) | \`${c.infinite_loop.faulty_agent.status}\` (${c.infinite_loop.faulty_agent.elapsed_ms} ms) |`,
    `| Infinite Loop — Daemon Survived / Post-Fault Recovery | ${m.infinite_loop.daemon_survived ? 'yes' : 'NO'} / ${m.infinite_loop.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${b.infinite_loop.daemon_survived ? 'yes' : 'NO'} / ${b.infinite_loop.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${c.infinite_loop.daemon_survived ? 'yes' : 'NO'} / ${c.infinite_loop.post_fault_recovery_ok ? 'PASS' : 'FAIL'} |`,
    `| Infinite Loop — Peak Memory (${memLabel}) | ${m.infinite_loop.memory.peak_mib} MiB (${m.infinite_loop.memory.max_processes}p) | ${b.infinite_loop.memory.peak_mib} MiB (${b.infinite_loop.memory.max_processes}p) | ${c.infinite_loop.memory.peak_mib} MiB (${c.infinite_loop.memory.max_processes}p) |`,
    `| **Memory Bomb / Crash** — Healthy 49 Passed | **${m.oom_crash.healthy_passed}/49** | **${b.oom_crash.healthy_passed}/49** | **${c.oom_crash.healthy_passed}/49** |`,
    `| Memory Bomb — Healthy Latency (med / p95 / max) | ${m.oom_crash.healthy_latency_ms.med} / ${m.oom_crash.healthy_latency_ms.p95} / ${m.oom_crash.healthy_latency_ms.max} ms | ${b.oom_crash.healthy_latency_ms.med} / ${b.oom_crash.healthy_latency_ms.p95} / ${b.oom_crash.healthy_latency_ms.max} ms | ${c.oom_crash.healthy_latency_ms.med} / ${c.oom_crash.healthy_latency_ms.p95} / ${c.oom_crash.healthy_latency_ms.max} ms |`,
    `| Memory Bomb — Faulty Agent #1 | \`${m.oom_crash.faulty_agent.status}\` (${m.oom_crash.faulty_agent.elapsed_ms} ms) | \`${b.oom_crash.faulty_agent.status}\` (${b.oom_crash.faulty_agent.elapsed_ms} ms) | \`${c.oom_crash.faulty_agent.status}\` (${c.oom_crash.faulty_agent.elapsed_ms} ms) |`,
    `| Memory Bomb — Daemon Survived / Post-Fault Recovery | ${m.oom_crash.daemon_survived ? 'yes' : 'NO'} / ${m.oom_crash.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${b.oom_crash.daemon_survived ? 'yes' : 'NO'} / ${b.oom_crash.post_fault_recovery_ok ? 'PASS' : 'FAIL'} | ${c.oom_crash.daemon_survived ? 'yes' : 'NO'} / ${c.oom_crash.post_fault_recovery_ok ? 'PASS' : 'FAIL'} |`,
    `| Memory Bomb — Peak Memory (${memLabel}) | ${m.oom_crash.memory.peak_mib} MiB (${m.oom_crash.memory.max_processes}p) | ${b.oom_crash.memory.peak_mib} MiB (${b.oom_crash.memory.max_processes}p) | ${c.oom_crash.memory.peak_mib} MiB (${c.oom_crash.memory.max_processes}p) |`,
    '',
  ];
  return lines.join('\n');
}

async function main() {
  const marrow = path.resolve(process.env.MARROW_BIN || path.join(REPO_ROOT, 'build/marrow'));
  const marrowd = path.resolve(process.env.MARROW_DAEMON_BIN || path.join(REPO_ROOT, 'build/marrowd'));
  const bloodBrowser = ensureBloodBrowser({ tag: 'v0.1.14' });
  const chrome = resolveChrome();
  const bins = { marrow, marrowd, bloodBrowser, chrome };

  const fixtureSrv = await startFixtureServer();
  const faultSrv = await startFaultServer();

  const engines = {};
  try {
    for (const eng of ['marrow', 'blood-browser', 'chrome']) {
      console.error(`\n=== [50-Agent Benchmark] Engine: ${eng} ===`);
      console.error(`  1/3 Throughput & memory (50 agents)...`);
      const throughput = await benchThroughput(eng, bins, fixtureSrv);
      console.error(`      cart=${throughput.cart.tasks_per_sec}/s (${throughput.cart.passed}/${throughput.cart.total_tasks}) med=${throughput.cart.latency_ms.med}ms peak=${throughput.cart.memory.peak_mib}MiB | react=${throughput.react.tasks_per_sec}/s (${throughput.react.passed}/${throughput.react.total_tasks}) med=${throughput.react.latency_ms.med}ms peak=${throughput.react.memory.peak_mib}MiB`);
      console.error(`  2/3 Fault isolation: infinite JS loop...`);
      const infinite_loop = await benchFaultIsolation(eng, 'infinite_loop', '/hang.html', bins, fixtureSrv, faultSrv);
      console.error(`      healthy=${infinite_loop.healthy_passed}/49 med=${infinite_loop.healthy_latency_ms.med}ms faulty=${infinite_loop.faulty_agent.status}(${infinite_loop.faulty_agent.elapsed_ms}ms) survived=${infinite_loop.daemon_survived} recovery=${infinite_loop.post_fault_recovery_ok} peak=${infinite_loop.memory.peak_mib}MiB`);
      console.error(`  3/3 Fault isolation: memory bomb / crash...`);
      const oom_crash = await benchFaultIsolation(eng, 'oom_crash', '/oom.html', bins, fixtureSrv, faultSrv);
      console.error(`      healthy=${oom_crash.healthy_passed}/49 med=${oom_crash.healthy_latency_ms.med}ms faulty=${oom_crash.faulty_agent.status}(${oom_crash.faulty_agent.elapsed_ms}ms) survived=${oom_crash.daemon_survived} recovery=${oom_crash.post_fault_recovery_ok} peak=${oom_crash.memory.peak_mib}MiB`);
      engines[eng] = { throughput, infinite_loop, oom_crash };
    }
  } finally {
    await fixtureSrv.close();
    await faultSrv.close();
  }

  const report = {
    schema_version: 1,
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
