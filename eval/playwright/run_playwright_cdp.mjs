#!/usr/bin/env node
// Official Playwright `chromium-page` & `chromium-library` CDP Conformance Harness
// Compares Marrow Tier 2 (no Tier 3, no auto-escalate) against Chrome on the same machine
// using the exact Playwright commit pinned by context-dot-dev/blood-browser (1.66.1).
//
// Score = tests both pass / tests Chrome passes. Skips, crashes, missing and timeouts count as misses.
// Harness design adapted from context-dot-dev/blood-browser/tests/suites (MIT License).
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const PW_REPO = 'microsoft/playwright';
const PW_REV = '4222ebe7f99e30789ee65f29b14ac9f29f7ff9bd';
const PW_VERSION = '1.66.1';
const CACHE_ROOT = path.resolve(process.env.MARROW_PW_CACHE || path.join(os.homedir(), '.cache/marrow-playwright'));
const PW_DIR = path.join(CACHE_ROOT, `pw-${PW_REV.slice(0, 8)}`);
const CONNECT_CJS = path.join(__dirname, 'connect.cjs');
const REPORTER_CJS = path.join(__dirname, 'reporter.cjs');

const IS_DARWIN = os.platform() === 'darwin';

function sha256File(filePath) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(filePath));
  return h.digest('hex');
}

function safeExec(bin, args, opts = {}) {
  try {
    return execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
  } catch (e) {
    return String(e.stdout || e.stderr || '').trim();
  }
}

function resolveDefaultChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.CHROME,
    ...(IS_DARWIN
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
        ]
      : [
          '/usr/local/bin/chrome-headless-shell',
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
        ]),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return path.resolve(c);
  }
  return '';
}

function parseArgs(argv) {
  const args = {
    suite: 'all', // 'page' | 'library' | 'all'
    engine: 'both', // 'both' | 'chrome' | 'marrow'
    workers: Number(process.env.PW_WORKERS || 8),
    marrowWorkers: Number(process.env.PW_MARROW_WORKERS || 0),
    timeoutSec: Number(process.env.PW_TIMEOUT_SEC || 30),
    grep: '',
    chromeBin: resolveDefaultChrome(),
    marrowdBin: process.env.MARROW_DAEMON_BIN || path.join(REPO_ROOT, 'build/marrowd'),
    reuseChromeJson: '',
    outJson: path.join(__dirname, 'playwright_cdp_results.json'),
    outMd: path.join(REPO_ROOT, 'docs/playwright.md'),
    writeMd: true,
    keepWorkDir: false,
    testListFile: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--suite') args.suite = argv[++i];
    else if (a === '--engine') args.engine = argv[++i];
    else if (a === '--workers') args.workers = Number(argv[++i]);
    else if (a === '--marrow-workers') args.marrowWorkers = Number(argv[++i]);
    else if (a === '--timeout') args.timeoutSec = Number(argv[++i]);
    else if (a === '--grep') args.grep = argv[++i];
    else if (a === '--chrome') args.chromeBin = path.resolve(argv[++i]);
    else if (a === '--marrowd') args.marrowdBin = path.resolve(argv[++i]);
    else if (a === '--reuse-chrome') args.reuseChromeJson = path.resolve(argv[++i]);
    else if (a === '--out-json') args.outJson = path.resolve(argv[++i]);
    else if (a === '--out-md') args.outMd = path.resolve(argv[++i]);
    else if (a === '--no-md') args.writeMd = false;
    else if (a === '--test-list') args.testListFile = path.resolve(argv[++i]);
    else if (a === '--keep-workdir') args.keepWorkDir = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node eval/playwright/run_playwright_cdp.mjs [--suite all|page|library] [--engine both|chrome|marrow] [--workers 6] [--timeout 30] [--grep REGEX] [--reuse-chrome PATH] [--out-json PATH] [--out-md PATH] [--no-md] [--test-list PATH]');
      process.exit(0);
    } else {
      throw new Error(`Unknown flag: ${a}`);
    }
  }
  if (!args.marrowWorkers) args.marrowWorkers = args.workers;
  if (!['all', 'page', 'library'].includes(args.suite)) throw new Error(`Invalid --suite: ${args.suite}`);
  if (!['both', 'chrome', 'marrow'].includes(args.engine)) throw new Error(`Invalid --engine: ${args.engine}`);
  if (args.engine !== 'marrow' && !args.reuseChromeJson && (!args.chromeBin || !fs.existsSync(args.chromeBin))) {
    throw new Error(`Chrome binary not found: ${args.chromeBin || '(unset)'}`);
  }
  if (args.engine !== 'chrome' && (!args.marrowdBin || !fs.existsSync(args.marrowdBin))) {
    throw new Error(`marrowd binary not found: ${args.marrowdBin}`);
  }
  return args;
}

