import { spawn, execFileSync } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { CdpClient } from './cdp.mjs';
import { McpClient } from './mcp.mjs';
import { collectTreePids, sampleMemory, sha256, summarize, round2 } from './metrics.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const activeProcs = new Set();

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    for (const p of activeProcs) {
      try { p.kill('SIGKILL'); } catch {}
    }
    process.exit(130);
  });
}

export function resolveBinaries(opts = {}) {
  const E = process.env;
  const engines = Array.isArray(opts.engines) && opts.engines.length ? opts.engines : null;
  const needLp = engines ? engines.includes('lightpanda') : !opts.optionalLightpanda;
  const needChrome = engines ? engines.includes('chromium') : !opts.optionalChromium;
  const defaultChrome = process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/local/bin/chrome-headless-shell';
  const lpRaw = E.LIGHTPANDA !== undefined ? E.LIGHTPANDA : '/usr/local/bin/lightpanda';
  const lpPath = (lpRaw && lpRaw !== 'none') ? resolve(lpRaw) : '';
  const chRaw = E.CHROMIUM !== undefined ? E.CHROMIUM : defaultChrome;
  const chPath = (chRaw && chRaw !== 'none') ? resolve(chRaw) : '';
  const bins = {
    marrow: resolve(E.MARROW || resolve(repoRoot, 'build/marrow')),
    marrowd: resolve(E.MARROWD || resolve(repoRoot, 'build/marrowd')),
    lightpanda: (lpPath && existsSync(lpPath)) ? lpPath : '',
    chromium: (chPath && existsSync(chPath)) ? chPath : ''
  };
  for (const [k, p] of Object.entries(bins)) {
    if (k === 'lightpanda' && !needLp) continue;
    if (k === 'chromium' && !needChrome) continue;
    if (!p || !existsSync(p)) {
      throw new Error(`Missing required binary for ${k}: ${p || '(unset)'}`);
    }
  }
  return bins;
}

function findGitCommonRoot(dir) {
  try {
    const common = execFileSync('git', ['-C', dir, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim();
    if (common) return resolve(dir, common, '..');
  } catch {}
  return null;
}

const USER_HOME_RX = new RegExp('^/' + 'Users/[^/]+');
const LINUX_HOME_RX = new RegExp('^/' + 'home/[^/]+');

function portablePath(filePath) {
  if (!filePath) return '';
  const abs = resolve(filePath);
  const roots = [repoRoot, findGitCommonRoot(repoRoot)].filter(Boolean);
  for (const root of roots) {
    const rel = relative(root, abs);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
      return rel.split(sep).join('/');
    }
  }
  return abs
    .replace(USER_HOME_RX, '$HOME')
    .replace(LINUX_HOME_RX, '$HOME');
}

export function collectBinaryMetadata(bins) {
  const safeExec = (bin, args) => {
    try {
      return execFileSync(bin, args, { encoding: 'utf8', timeout: 5000 }).trim();
    } catch (e) {
      return (e.stdout || e.stderr || '').toString().trim();
    }
  };
  const gitRev = (() => {
    const candidates = [resolve(dirname(bins.marrow), '..'), repoRoot];
    for (const dir of candidates) {
      try {
        const rev = execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
        if (rev) return rev;
      } catch {}
    }
    return 'unknown';
  })();

  const marrowVer = safeExec(bins.marrow, ['--version']) || 'marrow';
  const marrowHelp = safeExec(bins.marrow, ['--help']);
  const lpVer = bins.lightpanda ? safeExec(bins.lightpanda, ['version']) : '';
  const chVer = bins.chromium ? safeExec(bins.chromium, ['--version']) : '';

  return {
    git_commit: gitRev,
    marrow: {
      path: portablePath(bins.marrow),
      sha256: sha256(readFileSync(bins.marrow)),
      version: `${marrowVer} (${gitRev})`,
      has_batch: /\bbatch\b/.test(marrowHelp),
      has_checkpoint: /\bcheckpoint\b/.test(marrowHelp)
    },
    marrowd: {
      path: portablePath(bins.marrowd),
      sha256: sha256(readFileSync(bins.marrowd))
    },
    lightpanda: bins.lightpanda ? {
      path: portablePath(bins.lightpanda),
      sha256: sha256(readFileSync(bins.lightpanda)),
      version: `Lightpanda ${lpVer}`
    } : null,
    chromium: bins.chromium ? {
      path: portablePath(bins.chromium),
      sha256: sha256(readFileSync(bins.chromium)),
      version: chVer
    } : null
  };
}

export function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createNetServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolvePort(port));
    });
  });
}

