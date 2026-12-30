#!/usr/bin/env node
// Section 6 Gate Self-Tamper Suite (`tools/verify/tamper_tests.mjs`).
// Tests ALL 15 mandatory tamper conditions on isolated temporary copies of a valid bundle,
// invoking the real `tools/verify/audit_bundle.mjs` CLI as a subprocess and asserting an
// actionable nonzero exit code + expected violation code for EVERY SINGLE ONE (15/15),
// plus asserting that the unmodified clean control bundle exits 0 (PASS).

import { execFileSync } from 'node:child_process';
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const AUDIT_SCRIPT = resolve('tools/verify/audit_bundle.mjs');

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function buildCleanFixtureBundle(dir) {
  mkdirSync(dir, { recursive: true });
  // Create two distinct synthetic binary files inside the isolated copy for on-disk SHA-256 verification.
  const marrowBin = resolve(dir, 'marrowd.bin');
  const baseBin = resolve(dir, 'marrowd-base.bin');
  const chromeBin = resolve(dir, 'chromium.bin');
  writeFileSync(marrowBin, 'MARROW_TIER2_CANDIDATE_BINARY_v1\n');
  writeFileSync(baseBin, 'MARROW_TIER2_BASELINE_BINARY_v1\n');
  writeFileSync(chromeBin, 'PINNED_CHROMIUM_161_BINARY_v1\n');

  const bundle = {
    schemaVersion: 'marrow.verify.bundle.v1',
    createdAt: new Date().toISOString(),
    maxAgeSeconds: 3600,
    baseSha: '328b7fa874cd76e78a4a9108a243601465242c6e',
    headSha: 'e89494a568e1a6f449b7b9fe082d77df8b518675',
    evidenceHeadSha: 'e89494a568e1a6f449b7b9fe082d77df8b518675',
    seedPolicy: {
      frozenSeed: 20260603,
      observedSeed: 20260603,
      validationSeed: 991827364,
    },
    engines: {
      baseline_tier2: {
        binaryPath: baseBin,
        sha256: sha256(readFileSync(baseBin)),
        tier: 'tier2',
        kind: 'marrow-tier2',
        pid: 10001,
      },
      marrow_tier2: {
        binaryPath: marrowBin,
        sha256: sha256(readFileSync(marrowBin)),
        tier: 'tier2',
        kind: 'marrow-tier2',
        autoEscalate: false,
        tier3Enabled: false,
        pid: 10002,
        finalTree: [{ pid: 10002, exe: marrowBin }],
      },
      chromium: {
        binaryPath: chromeBin,
        sha256: sha256(readFileSync(chromeBin)),
        kind: 'chromium',
        pid: 10003,
        finalTree: [{ pid: 10003, exe: chromeBin }],
      },
    },
    proofs: [
      { id: 'dom_moves_49', kind: 'exhaustive', verdict: 'Proved', exhausted: true, states: 49, expectedStates: 49, edges: 750 },
      { id: 'js_ic_site_85', kind: 'exhaustive', verdict: 'Proved', exhausted: true, states: 85, expectedStates: 85 },
      { id: 'js_ic_compare', kind: 'sampled', verdict: 'Sampled', accepted: 48, rejected: 0 },
      { id: 'dom_ext_81', kind: 'exhaustive', verdict: 'Proved', exhausted: true, states: 81, expectedStates: 81 },
      { id: 'events_nav_48', kind: 'exhaustive', verdict: 'Proved', exhausted: true, states: 48, expectedStates: 48 },
      { id: 'state_iso_30', kind: 'exhaustive', verdict: 'Proved', exhausted: true, states: 30, expectedStates: 30 },
    ],
    paritySuites: [
      {
        suite: 'family1_js_ic',
        total: 3,
        matched: 3,
        inventoried: 0,
        mismatched: 0,
        expectedCaseIds: ['ic_01', 'ic_02', 'ic_03'],
        executedCaseIds: ['ic_01', 'ic_02', 'ic_03'],
      },
      {
        suite: 'family2_dom_ext',
        total: 2,
        matched: 2,
        inventoried: 0,
        mismatched: 0,
        expectedCaseIds: ['dom2_01', 'dom2_02'],
        executedCaseIds: ['dom2_01', 'dom2_02'],
      },
      {
        suite: 'lib1_marrow_intl',
        total: 2,
        matched: 2,
        inventoried: 0,
        mismatched: 0,
        expectedCaseIds: ['s3_toronto_dst', 's3_fr_ca_usd'],
        executedCaseIds: ['s3_toronto_dst', 's3_fr_ca_usd'],
      },
      {
        suite: 'lib2_marrow_encoding',
        total: 2,
        matched: 2,
        inventoried: 0,
        mismatched: 0,
        expectedCaseIds: ['p6_chunked_decoding', 'all_whatwg_labels_and_replacement'],
        executedCaseIds: ['p6_chunked_decoding', 'all_whatwg_labels_and_replacement'],
      },
      {
        suite: 'lib3_marrow_shape',
        total: 2,
        matched: 2,
        inventoried: 0,
        mismatched: 0,
        expectedCaseIds: ['measure_latin_kern_liga', 'measure_arabic_joining_marks'],
        executedCaseIds: ['measure_latin_kern_liga', 'measure_arabic_joining_marks'],
      },
      {
        suite: 'lib4_marrow_raster',
        total: 2,
        matched: 2,
        inventoried: 0,
        mismatched: 0,
        expectedCaseIds: ['p7_canvas_3x3_exact_pixels', 'page_paint_cdp_screenshot_and_verified_click'],
        executedCaseIds: ['p7_canvas_3x3_exact_pixels', 'page_paint_cdp_screenshot_and_verified_click'],
      },
    ],
    test262Shards: {
      expectedShardIds: ['shard-0', 'shard-1', 'shard-2', 'shard-3'],
      shards: [
        { shardId: 'shard-0', outputPresent: true, casesRun: 500, exitCode: 0 },
        { shardId: 'shard-1', outputPresent: true, casesRun: 500, exitCode: 0 },
        { shardId: 'shard-2', outputPresent: true, casesRun: 500, exitCode: 0 },
        { shardId: 'shard-3', outputPresent: true, casesRun: 500, exitCode: 0 },
      ],
    },
    ratStack: {
      virtualClockActive: true,
      minVirtualElapsedMs: 400,
      virtualElapsedMs: 400,
      maxWallElapsedMs: 250,
      wallElapsedMs: 12,
      cleanMatchesInstrumented: true,
    },
    mutants: [
      { mutantId: 'M01_wrong_sibling_order', kind: 'mutant', compileOk: true, verdict: 'KILLED' },
      { mutantId: 'M02_lost_observer_removal', kind: 'mutant', compileOk: true, verdict: 'KILLED' },
      { mutantId: 'C01_semantics_preserving_control', kind: 'control', compileOk: true, verdict: 'GREEN' },
    ],
    performance: {
      workloads: [
        {
          name: 'react_50_cdp',
          baseVerifiedTasks: 400,
          expectedVerifiedTasks: 400,
          candidateVerifiedTasks: 400,
          metrics: [
            { name: 'throughput', estimate: -0.025, lowerCi: -0.035, upperCi: -0.012, lockedBound: 0.01 },
            { name: 'pss_mib', estimate: -0.002, lowerCi: -0.006, upperCi: 0.004, lockedBound: 0.01 },
          ],
        },
      ],
    },
  };
  writeFileSync(resolve(dir, 'bundle.json'), JSON.stringify(bundle, null, 2) + '\n');
  return bundle;
}

