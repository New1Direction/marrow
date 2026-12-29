#!/usr/bin/env node
// Deterministic unit tests for tools/verify/lib/stats.mjs (Astra 6.3 Section 7 statistics).

import assert from 'node:assert/strict';
import {
  DEFAULT_CEILINGS,
  makeBalancedSchedule,
  pairedLogRatio,
  analyzePairedMetric,
  calibrateFromAA,
  evaluateAcceptance,
} from './lib/stats.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok   ${name}`);
}

test('balanced AB/BA schedule preserves exact 50/50 split and determinism', () => {
  const s1 = makeBalancedSchedule(24, 20260603);
  const s2 = makeBalancedSchedule(24, 20260603);
  assert.deepEqual(s1, s2);
  assert.equal(s1.filter(x => x === 'AB').length, 12);
  assert.equal(s1.filter(x => x === 'BA').length, 12);
  assert.throws(() => makeBalancedSchedule(13, 1));
});

test('pairedLogRatio orients positive = worse for both metric directions', () => {
  // Higher throughput (110 vs 100) is BETTER -> negative log ratio!
  assert.ok(pairedLogRatio(100, 110, 'higher_is_better') < 0);
  // Lower throughput (90 vs 100) is WORSE -> positive log ratio!
  assert.ok(pairedLogRatio(100, 90, 'higher_is_better') > 0);
  // Lower PSS (190 vs 200) is BETTER -> negative log ratio!
  assert.ok(pairedLogRatio(200, 190, 'lower_is_better') < 0);
  // Higher PSS (210 vs 200) is WORSE -> positive log ratio!
  assert.ok(pairedLogRatio(200, 210, 'lower_is_better') > 0);
  // Missing / null / zero / NaN returns null (NEVER 0!)
  assert.equal(pairedLogRatio(null, 100, 'lower_is_better'), null);
  assert.equal(pairedLogRatio(100, undefined, 'lower_is_better'), null);
  assert.equal(pairedLogRatio(0, 100, 'higher_is_better'), null);
  assert.equal(pairedLogRatio(NaN, 100, 'lower_is_better'), null);
});

test('A/A calibration locks bound <= ceiling on quiet data and rejects noisy A/A', () => {
  const sched = makeBalancedSchedule(12, 101);
  const quietPairs = sched.map((order, i) => ({
    order,
    base: 1000 + (i % 3) * 1.5,
    cand: 1000 + ((i + 1) % 3) * 1.5,
  }));
  const aaQuiet = analyzePairedMetric(quietPairs, 'higher_is_better', { seed: 42, replicates: 4000 });
  assert.equal(aaQuiet.status, 'ok');
  const calQuiet = calibrateFromAA(aaQuiet, DEFAULT_CEILINGS.throughput_per_s, 24);
  assert.equal(calQuiet.calibrated, true);
  assert.ok(calQuiet.lockedBound > 0 && calQuiet.lockedBound <= DEFAULT_CEILINGS.throughput_per_s);

  const noisyPairs = sched.map((order, i) => ({
    order,
    base: 1000,
    cand: i % 2 === 0 ? 940 : 1060,
  }));
  const aaNoisy = analyzePairedMetric(noisyPairs, 'higher_is_better', { seed: 42, replicates: 4000 });
  const calNoisy = calibrateFromAA(aaNoisy, DEFAULT_CEILINGS.throughput_per_s, 24);
  assert.equal(calNoisy.calibrated, false);
  assert.equal(calNoisy.lockedBound, null);
});

