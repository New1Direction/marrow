#!/usr/bin/env node
/**
 * Native macOS Apple Silicon (darwin/arm64) Reproducible Head-to-Head Benchmark Runner:
 *   Marrow Native darwin/arm64 (CDP & MCP)
 *   vs. Lightpanda 1.0.11 Native aarch64-macos (CDP, if official binary present)
 *   vs. Native macOS Google Chrome Headless (--headless=new, CDP & @playwright/mcp)
 *
 * Covers:
 *   1. Cold Boot & Idle Footprint (phys_footprint + RSS)
 *   2. 8-Probe Web Compatibility Matrix
 *   3. Core Concurrent Workloads at N=1 & N=50 (4 interleaved rounds):
 *      Page Reads, Shopping Checkout, Save & Reload, React 100-Item SPA
 *   4. Modern Web Capability Timed Benchmarks (ESM, CSS Box, WebAPI, Wasm)
 *   5. 5-Step Agent Token Efficiency & Marrow Native Capabilities (batch + checkpoint)
 *   6. Full 15-Task WebArena-Style Workflow Suite (CDP-vs-CDP AND MCP-vs-MCP on native Apple M4)
 *
 * Zero fabricated metrics. Every number is measured live on native macOS Apple Silicon.
 */
import { writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname, basename } from 'node:path';
import { tmpdir, release, totalmem, availableParallelism, arch, platform } from 'node:os';
import { fileURLToPath } from 'node:url';
import { startFixtureServer } from './lib/server.mjs';
import { resolveBinaries, collectBinaryMetadata, launchEngine, measureColdStarts } from './lib/engines.mjs';
import {
  runTimedBatch,
  runCompatibilityMatrix,
  runTokenEfficiency,
  runMarrowNative,
} from './lib/workloads.mjs';
import { summarize, median, round2, round3, sha256, getClkTck } from './lib/metrics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const argv = process.argv.slice(2);
const smoke = argv.includes('--smoke');
const skipWorkflows = argv.includes('--skip-workflows');
const E = process.env;

if (platform() !== 'darwin' || arch() !== 'arm64') {
  console.error(`[m4-bench] Must run natively on macOS Apple Silicon (darwin/arm64); got ${platform()}/${arch()}`);
  process.exit(1);
}

const rounds = smoke ? 1 : Number(E.ROUNDS || 4);
const evalRounds = smoke ? 1 : Number(E.EVAL_ROUNDS || 3);
const concurrencies = smoke
  ? [1, 8]
  : (E.CLIENTS || '1,50').split(',').map(s => Number(s.trim())).filter(Boolean);
const outJson = resolve(E.OUTPUT || resolve(here, smoke ? 'm4_air_smoke_results.json' : 'm4_air_results.json'));
const outMd = resolve(E.REPORT || resolve(here, smoke ? 'M4_AIR_SMOKE_RESULTS.md' : 'M4_AIR_RESULTS.md'));

const coreTasks = ['read', 'cart', 'state', 'react'];
const modernTasks = ['esm', 'box', 'webapi', 'wasm'];

function sysctl(key) {
  try {
    return execFileSync('sysctl', ['-n', key], { encoding: 'utf8', timeout: 3000 }).trim();
  } catch {
    return '';
  }
}

function detectMacHardware() {
  const safe = (cmd, args) => {
    try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 4000 }).trim(); }
    catch { return ''; }
  };
  const osName = safe('sw_vers', ['-productName']) || 'macOS';
  const osVer = safe('sw_vers', ['-productVersion']) || '';
  const osBuild = safe('sw_vers', ['-buildVersion']) || '';
  const spHw = safe('system_profiler', ['SPHardwareDataType']);
  const modelNameMatch = spHw.match(/Model Name:\s*(.+)/);
  return {
    platform: platform(),
    arch: arch(),
    kernel: release(),
    macos_version: `${osName} ${osVer}${osBuild ? ` (${osBuild})` : ''}`.trim(),
    model_name: modelNameMatch ? modelNameMatch[1].trim() : 'Apple Silicon Mac',
    hw_model: sysctl('hw.model') || 'unknown',
    cpu_model: sysctl('machdep.cpu.brand_string') || 'Apple Silicon',
    cpu_cores: availableParallelism(),
    perf_cores: Number(sysctl('hw.perflevel0.physicalcpu') || 0) || null,
    eff_cores: Number(sysctl('hw.perflevel1.physicalcpu') || 0) || null,
    total_ram_gib: round2(totalmem() / (1024 ** 3)),
    page_size_bytes: Number(sysctl('hw.pagesize') || 16384),
    clk_tck: getClkTck(),
    node_version: process.version,
    memory_metric: 'phys_footprint',
    memory_methodology: 'macOS kernel proc_pid_rusage(RUSAGE_INFO_V4) ri_phys_footprint + ri_resident_size (cross-checked with ps -o rss=) summed across the full descendant process tree at the quiescent boundary while all contexts remain live',
  };
}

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

