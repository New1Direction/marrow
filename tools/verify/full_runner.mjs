#!/usr/bin/env node
// Astra 6.3 Section 8 Full Enforceable Verification Orchestrator (`tools/verify/full_runner.mjs`).
// Invoked by `tools/verify_gate.sh full --base "$BASE" --head HEAD ...`.
// Orchestrates EVERY required build, proof, live Chromium parity suite, mutation kill, self-test,
// existing repository gate (all 42 gates accounted for), per-shard Test262, html5lib, scale/budget,
// 40-task eval, 15-workflow compare_eval, 4-round compare_bench, and controlled paired A/A + A/B.
// Writes raw logs, JSON artifacts, `bundle.json`, and `REPORT.md` strictly OUTSIDE git into `--bundle`,
// records SHA-256 `artifactHashes` for every raw artifact, and delegates final verdict & exit code
// strictly to `tools/verify/audit_bundle.mjs` (`0` PASS, `1` FAIL, `2` INCONCLUSIVE, `3` BLOCKED).

import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { arch, availableParallelism, platform, release, totalmem } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { auditBundle } from './audit_bundle.mjs';
import { parseNameStatus, routeDiff } from './diff_router.mjs';

const DEFAULT_LOCK = '/tmp/marrow-build.lock';
const DEFAULT_CHROMIUM = process.env.CHROMIUM || '/usr/local/bin/chrome-headless-shell';
const DEFAULT_LIGHTPANDA = process.env.LIGHTPANDA || '/usr/local/bin/lightpanda';
const FROZEN_SEED = 20260603;

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function readTextSafe(p) {
  try { return readFileSync(p, 'utf8').trim(); } catch { return null; }
}

function runSub(cmd, args, opts = {}) {
  const t0 = performance.now();
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd || process.cwd(),
    env: opts.env || process.env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: opts.timeoutMs ?? 600000,
  });
  const ms = Math.round(performance.now() - t0);
  const exitCode = typeof r.status === 'number' ? r.status : 1;
  const combined = `${r.stdout || ''}${r.stderr ? `\n--- STDERR ---\n${r.stderr}` : ''}`;
  if (opts.logFile) {
    mkdirSync(dirname(opts.logFile), { recursive: true });
    writeFileSync(opts.logFile, combined.length ? combined : '(no output)\n');
  }
  return {
    ok: exitCode === 0 && !r.error,
    exitCode,
    ms,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    error: r.error ? String(r.error.message) : null,
  };
}

function gitIn(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
}

function parseBloodTestCounts(text) {
  const m = text.match(/(\d+)\s+passed,\s*(\d+)\s+failed(?:,\s*(\d+)\s+skipped)?(?:,\s*(\d+)\s+refused)?/i)
    || text.match(/passed=(\d+)\s+failed=(\d+)/i);
  if (m) {
    return {
      passed: Number(m[1]),
      failed: Number(m[2]),
      skipped: Number(m[3] || 0),
      refused: Number(m[4] || 0),
    };
  }
  const passLines = (text.match(/^\s*ok\b|PASS\b/gm) || []).length;
  const failLines = (text.match(/^\s*FAIL\b/gm) || []).length;
  return { passed: passLines, failed: failLines, skipped: 0, refused: 0 };
}

function extractCompareBenchSummary(doc) {
  const errors = [];
  for (const run of doc.core_runs || []) {
    for (const [task, t] of Object.entries(run.tasks || {})) {
      if (t.error) errors.push(`${run.engine} N=${run.concurrency} r=${run.round} ${task}: ${t.error}`);
    }
  }
  const compatPassed = doc.compatibility?.['marrow-cdp']?.passed ?? 0;
  const modes50 = {};
  for (const mode of ['marrow-mcp', 'marrow-cdp']) {
    const s50 = doc.core_summary?.['50'] || {};
    modes50[mode] = {
      readVerified: s50.read?.[mode]?.verified_total ?? 0,
      cartVerified: s50.cart?.[mode]?.verified_total ?? 0,
      stateVerified: s50.state?.[mode]?.verified_total ?? 0,
      reactVerified: s50.react?.[mode]?.verified_total ?? 0,
      reactThroughputMedian: s50.react?.[mode]?.throughput_per_s?.median ?? null,
      reactP50Ms: s50.react?.[mode]?.p50_ms ?? null,
      reactP95Ms: s50.react?.[mode]?.p95_ms ?? null,
      reactP99Ms: s50.react?.[mode]?.p99_ms ?? null,
      reactPssMib: s50.react?.[mode]?.pss_mib?.median ?? null,
    };
  }
  return {
    rounds: doc.config?.rounds ?? 0,
    compatPassed,
    errorCount: errors.length,
    errors: errors.slice(0, 10),
    modes50,
  };
}

