#!/bin/sh
# Time-Based Script Limit & Cooperative Slicing Gate:
#   1. A valid 2.0-second CPU-bound script completes cleanly via CDP Runtime.evaluate,
#      JSON-RPC eval, and <script> during open (proving time-based limit, not flat fuel cap).
#   2. Endless loops (while(true){}, Promise microtask storm) stop cleanly at --script-timeout-ms
#      and recover cleanly on next navigation.
#   3. 50 concurrent tabs with Tab #1 running while(true){} for 2,000 ms on a shared worker lane:
#      all 49 healthy tabs complete with low latency (no multi-second head-of-line stall!).
set -eu
cd "$(dirname "$0")/.." || exit 1

d=$(mktemp -d)
cleanup() {
  rm -rf "$d"
}
trap cleanup EXIT

node --input-type=module - "$d" <<'NODE'
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { CdpClient } from './bench/compare/lib/cdp.mjs';

const workDir = process.argv[2];
const marrowBin = path.resolve('build/marrow');
const marrowdBin = path.resolve('build/marrowd');

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) {
    passed++;
    console.log(`ok   ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    failed++;
    console.error(`FAIL ${name}${detail ? ` (${detail})` : ''}`);
  }
};

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
}

const srv = http.createServer((req, res) => {
  res.setHeader('Connection', 'close');
  if (req.url === '/ok') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><html><head><title>OK</title></head><body><div id="out">ready</div><button id="b" onclick="document.getElementById(\'out\').textContent=\'clicked\'">Click</button></body></html>');
  }
  if (req.url === '/valid-2s-script') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html><head><title>Heavy 2s</title></head><body><div id="res">pending</div><script>
      const t0 = performance.now();
      let iters = 0, acc = 0;
      while (performance.now() - t0 < 2000) {
        for (let k = 0; k < 200; k++) { acc = (acc + k + iters) | 0; }
        iters++;
      }
      document.getElementById('res').textContent = 'DONE:' + iters + ':' + Math.round(performance.now() - t0);
    </script></body></html>`);
  }
  if (req.url === '/inf-script') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><html><head><title>Inf</title></head><body><div id="pre">loaded</div><script>while (true) {}</script><div id="post">after</div></body></html>');
  }
  res.writeHead(404);
  res.end('404');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;