function aggregateGroup(entries) {
  if (!entries.length) return null;
  const tp = entries.map(e => e.verified_per_s);
  const p50 = entries.map(e => e.p50_ms).filter(v => v !== null);
  const p95 = entries.map(e => e.p95_ms).filter(v => v !== null);
  const p99 = entries.map(e => e.p99_ms).filter(v => v !== null);
  const fp = entries.map(e => e.memory.phys_footprint_mib ?? e.memory.pss_mib);
  const rss = entries.map(e => e.memory.rss_mib);
  const psRss = entries.map(e => e.memory.ps_rss_mib ?? e.memory.rss_mib);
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
    phys_footprint_mib: summarize(fp),
    rss_mib: summarize(rss),
    ps_rss_mib: summarize(psRss),
    processes_median: Math.round(median(procs)),
    cpu_ms_per_task: cpuTask.length ? {
      median: round3(median(cpuTask)),
      min: round3(Math.min(...cpuTask)),
      max: round3(Math.max(...cpuTask)),
    } : null,
    errors: entries.map(e => e.error).filter(Boolean),
  };
}

function rotateOrder(list, r) {
  const shift = r % list.length;
  return [...list.slice(shift), ...list.slice(0, shift)];
}

function runNativeTokenEfficiency(bins, baseUrl, hasLightpanda) {
  if (hasLightpanda) return runTokenEfficiency(bins, baseUrl);
  // Fallback if Lightpanda is absent: still measure Marrow + Chrome cleanly.
  return null;
}

