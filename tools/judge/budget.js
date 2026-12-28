#!/usr/bin/env node
// Endurance Gate 3: CLI startup, marrowd cold-boot & idle PSS, stripped release binary size,
// and build/boot BootSnap clone latency CI regression budgets.
// Writes build/budget_report.json (gitignored).
// usage: node tools/judge/budget.js WORKDIR
'use strict';

const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const [dir] = process.argv.slice(2);
if (!dir) {
  console.error('usage: budget.js WORKDIR');
  process.exit(2);
}

const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const daemonBin = path.join(root, 'build/marrowd');
const bootBin = path.join(root, 'build/boot');

const RUNS = Number(process.env.BUDGET_RUNS || 10);
const BUDGET = {
  cli_help_p50_ms: 15,
  cli_version_p50_ms: 15,
  cli_doctor_p50_ms: 30,
  daemon_cold_boot_p50_ms: 30,
  daemon_idle_pss_mib: 16,
  marrow_stripped_max_bytes: 5 * 1024 * 1024,
  marrowd_stripped_max_bytes: 10 * 1024 * 1024,
  boot_snap_clone_max_us: 400,
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const quantile = (arr, q) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.floor((s.length - 1) * q));
  return +s[idx].toFixed(2);
};

const median = arr => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const val = s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return +val.toFixed(2);
};

const statsOf = arr => ({
  runs: arr.length,
  min: +Math.min(...arr).toFixed(2),
  p50: median(arr),
  p95: quantile(arr, 0.95),
  max: +Math.max(...arr).toFixed(2),
  samples: arr.map(v => +v.toFixed(2)),
});

const readPssKib = pid => {
  const smaps = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
  const mPss = /^Pss:\s+(\d+)/m.exec(smaps);
  const mRss = /^Rss:\s+(\d+)/m.exec(smaps);
  const st = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
  const mThr = /^Threads:\s+(\d+)/m.exec(st);
  const fds = fs.readdirSync(`/proc/${pid}/fd`).length;
  return {
    pss_kib: mPss ? Number(mPss[1]) : 0,
    rss_kib: mRss ? Number(mRss[1]) : 0,
    threads: mThr ? Number(mThr[1]) : 0,
    fds,
  };
};

const probeReadyRpc = (sockPath, timeoutMs = 5000) => new Promise((resolve, reject) => {
  const deadline = Date.now() + timeoutMs;
  const attempt = () => {
    if (Date.now() > deadline) return reject(new Error('timed out waiting for marrowd stats RPC'));
    if (!fs.existsSync(sockPath)) return setTimeout(attempt, 1);
    const s = net.connect(sockPath);
    let buf = '';
    let done = false;
    s.on('connect', () => {
      s.write('{"jsonrpc":"2.0","id":1,"method":"stats","params":{}}\n');
    });
    s.on('data', d => {
      buf += d.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl >= 0 && !done) {
        done = true;
        s.end();
        try {
          const msg = JSON.parse(buf.slice(0, nl));
          if (msg.result) resolve(msg.result);
          else reject(new Error(`unexpected stats reply: ${buf.slice(0, nl)}`));
        } catch (e) {
          reject(e);
        }
      }
    });
    s.on('error', () => {
      if (!done) {
        done = true;
        setTimeout(attempt, 1);
      }
    });
  };
  attempt();
});

const benchCli = (args, validate) => {
  const times = [];
  let ok = true;
  let lastErr = '';
  for (let i = 0; i < RUNS; i++) {
    const t0 = process.hrtime.bigint();
    const r = spawnSync(marrowBin, args, { encoding: 'utf8', timeout: 10000 });
    const dtMs = Number(process.hrtime.bigint() - t0) / 1e6;
    times.push(dtMs);
    if (!validate(r)) {
      ok = false;
      lastErr = `run ${i}: exit=${r.status} out=${(r.stdout || '').slice(0, 120)} err=${(r.stderr || '').slice(0, 120)}`;
    }
  }
  return { ok, err: lastErr, ...statsOf(times) };
};

