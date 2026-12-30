#!/usr/bin/env node
// Astra 6.3 Section 7 Controlled Paired A/A + A/B Benchmark Harness (`tools/verify/ab_bench.mjs`).
// Features:
// - Pre-declared frozen manifest (manifestHash computed BEFORE viewing candidate results)
// - 12 balanced A/A pairs + 24 fresh balanced A/B pairs per protected workload & mode (seeded AB/BA order)
// - Fresh processes per trial; verifies every child root PID's /proc/<pid>/exe realpath + SHA-256
// - Collects BOTH post-batch full process-tree PSS/RSS AND a second matched in-workload cadence-sampled
//   PSS/RSS series (recording cadence_ms, samples_ok, missed_samples, process_churn; NEVER calling a
//   sampled maximum an exact peak; missing counters remain `null` / "unknown", NEVER 0!)
// - Collects verified tasks/s, p50/p95/p99, CPU/task, startup_ms, idle_pss_mib, output_bytes, leaks,
//   and optional BootSnap clone_us via paired `build/boot` runs.
// - Full-precision paired log-ratios (positive = worse), order-balanced block-bootstrap 95% limits,
//   A/A-locked resolution bounds capped strictly at default ceilings (1% tp/PSS, 2% p50/p95/CPU, 3% p99/startup).

import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync,
} from 'node:fs';
import { arch, availableParallelism, cpus, platform, release, totalmem } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { startFixtureServer } from '../../bench/compare/lib/server.mjs';
import { launchEngine } from '../../bench/compare/lib/engines.mjs';
import { runScenario } from '../../bench/compare/lib/workloads.mjs';
import { collectTreePids, getClkTck, pct, sha256 } from '../../bench/compare/lib/metrics.mjs';
import {
  DEFAULT_CEILINGS,
  METRIC_DIRECTIONS,
  makeBalancedSchedule,
  analyzePairedMetric,
  calibrateFromAA,
  evaluateAcceptance,
  sampleMean,
} from './lib/stats.mjs';

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function sha256Json(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function readTextSafe(p) {
  try { return readFileSync(p, 'utf8').trim(); } catch { return null; }
}

const IS_DARWIN = process.platform === 'darwin';

const DARWIN_PROC_PROBE_PY = `
import ctypes, json, os, sys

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

class MachTimebase(ctypes.Structure):
    _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]

libsys = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
libproc = ctypes.CDLL("/usr/lib/libproc.dylib")
tb = MachTimebase()
libsys.mach_timebase_info(ctypes.byref(tb))
scale_ms = (tb.numer / tb.denom) / 1e6
path_buf = ctypes.create_string_buffer(4096)
child_buf = (ctypes.c_int * 2048)()

def collect_tree(roots):
    seen = set()
    stack = [p for p in roots if p > 0]
    while stack:
        pid = stack.pop()
        if pid in seen:
            continue
        seen.add(pid)
        nbytes = libproc.proc_listchildpids(pid, child_buf, ctypes.sizeof(child_buf))
        if nbytes > 0:
            cnt = min(nbytes // 4, 2048)
            for i in range(cnt):
                cp = int(child_buf[i])
                if cp > 0 and cp not in seen:
                    stack.append(cp)
    return sorted(seen)

def handle_req(req):
    mode = req.get("mode", "tree")
    roots = [int(x) for x in req.get("pids", [])]
    if mode == "pidpath":
        out = {}
        for pid in roots:
            n = libproc.proc_pidpath(pid, path_buf, len(path_buf))
            out[str(pid)] = path_buf.value.decode("utf-8", "replace") if n > 0 else None
        return out
    pids = collect_tree(roots)
    phys = 0
    res = 0
    user_ms = 0.0
    sys_ms = 0.0
    ok = 0
    missed = 0
    for pid in pids:
        info = RusageInfoV4()
        if libsys.proc_pid_rusage(pid, 4, ctypes.byref(info)) == 0:
            phys += info.ri_phys_footprint
            res += info.ri_resident_size
            user_ms += (info.ri_user_time + info.ri_child_user_time) * scale_ms
            sys_ms += (info.ri_system_time + info.ri_child_system_time) * scale_ms
            ok += 1
        else:
            missed += 1
    return {
        "pids": pids,
        "phys_bytes": phys,
        "res_bytes": res,
        "user_ms": user_ms,
        "sys_ms": sys_ms,
        "ok": ok,
        "missed": missed,
    }

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        resp = handle_req(json.loads(line))
    except Exception as e:
        resp = {"error": str(e), "ok": 0, "missed": 1, "pids": []}
    sys.stdout.write(json.dumps(resp) + "\\n")
    sys.stdout.flush()
`;

let darwinWorker = null;
function getDarwinWorker() {
  if (darwinWorker && darwinWorker.proc.exitCode === null) return darwinWorker;
  const proc = spawn('python3', ['-u', '-c', DARWIN_PROC_PROBE_PY], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  proc.unref();
  let buf = '';
  const pending = [];
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      const cb = pending.shift();
      if (cb) {
        try { cb.resolve(JSON.parse(line)); } catch (e) { cb.reject(e); }
      }
    }
  });
  proc.on('exit', () => {
    while (pending.length) pending.shift().reject(new Error('darwin rusage worker exited'));
    darwinWorker = null;
  });
  process.once('exit', () => { try { proc.kill('SIGKILL'); } catch {} });
  darwinWorker = {
    proc,
    query: (req) => new Promise((resolveReq, rejectReq) => {
      pending.push({ resolve: resolveReq, reject: rejectReq });
      proc.stdin.write(JSON.stringify(req) + '\n');
    }),
  };
  return darwinWorker;
}

