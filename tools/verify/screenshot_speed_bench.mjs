#!/usr/bin/env node
// End-to-End Screenshot Speed Profiler & Benchmark (`tools/verify/screenshot_speed_bench.mjs`).
//
// Measures 20-run median (p50) & p95 latencies (raw JSON output!) across EVERY screenshot path:
//   1. Blank 1280x800 page:
//      - CDP Page.navigate + Page.captureScreenshot (1st shot, warm cache-hit shot, total) vs Chrome
//      - CLI `marrow screenshot --native` (warm daemon, `--out FILE` & inline base64: wall ms + reported `render_ms`)
//      - Direct Unix JSON-RPC `screenshot` (`native: true`, `--out` & inline base64)
//   2. Styled real-complexity 1280x800 page (multi-column grid, CSS custom properties, `@font-face`,
//      `<img>` + `background-image`, inline `<svg>`, `overflow: hidden` clips, text paragraphs, tables):
//      - CDP load + 1st shot + warm shot vs Chrome
//      - CLI `marrow screenshot --native --out` wall ms + reported `render_ms`
//   3. Full-page tall scrollable screenshot (`captureBeyondViewport: true` / `--full-page`) vs Chrome
//   4. High-entropy 1280x800 image page (validating `draw_image`, `encode_png`, and `base64` on dense pixels) vs Chrome
//   5. Exact per-stage breakdown inside `paint_page_png` + daemon screenshot handler:
//      `hydrate_ms`, `layout_ms`, `surface_ms`, `boxes_ms`, `text_ms`, `png_ms`, `io_ms`, `total_ms`.
//
// Hard gate: blank 1280x800 p50 < 10 ms on BOTH CDP `Page.captureScreenshot` AND CLI `marrow screenshot --native --out`.

import http, { createServer } from 'node:http';
import net from 'node:net';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, availableParallelism, homedir, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDir = resolve(__dirname, '../..');
const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));

const argv = process.argv.slice(2);
const getArg = (flag, def = '') => {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
const hasFlag = (flag) => argv.includes(flag);

const marrowdBin = resolve(getArg('--marrowd', resolve(repoDir, 'build/marrowd')));
const marrowBin = resolve(getArg('--marrow', resolve(repoDir, 'build/marrow')));
const defaultChrome = process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/local/bin/chrome-headless-shell';
const chromiumBin = getArg('--chromium', process.env.CHROMIUM || defaultChrome);
const fontsDir = resolve(getArg('--fonts', process.env.MARROW_FONTS_DIR || join(homedir(), '.marrow-four-libs/fonts')));
const outPath = getArg('--out', '');
const iters = Math.max(3, Number(getArg('--iters', '20')));
const skipChrome = hasFlag('--no-chrome') || !existsSync(chromiumBin);

function pct(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return Number(s[idx].toFixed(3));
}

function summarize(arr) {
  if (!arr.length) return { n: 0, min: 0, p50: 0, p95: 0, max: 0 };
  return {
    n: arr.length,
    min: Number(Math.min(...arr).toFixed(3)),
    p50: pct(arr, 50),
    p95: pct(arr, 95),
    max: Number(Math.max(...arr).toFixed(3)),
  };
}

function summarizeTimings(list) {
  if (!list.length) return {};
  const keys = Object.keys(list[0]);
  const out = {};
  for (const k of keys) {
    out[k] = { p50: pct(list.map(x => x[k]), 50), p95: pct(list.map(x => x[k]), 95) };
  }
  return out;
}

function verifyPngHeader(buf, wantW, wantH) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) throw new Error(`Invalid PNG length: ${buf?.length}`);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) throw new Error('Invalid PNG signature');
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') throw new Error('Missing PNG IHDR');
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (wantW && w !== wantW) throw new Error(`PNG width mismatch: got ${w}, want ${wantW}`);
  if (wantH && h !== wantH) throw new Error(`PNG height mismatch: got ${h}, want ${wantH}`);
  return { width: w, height: h, bytes: buf.length };
}