(async () => {
  // 1. CLI startup latency: marrow --help and marrow --version (10 runs each).
  const helpRes = benchCli(['--help'], r => r.status === 0 && (r.stdout || '').includes('usage: marrow'));
  const verRes = benchCli(['--version'], r => r.status === 0 && /^marrow \d+\.\d+\.\d+/.test((r.stdout || '').trim()));

  // Optional forward-compatible benchmark of `marrow doctor` if present in this build.
  const docProbe = spawnSync(marrowBin, ['doctor'], { encoding: 'utf8', timeout: 5000 });
  let doctorRes = null;
  if (docProbe.status === 0) {
    try {
      const parsed = JSON.parse((docProbe.stdout || '').trim());
      if (parsed && typeof parsed.ok === 'boolean') {
        doctorRes = benchCli(['doctor'], r => {
          if (r.status !== 0) return false;
          try {
            const j = JSON.parse((r.stdout || '').trim());
            return typeof j.ok === 'boolean';
          } catch { return false; }
        });
      }
    } catch {}
  }

  // 2. marrowd cold boot to ready socket (10 fresh cold runs, measuring ready RPC + idle PSS).
  const bootTimesMs = [];
  const idlePssKib = [];
  const idleRssKib = [];
  let bootAllOk = true;
  let bootErr = '';
  for (let i = 0; i < RUNS; i++) {
    const runDir = fs.mkdtempSync(path.join(dir, `cold-${i}-`));
    const sock = path.join(runDir, 'm.sock');
    const vault = path.join(runDir, 'v.db');
    const cleanEnv = { ...process.env, MARROW_MASTER_KEY: 'budget-cold-boot-master-key-01' };
    delete cleanEnv.MARROW_TUNED;

    let proc = null;
    try {
      const t0 = process.hrtime.bigint();
      proc = spawn(daemonBin, ['--socket', sock, '--vault', vault], {
        stdio: 'ignore',
        env: cleanEnv,
      });
      const exitPromise = new Promise(resolve => proc.on('exit', (c, s) => resolve(s || c)));
      await probeReadyRpc(sock, 5000);
      const dtMs = Number(process.hrtime.bigint() - t0) / 1e6;
      bootTimesMs.push(dtMs);

      await sleep(50);
      const mem = readPssKib(proc.pid);
      idlePssKib.push(mem.pss_kib);
      idleRssKib.push(mem.rss_kib);

      proc.kill('SIGTERM');
      const code = await exitPromise;
      proc = null;
      if (code !== 0) {
        bootAllOk = false;
        bootErr = `run ${i}: marrowd exited with ${code}`;
      }
    } catch (e) {
      bootAllOk = false;
      bootErr = `run ${i}: ${e.message}`;
      if (proc) {
        try { proc.kill('SIGKILL'); } catch {}
      }
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  }
  const bootStats = statsOf(bootTimesMs);
  const pssMibSamples = idlePssKib.map(k => +(k / 1024).toFixed(2));
  const rssMibSamples = idleRssKib.map(k => +(k / 1024).toFixed(2));
  const idlePssStats = statsOf(pssMibSamples);
  const idleRssStats = statsOf(rssMibSamples);

  // 3. Stripped release binary sizes (in temporary /tmp dir, cleaned in finally).
  const stripDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-strip-budget-'));
  let binSizes = null;
  try {
    const marrowCopy = path.join(stripDir, 'marrow');
    const daemonCopy = path.join(stripDir, 'marrowd');
    fs.copyFileSync(marrowBin, marrowCopy);
    fs.copyFileSync(daemonBin, daemonCopy);
    fs.chmodSync(marrowCopy, 0o755);
    fs.chmodSync(daemonCopy, 0o755);

    const unstrippedMarrow = fs.statSync(marrowCopy).size;
    const unstrippedDaemon = fs.statSync(daemonCopy).size;

    const st = spawnSync('strip', [marrowCopy, daemonCopy], { encoding: 'utf8' });
    if (st.status !== 0) throw new Error(`strip failed: ${st.stderr}`);

    // Verify stripped copies execute cleanly.
    const sm = spawnSync(marrowCopy, ['--version'], { encoding: 'utf8' });
    const sd = spawnSync(daemonCopy, ['--version'], { encoding: 'utf8' });
    const strippedExecOk = sm.status === 0 && sd.status === 0;

    const strippedMarrow = fs.statSync(marrowCopy).size;
    const strippedDaemon = fs.statSync(daemonCopy).size;
    binSizes = {
      stripped_exec_ok: strippedExecOk,
      marrow: {
        unstripped_bytes: unstrippedMarrow,
        stripped_bytes: strippedMarrow,
        stripped_mib: +(strippedMarrow / 1048576).toFixed(2),
        sha256: sha256File(marrowCopy),
      },
      marrowd: {
        unstripped_bytes: unstrippedDaemon,
        stripped_bytes: strippedDaemon,
        stripped_mib: +(strippedDaemon / 1048576).toFixed(2),
        sha256: sha256File(daemonCopy),
      },
    };
  } finally {
    fs.rmSync(stripDir, { recursive: true, force: true });
  }

  // 4. build/boot BootSnap clone latency.
  const bootRun = spawnSync(bootBin, [], { encoding: 'utf8', timeout: 30000 });
  if (bootRun.status !== 0) {
    throw new Error(`build/boot failed (${bootRun.status}): ${bootRun.stderr}`);
  }
  const bootJsonLine = (bootRun.stderr || '').trim().split('\n').reverse().find(l => l.trim().startsWith('{'));
  const bootMetrics = bootJsonLine ? JSON.parse(bootJsonLine) : null;
  const snapCloneUs = bootMetrics && bootMetrics.us ? Number(bootMetrics.us.snap_clone) : NaN;

  const checks = {
    cli_help_ok: helpRes.ok && helpRes.p50 < BUDGET.cli_help_p50_ms,
    cli_version_ok: verRes.ok && verRes.p50 < BUDGET.cli_version_p50_ms,
    daemon_cold_boot_ok: bootAllOk && bootStats.p50 < BUDGET.daemon_cold_boot_p50_ms,
    daemon_idle_pss_ok: bootAllOk && idlePssStats.p50 < BUDGET.daemon_idle_pss_mib && idlePssStats.max < BUDGET.daemon_idle_pss_mib,
    stripped_exec_ok: binSizes.stripped_exec_ok,
    marrow_size_under_budget: binSizes.marrow.stripped_bytes < BUDGET.marrow_stripped_max_bytes,
    marrowd_size_under_budget: binSizes.marrowd.stripped_bytes < BUDGET.marrowd_stripped_max_bytes,
    boot_snap_clone_under_budget: Number.isFinite(snapCloneUs) && snapCloneUs < BUDGET.boot_snap_clone_max_us,
  };
  if (doctorRes) {
    checks.cli_doctor_ok = doctorRes.ok && doctorRes.p50 < BUDGET.cli_doctor_p50_ms;
  }

  const report = {
    pass: Object.values(checks).every(Boolean),
    checks,
    budgets: BUDGET,
    cli_help_ms: helpRes,
    cli_version_ms: verRes,
    ...(doctorRes ? { cli_doctor_ms: doctorRes } : {}),
    daemon_cold_boot_ms: { ok: bootAllOk, err: bootErr, ...bootStats },
    daemon_idle_pss_mib: idlePssStats,
    daemon_idle_rss_mib: idleRssStats,
    binaries: binSizes,
    boot_snap_us: bootMetrics ? bootMetrics.us : null,
  };

  fs.writeFileSync(path.join(root, 'build/budget_report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    pass: report.pass,
    checks: report.checks,
    summary: {
      cli_help_p50_ms: helpRes.p50,
      cli_help_p95_ms: helpRes.p95,
      cli_version_p50_ms: verRes.p50,
      cli_version_p95_ms: verRes.p95,
      ...(doctorRes ? { cli_doctor_p50_ms: doctorRes.p50, cli_doctor_p95_ms: doctorRes.p95 } : {}),
      daemon_cold_boot_p50_ms: bootStats.p50,
      daemon_cold_boot_p95_ms: bootStats.p95,
      daemon_idle_pss_p50_mib: idlePssStats.p50,
      daemon_idle_pss_max_mib: idlePssStats.max,
      marrow_stripped_mib: binSizes.marrow.stripped_mib,
      marrowd_stripped_mib: binSizes.marrowd.stripped_mib,
      boot_snap_clone_us: snapCloneUs,
    },
  }, null, 2));
  process.exit(report.pass ? 0 : 1);
})().catch(e => {
  console.error('FAIL budget gate stopped early:', e);
  process.exit(1);
});