function sysctlSafe(key) {
  try { return execFileSync('sysctl', ['-n', key], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch { return null; }
}

function captureHostTelemetry() {
  if (IS_DARWIN) {
    return {
      capturedAt: new Date().toISOString(),
      platform: platform(),
      arch: arch(),
      kernel: release(),
      hwModel: sysctlSafe('hw.model'),
      cpuModel: sysctlSafe('machdep.cpu.brand_string') || cpus()[0]?.model || arch(),
      vcpus: availableParallelism(),
      totalRamBytes: totalmem(),
      pageSizeBytes: Number(sysctlSafe('hw.pagesize') || 16384),
      clkTck: getClkTck(),
      loadavg: sysctlSafe('vm.loadavg'),
      swapUsage: sysctlSafe('vm.swapusage'),
      memoryMetric: 'phys_footprint',
    };
  }
  return {
    capturedAt: new Date().toISOString(),
    platform: platform(),
    arch: arch(),
    kernel: release(),
    cpuModel: cpus()[0]?.model || arch(),
    vcpus: availableParallelism(),
    totalRamBytes: totalmem(),
    clkTck: getClkTck(),
    loadavg: readTextSafe('/proc/loadavg'),
    cpuPressure: readTextSafe('/proc/pressure/cpu'),
    memPressure: readTextSafe('/proc/pressure/memory'),
    ioPressure: readTextSafe('/proc/pressure/io'),
    swaps: readTextSafe('/proc/swaps'),
    memoryMetric: 'pss',
  };
}

async function sampleTreeMemStrict(rootPids) {
  if (IS_DARWIN) {
    const r = await getDarwinWorker().query({ mode: 'tree', pids: rootPids });
    const pids = r.pids || [];
    return {
      pids,
      processes: pids.length,
      okCount: r.ok || 0,
      missedCount: r.missed || 0,
      pss_mib: null,
      phys_footprint_mib: r.ok > 0 ? r.phys_bytes / (1024 * 1024) : null,
      rss_mib: r.ok > 0 ? r.res_bytes / (1024 * 1024) : null,
      fds: null,
      threads: null,
    };
  }
  const pids = [...collectTreePids(rootPids)];
  let pssKib = 0;
  let rssKib = 0;
  let okCount = 0;
  let missedCount = 0;
  let totalFds = 0;
  let totalThreads = 0;
  let fdOk = true;
  let thrOk = true;

  for (const pid of pids) {
    try {
      const s = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      const mp = s.match(/^Pss:\s+(\d+)/m);
      const mr = s.match(/^Rss:\s+(\d+)/m);
      if (mp && mr) {
        pssKib += Number(mp[1]);
        rssKib += Number(mr[1]);
        okCount++;
      } else {
        missedCount++;
      }
    } catch {
      missedCount++;
    }
    try {
      totalFds += readdirSync(`/proc/${pid}/fd`).length;
    } catch {
      fdOk = false;
    }
    try {
      const st = readFileSync(`/proc/${pid}/status`, 'utf8');
      const mt = st.match(/^Threads:\s+(\d+)/m);
      if (mt) totalThreads += Number(mt[1]);
      else thrOk = false;
    } catch {
      thrOk = false;
    }
  }

  return {
    pids,
    processes: pids.length,
    okCount,
    missedCount,
    pss_mib: okCount > 0 ? pssKib / 1024 : null,
    phys_footprint_mib: null,
    rss_mib: okCount > 0 ? rssKib / 1024 : null,
    fds: okCount > 0 && fdOk ? totalFds : null,
    threads: okCount > 0 && thrOk ? totalThreads : null,
  };
}

/**
 * Full-precision process-tree CPU sampler.
 * Linux uses /proc/<pid>/stat; Darwin uses proc_pid_rusage(RUSAGE_INFO_V4) user+sys time.
 * Returns null if counters cannot be read (NEVER coerces missing counters to 0!).
 */
async function sampleTreeCpuStrict(rootPids) {
  if (IS_DARWIN) {
    const r = await getDarwinWorker().query({ mode: 'tree', pids: rootPids });
    if (!r.ok) return { ok: false, missedCount: r.missed || 0, total_ms: null, user_ms: null, sys_ms: null };
    return {
      ok: true,
      okCount: r.ok,
      missedCount: r.missed || 0,
      user_ms: r.user_ms,
      sys_ms: r.sys_ms,
      total_ms: r.user_ms + r.sys_ms,
    };
  }
  const pids = [...collectTreePids(rootPids)];
  const hz = getClkTck();
  let userTicks = 0;
  let sysTicks = 0;
  let okCount = 0;
  let missedCount = 0;

  for (const pid of pids) {
    try {
      const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const closeParen = raw.lastIndexOf(')');
      if (closeParen < 0) { missedCount++; continue; }
      const fields = raw.slice(closeParen + 2).trim().split(/\s+/);
      const utime = Number(fields[11]);
      const stime = Number(fields[12]);
      const cutime = Number(fields[13]);
      const cstime = Number(fields[14]);
      if (!Number.isFinite(utime) || !Number.isFinite(stime)) { missedCount++; continue; }
      userTicks += utime + (Number.isFinite(cutime) ? cutime : 0);
      sysTicks += stime + (Number.isFinite(cstime) ? cstime : 0);
      okCount++;
    } catch {
      missedCount++;
    }
  }
  if (okCount === 0) return { ok: false, missedCount, total_ms: null, user_ms: null, sys_ms: null };
  const msPerTick = 1000 / hz;
  return {
    ok: true,
    okCount,
    missedCount,
    user_ms: userTicks * msPerTick,
    sys_ms: sysTicks * msPerTick,
    total_ms: (userTicks + sysTicks) * msPerTick,
  };
}

async function verifyChildIdentities(handle, expectedMarrowReal, expectedMarrowdReal) {
  const verified = [];
  let darwinMap = null;
  if (IS_DARWIN) {
    darwinMap = await getDarwinWorker().query({ mode: 'pidpath', pids: handle.rootPids });
  }
  for (let i = 0; i < handle.rootPids.length; i++) {
    const pid = handle.rootPids[i];
    const rawExe = IS_DARWIN ? darwinMap[String(pid)] : `/proc/${pid}/exe`;
    if (!rawExe) {
      throw new Error(`Child identity violation for ${handle.engine} pid=${pid}: could not resolve executable path`);
    }
    const actualExe = realpathSync(rawExe);
    const expected = i === 0 ? expectedMarrowdReal : expectedMarrowReal;
    if (actualExe !== expected) {
      throw new Error(
        `Child identity violation for ${handle.engine} pid=${pid}: expected ${expected}, actual ${actualExe}`
      );
    }
    verified.push({ pid, exe: actualExe });
  }
  return verified;
}

/**
 * Executes a single fresh-process trial for (workload, mode, concurrency, waves).
 * Runs 1 unmeasured warmup wave, then measures the batch while concurrently sampling
 * full process-tree PSS/RSS at fixed `cadenceMs` (recording missed samples & process churn).
 */
async function runFreshTrial({
  marrowBin,
  marrowdBin,
  mode,
  task,
  concurrency,
  waves,
  cadenceMs,
  baseUrl,
  trialTag,
}) {
  const bins = {
    marrow: resolve(marrowBin),
    marrowd: resolve(marrowdBin),
    lightpanda: '/usr/local/bin/lightpanda',
    chromium: '/usr/local/bin/chrome-headless-shell',
  };
  const expectedMarrowReal = realpathSync(bins.marrow);
  const expectedMarrowdReal = realpathSync(bins.marrowd);

  const handle = await launchEngine(mode, concurrency, bins);
  try {
    const childIdentity = await verifyChildIdentities(handle, expectedMarrowReal, expectedMarrowdReal);
    const startupMs = handle.bootMs;
    const idleMem = await sampleTreeMemStrict([handle.rootPids[0]]);
    const initialTreePids = new Set((await sampleTreeMemStrict(handle.rootPids)).pids);

    // 2-wave unmeasured warmup (stabilizes CPU clocks & JIT; errors still tracked!)
    const warmupErrors = [];
    for (let ww = 0; ww < 2; ww++) {
      await Promise.all(handle.agents.map(async (a, i) => {
        try {
          await runScenario(a, task, baseUrl, `warm-${trialTag}-w${ww}-${i}`);
        } catch (e) {
          warmupErrors.push(String(e.message || e).slice(0, 200));
        }
      }));
    }

    const preBatchMem = await sampleTreeMemStrict(handle.rootPids);
    const cpuBefore = await sampleTreeCpuStrict(handle.rootPids);

    // Start matched in-workload cadence-sampled PSS/phys_footprint/RSS series (non-overlapping async loop)
    const inWorkloadSamples = [];
    const seenPids = new Set(initialTreePids);
    let samplesAttempted = 0;
    let samplesOk = 0;
    let missedSamples = 0;
    let minProcs = Infinity;
    let maxProcs = 0;
    let samplingActive = true;
    let sampleTimer = null;
    let sampleInFlight = Promise.resolve();

    const takeSample = async () => {
      samplesAttempted++;
      const m = await sampleTreeMemStrict(handle.rootPids);
      for (const pid of m.pids) seenPids.add(pid);
      if (m.processes < minProcs) minProcs = m.processes;
      if (m.processes > maxProcs) maxProcs = m.processes;
      const primaryMem = IS_DARWIN ? m.phys_footprint_mib : m.pss_mib;
      if (primaryMem !== null && m.missedCount === 0) {
        samplesOk++;
        inWorkloadSamples.push({
          pss_mib: m.pss_mib,
          phys_footprint_mib: m.phys_footprint_mib,
          rss_mib: m.rss_mib,
          processes: m.processes,
        });
      } else {
        missedSamples++;
        if (primaryMem !== null) {
          inWorkloadSamples.push({
            pss_mib: m.pss_mib,
            phys_footprint_mib: m.phys_footprint_mib,
            rss_mib: m.rss_mib,
            processes: m.processes,
            partial: true,
          });
        }
      }
    };

    const scheduleNextSample = () => {
      if (!samplingActive) return;
      sampleTimer = setTimeout(() => {
        if (!samplingActive) return;
        sampleInFlight = takeSample().finally(scheduleNextSample);
      }, cadenceMs);
    };

    await takeSample();
    scheduleNextSample();

    const tStart = performance.now();
    const perAgent = await Promise.all(handle.agents.map(async (a, i) => {
      const rows = [];
      for (let w = 0; w < waves; w++) {
        const t0 = performance.now();
        let error = null;
        let outBytes = 0;
        try {
          const got = await runScenario(a, task, baseUrl, `${trialTag}-c${i}-w${w}`);
          outBytes = Buffer.byteLength(JSON.stringify(got), 'utf8');
        } catch (e) {
          error = String(e.message || e).slice(0, 240);
        }
        rows.push({ ms: performance.now() - t0, outBytes, error });
      }
      return rows;
    }));
    const elapsedMs = performance.now() - tStart;

    samplingActive = false;
    if (sampleTimer) clearTimeout(sampleTimer);
    await sampleInFlight;
    await takeSample();

    const cpuAfter = await sampleTreeCpuStrict(handle.rootPids);
    const postBatchMem = await sampleTreeMemStrict(handle.rootPids);

    const flat = perAgent.flat();
    const valid = flat.filter(r => !r.error);
    const latencies = valid.map(r => r.ms);
    const outputBytes = valid.reduce((acc, r) => acc + r.outBytes, 0);
    const firstErr = flat.find(r => r.error)?.error || warmupErrors[0] || null;

    let cpuMsPerTask = null;
    if (cpuBefore.ok && cpuAfter.ok && valid.length > 0 && cpuAfter.total_ms >= cpuBefore.total_ms) {
      cpuMsPerTask = (cpuAfter.total_ms - cpuBefore.total_ms) / valid.length;
    }

    const sampledPssVals = inWorkloadSamples.map(s => s.pss_mib).filter(v => typeof v === 'number');
    const sampledFpVals = inWorkloadSamples.map(s => s.phys_footprint_mib).filter(v => typeof v === 'number');
    const sampledRssVals = inWorkloadSamples.map(s => s.rss_mib).filter(v => typeof v === 'number');
    const sampledMaxPss = sampledPssVals.length > 0 ? Math.max(...sampledPssVals) : null;
    const sampledMaxFp = sampledFpVals.length > 0 ? Math.max(...sampledFpVals) : null;
    const sampledMaxRss = sampledRssVals.length > 0 ? Math.max(...sampledRssVals) : null;
    const sampledP95Pss = sampledPssVals.length > 0 ? pct(sampledPssVals, 0.95) : null;
    const sampledP95Fp = sampledFpVals.length > 0 ? pct(sampledFpVals, 0.95) : null;

    const processChurn = Math.max(0, seenPids.size - initialTreePids.size);
    const leakDeltaPssMib =
      postBatchMem.pss_mib !== null && preBatchMem.pss_mib !== null
        ? postBatchMem.pss_mib - preBatchMem.pss_mib
        : null;
    const leakDeltaFpMib =
      postBatchMem.phys_footprint_mib !== null && preBatchMem.phys_footprint_mib !== null
        ? postBatchMem.phys_footprint_mib - preBatchMem.phys_footprint_mib
        : null;
    const leakFdDelta =
      postBatchMem.fds !== null && preBatchMem.fds !== null
        ? postBatchMem.fds - preBatchMem.fds
        : null;

    return {
      ok: firstErr === null && valid.length === concurrency * waves,
      error: firstErr,
      warmupErrorCount: warmupErrors.length,
      attempted: flat.length,
      verified: valid.length,
      elapsed_ms: elapsedMs,
      childIdentityCount: childIdentity.length,
      metrics: {
        throughput_per_s: valid.length > 0 ? (valid.length * 1000) / Math.max(0.001, elapsedMs) : null,
        p50_ms: latencies.length > 0 ? pct(latencies, 0.5) : null,
        p95_ms: latencies.length > 0 ? pct(latencies, 0.95) : null,
        p99_ms: latencies.length > 0 ? pct(latencies, 0.99) : null,
        cpu_ms_per_task: cpuMsPerTask,
        pss_mib: postBatchMem.pss_mib,
        phys_footprint_mib: postBatchMem.phys_footprint_mib,
        rss_mib: postBatchMem.rss_mib,
        sampled_max_pss_mib: sampledMaxPss,
        sampled_max_phys_footprint_mib: sampledMaxFp,
        sampled_max_rss_mib: sampledMaxRss,
        startup_ms: startupMs,
        idle_pss_mib: idleMem.pss_mib,
        idle_phys_footprint_mib: idleMem.phys_footprint_mib,
        output_bytes: outputBytes > 0 ? outputBytes : null,
      },
      memorySeries: {
        postBatch: {
          pss_mib: postBatchMem.pss_mib,
          phys_footprint_mib: postBatchMem.phys_footprint_mib,
          rss_mib: postBatchMem.rss_mib,
          processes: postBatchMem.processes,
          fds: postBatchMem.fds,
          threads: postBatchMem.threads,
          missedCounters: postBatchMem.missedCount,
        },
        inWorkloadSampled: {
          note: 'Sampled maximum at fixed cadence — never an exact continuous peak.',
          cadence_ms: cadenceMs,
          samples_attempted: samplesAttempted,
          samples_ok: samplesOk,
          missed_samples: missedSamples,
          process_churn: processChurn,
          min_procs: Number.isFinite(minProcs) ? minProcs : null,
          max_procs: maxProcs || null,
          sampled_max_pss_mib: sampledMaxPss,
          sampled_p95_pss_mib: sampledP95Pss,
          sampled_max_phys_footprint_mib: sampledMaxFp,
          sampled_p95_phys_footprint_mib: sampledP95Fp,
          sampled_max_rss_mib: sampledMaxRss,
        },
        leakCheck: {
          preBatchPssMib: preBatchMem.pss_mib,
          postBatchPssMib: postBatchMem.pss_mib,
          deltaPssMib: leakDeltaPssMib,
          preBatchPhysFootprintMib: preBatchMem.phys_footprint_mib,
          postBatchPhysFootprintMib: postBatchMem.phys_footprint_mib,
          deltaPhysFootprintMib: leakDeltaFpMib,
          fdDelta: leakFdDelta,
        },
      },
    };
  } finally {
    await handle.stop();
  }
}

function runBootCloneTrial(bootBin) {
  const out = execFileSync(resolve(bootBin), [], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
  const stderr = '';
  const combined = `${out}\n${stderr}`;
  return combined;
}

function measureBootCloneUs(bootBin) {
  try {
    const res = execFileSync('bash', ['-lc', `"${resolve(bootBin)}" 2>&1`], { encoding: 'utf8', timeout: 30000 });
    const line = res.trim().split('\n').reverse().find(l => l.trim().startsWith('{'));
    if (!line) return null;
    const j = JSON.parse(line);
    const v = Number(j?.us?.snap_clone);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function defaultWavesFor(task, concurrency) {
  if (concurrency === 1) {
    if (task === 'read') return 100;
    if (task === 'cart') return 50;
    if (task === 'state') return 40;
    if (task === 'react') return 16;
  }
  // ~0.7-1.0s batches at N=50 give smooth p95/p99 tails and ~30-50 in-workload PSS samples!
  if (task === 'read') return 64;  // 3200 tasks (~600 ms)
  if (task === 'cart') return 32;  // 1600 tasks (~600 ms)
  if (task === 'state') return 32; // 1600 tasks (~600 ms)
  if (task === 'react') return 12; // 600 tasks (~1050 ms -> ~50 PSS samples @ 20 ms)
  return 12;
}

function buildManifest(opts, fixtureHashes) {
  const workloads = [];
  for (const task of opts.tasks) {
    for (const mode of opts.modes) {
      const waves = opts.wavesOverride[task] ?? defaultWavesFor(task, opts.concurrency);
      workloads.push({
        id: `${task}_${opts.concurrency}_${mode.replace('marrow-', '')}`,
        task,
        mode,
        concurrency: opts.concurrency,
        waves,
        expectedVerifiedPerTrial: opts.concurrency * waves,
      });
    }
  }
  const protectedMetrics = opts.protectedMetrics;
  const ceilings = {};
  for (const m of protectedMetrics) {
    ceilings[m] = opts.ceilingsOverride[m] ?? DEFAULT_CEILINGS[m] ?? 0.02;
  }

  const core = {
    schemaVersion: 'marrow.verify.ab_manifest.v1',
    frozenAt: new Date().toISOString(),
    seed: opts.seed,
    bootstrapReplicates: opts.replicates,
    aaPairs: opts.aaPairs,
    abPairs: opts.abPairs,
    cadenceMs: opts.cadenceMs,
    warmupWaves: 2,
    freshProcessPerTrial: true,
    orderBalancing: 'equal_AB_BA_seeded_shuffle',
    primaryClaim: opts.primaryClaim,
    multipleClaimPolicy: 'single_predeclared_primary_metric_only',
    protectedMetrics,
    ceilings,
    hardLimits: {
      react_50_pss_mib_max: 250,
      stretch_goal_react_50_throughput_min: 1000,
      stretch_goal_react_50_pss_mib_max: 200,
    },
    workloads,
    fixturesSha256: fixtureHashes,
    harnessSha256: sha256(readFileSync(new URL(import.meta.url))),
  };
  return {
    ...core,
    manifestHash: sha256Json(core),
  };
}

function parseArgs(argv) {
  const opts = {
    phase: 'all', // manifest | aa | ab | all
    manifestPath: null,
    aaPath: null,
    outPath: null,
    baseMarrow: null,
    baseMarrowd: null,
    candMarrow: null,
    candMarrowd: null,
    baseBoot: null,
    candBoot: null,
    tasks: ['read', 'cart', 'state', 'react'],
    modes: ['marrow-cdp', 'marrow-mcp'],
    concurrency: 50,
    aaPairs: 12,
    abPairs: 24,
    cadenceMs: 20,
    seed: 20260603,
    replicates: 10000,
    primaryClaim: 'none',
    protectedMetrics: IS_DARWIN
      ? [
        'throughput_per_s',
        'p50_ms',
        'p95_ms',
        'p99_ms',
        'cpu_ms_per_task',
        'phys_footprint_mib',
        'sampled_max_phys_footprint_mib',
        'idle_phys_footprint_mib',
      ]
      : [
        'throughput_per_s',
        'p50_ms',
        'p95_ms',
        'p99_ms',
        'cpu_ms_per_task',
        'pss_mib',
        'sampled_max_pss_mib',
        'idle_pss_mib',
      ],
    wavesOverride: {},
    ceilingsOverride: {},
    allowSameBinary: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--phase') opts.phase = argv[++i];
    else if (a === '--manifest') opts.manifestPath = resolve(argv[++i]);
    else if (a === '--aa-file') opts.aaPath = resolve(argv[++i]);
    else if (a === '--out') opts.outPath = resolve(argv[++i]);
    else if (a === '--base-marrow') opts.baseMarrow = resolve(argv[++i]);
    else if (a === '--base-marrowd') opts.baseMarrowd = resolve(argv[++i]);
    else if (a === '--cand-marrow') opts.candMarrow = resolve(argv[++i]);
    else if (a === '--cand-marrowd') opts.candMarrowd = resolve(argv[++i]);
    else if (a === '--base-boot') opts.baseBoot = resolve(argv[++i]);
    else if (a === '--cand-boot') opts.candBoot = resolve(argv[++i]);
    else if (a === '--tasks') opts.tasks = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--modes') opts.modes = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--concurrency') opts.concurrency = Number(argv[++i]);
    else if (a === '--aa-pairs') opts.aaPairs = Number(argv[++i]);
    else if (a === '--ab-pairs') opts.abPairs = Number(argv[++i]);
    else if (a === '--cadence-ms') opts.cadenceMs = Number(argv[++i]);
    else if (a === '--seed') opts.seed = Number(argv[++i]);
    else if (a === '--replicates') opts.replicates = Number(argv[++i]);
    else if (a === '--primary-claim') opts.primaryClaim = argv[++i];
    else if (a === '--protected-metrics') opts.protectedMetrics = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--waves-json') opts.wavesOverride = JSON.parse(argv[++i]);
    else if (a === '--allow-same-binary') opts.allowSameBinary = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

async function executePairedBlock({
  manifest,
  phaseLabel,
  pairCount,
  seedOffset,
  aBins,
  bBins,
  server,
}) {
  const resultsByWorkload = {};
  for (let wIdx = 0; wIdx < manifest.workloads.length; wIdx++) {
    const wl = manifest.workloads[wIdx];
    const sched = makeBalancedSchedule(pairCount, manifest.seed + seedOffset + wIdx * 97);
    const pairs = [];
    console.error(`[ab_bench:${phaseLabel}] Running ${wl.id} (${pairCount} balanced pairs, N=${wl.concurrency}, waves=${wl.waves})...`);

    for (let pIdx = 0; pIdx < sched.length; pIdx++) {
      const order = sched[pIdx];
      let resA;
      let resB;
      if (order === 'AB') {
        resA = await runFreshTrial({
          marrowBin: aBins.marrow, marrowdBin: aBins.marrowd,
          mode: wl.mode, task: wl.task, concurrency: wl.concurrency, waves: wl.waves,
          cadenceMs: manifest.cadenceMs, baseUrl: server.baseUrl, trialTag: `${phaseLabel}-${wl.id}-p${pIdx}-A`,
        });
        resB = await runFreshTrial({
          marrowBin: bBins.marrow, marrowdBin: bBins.marrowd,
          mode: wl.mode, task: wl.task, concurrency: wl.concurrency, waves: wl.waves,
          cadenceMs: manifest.cadenceMs, baseUrl: server.baseUrl, trialTag: `${phaseLabel}-${wl.id}-p${pIdx}-B`,
        });
      } else {
        resB = await runFreshTrial({
          marrowBin: bBins.marrow, marrowdBin: bBins.marrowd,
          mode: wl.mode, task: wl.task, concurrency: wl.concurrency, waves: wl.waves,
          cadenceMs: manifest.cadenceMs, baseUrl: server.baseUrl, trialTag: `${phaseLabel}-${wl.id}-p${pIdx}-B`,
        });
        resA = await runFreshTrial({
          marrowBin: aBins.marrow, marrowdBin: aBins.marrowd,
          mode: wl.mode, task: wl.task, concurrency: wl.concurrency, waves: wl.waves,
          cadenceMs: manifest.cadenceMs, baseUrl: server.baseUrl, trialTag: `${phaseLabel}-${wl.id}-p${pIdx}-A`,
        });
      }
      pairs.push({ pairIndex: pIdx, order, base: resA, cand: resB });
      const memLbl = IS_DARWIN ? 'fp' : 'pss';
      const memA = IS_DARWIN ? resA.metrics.phys_footprint_mib : resA.metrics.pss_mib;
      const smaxA = IS_DARWIN ? resA.metrics.sampled_max_phys_footprint_mib : resA.metrics.sampled_max_pss_mib;
      const memB = IS_DARWIN ? resB.metrics.phys_footprint_mib : resB.metrics.pss_mib;
      const smaxB = IS_DARWIN ? resB.metrics.sampled_max_phys_footprint_mib : resB.metrics.sampled_max_pss_mib;
      console.error(
        `  [${wl.id}] pair ${String(pIdx + 1).padStart(2)}/${pairCount} (${order}) ` +
        `A: ${resA.verified}/${resA.attempted} ${resA.metrics.throughput_per_s?.toFixed(1) ?? 'NA'}/s ${memLbl}=${memA?.toFixed(1) ?? 'NA'}MiB (smax=${smaxA?.toFixed(1) ?? 'NA'}) | ` +
        `B: ${resB.verified}/${resB.attempted} ${resB.metrics.throughput_per_s?.toFixed(1) ?? 'NA'}/s ${memLbl}=${memB?.toFixed(1) ?? 'NA'}MiB (smax=${smaxB?.toFixed(1) ?? 'NA'})`
      );
    }

    // Aggregate per-metric stats
    const metricStats = {};
    for (const metric of manifest.protectedMetrics) {
      const dir = METRIC_DIRECTIONS[metric] || 'lower_is_better';
      metricStats[metric] = analyzePairedMetric(
        pairs.map(p => ({ order: p.order, base: p.base.metrics[metric], cand: p.cand.metrics[metric] })),
        dir,
        { seed: manifest.seed + seedOffset + wIdx * 1009 + metric.length * 13, replicates: manifest.bootstrapReplicates }
      );
    }

    const baseVerifiedTotal = pairs.reduce((a, p) => a + p.base.verified, 0);
    const candVerifiedTotal = pairs.reduce((a, p) => a + p.cand.verified, 0);
    const expectedTotal = pairCount * wl.expectedVerifiedPerTrial;
    const baseMeanTp = sampleMean(pairs.map(p => p.base.metrics.throughput_per_s).filter(Number.isFinite));
    const candMeanTp = sampleMean(pairs.map(p => p.cand.metrics.throughput_per_s).filter(Number.isFinite));
    const baseMeanPss = sampleMean(pairs.map(p => p.base.metrics.pss_mib).filter(Number.isFinite));
    const candMeanPss = sampleMean(pairs.map(p => p.cand.metrics.pss_mib).filter(Number.isFinite));
    const candMaxSampledPss = Math.max(
      ...pairs.map(p => p.cand.metrics.sampled_max_pss_mib).filter(Number.isFinite),
      -Infinity
    );
    const baseMeanFp = sampleMean(pairs.map(p => p.base.metrics.phys_footprint_mib).filter(Number.isFinite));
    const candMeanFp = sampleMean(pairs.map(p => p.cand.metrics.phys_footprint_mib).filter(Number.isFinite));
    const candMaxSampledFp = Math.max(
      ...pairs.map(p => p.cand.metrics.sampled_max_phys_footprint_mib).filter(Number.isFinite),
      -Infinity
    );

    resultsByWorkload[wl.id] = {
      workload: wl,
      pairCount,
      expectedVerifiedTotal: expectedTotal,
      baseVerifiedTotal,
      candVerifiedTotal,
      allPairsOk: pairs.every(p => p.base.ok && p.cand.ok),
      summaryMeans: {
        baseThroughputPerS: baseMeanTp,
        candThroughputPerS: candMeanTp,
        basePssMib: baseMeanPss,
        candPssMib: candMeanPss,
        candMaxSampledPssMib: Number.isFinite(candMaxSampledPss) ? candMaxSampledPss : null,
        basePhysFootprintMib: baseMeanFp,
        candPhysFootprintMib: candMeanFp,
        candMaxSampledPhysFootprintMib: Number.isFinite(candMaxSampledFp) ? candMaxSampledFp : null,
      },
      metrics: metricStats,
      rawPairs: pairs,
    };
  }
  return resultsByWorkload;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const server = await startFixtureServer();
  try {
    // 1. Freeze or load manifest BEFORE viewing candidate results
    let manifest;
    if (opts.manifestPath && existsSync(opts.manifestPath) && opts.phase !== 'manifest') {
      manifest = JSON.parse(readFileSync(opts.manifestPath, 'utf8'));
      const { manifestHash, ...core } = manifest;
      const recomputed = sha256Json(core);
      if (manifestHash !== recomputed) {
        throw new Error(`Manifest hash mismatch: recorded=${manifestHash}, recomputed=${recomputed}`);
      }
      if (JSON.stringify(manifest.fixturesSha256) !== JSON.stringify(server.hashes)) {
        throw new Error('Fixture hashes changed since manifest was frozen!');
      }
    } else {
      manifest = buildManifest(opts, server.hashes);
      if (opts.manifestPath) {
        mkdirSync(dirname(opts.manifestPath), { recursive: true });
        writeFileSync(opts.manifestPath, JSON.stringify(manifest, null, 2) + '\n');
      }
    }

    if (opts.phase === 'manifest') {
      console.log(JSON.stringify({ phase: 'manifest', manifestHash: manifest.manifestHash, manifestPath: opts.manifestPath }, null, 2));
      return;
    }

    if (!opts.baseMarrow || !opts.baseMarrowd || !existsSync(opts.baseMarrow) || !existsSync(opts.baseMarrowd)) {
      console.error('BLOCKED: --base-marrow and --base-marrowd must exist');
      process.exit(3);
    }
    const baseBins = {
      marrow: opts.baseMarrow,
      marrowd: opts.baseMarrowd,
      marrowSha256: sha256File(opts.baseMarrow),
      marrowdSha256: sha256File(opts.baseMarrowd),
    };

    // 2. A/A Calibration phase (or load pre-locked A/A calibration)
    let aaReport = null;
    if (opts.phase === 'aa' || (opts.phase === 'all' && !(opts.aaPath && existsSync(opts.aaPath)))) {
      const hostStart = captureHostTelemetry();
      const aaWorkloads = await executePairedBlock({
        manifest,
        phaseLabel: 'AA',
        pairCount: manifest.aaPairs,
        seedOffset: 10000,
        aBins: baseBins,
        bBins: baseBins,
        server,
      });
      const hostEnd = captureHostTelemetry();

      const calibrations = {};
      let allCalibrated = true;
      for (const [wid, wres] of Object.entries(aaWorkloads)) {
        calibrations[wid] = {};
        for (const m of manifest.protectedMetrics) {
          const cal = calibrateFromAA(wres.metrics[m], manifest.ceilings[m], manifest.abPairs);
          calibrations[wid][m] = cal;
          if (!cal.calibrated) allCalibrated = false;
        }
      }

      aaReport = {
        schemaVersion: 'marrow.verify.aa_calibration.v1',
        timestamp: new Date().toISOString(),
        manifestHash: manifest.manifestHash,
        seed: manifest.seed,
        aaPairs: manifest.aaPairs,
        abPairsPlanned: manifest.abPairs,
        baseBinaries: baseBins,
        hostStart,
        hostEnd,
        allCalibrated,
        calibrations,
        workloads: aaWorkloads,
      };
      const aaOut = opts.aaPath || (opts.phase === 'aa' ? opts.outPath : null);
      if (aaOut) {
        mkdirSync(dirname(aaOut), { recursive: true });
        writeFileSync(aaOut, JSON.stringify(aaReport, null, 2) + '\n');
      }
      if (opts.phase === 'aa') {
        console.log(JSON.stringify({
          phase: 'aa',
          manifestHash: manifest.manifestHash,
          allCalibrated,
          calibrations: Object.fromEntries(
            Object.entries(calibrations).map(([w, ms]) => [
              w,
              Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, {
                calibrated: v.calibrated,
                aaEmpirical95Pct: v.aaEmpirical95 !== null ? +(v.aaEmpirical95 * 100).toFixed(3) : null,
                lockedBoundPct: v.lockedBound !== null ? +(v.lockedBound * 100).toFixed(3) : null,
                ceilingPct: +(v.ceiling * 100).toFixed(2),
                reason: v.reason,
              }])),
            ])
          ),
        }, null, 2));
        process.exit(allCalibrated ? 0 : 2);
      }
    } else if (opts.aaPath && existsSync(opts.aaPath)) {
      aaReport = JSON.parse(readFileSync(opts.aaPath, 'utf8'));
      if (aaReport.manifestHash !== manifest.manifestHash) {
        throw new Error(`A/A calibration manifestHash (${aaReport.manifestHash}) != active manifestHash (${manifest.manifestHash})`);
      }
    } else {
      console.error('BLOCKED: --phase ab requires --aa-file <locked-aa-calibration.json>');
      process.exit(3);
    }

    // 3. A/B Validation phase
    if (!opts.candMarrow || !opts.candMarrowd || !existsSync(opts.candMarrow) || !existsSync(opts.candMarrowd)) {
      console.error('BLOCKED: --cand-marrow and --cand-marrowd must exist');
      process.exit(3);
    }
    if (!opts.allowSameBinary && resolve(opts.baseMarrowd) === resolve(opts.candMarrowd)) {
      console.error('FAIL: base and candidate marrowd point to the exact same path (refusing silent self-comparison)');
      process.exit(1);
    }
    const candBins = {
      marrow: opts.candMarrow,
      marrowd: opts.candMarrowd,
      marrowSha256: sha256File(opts.candMarrow),
      marrowdSha256: sha256File(opts.candMarrowd),
    };

    const hostStart = captureHostTelemetry();
    const abWorkloads = await executePairedBlock({
      manifest,
      phaseLabel: 'AB',
      pairCount: manifest.abPairs,
      seedOffset: 50000,
      aBins: baseBins,
      bBins: candBins,
      server,
    });

    // Optional paired BootSnap clone_us check if both --base-boot and --cand-boot provided
    let bootCloneComparison = null;
    if (opts.baseBoot && opts.candBoot && existsSync(opts.baseBoot) && existsSync(opts.candBoot)) {
      const sched = makeBalancedSchedule(Math.min(12, manifest.abPairs), manifest.seed + 90001);
      const clonePairs = [];
      for (const order of sched) {
        let baseUs;
        let candUs;
        if (order === 'AB') {
          baseUs = measureBootCloneUs(opts.baseBoot);
          candUs = measureBootCloneUs(opts.candBoot);
        } else {
          candUs = measureBootCloneUs(opts.candBoot);
          baseUs = measureBootCloneUs(opts.baseBoot);
        }
        clonePairs.push({ order, base: baseUs, cand: candUs });
      }
      bootCloneComparison = {
        baseBootSha256: sha256File(opts.baseBoot),
        candBootSha256: sha256File(opts.candBoot),
        analysis: analyzePairedMetric(clonePairs, 'lower_is_better', { seed: manifest.seed + 90002, replicates: manifest.bootstrapReplicates }),
        rawPairs: clonePairs,
      };
    }

    const hostEnd = captureHostTelemetry();

    // Evaluate acceptance strictly against A/A-locked bounds & hard limits!
    const metricEntries = [];
    const hardViolations = [];
    const stretchGoals = {};

    for (const [wid, wres] of Object.entries(abWorkloads)) {
      if (wres.candVerifiedTotal < wres.expectedVerifiedTotal) {
        hardViolations.push({
          code: 'fabricated_speedup_skipped_work',
          detail: `Workload ${wid} candidate verified ${wres.candVerifiedTotal}/${wres.expectedVerifiedTotal}`,
        });
      }
      if (wres.baseVerifiedTotal < wres.expectedVerifiedTotal) {
        hardViolations.push({
          code: 'base_incomplete_verification',
          detail: `Workload ${wid} base verified ${wres.baseVerifiedTotal}/${wres.expectedVerifiedTotal}`,
        });
      }
      if (wres.workload.task === 'react' && wres.workload.concurrency === 50) {
        const pss = wres.summaryMeans.candPssMib;
        const smax = wres.summaryMeans.candMaxSampledPssMib;
        const tp = wres.summaryMeans.candThroughputPerS;
        if (pss !== null && pss >= manifest.hardLimits.react_50_pss_mib_max) {
          hardViolations.push({
            code: 'react_pss_hard_limit_exceeded',
            detail: `${wid} post-batch mean PSS ${pss.toFixed(2)} MiB >= ${manifest.hardLimits.react_50_pss_mib_max} MiB`,
          });
        }
        stretchGoals[wid] = {
          mode: wres.workload.mode,
          meanThroughputPerS: tp,
          meanPostBatchPssMib: pss,
          maxSampledPssMib: smax,
          metThroughputGt1000: tp !== null && tp > 1000,
          metPssLt200: pss !== null && pss < 200 && (smax === null || smax < 200),
          metTogether: tp !== null && tp > 1000 && pss !== null && pss < 200 && (smax === null || smax < 200),
        };
      }
      for (const m of manifest.protectedMetrics) {
        metricEntries.push({
          workload: wid,
          metric: m,
          analysis: wres.metrics[m],
          calibration: aaReport.calibrations?.[wid]?.[m] || { calibrated: false, reason: 'missing_aa_calibration' },
        });
      }
    }

    const decision = evaluateAcceptance(metricEntries, {
      primaryClaim: manifest.primaryClaim,
      hardViolations,
    });

    const fullReport = {
      schemaVersion: 'marrow.verify.ab_report.v1',
      timestamp: new Date().toISOString(),
      manifest,
      baseBinaries: baseBins,
      candBinaries: candBins,
      hostStart,
      hostEnd,
      aaCalibrationSummary: {
        allCalibrated: aaReport.allCalibrated,
        calibrations: aaReport.calibrations,
      },
      workloads: abWorkloads,
      bootCloneComparison,
      stretchGoals,
      decision,
    };

    if (opts.outPath) {
      mkdirSync(dirname(opts.outPath), { recursive: true });
      writeFileSync(opts.outPath, JSON.stringify(fullReport, null, 2) + '\n');
    }

    // Concise machine-readable stdout summary
    const compactWorkloads = {};
    for (const [wid, wres] of Object.entries(abWorkloads)) {
      compactWorkloads[wid] = {
        verified: `${wres.candVerifiedTotal}/${wres.expectedVerifiedTotal}`,
        means: wres.summaryMeans,
        metrics: Object.fromEntries(
          Object.entries(wres.metrics).map(([k, v]) => [k, {
            status: v.status,
            pctChange: v.pctChange !== null ? +v.pctChange.toFixed(3) : null,
            lower95Pct: v.lowerPct !== null ? +v.lowerPct.toFixed(3) : null,
            upper95Pct: v.upperPct !== null ? +v.upperPct.toFixed(3) : null,
            lockedBoundPct: aaReport.calibrations?.[wid]?.[k]?.lockedBound
              ? +(aaReport.calibrations[wid][k].lockedBound * 100).toFixed(3)
              : null,
          }])
        ),
      };
    }

    console.log(JSON.stringify({
      verdict: decision.verdict,
      decision: decision.decision,
      exitCode: decision.exitCode,
      primaryClaim: decision.primaryClaim,
      primaryResult: decision.primaryResult,
      regressions: decision.regressions,
      inconclusiveReasons: decision.inconclusiveReasons,
      hardViolations: decision.hardViolations,
      stretchGoals,
      workloads: compactWorkloads,
    }, null, 2));

    process.exit(decision.exitCode);
  } finally {
    await server.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