function makeFixturePng(w, h) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  let rng = 0x12345678;
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    for (let x = 0; x < w; x++) {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      const off = y * (1 + w * 4) + 1 + x * 4;
      raw[off] = (x * 4 + (rng & 63)) & 255;
      raw[off + 1] = (y * 4 + ((rng >> 8) & 63)) & 255;
      raw[off + 2] = (120 + ((rng >> 16) & 127)) & 255;
      raw[off + 3] = 255;
    }
  }
  const crcT = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcT[n] = c >>> 0;
  }
  const crc32 = b => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (tag, data) => {
    const tb = Buffer.from(tag, 'ascii');
    const lb = Buffer.alloc(4); lb.writeUInt32BE(data.length, 0);
    const cb = Buffer.alloc(4); cb.writeUInt32BE(crc32(Buffer.concat([tb, data])), 0);
    return Buffer.concat([lb, tb, data, cb]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = '';
      r.on('data', d => { b += d; });
      r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    req.on('error', rej);
    req.setTimeout(5000, () => req.destroy(new Error(`Timeout: ${url}`)));
  });
}

function createUnixRpc(sockPath) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection(sockPath, () => {
      let buf = '';
      let nextId = 1;
      const pending = new Map();
      s.on('data', chunk => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const msg = JSON.parse(buf.slice(0, idx));
          buf = buf.slice(idx + 1);
          const p = pending.get(msg.id);
          if (p) { pending.delete(msg.id); p.resolve(msg); }
        }
      });
      resolve({
        call(method, params) {
          return new Promise((res, rej) => {
            const id = nextId++;
            pending.set(id, { resolve: res, reject: rej });
            s.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
          });
        },
        close() { s.end(); },
      });
    });
    s.on('error', reject);
  });
}

const sampleImg = makeFixturePng(96, 64);
const denseImg = makeFixturePng(640, 400);
const notoFontPath = join(fontsDir, 'NotoSans-Regular.ttf');
const hasNotoFont = existsSync(notoFontPath);

const BLANK_HTML = '<!doctype html><html><body style="margin:0;background:#fff"></body></html>';

