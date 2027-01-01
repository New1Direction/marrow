#!/usr/bin/env node
// Playwright Tier-2 CDP Regression Gate
// Reads the committed baseline (`eval/playwright/playwright_cdp_results.json`),
// executes every previously passing test (`chrome == passed && marrow == passed`)
// via Playwright's `--test-list` against `build/marrowd` (Tier 2 only), and fails
// loudly (exit 1) if ANY previously passing test breaks.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

// Transparently documented exclusions for `--ci` mode (headless Linux CI with no host Chrome GUI):
// 1. Playwright Inspector / Recorder specs launch a separate host `"chrome"` GUI window (`_showRecorder`),
//    which is not Marrow Tier 2 and fails on headless runners without a Chrome GUI channel.
// 2. `SS-080` races Marrow's intentional JS fuel limit against the test's 200 ms script timeout expectation.
const HOST_GUI_SPEC_PREFIXES = [
  'library/inspector/',
  'library/selector-generator.spec.ts::',
  'library/locator-generator.spec.ts::',
];
const TIMING_RACE_IDS = new Set([
  'library/screenshot.spec.ts::SS-080 should timeout when javascript is hanging',
]);

function isExcludedInCi(id) {
  if (TIMING_RACE_IDS.has(id)) return true;
  return HOST_GUI_SPEC_PREFIXES.some(p => id.startsWith(p));
}

function parseArgs(argv) {
  const args = {
    baseline: path.join(__dirname, 'playwright_cdp_results.json'),
    marrowd: process.env.MARROW_DAEMON_BIN || path.join(REPO_ROOT, 'build/marrowd'),
    workers: Number(process.env.PW_WORKERS || 8),
    timeoutSec: Number(process.env.PW_TIMEOUT_SEC || 30),
    suites: ['page', 'library'],
    ciMode: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--baseline') args.baseline = path.resolve(argv[++i]);
    else if (a === '--marrowd') args.marrowd = path.resolve(argv[++i]);
    else if (a === '--workers') args.workers = Number(argv[++i]);
    else if (a === '--timeout') args.timeoutSec = Number(argv[++i]);
    else if (a === '--suite') args.suites = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--ci') args.ciMode = true;
    else throw new Error(`Unknown flag: ${a}`);
  }
  return args;
}

function toTestListLine(id) {
  // Playwright --test-list expects `file › title1 › title2` relative to config.rootDir.
  return id.replace('::', ' › ');
}

function isLossyForTestList(id) {
  // Playwright's --test-list trims whitespace around tokens and splits on newlines.
  if (id.includes('\n')) return true;
  return toTestListLine(id).split(' › ').some(tok => tok !== tok.trim());
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.baseline)) {
    throw new Error(`Baseline JSON not found: ${args.baseline}`);
  }
  if (!fs.existsSync(args.marrowd)) {
    throw new Error(`marrowd binary not found: ${args.marrowd}`);
  }

  const base = JSON.parse(fs.readFileSync(args.baseline, 'utf8'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-pw-reg-'));
  const regressions = [];
  let totalChecked = 0;
  let totalPassed = 0;

  try {
    for (const suiteName of args.suites) {
      const sData = base.suites?.[suiteName];
      if (!sData?.chrome?.tests || !sData?.marrow?.tests) {
        throw new Error(`Baseline missing suite data for '${suiteName}'`);
      }
      const allPassing = Object.keys(sData.chrome.tests)
        .filter(id => sData.chrome.tests[id]?.status === 'passed' && sData.marrow.tests[id]?.status === 'passed')
        .filter(id => !isLossyForTestList(id))
        .sort();
      const excluded = args.ciMode ? allPassing.filter(isExcludedInCi) : [];
      const expectedIds = args.ciMode ? allPassing.filter(id => !isExcludedInCi(id)) : allPassing;
      if (excluded.length > 0) {
        console.log(`[pw-gate] ${suiteName}: excluding ${excluded.length} host-GUI-recorder/fuel-race test(s) in --ci mode (${expectedIds.length} stable pure-Tier-2 tests gated)`);
      }

      if (expectedIds.length === 0) {
        throw new Error(`Baseline has 0 passing tests for suite '${suiteName}'`);
      }

      const listPath = path.join(tmpDir, `${suiteName}.list`);
      const outJson = path.join(tmpDir, `${suiteName}.json`);
      fs.writeFileSync(listPath, expectedIds.map(toTestListLine).join('\n') + '\n', 'utf8');

      console.log(`[pw-gate] Running ${expectedIds.length} baseline-passing '${suiteName}' tests against ${args.marrowd} (workers=${args.workers})...`);
      execFileSync(
        process.execPath,
        [
          path.join(__dirname, 'run_playwright_cdp.mjs'),
          '--suite', suiteName,
          '--engine', 'marrow',
          '--marrowd', args.marrowd,
          '--workers', String(args.workers),
          '--marrow-workers', String(args.workers),
          '--timeout', String(args.timeoutSec),
          '--test-list', listPath,
          '--out-json', outJson,
          '--no-md',
        ],
        { stdio: 'inherit' },
      );

      const cur = JSON.parse(fs.readFileSync(outJson, 'utf8'));
      const curTests = cur.suites?.[suiteName]?.marrow?.tests || {};
      let suitePassed = 0;
      for (const id of expectedIds) {
        totalChecked++;
        const res = curTests[id];
        if (res?.status === 'passed') {
          suitePassed++;
          totalPassed++;
        } else {
          const cleanErr = String(res?.error || '').replace(/\x1b\[[0-9;]*m/g, '');
          const errLines = cleanErr.split('\n').map(l => l.trimEnd()).filter(Boolean).slice(0, 10);
          regressions.push({
            suite: suiteName,
            id,
            status: res?.status || 'missing',
            error: errLines.join(' | ').slice(0, 600),
          });
        }
      }
      console.log(`[pw-gate] ${suiteName}: ${suitePassed}/${expectedIds.length} passed`);
    }

    if (regressions.length > 0) {
      console.error(`\nFAIL [playwright-regression-gate]: ${regressions.length}/${totalChecked} previously passing Playwright test(s) broke:`);
      for (const r of regressions.slice(0, 50)) {
        console.error(`  - [${r.suite}][${r.status}] ${r.id}${r.error ? ` :: ${r.error}` : ''}`);
      }
      if (regressions.length > 50) {
        console.error(`  ... and ${regressions.length - 50} more`);
      }
      process.exit(1);
    }

    console.log(`\nPASS [playwright-regression-gate]: ${totalPassed}/${totalChecked} baseline-passing Playwright CDP tests passed with 0 regressions.`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