function ensurePlaywrightBuilt() {
  const marker = path.join(PW_DIR, '.built');
  if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8').trim() !== PW_REV) {
    fs.mkdirSync(CACHE_ROOT, { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(CACHE_ROOT, 'dl-'));
    try {
      const archive = path.join(tmpDir, 'pw.tar.gz');
      console.log(`[pw-setup] Downloading ${PW_REPO}@${PW_REV}...`);
      execFileSync('curl', ['--retry', '2', '-fsSL', `https://codeload.github.com/${PW_REPO}/tar.gz/${PW_REV}`, '-o', archive], { stdio: 'inherit' });
      fs.rmSync(PW_DIR, { recursive: true, force: true });
      fs.mkdirSync(PW_DIR, { recursive: true });
      execFileSync('tar', ['xzf', archive, '-C', PW_DIR, '--strip-components=1'], { stdio: 'inherit' });
      console.log('[pw-setup] Installing npm dependencies (--ignore-scripts)...');
      execFileSync('npm', ['ci', '--ignore-scripts', '--no-fund', '--no-audit'], { cwd: PW_DIR, stdio: 'inherit' });
      console.log('[pw-setup] Building Playwright...');
      execFileSync('npm', ['run', 'build'], { cwd: PW_DIR, stdio: 'inherit' });
      fs.writeFileSync(marker, PW_REV);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
  // Hook ONLY worker browser fixture in testModeFixtures.ts (zero spec edits).
  const fixturePath = path.join(PW_DIR, 'tests/config/testModeFixtures.ts');
  const src = fs.readFileSync(fixturePath, 'utf8');
  if (!src.includes('CONTROL_CONNECT')) {
    const anchor = "  mode: ['default',";
    if (!src.includes(anchor)) throw new Error(`Anchor not found in ${fixturePath}`);
    const patched = src.replace(
      anchor,
      "  ...(process.env.CONTROL_CONNECT ? {browser: require(process.env.CONTROL_CONNECT)} : {}),\n" + anchor,
    );
    fs.writeFileSync(fixturePath, patched, 'utf8');
  }
}

function readJournal(journalPath, interruptedStatus) {
  const tests = {};
  if (!fs.existsSync(journalPath)) return tests;
  const raw = fs.readFileSync(journalPath, 'utf8');
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    // Ignore torn final line if file did not end with newline
    if (i === lines.length - 1 && !raw.endsWith('\n')) break;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.status === 'running') obj.status = interruptedStatus;
    const id = obj.id;
    delete obj.id;
    tests[id] = obj;
  }
  return tests;
}

function killProcessGroup(pid) {
  try { process.kill(-pid, 'SIGKILL'); } catch {}
  try { process.kill(pid, 'SIGKILL'); } catch {}
}