const COMPLEX_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  ${hasNotoFont ? `@font-face { font-family: 'NotoSans'; src: url('/fonts/NotoSans-Regular.ttf') format('truetype'); }` : ''}
  :root { --bg: #f8fafc; --card: #ffffff; --border: #cbd5e1; --ink: #0f172a; --accent: #2563eb; --muted: #475569; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ${hasNotoFont ? "'NotoSans', " : ''}sans-serif; background: var(--bg); color: var(--ink); font-size: 14px; line-height: 1.5; }
  header { background: #0f172a; color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; }
  .nav { display: flex; gap: 16px; }
  .nav span { color: #93c5fd; font-size: 13px; }
  .layout { display: grid; grid-template-columns: 220px 1fr 260px; gap: 16px; padding: 16px 24px; max-width: 1280px; }
  .panel { background: var(--card); border: 1px solid var(--border); padding: 14px; overflow: hidden; }
  .hero { display: flex; gap: 14px; align-items: center; margin-bottom: 12px; }
  .badge { display: inline-block; background: var(--accent); color: #fff; padding: 2px 8px; font-size: 12px; }
  .thumb { width: 96px; height: 64px; object-fit: cover; border: 1px solid var(--border); }
  .bg-strip { height: 28px; background-image: url('/img/sample.png'); background-repeat: repeat-x; margin: 8px 0; }
  .cols { column-count: 2; column-gap: 16px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
  th, td { border: 1px solid var(--border); padding: 6px 8px; text-align: left; }
  th { background: #e2e8f0; }
  .clip-item { overflow: hidden; white-space: nowrap; max-width: 200px; padding: 4px 0; border-bottom: 1px solid #e2e8f0; }
</style></head><body>
  <header><strong>Marrow News Portal</strong><div class="nav"><span>Home</span><span>Benchmarks</span><span>Architecture</span><span>Docs</span></div></header>
  <div class="layout">
    <aside class="panel">
      <h3>Navigation</h3>
      ${Array.from({ length: 12 }, (_, i) => `<div class="clip-item">Section ${i + 1}: Detailed navigation entry with overflow clip</div>`).join('')}
    </aside>
    <main class="panel">
      <div class="hero">
        <img class="thumb" src="/img/sample.png" width="96" height="64">
        <div>
          <span class="badge">LIVE BENCHMARK</span>
          <h2 style="margin:4px 0">End-to-End Page Layout, Text Shaping &amp; Rasterization</h2>
          <p style="margin:0;color:var(--muted)">Multi-column grid with CSS custom properties, PNG images, inline SVG, and structured tables.</p>
        </div>
        <svg width="64" height="64" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" fill="#dbeafe" stroke="#2563eb" stroke-width="3"/><circle cx="32" cy="32" r="18" fill="#2563eb"/><path d="M22 32 L30 40 L44 24" stroke="#ffffff" stroke-width="4" fill="none"/></svg>
      </div>
      <div class="bg-strip"></div>
      <div class="cols">
        <p>Deterministic browser automation demands predictable layout geometry, faithful text shaping, and low-latency visual capture across both CDP and native CLI paths.</p>
        <p>Measuring every stage—from layout caching and backdrop initialization to glyph rasterization, PNG DEFLATE compression, and IPC transport—reveals true bottlenecks.</p>
        <p>Every optimization must preserve exact pixel fidelity, zero-FFI purity in standalone Blood libraries, and tight idle memory budgets under high tab density.</p>
        <p>Complex real-world pages combine nested overflow containers, repeated font runs, tables, inline vector graphics, and raster thumbnails inside a single viewport.</p>
      </div>
      <table>
        <thead><tr><th>Component</th><th>Budget</th><th>Status</th><th>Notes</th></tr></thead>
        <tbody>
          ${Array.from({ length: 8 }, (_, i) => `<tr><td>Subsystem ${i + 1}</td><td>${(i + 1) * 1.2} ms</td><td>Active</td><td>Deterministic pure-Blood execution path #${i + 1}</td></tr>`).join('')}
        </tbody>
      </table>
    </main>
    <aside class="panel">
      <h3>Metrics Summary</h3>
      ${Array.from({ length: 10 }, (_, i) => `<div class="clip-item">Metric ${i + 1}: <strong>${(98.5 - i * 0.7).toFixed(1)}%</strong> verified parity</div>`).join('')}
    </aside>
  </div>
</body></html>`;

const TALL_HTML = `<!doctype html><html><body style="margin:0;background:#fff">${Array.from({ length: 30 }, (_, i) => `<div style="height:80px;padding:12px;border-bottom:1px solid #cbd5e1;background:${i % 2 ? '#f8fafc' : '#fff'}">Row ${i + 1}: Full-page tall document capture test content</div>`).join('')}</body></html>`;
const DENSE_HTML = `<!doctype html><html><body style="margin:0;background:#fff"><img src="/img/dense.png" style="width:1280px;height:800px;display:block"></body></html>`;

const srv = createServer((req, res) => {
  if (req.url === '/blank') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(BLANK_HTML);
  } else if (req.url === '/complex') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(COMPLEX_HTML);
  } else if (req.url === '/tall') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(TALL_HTML);
  } else if (req.url === '/dense') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(DENSE_HTML);
  } else if (req.url === '/img/sample.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' });
    res.end(sampleImg);
  } else if (req.url === '/img/dense.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' });
    res.end(denseImg);
  } else if (req.url === '/fonts/NotoSans-Regular.ttf' && hasNotoFont) {
    res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'public, max-age=3600' });
    res.end(readFileSync(notoFontPath));
  } else {
    res.writeHead(404); res.end('404');
  }
});

await new Promise(r => srv.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${srv.address().port}`;

async function benchMarrow() {
  const workDir = mkdtempSync(`${tmpdir()}/marrow-speed-bench-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  const proc = spawnTracked(marrowdBin, ['--socket', socket, '--vault', vault, '--cdp-port', String(port)], {
    PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  });
  const cdpFile = `${socket}.cdp`;
  for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) await sleep(5);
  if (!existsSync(cdpFile)) throw new Error(`marrowd failed to start: ${proc.err}`);
  const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
  const token = cdpUrl.pathname.split('/')[1];
  const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
  const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
  const rpc = await createUnixRpc(socket);
  const outPng = `${workDir}/shot.png`;

  try {
    // ---- CDP Suite ----
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId);

    // Warmup 1 run
    await cdp.send('Page.navigate', { url: `${baseUrl}/blank` }, sessionId);
    await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);

    const blankLoad = [], blankFirst = [], blankTotal = [], blankWarm = [];
    let blankPngMeta = null;
    for (let i = 0; i < iters; i++) {
      const t0 = performance.now();
      await cdp.send('Page.navigate', { url: `${baseUrl}/blank` }, sessionId);
      const t1 = performance.now();
      const s1 = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t2 = performance.now();
      const s2 = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t3 = performance.now();
      if (i === 0) blankPngMeta = verifyPngHeader(Buffer.from(s1.data, 'base64'), 1280, 800);
      if (i === 0) verifyPngHeader(Buffer.from(s2.data, 'base64'), 1280, 800);
      blankLoad.push(t1 - t0);
      blankFirst.push(t2 - t1);
      blankTotal.push(t2 - t0);
      blankWarm.push(t3 - t2);
    }

    const compLoad = [], compFirst = [], compTotal = [], compWarm = [];
    let compPngMeta = null;
    for (let i = 0; i < iters; i++) {
      const t0 = performance.now();
      await cdp.send('Page.navigate', { url: `${baseUrl}/complex` }, sessionId);
      const t1 = performance.now();
      const s1 = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t2 = performance.now();
      await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t3 = performance.now();
      if (i === 0) compPngMeta = verifyPngHeader(Buffer.from(s1.data, 'base64'), 1280, 800);
      compLoad.push(t1 - t0);
      compFirst.push(t2 - t1);
      compTotal.push(t2 - t0);
      compWarm.push(t3 - t2);
    }

    await cdp.send('Page.navigate', { url: `${baseUrl}/tall` }, sessionId);
    const tallShot = [];
    let tallPngMeta = null;
    for (let i = 0; i < iters; i++) {
      const t0 = performance.now();
      const s = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sessionId);
      const t1 = performance.now();
      if (i === 0) tallPngMeta = verifyPngHeader(Buffer.from(s.data, 'base64'), 1280, 0);
      tallShot.push(t1 - t0);
    }

    await cdp.send('Page.navigate', { url: `${baseUrl}/dense` }, sessionId);
    const denseShot = [];
    let densePngMeta = null;
    for (let i = 0; i < Math.min(iters, 10); i++) {
      const t0 = performance.now();
      const s = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t1 = performance.now();
      if (i === 0) densePngMeta = verifyPngHeader(Buffer.from(s.data, 'base64'), 1280, 800);
      denseShot.push(t1 - t0);
    }

    // ---- CLI + Direct Unix RPC + Stage Breakdown Suite ----
    await rpc.call('profile.create', { count: 4 });
    await rpc.call('open', { profile: 'p1', url: `${baseUrl}/blank`, tier: '2', snapshot: false });
    await rpc.call('open', { profile: 'p2', url: `${baseUrl}/complex`, tier: '2', snapshot: false });
    await rpc.call('open', { profile: 'p3', url: `${baseUrl}/tall`, tier: '2', snapshot: false });
    await rpc.call('open', { profile: 'p4', url: `${baseUrl}/dense`, tier: '2', snapshot: false });

    // Warmup each profile
    for (const [p, full] of [['p1', false], ['p2', false], ['p3', true], ['p4', false]]) {
      await rpc.call('screenshot', { profile: p, native: true, out: outPng, full_page: full, timings: true });
    }
    // Warmup CLI binary once (page cache / dyld)
    spawnSync(marrowBin, ['--socket', socket, 'screenshot', 'p1', '--native', '--out', outPng], { encoding: 'utf8' });

    const rpcBlankOut = [], rpcBlankB64 = [], blankOutTimings = [], blankB64Timings = [];
    const cliBlankOutWall = [], cliBlankOutRender = [], cliBlankB64Wall = [], cliBlankB64Render = [];
    for (let i = 0; i < iters; i++) {
      const r0 = performance.now();
      const ro = await rpc.call('screenshot', { profile: 'p1', native: true, out: outPng, timings: true });
      const r1 = performance.now();
      if (i === 0) verifyPngHeader(readFileSync(outPng), 1280, 800);
      rpcBlankOut.push(r1 - r0);
      blankOutTimings.push(ro.result.timings);

      const r2 = performance.now();
      const rb = await rpc.call('screenshot', { profile: 'p1', native: true, timings: true });
      const r3 = performance.now();
      if (i === 0) verifyPngHeader(Buffer.from(rb.result.data, 'base64'), 1280, 800);
      rpcBlankB64.push(r3 - r2);
      blankB64Timings.push(rb.result.timings);

      const c0 = performance.now();
      const co = spawnSync(marrowBin, ['--socket', socket, 'screenshot', 'p1', '--native', '--out', outPng], { encoding: 'utf8' });
      const c1 = performance.now();
      if (co.status !== 0) throw new Error(`CLI screenshot --out failed: ${co.stderr}`);
      const coj = JSON.parse(co.stdout);
      if (i === 0) verifyPngHeader(readFileSync(outPng), 1280, 800);
      cliBlankOutWall.push(c1 - c0);
      cliBlankOutRender.push(Number(coj.render_ms));

      const c2 = performance.now();
      const cb = spawnSync(marrowBin, ['--socket', socket, 'screenshot', 'p1', '--native'], { encoding: 'utf8' });
      const c3 = performance.now();
      if (cb.status !== 0) throw new Error(`CLI screenshot base64 failed: ${cb.stderr}`);
      const cbj = JSON.parse(cb.stdout);
      if (i === 0) verifyPngHeader(Buffer.from(cbj.data, 'base64'), 1280, 800);
      cliBlankB64Wall.push(c3 - c2);
      cliBlankB64Render.push(Number(cbj.render_ms));
    }

    const rpcCompOut = [], compOutTimings = [], compB64Timings = [];
    const cliCompOutWall = [], cliCompOutRender = [];
    for (let i = 0; i < iters; i++) {
      const r0 = performance.now();
      const ro = await rpc.call('screenshot', { profile: 'p2', native: true, out: outPng, timings: true });
      const r1 = performance.now();
      rpcCompOut.push(r1 - r0);
      compOutTimings.push(ro.result.timings);

      const rb = await rpc.call('screenshot', { profile: 'p2', native: true, timings: true });
      compB64Timings.push(rb.result.timings);

      const c0 = performance.now();
      const co = spawnSync(marrowBin, ['--socket', socket, 'screenshot', 'p2', '--native', '--out', outPng], { encoding: 'utf8' });
      const c1 = performance.now();
      if (co.status !== 0) throw new Error(`CLI complex screenshot failed: ${co.stderr}`);
      const coj = JSON.parse(co.stdout);
      cliCompOutWall.push(c1 - c0);
      cliCompOutRender.push(Number(coj.render_ms));
    }

    const tallTimings = [], denseTimingsOut = [], denseTimingsB64 = [];
    for (let i = 0; i < iters; i++) {
      const rt = await rpc.call('screenshot', { profile: 'p3', native: true, out: outPng, full_page: true, timings: true });
      tallTimings.push(rt.result.timings);
    }
    for (let i = 0; i < Math.min(iters, 10); i++) {
      const rd = await rpc.call('screenshot', { profile: 'p4', native: true, out: outPng, timings: true });
      denseTimingsOut.push(rd.result.timings);
      const rdb = await rpc.call('screenshot', { profile: 'p4', native: true, timings: true });
      denseTimingsB64.push(rdb.result.timings);
    }

    return {
      version: ver.Browser,
      cdp: {
        blank_1280x800: {
          png: blankPngMeta,
          load_ms: summarize(blankLoad),
          first_shot_ms: summarize(blankFirst),
          total_ms: summarize(blankTotal),
          warm_shot_ms: summarize(blankWarm),
        },
        complex_1280x800: {
          png: compPngMeta,
          load_ms: summarize(compLoad),
          first_shot_ms: summarize(compFirst),
          total_ms: summarize(compTotal),
          warm_shot_ms: summarize(compWarm),
        },
        tall_full_page: {
          png: tallPngMeta,
          shot_ms: summarize(tallShot),
        },
        dense_image_1280x800: {
          png: densePngMeta,
          shot_ms: summarize(denseShot),
        },
      },
      cli_and_rpc_native: {
        blank_1280x800: {
          rpc_out_ms: summarize(rpcBlankOut),
          rpc_b64_ms: summarize(rpcBlankB64),
          cli_out_wall_ms: summarize(cliBlankOutWall),
          cli_out_render_ms: summarize(cliBlankOutRender),
          cli_b64_wall_ms: summarize(cliBlankB64Wall),
          cli_b64_render_ms: summarize(cliBlankB64Render),
        },
        complex_1280x800: {
          rpc_out_ms: summarize(rpcCompOut),
          cli_out_wall_ms: summarize(cliCompOutWall),
          cli_out_render_ms: summarize(cliCompOutRender),
        },
      },
      stage_breakdown: {
        blank_out: summarizeTimings(blankOutTimings),
        blank_b64: summarizeTimings(blankB64Timings),
        complex_out: summarizeTimings(compOutTimings),
        complex_b64: summarizeTimings(compB64Timings),
        tall_full_page_out: summarizeTimings(tallTimings),
        dense_image_out: summarizeTimings(denseTimingsOut),
        dense_image_b64: summarizeTimings(denseTimingsB64),
      },
    };
  } finally {
    rpc.close();
    cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function benchChrome() {
  const workDir = mkdtempSync(`${tmpdir()}/chrome-speed-bench-`);
  const port = await getFreePort();
  const proc = spawnTracked(chromiumBin, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--disable-background-networking', '--disable-extensions', '--disable-sync',
    '--metrics-recording-only', '--no-first-run', '--use-mock-keychain', '--password-store=basic',
    '--window-size=1280,800', `--user-data-dir=${workDir}`, `--remote-debugging-port=${port}`, 'about:blank',
  ], { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' });
  let ver = null;
  for (let i = 0; i < 400 && proc.exitCode === null; i++) {
    try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); if (ver?.webSocketDebuggerUrl) break; } catch {}
    await sleep(15);
  }
  if (!ver?.webSocketDebuggerUrl) throw new Error(`Chrome failed to start: ${proc.err}`);
  const cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId);

    // Warmup
    await cdp.navigate(`${baseUrl}/blank`, sessionId);
    await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);

    const blankLoad = [], blankFirst = [], blankTotal = [], blankWarm = [];
    let blankPngMeta = null;
    for (let i = 0; i < iters; i++) {
      const t0 = performance.now();
      await cdp.navigate(`${baseUrl}/blank`, sessionId);
      const t1 = performance.now();
      const s1 = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t2 = performance.now();
      await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t3 = performance.now();
      if (i === 0) blankPngMeta = verifyPngHeader(Buffer.from(s1.data, 'base64'), 1280, 800);
      blankLoad.push(t1 - t0);
      blankFirst.push(t2 - t1);
      blankTotal.push(t2 - t0);
      blankWarm.push(t3 - t2);
    }

    const compLoad = [], compFirst = [], compTotal = [], compWarm = [];
    let compPngMeta = null;
    for (let i = 0; i < iters; i++) {
      const t0 = performance.now();
      await cdp.navigate(`${baseUrl}/complex`, sessionId);
      const t1 = performance.now();
      const s1 = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t2 = performance.now();
      await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t3 = performance.now();
      if (i === 0) compPngMeta = verifyPngHeader(Buffer.from(s1.data, 'base64'), 1280, 800);
      compLoad.push(t1 - t0);
      compFirst.push(t2 - t1);
      compTotal.push(t2 - t0);
      compWarm.push(t3 - t2);
    }

    await cdp.navigate(`${baseUrl}/tall`, sessionId);
    const tallShot = [];
    let tallPngMeta = null;
    for (let i = 0; i < Math.min(iters, 10); i++) {
      const t0 = performance.now();
      const s = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sessionId);
      const t1 = performance.now();
      if (i === 0) tallPngMeta = verifyPngHeader(Buffer.from(s.data, 'base64'), 0, 0);
      tallShot.push(t1 - t0);
    }

    await cdp.navigate(`${baseUrl}/dense`, sessionId);
    const denseShot = [];
    let densePngMeta = null;
    for (let i = 0; i < Math.min(iters, 10); i++) {
      const t0 = performance.now();
      const s = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const t1 = performance.now();
      if (i === 0) densePngMeta = verifyPngHeader(Buffer.from(s.data, 'base64'), 1280, 800);
      denseShot.push(t1 - t0);
    }

    return {
      version: ver.Browser,
      cdp: {
        blank_1280x800: {
          png: blankPngMeta,
          load_ms: summarize(blankLoad),
          first_shot_ms: summarize(blankFirst),
          total_ms: summarize(blankTotal),
          warm_shot_ms: summarize(blankWarm),
        },
        complex_1280x800: {
          png: compPngMeta,
          load_ms: summarize(compLoad),
          first_shot_ms: summarize(compFirst),
          total_ms: summarize(compTotal),
          warm_shot_ms: summarize(compWarm),
        },
        tall_full_page: {
          png: tallPngMeta,
          shot_ms: summarize(tallShot),
        },
        dense_image_1280x800: {
          png: densePngMeta,
          shot_ms: summarize(denseShot),
        },
      },
    };
  } finally {
    cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
  }
}

try {
  const marrow = await benchMarrow();
  const chrome = skipChrome ? null : await benchChrome();
  let gitHead = '';
  try { gitHead = execFileSync('git', ['-C', repoDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}

  const cdpBlankPass = marrow.cdp.blank_1280x800.first_shot_ms.p50 < 10.0 && marrow.cdp.blank_1280x800.warm_shot_ms.p50 < 10.0;
  const cliBlankPass = marrow.cli_and_rpc_native.blank_1280x800.cli_out_wall_ms.p50 < 10.0 && marrow.cli_and_rpc_native.blank_1280x800.cli_out_render_ms.p50 < 10.0;
  const gatePass = cdpBlankPass && cliBlankPass;

  const report = {
    schemaVersion: 'marrow.screenshot.speed_bench.v1',
    gitHead,
    timestamp: new Date().toISOString(),
    iters,
    host: {
      platform: platform(),
      arch: arch(),
      release: release(),
      cpus: availableParallelism(),
      ramGib: Number((totalmem() / (1024 ** 3)).toFixed(2)),
    },
    gate: {
      blank_cdp_under_10ms: cdpBlankPass,
      blank_cli_under_10ms: cliBlankPass,
      pass: gatePass,
    },
    marrow,
    chrome,
  };

  const jsonStr = JSON.stringify(report, null, 2);
  if (outPath) {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(resolve(outPath), jsonStr + '\n');
  }
  process.stdout.write(jsonStr + '\n');

  const cdpBlank = marrow.cdp.blank_1280x800;
  const cliBlank = marrow.cli_and_rpc_native.blank_1280x800;
  const cdpComp = marrow.cdp.complex_1280x800;
  const cliComp = marrow.cli_and_rpc_native.complex_1280x800;
  process.stderr.write(
    `\n[screenshot_speed_bench] gate=${gatePass ? 'PASS' : 'FAIL'} (${iters} runs)\n` +
    `  blank 1280x800 CDP:   load=${cdpBlank.load_ms.p50}ms  1st=${cdpBlank.first_shot_ms.p50}ms (p95 ${cdpBlank.first_shot_ms.p95}ms)  warm=${cdpBlank.warm_shot_ms.p50}ms  total=${cdpBlank.total_ms.p50}ms` +
    (chrome ? `  [Chrome: 1st=${chrome.cdp.blank_1280x800.first_shot_ms.p50}ms warm=${chrome.cdp.blank_1280x800.warm_shot_ms.p50}ms]\n` : '\n') +
    `  blank 1280x800 CLI:   --out wall=${cliBlank.cli_out_wall_ms.p50}ms (p95 ${cliBlank.cli_out_wall_ms.p95}ms) render=${cliBlank.cli_out_render_ms.p50}ms | b64 wall=${cliBlank.cli_b64_wall_ms.p50}ms | rpc=${cliBlank.rpc_out_ms.p50}ms\n` +
    `  complex 1280x800 CDP: load=${cdpComp.load_ms.p50}ms  1st=${cdpComp.first_shot_ms.p50}ms (p95 ${cdpComp.first_shot_ms.p95}ms)  warm=${cdpComp.warm_shot_ms.p50}ms` +
    (chrome ? `  [Chrome: 1st=${chrome.cdp.complex_1280x800.first_shot_ms.p50}ms warm=${chrome.cdp.complex_1280x800.warm_shot_ms.p50}ms]\n` : '\n') +
    `  complex 1280x800 CLI: --out wall=${cliComp.cli_out_wall_ms.p50}ms (p95 ${cliComp.cli_out_wall_ms.p95}ms) render=${cliComp.cli_out_render_ms.p50}ms | rpc=${cliComp.rpc_out_ms.p50}ms\n` +
    `  tall full-page CDP:   ${marrow.cdp.tall_full_page.shot_ms.p50}ms` +
    (chrome ? `  [Chrome: ${chrome.cdp.tall_full_page.shot_ms.p50}ms]\n` : '\n') +
    `  dense image CDP:      ${marrow.cdp.dense_image_1280x800.shot_ms.p50}ms` +
    (chrome ? `  [Chrome: ${chrome.cdp.dense_image_1280x800.shot_ms.p50}ms]\n` : '\n')
  );

  if (!gatePass) process.exitCode = 1;
} finally {
  srv.close();
}
