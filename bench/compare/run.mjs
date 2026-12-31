/**
 * Reproducible Head-to-Head Benchmark Runner:
 *   Marrow (MCP + CDP) vs. Lightpanda (CDP) vs. Headless Chromium (CDP)
 *
 * Zero fabricated data. Every number is collected live against identical
 * local HTTP fixtures with 100% verified outcomes on every task.
 */
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus, release, totalmem, availableParallelism, arch, platform } from 'node:os';
import { startFixtureServer } from './lib/server.mjs';
import { resolveBinaries, collectBinaryMetadata, launchEngine, measureColdStarts } from './lib/engines.mjs';
import {
  runTimedBatch,
  runCompatibilityMatrix,
  runTokenEfficiency,
  runMarrowNative
} from './lib/workloads.mjs';
import { summarize, median, round2, round3, sha256, getClkTck } from './lib/metrics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const smoke = argv.includes('--smoke');
const E = process.env;

const rounds = smoke ? 1 : Number(E.ROUNDS || 4);
const concurrencies = smoke
  ? [1, 8]
  : (E.CLIENTS || '1,50').split(',').map(s => Number(s.trim())).filter(Boolean);
const allEngines = ['marrow-mcp', 'marrow-cdp', 'lightpanda', 'chromium'];
const engines = E.ENGINES
  ? E.ENGINES.split(',').map(s => s.trim()).filter(Boolean)
  : allEngines;
const outFile = resolve(E.OUTPUT || resolve(here, smoke ? 'smoke_results.json' : 'results.json'));

const coreTasks = ['read', 'cart', 'state', 'react'];
const modernTasks = ['esm', 'box', 'webapi', 'wasm'];

function wavesFor(task, n) {
  if (smoke) return 2;
  if (n === 1) {
    if (task === 'read') return 100;
    if (task === 'cart') return 50;
    if (task === 'state') return 40;
    if (task === 'react') return 16;
    return 40;
  }
  if (task === 'read') return Math.max(4, Math.ceil(200 / n));
  if (task === 'cart') return Math.max(3, Math.ceil(150 / n));
  if (task === 'state') return Math.max(3, Math.ceil(150 / n));
  if (task === 'react') return Math.max(2, Math.ceil(100 / n));
  return 2;
}

function detectCpuModel() {
  const fromOs = (cpus()[0]?.model || '').trim();
  if (fromOs && fromOs !== 'unknown') return fromOs;
  try {
    const out = execFileSync('lscpu', [], { encoding: 'utf8', timeout: 3000 });
    const m = out.match(/^Model name:\s+(.+)$/m) || out.match(/^Architecture:\s+(.+)$/m);
    if (m && m[1].trim() && m[1].trim() !== '-') return m[1].trim();
  } catch {}
  return arch();
}

function aggregateGroup(entries) {
  if (!entries.length) return null;
  const tp = entries.map(e => e.verified_per_s);
  const p50 = entries.map(e => e.p50_ms).filter(v => v !== null);
  const p95 = entries.map(e => e.p95_ms).filter(v => v !== null);
  const p99 = entries.map(e => e.p99_ms).filter(v => v !== null);
  const pss = entries.map(e => e.memory.pss_mib);
  const rss = entries.map(e => e.memory.rss_mib);
  const cpuTask = entries.map(e => e.cpu.ms_per_task).filter(v => v !== null);
  const procs = entries.map(e => e.memory.processes);

  return {
    rounds: entries.length,
    concurrency: entries[0].concurrency,
    verified_total: entries.reduce((a, e) => a + e.verified, 0),
    attempted_total: entries.reduce((a, e) => a + e.attempted, 0),
    throughput_per_s: summarize(tp),
    p50_ms: p50.length ? round2(median(p50)) : null,
    p95_ms: p95.length ? round2(median(p95)) : null,
    p99_ms: p99.length ? round2(median(p99)) : null,
    pss_mib: summarize(pss),
    rss_mib: summarize(rss),
    processes_median: Math.round(median(procs)),
    cpu_ms_per_task: cpuTask.length ? {
      median: round3(median(cpuTask)),
      min: round3(Math.min(...cpuTask)),
      max: round3(Math.max(...cpuTask))
    } : null,
    errors: entries.map(e => e.error).filter(Boolean)
  };
}

