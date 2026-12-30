// Deterministic statistical engine for Astra 6.3 Section 7 paired A/A & A/B benchmarking.
// - Full-precision paired log-ratios oriented so POSITIVE = WORSE:
//     higher_is_better (e.g. throughput): log(base / cand)
//     lower_is_better  (e.g. latency, PSS, CPU, startup, clone): log(cand / base)
// - Order-balanced block bootstrap (preserves exact AB/BA half-split in every resample)
// - One-sided 95% confidence limits (lower95 = q05, upper95 = q95) + two-sided 95% CI
// - Per-metric A/A resolution locking strictly capped at default ceilings (never widened after B!)
// - Missing/invalid counters remain `null` ("unknown"), NEVER coerced to 0.

export const DEFAULT_CEILINGS = {
  throughput_per_s: 0.01,
  pss_mib: 0.01,
  sampled_max_pss_mib: 0.01,
  phys_footprint_mib: 0.01,
  sampled_max_phys_footprint_mib: 0.01,
  rss_mib: 0.01,
  sampled_max_rss_mib: 0.01,
  p50_ms: 0.02,
  p95_ms: 0.02,
  cpu_ms_per_task: 0.02,
  p99_ms: 0.03,
  startup_ms: 0.03,
  idle_pss_mib: 0.03,
  idle_phys_footprint_mib: 0.03,
  clone_us: 0.03,
  output_bytes: 0.01,
};

export const METRIC_DIRECTIONS = {
  throughput_per_s: 'higher_is_better',
  pss_mib: 'lower_is_better',
  sampled_max_pss_mib: 'lower_is_better',
  phys_footprint_mib: 'lower_is_better',
  sampled_max_phys_footprint_mib: 'lower_is_better',
  rss_mib: 'lower_is_better',
  sampled_max_rss_mib: 'lower_is_better',
  p50_ms: 'lower_is_better',
  p95_ms: 'lower_is_better',
  p99_ms: 'lower_is_better',
  cpu_ms_per_task: 'lower_is_better',
  startup_ms: 'lower_is_better',
  idle_pss_mib: 'lower_is_better',
  idle_phys_footprint_mib: 'lower_is_better',
  clone_us: 'lower_is_better',
  output_bytes: 'lower_is_better',
};

/**
 * Deterministic 32-bit PRNG (mulberry32). Returns floats in [0, 1).
 */
export function makePrng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an exact order-balanced randomized schedule of pair orders ('AB' / 'BA').
 * Requires `pairCount` to be a positive even integer.
 */
