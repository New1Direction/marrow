#!/usr/bin/env node
// Astra 6.3 Overview & Section 7 Positive-Control Historical Fast-Path Check (`tools/verify/positive_control.mjs`).
// Proves that our controlled paired A/B measurement harness detects a known real speedup already present
// on the base engine (`js/ic.blood` Polymorphic Inline Caches) by comparing:
//   - A (isolated test-only slow reference): `verify-base` compiled in an isolated temp copy with
//     `Vm.ensure_ic_slot` returning `NONE` (disables IC fast path; every property load/store runs real slow lookup)
//   - B (historical base fast path): unmodified clean baseline `verify-base/build/marrowd`
//
// EVERY record is explicitly tagged `classification: "historical_positive_control"`,
// `is_new_gain: false`, `claim_eligible: false`. NEVER report this historical difference as a new gain!

import { execFileSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { startFixtureServer } from '../../bench/compare/lib/server.mjs';
import { launchEngine } from '../../bench/compare/lib/engines.mjs';
import { runScenario } from '../../bench/compare/lib/workloads.mjs';
import {
  makeBalancedSchedule,
  analyzePairedMetric,
} from './lib/stats.mjs';

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function buildIsolatedSlowRef(baseDir, lockPath) {
  const work = mkdtempSync(`${tmpdir()}/marrow-posctrl-slowref-`);
  const srcCopy = resolve(work, 'repo');
  mkdirSync(srcCopy, { recursive: true });
  // Copy only source directories needed to compile marrowd cleanly (skip .git, build, node_modules).
  for (const entry of ['package.blood', 'package.lock', 'main.blood', 'cli', 'daemon', 'dom', 'js', 'net', 'vault', 'native', 'bench']) {
    const src = resolve(baseDir, entry);
    if (existsSync(src)) {
      cpSync(src, resolve(srcCopy, entry), { recursive: true });
    }
  }

  // Apply 1-line isolated test-only slow-reference patch in js/ic.blood:
  // disable IC allocation so every property access/store executes the real generic slow lookup!
  const icPath = resolve(srcCopy, 'js/ic.blood');
  const orig = readFileSync(icPath, 'utf8');
  const target = 'priv fn Vm.ensure_ic_slot(mut vm: Vm, code: u64, ic_idx: u64) -> u64 {\n    if vm.h.ic_gen != vm.ic_gen { vm.clear_ics() }';
  const repl = 'priv fn Vm.ensure_ic_slot(mut vm: Vm, code: u64, ic_idx: u64) -> u64 {\n    return NONE.to_u64()\n    if vm.h.ic_gen != vm.ic_gen { vm.clear_ics() }';
  if (!orig.includes(target)) {
    rmSync(work, { recursive: true, force: true });
    throw new Error('Could not locate Vm.ensure_ic_slot in isolated copy of js/ic.blood');
  }
  writeFileSync(icPath, orig.replace(target, repl));

  const outBin = resolve(work, 'marrowd-slowref');
  const buildCmd = `BLOOD_CPU=generic blood build marrow.daemon.main -o "${outBin}"`;
  execFileSync('flock', [lockPath, 'bash', '-lc', `cd "${srcCopy}" && ${buildCmd}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 300000,
  });

  if (!existsSync(outBin)) {
    rmSync(work, { recursive: true, force: true });
    throw new Error('Failed to build isolated slow-ref marrowd binary');
  }
  return { work, outBin, sha256: sha256File(outBin) };
}

async function runSingleTrial(marrowBin, marrowdBin, baseUrl, concurrency, waves, trialTag) {
  const bins = {
    marrow: resolve(marrowBin),
    marrowd: resolve(marrowdBin),
    lightpanda: '/usr/local/bin/lightpanda',
    chromium: '/usr/local/bin/chrome-headless-shell',
  };
  const expectedReal = realpathSync(bins.marrowd);
  const handle = await launchEngine('marrow-cdp', concurrency, bins);
  try {
    // Verify child binary identity strictly via /proc/<pid>/exe
    const exeReal = realpathSync(`/proc/${handle.rootPids[0]}/exe`);
    if (exeReal !== expectedReal) {
      throw new Error(`Child PID ${handle.rootPids[0]} exe mismatch: expected ${expectedReal}, got ${exeReal}`);
    }
    // 1-wave unmeasured warmup
    await Promise.all(handle.agents.map((a, i) => runScenario(a, 'react', baseUrl, `w-${trialTag}-${i}`)));

    // Measured workload: verified React 100-item SPA + JS property-access micro-verification
    const t0 = performance.now();
    let verified = 0;
    const perAgent = await Promise.all(handle.agents.map(async (a, i) => {
      let ok = 0;
      for (let w = 0; w < waves; w++) {
        await runScenario(a, 'react', baseUrl, `${trialTag}-c${i}-w${w}`);
        ok++;
      }
      return ok;
    }));
    const elapsedMs = performance.now() - t0;
    verified = perAgent.reduce((acc, x) => acc + x, 0);
    return {
      verified,
      attempted: concurrency * waves,
      elapsedMs,
      throughputPerS: (verified * 1000) / Math.max(0.001, elapsedMs),
      exeReal,
    };
  } finally {
    await handle.stop();
  }
}

function parseArgs(argv) {
  const opts = {
    baseDir: null,
    pairs: 12,
    concurrency: 10,
    waves: 2,
    seed: 20260701,
    lock: '/tmp/marrow-build.lock',
    out: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base-dir') opts.baseDir = resolve(argv[++i]);
    else if (a === '--pairs') opts.pairs = Number(argv[++i]);
    else if (a === '--concurrency') opts.concurrency = Number(argv[++i]);
    else if (a === '--waves') opts.waves = Number(argv[++i]);
    else if (a === '--seed') opts.seed = Number(argv[++i]);
    else if (a === '--lock') opts.lock = argv[++i];
    else if (a === '--out') opts.out = resolve(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.baseDir) throw new Error('Required: --base-dir <clean-baseline-worktree>');
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const baseMarrow = resolve(opts.baseDir, 'build/marrow');
  const baseMarrowd = resolve(opts.baseDir, 'build/marrowd');
  if (!existsSync(baseMarrow) || !existsSync(baseMarrowd)) {
    console.error(`BLOCKED: missing baseline binaries in ${opts.baseDir}/build/`);
    process.exit(3);
  }

  console.error('[positive_control] Building isolated test-only slow-reference (js/ic.blood PICs disabled)...');
  const slowRef = buildIsolatedSlowRef(opts.baseDir, opts.lock);
  const baseHash = sha256File(baseMarrowd);
  if (slowRef.sha256 === baseHash) {
    rmSync(slowRef.work, { recursive: true, force: true });
    throw new Error('Slow-reference binary hash unexpectedly matched unmodified base binary');
  }

  const server = await startFixtureServer();
  try {
    const schedule = makeBalancedSchedule(opts.pairs, opts.seed);
    const rawPairs = [];
    for (let i = 0; i < schedule.length; i++) {
      const order = schedule[i];
      let slowRes;
      let fastRes;
      if (order === 'AB') {
        slowRes = await runSingleTrial(baseMarrow, slowRef.outBin, server.baseUrl, opts.concurrency, opts.waves, `p${i}-slow`);
        fastRes = await runSingleTrial(baseMarrow, baseMarrowd, server.baseUrl, opts.concurrency, opts.waves, `p${i}-fast`);
      } else {
        fastRes = await runSingleTrial(baseMarrow, baseMarrowd, server.baseUrl, opts.concurrency, opts.waves, `p${i}-fast`);
        slowRes = await runSingleTrial(baseMarrow, slowRef.outBin, server.baseUrl, opts.concurrency, opts.waves, `p${i}-slow`);
      }
      rawPairs.push({
        pairIndex: i,
        order,
        slowRef: slowRes,
        historicalBaseFastPath: fastRes,
      });
      console.error(
        `  pair ${String(i + 1).padStart(2)}/${schedule.length} (${order}) ` +
        `slow=${slowRes.throughputPerS.toFixed(1)}/s fast=${fastRes.throughputPerS.toFixed(1)}/s ` +
        `ratio=${(fastRes.throughputPerS / slowRes.throughputPerS).toFixed(3)}x`
      );
    }

    // Paired log-ratio oriented so NEGATIVE = faster (log(slow / fast) < 0 when fast > slow)
    const stats = analyzePairedMetric(
      rawPairs.map(p => ({ order: p.order, base: p.slowRef.throughputPerS, cand: p.historicalBaseFastPath.throughputPerS })),
      'higher_is_better',
      { seed: opts.seed + 17, replicates: 10000 }
    );
    const allVerified = rawPairs.every(
      p => p.slowRef.verified === opts.concurrency * opts.waves &&
           p.historicalBaseFastPath.verified === opts.concurrency * opts.waves
    );
    const detectedSpeedup = allVerified && stats.status === 'ok' && stats.upperCi < 0;

    const report = {
      schemaVersion: 'marrow.verify.positive_control.v1',
      classification: 'historical_positive_control',
      is_new_gain: false,
      claim_eligible: false,
      warning: 'Historical positive control comparing existing base PIC fast path against isolated test-only slow reference. NEVER report as a new optimization gain.',
      timestamp: new Date().toISOString(),
      subject: 'js/ic.blood Polymorphic Inline Caches (existing base fast path vs Vm.ensure_ic_slot disabled slow ref)',
      workload: { task: 'react', mode: 'marrow-cdp', concurrency: opts.concurrency, waves: opts.waves },
      seed: opts.seed,
      pairs: opts.pairs,
      binaries: {
        slowRefSha256: slowRef.sha256,
        historicalBaseFastPathSha256: baseHash,
      },
      allVerified,
      detectedSpeedup,
      speedupFactor: stats.status === 'ok' ? Math.exp(-stats.estimate) : null,
      throughputLogRatio: {
        estimate: stats.estimate,
        pctChange: stats.pctChange,
        lower95: stats.lowerCi,
        upper95: stats.upperCi,
        lowerPct: stats.lowerPct,
        upperPct: stats.upperPct,
        twoSided95: stats.twoSided95,
      },
      rawPairs,
    };

    if (opts.out) {
      mkdirSync(dirname(opts.out), { recursive: true });
      writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n');
    }

    console.log(JSON.stringify({
      classification: report.classification,
      is_new_gain: report.is_new_gain,
      claim_eligible: report.claim_eligible,
      detectedSpeedup: report.detectedSpeedup,
      allVerified: report.allVerified,
      speedupFactor: report.speedupFactor ? +report.speedupFactor.toFixed(4) : null,
      logRatioEstimate: stats.estimate,
      upper95: stats.upperCi,
      pctGain: stats.pctChange ? +(-stats.pctChange).toFixed(2) : null,
    }, null, 2));

    process.exit(detectedSpeedup ? 0 : 1);
  } finally {
    await server.close();
    rmSync(slowRef.work, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
