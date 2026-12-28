#!/usr/bin/env node
// Endurance Gate 2: 64-agent x 10-wave swarm capacity & FD/arena/PSS return gate.
// Directly modeled on fx's agent_capacity.py:
//   - Captures idle baseline sample from /proc/<pid>/smaps_rollup, /proc/<pid>/maps,
//     /proc/<pid>/status, and /proc/<pid>/fd.
//   - For each wave r = 1..10:
//       1. Opens & holds all 64 isolated profiles concurrently at an HTTP barrier until 64/64
//          are live in flight -> captures `active` sample.
//       2. Releases barrier: all 64 agents execute real verified actions with unique per-agent
//          tokens SWARM-R-I (JS state + server & client cookies + localStorage + interactive diff)
//          -> verifies 64/64 strictly matched with 0 cross-profile contamination -> captures `answered`.
//       3. Evicts all 64 profiles cleanly -> settles briefly -> captures `closed` sample.
//   - Writes build/swarm_capacity_report.json (gitignored).
// usage: node tools/judge/swarm_capacity.js WORKDIR
'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('usage: swarm_capacity.js WORKDIR');
  process.exit(2);
}

const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const daemonBin = path.join(root, 'build/marrowd');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const logPath = path.join(dir, 'marrowd.log');
const KEY = 'swarm-capacity-gate-master-key01';

const WAVES = Number(process.env.SWARM_WAVES || 10);
const AGENTS = Number(process.env.SWARM_AGENTS || 64);
const MAX_CLOSED_PSS_DRIFT_KIB = 15 * 1024; // 15 MiB (closed wave 10 vs closed wave 1)
const MAX_ACTIVE_PEAK_PSS_KIB = 260 * 1024; // 260 MiB
const MAX_FD_DRIFT = 4;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const sampleProc = pid => {
  const smaps = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
  const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
  const maps = fs.readFileSync(`/proc/${pid}/maps`, 'utf8');
  const fds = fs.readdirSync(`/proc/${pid}/fd`).length;
  const pick = (text, key) => {
    const m = new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text);
    return m ? Number(m[1]) : 0;
  };
  let heapVmaKib = 0;
  for (const line of maps.split('\n')) {
    if (line.includes('[heap]')) {
      const m = /^([0-9a-f]+)-([0-9a-f]+)/i.exec(line);
      if (m) {
        heapVmaKib += Number((BigInt('0x' + m[2]) - BigInt('0x' + m[1])) / 1024n);
      }
    }
  }
  return {
    pss_kib: pick(smaps, 'Pss'),
    rss_kib: pick(smaps, 'Rss'),
    private_dirty_kib: pick(smaps, 'Private_Dirty'),
    anon_kib: pick(smaps, 'Pss_Anon') || pick(smaps, 'Anonymous'),
    heap_vma_kib: heapVmaKib,
    vm_hwm_kib: pick(status, 'VmHWM'),
    threads: pick(status, 'Threads'),
    fds,
  };
};

class RpcClient {
  constructor(socketPath) {
    this.sock = net.connect(socketPath);
    this.chunks = [];
    this.seq = 0;
    this.pending = new Map();
    this.sock.on('data', d => {
      this.chunks.push(d);
      if (!d.includes(10)) return;
      const lines = Buffer.concat(this.chunks).toString('utf8').split('\n');
      this.chunks = [Buffer.from(lines.pop(), 'utf8')];
      for (const line of lines) {
        if (!line) continue;
        const msg = JSON.parse(line);
        const fn = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (fn) fn(msg);
      }
    });
    const failAll = err => {
      for (const fn of this.pending.values()) fn({ error: { message: err ? err.message : 'connection closed' } });
      this.pending.clear();
    };
    this.sock.on('error', failAll);
    this.sock.on('close', () => failAll(null));
  }
  call(method, params = {}, timeoutMs = 30000) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, msg => {
        clearTimeout(t);
        resolve(msg);
      });
      this.sock.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  close() {
    try { this.sock.end(); } catch {}
  }
}

const renderWaveHtml = (wave, idx, token) => `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Wave ${wave} Agent ${idx}</title></head>
<body>
  <main>
    <h1>${token}</h1>
    <div id="gate-res">waiting</div>
    <div id="status">init</div>
    <input id="note" type="text" aria-label="Agent Note" value="">
    <button id="commit" type="button">Commit ${token}</button>
  </main>
  <script>
    window.AGENT_TOKEN = ${JSON.stringify(token)};
    localStorage.setItem('swarm_init', window.AGENT_TOKEN);
    fetch('/barrier?r=${wave}&i=${idx}')
      .then(r => r.json())
      .then(d => {
        document.getElementById('gate-res').textContent = d.token + '|' + d.cookie;
      });
    document.getElementById('commit').addEventListener('click', () => {
      const note = document.getElementById('note').value;
      localStorage.setItem('swarm_committed', window.AGENT_TOKEN + ':' + note);
      document.cookie = 'client_tok=' + window.AGENT_TOKEN + '; path=/';
      document.getElementById('status').textContent = 'COMMITTED:' + window.AGENT_TOKEN + ':' + note;
    });
  </script>
</body>
</html>`;

