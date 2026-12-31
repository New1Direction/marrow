#!/usr/bin/env node
// Sustained 50-Agent Throughput Benchmark (30+ seconds per round × 5 rounds, rotated order):
//   Marrow `v0.7.0` (`marrowd --cdp-port`)
//   vs. Blood Browser `v0.1.14` (pinned, `blood-browser serve --cdp --allow-private-networks`)
//   vs. Headless Chrome (`--headless=new`)
//
// Each round runs 50 concurrent isolated BrowserContexts continuously for >= 30.0 seconds,
// verifying 100% of completed DOM receipts, with out-of-process memory sampling (zero event-loop blocking)
// and rotated engine order `(round + workloadIdx) % engines.length`.
//
// Reproduce: `node eval/agent-eval/bench_50_agents_throughput.mjs`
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
import { collectTreePids, median, round2, sampleMemory, sha256, summarize } from '../../bench/compare/lib/metrics.mjs';
import { ensureBloodBrowser } from './blood_browser_pin.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const IS_DARWIN = os.platform() === 'darwin';

const CONCURRENCY = 50;
const ROUNDS = Number(process.env.THROUGHPUT_ROUNDS || 5);
const ROUND_DURATION_MS = Number(process.env.THROUGHPUT_DURATION_MS || 31000); // > 30s per round
const ENGINES = (process.env.THROUGHPUT_ENGINES || 'marrow,blood-browser,chrome').split(',').map(s => s.trim()).filter(Boolean);
const WORKLOADS = (process.env.THROUGHPUT_WORKLOADS || 'cart,react').split(',').map(s => s.trim()).filter(Boolean);

const activeProcs = new Set();
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    for (const p of activeProcs) {
      for (const pid of collectTreePids([p.pid])) try { process.kill(pid, 'SIGKILL'); } catch {}
      try { p.kill('SIGKILL'); } catch {}
    }
    process.exit(130);
  });
}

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
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(2500)]);
  for (const p of roots) {
    for (const pid of collectTreePids([p.pid])) try { process.kill(pid, 'SIGKILL'); } catch {}
    try { p.kill('SIGKILL'); } catch {}
  }
  await Promise.race([Promise.all(roots.map(p => p.finished.catch(() => {}))), sleep(1000)]);
  await sleep(150);
}

const DARWIN_SAMPLER_PY = `
import ctypes, json, subprocess, sys, time
class R(ctypes.Structure):
    _fields_ = [("u",ctypes.c_uint8*16),("a",ctypes.c_uint64*6),("res",ctypes.c_uint64),("phys",ctypes.c_uint64),("b",ctypes.c_uint64*27)]
lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
root = int(sys.argv[1]); interval = float(sys.argv[2])
while True:
    try:
        out = subprocess.check_output(["ps", "-axo", "pid=,ppid="], text=True, timeout=3)
        parent = {}
        for l in out.splitlines():
            p = l.strip().split()
            if len(p) == 2: parent[int(p[0])] = int(p[1])
        ids = {root}
        while True:
            prev = len(ids)
            for pid, ppid in parent.items():
                if ppid in ids: ids.add(pid)
            if len(ids) == prev: break
        phys = res = cnt = 0
        for pid in ids:
            if pid not in parent: continue
            i = R()
            if lib.proc_pid_rusage(pid, 4, ctypes.byref(i)) == 0:
                phys += i.phys; res += i.res; cnt += 1
        if cnt > 0:
            print(json.dumps({"pss_mib": round(phys/1048576, 2), "rss_mib": round(res/1048576, 2), "processes": cnt}), flush=True)
    except Exception:
        pass
    time.sleep(interval)
`;

function startMemSampler(rootPid) {
  const samples = [];
  const p = spawnTracked('python3', ['-c', DARWIN_SAMPLER_PY, String(rootPid), '0.5'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let buf = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', d => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (l) try { samples.push(JSON.parse(l)); } catch {}
    }
  });
  return {
    async stop() {
      try { p.kill('SIGTERM'); } catch {}
      await Promise.race([p.finished.catch(() => {}), sleep(500)]);
      try { p.kill('SIGKILL'); } catch {}
      return samples;
    },
  };
}