async function startDaemon(tag, extraArgs = []) {
  const dir = path.join(workDir, tag);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sock = path.join(dir, 'm.sock');
  const vault = path.join(dir, 'v.db');
  const port = await freePort();
  const env = { ...process.env, MARROW_MASTER_KEY: crypto.randomBytes(24).toString('hex') };
  const proc = spawn(marrowdBin, [
    '--socket', sock, '--vault', vault, '--cdp-port', String(port),
    '--threads', '2', '--max-workers', '64', ...extraArgs,
  ], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let errBuf = '';
  proc.stderr.on('data', d => { errBuf += d.toString('utf8'); });
  for (let i = 0; i < 300 && (!fs.existsSync(sock) || !fs.existsSync(`${sock}.cdp`)); i++) {
    if (proc.exitCode !== null) throw new Error(`marrowd exited ${proc.exitCode}: ${errBuf}`);
    await sleep(15);
  }
  const cdpHttpUrl = fs.readFileSync(`${sock}.cdp`, 'utf8').trim();
  const verJson = await fetch(`${cdpHttpUrl}/version`).then(r => r.json());
  const wsUrl = verJson.webSocketDebuggerUrl;
  const cli = async (...argv) => {
    const { stdout } = await execFileAsync(marrowBin, ['--socket', sock, ...argv], { env, encoding: 'utf8', timeout: 25000 });
    return JSON.parse(stdout);
  };
  const stop = async () => {
    proc.kill('SIGTERM');
    await new Promise(r => proc.once('exit', r));
  };
  return { proc, sock, wsUrl, cli, stop };
}

try {
  // ---- Part 1: Default 5,000 ms time limit allows valid 2.0 s scripts everywhere ----
  const d1 = await startDaemon('default5s');
  try {
    await d1.cli('profile', 'create', '--count', '2');

    // 1a. Valid 2-second <script> during `open`
    const tOpen0 = performance.now();
    const open2s = await d1.cli('open', 'p1', `${origin}/valid-2s-script`);
    const open2sMs = performance.now() - tOpen0;
    const open2sText = JSON.stringify(open2s);
    const m2s = /DONE:(\d+):(\d+)/.exec(open2sText);
    check('1a. Valid 2s <script> completes on open', Boolean(m2s && Number(m2s[2]) >= 1950), `iters=${m2s?.[1]}, elapsed=${m2s?.[2]}ms, wall=${Math.round(open2sMs)}ms`);

    // 1b. Valid 2-second script via CDP Runtime.evaluate
    const cdp = await CdpClient.connect(d1.wsUrl);
    try {
      const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Page.navigate', { url: `${origin}/ok` }, sessionId);
      const tCdp0 = performance.now();
      const ev = await cdp.send('Runtime.evaluate', {
        expression: `(() => { const t0 = performance.now(); let n = 0, a = 0; while (performance.now() - t0 < 2000) { for (let i = 0; i < 200; i++) a = (a + i + n) | 0; n++; } return { ok: true, n, a, ms: Math.round(performance.now() - t0) }; })()`,
        returnByValue: true,
      }, sessionId);
      const cdpMs = performance.now() - tCdp0;
      const val = ev?.result?.value;
      check('1b. Valid 2s script completes via CDP Runtime.evaluate', Boolean(!ev?.exceptionDetails && val?.ok === true && val?.ms >= 1950), `n=${val?.n}, ms=${val?.ms}, wall=${Math.round(cdpMs)}ms`);

      // 1c. Valid 2-second script via JSON-RPC `eval`
      const tRpc0 = performance.now();
      const rEv = await d1.cli('act', 'p2', 'eval', `(() => { const t0 = performance.now(); let n = 0; while (performance.now() - t0 < 2000) { n++; } return 'RPC_OK:' + n + ':' + Math.round(performance.now() - t0); })()`);
      const rpcMs = performance.now() - tRpc0;
      check('1c. Valid 2s script completes via RPC eval', typeof rEv?.value === 'string' && rEv.value.startsWith('RPC_OK:'), `${rEv?.value}, wall=${Math.round(rpcMs)}ms`);
    } finally {
      cdp.close();
    }
  } finally {
    await d1.stop();
  }

  // ---- Part 2: Endless loops stop cleanly at --script-timeout-ms & NEVER stall 49 other tabs ----
  const d2 = await startDaemon('loop1500ms', ['--script-timeout-ms', '1500', '--threads', '1']);
  try {
    // Deliberately use --threads 1 (SINGLE lane!) with 50 concurrent tabs so ALL 49 healthy tabs
    // share the EXACT SAME lane as Tab #1's endless `while (true) {}` loop!
    const cdp = await CdpClient.connect(d2.wsUrl);
    try {
      const agents = [];
      for (let i = 0; i < 50; i++) {
        const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Runtime.enable', {}, sessionId);
        await cdp.send('Page.navigate', { url: `${origin}/ok` }, sessionId);
        agents.push({ browserContextId, targetId, sessionId });
      }

      // Start infinite loop on Agent #0 (must stop cleanly near 1,500 ms)
      const tLoop0 = performance.now();
      const loopPromise = cdp.send('Runtime.evaluate', {
        expression: 'try { while (true) {} } catch { "escaped" }',
        returnByValue: true,
      }, agents[0].sessionId).then(r => ({ r, elapsed: performance.now() - tLoop0 }));

      // Wait 50 ms so the infinite loop is actively running on the single shared lane,
      // then run interactive work on ALL 49 other tabs concurrently!
      await sleep(50);
      const healthyLatencies = [];
      let healthyOk = 0;
      const tHealthy0 = performance.now();
      await Promise.all(agents.slice(1).map(async (ag, idx) => {
        const ts = performance.now();
        const r = await cdp.send('Runtime.evaluate', {
          expression: `document.getElementById('b').click(); document.getElementById('out').textContent + ':${idx}'`,
          returnByValue: true,
        }, ag.sessionId);
        const dt = performance.now() - ts;
        healthyLatencies.push(dt);
        if (r?.result?.value === `clicked:${idx}`) healthyOk++;
      }));
      const healthyWall = performance.now() - tHealthy0;
      healthyLatencies.sort((a, b) => a - b);
      const p50 = Math.round(healthyLatencies[Math.floor(healthyLatencies.length * 0.5)]);
      const p99 = Math.round(healthyLatencies[healthyLatencies.length - 1]);

      const loopRes = await loopPromise;
      const excText = JSON.stringify(loopRes.r?.exceptionDetails || {});
      check('2a. Endless while(true){} stops cleanly near --script-timeout-ms (1500ms)',
        /time limit/i.test(excText) && loopRes.elapsed >= 1300 && loopRes.elapsed <= 3500,
        `elapsed=${Math.round(loopRes.elapsed)}ms`);
      check('2b. All 49 co-located tabs succeed while Tab #0 runs endless loop on 1 shared lane',
        healthyOk === 49, `${healthyOk}/49`);
      check('2c. All 49 co-located tabs finish WELL BEFORE the 1500ms loop timeout (zero head-of-line stall)',
        healthyWall < 800 && p99 < 800, `wall=${Math.round(healthyWall)}ms, p50=${p50}ms, max=${p99}ms`);

      // 2d. Promise microtask infinite storm also stops cleanly at --script-timeout-ms!
      const tPm0 = performance.now();
      const pmRes = await cdp.send('Runtime.evaluate', {
        expression: 'function storm(){ Promise.resolve().then(storm); } storm(); 1',
        returnByValue: true,
      }, agents[1].sessionId);
      const pmMs = performance.now() - tPm0;
      check('2d. Infinite Promise microtask storm stops cleanly at time limit',
        pmMs >= 1300 && pmMs <= 3500, `elapsed=${Math.round(pmMs)}ms`);

      // 2e. Halted Tab #0 recovers cleanly on next navigation!
      await cdp.send('Page.navigate', { url: `${origin}/ok` }, agents[0].sessionId);
      const rec = await cdp.send('Runtime.evaluate', { expression: '2 + 2', returnByValue: true }, agents[0].sessionId);
      check('2e. Halted tab recovers cleanly on next navigation', rec?.result?.value === 4, `val=${rec?.result?.value}`);

      // 2f. Endless <script> during open stops cleanly and preserves pre-loop DOM!
      await d2.cli('profile', 'create', '--count', '1');
      const tInf0 = performance.now();
      const infOpen = await d2.cli('open', 'p1', `${origin}/inf-script`);
      const infMs = performance.now() - tInf0;
      const infCons = await d2.cli('console', 'p1');
      check('2f. Endless <script> during open stops cleanly at time limit and preserves DOM',
        JSON.stringify(infOpen).includes('loaded') && /time limit/i.test(JSON.stringify(infCons)) && infMs >= 1300 && infMs <= 4000,
        `elapsed=${Math.round(infMs)}ms`);
    } finally {
      cdp.close();
    }
  } finally {
    await d2.stop();
  }
} finally {
  srv.close();
}

console.log(`script_limit_gate: ${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);
NODE