(async () => {
  let daemon = null;
  let adminRpc = null;
  let daemonExit = null;
  const errors = [];
  let crossProfileLeaks = 0;
  const recordErr = msg => {
    errors.push(msg);
    if (errors.length <= 16) console.error(`FAIL: ${msg}`);
  };

  // Per-wave 64-agent HTTP barrier state.
  let barrierState = { wave: 0, waiters: [], onFull: null, peakHeld: 0 };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/wave') {
      const r = u.searchParams.get('r') || '0';
      const i = u.searchParams.get('i') || '0';
      const token = `SWARM-${r}-${i}`;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': `srv_tok=${token}; Path=/`,
      });
      res.end(renderWaveHtml(r, i, token));
      return;
    }
    if (u.pathname === '/barrier') {
      const r = Number(u.searchParams.get('r') || 0);
      const i = Number(u.searchParams.get('i') || 0);
      const token = `SWARM-${r}-${i}`;
      const cookie = req.headers.cookie || '';
      const release = () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ token, cookie }));
      };
      if (barrierState.wave === r) {
        barrierState.waiters.push(release);
        if (barrierState.waiters.length > barrierState.peakHeld) {
          barrierState.peakHeld = barrierState.waiters.length;
        }
        if (barrierState.waiters.length === AGENTS && barrierState.onFull) {
          const cb = barrierState.onFull;
          barrierState.onFull = null;
          cb();
        }
      } else {
        release();
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const logFd = fs.openSync(logPath, 'a', 0o600);
    daemon = spawn(daemonBin, [
      '--socket', sock, '--vault', vault,
      '--max-workers', String(AGENTS),
      '--settle-ms', '200',
    ], {
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, MARROW_MASTER_KEY: KEY },
    });
    fs.closeSync(logFd);
    daemon.done = new Promise(resolve => daemon.on('exit', (code, sig) => {
      daemonExit = sig || code;
      resolve(daemonExit);
    }));
    for (let i = 0; i < 200 && !fs.existsSync(sock); i++) await sleep(15);
    await sleep(60);

    adminRpc = new RpcClient(sock);
    const totalProfiles = WAVES * AGENTS;
    const created = await adminRpc.call('profile.create', { count: totalProfiles });
    if (created.error || !created.result || created.result.count !== totalProfiles) {
      throw new Error(`profile.create(${totalProfiles}) failed: ${JSON.stringify(created)}`);
    }
    await sleep(100);

    const captureSample = async () => {
      const p = sampleProc(daemon.pid);
      const st = (await adminRpc.call('stats')).result || {};
      return {
        pss_kib: p.pss_kib,
        rss_kib: p.rss_kib,
        private_dirty_kib: p.private_dirty_kib,
        anon_kib: p.anon_kib,
        heap_vma_kib: p.heap_vma_kib,
        malloc_heap_kib: st.heap_bytes ? Math.round(st.heap_bytes / 1024) : 0,
        fds: p.fds,
        threads: p.threads,
        live_workers: st.live_workers ?? 0,
      };
    };

    const idle = await captureSample();
    const waveReports = [];
    let totalVerified = 0;
    let peakActivePssKib = 0;
    let minConcurrentHeld = AGENTS;

    for (let r = 1; r <= WAVES; r++) {
      const waveStart = Date.now();
      let activeSample = null;
      let barrierError = null;

      let barrierResolve;
      const barrierReady = new Promise(resolve => { barrierResolve = resolve; });
      barrierState = {
        wave: r,
        waiters: [],
        peakHeld: 0,
        onFull: () => barrierResolve(),
      };

      // Launch all 64 isolated profiles concurrently against the barrier!
      const clients = Array.from({ length: AGENTS }, () => new RpcClient(sock));
      const profiles = Array.from({ length: AGENTS }, (_, idx) => `p${(r - 1) * AGENTS + idx + 1}`);

      const openPromises = profiles.map((profile, idx) => {
        const agentNum = idx + 1;
        return clients[idx].call('open', {
          profile,
          url: `${base}/wave?r=${r}&i=${agentNum}`,
        }, 30000);
      });

      // Wait until ALL 64 agents are simultaneously live and held at the HTTP barrier!
      const barrierTimeout = setTimeout(() => {
        barrierError = `wave ${r}: barrier timed out with only ${barrierState.waiters.length}/${AGENTS} agents in flight`;
        barrierResolve();
      }, 20000);
      await barrierReady;
      clearTimeout(barrierTimeout);

      const heldCount = barrierState.waiters.length;
      if (heldCount < minConcurrentHeld) minConcurrentHeld = heldCount;
      if (barrierError) {
        recordErr(barrierError);
      }

      // Capture `active` sample while ALL 64 isolated profiles are simultaneously in flight!
      activeSample = await captureSample();
      if (activeSample.pss_kib > peakActivePssKib) peakActivePssKib = activeSample.pss_kib;

      // Release all 64 waiting barrier responses simultaneously!
      const toRelease = barrierState.waiters.splice(0);
      for (const fn of toRelease) fn();

      const openResults = await Promise.all(openPromises);

      // Execute verified actions (interactive diff type + click + JS/cookie/localStorage readback)
      // on all 64 isolated profiles concurrently!
      let waveVerified = 0;
      await Promise.all(profiles.map(async (profile, idx) => {
        const agentNum = idx + 1;
        const token = `SWARM-${r}-${agentNum}`;
        const noteVal = `NOTE-${token}`;
        const c = clients[idx];
        const openRes = openResults[idx];
        if (!openRes || openRes.error) {
          recordErr(`wave ${r} ${profile}: open failed: ${openRes && openRes.error ? openRes.error.message : 'none'}`);
          return;
        }
        const typeRes = await c.call('act', {
          profile,
          action: 'type',
          ref: '#note',
          value: noteVal,
          interactive: true,
          diff: true,
        });
        if (typeRes.error || !typeRes.result || typeRes.result.diff !== true || typeRes.result.changed !== true
            || !JSON.stringify(typeRes.result.delta).includes(noteVal)) {
          recordErr(`wave ${r} ${profile}: type diff failed: ${JSON.stringify(typeRes).slice(0, 200)}`);
          return;
        }
        const clickRes = await c.call('act', {
          profile,
          action: 'click',
          ref: '#commit',
          interactive: true,
          diff: true,
        });
        if (clickRes.error || !clickRes.result || clickRes.result.diff !== true) {
          recordErr(`wave ${r} ${profile}: click commit failed: ${JSON.stringify(clickRes).slice(0, 200)}`);
          return;
        }
        const evalRes = await c.call('eval', {
          profile,
          expression: `JSON.stringify({
            tok: window.AGENT_TOKEN,
            lsInit: localStorage.getItem('swarm_init'),
            lsCommit: localStorage.getItem('swarm_committed'),
            cookie: document.cookie,
            gate: document.getElementById('gate-res').textContent,
            status: document.getElementById('status').textContent
          })`,
        });
        if (evalRes.error || !evalRes.result || typeof evalRes.result.value !== 'string') {
          recordErr(`wave ${r} ${profile}: eval failed: ${JSON.stringify(evalRes).slice(0, 200)}`);
          return;
        }
        const state = JSON.parse(evalRes.result.value);
        const rawState = JSON.stringify(state);

        // Strict cross-profile contamination check: every SWARM-X-Y occurrence MUST equal this agent's token!
        const seenTokens = rawState.match(/SWARM-\d+-\d+/g) || [];
        const foreign = seenTokens.filter(t => t !== token);
        if (foreign.length > 0) {
          crossProfileLeaks++;
          recordErr(`wave ${r} ${profile}: CROSS-PROFILE LEAK! expected ${token}, saw foreign ${foreign.join(',')}`);
          return;
        }

        const exactMatch = state.tok === token
          && state.lsInit === token
          && state.lsCommit === `${token}:${noteVal}`
          && state.cookie.includes(`srv_tok=${token}`)
          && state.cookie.includes(`client_tok=${token}`)
          && state.gate.includes(`${token}|`)
          && state.gate.includes(`srv_tok=${token}`)
          && state.status === `COMMITTED:${token}:${noteVal}`;

        if (!exactMatch) {
          recordErr(`wave ${r} ${profile}: token/state mismatch: ${rawState.slice(0, 260)}`);
          return;
        }
        waveVerified++;
      }));

      totalVerified += waveVerified;

      // Capture `answered` sample while all 64 answered profiles are still live.
      const answeredSample = await captureSample();
      if (answeredSample.pss_kib > peakActivePssKib) peakActivePssKib = answeredSample.pss_kib;

      // Close agent RPC sockets and evict all 64 profiles cleanly.
      for (const c of clients) c.close();
      const evictRes = await Promise.all(profiles.map(profile => adminRpc.call('evict', { profile })));
      for (let i = 0; i < evictRes.length; i++) {
        if (evictRes[i].error) {
          recordErr(`wave ${r} ${profiles[i]}: evict failed: ${evictRes[i].error.message}`);
        }
      }

      // Brief quiescent settle before capturing `closed` sample.
      await sleep(250);
      const closedSample = await captureSample();

      waveReports.push({
        wave: r,
        concurrent_held: heldCount,
        verified: waveVerified,
        duration_ms: Date.now() - waveStart,
        active: activeSample,
        answered: answeredSample,
        closed: closedSample,
      });

      if (daemonExit !== null) {
        recordErr(`marrowd exited prematurely during wave ${r}: ${daemonExit}`);
        break;
      }
    }

    adminRpc.close();
    adminRpc = null;
    daemon.kill('SIGTERM');
    await daemon.done;
    daemon = null;

    const firstWave = waveReports[0];
    const lastWave = waveReports[waveReports.length - 1];
    const closedPssDeltaKib = lastWave && firstWave ? lastWave.closed.pss_kib - firstWave.closed.pss_kib : 999999;
    const closedFdDelta = lastWave ? lastWave.closed.fds - idle.fds : 999999;
    const closedThreadDelta = lastWave ? lastWave.closed.threads - idle.threads : 999999;
    const totalTasks = WAVES * AGENTS;

    const checks = {
      all_tokens_verified: totalVerified === totalTasks,
      all_waves_full_barrier: waveReports.length === WAVES && minConcurrentHeld === AGENTS,
      zero_cross_profile_leaks: crossProfileLeaks === 0,
      zero_errors: errors.length === 0,
      closed_workers_zero: Boolean(lastWave && lastWave.closed.live_workers === 0),
      closed_pss_return: closedPssDeltaKib <= MAX_CLOSED_PSS_DRIFT_KIB,
      zero_fd_leak: closedFdDelta <= MAX_FD_DRIFT,
      zero_thread_leak: closedThreadDelta === 0,
      peak_active_pss_under_limit: peakActivePssKib < MAX_ACTIVE_PEAK_PSS_KIB,
      clean_exit: daemonExit === 0,
    };

    const report = {
      pass: Object.values(checks).every(Boolean),
      checks,
      binary_sha256: {
        marrow: sha256File(marrowBin),
        marrowd: sha256File(daemonBin),
      },
      config: {
        waves: WAVES,
        agents_per_wave: AGENTS,
        total_tasks: totalTasks,
        max_closed_pss_drift_mib: MAX_CLOSED_PSS_DRIFT_KIB / 1024,
        max_active_peak_pss_mib: MAX_ACTIVE_PEAK_PSS_KIB / 1024,
        max_fd_drift: MAX_FD_DRIFT,
      },
      idle,
      summary: {
        total_verified: totalVerified,
        total_tasks: totalTasks,
        min_concurrent_held: minConcurrentHeld,
        cross_profile_leaks: crossProfileLeaks,
        error_count: errors.length,
        idle_pss_kib: idle.pss_kib,
        idle_pss_mib: +(idle.pss_kib / 1024).toFixed(2),
        peak_active_pss_kib: peakActivePssKib,
        peak_active_pss_mib: +(peakActivePssKib / 1024).toFixed(2),
        closed_wave1_pss_kib: firstWave ? firstWave.closed.pss_kib : null,
        closed_wave10_pss_kib: lastWave ? lastWave.closed.pss_kib : null,
        closed_pss_delta_kib: closedPssDeltaKib,
        closed_pss_delta_mib: +(closedPssDeltaKib / 1024).toFixed(2),
        idle_fds: idle.fds,
        closed_wave10_fds: lastWave ? lastWave.closed.fds : null,
        closed_fd_delta: closedFdDelta,
        idle_threads: idle.threads,
        closed_wave10_threads: lastWave ? lastWave.closed.threads : null,
        closed_thread_delta: closedThreadDelta,
        exit: daemonExit,
      },
      waves: waveReports,
      errors: errors.slice(0, 16),
    };

    fs.writeFileSync(path.join(root, 'build/swarm_capacity_report.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({
      pass: report.pass,
      checks: report.checks,
      summary: report.summary,
    }, null, 2));
    process.exit(report.pass ? 0 : 1);
  } finally {
    if (adminRpc) adminRpc.close();
    if (daemon) {
      try { daemon.kill('SIGKILL'); } catch {}
    }
    server.close();
  }
})().catch(e => {
  console.error('FAIL swarm_capacity stopped early:', e);
  process.exit(1);
});
