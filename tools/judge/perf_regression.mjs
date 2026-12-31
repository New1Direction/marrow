#!/usr/bin/env node
/**
 * CDP Throughput Regression Gate (>15% drop fails CI).
 *
 * Exercises the exact four core workloads from bench/compare/run.mjs
 * (read, cart, state, react) over marrow-cdp at CLIENTS=1,50.
 *
 * Supports two verification modes:
 *   1. Paired A/B (--base-marrowd <path>): interleaved rounds comparing HEAD
 *      against a reference binary (e.g., v0.5.0); fails if ANY workload at
 *      N=1 or N=50 drops more than max_drop_pct (default 15%).
 *   2. Baseline JSON (default in CI): enforces both relative workload ratio
 *      baselines (cart/read, state/read, react/read — immune to CI CPU clock
 *      scaling and catches cart/state/react regressions immediately) and
 *      per-architecture throughput floors with <= 15% allowed drop, plus
 *      100% task verification and 50-tab PSS < 300 MiB.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arch, platform } from 'node:os';
import { startFixtureServer } from '../../bench/compare/lib/server.mjs';
import { resolveBinaries, launchEngine } from '../../bench/compare/lib/engines.mjs';
import { runTimedBatch } from '../../bench/compare/lib/workloads.mjs';
import { median, round2 } from '../../bench/compare/lib/metrics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const tasks = ['read', 'cart', 'state', 'react'];

function parseArgs(argv) {
  const opts = {
    baseline: resolve(repoRoot, 'bench/compare/ci_baseline.json'),
    baseMarrowd: process.env.BASE_MARROWD || '',
    baseMarrow: process.env.BASE_MARROW || '',
    clients: (process.env.CLIENTS || '1,50').split(',').map(s => Number(s.trim())).filter(Boolean),
    rounds: Number(process.env.ROUNDS || 3),
    maxDropPct: null,
    enforceFloors: false,
    out: process.env.PERF_GATE_OUT || ''
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--baseline') opts.baseline = resolve(argv[++i]);
    else if (a === '--base-marrowd') opts.baseMarrowd = resolve(argv[++i]);
    else if (a === '--base-marrow') opts.baseMarrow = resolve(argv[++i]);
    else if (a === '--clients') opts.clients = argv[++i].split(',').map(Number).filter(Boolean);
    else if (a === '--rounds') opts.rounds = Number(argv[++i]);
    else if (a === '--max-drop-pct') opts.maxDropPct = Number(argv[++i]);
    else if (a === '--enforce-floors') opts.enforceFloors = true;
    else if (a === '--out') opts.out = resolve(argv[++i]);
  }
  return opts;
}

function wavesFor(task, n) {
  if (n === 1) {
    if (task === 'read') return 80;
    if (task === 'cart') return 40;
    if (task === 'state') return 35;
    if (task === 'react') return 14;
    return 30;
  }
  if (task === 'read') return Math.max(4, Math.ceil(200 / n));
  if (task === 'cart') return Math.max(3, Math.ceil(150 / n));
  if (task === 'state') return Math.max(3, Math.ceil(150 / n));
  if (task === 'react') return Math.max(2, Math.ceil(100 / n));
  return 2;
}

async function runSuite(bins, n, baseUrl, roundIdx) {
  const handle = await launchEngine('marrow-cdp', n, bins);
  const out = {};
  try {
    for (const task of tasks) {
      out[task] = await runTimedBatch(handle, task, baseUrl, roundIdx, wavesFor(task, n));
    }
  } finally {
    await handle.stop();
  }
  return out;
}

function summarizeRounds(roundMaps) {
  const summary = {};
  for (const task of tasks) {
    const rows = roundMaps.map(m => m[task]);
    const verified = rows.reduce((a, r) => a + r.verified, 0);
    const attempted = rows.reduce((a, r) => a + r.attempted, 0);
    const tps = rows.map(r => r.verified_per_s);
    const pss = rows.map(r => r.memory.pss_mib);
    const cpu = rows.map(r => r.cpu.ms_per_task).filter(v => v !== null);
    summary[task] = {
      verified,
      attempted,
      throughput_median: round2(median(tps)),
      throughput_runs: tps,
      pss_median_mib: round2(median(pss)),
      cpu_ms_per_task_median: cpu.length ? round2(median(cpu)) : null,
      errors: rows.map(r => r.error).filter(Boolean)
    };
  }
  return summary;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const baseline = JSON.parse(readFileSync(opts.baseline, 'utf8'));
  const maxDropPct = opts.maxDropPct !== null ? opts.maxDropPct : Number(baseline.max_drop_pct || 15);
  const minFactor = (100 - maxDropPct) / 100;
  const max50Pss = Number(baseline.max_50tab_pss_mib || 300);

  const headBins = resolveBinaries({ engines: ['marrow-cdp'] });
  const baseBins = opts.baseMarrowd
    ? {
        ...headBins,
        marrowd: opts.baseMarrowd,
        marrow: opts.baseMarrow || headBins.marrow
      }
    : null;

  const platKey = `${platform()}_${arch()}`;
  const server = await startFixtureServer();
  const failures = [];
  const report = {
    schema_version: 1,
    platform: platKey,
    mode: baseBins ? 'paired_ab' : 'baseline',
    max_drop_pct: maxDropPct,
    rounds: opts.rounds,
    clients: opts.clients,
    results: {},
    failures
  };

  try {
    for (const n of opts.clients) {
      const headRounds = [];
      const baseRounds = [];
      for (let r = 0; r < opts.rounds; r++) {
        if (baseBins) {
          if (r % 2 === 0) {
            baseRounds.push(await runSuite(baseBins, n, server.baseUrl, r));
            headRounds.push(await runSuite(headBins, n, server.baseUrl, r));
          } else {
            headRounds.push(await runSuite(headBins, n, server.baseUrl, r));
            baseRounds.push(await runSuite(baseBins, n, server.baseUrl, r));
          }
        } else {
          headRounds.push(await runSuite(headBins, n, server.baseUrl, r));
        }
      }

      const headSum = summarizeRounds(headRounds);
      const baseSum = baseBins ? summarizeRounds(baseRounds) : null;
      report.results[String(n)] = baseSum ? { head: headSum, base: baseSum } : { head: headSum };

      console.log(`\n[perf-gate] N=${n} (${opts.rounds} rounds, max drop <= ${maxDropPct}%):`);
      for (const task of tasks) {
        const h = headSum[task];
        if (h.verified !== h.attempted || h.errors.length > 0) {
          failures.push(`N=${n} ${task}: verification failed (${h.verified}/${h.attempted}) ${h.errors[0] || ''}`);
        }
        if (n >= 50 && h.pss_median_mib > max50Pss) {
          failures.push(`N=${n} ${task}: PSS ${h.pss_median_mib} MiB exceeded cap ${max50Pss} MiB`);
        }

        if (baseSum) {
          const b = baseSum[task];
          const deltaPct = round2(((h.throughput_median - b.throughput_median) / Math.max(0.001, b.throughput_median)) * 100);
          console.log(
            `  ${task.padEnd(6)} base=${String(b.throughput_median).padStart(7)}/s ` +
            `head=${String(h.throughput_median).padStart(7)}/s ` +
            `delta=${(deltaPct >= 0 ? '+' : '') + deltaPct}% ` +
            `pss=${h.pss_median_mib}MiB`
          );
          if (deltaPct < -maxDropPct) {
            failures.push(`N=${n} ${task}: throughput dropped ${deltaPct}% (${h.throughput_median}/s vs base ${b.throughput_median}/s, limit -${maxDropPct}%)`);
          }
        } else {
          const floorMap = baseline.throughput_floors_per_s?.[platKey]?.[String(n)];
          const floor = floorMap ? Number(floorMap[task] || 0) : 0;
          const minAllowed = round2(floor * minFactor);
          console.log(
            `  ${task.padEnd(6)} head=${String(h.throughput_median).padStart(7)}/s ` +
            `pss=${h.pss_median_mib}MiB cpu=${h.cpu_ms_per_task_median}ms/op` +
            (opts.enforceFloors && floor > 0 ? ` floor=${floor}/s (min>=${minAllowed}/s)` : '')
          );
          if (opts.enforceFloors && floor > 0 && h.throughput_median < minAllowed) {
            const dropPct = round2(((h.throughput_median - floor) / floor) * 100);
            failures.push(`N=${n} ${task}: throughput ${h.throughput_median}/s dropped ${dropPct}% vs ${platKey} baseline ${floor}/s (min allowed ${minAllowed}/s)`);
          }
        }
      }

      // Guard against lazy extras.js bloat on cart form submit (PSS delta vs read).
      const maxCartPssDelta = Number(baseline.max_cart_over_read_pss_delta_mib || 25);
      if (n >= 50) {
        const cartPssDelta = round2(headSum.cart.pss_median_mib - headSum.read.pss_median_mib);
        console.log(`  pss    cart-read=${cartPssDelta}MiB (max<=${maxCartPssDelta}MiB)`);
        if (cartPssDelta > maxCartPssDelta) {
          failures.push(`N=${n} cart PSS jumped +${cartPssDelta} MiB above read (${headSum.cart.pss_median_mib} vs ${headSum.read.pss_median_mib} MiB; limit +${maxCartPssDelta} MiB)`);
        }
      }

      // Relative workload ratio guard (immune to shared CI CPU frequency variance; skipped in paired_ab where base is directly compared).
      if (!baseSum) {
        const ratios = baseline.relative_ratios?.[String(n)];
        const readTp = headSum.read.throughput_median;
        if (ratios && readTp > 0) {
          for (const [k, task] of [['cart_over_read', 'cart'], ['state_over_read', 'state'], ['react_over_read', 'react']]) {
            const expected = Number(ratios[k] || 0);
            if (expected <= 0) continue;
            const got = round2(headSum[task].throughput_median / readTp);
            const minRatio = round2(expected * minFactor);
            console.log(`  ratio  ${task}/read=${got} (baseline=${expected}, min>=${minRatio})`);
            if (got < minRatio) {
              const dropPct = round2(((got - expected) / expected) * 100);
              failures.push(`N=${n} ${task}/read ratio ${got} dropped ${dropPct}% vs baseline ${expected} (min allowed ${minRatio})`);
            }
          }
        }
      }
    }
  } finally {
    await server.close();
  }

  if (opts.out) {
    writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n');
  }

  if (failures.length > 0) {
    console.error(`\n[perf-gate] FAIL (${failures.length} regression(s)):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('\n[perf-gate] PASS: all workloads within <= ' + maxDropPct + '% drop threshold and 50-tab PSS cap.');
}

main().catch(err => {
  console.error('[perf-gate] FATAL:', err);
  process.exit(1);
});