function getFreePort() {
  return new Promise((res, rej) => {
    const s = net.createServer(); s.unref(); s.on('error', rej);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}
function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = ''; r.on('data', d => { b += d; });
      r.on('end', () => { if (r.statusCode !== 200) return rej(new Error(`HTTP ${r.statusCode}`)); try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    req.on('error', rej); req.setTimeout(5000, () => req.destroy(new Error('HTTP timeout')));
  });
}

async function launchPool(engineId, count, bins) {
  const workDir = fs.mkdtempSync(`/tmp/b50t-${engineId.slice(0, 2)}-`);
  fs.chmodSync(workDir, 0o700);
  const env = { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' };
  const procs = [];
  const cdps = [];
  let daemon = null, wsUrl = '', sharedWs = null;

  try {
    if (engineId === 'marrow') {
      const sock = path.join(workDir, 'm.sock');
      const port = await getFreePort();
      daemon = spawnTracked(bins.marrowd, ['--socket', sock, '--vault', path.join(workDir, 'v.db'), '--cdp-port', String(port)], {
        env: { ...env, MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') }, stdio: ['ignore', 'ignore', 'pipe'],
      });
      procs.push(daemon);
      const cdpFile = `${sock}.cdp`;
      for (let i = 0; i < 400 && !fs.existsSync(cdpFile) && daemon.exitCode === null; i++) await sleep(10);
      const token = new URL(fs.readFileSync(cdpFile, 'utf8').trim()).pathname.split('/')[1];
      wsUrl = (await getJson(`http://127.0.0.1:${port}/${token}/json/version`)).webSocketDebuggerUrl;
    } else if (engineId === 'blood-browser') {
      const port = await getFreePort();
      daemon = spawnTracked(bins.bloodBrowser.binPath, ['serve', '--cdp', `--port=${port}`, '--allow-private-networks', '--no-first-page'], {
        env, stdio: ['ignore', 'ignore', 'pipe'],
      });
      procs.push(daemon);
      let ver = null;
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(15); }
      }
      wsUrl = ver.webSocketDebuggerUrl;
    } else if (engineId === 'chrome') {
      const port = await getFreePort();
      const needsHeadlessNew = !path.basename(bins.chrome).includes('headless-shell');
      daemon = spawnTracked(bins.chrome, [
        ...(needsHeadlessNew ? ['--headless=new'] : []),
        '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
        '--disable-background-networking', '--disable-default-apps', '--disable-extensions',
        '--metrics-recording-only', '--no-first-run', '--use-mock-keychain',
        '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`,
        `--user-data-dir=${path.join(workDir, 'prof')}`, 'about:blank',
      ], { env: IS_DARWIN ? process.env : env, stdio: ['ignore', 'ignore', 'pipe'] });
      procs.push(daemon);
      let ver = null;
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(20); }
      }
      wsUrl = ver.webSocketDebuggerUrl;
    }

    const agents = [];
    for (let start = 0; start < count; start += 10) {
      const batch = [];
      for (let i = start; i < Math.min(count, start + 10); i++) {
        batch.push((async () => {
          let cdp;
          if (engineId === 'chrome') {
            if (!sharedWs) { sharedWs = await CdpClient.connect(wsUrl, 15000); cdps.push(sharedWs); }
            cdp = sharedWs;
          } else {
            cdp = await CdpClient.connect(wsUrl, 15000); cdps.push(cdp);
          }
          const { browserContextId } = await cdp.send('Target.createBrowserContext', {}, undefined, 20000);
          const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId }, undefined, 20000);
          const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }, undefined, 20000);
          await cdp.send('Page.enable', {}, sessionId, 15000);
          return { index: i, cdp, sessionId };
        })());
      }
      agents.push(...await Promise.all(batch));
    }

    return {
      daemon,
      agents,
      async close() {
        for (const c of cdps) try { c.close(); } catch {}
        await killTree(procs);
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
      },
    };
  } catch (e) {
    for (const c of cdps) try { c.close(); } catch {}
    await killTree(procs);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    throw e;
  }
}