function runPlaywrightOnce({ project, workers, timeoutSec, grep, testListPath, journalPath, logPath, artifactsDir, env }) {
  return new Promise(resolve => {
    const cliArgs = [
      'packages/playwright/cli.js',
      'test',
      '-c', 'tests/library/playwright.config.ts',
      `--project=${project}`,
      '--max-failures=0',
      '--retries=0',
      '--pass-with-no-tests',
      `--workers=${workers}`,
      '--reporter', REPORTER_CJS,
      '--output', artifactsDir,
      '--timeout', String(timeoutSec * 1000),
    ];
    if (testListPath) {
      cliArgs.push('--test-list', testListPath);
    } else if (grep) {
      cliArgs.push('--grep', grep);
    }

    fs.writeFileSync(journalPath, '');
    const logStream = fs.createWriteStream(logPath, { flags: 'a' });
    const t0 = Date.now();
    const proc = spawn(process.execPath, cliArgs, {
      cwd: PW_DIR,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.stdout.pipe(logStream);
    proc.stderr.pipe(logStream);

    const inactivityMs = Math.max(90, timeoutSec * 4) * 1000;
    let lastSize = 0;
    let lastActiveAt = Date.now();
    let timedOutWatchdog = false;
    let settled = false;

    const watcher = setInterval(() => {
      try {
        const sz = fs.existsSync(journalPath) ? fs.statSync(journalPath).size : 0;
        if (sz !== lastSize) {
          lastSize = sz;
          lastActiveAt = Date.now();
        } else if (Date.now() - lastActiveAt > inactivityMs) {
          timedOutWatchdog = true;
          logStream.write(`\n[watchdog] No journal progress for ${inactivityMs / 1000}s; killing worker group\n`);
          killProcessGroup(proc.pid);
        }
      } catch {}
    }, 2000);

    proc.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearInterval(watcher);
      killProcessGroup(proc.pid);
      logStream.end();
      const seconds = Number(((Date.now() - t0) / 1000).toFixed(2));
      resolve({
        exitCode: timedOutWatchdog ? 124 : (code ?? (signal ? 128 : 1)),
        seconds,
        watchdog: timedOutWatchdog,
      });
    });
  });
}