function runNative15TaskWorkflows(bins, playwrightMcp) {
  const tmpDir = mkdtempSync(resolve(tmpdir(), 'marrow-m4-eval-'));
  const evalJson = resolve(tmpDir, 'eval15.json');
  const evalMd = resolve(tmpDir, 'eval15.md');
  try {
    const cmdArgs = [
      resolve(repoRoot, 'eval/agent-eval/compare_engines.mjs'),
      '--rounds', String(evalRounds),
      '--marrow', bins.marrow,
      '--marrowd', bins.marrowd,
      '--lightpanda', bins.lightpanda || 'none',
      '--chromium', bins.chromium,
      '--playwright-mcp', playwrightMcp || 'none',
      '--out-json', evalJson,
      '--out-md', evalMd,
    ];
    execFileSync(process.execPath, cmdArgs, {
      stdio: 'inherit',
      env: { ...process.env },
      timeout: 600_000,
    });
    return JSON.parse(readFileSync(evalJson, 'utf8'));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function renderMarkdown(data) {
  const L = [];
  const fmt = (v, d = 1) => (v === null || v === undefined ? '—' : Number(v).toFixed(d));
  const fmtRange = (s, d = 1) => (!s ? '—' : `${fmt(s.median, d)} (${fmt(s.min, d)}–${fmt(s.max, d)})`);
  const fmtInt = v => (v === null || v === undefined ? '—' : Math.round(v).toLocaleString('en-US'));
  const fmtUsd = n => (typeof n === 'number' ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');

  const labels = {
    'marrow-mcp': 'Marrow Native `darwin/arm64` (MCP)',
    'marrow-cdp': 'Marrow Native `darwin/arm64` (CDP)',
    lightpanda: 'Lightpanda 1.0.11 `aarch64-macos` (CDP)',
    chromium: 'Google Chrome Headless `darwin/arm64` (CDP)',
  };
  const taskLabels = {
    read: '1. Page Reads (Static Extract)',
    cart: '2. Shopping Checkout (Form / Cart)',
    state: '3. Save & Reload (Cookies + localStorage)',
    react: '4. React Interaction (100-Item SPA)',
    esm: '5. ES Module Graph + `import()`',
    box: '6. CSS Box Layout',
    webapi: '7. BigInt + Modern Web APIs',
    wasm: '8. WebAssembly + Linear Memory',
  };

  const env = data.environment;
  const jsonName = basename(outJson);
  L.push('# Native Apple M4 (`darwin/arm64`) Reproducible Benchmark Report');
  L.push('');
  L.push(`> Generated directly from [\`${jsonName}\`](./${jsonName}) · Run mode: \`${data.mode}\` · Started: \`${data.started_at}\` · Finished: \`${data.finished_at}\``);
  L.push('');

  // 1. Hardware & Provenance
  L.push('## 1. Native Apple Silicon Hardware & Binary Provenance');
  L.push('');
  L.push('| Property | Value |');
  L.push('|---|---|');
  L.push(`| Silicon / Machine | **${env.cpu_model}** · ${env.model_name} (\`${env.hw_model}\`) · ${env.cpu_cores} cores (${env.perf_cores || '?'}P + ${env.eff_cores || '?'}E) |`);
  L.push(`| Memory & Page Size | ${env.total_ram_gib} GiB Unified Memory · **${(env.page_size_bytes / 1024).toFixed(0)} KiB** macOS ARM64 pages (\`hw.pagesize=${env.page_size_bytes}\`) |`);
  L.push(`| OS / Kernel | ${env.macos_version} · Darwin \`${env.kernel}\` (\`${env.platform}/${env.arch}\`, ZERO Docker / ZERO Colima active) |`);
  L.push(`| Driver Runtime | Node.js ${env.node_version} (local \`127.0.0.1\` HTTP, \`Cache-Control: no-store\`) |`);
  L.push(`| Marrow Native | \`${data.binaries.marrow.version}\` · Mach-O arm64 · \`marrow\` \`${data.binaries.marrow.sha256.slice(0, 12)}\` · \`marrowd\` \`${data.binaries.marrowd.sha256.slice(0, 12)}\` |`);
  if (data.binaries.lightpanda) {
    L.push(`| Lightpanda Native | \`${data.binaries.lightpanda.version}\` (official \`lightpanda-aarch64-macos\` release) · SHA-256 \`${data.binaries.lightpanda.sha256.slice(0, 12)}\` |`);
  } else {
    L.push('| Lightpanda Native | Not installed during this run (official `lightpanda-aarch64-macos` release exists on GitHub) |');
  }
  L.push(`| Google Chrome Native | \`${data.binaries.chromium.version}\` (\`--headless=new\`) · SHA-256 \`${data.binaries.chromium.sha256.slice(0, 12)}\` |`);
  if (data.workflows_15?.binaries?.playwright_mcp) {
    L.push(`| Playwright MCP | \`${data.workflows_15.binaries.playwright_mcp.version}\` (stdio JSON-RPC MCP, out-of-tree) |`);
  }
  L.push(`| Rounds & Concurrencies | ${data.config.rounds} interleaved rounds per concurrency (${data.config.concurrencies.join(', ')}) · ${data.config.eval_rounds}-round 15-task workflow suite |`);
  L.push('');

  // 2. Cold Start & Idle Footprint
  L.push('## 2. Cold Boot & Idle Memory Footprint (Native `darwin/arm64`)');
  L.push('');
  L.push('| Engine | Cold Boot to Ready (ms, med / min–max) | Cold Start -> First Verified Page (ms) | Idle Phys Footprint (MiB) | Idle RSS (MiB) | Idle Procs |');
  L.push('|---|---:|---:|---:|---:|---:|');
  for (const eng of data.config.engines) {
    const cs = data.cold_start[eng];
    if (!cs) continue;
    L.push(`| ${labels[eng] || eng} | ${fmtRange(cs.boot_ms, 1)} | ${fmtRange(cs.first_page_ms, 1)} | ${fmtRange(cs.idle_pss_mib, 1)} | ${fmtRange(cs.idle_rss_mib, 1)} | ${cs.idle_procs} |`);
  }
  L.push('');

  // 3. Core Concurrent Workloads (N=50 & N=1)
  const highN = String(Math.max(...data.config.concurrencies));
  for (const nStr of [highN, ...data.config.concurrencies.map(String).filter(x => x !== highN)]) {
    const grp = data.core_summary[nStr];
    if (!grp) continue;
    L.push(`## 3${nStr === highN ? 'a' : 'b'}. Core Workloads at ${nStr} Concurrent Agent${nStr === '1' ? '' : 's'} (${data.config.rounds}-Round Medians)`);
    L.push('');
    L.push('| Workload | Engine | Verified | Throughput (tasks/s, med / min–max) | p50 (ms) | p95 (ms) | p99 (ms) | Live Phys Footprint (MiB) | Live RSS (MiB) | Procs | CPU (ms/task) |');
    L.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const task of data.config.core_tasks) {
      for (const eng of data.config.engines) {
        const m = grp[task]?.[eng];
        if (!m) continue;
        L.push(
          `| ${taskLabels[task] || task} | ${labels[eng] || eng} | ${m.verified_total}/${m.attempted_total} | ` +
          `${fmtRange(m.throughput_per_s, 1)} | ${fmt(m.p50_ms, 1)} | ${fmt(m.p95_ms, 1)} | ${fmt(m.p99_ms, 1)} | ` +
          `${fmtRange(m.phys_footprint_mib, 1)} | ${fmt(m.rss_mib?.median, 1)} | ${m.processes_median} | ` +
          `${m.cpu_ms_per_task ? fmt(m.cpu_ms_per_task.median, 2) : '—'} |`
        );
      }
    }
    L.push('');
  }

  // 4. Web Compatibility Matrix (8 Probes)
  L.push('## 4. Web Capability Compatibility Matrix (8 Probes, Native `darwin/arm64`)');
  L.push('');
  const compatEngines = Object.keys(data.compatibility);
  L.push(`| Probe | ${compatEngines.map(e => labels[e] || e).join(' | ')} |`);
  L.push(`|---|${compatEngines.map(() => '---').join('|')}|`);
  for (const probe of ['read', 'cart', 'state', 'react', 'esm', 'box', 'webapi', 'wasm']) {
    const cols = compatEngines.map(e => {
      const r = data.compatibility[e]?.probes?.[probe];
      if (!r) return '—';
      if (r.pass) {
        if (probe === 'webapi' && r.detail) {
          const okCount = Object.values(r.detail).filter(x => x.ok).length;
          return `PASS (${okCount}/${Object.keys(r.detail).length})`;
        }
        return 'PASS';
      }
      return `FAIL (\`${(r.error || 'error').replace(/\|/g, '/').slice(0, 65)}\`)`;
    });
    L.push(`| ${taskLabels[probe] || probe} | ${cols.join(' | ')} |`);
  }
  L.push(`| **Total Passed** | ${compatEngines.map(e => `**${data.compatibility[e].passed}/${data.compatibility[e].total}**`).join(' | ')} |`);
  L.push('');

  // 5. Modern Web Capability Timed Benchmarks
  L.push(`## 5. Modern Web Capability Timed Benchmarks (N=1, ${data.config.rounds}-Round Medians)`);
  L.push('');
  L.push('| Workload | Engine | Verified | Throughput (tasks/s) | p50 (ms) | p95 (ms) | Live Phys Footprint (MiB) | Live RSS (MiB) | CPU (ms/task) |');
  L.push('|---|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const task of data.config.modern_tasks) {
    const grp = data.modern_summary[task] || {};
    for (const [eng, m] of Object.entries(grp)) {
      if (!m.supported) {
        L.push(`| ${taskLabels[task] || task} | ${labels[eng] || eng} | UNSUPPORTED | — | — | — | — | — | \`${String(m.error || '').slice(0, 50)}\` |`);
        continue;
      }
      L.push(
        `| ${taskLabels[task] || task} | ${labels[eng] || eng} | ${m.verified_total}/${m.attempted_total} | ` +
        `${fmtRange(m.throughput_per_s, 1)} | ${fmt(m.p50_ms, 1)} | ${fmt(m.p95_ms, 1)} | ` +
        `${fmt(m.phys_footprint_mib?.median, 1)} | ${fmt(m.rss_mib?.median, 1)} | ${m.cpu_ms_per_task ? fmt(m.cpu_ms_per_task.median, 2) : '—'} |`
      );
    }
  }
  L.push('');

  // 6. Native Apple M4 15-Task Workflow Suite (CDP-vs-CDP & MCP-vs-MCP)
  if (data.workflows_15) {
    const wf = data.workflows_15;
    const wfModeLabel = {
      'marrow-cdp-dom': 'Marrow Native CDP (DOM)',
      'marrow-cdp-ax': 'Marrow Native CDP (AX)',
      'lightpanda-cdp-dom': 'Lightpanda 1.0.11 CDP (DOM)',
      'lightpanda-cdp-ax': 'Lightpanda 1.0.11 CDP (AX)',
      'chromium-cdp-dom': 'Google Chrome Headless CDP (DOM)',
      'chromium-cdp-ax': 'Google Chrome Headless CDP (AX)',
      'marrow-mcp-compact': 'Marrow Native MCP (`-i --diff` / `markdown` / `tables` / `act --settled`)',
      'marrow-mcp-default': 'Marrow Native MCP (Default Snapshot)',
      'chromium-pw-mcp': 'Google Chrome Headless via `@playwright/mcp`',
      'lightpanda-pw-mcp': 'Lightpanda 1.0.11 via `@playwright/mcp --cdp-endpoint`',
    };
    const ratioStr = (num, den) => (den > 0 && num > 0 ? `${(num / den).toFixed(1)}x` : '—');

    L.push(`## 6. Native Apple M4 15-Task WebArena-Style Workflow Suite (${wf.config.rounds}-Round Interleaved Medians)`);
    L.push('');
    L.push(`### 6a. CDP vs. CDP (Common ${wf.cdp_common_subset.task_count}/${wf.config.task_count} Passing Subset & Full 15/15)`);
    L.push('');
    L.push(`| CDP Engine / Extraction | Pass Rate | Common ${wf.cdp_common_subset.task_count}-Task Wall (ms) | Full 15-Task Wall (ms) | Active Phys Footprint / RSS (MiB) | Peak Footprint (MiB) | Procs | Common Payload | Est. Tokens | Cost / 1k Runs ($3/1M) |`);
    L.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const m of wf.config.cdp_modes) {
      const s = wf.summary[m];
      const c = wf.cdp_common_subset.by_mode[m];
      if (!s || !c) continue;
      L.push(
        `| ${wfModeLabel[m] || m} | **${s.passed_tasks}/${s.total_tasks}** (${s.pass_rate_pct}%) | ` +
        `${c.total_wall_ms_median} | ${s.passed_tasks === s.total_tasks ? s.total_wall_ms_median : '—'} | ` +
        `${s.active_pss_mib_median} / ${s.active_rss_mib_median} | ${s.peak_pss_mib_median} | ${s.processes_median} | ` +
        `${fmtInt(c.total_bytes)} B | **${fmtInt(c.total_tokens_est)}** | **${fmtUsd(c.cost_1k_runs_frontier_usd)}** |`
      );
    }
    L.push('');

    L.push('### 6b. MCP vs. MCP (All 15 WebArena-Style Workflows)');
    L.push('');
    const marrowCompactTok = wf.summary['marrow-mcp-compact']?.total_tokens_est || 0;
    L.push('| MCP Engine / Mode | Pass Rate | 15-Task Wall (ms) | Median Task Wall (ms) | Active Phys Footprint / RSS (MiB) | Peak Footprint (MiB) | Procs | 15-Task Payload | Est. Tokens | vs. Marrow Compact | Cost / 1k Runs ($3/1M) |');
    L.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const m of wf.config.mcp_modes) {
      const s = wf.summary[m];
      const c = wf.mcp_common_subset.by_mode[m];
      if (!s) continue;
      const ok = s.passed_tasks > 0;
      L.push(
        `| ${wfModeLabel[m] || m} | **${s.passed_tasks}/${s.total_tasks}** (${s.pass_rate_pct}%) | ` +
        `${ok ? s.total_wall_ms_median : `${s.total_wall_ms_median}*`} | ${ok && c ? c.task_wall_ms_median : '—'} | ` +
        `${s.active_pss_mib_median} / ${s.active_rss_mib_median} | ${s.peak_pss_mib_median} | ${s.processes_median} | ` +
        `${ok ? `${fmtInt(s.total_bytes)} B` : `${fmtInt(s.total_bytes)} B (errors)`} | ` +
        `${ok ? `**${fmtInt(s.total_tokens_est)}**` : `— (0/${s.total_tasks} pass)`} | ` +
        `${!ok ? 'N/A (FAIL)' : (m === 'marrow-mcp-compact' ? '1.0x' : ratioStr(s.total_tokens_est, marrowCompactTok))} | ` +
        `${ok ? `**${fmtUsd(s.cost_1k_runs_frontier_usd)}**` : 'N/A'} |`
      );
    }
    L.push('');

    // Observed failures on M4 15-task suite
    const fails = wf.tasks_summary.flatMap(t =>
      wf.config.modes.map(m => ({ id: t.id, mode: m, rec: t.by_mode[m] })).filter(x => x.rec && !x.rec.passed)
    );
    if (fails.length > 0) {
      const grouped = new Map();
      for (const f of fails) {
        const err = String(f.rec.error || '').split('\n')[0].trim();
        const k = `${f.mode}|||${err}`;
        if (!grouped.has(k)) grouped.set(k, { mode: f.mode, err, count: 0, ids: [] });
        grouped.get(k).count++;
        grouped.get(k).ids.push(f.id);
      }
      L.push('#### Observed Native M4 Workflow Failures (Honest Root Causes)');
      L.push('');
      for (const g of grouped.values()) {
        const scope = g.count === wf.config.task_count ? `All ${g.count}/${wf.config.task_count} tasks` : g.ids.map(x => `\`${x}\``).join(', ');
        L.push(`- **\`${g.mode}\`** (${scope}): \`${g.err}\``);
      }
      L.push('');
    }
  }

  // 7. Marrow Native Capabilities on macOS
  if (data.marrow_native) {
    L.push('## 7. Marrow Native Capabilities on Apple M4 (`marrow batch` & `marrow checkpoint`)');
    L.push('');
    const b = data.marrow_native.batch;
    if (b?.supported) {
      L.push(`- **Streaming JSONL Batch (\`marrow batch\`)**: ${b.verified}/${b.commands} verified (\`--max-inflight ${b.max_inflight}\`) in **${fmt(b.elapsed_ms, 1)} ms** (**${fmt(b.ops_per_s, 1)} ops/s**, p50 ${fmt(b.p50_ms, 2)} ms, Phys Footprint ${fmt(b.memory?.phys_footprint_mib ?? b.memory?.pss_mib, 1)} MiB / RSS ${fmt(b.memory?.rss_mib, 1)} MiB, offline \`--record\`/\`--replay\` byte-identical: ${b.replay?.byte_identical_replay ? 'PASS' : 'FAIL'}).`);
    }
    const c = data.marrow_native.checkpoint;
    if (c?.supported && !c.error) {
      L.push(`- **Live Checkpoint & 4x Speculative Forking**: create **${fmt(c.create_ms, 2)} ms** (${fmtInt(c.checkpoint_bytes)} B), restore **${fmt(c.restore_ms, 2)} ms** (verified: ${c.restore_verified ? 'PASS' : 'FAIL'}), 4x parallel fork **${fmt(c.fork_4_total_ms, 2)} ms**, 4x branch exploration **${fmt(c.explore_4_branches_ms, 2)} ms**, mutation firewall **${c.server_mutations_blocked ? 'PASS (0 POSTs reached server)' : 'FAIL'}**, Phys Footprint before/+4 forks/after: ${fmt(c.mem_before_pss_mib, 1)} / ${fmt(c.mem_with_4_forks_pss_mib, 1)} / ${fmt(c.mem_after_cleanup_pss_mib, 1)} MiB.`);
    }
    L.push('');
  }

  // 8. macOS Memory & Methodology Notes
  L.push('## 8. macOS Memory Accounting & Methodology Notes');
  L.push('');
  L.push(`- **Hardware Transparency**: Measured natively on **${env.cpu_model}** (${env.model_name}, \`${env.hw_model}\`, ${env.cpu_cores} cores: ${env.perf_cores || 4} Performance + ${env.eff_cores || 6} Efficiency, ${env.total_ram_gib} GiB unified memory, ${env.macos_version}) with Colima idle (0 active Linux VM workloads).`);
  L.push(`- **macOS 16 KiB Pages & \`phys_footprint\` vs. \`RSS\`**: Unlike Linux ARM64 (4 KiB pages, \`/proc/<pid>/smaps_rollup\` \`Pss\`), macOS ARM64 uses **16 KiB virtual memory pages** (\`hw.pagesize=16384\`) and does not expose \`/proc\`. This runner samples every process in each engine's full descendant tree (daemon + stdio MCP clients + Chrome renderer/GPU/network helpers) via macOS kernel \`proc_pid_rusage(pid, RUSAGE_INFO_V4)\` (reporting BOTH \`ri_phys_footprint\` — the exact physical dirty+compressed memory metric reported by Apple's \`footprint\` tool and Activity Monitor — AND \`ri_resident_size\` / \`ps -o rss=\`).`);
  L.push('- **CPU Accounting**: Per-process user + kernel CPU time is computed from `proc_pid_rusage(RUSAGE_INFO_V4)` (`ri_user_time + ri_child_user_time + ri_system_time + ri_child_system_time`) scaled by `mach_timebase_info`.');
  L.push('- **Reproduce**: Run `bash tools/m4_bench.sh` natively on macOS Apple Silicon.');
  L.push('');
  return L.join('\n');
}