function rotateOrder(list, r) {
  const shift = r % list.length;
  return [...list.slice(shift), ...list.slice(0, shift)];
}

async function main() {
  const bins = resolveBinaries({ engines });
  const meta = collectBinaryMetadata(bins);
  const server = await startFixtureServer();

  const report = {
    schema_version: 1,
    mode: smoke ? 'smoke' : 'full',
    started_at: new Date().toISOString(),
    finished_at: null,
    environment: {
      platform: platform(),
      arch: arch(),
      kernel: release(),
      cpu_model: detectCpuModel(),
      cpu_cores: availableParallelism(),
      total_ram_gib: round2(totalmem() / (1024 ** 3)),
      clk_tck: getClkTck(),
      node_version: process.version
    },
    binaries: meta,
    fixtures_sha256: server.hashes,
    runner_sha256: sha256(readFileSync(fileURLToPath(import.meta.url))),
    config: {
      rounds,
      concurrencies,
      engines,
      core_tasks: coreTasks,
      modern_tasks: modernTasks
    },
    cold_start: {},
    compatibility: {},
    core_runs: [],
    core_summary: {},
    modern_runs: [],
    modern_summary: {},
    token_efficiency: null,
    marrow_native: null
  };

  const save = () => writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');

  try {
    console.log(`[bench] Mode=${report.mode} rounds=${rounds} concurrencies=${concurrencies.join(',')} engines=${engines.join(',')}`);
    console.log(`[bench] Marrow:     ${meta.marrow.version}`);
    console.log(`[bench] Lightpanda: ${meta.lightpanda?.version || 'n/a (not requested)'}`);
    console.log(`[bench] Chromium:   ${meta.chromium?.version || 'n/a (not requested)'}`);

    // 1. Cold start + idle memory
    console.log('\n[1/6] Measuring cold-start & idle footprint...');
    report.cold_start = await measureColdStarts(engines, bins, server.baseUrl, smoke ? 1 : rounds);
    for (const [eng, cs] of Object.entries(report.cold_start)) {
      console.log(`  ${eng.padEnd(11)} boot=${cs.boot_ms.median}ms first_page=${cs.first_page_ms.median}ms idle_pss=${cs.idle_pss_mib.median}MiB (${cs.idle_procs} procs)`);
    }
    save();

    // 2. 8-probe Web Compatibility Matrix
    console.log('\n[2/6] Running 8-probe web compatibility matrix...');
    const compatEngines = engines.filter(e => e !== 'marrow-mcp');
    const compatList = compatEngines.length ? compatEngines : engines;
    report.compatibility = await runCompatibilityMatrix(compatList, bins, server.baseUrl);
    for (const [eng, c] of Object.entries(report.compatibility)) {
      const fails = Object.entries(c.probes).filter(([, p]) => !p.pass).map(([k, p]) => `${k}(${p.error?.slice(0, 60)})`);
      console.log(`  ${eng.padEnd(11)} ${c.passed}/${c.total} PASS${fails.length ? ' | FAIL: ' + fails.join(', ') : ''}`);
    }
    save();

    // 3. Core Concurrent Workloads (read, cart, state, react)
    console.log('\n[3/6] Running core concurrent workloads (read, cart, state, react)...');
    for (const n of concurrencies) {
      for (let r = 0; r < rounds; r++) {
        const order = rotateOrder(engines, r);
        for (const engine of order) {
          const handle = await launchEngine(engine, n, bins);
          const runRec = {
            engine,
            version: handle.version,
            connection_model: handle.connectionModel,
            concurrency: n,
            round: r + 1,
            idle_memory: handle.idleMem,
            tasks: {}
          };
          try {
            for (const task of coreTasks) {
              const res = await runTimedBatch(handle, task, server.baseUrl, r + 1, wavesFor(task, n));
              runRec.tasks[task] = res;
              console.log(
                `  N=${String(n).padStart(2)} r=${r + 1}/${rounds} ${engine.padEnd(11)} ${task.padEnd(6)} ` +
                `${res.verified}/${res.attempted} ${String(res.verified_per_s).padStart(7)}/s ` +
                `p50=${res.p50_ms}ms p95=${res.p95_ms}ms p99=${res.p99_ms}ms ` +
                `PSS=${res.memory.pss_mib}MiB RSS=${res.memory.rss_mib}MiB(${res.memory.processes}p) ` +
                `CPU=${res.cpu.ms_per_task}ms/op${res.error ? ' ERR=' + res.error : ''}`
              );
            }
          } finally {
            await handle.stop();
          }
          report.core_runs.push(runRec);
          save();
        }
      }
    }

    // Aggregate core summary
    for (const n of concurrencies) {
      report.core_summary[String(n)] = {};
      for (const task of coreTasks) {
        report.core_summary[String(n)][task] = {};
        for (const engine of engines) {
          const entries = report.core_runs
            .filter(x => x.concurrency === n && x.engine === engine && x.tasks[task])
            .map(x => x.tasks[task]);
          report.core_summary[String(n)][task][engine] = aggregateGroup(entries);
        }
      }
    }
    save();

    // 4. Modern Web Capability Timed Benchmarks (esm, box, webapi, wasm) across passing CDP engines
    console.log('\n[4/6] Running modern web capability benchmarks (esm, box, webapi, wasm)...');
    const modEngines = engines.filter(e => e !== 'marrow-mcp');
    for (let r = 0; r < rounds; r++) {
      const order = rotateOrder(modEngines, r);
      for (const engine of order) {
        const handle = await launchEngine(engine, 1, bins);
        const runRec = { engine, version: handle.version, round: r + 1, tasks: {} };
        try {
          for (const task of modernTasks) {
            const compatOk = report.compatibility[engine]?.probes?.[task]?.pass;
            if (!compatOk) {
              runRec.tasks[task] = {
                task,
                supported: false,
                error: report.compatibility[engine]?.probes?.[task]?.error || 'failed compatibility probe'
              };
              continue;
            }
            const res = await runTimedBatch(handle, task, server.baseUrl, r + 1, smoke ? 3 : 40);
            runRec.tasks[task] = { supported: true, ...res };
            console.log(
              `  mod r=${r + 1}/${rounds} ${engine.padEnd(11)} ${task.padEnd(7)} ` +
              `${res.verified}/${res.attempted} ${String(res.verified_per_s).padStart(7)}/s ` +
              `p50=${res.p50_ms}ms PSS=${res.memory.pss_mib}MiB CPU=${res.cpu.ms_per_task}ms/op`
            );
          }
        } finally {
          await handle.stop();
        }
        report.modern_runs.push(runRec);
        save();
      }
    }

    for (const task of modernTasks) {
      report.modern_summary[task] = {};
      for (const engine of modEngines) {
        const entries = report.modern_runs
          .filter(x => x.engine === engine && x.tasks[task]?.supported)
          .map(x => x.tasks[task]);
        if (entries.length) {
          report.modern_summary[task][engine] = { supported: true, ...aggregateGroup(entries) };
        } else {
          report.modern_summary[task][engine] = {
            supported: false,
            error: report.compatibility[engine]?.probes?.[task]?.error || 'unsupported'
          };
        }
      }
    }
    save();

    // 5. Workload 9: Multi-step Agent Token Efficiency
    console.log('\n[5/6] Running 5-step agent token efficiency benchmark...');
    report.token_efficiency = await runTokenEfficiency(bins, server.baseUrl, engines);
    for (const [mode, m] of Object.entries(report.token_efficiency.modes)) {
      console.log(`  ${mode.padEnd(24)} ${String(m.total_bytes).padStart(7)} bytes (~${String(m.total_tokens_est).padStart(6)} tokens) verified=${m.verified}`);
    }
    save();

    // 6. Workload 10: Marrow Native Capabilities (Streaming JSONL Batch + Checkpointing/Forking)
    console.log('\n[6/6] Running Marrow native capabilities benchmark (batch + checkpoint)...');
    report.marrow_native = await runMarrowNative(bins, meta, server.baseUrl, server, smoke);
    console.log('  batch:', JSON.stringify(report.marrow_native.batch));
    console.log('  checkpoint:', JSON.stringify(report.marrow_native.checkpoint));

    report.finished_at = new Date().toISOString();
    save();
    console.log(`\n[bench] Done! Wrote ${outFile}`);
  } finally {
    await server.close();
  }
}

main().catch(e => {
  console.error('[bench] FATAL:', e);
  process.exit(1);
});