export function makeBalancedSchedule(pairCount, seed) {
  if (!Number.isInteger(pairCount) || pairCount < 2 || pairCount % 2 !== 0) {
    throw new Error(`pairCount must be an even integer >= 2, got ${pairCount}`);
  }
  const half = pairCount / 2;
  const arr = [];
  for (let i = 0; i < half; i++) arr.push('AB');
  for (let i = 0; i < half; i++) arr.push('BA');
  const rng = makePrng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Computes a single paired log ratio oriented so POSITIVE = WORSE.
 * Returns null if either value is missing/unknown/non-positive (never coerces missing to 0!).
 */
export function pairedLogRatio(baseVal, candVal, direction) {
  if (
    baseVal === null || baseVal === undefined ||
    candVal === null || candVal === undefined ||
    typeof baseVal !== 'number' || typeof candVal !== 'number' ||
    !Number.isFinite(baseVal) || !Number.isFinite(candVal) ||
    baseVal <= 0 || candVal <= 0
  ) {
    return null;
  }
  if (direction === 'higher_is_better') {
    return Math.log(baseVal / candVal);
  }
  if (direction === 'lower_is_better') {
    return Math.log(candVal / baseVal);
  }
  throw new Error(`Unknown metric direction: ${direction}`);
}

/**
 * Computes full-precision linear-interpolated quantile over a sorted array.
 */
export function sortedQuantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

export function sampleMean(vals) {
  if (!vals.length) return null;
  let sum = 0;
  for (const v of vals) sum += v;
  return sum / vals.length;
}

export function sampleStd(vals) {
  if (vals.length < 2) return 0;
  const m = sampleMean(vals);
  let acc = 0;
  for (const v of vals) {
    const d = v - m;
    acc += d * d;
  }
  return Math.sqrt(acc / (vals.length - 1));
}

/**
 * Order-balanced block bootstrap over paired observations:
 *   pairs: Array<{ order: 'AB' | 'BA', base: number | null, cand: number | null }>
 * Resamples AB pairs from AB and BA pairs from BA separately in every bootstrap replicate,
 * preserving order balance across all `replicates` draws.
 *
 * Returns full-precision estimate, one-sided 95% bounds (`lower95` = q05, `upper95` = q95),
 * two-sided 95% CI (`ci95Low` = q025, `ci95High` = q975), and pct deltas.
 */
export function analyzePairedMetric(pairs, direction, opts = {}) {
  const replicates = opts.replicates ?? 10000;
  const seed = opts.seed ?? 20260603;
  const alpha = opts.alpha ?? 0.05; // one-sided alpha (0.05 -> 95% one-sided limits; supports Bonferroni alpha/m)

  const abRatios = [];
  const baRatios = [];
  const allRatios = [];
  let missingCount = 0;

  for (const p of pairs) {
    const r = pairedLogRatio(p.base, p.cand, direction);
    if (r === null) {
      missingCount++;
      continue;
    }
    allRatios.push(r);
    if (p.order === 'AB') abRatios.push(r);
    else if (p.order === 'BA') baRatios.push(r);
    else throw new Error(`Invalid pair order: ${p.order}`);
  }

  if (missingCount > 0 || allRatios.length < 4 || abRatios.length < 2 || baRatios.length < 2) {
    return {
      status: 'unknown',
      direction,
      validPairs: allRatios.length,
      totalPairs: pairs.length,
      missingPairs: missingCount,
      abPairs: abRatios.length,
      baPairs: baRatios.length,
      estimate: null,
      pctChange: null,
      std: null,
      lowerCi: null,
      upperCi: null,
      twoSided95: null,
      ratios: allRatios,
    };
  }

  const estimate = sampleMean(allRatios);
  const std = sampleStd(allRatios);
  const nAb = abRatios.length;
  const nBa = baRatios.length;
  const nTot = nAb + nBa;
  const rng = makePrng(seed);
  const bootMeans = new Array(replicates);

  for (let b = 0; b < replicates; b++) {
    let sum = 0;
    for (let i = 0; i < nAb; i++) {
      sum += abRatios[Math.floor(rng() * nAb)];
    }
    for (let i = 0; i < nBa; i++) {
      sum += baRatios[Math.floor(rng() * nBa)];
    }
    bootMeans[b] = sum / nTot;
  }
  bootMeans.sort((a, b) => a - b);

  // One-sided (1 - alpha) limits:
  //   lowerCi = quantile(alpha): if lowerCi > 0 -> statistically established regression at level alpha
  //   upperCi = quantile(1 - alpha): if upperCi < 0 -> statistically established improvement at level alpha;
  //                                  if upperCi <= lockedBound -> unresolved loss bounded inside lockedBound
  const lowerCi = sortedQuantile(bootMeans, alpha);
  const upperCi = sortedQuantile(bootMeans, 1 - alpha);
  const ci95Low = sortedQuantile(bootMeans, alpha / 2);
  const ci95High = sortedQuantile(bootMeans, 1 - alpha / 2);

  return {
    status: 'ok',
    direction,
    validPairs: nTot,
    totalPairs: pairs.length,
    missingPairs: missingCount,
    abPairs: nAb,
    baPairs: nBa,
    alpha,
    replicates,
    estimate,
    pctChange: (Math.exp(estimate) - 1) * 100,
    std,
    lowerCi,
    upperCi,
    lowerPct: (Math.exp(lowerCi) - 1) * 100,
    upperPct: (Math.exp(upperCi) - 1) * 100,
    twoSided95: [ci95Low, ci95High],
    ratios: allRatios,
  };
}

/**
 * Locks per-metric resolution bound from independent A/A calibration BEFORE viewing B.
 * Never widens above `ceiling`. Flags `calibrated: false` if A/A empirical 95% noise
 * exceeds `ceiling` (so caller must improve isolation / lengthen trials, or report INCONCLUSIVE).
 */
export function calibrateFromAA(aaAnalysis, ceiling, abPairs = 24) {
  if (!aaAnalysis || aaAnalysis.status !== 'ok') {
    return {
      calibrated: false,
      reason: 'aa_missing_or_insufficient_pairs',
      ceiling,
      aaEmpirical95: null,
      projectedAbRes95: null,
      lockedBound: null,
    };
  }
  const aaEmpirical95 = Math.max(Math.abs(aaAnalysis.upperCi), Math.abs(aaAnalysis.lowerCi));
  const halfWidth95 = Math.max(0, (aaAnalysis.upperCi - aaAnalysis.lowerCi) / 2);
  // Scale the observed A/A bootstrap half-width to the planned A/B sample size (sqrt(n_AA / n_AB)).
  const scale = Math.sqrt(aaAnalysis.validPairs / Math.max(aaAnalysis.validPairs, abPairs));
  const projectedAbRes95 = halfWidth95 * scale;
  const predictedAbBound = 1.645 * (aaAnalysis.std / Math.sqrt(Math.max(1, abPairs)));
  const effectiveRes95 = Math.max(projectedAbRes95, predictedAbBound);
  // Reject if A/A shows systematic bias (two-sided 95% CI excludes 0 beyond ceiling) or noise > ceiling.
  const twoLo = aaAnalysis.twoSided95?.[0] ?? aaAnalysis.lowerCi;
  const twoHi = aaAnalysis.twoSided95?.[1] ?? aaAnalysis.upperCi;
  if (twoLo > ceiling || twoHi < -ceiling) {
    return {
      calibrated: false,
      reason: `aa_systematic_bias: twoSided95=[${(twoLo * 100).toFixed(3)}%, ${(twoHi * 100).toFixed(3)}%] exceeds ceiling=${(ceiling * 100).toFixed(2)}%`,
      ceiling,
      aaEmpirical95,
      projectedAbRes95: effectiveRes95,
      predictedAbBound,
      lockedBound: null,
    };
  }
  if (effectiveRes95 > ceiling) {
    return {
      calibrated: false,
      reason: `aa_noise_exceeds_ceiling: projectedAbRes95=${(effectiveRes95 * 100).toFixed(3)}% > ceiling=${(ceiling * 100).toFixed(2)}%`,
      ceiling,
      aaEmpirical95,
      projectedAbRes95: effectiveRes95,
      predictedAbBound,
      lockedBound: null,
    };
  }
  // Lock resolution strictly inside [minFloor, ceiling] before viewing B.
  const lockedBound = Math.min(ceiling, Math.max(effectiveRes95 * 1.25, 0.0025));
  return {
    calibrated: true,
    reason: 'ok',
    ceiling,
    aaEmpirical95,
    projectedAbRes95: effectiveRes95,
    predictedAbBound,
    lockedBound,
  };
}

/**
 * Evaluates Astra 6.3 Section 7 acceptance decision for a complete set of protected
 * workload/mode metric analyses and an optional single predeclared primary win metric.
 *
 * `metricEntries`: Array<{
 *   workload: string,
 *   metric: string,
 *   analysis: ReturnType<typeof analyzePairedMetric>,
 *   calibration: ReturnType<typeof calibrateFromAA>,
 * }>
 * `opts`: {
 *   primaryClaim?: string | null, // e.g. 'react_50_cdp.throughput_per_s' or null/'none'
 *   hardViolations?: Array<{ code: string, detail: string }>,
 * }
 */
export function evaluateAcceptance(metricEntries, opts = {}) {
  const primaryClaim = opts.primaryClaim && opts.primaryClaim !== 'none' ? opts.primaryClaim : null;
  const hardViolations = [...(opts.hardViolations || [])];
  const regressions = [];
  const inconclusiveReasons = [];
  let primaryResult = null;

  for (const entry of metricEntries) {
    const key = `${entry.workload}.${entry.metric}`;
    const a = entry.analysis;
    const cal = entry.calibration;
    const isPrimary = primaryClaim === key;

    if (!a || a.status !== 'ok') {
      inconclusiveReasons.push({
        key,
        code: 'missing_or_unknown_metric',
        detail: `Metric ${key} has missing/unknown values (${a?.missingPairs ?? 'all'} missing)`,
      });
      continue;
    }

    if (isPrimary) {
      primaryResult = {
        key,
        winConfirmed: a.upperCi < 0,
        estimate: a.estimate,
        pctChange: a.pctChange,
        lowerCi: a.lowerCi,
        upperCi: a.upperCi,
        lowerPct: a.lowerPct,
        upperPct: a.upperPct,
      };
    }

    if (!cal || !cal.calibrated || typeof cal.lockedBound !== 'number') {
      inconclusiveReasons.push({
        key,
        code: 'aa_not_calibrated',
        detail: `A/A calibration failed for ${key}: ${cal?.reason || 'uncalibrated'}`,
      });
      continue;
    }

    // Statistically established regression: lower95 > 0
    if (a.lowerCi > 0) {
      regressions.push({
        key,
        code: 'confirmed_regression',
        estimate: a.estimate,
        lowerCi: a.lowerCi,
        upperCi: a.upperCi,
        lockedBound: cal.lockedBound,
        detail: `Confirmed regression on ${key}: est=${(a.pctChange).toFixed(3)}%, 95% one-sided=[${(a.lowerPct).toFixed(3)}%, ${(a.upperPct).toFixed(3)}%]`,
      });
    } else if (a.upperCi > cal.lockedBound) {
      // Unresolved noise exceeds locked A/A bound
      inconclusiveReasons.push({
        key,
        code: 'upper_ci_exceeds_locked_bound',
        estimate: a.estimate,
        lowerCi: a.lowerCi,
        upperCi: a.upperCi,
        lockedBound: cal.lockedBound,
        detail: `Upper loss limit on ${key} (${(a.upperPct).toFixed(3)}%) exceeds locked bound (${(cal.lockedBound * 100).toFixed(3)}%)`,
      });
    }
  }

  let verdict = 'PASS';
  let decision = primaryClaim ? 'ACCEPT' : 'PASS_NO_REGRESSION';
  if (hardViolations.length > 0 || regressions.length > 0) {
    verdict = 'FAIL';
    decision = primaryClaim ? 'REJECT' : 'FAIL';
  } else if (primaryClaim && !primaryResult) {
    verdict = 'INCONCLUSIVE';
    decision = 'REJECT';
    inconclusiveReasons.push({
      key: primaryClaim,
      code: 'primary_metric_missing',
      detail: `Declared primary metric '${primaryClaim}' was not measured`,
    });
  } else if (primaryClaim && !primaryResult.winConfirmed) {
    verdict = 'FAIL';
    decision = 'REJECT';
    hardViolations.push({
      code: 'primary_win_not_established',
      detail: `Primary metric '${primaryClaim}' did not establish a credible 95% CI win: upperCi=${primaryResult.upperCi.toFixed(6)} (${primaryResult.upperPct.toFixed(3)}%, must be < 0)`,
    });
  } else if (inconclusiveReasons.length > 0) {
    verdict = 'INCONCLUSIVE';
    decision = primaryClaim ? 'REJECT' : 'INCONCLUSIVE';
  }

  const exitCode = verdict === 'PASS' ? 0 : (verdict === 'FAIL' ? 1 : 2);
  return {
    verdict,
    decision,
    exitCode,
    primaryClaim,
    primaryResult,
    hardViolations,
    regressions,
    inconclusiveReasons,
  };
}