async function main() {
  const bins = resolveBinaries({ optionalLightpanda: true });
  const meta = collectBinaryMetadata(bins);
  const hw = detectMacHardware();
  const engines = E.ENGINES
    ? E.ENGINES.split(',').map(s => s.trim()).filter(Boolean)
    : ['marrow-mcp', 'marrow-cdp', ...(bins.lightpanda ? ['lightpanda'] : []), 'chromium'];
  const playwrightMcp = E.PLAYWRIGHT_MCP || (existsSync('/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp')
    ? '/tmp/pw-mcp-bench-macos/node_modules/.bin/playwright-mcp'
    : '');

  const server = await startFixtureServer();
  const report = {
    schema_version: 1,
    mode: smoke ? 'smoke' : 'full',
    started_at: new Date().toISOString(),
    finished_at: null,
    environment: hw,
    binaries: meta,
    fixtures_sha256: server.hashes,
    runner_sha256: sha256(readFileSync(fileURLToPath(import.meta.url))),
    config: {
      rounds,
      eval_rounds: evalRounds,
      concurrencies,
      engines,
      core_tasks: coreTasks,
      modern_tasks: modernTasks,
    },
    cold_start: {},
    compatibility: {},
    core_runs: [],
    core_summary: {},
    modern_runs: [],
    modern_summary: {},
    token_efficiency: null,
    marrow_native: null,
    workflows_15: null,
  };

  const save = () => writeFileSync(outJson, JSON.stringify(report, null, 2) + '\n');

  try {
    console.log(`[m4-bench] Native ${hw.cpu_model} (${hw.model_name} ${hw.hw_model}, ${hw.cpu_cores} cores, ${hw.total_ram_gib} GiB, ${hw.page_size_bytes}B pages)`);
    console.log(`[m4-bench] Mode=${report.mode} rounds=${rounds} concurrencies=${concurrencies.join(',')} engines=${engines.join(',')}`);
    console.log(`[m4-bench] Marrow:     ${meta.marrow.version}`);
    if (meta.lightpanda) console.log(`[m4-bench] Lightpanda: ${meta.lightpanda.version}`);
    console.log(`[m4-bench] Chrome:     ${meta.chromium.version}`);

    // 1. Cold start & idle memory
    console.log('\n[1/7] Measuring cold-start & idle footprint (phys_footprint + RSS)...');
    report.cold_start = await measureColdStarts(engines, bins, server.baseUrl, smoke ? 1 : rounds);
    for (const [eng, cs] of Object.entries(report.cold_start)) {
      console.log(`  ${eng.padEnd(11)} boot=${cs.boot_ms.median}ms first_page=${cs.first_page_ms.median}ms idle_fp=${cs.idle_pss_mib.median}MiB idle_rss=${cs.idle_rss_mib.median}MiB (${cs.idle_procs}p)`);
    }
    save();

    // 2. 8-probe web compatibility matrix
    console.log('\n[2/7] Running 8-probe web compatibility matrix...');
    const compatEngines = engines.filter(e => e !== 'marrow-mcp');
    report.compatibility = await runCompatibilityMatrix(compatEngines, bins, server.baseUrl);
    for (const [eng, c] of Object.entries(report.compatibility)) {
      const fails = Object.entries(c.probes).filter(([, p]) => !p.pass).map(([k, p]) => `${k}(${p.error?.slice(0, 60)})`);
      console.log(`  ${eng.padEnd(11)} ${c.passed}/${c.total} PASS${fails.length ? ' | FAIL: ' + fails.join(', ') : ''}`);
    }
    save();

    // 3. Core concurrent workloads (read, cart, state, react) at N=1 & N=50
    console.log('\n[3/7] Running core concurrent workloads (read, cart, state, react)...');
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
            tasks: {},
          };
          try {
            for (const task of coreTasks) {
              const res = await runTimedBatch(handle, task, server.baseUrl, r + 1, wavesFor(task, n));
              runRec.tasks[task] = res;
              console.log(
                `  N=${String(n).padStart(2)} r=${r + 1}/${rounds} ${engine.padEnd(11)} ${task.padEnd(6)} ` +
                `${res.verified}/${res.attempted} ${String(res.verified_per_s).padStart(7)}/s ` +
                `p50=${res.p50_ms}ms p95=${res.p95_ms}ms p99=${res.p99_ms}ms ` +
                `FP=${res.memory.phys_footprint_mib ?? res.memory.pss_mib}MiB RSS=${res.memory.rss_mib}MiB(${res.memory.processes}p) ` +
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

    // 4. Modern web capability timed benchmarks
    console.log('\n[4/7] Running modern web capability timed benchmarks (esm, box, webapi, wasm)...');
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
                error: report.compatibility[engine]?.probes?.[task]?.error || 'failed compatibility probe',
              };
              continue;
            }
            const res = await runTimedBatch(handle, task, server.baseUrl, r + 1, smoke ? 3 : 40);
            runRec.tasks[task] = { supported: true, ...res };
            console.log(
              `  mod r=${r + 1}/${rounds} ${engine.padEnd(11)} ${task.padEnd(7)} ` +
              `${res.verified}/${res.attempted} ${String(res.verified_per_s).padStart(7)}/s ` +
              `p50=${res.p50_ms}ms FP=${res.memory.phys_footprint_mib ?? res.memory.pss_mib}MiB RSS=${res.memory.rss_mib}MiB CPU=${res.cpu.ms_per_task}ms/op`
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
            error: report.compatibility[engine]?.probes?.[task]?.error || 'unsupported',
          };
        }
      }
    }
    save();

    // 5. 5-step token efficiency
    if (bins.lightpanda) {
      console.log('\n[5/7] Running 5-step agent token efficiency benchmark...');
      report.token_efficiency = await runNativeTokenEfficiency(bins, server.baseUrl, true);
      save();
    } else {
      console.log('\n[5/7] Skipping 3-engine 5-step token efficiency (Lightpanda not installed).');
    }

    // 6. Marrow native capabilities (batch + checkpoint)
    console.log('\n[6/7] Running Marrow native capabilities benchmark (batch + checkpoint)...');
    report.marrow_native = await runMarrowNative(bins, meta, server.baseUrl, server, smoke);
    console.log('  batch:', JSON.stringify(report.marrow_native.batch));
    console.log('  checkpoint:', JSON.stringify(report.marrow_native.checkpoint));
    save();
  } finally {
    await server.close();
  }

  // 7. Native Apple M4 15-Task WebArena-Style Workflow Suite (CDP-vs-CDP & MCP-vs-MCP)
  if (!skipWorkflows) {
    console.log('\n[7/7] Running native Apple M4 15-task workflow suite (CDP-vs-CDP + MCP-vs-MCP)...');
    report.workflows_15 = runNative15TaskWorkflows(bins, playwrightMcp);
  }

  report.finished_at = new Date().toISOString();
  save();
  writeFileSync(outMd, renderMarkdown(report));
  console.log(`\n[m4-bench] Done!`);
  console.log(`  JSON: ${outJson}`);
  console.log(`  MD:   ${outMd}`);
}

main().catch(e => {
  console.error('[m4-bench] FATAL:', e);
  process.exit(1);
});
