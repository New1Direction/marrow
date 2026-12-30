// Shared trustworthy verification harness for Tier 2 Marrow vs pinned Headless Chromium.
// Enforces Astra 6.3 Section 4 invariants:
// - Native Tier 2 single-PID verification (auto-escalation / Tier 3 disabled)
// - Independent Chromium process, port, and fresh profile directory
// - Lossless value observation BEFORE JSON.stringify via tools/verify/observe.mjs
// - Versioned trace hashing & independent HTTP request ledger
// - Strict discrepancy accounting (zero silent skips)

import http from 'node:http';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync,
  realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { CdpClient } from '../../../bench/compare/lib/cdp.mjs';
import { getFreePort, spawnTracked, killTree } from '../../../bench/compare/lib/engines.mjs';
import { collectTreePids, sha256 } from '../../../bench/compare/lib/metrics.mjs';
import { evalObserved } from '../observe.mjs';

const execFileAsync = promisify(execFile);

export const DEFAULT_CHROMIUM = process.env.CHROMIUM || (
  process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/local/bin/chrome-headless-shell'
);

export function getJson(url) {
  return new Promise((resolveJson, reject) => {
    const req = http.get(url, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP ${res.statusCode} from ${url}: ${body.slice(0, 200)}`));
        }
        try { resolveJson(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error(`Timeout: ${url}`)));
  });
}

const DARWIN_PIDPATH_PY = `
import ctypes, json, sys
lib = ctypes.CDLL("/usr/lib/libproc.dylib")
buf = ctypes.create_string_buffer(4096)
out = {}
for raw in sys.argv[1:]:
    pid = int(raw)
    n = lib.proc_pidpath(pid, buf, len(buf))
    out[str(pid)] = buf.value.decode("utf-8", "replace") if n > 0 else None
print(json.dumps(out))
`;

export function inspectProcessTree(rootPid) {
  const pids = [...collectTreePids([rootPid])].sort((a, b) => a - b);
  if (process.platform === 'darwin') {
    let exeMap = {};
    if (pids.length > 0) {
      try {
        const raw = execFileSync('python3', ['-c', DARWIN_PIDPATH_PY, ...pids.map(String)], {
          encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'],
        });
        exeMap = JSON.parse(raw.trim());
      } catch {}
    }
    const procs = [];
    for (const pid of pids) {
      let exe = exeMap[String(pid)] || null;
      if (exe) {
        try { exe = realpathSync(exe); } catch {}
      }
      let cmdline = null;
      try {
        cmdline = execFileSync('ps', ['-p', String(pid), '-o', 'args='], {
          encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'],
        }).trim() || null;
      } catch {}
      procs.push({ pid, exe, cmdline });
    }
    return procs;
  }
  const procs = [];
  for (const pid of pids) {
    let exe = null;
    let cmdline = null;
    try { exe = readlinkSync(`/proc/${pid}/exe`); } catch {}
    try { cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0+/g, ' ').trim(); } catch {}
    procs.push({ pid, exe, cmdline });
  }
  return procs;
}

export function assertMarrowTier2Tree(engine, phase = 'runtime') {
  const tree = engine.checkTree();
  if (tree.length !== 1 || tree[0].pid !== engine.pid || tree[0].exe !== engine.realpath) {
    throw new Error(
      `Tier 2 process-tree assertion failed (${phase}) on ${engine.role}: ` +
      `expected single native process ${engine.realpath} (pid=${engine.pid}), got ${JSON.stringify(tree)}`
    );
  }
  const exeBase = basename(tree[0].exe || '').toLowerCase();
  if (exeBase.includes('chrome') || exeBase.includes('chromium')) {
    throw new Error(`Tier 2 violation (${phase}): unexpected executable ${exeBase}`);
  }
  return tree;
}

export async function launchMarrowTier2(marrowdBin, role = 'candidate_tier2', extraArgs = []) {
  const absBin = resolve(marrowdBin);
  if (!existsSync(absBin)) throw new Error(`Missing ${role} marrowd binary: ${absBin}`);
  const realBin = realpathSync(absBin);
  const binHash = sha256(readFileSync(absBin));
  const workDir = mkdtempSync(`${tmpdir()}/marrow-verify-${role}-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  // Explicitly force native Tier 2: zero Tier 3 env vars, zero auto-escalate flags.
  const masterKey = randomBytes(32).toString('hex');
  const env = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
    MARROW_MASTER_KEY: masterKey,
  };
  const args = ['--socket', socket, '--vault', vault, '--cdp-port', String(port), ...extraArgs];
  const proc = spawnTracked(absBin, args, env);
  let cdp = null;
  try {
    const cdpFile = `${socket}.cdp`;
    for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) {
      await sleep(10);
    }
    if (!existsSync(cdpFile)) {
      throw new Error(`${role} marrowd failed to start (code=${proc.exitCode}): ${proc.err}`);
    }
    const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
    const token = cdpUrl.pathname.split('/')[1];
    const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
    if (!String(ver.Browser || '').startsWith('Marrow/')) {
      throw new Error(`${role} CDP version is not Marrow: ${JSON.stringify(ver)}`);
    }
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    const engine = {
      role,
      kind: 'marrow-tier2',
      binaryPath: absBin,
      realpath: realBin,
      sha256: binHash,
      args,
      pid: proc.pid,
      port,
      socket,
      vault,
      masterKey,
      profileDir: workDir,
      cdpVersion: ver.Browser,
      cdp,
      checkTree: () => inspectProcessTree(proc.pid),
      stop: async () => {
        if (cdp) cdp.close();
        await killTree([proc]);
        rmSync(workDir, { recursive: true, force: true });
      },
    };
    engine.initialTree = assertMarrowTier2Tree(engine, 'startup');
    return engine;
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

export async function launchPinnedChromium(chromiumBin = DEFAULT_CHROMIUM) {
  const absBin = resolve(chromiumBin);
  if (!existsSync(absBin)) throw new Error(`Missing pinned Chromium binary: ${absBin}`);
  const realBin = realpathSync(absBin);
  const binHash = sha256(readFileSync(absBin));
  const workDir = mkdtempSync(`${tmpdir()}/marrow-verify-chromium-`);
  const port = await getFreePort();
  const env = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
  };
  const isFullChrome = basename(absBin).toLowerCase() === 'google chrome';
  const flags = [
    ...(isFullChrome ? ['--headless=new'] : []),
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-extensions',
    '--metrics-recording-only',
    '--no-first-run',
    '--use-mock-keychain',
    '--password-store=basic',
    '--window-size=1280,800',
    '--lang=en-US',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${workDir}/profile`,
  ];
  const proc = spawnTracked(absBin, flags, env);
  let cdp = null;
  try {
    let ver = null;
    for (let i = 0; i < 400 && proc.exitCode === null; i++) {
      try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(15); }
    }
    if (!ver) throw new Error(`Pinned Chromium failed to start: ${proc.err}`);
    if (!/Chrome/i.test(String(ver.Browser || ''))) {
      throw new Error(`Chromium CDP version unexpected: ${JSON.stringify(ver)}`);
    }
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      role: 'chromium',
      kind: 'chromium',
      binaryPath: absBin,
      realpath: realBin,
      sha256: binHash,
      flags,
      pid: proc.pid,
      port,
      profileDir: workDir,
      cdpVersion: ver.Browser,
      initialTree: inspectProcessTree(proc.pid),
      cdp,
      checkTree: () => inspectProcessTree(proc.pid),
      stop: async () => {
        if (cdp) cdp.close();
        await killTree([proc]);
        rmSync(workDir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

export function assertDistinctEngines(marrowEngine, chromiumEngine) {
  if (!marrowEngine || !chromiumEngine) {
    throw new Error('Both Marrow Tier 2 and pinned Chromium engines are required');
  }
  if (marrowEngine.pid === chromiumEngine.pid) {
    throw new Error(`Same PID (${marrowEngine.pid}) answered both Marrow and Chromium roles`);
  }
  if (marrowEngine.port === chromiumEngine.port) {
    throw new Error(`Same port (${marrowEngine.port}) used by both Marrow and Chromium`);
  }
  if (marrowEngine.sha256 === chromiumEngine.sha256) {
    throw new Error('Identical binary hash used for both Marrow and Chromium');
  }
}

export async function openFreshSession(cdp, url, opts = {}) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  if (opts.viewport) {
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: opts.viewport.width,
        height: opts.viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      }, sessionId);
    } catch {}
  }
  if (url && url !== 'about:blank') {
    await cdp.navigate(url, sessionId, opts.timeoutMs ?? 20000);
  }
  return {
    browserContextId,
    targetId,
    sessionId,
    close: async () => {
      try { await cdp.send('Target.closeTarget', { targetId }); } catch {}
      try { await cdp.send('Target.disposeBrowserContext', { browserContextId }); } catch {}
    },
  };
}

// Losslessly normalize observe.mjs AST into canonical deterministic JSON for exact diffing.
// Preserves every semantic distinction: undefined, hole, -0, NaN, infinities, BigInt, errors, nodes, accessors.
export function decodeObserved(ast) {
  if (!ast || typeof ast !== 'object') return ast;
  if ('$outcome' in ast) {
    if (ast.$outcome === 'return' || ast.$outcome === 'resolve') {
      return { $outcome: ast.$outcome, value: decodeObserved(ast.value) };
    }
    return { $outcome: ast.$outcome, error: decodeObserved(ast.error) };
  }
  switch (ast.$t) {
    case 'null': return null;
    case 'bool': return ast.v;
    case 'str': return ast.v;
    case 'num': return 'special' in ast ? { $num: ast.special } : ast.v;
    case 'undef': return { $undef: true };
    case 'hole': return { $hole: true };
    case 'bigint': return { $bigint: ast.v };
    case 'sym': return { $sym: ast.desc };
    case 'fn': return { $fn: ast.name };
    case 'node': return { $node: ast.nodeType, domId: ast.domId };
    case 'accessor': return { $accessor: { get: ast.get, set: ast.set } };
    case 'error': return {
      $error: ast.name,
      isDOMException: ast.isDOMException,
      code: ast.code,
    };
    case 'array': return ast.items.map(decodeObserved);
    case 'obj': {
      const o = {};
      for (const [k, v] of ast.entries) o[k] = decodeObserved(v);
      return o;
    }
    default: return ast;
  }
}

export async function runObservedCase(cdp, sessionId, fnExpr, opts = {}) {
  const raw = await evalObserved(cdp, sessionId, fnExpr, opts);
  return { raw, decoded: decodeObserved(raw) };
}

export async function startFixtureServer(routeHandler) {
  const requests = [];
  const srv = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const rec = {
        seq: requests.length + 1,
        method: req.method,
        url: req.url,
        host: req.headers.host || '',
        cookie: req.headers.cookie || '',
        origin: req.headers.origin || '',
        referer: req.headers.referer || '',
        body,
      };
      requests.push(rec);
      routeHandler(req, res, rec);
    });
  });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  return {
    server: srv,
    port,
    requests,
    clearRequests: () => { requests.length = 0; },
    url: (path = '/') => `http://127.0.0.1:${port}${path}`,
    hostUrl: (host, path = '/') => `http://${host}:${port}${path}`,
    close: () => new Promise(res => srv.close(() => res())),
  };
}

export async function runMarrowCli(marrowBin, engine, args, opts = {}) {
  const absBin = resolve(marrowBin);
  const fullArgs = ['--socket', engine.socket, ...args];
  const env = {
    PATH: process.env.PATH,
    HOME: engine.profileDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
    MARROW_MASTER_KEY: engine.masterKey,
    ...(opts.env || {}),
  };
  try {
    const { stdout, stderr } = await execFileAsync(absBin, fullArgs, {
      env,
      timeout: opts.timeoutMs ?? 20000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { ok: true, code: 0, stdout, stderr };
  } catch (err) {
    return {
      ok: false,
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message || '',
    };
  }
}

export function loadKnownDiscrepancies(discrepanciesPath, suiteName) {
  const map = new Map();
  if (!discrepanciesPath || !existsSync(discrepanciesPath)) return map;
  const doc = JSON.parse(readFileSync(discrepanciesPath, 'utf8'));
  for (const item of doc.discrepancies || []) {
    if (!suiteName || item.suite === suiteName) {
      map.set(item.caseId, item);
    }
  }
  return map;
}

export function compareSuiteResults(suiteName, cases, subjectMap, refMap, knownMap = new Map()) {
  const seen = new Set();
  let matched = 0;
  let mismatched = 0;
  let inventoried = 0;
  const mismatches = [];
  const inventoriedMatches = [];
  const perCase = [];

  for (const tc of cases) {
    if (seen.has(tc.caseId)) {
      throw new Error(`Duplicate caseId in suite ${suiteName}: ${tc.caseId}`);
    }
    seen.add(tc.caseId);
    const subj = subjectMap.get(tc.caseId);
    const ref = refMap.get(tc.caseId);
    if (!subj || !ref) {
      mismatched++;
      const entry = {
        caseId: tc.caseId,
        status: 'missing',
        hasSubject: Boolean(subj),
        hasRef: Boolean(ref),
      };
      mismatches.push(entry);
      perCase.push(entry);
      continue;
    }
    const subjJson = JSON.stringify(subj.decoded);
    const refJson = JSON.stringify(ref.decoded);
    if (subjJson === refJson) {
      matched++;
      if (knownMap.has(tc.caseId)) {
        // Stale discrepancy entry (bug was fixed -> must remove from inventory!)
        mismatched++;
        const entry = {
          caseId: tc.caseId,
          status: 'stale_inventory_now_matches',
          note: 'Case is listed in base_discrepancies.json but now matches Chromium cleanly',
        };
        mismatches.push(entry);
        perCase.push(entry);
      } else {
        perCase.push({ caseId: tc.caseId, status: 'match' });
      }
    } else {
      const sig = sha256(Buffer.from(`${subjJson}\n!==\n${refJson}`, 'utf8')).slice(0, 16);
      const known = knownMap.get(tc.caseId);
      if (known && known.signature === sig) {
        inventoried++;
        const entry = {
          caseId: tc.caseId,
          status: 'outside_contract_inventoried',
          signature: sig,
          reason: known.reason,
          owner: known.owner,
        };
        inventoriedMatches.push(entry);
        perCase.push(entry);
      } else {
        mismatched++;
        const entry = {
          caseId: tc.caseId,
          status: known ? 'discrepancy_signature_changed' : 'mismatch',
          signature: sig,
          expectedSignature: known ? known.signature : null,
          subject: subj.decoded,
          chromium: ref.decoded,
        };
        mismatches.push(entry);
        perCase.push(entry);
      }
    }
  }

  return {
    suite: suiteName,
    total: cases.length,
    matched,
    inventoried,
    mismatched,
    allPass: cases.length > 0 && mismatched === 0,
    mismatches,
    inventoriedMatches,
    perCase,
  };
}

export function summarizeEngineMeta(engine, finalTree) {
  return {
    role: engine.role,
    kind: engine.kind,
    binaryPath: engine.binaryPath,
    realpath: engine.realpath,
    sha256: engine.sha256,
    pid: engine.pid,
    port: engine.port,
    cdpVersion: engine.cdpVersion,
    flags: engine.flags || engine.args,
    initialTree: engine.initialTree,
    finalTree,
  };
}

export function writeReport(outPath, report) {
  if (!outPath) return;
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
}
