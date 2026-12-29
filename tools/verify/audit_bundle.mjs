#!/usr/bin/env node
// Deterministic verification bundle auditor (`tools/verify/audit_bundle.mjs`).
// Recomputes the PASS / FAIL / INCONCLUSIVE / BLOCKED verdict strictly from raw
// evidence in a verification bundle directory — never trusting a pre-written summary flag.
// Exit codes: 0 = PASS, 1 = FAIL, 2 = INCONCLUSIVE, 3 = BLOCKED.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function auditBundle(bundleDir, opts = {}) {
  const absDir = resolve(bundleDir);
  const violations = [];
  const warnings = [];
  let verdict = 'PASS';

  const fail = (code, detail, kind = 'FAIL') => {
    violations.push({ code, kind, detail });
    if (kind === 'BLOCKED' && verdict === 'PASS') verdict = 'BLOCKED';
    else if (kind === 'INCONCLUSIVE' && verdict === 'PASS') verdict = 'INCONCLUSIVE';
    else verdict = 'FAIL';
  };

  const manifestPath = resolve(absDir, 'bundle.json');
  if (!existsSync(manifestPath)) {
    fail('missing_manifest', `Bundle manifest not found: ${manifestPath}`, 'BLOCKED');
    return { verdict: 'BLOCKED', exitCode: 3, violations, warnings };
  }

  let bundle;
  try {
    bundle = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    fail('corrupt_manifest', `Invalid JSON in bundle.json: ${e.message}`);
    return { verdict: 'FAIL', exitCode: 1, violations, warnings };
  }

  // 1. Required top-level fields (catches dropped fields!)
  const requiredFields = [
    'schemaVersion',
    'createdAt',
    'headSha',
    'baseSha',
    'seedPolicy',
    'engines',
    'proofs',
    'paritySuites',
    'test262Shards',
    'ratStack',
    'mutants',
    'performance',
  ];
  for (const field of requiredFields) {
    if (!(field in bundle) || bundle[field] === null || bundle[field] === undefined) {
      fail('dropped_field', `Missing required bundle field '${field}'`);
    }
  }
  if (bundle.schemaVersion !== 'marrow.verify.bundle.v1') {
    fail('invalid_schema', `Unexpected schemaVersion '${bundle.schemaVersion}'`);
  }

  // 2. Stale evidence check (HEAD / tree hash mismatch or expired timestamp against expectedHead)
  if (opts.expectedHead && bundle.headSha !== opts.expectedHead) {
    fail('stale_evidence', `Bundle headSha (${bundle.headSha}) does not match expected HEAD (${opts.expectedHead})`);
  }
  if (bundle.evidenceHeadSha && bundle.headSha && bundle.evidenceHeadSha !== bundle.headSha) {
    fail('stale_evidence', `Artifact evidenceHeadSha (${bundle.evidenceHeadSha}) is stale vs bundle headSha (${bundle.headSha})`);
  }
  if (bundle.maxAgeSeconds && bundle.createdAt) {
    const ageSec = (Date.now() - Date.parse(bundle.createdAt)) / 1000;
    if (!Number.isFinite(ageSec) || ageSec > bundle.maxAgeSeconds) {
      fail('stale_evidence', `Bundle evidence age (${Math.round(ageSec)}s) exceeds maxAgeSeconds (${bundle.maxAgeSeconds}s)`);
    }
  }

  // 3. Seed policy check (changed/unfrozen seed!)
  if (bundle.seedPolicy) {
    if (!bundle.seedPolicy.frozenSeed || !bundle.seedPolicy.observedSeed) {
      fail('dropped_field', 'seedPolicy must declare both frozenSeed and observedSeed');
    } else if (String(bundle.seedPolicy.frozenSeed) !== String(bundle.seedPolicy.observedSeed)) {
      fail(
        'changed_seed',
        `Observed seed (${bundle.seedPolicy.observedSeed}) diverges from frozen seed (${bundle.seedPolicy.frozenSeed})`
      );
    }
  }

  // 4. Engines: missing engine, swapped binary (SHA mismatch or identical base/candidate/chromium), wrong tier!
  const engines = bundle.engines || {};
  const requiredEngines = ['marrow_tier2', 'chromium'];
  for (const role of requiredEngines) {
    const eng = engines[role];
    if (!eng || !eng.binaryPath || !eng.sha256) {
      fail('missing_engine', `Required engine '${role}' is absent or incomplete`, 'BLOCKED');
      continue;
    }
    if (eng.verifyOnDisk !== false) {
      if (!existsSync(eng.binaryPath)) {
        fail('missing_engine', `Engine '${role}' binary does not exist on disk: ${eng.binaryPath}`, 'BLOCKED');
      } else {
        const actualHash = sha256File(eng.binaryPath);
        if (actualHash !== eng.sha256) {
          fail(
            'swapped_binary',
            `Engine '${role}' binary hash mismatch: recorded=${eng.sha256}, actual=${actualHash} (${eng.binaryPath})`
          );
        }
      }
    }
  }
  if (engines.marrow_tier2 && engines.chromium) {
    if (engines.marrow_tier2.pid && engines.chromium.pid && engines.marrow_tier2.pid === engines.chromium.pid) {
      fail('swapped_binary', `Same PID (${engines.marrow_tier2.pid}) answered both marrow_tier2 and chromium roles`);
    }
    if (engines.marrow_tier2.sha256 === engines.chromium.sha256) {
      fail('swapped_binary', 'Identical binary SHA-256 recorded for both marrow_tier2 and chromium');
    }
  }
  if (engines.baseline_tier2 && engines.marrow_tier2 && bundle.headSha !== bundle.baseSha) {
    if (engines.baseline_tier2.binaryPath === engines.marrow_tier2.binaryPath) {
      fail('swapped_binary', 'Baseline and candidate point to the exact same binary path');
    }
  }
  // Wrong tier check on Marrow Tier 2
  if (engines.marrow_tier2) {
    const mt = engines.marrow_tier2;
    if (mt.tier !== 'tier2' && mt.kind !== 'marrow-tier2') {
      fail('wrong_tier', `Expected native tier2 execution, got tier=${mt.tier} kind=${mt.kind}`);
    }
    if (mt.autoEscalate === true || mt.tier3Enabled === true) {
      fail('wrong_tier', 'Tier 3 / auto-escalation MUST be disabled during parity verification');
    }
    const tree = mt.finalTree || [];
    if (!Array.isArray(tree) || tree.length !== 1) {
      fail('wrong_tier', `Native Tier 2 process-tree violation: expected 1 process, observed ${tree.length} (${JSON.stringify(tree)})`);
    } else {
      const exe = String(tree[0].exe || '').toLowerCase();
      if (exe.includes('chrome') || exe.includes('chromium') || exe.includes('headless')) {
        fail('wrong_tier', `Native Tier 2 process-tree executed Chromium binary: ${tree[0].exe}`);
      }
    }
  }

  // 5. Blood pkg/verify proofs: incomplete graph & 0 accepted trials!
  const proofs = bundle.proofs;
  if (!Array.isArray(proofs) || proofs.length === 0) {
    fail('dropped_field', 'proofs array is missing or empty');
  } else {
    for (const pr of proofs) {
      if (!pr.id || !pr.kind || !pr.verdict) {
        fail('dropped_field', `Proof entry missing required metadata: ${JSON.stringify(pr)}`);
        continue;
      }
      if (pr.kind === 'exhaustive') {
        if (pr.verdict !== 'Proved' || pr.exhausted !== true) {
          fail(
            'incomplete_graph',
            `Exhaustive proof '${pr.id}' is incomplete: verdict=${pr.verdict}, exhausted=${pr.exhausted}`
          );
        }
        if (typeof pr.expectedStates === 'number' && pr.states !== pr.expectedStates) {
          fail(
            'incomplete_graph',
            `Exhaustive proof '${pr.id}' state count ${pr.states} != expected ${pr.expectedStates}`
          );
        }
      } else if (pr.kind === 'sampled') {
        if (typeof pr.accepted !== 'number' || pr.accepted <= 0) {
          fail(
            'zero_accepted_trials',
            `Sampled proof '${pr.id}' has ${pr.accepted} accepted trials (must be > 0)`
          );
        }
        if (pr.verdict !== 'Sampled' && pr.verdict !== 'Proved') {
          fail('proof_failed', `Sampled proof '${pr.id}' verdict is ${pr.verdict}`);
        }
      }
    }
  }

  // 6. Live Chromium parity suites: fake 0-case success, duplicate/missing cases, mismatches!
  const suites = bundle.paritySuites;
  if (!Array.isArray(suites) || suites.length === 0) {
    fail('dropped_field', 'paritySuites array is missing or empty');
  } else {
    for (const s of suites) {
      if (!s.suite || !Array.isArray(s.expectedCaseIds) || !Array.isArray(s.executedCaseIds)) {
        fail('dropped_field', `Parity suite missing expectedCaseIds/executedCaseIds: ${JSON.stringify(s)}`);
        continue;
      }
      if (s.total === 0 || s.executedCaseIds.length === 0) {
        fail('fake_zero_case_success', `Parity suite '${s.suite}' reported 0 executed cases (fake vacuous success!)`);
        continue;
      }
      const seen = new Set();
      const dups = [];
      for (const cid of s.executedCaseIds) {
        if (seen.has(cid)) dups.push(cid);
        seen.add(cid);
      }
      if (dups.length > 0) {
        fail('duplicate_or_missing_case', `Parity suite '${s.suite}' has duplicate case IDs: ${dups.join(', ')}`);
      }
      const missing = s.expectedCaseIds.filter(cid => !seen.has(cid));
      if (missing.length > 0) {
        fail('duplicate_or_missing_case', `Parity suite '${s.suite}' omitted expected case IDs: ${missing.join(', ')}`);
      }
      if (s.mismatched > 0) {
        fail('parity_mismatch', `Parity suite '${s.suite}' has ${s.mismatched} uninventoried mismatches`);
      }
      if (s.matched + (s.inventoried || 0) !== s.expectedCaseIds.length) {
        fail(
          'duplicate_or_missing_case',
          `Parity suite '${s.suite}' denominator mismatch: matched(${s.matched})+inventoried(${s.inventoried || 0}) != expected(${s.expectedCaseIds.length})`
        );
      }
    }
  }

  // 7. Test262 shard completeness (catches omitted shard or silent crash/missing output!)
  const shards = bundle.test262Shards;
  if (shards) {
    const expected = shards.expectedShardIds || [];
    const recorded = shards.shards || [];
    const seenShards = new Set(recorded.map(x => x.shardId));
    const missingShards = expected.filter(id => !seenShards.has(id));
    if (expected.length === 0 || missingShards.length > 0) {
      fail('omitted_shard', `Test262 omitted required shard(s): ${missingShards.join(', ') || 'none declared'}`);
    }
    for (const sh of recorded) {
      if (!sh.outputPresent || sh.casesRun <= 0 || sh.exitCode !== 0) {
        fail('omitted_shard', `Test262 shard '${sh.shardId}' missing output, 0 cases, or nonzero exit (${sh.exitCode})`);
      }
    }
  }

  // 8. Rat Stack virtual-clock guard (catches broken/no-op/real-time clock!)
  const rat = bundle.ratStack;
  if (rat) {
    if (!rat.virtualClockActive) {
      fail('broken_clock', 'Rat Stack virtual clock was NOT active (fell back to wall clock)');
    }
    if (typeof rat.virtualElapsedMs !== 'number' || rat.virtualElapsedMs < (rat.minVirtualElapsedMs ?? 10)) {
      fail(
        'broken_clock',
        `Rat Stack virtual elapsed time (${rat.virtualElapsedMs}ms) < required minimum (${rat.minVirtualElapsedMs ?? 10}ms): no-op sleep detected`
      );
    }
    if (typeof rat.wallElapsedMs === 'number' && typeof rat.maxWallElapsedMs === 'number' && rat.wallElapsedMs > rat.maxWallElapsedMs) {
      fail(
        'broken_clock',
        `Rat Stack wall-clock duration (${rat.wallElapsedMs}ms) exceeded bound (${rat.maxWallElapsedMs}ms): real-time sleep detected`
      );
    }
    if (rat.cleanMatchesInstrumented !== true) {
      fail('broken_clock', 'Rat Stack clean vs instrumented race ordering diverged');
    }
  }

  // 9. Mutation gate check (catches survived mandatory mutant OR failed control!)
  const muts = bundle.mutants;
  if (!Array.isArray(muts) || muts.length === 0) {
    fail('dropped_field', 'mutants ledger is missing or empty');
  } else {
    for (const m of muts) {
      if (m.kind === 'control') {
        if (m.verdict !== 'GREEN') {
          fail('control_mutant_failed', `Semantics-preserving control '${m.mutantId}' did not stay GREEN (${m.verdict})`);
        }
      } else {
        if (!m.compileOk) {
          fail('survived_mutant', `Mandatory mutant '${m.mutantId}' failed to compile (compilation failure earns NO kill!)`);
        } else if (m.verdict !== 'KILLED') {
          fail('survived_mutant', `Mandatory mutant '${m.mutantId}' SURVIVED (${m.verdict})`);
        }
      }
    }
  }

  // 10. Performance check: catches fabricated speedup from skipped work AND synthetic perf regression!
  const perf = bundle.performance;
  if (perf) {
    const workloads = perf.workloads || [];
    for (const w of workloads) {
      if (typeof w.expectedVerifiedTasks === 'number' && w.candidateVerifiedTasks < w.expectedVerifiedTasks) {
        fail(
          'fabricated_speedup_skipped_work',
          `Workload '${w.name}' verified only ${w.candidateVerifiedTasks}/${w.expectedVerifiedTasks} tasks (fabricated speedup from skipped work!)`
        );
      }
      if (typeof w.baseVerifiedTasks === 'number' && w.candidateVerifiedTasks < w.baseVerifiedTasks) {
        fail(
          'fabricated_speedup_skipped_work',
          `Workload '${w.name}' dropped verified task denominator from base ${w.baseVerifiedTasks} to candidate ${w.candidateVerifiedTasks}`
        );
      }
      // Positive paired log ratio means WORSE (log(base/cand) for throughput, log(cand/base) for latency/PSS).
      const metrics = w.metrics || [];
      for (const met of metrics) {
        const bound = met.lockedBound ?? 0.01;
        if (typeof met.lowerCi !== 'number' || typeof met.upperCi !== 'number') {
          fail('dropped_field', `Metric '${w.name}.${met.name}' missing confidence interval bounds`, 'INCONCLUSIVE');
          continue;
        }
        // Statistically established regression: lower CI > 0 (confirmed slowdown or memory increase)
        if (met.lowerCi > 0) {
          fail(
            'perf_regression',
            `Confirmed performance regression on '${w.name}.${met.name}': estimate=${met.estimate}, CI=[${met.lowerCi}, ${met.upperCi}] (> 0)`
          );
        } else if (met.upperCi > bound) {
          fail(
            'perf_regression',
            `Performance upper loss limit exceeded locked bound on '${w.name}.${met.name}': upperCi=${met.upperCi} > bound=${bound}`,
            'INCONCLUSIVE'
          );
        }
      }
    }
  }

  const exitCode = verdict === 'PASS' ? 0 : (verdict === 'FAIL' ? 1 : (verdict === 'INCONCLUSIVE' ? 2 : 3));
  return {
    schemaVersion: 'marrow.verify.audit_verdict.v1',
    bundleDir: absDir,
    verdict,
    exitCode,
    violationCount: violations.length,
    violations,
    warnings,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  let bundleDir = null;
  let expectedHead = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--bundle') bundleDir = argv[++i];
    else if (argv[i] === '--expected-head') expectedHead = argv[++i];
    else if (!bundleDir && !argv[i].startsWith('-')) bundleDir = argv[i];
  }
  if (!bundleDir) {
    console.error('Usage: node tools/verify/audit_bundle.mjs --bundle <dir> [--expected-head <sha>]');
    process.exit(2);
  }
  const res = auditBundle(bundleDir, { expectedHead });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.exitCode);
}