function getJson(url) {
  return new Promise((resolveJson, reject) => {
    const req = http.get(url, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP ${res.statusCode} from ${url}: ${body.slice(0, 200)}`));
        }
        try {
          resolveJson(JSON.parse(body));
        } catch (e) {
          reject(new Error(`Invalid JSON from ${url}: ${body.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => {
      req.destroy(new Error(`HTTP timeout: ${url}`));
    });
  });
}

export function spawnTracked(bin, args, env, stdio = ['ignore', 'pipe', 'pipe']) {
  const proc = spawn(bin, args, { env, stdio });
  activeProcs.add(proc);
  proc.err = '';
  if (proc.stderr) {
    proc.stderr.on('data', d => {
      proc.err = (proc.err + d.toString('utf8')).slice(-2000);
    });
  }
  if (proc.stdin) proc.stdin.on('error', () => {});
  proc.on('error', e => { proc.err += e.message; });
  proc.finished = new Promise(res => {
    proc.on('close', (code, signal) => {
      activeProcs.delete(proc);
      res({ code, signal });
    });
  });
  return proc;
}

export async function killTree(procs, timeoutMs = 4000) {
  const roots = procs.filter(Boolean);
  for (const p of roots) {
    if (p.stdin && !p.stdin.destroyed) {
      try { p.stdin.end(); } catch {}
    }
  }
  for (const p of roots) {
    if (p.exitCode === null && p.signalCode === null) {
      try { p.kill('SIGTERM'); } catch {}
    }
  }
  const killer = setTimeout(() => {
    for (const p of roots) {
      const pids = collectTreePids([p.pid]);
      for (const pid of pids) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      if (p.exitCode === null && p.signalCode === null) {
        try { p.kill('SIGKILL'); } catch {}
      }
    }
  }, timeoutMs);
  await Promise.all(roots.map(p => p.finished.catch(() => {})));
  clearTimeout(killer);
  await sleep(100);
}

function makeCdpAgent(cdp, sessionId, targetId, browserContextId, index) {
  return {
    index,
    cdp,
    sessionId,
    targetId,
    browserContextId,
    async goto(url) {
      await cdp.navigate(url, sessionId);
    },
    async click(selector) {
      await cdp.evalJson(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.click(); return true; })()`,
        sessionId
      );
    },
    async type(selector, value) {
      await cdp.evalJson(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
        sessionId
      );
    },
    async select(selector, value) {
      await cdp.evalJson(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
        sessionId
      );
    },
    evaluate(expr) {
      return cdp.evalJson(expr, sessionId);
    }
  };
}

function makeMcpAgent(client, index) {
  return {
    index,
    client,
    goto(url) { return client.goto(url); },
    click(selector) { return client.click(selector); },
    type(selector, value) { return client.type(selector, value); },
    select(selector, value) { return client.select(selector, value); },
    evaluate(expr) { return client.evaluate(expr); }
  };
}

/**
 * Launches an engine with `concurrency` isolated browser contexts/profiles.
 * Supported engine names: 'marrow-mcp', 'marrow-cdp', 'lightpanda', 'chromium'
 */
export async function launchEngine(engine, concurrency, bins) {
  const workDir = mkdtempSync(`${tmpdir()}/marrow-cmp-${engine}-`);
  const baseEnv = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC'
  };
  if (process.env.LD_LIBRARY_PATH) baseEnv.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH;

  const procs = [];
  const cdps = [];
  let daemon = null;
  let idleMem = null;
  let idleSampleMs = 0;
  let version = '';
  let connectionModel = '';
  let agents = [];
  const tSpawn = performance.now();
  let bootMs = 0;

  const measureIdle = pids => {
    const t0 = performance.now();
    const m = sampleMemory(pids);
    idleSampleMs += performance.now() - t0;
    return m;
  };

  try {
    if (engine === 'marrow-mcp') {
      connectionModel = `${concurrency} stdio MCP clients -> 1 sharded marrowd Unix socket`;
      const socket = `${workDir}/m.sock`;
      const vault = `${workDir}/vault.db`;
      daemon = spawnTracked(
        bins.marrowd,
        ['--socket', socket, '--vault', vault],
        { ...baseEnv, MARROW_MASTER_KEY: randomBytes(32).toString('hex') }
      );
      procs.push(daemon);
      for (let i = 0; i < 400 && !existsSync(socket) && daemon.exitCode === null; i++) {
        await sleep(10);
      }
      if (!existsSync(socket)) throw new Error(`marrowd failed to bind socket: ${daemon.err}`);
      bootMs = performance.now() - tSpawn;
      idleMem = measureIdle([daemon.pid]);

      const clients = [];
      for (let i = 0; i < concurrency; i++) {
        const p = spawnTracked(bins.marrow, ['--socket', socket, 'mcp'], baseEnv, ['pipe', 'pipe', 'pipe']);
        procs.push(p);
        clients.push(new McpClient(p, `p${i + 1}`));
      }
      const infos = await Promise.all(clients.map(c => c.init()));
      version = `${infos[0]?.name || 'marrow'}/${infos[0]?.version || '0.1'}`;
      await clients[0].tool('profile_create', { count: concurrency });
      agents = clients.map((c, i) => makeMcpAgent(c, i));
    } else if (engine === 'marrow-cdp') {
      connectionModel = `${concurrency} WebSocket CDP sessions (1 WS/context) -> 1 sharded marrowd`;
      const socket = `${workDir}/m.sock`;
      const vault = `${workDir}/vault.db`;
      const port = await getFreePort();
      daemon = spawnTracked(
        bins.marrowd,
        ['--socket', socket, '--vault', vault, '--cdp-port', String(port)],
        { ...baseEnv, MARROW_MASTER_KEY: randomBytes(32).toString('hex') }
      );
      procs.push(daemon);
      const cdpFile = `${socket}.cdp`;
      for (let i = 0; i < 400 && !existsSync(cdpFile) && daemon.exitCode === null; i++) {
        await sleep(10);
      }
      if (!existsSync(cdpFile)) throw new Error(`marrowd CDP file missing: ${daemon.err}`);
      const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
      const token = cdpUrl.pathname.split('/')[1];
      const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
      bootMs = performance.now() - tSpawn;
      version = ver.Browser || 'Marrow/0.1';
      idleMem = measureIdle([daemon.pid]);

      agents = await Promise.all(Array.from({ length: concurrency }, async (_, i) => {
        const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
        cdps.push(cdp);
        const { browserContextId } = await cdp.send('Target.createBrowserContext');
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        return makeCdpAgent(cdp, sessionId, targetId, browserContextId, i);
      }));
    } else if (engine === 'lightpanda') {
      connectionModel = `${concurrency} WebSocket CDP sessions (1 WS/context, --cdp-max-connections ${Math.max(64, concurrency + 16)}) -> 1 lightpanda serve`;
      const port = await getFreePort();
      const maxConns = Math.max(64, concurrency + 16);
      daemon = spawnTracked(
        bins.lightpanda,
        ['serve', '--host', '127.0.0.1', '--port', String(port), '--cdp-max-connections', String(maxConns)],
        baseEnv
      );
      procs.push(daemon);
      let ver = null;
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try {
          ver = await getJson(`http://127.0.0.1:${port}/json/version`);
          break;
        } catch {
          await sleep(10);
        }
      }
      if (!ver) throw new Error(`lightpanda CDP failed to start: ${daemon.err}`);
      bootMs = performance.now() - tSpawn;
      version = `${ver.Browser || 'Lightpanda'} (${ver['Lightpanda-Version'] || ''})`.trim();
      idleMem = measureIdle([daemon.pid]);

      agents = await Promise.all(Array.from({ length: concurrency }, async (_, i) => {
        const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
        cdps.push(cdp);
        const { browserContextId } = await cdp.send('Target.createBrowserContext');
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        return makeCdpAgent(cdp, sessionId, targetId, browserContextId, i);
      }));
    } else if (engine === 'chromium') {
      connectionModel = `1 shared browser WebSocket multiplexing ${concurrency} isolated BrowserContexts (flattened sessions)`;
      const port = await getFreePort();
      const needsHeadlessNew = !bins.chromium.includes('headless-shell');
      daemon = spawnTracked(
        bins.chromium,
        [
          ...(needsHeadlessNew ? ['--headless=new'] : []),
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
          '--remote-debugging-address=127.0.0.1',
          `--remote-debugging-port=${port}`,
          `--user-data-dir=${workDir}/profile`
        ],
        baseEnv
      );
      procs.push(daemon);
      let ver = null;
      for (let i = 0; i < 400 && daemon.exitCode === null; i++) {
        try {
          ver = await getJson(`http://127.0.0.1:${port}/json/version`);
          break;
        } catch {
          await sleep(15);
        }
      }
      if (!ver) throw new Error(`chrome-headless-shell CDP failed to start: ${daemon.err}`);
      bootMs = performance.now() - tSpawn;
      version = ver.Browser || 'HeadlessChrome';
      idleMem = measureIdle([daemon.pid]);

      const sharedCdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
      cdps.push(sharedCdp);
      agents = await Promise.all(Array.from({ length: concurrency }, async (_, i) => {
        const { browserContextId } = await sharedCdp.send('Target.createBrowserContext');
        const { targetId } = await sharedCdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await sharedCdp.send('Target.attachToTarget', { targetId, flatten: true });
        await sharedCdp.send('Page.enable', {}, sessionId);
        return makeCdpAgent(sharedCdp, sessionId, targetId, browserContextId, i);
      }));
    } else {
      throw new Error(`Unknown engine: ${engine}`);
    }

    const rootPids = procs.map(p => p.pid);
    return {
      engine,
      version,
      connectionModel,
      bootMs: round2(bootMs),
      idleSampleMs,
      idleMem,
      agents,
      rootPids,
      workDir,
      stop: async () => {
        for (const c of cdps) c.close();
        await killTree(procs);
        rmSync(workDir, { recursive: true, force: true });
      }
    };
  } catch (e) {
    for (const c of cdps) c.close();
    await killTree(procs);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

export async function measureColdStarts(engines, bins, baseUrl, rounds = 4) {
  const results = {};
  for (const engine of engines) {
    const bootTimes = [];
    const firstPageTimes = [];
    const idlePss = [];
    const idleRss = [];
    let idleProcs = 0;
    let version = '';

    for (let r = 0; r < rounds; r++) {
      const t0 = performance.now();
      const handle = await launchEngine(engine, 1, bins);
      try {
        version = handle.version;
        bootTimes.push(handle.bootMs);
        idlePss.push(handle.idleMem.pss_mib);
        idleRss.push(handle.idleMem.rss_mib);
        idleProcs = handle.idleMem.processes;

        const a = handle.agents[0];
        await a.goto(`${baseUrl}/read.html?cold=${r}`);
        const got = await a.evaluate(
          "[location.search, document.title, document.querySelectorAll('li').length]"
        );
        if (got[0] !== `?cold=${r}` || got[1] !== 'Trail notes' || got[2] !== 3) {
          throw new Error(`Cold-start verification mismatch on ${engine}: ${JSON.stringify(got)}`);
        }
        firstPageTimes.push(round2(Math.max(0, performance.now() - t0 - (handle.idleSampleMs || 0))));
      } finally {
        await handle.stop();
      }
    }

    results[engine] = {
      version,
      rounds,
      boot_ms: summarize(bootTimes),
      first_page_ms: summarize(firstPageTimes),
      idle_pss_mib: summarize(idlePss),
      idle_rss_mib: summarize(idleRss),
      idle_procs: idleProcs
    };
  }
  return results;
}