async function runCart(agent, baseUrl, tag) {
  const t0 = performance.now();
  await agent.cdp.navigate(`${baseUrl}/cart.html?t=${tag}`, agent.sessionId, 20000);
  const receipt = await agent.cdp.evalJson(
    `(() => {
      const inp = document.querySelector('#note');
      inp.value = ${JSON.stringify(tag)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#add').click();
      document.querySelector('#order').click();
      return { title: document.title, status: document.querySelector('#status')?.textContent || '' };
    })()`,
    agent.sessionId, 20000,
  );
  if (!receipt || receipt.title !== 'Receipt' || receipt.status !== `Receipt: 1 books, $12 [${tag}]`) {
    throw new Error(`cart mismatch: ${JSON.stringify(receipt)}`);
  }
  return round2(performance.now() - t0);
}

async function runReact(agent, baseUrl, tag) {
  const t0 = performance.now();
  await agent.cdp.navigate(`${baseUrl}/react.html?t=${tag}`, agent.sessionId, 20000);
  const deadline = Date.now() + 20000;
  let state = null;
  while (Date.now() < deadline) {
    const ok = await agent.cdp.evalJson(`(() => { const b = document.querySelector('#add'); if (!b) return null; b.click(); return true; })()`, agent.sessionId, 20000);
    if (ok) {
      for (let i = 0; i < 40; i++) {
        state = await agent.cdp.evalJson(`({ count: document.querySelector('#count')?.textContent || '', items: document.querySelectorAll('li').length })`, agent.sessionId, 20000);
        if (state && state.count === '1' && state.items === 100) break;
        await sleep(5);
      }
      break;
    }
    await sleep(5);
  }
  if (!state || state.count !== '1' || state.items !== 100) throw new Error(`react mismatch: ${JSON.stringify(state)}`);
  return round2(performance.now() - t0);
}

async function runSustainedRound(engineId, workload, roundIdx, bins, baseUrl) {
  const pool = await launchPool(engineId, CONCURRENCY, bins);
  try {
    const fn = workload === 'cart' ? runCart : runReact;
    // 1 warmup iteration per agent
    await Promise.all(pool.agents.map((a, i) => fn(a, baseUrl, `w-${i}`)));

    const sampler = startMemSampler(pool.daemon.pid);
    const latencies = [];
    let passed = 0, failed = 0;
    const t0 = performance.now();
    const stopAt = t0 + ROUND_DURATION_MS;

    await Promise.all(pool.agents.map(async (agent, idx) => {
      let iter = 0;
      while (performance.now() < stopAt) {
        try {
          const ms = await fn(agent, baseUrl, `r${roundIdx}-a${idx}-i${iter++}`);
          latencies.push(ms);
          passed++;
        } catch {
          failed++;
        }
      }
    }));

    const wallMs = round2(performance.now() - t0);
    const memSamples = await sampler.stop();
    const endMem = sampleMemory([pool.daemon.pid]);
    if (endMem.processes > 0) memSamples.push(endMem);
    const lat = summarize(latencies);
    const pss = memSamples.map(m => m.pss_mib);
    const rss = memSamples.map(m => m.rss_mib);
    return {
      round: roundIdx + 1,
      engine: engineId,
      workload,
      duration_s: round2(wallMs / 1000),
      passed,
      failed,
      tasks_per_sec: round2((passed / wallMs) * 1000),
      latency_ms: { med: lat ? round2(lat.median) : 0, p95: lat ? round2(lat.p95) : 0, max: lat ? round2(lat.max) : 0 },
      memory: {
        active_med_mib: round2(median(pss) ?? 0),
        peak_mib: round2(Math.max(...pss, 0)),
        peak_rss_mib: round2(Math.max(...rss, 0)),
        max_processes: Math.max(...memSamples.map(m => m.processes), 0),
      },
    };
  } finally {
    await pool.close();
  }
}