async function runSuiteForEngine({ suiteName, engine, args, workDir, fakeBrowserBin }) {
  const project = `chromium-${suiteName}`;
  const sideDir = path.join(workDir, `${suiteName}-${engine}`);
  fs.mkdirSync(sideDir, { recursive: true });
  const logPath = path.join(sideDir, 'run.log');
  const artifactsDir = path.join(sideDir, 'artifacts');

  const baseEnv = { ...process.env };
  for (const k of ['CI', 'CONTROL_CONNECT', 'PW_TEST_CONNECT_WS_ENDPOINT', 'PWTEST_CHANNEL', 'PWTEST_MODE', 'EXTRA_LAUNCH_OPTIONS', 'DEBUGGER_ATTACHED', 'MARROW_TIER3_BIN', 'MARROW_TIER3_CDP', 'MARROW_AUTO_ESCALATE']) {
    delete baseEnv[k];
  }
  baseEnv.MARROW_PW_ENGINE = engine;
  if (engine === 'chrome') {
    baseEnv.CONTROL_CONNECT = CONNECT_CJS;
    baseEnv.CHROME_BIN = args.chromeBin;
    baseEnv.CRPATH = args.chromeBin;
  } else {
    baseEnv.MARROW_DAEMON_BIN = args.marrowdBin;
    // Native Playwright executablePath launch of Marrow Tier 2:
    // - Do NOT set CONTROL_CONNECT (connectOverCDP leaves _browser.options.customExecutablePath unset,
    //   which would let recorderApp fall back to system Chrome!).
    // - Poison alternate Chromium env paths so zero Chromium fallback is possible.
    baseEnv.CRPATH = args.marrowdBin;
    baseEnv.CHROMIUM = '/nonexistent/marrow-blocks-chromium';
    baseEnv.BLOOD_CHROMIUM_FULL = '/nonexistent/marrow-blocks-chromium';
    baseEnv.CHROMIUM_HEADED = '/nonexistent/marrow-blocks-chromium';
  }

  const listChromePids = () => {
    const out = safeExec('pgrep', ['-f', 'Google Chrome|chrome-headless-shell|Chromium']);
    return new Set(out.split('\n').map(s => s.trim()).filter(Boolean));
  };
  const chromeBefore = engine === 'marrow' ? listChromePids() : new Set();

  let totalSeconds = 0;
  let lastExit = 0;
  const journal0 = path.join(sideDir, 'journal-0.jsonl');
  baseEnv.JOURNAL = journal0;

  const engineWorkers = engine === 'marrow' ? args.marrowWorkers : args.workers;
  console.log(`[pw-run] ${suiteName} :: ${engine} (workers=${engineWorkers}, timeout=${args.timeoutSec}s${args.grep ? `, grep=${args.grep}` : ''})...`);
  const r0 = await runPlaywrightOnce({
    project,
    workers: engineWorkers,
    timeoutSec: args.timeoutSec,
    grep: args.grep,
    testListPath: args.testListFile || '',
    journalPath: journal0,
    logPath,
    artifactsDir,
    env: baseEnv,
  });
  totalSeconds += r0.seconds;
  lastExit = r0.exitCode;
  const tests = readJournal(journal0, r0.watchdog ? 'timedOut' : 'interrupted');

  // If the watchdog killed a wedged worker, continue ONLY unstarted (`missing`) tests.
  // Never retry a passed, failed, skipped, timedOut, or interrupted test.
  let runIdx = 1;
  while (r0.watchdog || lastExit === 124) {
    const remaining = Object.entries(tests)
      .filter(([, v]) => v.status === 'missing')
      .map(([id]) => id);
    if (!remaining.length) break;
    const prevMissing = remaining.length;
    const listPath = path.join(sideDir, `remaining-${runIdx}.list`);
    fs.writeFileSync(listPath, remaining.map(id => id.replace('::', ' › ')).join('\n') + '\n');
    const jPath = path.join(sideDir, `journal-${runIdx}.jsonl`);
    const nextEnv = { ...baseEnv, JOURNAL: jPath };
    console.log(`[pw-run] ${suiteName} :: ${engine} continuing ${remaining.length} unstarted tests (pass ${runIdx})...`);
    const rN = await runPlaywrightOnce({
      project,
      workers: engineWorkers,
      timeoutSec: args.timeoutSec,
      grep: '',
      testListPath: listPath,
      journalPath: jPath,
      logPath,
      artifactsDir,
      env: nextEnv,
    });
    totalSeconds += rN.seconds;
    lastExit = rN.exitCode;
    const cont = readJournal(jPath, rN.watchdog ? 'timedOut' : 'interrupted');
    let progressed = 0;
    for (const [id, val] of Object.entries(cont)) {
      if (tests[id] && tests[id].status === 'missing' && val.status !== 'missing') {
        tests[id] = val;
        progressed++;
      }
    }
    if (progressed === 0 || Object.values(tests).filter(v => v.status === 'missing').length >= prevMissing) break;
    runIdx++;
  }

  if (engine === 'marrow') {
    const chromeAfter = listChromePids();
    const spawned = [...chromeAfter].filter(pid => !chromeBefore.has(pid));
    if (spawned.length > 0) {
      throw new Error(`Chromium fallback detected during Marrow-only run! New Chrome PIDs: ${spawned.join(', ')}`);
    }
  }
  const counts = {};
  for (const v of Object.values(tests)) {
    counts[v.status] = (counts[v.status] || 0) + 1;
  }
  console.log(`[pw-done] ${suiteName} :: ${engine} in ${totalSeconds.toFixed(1)}s ->`, JSON.stringify(counts));
  return {
    seconds: Number(totalSeconds.toFixed(2)),
    exitCode: lastExit,
    counts,
    tests,
  };
}

function normalizeErrorSignature(err) {
  const cleanLines = String(err || '')
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean);
  let sig = cleanLines[0] || '(no error message)';
  if (/Test timeout of \d+ms exceeded/i.test(sig) && cleanLines.length > 1) {
    const action = cleanLines.find((l, idx) => idx > 0 && /^Error:\s*/.test(l)) || cleanLines[1];
    const callLog = cleanLines.find(l => l.startsWith('- ')) || '';
    sig = callLog ? `${action} | ${callLog}` : action;
  }
  return sig
    .replace(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, 'http://localhost:PORT')
    .replace(/https:\/\/(127\.0\.0\.1|localhost):\d+/g, 'https://localhost:PORT')
    .replace(/ws:\/\/(127\.0\.0\.1|localhost):\d+\/\S+/g, 'ws://localhost:PORT/TOKEN')
    .replace(/\b\d+ms\b/g, 'Nms')
    .replace(/\/tmp\/mpw-[A-Za-z0-9_-]+/g, '/tmp/mpw-XXX')
    .slice(0, 160);
}