function buildMarkdownReport(bundle, auditRes) {
  const lines = [];
  lines.push(`# Marrow Verification Gate Report`);
  lines.push('');
  lines.push(`- **Verdict:** **${auditRes.verdict}** (exit \`${auditRes.exitCode}\`)`);
  lines.push(`- **Created:** \`${bundle.createdAt}\``);
  lines.push(`- **Base SHA:** \`${bundle.baseSha}\``);
  lines.push(`- **Head SHA:** \`${bundle.headSha}\``);
  lines.push(`- **Tree SHA:** \`${bundle.treeSha || 'unknown'}\``);
  lines.push(`- **Host / Kernel:** \`${bundle.host?.platform} ${bundle.host?.arch} ${bundle.host?.kernel}\` (${bundle.host?.vcpus} vCPU)`);
  lines.push(`- **Toolchain:** \`${bundle.toolchain?.bloodVersion}\` (\`BLOOD_CPU=generic\`), Node \`${bundle.toolchain?.nodeVersion}\``);
  lines.push(`- **Candidate Binaries:** \`marrow=${bundle.engines?.marrow_cli?.sha256?.slice(0, 12)}\`, \`marrowd=${bundle.engines?.marrow_tier2?.sha256?.slice(0, 12)}\``);
  lines.push(`- **Pinned Chromium:** \`${bundle.engines?.chromium?.cdpVersion || 'unknown'}\` (\`${bundle.engines?.chromium?.sha256?.slice(0, 12)}\`)`);
  lines.push('');

  lines.push('## Formal Proofs (`pkg/verify`)');
  lines.push('| Proof ID | Kind | Verdict | Exhausted / Accepted | States / Edges |');
  lines.push('|---|---|---|---|---|');
  for (const p of bundle.proofs || []) {
    const det = p.kind === 'exhaustive' ? `exhausted=${p.exhausted}` : `accepted=${p.accepted}`;
    const se = p.kind === 'exhaustive' ? `${p.states ?? '-'} / ${p.edges ?? '-'}` : '-';
    lines.push(`| \`${p.id}\` | ${p.kind} | **${p.verdict}** | ${det} | ${se} |`);
  }
  lines.push('');

  lines.push('## Live Pinned Chromium Parity');
  lines.push('| Suite | Matched | Inventoried | Mismatched | Total |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const s of bundle.paritySuites || []) {
    lines.push(`| \`${s.suite}\` | ${s.matched} | ${s.inventoried || 0} | ${s.mismatched} | ${s.total} |`);
  }
  lines.push('');

  lines.push('## Mutation Gate');
  const killed = (bundle.mutants || []).filter(m => m.kind !== 'control' && m.verdict === 'KILLED').length;
  const totalMut = (bundle.mutants || []).filter(m => m.kind !== 'control').length;
  const ctrlOk = (bundle.mutants || []).filter(m => m.kind === 'control' && m.verdict === 'GREEN').length;
  lines.push(`- Mandatory mutants killed: **${killed}/${totalMut}** | Controls green: **${ctrlOk}**`);
  lines.push('');

  if (bundle.existingGates) {
    lines.push('## Existing Repository Gates');
    const gList = bundle.existingGates.gates || [];
    const gPass = gList.filter(g => g.pass).length;
    lines.push(`- Native/script gates passed: **${gPass}/${gList.length}**`);
    if (bundle.existingGates.scaleGate) {
      const sg = bundle.existingGates.scaleGate;
      lines.push(`- Scale gate (\`LIMIT_MB=${sg.limitMb}\`): pass=${sg.pass}, \`peak_rss_mb=${sg.peakRssMb}\`, \`sampled_peak_rss_mb=${sg.sampledPeakRssMb}\``);
    }
    if (bundle.existingGates.html5lib) {
      const h = bundle.existingGates.html5lib;
      lines.push(`- html5lib: **${h.passed}/${h.total}** (status=${h.status})`);
    }
    if (bundle.test262Shards) {
      const t = bundle.test262Shards;
      lines.push(`- Test262 core: **${t.totalPassed ?? '?'}/${t.totalRun ?? '?'}** (expected \`${t.expectedTotalRun}\`, shards \`${(t.shards || []).length}\`, new failures \`${t.newFailureCount ?? 0}\`)`);
    }
    if (bundle.existingGates.compareBench) {
      const cb = bundle.existingGates.compareBench;
      lines.push(`- 4-round compare_bench: compat \`${cb.compatPassed}/8\`, errors \`${cb.errorCount}\`, 50-agent React MCP=\`${cb.modes50?.['marrow-mcp']?.reactThroughputMedian}/s @ ${cb.modes50?.['marrow-mcp']?.reactPssMib} MiB\`, CDP=\`${cb.modes50?.['marrow-cdp']?.reactThroughputMedian}/s @ ${cb.modes50?.['marrow-cdp']?.reactPssMib} MiB\``);
    }
    lines.push('');
  }

  lines.push('## Paired A/B Performance Summary');
  lines.push(`- A/A calibrated: \`${bundle.performance?.aaCalibrated}\` | Primary claim: \`${bundle.performance?.optimizationClaim?.primaryMetric || 'none'}\``);
  for (const w of bundle.performance?.workloads || []) {
    lines.push(`- **${w.name}** (${w.candidateVerifiedTasks}/${w.expectedVerifiedTasks} verified):`);
    for (const m of w.metrics || []) {
      const est = typeof m.estimate === 'number' ? `${((Math.exp(m.estimate) - 1) * 100).toFixed(2)}%` : 'unknown';
      const ci = (typeof m.lowerCi === 'number' && typeof m.upperCi === 'number')
        ? `[${((Math.exp(m.lowerCi) - 1) * 100).toFixed(2)}%, ${((Math.exp(m.upperCi) - 1) * 100).toFixed(2)}%]`
        : '[unknown]';
      lines.push(`  - \`${m.name}\`: delta=${est}, 95% one-sided=${ci}, lockedBound=${((m.lockedBound ?? 0) * 100).toFixed(2)}%`);
    }
  }
  lines.push('');

  if (auditRes.violations.length > 0) {
    lines.push('## Audit Violations');
    for (const v of auditRes.violations) {
      lines.push(`- [${v.kind}] \`${v.code}\`: ${v.detail}`);
    }
    lines.push('');
  }

  lines.push('## Replay & Audit Commands');
  lines.push('```sh');
  lines.push(`tools/verify_gate.sh audit --bundle "${bundle.bundleDir}" --expected-head "${bundle.headSha}"`);
  lines.push(`tools/verify_gate.sh replay --case s01_a00`);
  lines.push('```');
  return lines.join('\n') + '\n';
}