function medRange(vals, d = 2) {
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const med = s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  const r = v => Number(v.toFixed(d));
  return { median: r(med), min: r(s[0]), max: r(s[s.length - 1]) };
}

async function main() {
  const bins = {
    marrow: path.join(REPO_ROOT, 'build/marrow'),
    marrowd: path.join(REPO_ROOT, 'build/marrowd'),
    bloodBrowser: ensureBloodBrowser(),
    chrome: IS_DARWIN ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/local/bin/chrome-headless-shell',
  };
  const srv = await startFixtureServer();
  const roundsByWorkload = {};
  for (const w of WORKLOADS) {
    roundsByWorkload[w] = {};
    for (const e of ENGINES) roundsByWorkload[w][e] = [];
  }

  try {
    for (let wi = 0; wi < WORKLOADS.length; wi++) {
      const w = WORKLOADS[wi];
      for (let r = 0; r < ROUNDS; r++) {
        const rot = (r + wi) % ENGINES.length;
        const order = [...ENGINES.slice(rot), ...ENGINES.slice(0, rot)];
        for (const eng of order) {
          const res = await runSustainedRound(eng, w, r, bins, srv.baseUrl);
          roundsByWorkload[w][eng].push(res);
          console.error(`[${w} r${r + 1}/${ROUNDS}] ${eng.padEnd(14)} ${res.tasks_per_sec}/s (${res.passed} ok, ${res.failed} fail in ${res.duration_s}s) | med=${res.latency_ms.med}ms p95=${res.latency_ms.p95}ms | peak=${res.memory.peak_mib}MiB(${res.memory.max_processes}p)`);
        }
      }
    }
  } finally {
    await srv.close();
  }

  const summary = {};
  for (const w of WORKLOADS) {
    summary[w] = {};
    for (const e of ENGINES) {
      const arr = roundsByWorkload[w][e];
      summary[w][e] = {
        rounds: arr.length,
        total_verified: arr.reduce((a, x) => a + x.passed, 0),
        total_failed: arr.reduce((a, x) => a + x.failed, 0),
        tasks_per_sec: medRange(arr.map(x => x.tasks_per_sec), 2),
        latency_med_ms: medRange(arr.map(x => x.latency_ms.med), 2),
        peak_memory_mib: medRange(arr.map(x => x.memory.peak_mib), 2),
        max_processes: Math.max(...arr.map(x => x.memory.max_processes), 0),
      };
    }
  }

  const out = {
    schema_version: 1,
    recorded_at: new Date().toISOString(),
    reproduce: 'node eval/agent-eval/bench_50_agents_throughput.mjs',
    config: { concurrency: CONCURRENCY, rounds: ROUNDS, round_duration_ms: ROUND_DURATION_MS, rotated_order: '(round + workloadIdx) % engines.length' },
    environment: { platform: `${os.platform()}/${os.arch()}`, cpus: os.cpus().length, memory_metric: IS_DARWIN ? 'phys_footprint' : 'pss' },
    binaries: {
      marrow: { version: execFileSync(bins.marrow, ['--version'], { encoding: 'utf8' }).trim(), sha256: sha256(fs.readFileSync(bins.marrowd)) },
      blood_browser: { tag: bins.bloodBrowser.tag, version: bins.bloodBrowser.version, binary_sha256: bins.bloodBrowser.binarySha256 },
      chrome: { version: execFileSync(bins.chrome, ['--version'], { encoding: 'utf8' }).trim() },
    },
    summary,
    rounds: roundsByWorkload,
  };
  fs.writeFileSync(path.join(__dirname, 'bench_50_agents_throughput_results.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
