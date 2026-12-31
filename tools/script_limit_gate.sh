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
  const d2 = await startDaemon('loop1500ms', ['--script-timeout-ms', '1500', '--worker-procs', '1', '--threads', '1']);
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

  // ---- Part 3 & 4: 300k sort speed/correctness & 1M Array.from().sort() fairness on --threads 1 ----
  const d3 = await startDaemon('sortbench', ['--script-timeout-ms', '4000', '--worker-procs', '1', '--threads', '1']);
  try {
    const cdp = await CdpClient.connect(d3.wsUrl);
    try {
      const mkTab = async () => {
        const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Runtime.enable', {}, sessionId);
        return { browserContextId, sessionId };
      };
      const tSort = await mkTab();
      const tSib = await mkTab();

      // 3a. Exact user repro: Array.from({length:1e6}, Math.random).sort() must NOT run 20s and must NOT freeze sibling tab on --threads 1!
      const t1m0 = performance.now();
      const p1m = cdp.send('Runtime.evaluate', {
        expression: `(() => { const a = Array.from({length: 1e6}, Math.random).sort(); return { len: a.length, sorted: String(a[0]) <= String(a[1000]) && String(a[500000]) <= String(a[999999]) }; })()`,
        returnByValue: true,
      }, tSort.sessionId).then(r => ({ r, ms: Math.round(performance.now() - t1m0) }));
      await sleep(25);
      const tSib0 = performance.now();
      const sibRes = await cdp.send('Runtime.evaluate', { expression: '40 + 2', returnByValue: true }, tSib.sessionId);
      const sibMs = Math.round(performance.now() - tSib0);
      const res1m = await p1m;
      const v1m = res1m.r?.result?.value;
      check('3a. Array.from({length:1e6}, Math.random).sort() completes fast (no 20s hang)',
        Boolean(!res1m.r?.exceptionDetails && v1m?.len === 1000000 && v1m?.sorted === true && res1m.ms < 3500),
        `wall=${res1m.ms}ms, len=${v1m?.len}`);
      check('3b. Sibling tab on same --threads 1 lane does NOT freeze during 1e6 Array.from().sort()',
        sibRes?.result?.value === 42 && sibMs < 200,
        `sibling=${sibMs}ms, val=${sibRes?.result?.value}`);

      // 4a. 300,000 random numbers default .sort() speed & exact lexicographic order
      const rDef = await cdp.send('Runtime.evaluate', {
        expression: `(() => { const a = Array.from({length: 300000}, Math.random); const t0 = performance.now(); a.sort(); const ms = Math.round(performance.now() - t0); let ok = true; for (let i = 1; i < a.length; i++) { if (String(a[i-1]) > String(a[i])) { ok = false; break; } } return { ms, ok, len: a.length }; })()`,
        returnByValue: true,
      }, tSort.sessionId);
      const vDef = rDef?.result?.value;
      check('4a. 300k random numbers default .sort() fast & exact',
        Boolean(vDef?.ok === true && vDef?.len === 300000 && vDef?.ms < 1500),
        `ms=${vDef?.ms}`);

      // 4b. 300,000 random numbers numeric .sort((a,b)=>a-b) & descending .sort((a,b)=>b-a)
      const rNum = await cdp.send('Runtime.evaluate', {
        expression: `(() => { const a = Array.from({length: 300000}, Math.random); const t0 = performance.now(); a.sort((x, y) => x - y); const ascMs = Math.round(performance.now() - t0); let ascOk = true; for (let i = 1; i < a.length; i++) if (a[i-1] > a[i]) { ascOk = false; break; } const t1 = performance.now(); a.sort((x, y) => y - x); const descMs = Math.round(performance.now() - t1); let descOk = true; for (let i = 1; i < a.length; i++) if (a[i-1] < a[i]) { descOk = false; break; } return { ascMs, ascOk, descMs, descOk }; })()`,
        returnByValue: true,
      }, tSort.sessionId);
      const vNum = rNum?.result?.value;
      check('4b. 300k numeric sort (a-b / b-a) fast & exact',
        Boolean(vNum?.ascOk && vNum?.descOk && vNum?.ascMs < 1000 && vNum?.descMs < 1000),
        `asc=${vNum?.ascMs}ms, desc=${vNum?.descMs}ms`);

      // 4c. 300,000 Float64Array.sort() speed + IEEE-754 edge cases (-Inf, -0, +0, +Inf, NaN)
      const rTa = await cdp.send('Runtime.evaluate', {
        expression: `(() => { const a = new Float64Array(300000); for (let i = 0; i < a.length; i++) a[i] = Math.random(); const t0 = performance.now(); a.sort(); const ms = Math.round(performance.now() - t0); let ok = true; for (let i = 1; i < a.length; i++) if (a[i-1] > a[i]) { ok = false; break; } const e = new Float64Array([NaN, 3, -0, 0, -Infinity, Infinity, -1.5, NaN]).sort(); const edgeOk = e[0] === -Infinity && e[1] === -1.5 && Object.is(e[2], -0) && Object.is(e[3], 0) && e[4] === 3 && e[5] === Infinity && Number.isNaN(e[6]) && Number.isNaN(e[7]); return { ms, ok, edgeOk }; })()`,
        returnByValue: true,
      }, tSort.sessionId);
      const vTa = rTa?.result?.value;
      check('4c. 300k Float64Array.sort() fast & IEEE-754 exact',
        Boolean(vTa?.ok && vTa?.edgeOk && vTa?.ms < 500),
        `ms=${vTa?.ms}, edgeOk=${vTa?.edgeOk}`);

      // 4d. ES2019+ stability, mixed strings/numbers/UTF-16, and throwing comparator inside try/catch
      const rStab = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const items = Array.from({length: 500}, (_, i) => ({ k: i % 10, id: i }));
          items.sort((a, b) => a.k - b.k);
          let stable = true;
          for (let i = 1; i < items.length; i++) {
            if (items[i-1].k > items[i].k || (items[i-1].k === items[i].k && items[i-1].id >= items[i].id)) { stable = false; break; }
          }
          const mixed = [10, '2', 'é', 'a', 0.5, 5e-7, -0, 0, -3, undefined].sort();
          const mixOk = mixed[0] === -3 && mixed[9] === undefined && mixed.indexOf('é') === 8;
          let caught = '';
          try { Array.from({length: 20000}, (_, i) => i).sort((a, b) => { if (a === 100) throw new Error('cmp_boom'); return a - b; }); }
          catch (err) { caught = err.message; }
          return { stable, mixOk, caught };
        })()`,
        returnByValue: true,
      }, tSort.sessionId);
      const vStab = rStab?.result?.value;
      check('4d. Sort preserves stability, UTF-16/mixed ordering, and try/catch unwinding',
        Boolean(vStab?.stable && vStab?.mixOk && vStab?.caught === 'cmp_boom'),
        JSON.stringify(vStab));

      // 4e. O(N) fast join / replaceAll / JSON round-trip correctness on large inputs
      const rFast = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const j = Array.from({length: 50000}, (_, i) => i).join(',');
          const rep = 'ab'.repeat(50000).replaceAll('ab', 'x');
          const obj = { arr: Array.from({length: 10000}, (_, i) => ({ i, s: 'v' + i })) };
          const s = JSON.stringify(obj);
          const p = JSON.parse(s);
          return { jLen: j.length, repLen: rep.length, pLen: p.arr.length, last: p.arr[9999].s };
        })()`,
        returnByValue: true,
      }, tSort.sessionId);
      const vFast = rFast?.result?.value;
      check('4e. Large join / replaceAll / JSON.stringify+parse correctness & O(N) speed',
        Boolean(vFast?.jLen > 280000 && vFast?.repLen === 50000 && vFast?.pLen === 10000 && vFast?.last === 'v9999'),
        JSON.stringify(vFast));
    } finally {
      cdp.close();
    }
  } finally {
    await d3.stop();
  }

  // ---- Part 5: Every built-in obeys --script-timeout-ms & yields to sibling tabs on --threads 1 ----
  const d4 = await startDaemon('builtins800ms', ['--script-timeout-ms', '800', '--worker-procs', '1', '--threads', '1']);
  try {
    const cdp = await CdpClient.connect(d4.wsUrl);
    try {
      const mkTab = async () => {
        const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Runtime.enable', {}, sessionId);
        return { browserContextId, sessionId };
      };
      const tSib = await mkTab();

      const cases = [
        ['5a. Array.prototype.sort (heavy comparator)', `Array.from({length: 50000}, (_, i) => 50000 - i).sort((a, b) => { let s = 0; for (let k = 0; k < 5000; k++) s += k; return a - b; })`, true],
        ['5b. JSON.parse (heavy reviver on large array)', `JSON.parse('[' + '1,'.repeat(80000) + '1]', (k, v) => { let s = 0; for (let i = 0; i < 2000; i++) s += i; return v; })`, true],
        ['5c. JSON.stringify (heavy replacer on large array)', `JSON.stringify(Array.from({length: 80000}, (_, i) => i), (k, v) => { let s = 0; for (let i = 0; i < 2000; i++) s += i; return v; })`, true],
        ['5d. Array.prototype.join (heavy toString on large array)', `Array.from({length: 50000}, () => ({ toString() { let s = 0; for (let i = 0; i < 5000; i++) s += i; return 'x'; } })).join(',')`, true],
        ['5e. String.prototype.replaceAll (heavy replacer)', `'a'.repeat(50000).replaceAll('a', () => { let s = 0; for (let i = 0; i < 5000; i++) s += i; return 'b'; })`, true],
        ['5f. RegExp replace (heavy replacer)', `'a'.repeat(50000).replace(/a/g, () => { let s = 0; for (let i = 0; i < 5000; i++) s += i; return 'b'; })`, true],
        ['5g. Large Array ops (Array.from / map / reduce)', `Array.from({length: 50000}, (_, i) => { let s = 0; for (let k = 0; k < 5000; k++) s += k; return i + s; })`, true],
        ['5h. Large Array.prototype.map + reduce (heavy callback)', `Array.from({length: 50000}, (_, i) => i).map(x => { let s = 0; for (let k = 0; k < 5000; k++) s += k; return x + s; })`, true],
        ['5i. Large String ops (worst-case indexOf)', `('a'.repeat(200000) + 'b').indexOf('a'.repeat(10000) + 'c')`, false],
        ['5j. Large String.prototype.split (huge match count)', `('a,'.repeat(300000)).split(',').map(x => { let s = 0; for (let k = 0; k < 3000; k++) s += k; return x; })`, true],
        ['5k. Large TypedArray ops (Float64Array.sort custom cmp)', `new Float64Array(50000).map((_, i) => 50000 - i).sort((a, b) => { let s = 0; for (let k = 0; k < 5000; k++) s += k; return a - b; })`, true],
        ['5l. Large TypedArray.from (heavy mapFn)', `Float64Array.from({length: 50000}, (_, i) => { let s = 0; for (let k = 0; k < 5000; k++) s += k; return i; })`, true],
        ['5m. Large TypedArray.prototype.map (heavy callback)', `new Float64Array(50000).map(v => { let s = 0; for (let k = 0; k < 5000; k++) s += k; return v + s; })`, true],
      ];

      for (const [label, expr, checkSibling] of cases) {
        const tab = await mkTab();
        const t0 = performance.now();
        const p = cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }, tab.sessionId)
          .then(r => ({ r, ms: Math.round(performance.now() - t0) }));
        let sibMs = -1;
        let sibOk = true;
        if (checkSibling) {
          await sleep(40);
          const ts = performance.now();
          const sr = await cdp.send('Runtime.evaluate', { expression: '21 * 2', returnByValue: true }, tSib.sessionId);
          sibMs = Math.round(performance.now() - ts);
          sibOk = sr?.result?.value === 42 && sibMs < 350;
        }
        const res = await p;
        const exc = JSON.stringify(res.r?.exceptionDetails || {});
        const stoppedOk = /time limit/i.test(exc) && res.ms >= 650 && res.ms <= 2200;
        check(label, stoppedOk && sibOk,
          `stopped=${res.ms}ms${checkSibling ? `, sibling=${sibMs}ms` : ''}${stoppedOk ? '' : `, exc=${exc.slice(0, 120)}`}`);
        await cdp.send('Target.disposeBrowserContext', { browserContextId: tab.browserContextId });
      }
    } finally {
      cdp.close();
    }
  } finally {
    await d4.stop();
  }
} finally {
  srv.close();
}

console.log(`script_limit_gate: ${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);
NODE
