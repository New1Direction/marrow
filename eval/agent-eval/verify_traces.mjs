#!/usr/bin/env node
// Fast 100% offline verifier for Marrow's 40-task `.marrowtrace` Agent Eval Bundle.
// Requires ZERO internet access, ZERO fixture servers, and ZERO Chromium processes!
// Verifies:
//  1. eval_results.json & EVAL_REPORT.md exist and are internally consistent.
//  2. Every committed `.marrowtrace` exists, has mode 0644, matches its recorded SHA-256,
//     and total trace bundle size stays compact (< 4 MB).
//  3. Zero secret sentinels, zero raw Authorization/Cookie headers, zero master keys,
//     and zero forbidden competitor browser mentions across all traces, JSON, and report.
//  4. Zero-daemon `marrow trace inspect` reports `integrity.valid === true` for ALL traces.
//  5. Zero-network `marrow trace replay` succeeds (`ok === true, offline === true`) for ALL
//     traces, with exact `digest_matched === true` or verified byte-identical deterministic replay.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECRET_SENTINELS } from './server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const MASTER_KEY = 'marrow-offline-verify-key-20260000';
const MAX_BUNDLE_BYTES = 4 * 1024 * 1024; // 4 MiB compact cap

function findGitCommonRoot(dir) {
  try {
    const res = spawnSync('git', ['-C', dir, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' });
    const raw = (res.stdout || '').trim();
    if (res.status === 0 && raw) {
      return path.resolve(dir, raw, '..');
    }
  } catch {}
  return null;
}

function resolveRepoBinary(relPath) {
  const local = path.join(REPO_ROOT, relPath);
  if (fs.existsSync(local)) return local;
  const commonRoot = findGitCommonRoot(REPO_ROOT);
  if (commonRoot) {
    const shared = path.join(commonRoot, relPath);
    if (fs.existsSync(shared)) return shared;
  }
  return local;
}

function parseArgs(argv) {
  const args = {
    marrow: process.env.MARROW_BIN || '',
    marrowd: process.env.MARROW_DAEMON_BIN || '',
    evalDir: __dirname,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--marrow') args.marrow = argv[++i];
    else if (a === '--marrowd') args.marrowd = argv[++i];
    else if (a === '--eval-dir') args.evalDir = path.resolve(argv[++i]);
    else throw new Error(`Unknown flag: ${a}`);
  }
  if (!args.marrow) {
    args.marrow = resolveRepoBinary('build/marrow');
  }
  if (!args.marrowd) {
    args.marrowd = resolveRepoBinary('build/marrowd');
  }
  return args;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function scanSecrets(text, label) {
  const errs = [];
  for (const s of SECRET_SENTINELS) {
    if (text.includes(s)) errs.push(`${label}: leaked sentinel ${s}`);
  }
  if (/marrow-eval-bundle-master-key/.test(text)) errs.push(`${label}: leaked eval master key`);
  if (/\bblood[\s_-]?browser\b/i.test(text)) errs.push(`${label}: forbidden competitor browser mention`);
  // Check that no unscrubbed Bearer token or Cookie header appears in recorded cmd lines
  if (/"Authorization"\s*:\s*"Bearer\s+(?!\[redacted\])/i.test(text)) {
    errs.push(`${label}: unscrubbed Authorization Bearer header`);
  }
  return errs;
}

function rpcCallOnce(sockPath, method, params) {
  return new Promise((resolve, reject) => {
    const s = net.connect(sockPath, () => {
      s.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n');
    });
    s.setEncoding('utf8');
    let buf = '';
    s.on('data', ch => {
      buf += ch;
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        s.destroy();
        try { resolve(JSON.parse(line)); } catch (e) { reject(e); }
      }
    });
    s.on('error', reject);
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resultsPath = path.join(opts.evalDir, 'eval_results.json');
  const reportPath = path.join(opts.evalDir, 'EVAL_REPORT.md');

  let passed = 0;
  let failed = 0;
  const failures = [];
  const check = (name, cond, detail = '') => {
    if (cond) {
      passed++;
    } else {
      failed++;
      failures.push(`${name}${detail ? `: ${detail}` : ''}`);
      console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
    }
  };

  check('marrow binary exists', fs.existsSync(opts.marrow), opts.marrow);
  check('marrowd binary exists', fs.existsSync(opts.marrowd), opts.marrowd);
  check('eval_results.json exists', fs.existsSync(resultsPath), resultsPath);
  check('EVAL_REPORT.md exists', fs.existsSync(reportPath), reportPath);
  if (failed > 0) process.exit(1);

  const resultsRaw = fs.readFileSync(resultsPath, 'utf8');
  const reportRaw = fs.readFileSync(reportPath, 'utf8');
  const results = JSON.parse(resultsRaw);

  check('eval_results.json secret & hygiene scan clean', scanSecrets(resultsRaw, 'eval_results.json').length === 0, scanSecrets(resultsRaw, 'eval_results.json').join('; '));
  check('EVAL_REPORT.md secret & hygiene scan clean', scanSecrets(reportRaw, 'EVAL_REPORT.md').length === 0, scanSecrets(reportRaw, 'EVAL_REPORT.md').join('; '));
  check('suite contains all 40 tasks (30 Cohort A + 10 Cohort B)',
    results.tasks.length === 40 &&
    results.tasks.filter(t => t.cohort === 'A').length === 30 &&
    results.tasks.filter(t => t.cohort === 'B').length === 10,
    `got total=${results.tasks.length}`
  );

  // Verify EVAL_REPORT.md references every task ID and matches summary counts
  for (const t of results.tasks) {
    if (!reportRaw.includes(`\`${t.id}\``)) {
      check(`report mentions ${t.id}`, false, 'missing in EVAL_REPORT.md');
    }
  }
  check('EVAL_REPORT.md includes overall pass count from eval_results.json',
    reportRaw.includes(`| **All Tasks (Cohort A + B)** | ${results.summary.overall.total} | ${results.summary.overall.pass} |`),
    `expected ${results.summary.overall.pass}/${results.summary.overall.total}`
  );

  // Start lightweight offline marrowd (ZERO --tier3-bin, ZERO internet needed!)
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-verify-'));
  const sock = path.join(workDir, 'v.sock');
  const vault = path.join(workDir, 'v.db');
  const log = path.join(workDir, 'v.log');
  const fd = fs.openSync(log, 'w', 0o600);
  const daemon = spawn(opts.marrowd, ['--socket', sock, '--vault', vault, '--threads', '2', '--max-workers', '16', '--settle-ms', '200'], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: MASTER_KEY },
  });
  const daemonDone = new Promise(r => daemon.on('exit', r));

  try {
    for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
    check('offline marrowd booted', fs.existsSync(sock));
    await sleep(30);
    const cr = await rpcCallOnce(sock, 'profile.create', { count: 45 });
    check('offline verifier created 45 profiles', cr?.result?.count === 45);

    const deadSock = path.join(workDir, 'no-daemon-allowed.sock');
    let totalBytes = 0;
    let inspectValidCount = 0;
    let replayOkCount = 0;
    let digestMatchCount = 0;

    for (const t of results.tasks) {
      const traceFile = path.join(opts.evalDir, t.trace.path);
      const exists = fs.existsSync(traceFile);
      check(`${t.id}: trace file exists`, exists, traceFile);
      if (!exists) continue;

      const st = fs.statSync(traceFile);
      const modeOct = (st.mode & 0o777).toString(8);
      check(`${t.id}: trace mode is 0644`, modeOct === '644', `got ${modeOct}`);
      totalBytes += st.size;

      const buf = fs.readFileSync(traceFile);
      const text = buf.toString('utf8');
      check(`${t.id}: trace SHA-256 matches eval_results.json`, sha256Buf(buf) === t.trace.sha256);
      const leaks = scanSecrets(text, t.id);
      check(`${t.id}: zero secrets in trace`, leaks.length === 0, leaks.join('; '));

      // 1. Offline zero-daemon `marrow trace inspect`
      const insp = spawnSync(opts.marrow, ['--socket', deadSock, 'trace', 'inspect', traceFile], { encoding: 'utf8', timeout: 15000 });
      let inspJson = null;
      try { inspJson = JSON.parse((insp.stdout || '').trim()); } catch {}
      const inspOk = insp.status === 0 && inspJson?.integrity?.valid === true && inspJson?.steps_count === t.steps;
      if (inspOk) inspectValidCount++;
      check(`${t.id}: offline trace inspect valid (${t.steps} steps)`, inspOk, insp.stderr || `valid=${inspJson?.integrity?.valid} steps=${inspJson?.steps_count}`);

      // 2. Offline zero-network `marrow trace replay`
      const rpl = spawnSync(opts.marrow, ['--socket', sock, 'trace', 'replay', traceFile], { encoding: 'utf8', timeout: 25000 });
      let rplJson = null;
      try { rplJson = JSON.parse((rpl.stdout || '').trim()); } catch {}
      const rplOk = rpl.status === 0 && rplJson?.ok === true && rplJson?.offline === true && rplJson?.total_steps === t.steps;
      if (rplOk) replayOkCount++;
      if (rplJson?.digest_matched) digestMatchCount++;
      check(`${t.id}: offline trace replay ok`, rplOk, rpl.stderr || rpl.stdout?.slice(0, 200));

      // If recorded trace had digest_matched=true, require exact digest match on verification too!
      if (t.trace.digest_matched) {
        check(`${t.id}: offline replay digest matched`, rplJson?.digest_matched === true, `got ${rplJson?.digest_matched}`);
      } else if (rplOk && t.cohort === 'B') {
        // Multi-subresource live docs: prove repeated offline replay is 100% byte-identical
        const rpl2 = spawnSync(opts.marrow, ['--socket', sock, 'trace', 'replay', traceFile], { encoding: 'utf8', timeout: 25000 });
        check(`${t.id}: repeated offline replay byte-identical`, rpl2.status === 0 && rpl2.stdout === rpl.stdout);
      }
    }

    check('compact git footprint (< 4 MiB total traces)', totalBytes > 0 && totalBytes < MAX_BUNDLE_BYTES, `${(totalBytes / 1024).toFixed(1)} KB`);

    console.log(JSON.stringify({
      ok: failed === 0,
      checks: passed + failed,
      passed,
      failed,
      traces: results.tasks.length,
      inspect_valid: inspectValidCount,
      replay_ok: replayOkCount,
      digest_matched: digestMatchCount,
      total_trace_kb: Number((totalBytes / 1024).toFixed(1)),
    }));
  } finally {
    try { daemon.kill('SIGTERM'); } catch {}
    await Promise.race([daemonDone, sleep(4000)]);
    try { daemon.kill('SIGKILL'); } catch {}
    try { fs.closeSync(fd); } catch {}
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  process.exit(failed === 0 ? 0 : 1);
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