test('evaluateAcceptance accepts confirmed primary win with quiet protected metric', () => {
  const sched24 = makeBalancedSchedule(24, 202);
  const tpPairs = sched24.map((order, i) => ({
    order,
    base: 600 + (i % 4),
    cand: 660 + (i % 4), // +10% throughput win
  }));
  const pssPairs = sched24.map((order, i) => ({
    order,
    base: 204 + (i % 2) * 0.1,
    cand: 204 + ((i + 1) % 2) * 0.1,
  }));
  const tpRes = analyzePairedMetric(tpPairs, 'higher_is_better', { seed: 7, replicates: 4000 });
  const pssRes = analyzePairedMetric(pssPairs, 'lower_is_better', { seed: 7, replicates: 4000 });
  assert.ok(tpRes.upperCi < 0);

  const dec = evaluateAcceptance([
    { workload: 'react_50_cdp', metric: 'throughput_per_s', analysis: tpRes, calibration: { calibrated: true, lockedBound: 0.01 } },
    { workload: 'react_50_cdp', metric: 'pss_mib', analysis: pssRes, calibration: { calibrated: true, lockedBound: 0.01 } },
  ], { primaryClaim: 'react_50_cdp.throughput_per_s' });
  assert.equal(dec.verdict, 'PASS');
  assert.equal(dec.decision, 'ACCEPT');
  assert.equal(dec.exitCode, 0);
});

test('evaluateAcceptance rejects confirmed regression even when primary improves', () => {
  const sched24 = makeBalancedSchedule(24, 303);
  const tpPairs = sched24.map(order => ({ order, base: 600, cand: 700 }));
  const pssPairs = sched24.map((order, i) => ({ order, base: 200 + (i % 2) * 0.2, cand: 210 + (i % 2) * 0.2 }));
  const tpRes = analyzePairedMetric(tpPairs, 'higher_is_better', { seed: 9, replicates: 4000 });
  const pssRes = analyzePairedMetric(pssPairs, 'lower_is_better', { seed: 9, replicates: 4000 });
  assert.ok(pssRes.lowerCi > 0);

  const dec = evaluateAcceptance([
    { workload: 'react_50_cdp', metric: 'throughput_per_s', analysis: tpRes, calibration: { calibrated: true, lockedBound: 0.01 } },
    { workload: 'react_50_cdp', metric: 'pss_mib', analysis: pssRes, calibration: { calibrated: true, lockedBound: 0.01 } },
  ], { primaryClaim: 'react_50_cdp.throughput_per_s' });
  assert.equal(dec.verdict, 'FAIL');
  assert.equal(dec.decision, 'REJECT');
  assert.equal(dec.exitCode, 1);
  assert.equal(dec.regressions.length, 1);
});

test('evaluateAcceptance flags INCONCLUSIVE when upperCi exceeds locked bound or metric missing', () => {
  const sched24 = makeBalancedSchedule(24, 404);
  const driftPairs = sched24.map((order, i) => ({
    order,
    base: 100,
    cand: i % 2 === 0 ? 102.5 : 98.5, // small +0.5% mean with wide noise > 0.01
  }));
  const driftRes = analyzePairedMetric(driftPairs, 'lower_is_better', { seed: 11, replicates: 4000 });
  const dec1 = evaluateAcceptance([
    { workload: 'read_50_cdp', metric: 'pss_mib', analysis: driftRes, calibration: { calibrated: true, lockedBound: 0.008 } },
  ]);
  assert.equal(dec1.verdict, 'INCONCLUSIVE');
  assert.equal(dec1.exitCode, 2);

  const missingPairs = sched24.map((order, i) => ({ order, base: 100, cand: i === 5 ? null : 100 }));
  const missRes = analyzePairedMetric(missingPairs, 'lower_is_better', { seed: 11, replicates: 4000 });
  assert.equal(missRes.status, 'unknown');
  const dec2 = evaluateAcceptance([
    { workload: 'read_50_cdp', metric: 'cpu_ms_per_task', analysis: missRes, calibration: { calibrated: true, lockedBound: 0.02 } },
  ]);
  assert.equal(dec2.verdict, 'INCONCLUSIVE');
  assert.equal(dec2.exitCode, 2);
});

console.log(`PASS stats.test.mjs (${passed}/${passed})`);