function compareSuite(chromeTests, marrowTests) {
  const allIds = [...new Set([...Object.keys(chromeTests), ...Object.keys(marrowTests)])].sort();
  let chromePassed = 0;
  let bothPassed = 0;
  const chromeStatuses = {};
  const marrowOnChromePass = {};
  const byFile = {};
  const rootCauses = {};

  for (const id of allIds) {
    const file = id.split('::')[0];
    const c = chromeTests[id]?.status || 'missing';
    const m = marrowTests[id]?.status || 'missing';
    chromeStatuses[c] = (chromeStatuses[c] || 0) + 1;

    if (!byFile[file]) {
      byFile[file] = { chrome_passed: 0, both_passed: 0, chrome_non_pass: 0, marrow_misses: {} };
    }
    if (c === 'passed') {
      chromePassed++;
      byFile[file].chrome_passed++;
      if (m === 'passed') {
        bothPassed++;
        byFile[file].both_passed++;
      } else {
        marrowOnChromePass[m] = (marrowOnChromePass[m] || 0) + 1;
        byFile[file].marrow_misses[m] = (byFile[file].marrow_misses[m] || 0) + 1;
        const sig = m === 'skipped'
          ? `[skipped] ${marrowTests[id]?.error || 'test skipped on Marrow'}`
          : `[${m}] ${normalizeErrorSignature(marrowTests[id]?.error)}`;
        if (!rootCauses[sig]) rootCauses[sig] = { count: 0, status: m, sample_ids: [] };
        rootCauses[sig].count++;
        if (rootCauses[sig].sample_ids.length < 5) rootCauses[sig].sample_ids.push(id);
      }
    } else {
      byFile[file].chrome_non_pass++;
    }
  }

  const percent = chromePassed > 0 ? Number(((100 * bothPassed) / chromePassed).toFixed(2)) : 0;
  const topRootCauses = Object.entries(rootCauses)
    .map(([signature, v]) => ({ signature, ...v }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 40);

  return {
    total_tests: allIds.length,
    chrome_passed: chromePassed,
    both_passed: bothPassed,
    score_percent: percent,
    chrome_statuses: chromeStatuses,
    marrow_misses_on_chrome_pass: marrowOnChromePass,
    by_file: byFile,
    top_root_causes: topRootCauses,
  };
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# Playwright CDP Conformance Score (Marrow Tier 2 vs. Chrome)');
  lines.push('');
  lines.push('Official Playwright `chromium-page` and `chromium-library` suites executed over Chrome DevTools Protocol (`connectOverCDP`) against **Marrow Tier 2 only** (zero Tier 3, zero `--auto-escalate`) vs. headless Chrome on the same machine.');
  lines.push('');
  lines.push('> **Scoring rule:** `Score = tests both pass / tests Chrome passes`. Skips, crashes, timeouts, and missing tests all count as misses. Zero Playwright test assertions, prompts, timeouts, or skip lists were modified.');
  lines.push('');
  lines.push('## Environment & Provenance');
  lines.push('');
  lines.push(`- **Commit:** \`${report.meta.git_commit}\``);
  lines.push(`- **Date (UTC):** \`${report.meta.timestamp_utc}\``);
  lines.push(`- **Marrow:** \`${report.meta.marrowd_version}\` (Tier 2 only; SHA-256 \`${report.meta.marrowd_sha256.slice(0, 16)}...\`)`);
  lines.push(`- **Chrome (Control):** \`${report.meta.chrome_version}\``);
  lines.push(`- **Playwright:** \`${report.meta.playwright_version}\` (\`${report.meta.playwright_repo}@${report.meta.playwright_rev}\` — exact commit pinned by \`context-dot-dev/blood-browser\`)`);
  lines.push(`- **Machine:** \`${report.meta.os} ${report.meta.arch}\` (${report.meta.cpu_count} CPUs, Node \`${report.meta.node_version}\`, \`--workers ${report.meta.workers}\`, \`--timeout ${report.meta.timeout_sec}s\`)`);
  lines.push(`- **Raw JSON:** [\`eval/playwright/playwright_cdp_results.json\`](../eval/playwright/playwright_cdp_results.json)`);
  lines.push('');
  lines.push('## Reproduce Command');
  lines.push('');
  lines.push('```sh');
  lines.push(report.meta.reproduce_command);
  lines.push('```');
  lines.push('');
  lines.push('## Overall Score');
  lines.push('');
  lines.push('| Suite | Both Pass / Chrome Pass | Score | Chrome Non-Pass | Marrow Misses (on Chrome Pass) | Wall Time (Chrome / Marrow) |');
  lines.push('|---|---:|---:|---|---|---|');
  for (const sName of Object.keys(report.suites)) {
    const s = report.suites[sName];
    const c = s.comparison;
    const cNon = Object.entries(c.chrome_statuses).filter(([k]) => k !== 'passed').map(([k, v]) => `${v} ${k}`).join(', ') || '—';
    const mMiss = Object.entries(c.marrow_misses_on_chrome_pass).map(([k, v]) => `${v} ${k}`).join(', ') || '—';
    lines.push(`| \`${sName}\` | **${c.both_passed} / ${c.chrome_passed}** | **${c.score_percent}%** | ${cNon} | ${mMiss} | ${s.chrome.seconds}s / ${s.marrow.seconds}s |`);
  }
  const tot = report.combined;
  if (tot) {
    const cNon = Object.entries(tot.chrome_statuses).filter(([k]) => k !== 'passed').map(([k, v]) => `${v} ${k}`).join(', ') || '—';
    const mMiss = Object.entries(tot.marrow_misses_on_chrome_pass).map(([k, v]) => `${v} ${k}`).join(', ') || '—';
    lines.push(`| **Combined (\`page + library\`)** | **${tot.both_passed} / ${tot.chrome_passed}** | **${tot.score_percent}%** | ${cNon} | ${mMiss} | — |`);
  }
  lines.push('');

  if (tot && tot.top_root_causes.length) {
    lines.push('## Top Failure Root Causes (Combined, Chrome-Passing Tests)');
    lines.push('');
    lines.push('| Count | Failure Signature | Sample Test |');
    lines.push('|---:|---|---|');
    for (const rc of tot.top_root_causes.slice(0, 25)) {
      const sig = rc.signature.replace(/\|/g, '\\|').replace(/`/g, "'");
      const sample = (rc.sample_ids[0] || '').replace(/\|/g, '\\|');
      lines.push(`| ${rc.count} | \`${sig}\` | \`${sample}\` |`);
    }
    lines.push('');
  }

  for (const sName of Object.keys(report.suites)) {
    const s = report.suites[sName];
    lines.push(`## Per-File Breakdown: \`${sName}\``);
    lines.push('');
    lines.push('| Spec File | Both / Chrome | % | Marrow Misses |');
    lines.push('|---|---:|---:|---|');
    const files = Object.entries(s.comparison.by_file).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [file, row] of files) {
      const pct = row.chrome_passed ? `${((100 * row.both_passed) / row.chrome_passed).toFixed(1)}%` : '—';
      const miss = Object.entries(row.marrow_misses).map(([k, v]) => `${v} ${k}`).join(', ') || '—';
      lines.push(`| \`${file}\` | ${row.both_passed}/${row.chrome_passed} | ${pct} | ${miss} |`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensurePlaywrightBuilt();

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-pw-run-'));
  const fakeBrowserBin = path.join(workDir, 'no-launch-tier2-only.sh');
  fs.writeFileSync(fakeBrowserBin, '#!/bin/sh\necho "Marrow Tier-2 CDP only: browserType.launch unsupported" >&2\nexit 1\n', { mode: 0o755 });

  let priorChrome = null;
  if (args.reuseChromeJson) {
    priorChrome = JSON.parse(fs.readFileSync(args.reuseChromeJson, 'utf8'));
    if (priorChrome.meta?.playwright_rev !== PW_REV || priorChrome.meta?.timeout_sec !== args.timeoutSec) {
      throw new Error(`Incompatible --reuse-chrome JSON (rev/timeout mismatch)`);
    }
    if (args.chromeBin && fs.existsSync(args.chromeBin) && priorChrome.meta?.chrome_sha256) {
      const curSha = sha256File(args.chromeBin);
      if (curSha !== priorChrome.meta.chrome_sha256) {
        throw new Error(`Chrome binary SHA-256 mismatch vs --reuse-chrome JSON`);
      }
    }
  }

  const suitesToRun = args.suite === 'all' ? ['page', 'library'] : [args.suite];
  const suitesOut = {};

  try {
    for (const suiteName of suitesToRun) {
      let chromeRes = null;
      let marrowRes = null;

      if (priorChrome && priorChrome.suites?.[suiteName]?.chrome) {
        chromeRes = priorChrome.suites[suiteName].chrome;
        console.log(`[pw-reuse] ${suiteName} :: chrome reused (${chromeRes.counts?.passed || 0} passed)`);
      } else if (args.engine === 'both' || args.engine === 'chrome') {
        chromeRes = await runSuiteForEngine({ suiteName, engine: 'chrome', args, workDir, fakeBrowserBin });
      }

      if (args.engine === 'both' || args.engine === 'marrow') {
        marrowRes = await runSuiteForEngine({ suiteName, engine: 'marrow', args, workDir, fakeBrowserBin });
      }

      const comparison = chromeRes && marrowRes
        ? compareSuite(chromeRes.tests, marrowRes.tests)
        : null;

      suitesOut[suiteName] = {
        chrome: chromeRes,
        marrow: marrowRes,
        comparison,
      };
    }

    let combined = null;
    if (suitesToRun.every(s => suitesOut[s].chrome && suitesOut[s].marrow)) {
      const allChrome = {};
      const allMarrow = {};
      for (const s of suitesToRun) {
        Object.assign(allChrome, suitesOut[s].chrome.tests);
        Object.assign(allMarrow, suitesOut[s].marrow.tests);
      }
      combined = compareSuite(allChrome, allMarrow);
    }

    const gitCommit = safeExec('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD']) || 'unknown';
    const marrowdVer = args.marrowdBin && fs.existsSync(args.marrowdBin) ? safeExec(args.marrowdBin, ['--version']) : '';
    const chromeVer = priorChrome
      ? priorChrome.meta.chrome_version
      : (args.chromeBin && fs.existsSync(args.chromeBin) ? safeExec(args.chromeBin, ['--version']) : '');

    const report = {
      schema_version: 'marrow.playwright_cdp.v1',
      meta: {
        timestamp_utc: new Date().toISOString(),
        git_commit: gitCommit,
        os: os.platform(),
        arch: os.arch(),
        os_release: os.release(),
        cpu_count: os.cpus().length,
        node_version: process.version,
        playwright_repo: PW_REPO,
        playwright_rev: PW_REV,
        playwright_version: PW_VERSION,
        marrowd_version: marrowdVer,
        marrowd_sha256: args.marrowdBin && fs.existsSync(args.marrowdBin) ? sha256File(args.marrowdBin) : '',
        chrome_version: chromeVer,
        chrome_sha256: priorChrome
          ? priorChrome.meta.chrome_sha256
          : (args.chromeBin && fs.existsSync(args.chromeBin) ? sha256File(args.chromeBin) : ''),
        workers: args.workers,
        marrow_workers: args.marrowWorkers,
        timeout_sec: args.timeoutSec,
        grep: args.grep,
        reproduce_command: `node eval/playwright/run_playwright_cdp.mjs --suite all --workers ${args.workers} --marrow-workers ${args.marrowWorkers} --timeout ${args.timeoutSec}`,
      },
      combined,
      suites: suitesOut,
    };

    fs.mkdirSync(path.dirname(args.outJson), { recursive: true });
    fs.writeFileSync(args.outJson, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(`[pw-saved] JSON -> ${args.outJson}`);

    if (args.writeMd && combined) {
      fs.mkdirSync(path.dirname(args.outMd), { recursive: true });
      fs.writeFileSync(args.outMd, renderMarkdown(report), 'utf8');
      console.log(`[pw-saved] Markdown -> ${args.outMd}`);
    }

    if (combined) {
      console.log('\n=== PLAYWRIGHT CDP SCORE SUMMARY ===');
      for (const s of suitesToRun) {
        const c = suitesOut[s].comparison;
        console.log(`  ${s.padEnd(8)}: ${c.both_passed} / ${c.chrome_passed} (${c.score_percent}%)`);
      }
      console.log(`  COMBINED: ${combined.both_passed} / ${combined.chrome_passed} (${combined.score_percent}%)`);
    }
  } finally {
    if (!args.keepWorkDir) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