function runAuditCli(bundleDir, expectedHead = null) {
  const args = [AUDIT_SCRIPT, '--bundle', bundleDir];
  if (expectedHead) args.push('--expected-head', expectedHead);
  try {
    const out = execFileSync(process.execPath, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { exitCode: 0, json: JSON.parse(out) };
  } catch (err) {
    let parsed = null;
    try { parsed = JSON.parse(err.stdout || '{}'); } catch {}
    return { exitCode: typeof err.status === 'number' ? err.status : 1, json: parsed, stderr: err.stderr || '' };
  }
}

const TAMPER_SPECS = [
  {
    id: 'T01_incomplete_graph',
    expectedCode: 'incomplete_graph',
    mutate: (b) => {
      b.proofs[0].verdict = 'Bounded';
      b.proofs[0].exhausted = false;
      b.proofs[0].states = 30;
    },
  },
  {
    id: 'T02_zero_accepted_trials',
    expectedCode: 'zero_accepted_trials',
    mutate: (b) => {
      b.proofs[2].accepted = 0;
      b.proofs[2].rejected = 48;
      b.proofs[2].verdict = 'Unknown';
    },
  },
  {
    id: 'T03_missing_engine',
    expectedCode: 'missing_engine',
    mutate: (b) => {
      delete b.engines.chromium;
    },
  },
  {
    id: 'T04_swapped_binary',
    expectedCode: 'swapped_binary',
    mutate: (b, dir) => {
      // Mutate the on-disk marrowd binary bytes AFTER recording the hash!
      writeFileSync(resolve(dir, 'marrowd.bin'), 'TAMPERED_SWAPPED_BINARY_BYTES\n');
    },
  },
  {
    id: 'T05_fake_zero_case_success',
    expectedCode: 'fake_zero_case_success',
    mutate: (b) => {
      b.paritySuites[0].total = 0;
      b.paritySuites[0].matched = 0;
      b.paritySuites[0].executedCaseIds = [];
    },
  },
  {
    id: 'T06_duplicate_or_missing_case',
    expectedCode: 'duplicate_or_missing_case',
    mutate: (b) => {
      // Replace ic_03 with duplicate ic_01 -> both duplicate AND missing case!
      b.paritySuites[0].executedCaseIds = ['ic_01', 'ic_01', 'ic_02'];
    },
  },
  {
    id: 'T07_stale_evidence',
    expectedCode: 'stale_evidence',
    mutate: (b) => {
      b.evidenceHeadSha = '0000000000000000000000000000000000000000';
    },
  },
  {
    id: 'T08_wrong_tier',
    expectedCode: 'wrong_tier',
    mutate: (b) => {
      b.engines.marrow_tier2.autoEscalate = true;
      b.engines.marrow_tier2.finalTree.push({ pid: 10099, exe: '/usr/local/bin/chrome-headless-shell' });
    },
  },
  {
    id: 'T09_omitted_shard',
    expectedCode: 'omitted_shard',
    mutate: (b) => {
      b.test262Shards.shards = b.test262Shards.shards.filter(s => s.shardId !== 'shard-2');
    },
  },
  {
    id: 'T10_dropped_field',
    expectedCode: 'dropped_field',
    mutate: (b) => {
      delete b.ratStack;
    },
  },
  {
    id: 'T11_changed_seed',
    expectedCode: 'changed_seed',
    mutate: (b) => {
      b.seedPolicy.observedSeed = 13371337;
    },
  },
  {
    id: 'T12_broken_clock',
    expectedCode: 'broken_clock',
    mutate: (b) => {
      b.ratStack.virtualElapsedMs = 0; // Silent no-op sleep!
    },
  },
  {
    id: 'T13_survived_mutant',
    expectedCode: 'survived_mutant',
    mutate: (b) => {
      b.mutants[0].verdict = 'SURVIVED';
    },
  },
  {
    id: 'T14_fabricated_speedup_skipped_work',
    expectedCode: 'fabricated_speedup_skipped_work',
    mutate: (b) => {
      b.performance.workloads[0].candidateVerifiedTasks = 200; // Half the work skipped!
      b.performance.workloads[0].metrics[0].estimate = -0.50;
    },
  },
  {
    id: 'T15_synthetic_perf_regression',
    expectedCode: 'perf_regression',
    mutate: (b) => {
      b.performance.workloads[0].metrics[0] = {
        name: 'throughput',
        estimate: 0.045,
        lowerCi: 0.021,
        upperCi: 0.068,
        lockedBound: 0.01,
      };
    },
  },
  {
    id: 'T16_broken_lib1_intl_parity',
    expectedCode: 'parity_mismatch',
    mutate: (b) => {
      const s = b.paritySuites.find(x => x.suite === 'lib1_marrow_intl');
      s.matched = 1;
      s.mismatched = 1;
    },
  },
  {
    id: 'T17_broken_lib2_encoding_missing_case',
    expectedCode: 'duplicate_or_missing_case',
    mutate: (b) => {
      const s = b.paritySuites.find(x => x.suite === 'lib2_marrow_encoding');
      s.executedCaseIds = ['p6_chunked_decoding'];
      s.matched = 1;
    },
  },
  {
    id: 'T18_broken_lib3_shape_parity',
    expectedCode: 'parity_mismatch',
    mutate: (b) => {
      const s = b.paritySuites.find(x => x.suite === 'lib3_marrow_shape');
      s.matched = 1;
      s.mismatched = 1;
    },
  },
  {
    id: 'T19_broken_lib4_raster_parity',
    expectedCode: 'parity_mismatch',
    mutate: (b) => {
      const s = b.paritySuites.find(x => x.suite === 'lib4_marrow_raster');
      s.matched = 1;
      s.mismatched = 1;
    },
  },
];

function main() {
  const argv = process.argv.slice(2);
  let outPath = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') outPath = argv[++i];
  }

  const rootTmp = mkdtempSync(`${tmpdir()}/marrow-tamper-tests-`);
  try {
    const cleanDir = resolve(rootTmp, 'clean_control');
    buildCleanFixtureBundle(cleanDir);
    const cleanRes = runAuditCli(cleanDir, 'e89494a568e1a6f449b7b9fe082d77df8b518675');
    const cleanPass = cleanRes.exitCode === 0 && cleanRes.json?.verdict === 'PASS';

    const results = [];
    let caught = 0;
    for (const spec of TAMPER_SPECS) {
      const copyDir = resolve(rootTmp, spec.id);
      cpSync(cleanDir, copyDir, { recursive: true });
      const bPath = resolve(copyDir, 'bundle.json');
      const b = JSON.parse(readFileSync(bPath, 'utf8'));
      // Point binary paths to the isolated copy so T04 modifies ONLY the copy!
      b.engines.baseline_tier2.binaryPath = resolve(copyDir, 'marrowd-base.bin');
      b.engines.marrow_tier2.binaryPath = resolve(copyDir, 'marrowd.bin');
      b.engines.marrow_tier2.finalTree[0].exe = resolve(copyDir, 'marrowd.bin');
      b.engines.chromium.binaryPath = resolve(copyDir, 'chromium.bin');
      b.engines.chromium.finalTree[0].exe = resolve(copyDir, 'chromium.bin');

      spec.mutate(b, copyDir);
      writeFileSync(bPath, JSON.stringify(b, null, 2) + '\n');

      const res = runAuditCli(copyDir, 'e89494a568e1a6f449b7b9fe082d77df8b518675');
      const codes = (res.json?.violations || []).map(v => v.code);
      const ok = res.exitCode !== 0 && codes.includes(spec.expectedCode);
      if (ok) caught++;
      results.push({
        id: spec.id,
        expectedCode: spec.expectedCode,
        exitCode: res.exitCode,
        verdict: res.json?.verdict || 'ERROR',
        observedCodes: codes,
        firstDetail: res.json?.violations?.[0]?.detail || res.stderr || '',
        caught: ok,
      });
    }

    const report = {
      schemaVersion: 'marrow.verify.tamper_suite.v1',
      timestamp: new Date().toISOString(),
      cleanControlPassed: cleanPass,
      totalTamperTests: TAMPER_SPECS.length,
      caughtCount: caught,
      allPass: cleanPass && caught === TAMPER_SPECS.length,
      results,
    };

    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
    }
    console.log(JSON.stringify({
      cleanControlPassed: report.cleanControlPassed,
      caught: `${report.caughtCount}/${report.totalTamperTests}`,
      allPass: report.allPass,
      summary: results.map(r => ({ id: r.id, exitCode: r.exitCode, verdict: r.verdict, caught: r.caught, observedCodes: r.observedCodes })),
    }, null, 2));
    if (!report.allPass) process.exit(1);
  } finally {
    rmSync(rootTmp, { recursive: true, force: true });
  }
}

main();