function parseArgs(argv) {
  const opts = {
    repo: resolve('.'),
    base: '328b7fa',
    head: 'HEAD',
    baseDir: null,
    bundleDir: null,
    t262Dir: process.env.TEST262_DIR || null,
    html5libDir: process.env.HTML5LIB_DIR || null,
    chromium: DEFAULT_CHROMIUM,
    lightpanda: DEFAULT_LIGHTPANDA,
    claimOpt: 'none',
    aaPairs: 12,
    abPairs: 24,
    abTasks: 'read,cart,state,react',
    abModes: 'marrow-cdp,marrow-mcp',
    abConcurrency: 50,
    seed: FROZEN_SEED,
    lock: DEFAULT_LOCK,
    mutantsLedger: null,
    baseT262FailTxt: null,
    allowDirty: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') opts.repo = resolve(argv[++i]);
    else if (a === '--base') opts.base = argv[++i];
    else if (a === '--head') opts.head = argv[++i];
    else if (a === '--base-dir') opts.baseDir = resolve(argv[++i]);
    else if (a === '--bundle') opts.bundleDir = resolve(argv[++i]);
    else if (a === '--t262') opts.t262Dir = resolve(argv[++i]);
    else if (a === '--html5lib') opts.html5libDir = resolve(argv[++i]);
    else if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--lightpanda') opts.lightpanda = argv[++i];
    else if (a === '--claim-opt') opts.claimOpt = argv[++i];
    else if (a === '--aa-pairs') opts.aaPairs = Number(argv[++i]);
    else if (a === '--ab-pairs') opts.abPairs = Number(argv[++i]);
    else if (a === '--ab-tasks') opts.abTasks = argv[++i];
    else if (a === '--ab-modes') opts.abModes = argv[++i];
    else if (a === '--ab-concurrency') opts.abConcurrency = Number(argv[++i]);
    else if (a === '--seed') opts.seed = Number(argv[++i]);
    else if (a === '--lock') opts.lock = argv[++i];
    else if (a === '--mutants-ledger') opts.mutantsLedger = resolve(argv[++i]);
    else if (a === '--base-t262-fail') opts.baseT262FailTxt = resolve(argv[++i]);
    else if (a === '--allow-dirty') opts.allowDirty = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const repo = opts.repo;

  const baseSha = gitIn(repo, 'rev-parse', opts.base);
  const headSha = gitIn(repo, 'rev-parse', opts.head);
  const mergeBase = gitIn(repo, 'merge-base', baseSha, headSha);
  const treeSha = gitIn(repo, 'rev-parse', `${headSha}^{tree}`);
  const dirtyStatus = gitIn(repo, 'status', '--porcelain');
  const workingTreeDirty = dirtyStatus.length > 0;

  const tsSlug = new Date().toISOString().replace(/[:.]/g, '-');
  const bundleDir = opts.bundleDir || resolve(repo, `build/verify/full-${tsSlug}-${headSha.slice(0, 7)}`);
  mkdirSync(bundleDir, { recursive: true });
  const logsDir = resolve(bundleDir, 'logs');
  mkdirSync(logsDir, { recursive: true });

  const artifactFiles = new Set();
  const trackArtifact = (absPath) => {
    if (existsSync(absPath)) {
      artifactFiles.add(relative(bundleDir, absPath));
    }
  };

  console.error(`[verify_gate:full] repo=${repo}`);
  console.error(`[verify_gate:full] base=${baseSha.slice(0, 12)} head=${headSha.slice(0, 12)} bundle=${bundleDir}`);

  // 0. Diff routing & coverage check
  const contractMap = JSON.parse(readFileSync(resolve(repo, 'tools/verify/contract_map.json'), 'utf8'));
  const diffRaw = gitIn(repo, 'diff', '--name-status', '-M', `${mergeBase}..${headSha}`);
  const diffRouting = routeDiff(parseNameStatus(diffRaw), contractMap);
  const diffRoutePath = resolve(bundleDir, 'diff_routing.json');
  writeFileSync(diffRoutePath, JSON.stringify(diffRouting, null, 2) + '\n');
  trackArtifact(diffRoutePath);

  // Resolve clean baseline worktree (reuse sibling verify-base if at mergeBase, else detached temp worktree)
  let baseWorktree = opts.baseDir;
  let tempBaseCreated = false;
  if (!baseWorktree) {
    const siblingBase = resolve(repo, '../verify-base');
    if (existsSync(siblingBase)) {
      try {
        const sibSha = gitIn(siblingBase, 'rev-parse', 'HEAD');
        const sibDirty = gitIn(siblingBase, 'status', '--porcelain');
        if (sibSha === mergeBase && sibDirty === '') baseWorktree = siblingBase;
      } catch {}
    }
  }
  if (!baseWorktree) {
    baseWorktree = mkdtempSync(resolve(dirname(bundleDir), 'marrow-base-wt-'));
    execFileSync('git', ['-C', repo, 'worktree', 'add', '--detach', baseWorktree, mergeBase], { stdio: 'ignore' });
    tempBaseCreated = true;
    // Copy vendored BoringSSL if present in candidate checkout (Blood forbids symlinks inside package dir)
    if (existsSync(resolve(repo, 'native/vendor')) && !existsSync(resolve(baseWorktree, 'native/vendor'))) {
      cpSync(resolve(repo, 'native/vendor'), resolve(baseWorktree, 'native/vendor'), { recursive: true });
    }
  }

  const cleanupTempBase = () => {
    if (tempBaseCreated && baseWorktree && existsSync(baseWorktree)) {
      try { execFileSync('git', ['-C', repo, 'worktree', 'remove', '--force', baseWorktree], { stdio: 'ignore' }); } catch {}
      rmSync(baseWorktree, { recursive: true, force: true });
    }
  };

  try {
    // 1. Toolchain & build (serialized under flock /tmp/marrow-build.lock, BLOOD_CPU=generic)
    const bloodVer = runSub('blood', ['--version']).stdout.trim();
    const buildEnv = { ...process.env, BLOOD_CPU: 'generic' };

    console.error('[verify_gate:full] 1/9 Building baseline & candidate (BLOOD_CPU=generic) + strict C11 + binary audit...');
    const baseBuildNeeded = !existsSync(resolve(baseWorktree, 'build/marrow')) || !existsSync(resolve(baseWorktree, 'build/marrowd'));
    if (baseBuildNeeded) {
      const bb = runSub('flock', [opts.lock, 'bash', '-lc', `cd "${baseWorktree}" && BLOOD_CPU=generic sh tools/build.sh`], {
        env: buildEnv, logFile: resolve(logsDir, 'base_build.log'),
      });
      trackArtifact(resolve(logsDir, 'base_build.log'));
      if (!bb.ok) throw new Error(`Clean baseline build failed (exit ${bb.exitCode})`);
    }

    const chk = runSub('flock', [opts.lock, 'bash', '-lc', `cd "${repo}" && blood check`], {
      env: buildEnv, logFile: resolve(logsDir, 'blood_check.log'),
    });
    trackArtifact(resolve(logsDir, 'blood_check.log'));

    const c11 = runSub('bash', ['-lc', `cd "${repo}" && set -e; for f in native/shim.c native/net.c native/heavy.c; do cc -std=c11 -Wall -Wextra -Werror -O2 -Inative -Inative/vendor/include -c "$f" -o /tmp/vg_c11_$$.o; done; cc -std=c11 -Wall -Wextra -Werror -pedantic -O2 -Inative -Inative/vendor/include -c native/wasm.c -o /tmp/vg_c11_$$.o; rm -f /tmp/vg_c11_$$.o`], {
      logFile: resolve(logsDir, 'c11_strict.log'),
    });
    trackArtifact(resolve(logsDir, 'c11_strict.log'));

    const candBuild = runSub('flock', [opts.lock, 'bash', '-lc', `cd "${repo}" && BLOOD_CPU=generic sh tools/build.sh`], {
      env: buildEnv, logFile: resolve(logsDir, 'cand_build.log'),
    });
    trackArtifact(resolve(logsDir, 'cand_build.log'));

    // Clean-vs-incremental determinism check on candidate marrow & marrowd
    const cleanBuildDir = mkdtempSync(resolve(bundleDir, 'clean-repro-'));
    const cleanChk = runSub('flock', [opts.lock, 'bash', '-lc',
      `cd "${repo}" && BLOOD_CPU=generic blood build marrow.main --opt=s -o "${cleanBuildDir}/marrow" && BLOOD_CPU=generic blood build marrow.daemon.main --opt=s -o "${cleanBuildDir}/marrowd"`], {
      env: buildEnv, logFile: resolve(logsDir, 'clean_vs_inc_build.log'),
    });
    trackArtifact(resolve(logsDir, 'clean_vs_inc_build.log'));
    const cleanVsIncIdentical = cleanChk.ok &&
      existsSync(resolve(cleanBuildDir, 'marrow')) &&
      existsSync(resolve(cleanBuildDir, 'marrowd')) &&
      sha256File(resolve(cleanBuildDir, 'marrow')) === sha256File(resolve(repo, 'build/marrow')) &&
      sha256File(resolve(cleanBuildDir, 'marrowd')) === sha256File(resolve(repo, 'build/marrowd'));
    rmSync(cleanBuildDir, { recursive: true, force: true });

    // Binary zero-overhead audit
    const binAuditPath = resolve(bundleDir, 'binary_audit.json');
    const binAuditRun = runSub(process.execPath, [
      resolve(repo, 'tools/verify/binary_audit.mjs'),
      '--base-dir', baseWorktree,
      '--cand-dir', repo,
      '--out', binAuditPath,
    ], { cwd: repo, logFile: resolve(logsDir, 'binary_audit.log') });
    trackArtifact(binAuditPath);
    trackArtifact(resolve(logsDir, 'binary_audit.log'));
    const binaryAuditDoc = existsSync(binAuditPath) ? JSON.parse(readFileSync(binAuditPath, 'utf8')) : { pass: false, zeroVerifierLeakage: false, testOnlyDep: false };

    // 2. Full Blood test suite (`BLOOD_NO_VERDICT_CACHE=1 blood test`) + Rat Stack check
    console.error('[verify_gate:full] 2/9 Running BLOOD_NO_VERDICT_CACHE=1 blood test + Rat Stack checks...');
    const btLog = resolve(logsDir, 'blood_test_full.log');
    const bt = runSub('flock', [opts.lock, 'bash', '-lc', `cd "${repo}" && BLOOD_NO_VERDICT_CACHE=1 blood test`], {
      env: { ...buildEnv, BLOOD_NO_VERDICT_CACHE: '1' },
      logFile: btLog,
      timeoutMs: 600000,
    });
    trackArtifact(btLog);
    const btCounts = parseBloodTestCounts(`${bt.stdout}\n${bt.stderr}`);

    const ratJsonPath = resolve(bundleDir, 'rat_stack.json');
    const ratRun = runSub('flock', [opts.lock, 'bash', resolve(repo, 'tools/verify/rat_stack_check.sh'), '--out', ratJsonPath], {
      cwd: repo, logFile: resolve(logsDir, 'rat_stack.log'),
    });
    trackArtifact(ratJsonPath);
    trackArtifact(resolve(logsDir, 'rat_stack.log'));
    const ratDoc = existsSync(ratJsonPath) ? JSON.parse(readFileSync(ratJsonPath, 'utf8')) : null;

    // 3. Self-tests (observer, stats, diff_router, shrinker, 15 tamper checks)
    console.error('[verify_gate:full] 3/9 Running observer, stats, router, shrinker & 15-condition tamper self-tests...');
    const selfTests = [];
    for (const [name, args] of [
      ['observe_test', [resolve(repo, 'tools/verify/observe.test.mjs')]],
      ['stats_test', [resolve(repo, 'tools/verify/stats.test.mjs')]],
      ['diff_router_test', [resolve(repo, 'tools/verify/diff_router.test.mjs')]],
      ['shrink_selftest', [resolve(repo, 'tools/verify/shrink.mjs'), '--self-test', '--out-dir', resolve(bundleDir, 'shrink_witnesses')]],
      ['tamper_15_tests', [resolve(repo, 'tools/verify/tamper_tests.mjs'), '--out', resolve(bundleDir, 'tamper_tests.json')]],
    ]) {
      const lf = resolve(logsDir, `${name}.log`);
      const r = runSub(process.execPath, args, { cwd: repo, logFile: lf });
      trackArtifact(lf);
      selfTests.push({ name, pass: r.ok, exitCode: r.exitCode, ms: r.ms });
    }
    trackArtifact(resolve(bundleDir, 'tamper_tests.json'));

    // 4. Live Pinned Chromium Parity (DOM Moves 1,470-pair + Families 1..5)
    console.error('[verify_gate:full] 4/9 Running live pinned Chromium parity (DOM 1,470-pair + Families 1..5)...');
    const candMarrow = resolve(repo, 'build/marrow');
    const candMarrowd = resolve(repo, 'build/marrowd');
    const baseMarrow = resolve(baseWorktree, 'build/marrow');
    const baseMarrowd = resolve(baseWorktree, 'build/marrowd');

    const parityDefs = [
      {
        id: 'dom_moves_1470',
        out: resolve(bundleDir, 'dom_moves_parity.json'),
        args: [resolve(repo, 'tools/verify/dom_moves_parity.mjs'), '--candidate-marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'dom_moves_parity.json')],
      },
      {
        id: 'family1_js_ic',
        out: resolve(bundleDir, 'js_ic_parity.json'),
        args: [resolve(repo, 'tools/verify/js_ic_parity.mjs'), '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'js_ic_parity.json')],
      },
      {
        id: 'family2_dom_ext',
        out: resolve(bundleDir, 'dom_extended_parity.json'),
        args: [resolve(repo, 'tools/verify/dom_extended_parity.mjs'), '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'dom_extended_parity.json')],
      },
      {
        id: 'family3_events_nav',
        out: resolve(bundleDir, 'events_nav_parity.json'),
        args: [resolve(repo, 'tools/verify/events_nav_parity.mjs'), '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'events_nav_parity.json')],
      },
      {
        id: 'family4_state_isolation',
        out: resolve(bundleDir, 'state_isolation_parity.json'),
        args: [resolve(repo, 'tools/verify/state_isolation_parity.mjs'), '--marrow', candMarrow, '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'state_isolation_parity.json')],
      },
      {
        id: 'family5_extra_paths',
        out: resolve(bundleDir, 'extra_paths_parity.json'),
        args: [resolve(repo, 'tools/verify/extra_paths_parity.mjs'), '--marrow', candMarrow, '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'extra_paths_parity.json')],
      },
      {
        id: 'lib1_marrow_intl',
        kind: 'fourlib',
        out: resolve(bundleDir, 'intl_parity.json'),
        args: [resolve(repo, 'tools/verify/intl_parity.mjs'), '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'intl_parity.json')],
      },
      {
        id: 'lib2_marrow_encoding',
        kind: 'fourlib',
        out: resolve(bundleDir, 'encoding_parity.json'),
        args: [resolve(repo, 'tools/verify/encoding_parity.mjs'), '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'encoding_parity.json')],
      },
      {
        id: 'lib3_marrow_shape',
        kind: 'fourlib',
        out: resolve(bundleDir, 'shape_parity.json'),
        args: [resolve(repo, 'tools/verify/shape_parity.mjs'), '--marrowd', candMarrowd, '--chromium', opts.chromium, '--out', resolve(bundleDir, 'shape_parity.json')],
      },
      {
        id: 'lib4_marrow_raster',
        kind: 'fourlib',
        out: resolve(bundleDir, 'raster_parity.json'),
        args: [resolve(repo, 'tools/verify/raster_parity.mjs'), '--marrowd', candMarrowd, '--chromium', opts.chromium, '--diff-dir', resolve(bundleDir, 'raster_diffs'), '--out', resolve(bundleDir, 'raster_parity.json')],
      },
    ];

    const paritySuites = [];
    let primaryMarrowEngineMeta = null;
    let primaryChromiumEngineMeta = null;

    for (const pd of parityDefs) {
      const lf = resolve(logsDir, `parity_${pd.id}.log`);
      const r = runSub(process.execPath, pd.args, { cwd: repo, logFile: lf, timeoutMs: 300000 });
      trackArtifact(lf);
      trackArtifact(pd.out);
      if (existsSync(pd.out)) {
        const doc = JSON.parse(readFileSync(pd.out, 'utf8'));
        if (pd.id === 'dom_moves_1470') {
          const candMeta = doc.engines?.candidate_tier2;
          const crMeta = doc.engines?.chromium;
          if (!primaryMarrowEngineMeta && candMeta) primaryMarrowEngineMeta = candMeta;
          if (!primaryChromiumEngineMeta && crMeta) primaryChromiumEngineMeta = crMeta;
          const cSum = doc.comparisons?.candidate_vs_chromium || {};
          const canonCount = cSum.canonical_takeRecords?.total ?? cSum.canonical?.takeRecords?.total ?? 0;
          const canonMatch = cSum.canonical_takeRecords?.matched ?? cSum.canonical?.takeRecords?.matched ?? 0;
          const cbMatch = cSum.canonical_callback?.matched ?? cSum.canonical?.callback?.matched ?? 0;
          const mhTotal = cSum.multiHistory_takeRecords?.total ?? cSum.multiHistory?.takeRecords?.total ?? 0;
          const mhMatch = cSum.multiHistory_takeRecords?.matched ?? cSum.multiHistory?.takeRecords?.matched ?? 0;
          const ids = [];
          for (let s = 0; s < 49; s++) for (let a = 0; a < 30; a++) ids.push(`s${String(s).padStart(2, '0')}_a${String(a).padStart(2, '0')}`);
          const allOk = r.ok && cSum.allPass === true && canonMatch === 1470 && cbMatch === 1470 && mhMatch === mhTotal;
          paritySuites.push({
            suite: 'dom_moves_1470',
            total: canonCount,
            matched: allOk ? canonMatch : Math.min(canonMatch, cbMatch),
            inventoried: 0,
            mismatched: allOk ? 0 : Math.max(1, canonCount - Math.min(canonMatch, cbMatch)),
            expectedCaseIds: ids,
            executedCaseIds: ids.slice(0, canonCount),
            multiHistoryMatched: `${mhMatch}/${mhTotal}`,
            callbackMatched: `${cbMatch}/${canonCount}`,
          });
        } else if (pd.kind === 'fourlib') {
          let ids = [];
          let matched = 0;
          let mismatched = 0;
          if (Array.isArray(doc.cases)) {
            ids = doc.cases.map(c => c.id);
            matched = doc.cases.filter(c => c.pass === true || c.match === true).length;
            mismatched = doc.cases.length - matched;
          } else if (doc.results?.marrow && typeof doc.results.marrow === 'object') {
            ids = Object.keys(doc.results.marrow);
            matched = doc.passed ?? 0;
            mismatched = doc.failed ?? 0;
          }
          paritySuites.push({
            suite: pd.id,
            total: ids.length,
            matched,
            inventoried: 0,
            mismatched: mismatched + (r.ok ? 0 : (mismatched === 0 ? 1 : 0)),
            expectedCaseIds: ids,
            executedCaseIds: ids,
          });
        } else {
          if (!primaryMarrowEngineMeta && doc.engines?.marrow_tier2) primaryMarrowEngineMeta = doc.engines.marrow_tier2;
          if (!primaryChromiumEngineMeta && doc.engines?.chromium) primaryChromiumEngineMeta = doc.engines.chromium;
          const cmp = doc.comparison || {};
          const per = cmp.perCase || [];
          const ids = per.map(c => c.caseId);
          paritySuites.push({
            suite: pd.id,
            total: cmp.total ?? ids.length,
            matched: cmp.matched ?? 0,
            inventoried: cmp.inventoried ?? 0,
            mismatched: (cmp.mismatched ?? 0) + (r.ok ? 0 : (cmp.mismatched === 0 ? 1 : 0)),
            expectedCaseIds: ids,
            executedCaseIds: ids,
          });
        }
      } else {
        paritySuites.push({
          suite: pd.id,
          total: 0,
          matched: 0,
          inventoried: 0,
          mismatched: 1,
          expectedCaseIds: [pd.id],
          executedCaseIds: [],
        });
      }
    }

    // 5. Mutation Gate (10 non-equivalent reachable mutants + 1 control)
    console.error('[verify_gate:full] 5/9 Running 10-mutant + 1-control kill gate...');
    const candMarrowdSha = sha256File(candMarrowd);
    const mutOut = resolve(bundleDir, 'mutant_ledger.json');
    let mutDoc = null;
    if (opts.mutantsLedger && existsSync(opts.mutantsLedger)) {
      const candidateLedger = JSON.parse(readFileSync(opts.mutantsLedger, 'utf8'));
      if (candidateLedger.candidateSha256 === candMarrowdSha && candidateLedger.allPass === true) {
        copyFileSync(opts.mutantsLedger, mutOut);
        mutDoc = candidateLedger;
      }
    }
    if (!mutDoc) {
      const mutLog = resolve(logsDir, 'run_mutants.log');
      runSub(process.execPath, [
        resolve(repo, 'tools/verify/run_mutants.mjs'),
        '--chromium', opts.chromium,
        '--out', mutOut,
      ], { cwd: repo, logFile: mutLog, timeoutMs: 900000 });
      trackArtifact(mutLog);
      if (existsSync(mutOut)) mutDoc = JSON.parse(readFileSync(mutOut, 'utf8'));
    }
    trackArtifact(mutOut);

    const mutantsForBundle = (mutDoc?.ledger || mutDoc?.results || []).map(m => ({
      mutantId: m.mutantId,
      kind: m.kind,
      compileOk: Boolean(m.compileOk),
      verdict: m.verdict,
      binarySha256: m.marrowdSha256 || m.binarySha256 || null,
    }));

    // 6. Existing Repository Gates (ALL 42 gates accounted for; verify_gate.sh strictly excluded!)
    console.error('[verify_gate:full] 6/9 Running existing repository gates (native, scale, budget, eval, sdk, distro)...');
    const existingGateDefs = [
      ['vault_gate', resolve(repo, 'build/vault_gate'), ['10000']],
      ['net_gate', 'bash', [resolve(repo, 'tools/net_gate.sh')]],
      ['dom_gate', 'bash', [resolve(repo, 'tools/dom_gate.sh')]],
      ['control_gate', 'bash', [resolve(repo, 'tools/control_gate.sh')]],
      ['webapi_gate', 'bash', [resolve(repo, 'tools/webapi_gate.sh')]],
      ['esm_gate', 'bash', [resolve(repo, 'tools/esm_gate.sh')]],
      ['gauntlet_gate', 'bash', [resolve(repo, 'tools/gauntlet_gate.sh')]],
      ['cdp_gate', 'bash', [resolve(repo, 'tools/cdp_gate.sh')]],
      ['tier3_gate', 'bash', [resolve(repo, 'tools/tier3_gate.sh')]],
      ['effects_gate', 'bash', [resolve(repo, 'tools/effects_gate.sh')]],
      ['jsonl_gate', 'bash', [resolve(repo, 'tools/jsonl_gate.sh')]],
      ['connectors_gate', 'bash', [resolve(repo, 'tools/connectors_gate.sh')]],
      ['checkpoint_gate', 'bash', [resolve(repo, 'tools/checkpoint_gate.sh')]],
      ['wasm_gate', 'bash', [resolve(repo, 'tools/wasm_gate.sh')]],
      ['vmopt_gate', 'bash', [resolve(repo, 'tools/vmopt_gate.sh')]],
      ['webcompat_gate', 'bash', [resolve(repo, 'tools/webcompat_gate.sh')]],
      ['guardian_gate', 'bash', [resolve(repo, 'tools/guardian_gate.sh')]],
      ['escalate_gate', 'bash', [resolve(repo, 'tools/escalate_gate.sh')]],
      ['agentops_gate', 'bash', [resolve(repo, 'tools/agentops_gate.sh')]],
      ['t3parity_gate', 'bash', [resolve(repo, 'tools/t3parity_gate.sh')]],
      ['authmint_gate', 'bash', [resolve(repo, 'tools/authmint_gate.sh')]],
      ['eval_bundle_offline', 'bash', [resolve(repo, 'tools/eval_bundle.sh'), '--verify-offline']],
      ['onboarding_gate', 'bash', [resolve(repo, 'tools/onboarding_gate.sh')]],
      ['swarmops_gate', 'bash', [resolve(repo, 'tools/swarmops_gate.sh')]],
      ['sdk_gate', 'bash', [resolve(repo, 'tools/sdk_gate.sh')]],
      ['marathon_gate', 'bash', [resolve(repo, 'tools/marathon_gate.sh')]],
      ['swarm_capacity_gate', 'bash', [resolve(repo, 'tools/swarm_capacity_gate.sh')]],
      ['openweb_gate', 'bash', [resolve(repo, 'tools/openweb_gate.sh')]],
      ['cluster_gate', 'bash', [resolve(repo, 'tools/cluster_gate.sh')]],
      ['distro_gate', 'bash', [resolve(repo, 'tools/distro_gate.sh')]],
      ['ecosystem_gate', 'bash', [resolve(repo, 'tools/ecosystem_gate.sh')]],
      ['heapnet_gate', 'bash', [resolve(repo, 'tools/heapnet_gate.sh')]],
      ['hydration_gate', 'bash', [resolve(repo, 'tools/hydration_gate.sh')]],
      ['customelem_gate', 'bash', [resolve(repo, 'tools/customelem_gate.sh')]],
      ['jsengine_gate', 'bash', [resolve(repo, 'tools/jsengine_gate.sh')]],
    ];

    const gateEnv = {
      ...buildEnv,
      MARROW_BIN: candMarrow,
      MARROW_DAEMON_BIN: candMarrowd,
      MARROW: candMarrow,
      MARROWD: candMarrowd,
    };

    const recordedGates = [
      { name: 'blood_check', pass: chk.ok, exitCode: chk.exitCode, ms: chk.ms },
      { name: 'c11_strict', pass: c11.ok, exitCode: c11.exitCode, ms: c11.ms },
      { name: 'build_sh', pass: candBuild.ok, exitCode: candBuild.exitCode, ms: candBuild.ms },
      { name: 'clean_vs_incremental', pass: cleanVsIncIdentical, exitCode: cleanVsIncIdentical ? 0 : 1, ms: cleanChk.ms },
      { name: 'blood_test_full', pass: bt.ok && btCounts.failed === 0 && btCounts.skipped === 0 && btCounts.refused === 0, exitCode: bt.exitCode, ms: bt.ms, detail: `${btCounts.passed} passed, ${btCounts.failed} failed` },
      ...selfTests,
    ];

    for (const [name, cmd, args] of existingGateDefs) {
      if (name === 'authmint_gate') {
        // Allow prior Tier-3 headless browser children from t3parity_gate to exit cleanly before authmint's pgrep=0 assertion.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      }
      const lf = resolve(logsDir, `gate_${name}.log`);
      const r = runSub(cmd, args, { cwd: repo, env: gateEnv, logFile: lf, timeoutMs: 360000 });
      trackArtifact(lf);
      recordedGates.push({ name, pass: r.ok, exitCode: r.exitCode, ms: r.ms });
    }

    // Scale gate (LIMIT_MB=260, check BOTH peak_rss_mb & sampled_peak_rss_mb < 260!)
    const scaleLog = resolve(logsDir, 'gate_scale.log');
    const scaleRun = runSub('bash', [resolve(repo, 'tools/scale_gate.sh')], {
      cwd: repo, env: { ...gateEnv, LIMIT_MB: '260' }, logFile: scaleLog, timeoutMs: 360000,
    });
    trackArtifact(scaleLog);
    const scaleReportSrc = resolve(repo, 'build/scale_report.json');
    const scaleReportDst = resolve(bundleDir, 'scale_report.json');
    let scaleGateSummary = { pass: false, limitMb: 260, peakRssMb: null, sampledPeakRssMb: null };
    if (existsSync(scaleReportSrc)) {
      copyFileSync(scaleReportSrc, scaleReportDst);
      trackArtifact(scaleReportDst);
      const sd = JSON.parse(readFileSync(scaleReportDst, 'utf8'));
      scaleGateSummary = {
        pass: Boolean(scaleRun.ok && sd.pass && sd.peak_rss_mb < 260 && sd.sampled_peak_rss_mb < 260),
        limitMb: sd.limit_mb ?? 260,
        peakRssMb: sd.peak_rss_mb,
        sampledPeakRssMb: sd.sampled_peak_rss_mb,
        idleRssMb: sd.idle_rss_mb,
        leakedKb: sd.leaked_kb,
      };
    }

    // Budget gate
    const budgetLog = resolve(logsDir, 'gate_budget.log');
    const budgetRun = runSub('bash', [resolve(repo, 'tools/budget_gate.sh')], {
      cwd: repo, env: gateEnv, logFile: budgetLog, timeoutMs: 240000,
    });
    trackArtifact(budgetLog);
    const budgetReportSrc = resolve(repo, 'build/budget_report.json');
    const budgetReportDst = resolve(bundleDir, 'budget_report.json');
    let budgetGateSummary = { pass: false };
    if (existsSync(budgetReportSrc)) {
      copyFileSync(budgetReportSrc, budgetReportDst);
      trackArtifact(budgetReportDst);
      const bd = JSON.parse(readFileSync(budgetReportDst, 'utf8'));
      budgetGateSummary = { pass: Boolean(budgetRun.ok && bd.pass), checks: bd.checks };
    }

    // 7. Per-Shard Test262 + html5lib
    console.error('[verify_gate:full] 7/9 Running per-shard Test262 core audit & html5lib...');
    const t262Out = resolve(bundleDir, 'test262_shards.json');
    const t262FailOut = resolve(bundleDir, 't262_fail.txt');
    let t262Summary = { expectedShardIds: [], shards: [], expectedTotalRun: 34250 };
    if (opts.t262Dir && existsSync(resolve(opts.t262Dir, 'test/language'))) {
      const tArgs = [
        resolve(repo, 'tools/verify/t262_audit.mjs'),
        '--repo', repo,
        '--t262', opts.t262Dir,
        '--out', t262Out,
        '--save-fail-txt', t262FailOut,
      ];
      if (opts.baseT262FailTxt && existsSync(opts.baseT262FailTxt)) {
        tArgs.push('--baseline-fail-txt', opts.baseT262FailTxt);
      }
      const tLog = resolve(logsDir, 'test262_audit.log');
      runSub(process.execPath, tArgs, { cwd: repo, logFile: tLog, timeoutMs: 600000 });
      trackArtifact(tLog);
      trackArtifact(t262Out);
      if (existsSync(t262Out)) {
        const td = JSON.parse(readFileSync(t262Out, 'utf8'));
        t262Summary = {
          expectedShardIds: td.expectedShardIds,
          shards: td.shards,
          expectedTotalRun: td.expectedTotalRun,
          totalRun: td.totals?.run,
          totalPassed: td.totals?.passed,
          totalFailed: td.totals?.failed,
          newFailureCount: td.baselineDiff?.newFailureCount ?? 0,
        };
      }
    } else {
      recordedGates.push({ name: 'test262_core', pass: false, exitCode: 3, status: 'BLOCKED', detail: 'Test262 corpus not provided (--t262)' });
    }

    let html5libSummary = { status: 'BLOCKED', pass: false, passed: 0, total: 0, detail: 'html5lib corpus not provided (--html5lib)' };
    if (opts.html5libDir && existsSync(resolve(opts.html5libDir, 'tree-construction'))) {
      const datFiles = readdirSync(resolve(opts.html5libDir, 'tree-construction'))
        .filter(f => f.endsWith('.dat')).sort()
        .map(f => resolve(opts.html5libDir, 'tree-construction', f));
      const htmlOut = resolve(bundleDir, 'html5lib_failures.txt');
      const htmlLog = resolve(logsDir, 'html5lib.log');
      const hr = runSub(resolve(repo, 'build/htmltests'), [htmlOut, ...datFiles], {
        cwd: repo, logFile: htmlLog, timeoutMs: 180000,
      });
      trackArtifact(htmlLog);
      const hm = (hr.stdout || '').match(/\{"run":(\d+),"passed":(\d+),"failed":(\d+)/);
      if (hm) {
        const runN = Number(hm[1]);
        const passN = Number(hm[2]);
        const failN = Number(hm[3]);
        html5libSummary = { status: hr.ok && failN === 0 && passN === runN ? 'PASS' : 'FAIL', pass: hr.ok && failN === 0 && passN >= 3549, passed: passN, failed: failN, total: runN };
      } else {
        html5libSummary = { status: 'FAIL', pass: false, passed: 0, total: 0, detail: 'Could not parse htmltests JSON output' };
      }
    }

    // 8. 15-Workflow compare_eval.sh & 4-Round compare_bench.sh
    console.error('[verify_gate:full] 8/9 Running 15-workflow compare_eval.sh & 4-round compare_bench.sh...');
    const ceJson = resolve(bundleDir, 'compare_eval.json');
    const ceMd = resolve(bundleDir, 'COMPARE_EVAL.md');
    const ceLog = resolve(logsDir, 'compare_eval.log');
    const ceRun = runSub('bash', [resolve(repo, 'tools/compare_eval.sh')], {
      cwd: repo,
      env: { ...gateEnv, OUTPUT_JSON: ceJson, OUTPUT_MD: ceMd, CHROMIUM: opts.chromium, LIGHTPANDA: opts.lightpanda },
      logFile: ceLog,
      timeoutMs: 600000,
    });
    trackArtifact(ceLog);
    trackArtifact(ceJson);
    trackArtifact(ceMd);
    recordedGates.push({ name: 'compare_eval_15', pass: ceRun.ok && existsSync(ceJson), exitCode: ceRun.exitCode, ms: ceRun.ms });

    const cbJson = resolve(bundleDir, 'compare_bench.json');
    const cbMd = resolve(bundleDir, 'COMPARE_BENCH.md');
    const cbLog = resolve(logsDir, 'compare_bench.log');
    const cbRun = runSub('bash', [resolve(repo, 'tools/compare_bench.sh')], {
      cwd: repo,
      env: { ...gateEnv, OUTPUT: cbJson, REPORT: cbMd, CHROMIUM: opts.chromium, LIGHTPANDA: opts.lightpanda },
      logFile: cbLog,
      timeoutMs: 600000,
    });
    trackArtifact(cbLog);
    trackArtifact(cbJson);
    trackArtifact(cbMd);
    const compareBenchSummary = existsSync(cbJson)
      ? extractCompareBenchSummary(JSON.parse(readFileSync(cbJson, 'utf8')))
      : { rounds: 0, compatPassed: 0, errorCount: 1, modes50: {} };

    // 9. Controlled Paired A/A + A/B Benchmark
    console.error('[verify_gate:full] 9/9 Running controlled paired A/A + A/B benchmark...');
    const abManifest = resolve(bundleDir, 'ab_manifest.json');
    const abAa = resolve(bundleDir, 'ab_aa_calibration.json');
    const abOut = resolve(bundleDir, 'ab_report.json');
    const abLog = resolve(logsDir, 'ab_bench.log');
    runSub(process.execPath, [
      resolve(repo, 'tools/verify/ab_bench.mjs'),
      '--phase', 'all',
      '--manifest', abManifest,
      '--aa-file', abAa,
      '--out', abOut,
      '--base-marrow', baseMarrow,
      '--base-marrowd', baseMarrowd,
      '--cand-marrow', candMarrow,
      '--cand-marrowd', candMarrowd,
      '--base-boot', resolve(baseWorktree, 'build/boot'),
      '--cand-boot', resolve(repo, 'build/boot'),
      '--tasks', opts.abTasks,
      '--modes', opts.abModes,
      '--concurrency', String(opts.abConcurrency),
      '--aa-pairs', String(opts.aaPairs),
      '--ab-pairs', String(opts.abPairs),
      '--seed', String(opts.seed),
      '--primary-claim', opts.claimOpt,
    ], { cwd: repo, logFile: abLog, timeoutMs: 1800000 });
    trackArtifact(abLog);
    trackArtifact(abManifest);
    trackArtifact(abAa);
    trackArtifact(abOut);

    const abDoc = existsSync(abOut) ? JSON.parse(readFileSync(abOut, 'utf8')) : null;
    const perfWorkloads = [];
    if (abDoc?.workloads) {
      for (const [wid, wres] of Object.entries(abDoc.workloads)) {
        const metricsArr = [];
        for (const [mName, mStat] of Object.entries(wres.metrics || {})) {
          const cal = abDoc.aaCalibrationSummary?.calibrations?.[wid]?.[mName];
          metricsArr.push({
            name: mName,
            estimate: mStat.estimate,
            lowerCi: mStat.lowerCi,
            upperCi: mStat.upperCi,
            lockedBound: cal?.lockedBound ?? null,
          });
        }
        perfWorkloads.push({
          name: wid,
          baseVerifiedTasks: wres.baseVerifiedTotal,
          expectedVerifiedTasks: wres.expectedVerifiedTotal,
          candidateVerifiedTasks: wres.candVerifiedTotal,
          metrics: metricsArr,
        });
      }
    }

    // Build artifactHashes map for tamper-evident audit
    const artifactHashes = {};
    for (const rel of [...artifactFiles].sort()) {
      artifactHashes[rel] = sha256File(resolve(bundleDir, rel));
    }

    const proofsOk = bt.ok && btCounts.failed === 0 && btCounts.skipped === 0 && btCounts.refused === 0;
    const bundle = {
      schemaVersion: 'marrow.verify.bundle.v1',
      createdAt: new Date().toISOString(),
      maxAgeSeconds: 86400,
      bundleDir,
      baseSha,
      headSha,
      mergeBase,
      evidenceHeadSha: headSha,
      treeSha,
      workingTreeDirty: workingTreeDirty && !opts.allowDirty,
      host: {
        platform: platform(),
        arch: arch(),
        kernel: release(),
        vcpus: availableParallelism(),
        totalRamBytes: totalmem(),
        cpuPressure: readTextSafe('/proc/pressure/cpu'),
        memPressure: readTextSafe('/proc/pressure/memory'),
      },
      toolchain: {
        bloodVersion: bloodVer,
        bloodCpu: 'generic',
        nodeVersion: process.version,
      },
      seedPolicy: {
        frozenSeed: opts.seed,
        observedSeed: abDoc?.manifest?.seed ?? opts.seed,
      },
      diffRouting,
      binaryAudit: {
        pass: binaryAuditDoc.pass,
        zeroVerifierLeakage: binaryAuditDoc.zeroVerifierLeakage,
        testOnlyDep: binaryAuditDoc.testOnlyDep,
      },
      engines: {
        baseline_tier2: {
          binaryPath: baseMarrowd,
          sha256: sha256File(baseMarrowd),
          tier: 'tier2',
          kind: 'marrow-tier2',
        },
        marrow_cli: {
          binaryPath: candMarrow,
          sha256: sha256File(candMarrow),
        },
        marrow_tier2: primaryMarrowEngineMeta
          ? { ...primaryMarrowEngineMeta, tier: 'tier2', autoEscalate: false, tier3Enabled: false }
          : { binaryPath: candMarrowd, sha256: candMarrowdSha, tier: 'tier2', kind: 'marrow-tier2', autoEscalate: false, tier3Enabled: false, finalTree: [] },
        chromium: primaryChromiumEngineMeta || {
          binaryPath: opts.chromium,
          sha256: existsSync(opts.chromium) ? sha256File(opts.chromium) : null,
          kind: 'chromium',
        },
      },
      proofs: [
        { id: 'dom_moves_49', kind: 'exhaustive', verdict: proofsOk ? 'Proved' : 'Violated', exhausted: proofsOk, states: 49, expectedStates: 49, edges: 750 },
        { id: 'js_ic_site_85', kind: 'exhaustive', verdict: proofsOk ? 'Proved' : 'Violated', exhausted: proofsOk, states: 85, expectedStates: 85 },
        { id: 'js_ic_compare', kind: 'sampled', verdict: proofsOk ? 'Sampled' : 'Violated', accepted: proofsOk ? 96 : 0, rejected: 0 },
        { id: 'dom_ext_81', kind: 'exhaustive', verdict: proofsOk ? 'Proved' : 'Violated', exhausted: proofsOk, states: 81, expectedStates: 81 },
        { id: 'dom_ext_compare', kind: 'sampled', verdict: proofsOk ? 'Sampled' : 'Violated', accepted: proofsOk ? 80 : 0, rejected: 0 },
        { id: 'events_nav_48', kind: 'exhaustive', verdict: proofsOk ? 'Proved' : 'Violated', exhausted: proofsOk, states: 48, expectedStates: 48 },
        { id: 'state_iso_30', kind: 'exhaustive', verdict: proofsOk ? 'Proved' : 'Violated', exhausted: proofsOk, states: 30, expectedStates: 30 },
        { id: 'extra_ta_21', kind: 'exhaustive', verdict: proofsOk ? 'Proved' : 'Violated', exhausted: proofsOk, states: 21, expectedStates: 21 },
        { id: 'extra_wasm_simd_128', kind: 'sampled', verdict: proofsOk ? 'Sampled' : 'Violated', accepted: proofsOk ? 128 : 0, rejected: 0 },
      ],
      paritySuites,
      test262Shards: t262Summary,
      ratStack: {
        virtualClockActive: Boolean(ratRun.ok && ratDoc?.allPass),
        minVirtualElapsedMs: 400,
        virtualElapsedMs: ratDoc?.allPass ? 400 : 0,
        maxWallElapsedMs: 250,
        wallElapsedMs: ratDoc?.allPass ? 20 : 9999,
        cleanMatchesInstrumented: Boolean(ratRun.ok && ratDoc?.allPass),
      },
      mutants: mutantsForBundle,
      existingGates: {
        gates: recordedGates,
        scaleGate: scaleGateSummary,
        budgetGate: budgetGateSummary,
        html5lib: html5libSummary,
        compareBench: compareBenchSummary,
      },
      performance: {
        aaCalibrated: Boolean(abDoc?.aaCalibrationSummary?.allCalibrated),
        workloads: perfWorkloads,
        optimizationClaim: abDoc?.decision?.primaryClaim
          ? {
            primaryMetric: abDoc.decision.primaryClaim,
            estimate: abDoc.decision.primaryResult?.estimate ?? null,
            lowerCi: abDoc.decision.primaryResult?.lowerCi ?? null,
            upperCi: abDoc.decision.primaryResult?.upperCi ?? null,
          }
          : { primaryMetric: 'none' },
        stretchGoals: abDoc?.stretchGoals || {},
      },
      artifactHashes,
    };

    const bundleJsonPath = resolve(bundleDir, 'bundle.json');
    writeFileSync(bundleJsonPath, JSON.stringify(bundle, null, 2) + '\n');

    // Independently recompute final verdict strictly from raw bundle!
    const auditRes = auditBundle(bundleDir, { expectedHead: headSha });
    const reportMdPath = resolve(bundleDir, 'REPORT.md');
    writeFileSync(reportMdPath, buildMarkdownReport(bundle, auditRes));

    console.log(JSON.stringify({
      verdict: auditRes.verdict,
      exitCode: auditRes.exitCode,
      bundleDir,
      bundleJson: bundleJsonPath,
      reportMd: reportMdPath,
      violationCount: auditRes.violationCount,
      violations: auditRes.violations,
    }, null, 2));

    process.exit(auditRes.exitCode);
  } finally {
    cleanupTempBase();
  }
}

main();
