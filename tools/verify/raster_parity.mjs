#!/usr/bin/env node
// Real-browser Marrow Tier 2 vs pinned Chromium parity suite for `marrow-raster`.
//
// Verifies Canvas 2D, OffscreenCanvas, getImageData/putImageData, toDataURL/convertToBlob,
// Porter-Duff compositing, winding rules, clipping, save/restore, transforms, gradients,
// strokes/curves, image sampling, TrueType text rasterization, native Tier-2 page painting
// via CDP Page.captureScreenshot, verified browser click changing painted pixels, and
// PNG diff image generation with frozen narrow per-fixture tolerances.

import http from 'node:http';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { inflateSync, deflateSync } from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDir = resolve(__dirname, '../..');

const args = process.argv.slice(2);
const getArg = (flag, def = '') => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
const marrowdBin = resolve(getArg('--marrowd', resolve(repoDir, 'build/marrowd')));
const chromiumBin = resolve(getArg('--chromium', process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/local/bin/chrome-headless-shell'));
const fontsDir = resolve(getArg('--fonts', process.env.MARROW_FONTS_DIR || join(homedir(), '.marrow-four-libs/fonts')));
const diffDir = resolve(getArg('--diff-dir', process.env.MARROW_DIFF_DIR || join(homedir(), '.marrow-four-libs/evidence/diffs')));
const outPath = getArg('--out', '');
const onlyCase = getArg('--case', '');

const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));
const sha256File = p => createHash('sha256').update(readFileSync(p)).digest('hex');

// ---- Pure Node PNG Decoder & Diff PNG Writer (RFC 2083, supports colorType 2 RGB & 6 RGBA) ----

function decodePng(buf) {
  if (buf.length < 33 || buf[0] !== 137 || buf[1] !== 80 || buf[2] !== 78 || buf[3] !== 71) {
    throw new Error('Invalid PNG signature');
  }
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') break;
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idats));
  const recon = new Uint8Array(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  };
  let rpos = 0;
  for (let y = 0; y < height; y++) {
    const filt = raw[rpos++];
    const rowOff = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[rpos++];
      const a = i >= bpp ? recon[rowOff + i - bpp] : 0;
      const b = y > 0 ? recon[rowOff - stride + i] : 0;
      const c = (i >= bpp && y > 0) ? recon[rowOff - stride + i - bpp] : 0;
      let v = x;
      if (filt === 1) v = (x + a) & 255;
      else if (filt === 2) v = (x + b) & 255;
      else if (filt === 3) v = (x + ((a + b) >> 1)) & 255;
      else if (filt === 4) v = (x + paeth(a, b, c)) & 255;
      recon[rowOff + i] = v;
    }
  }
  if (colorType === 6) return { width, height, rgba: recon };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i]; rgba[j + 1] = recon[i + 1]; rgba[j + 2] = recon[i + 2]; rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodePngRgba(width, height, rgba) {
  const rowLen = width * 4;
  const raw = Buffer.alloc(height * (1 + rowLen));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + rowLen)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * rowLen, rowLen).copy(raw, y * (1 + rowLen) + 1);
  }
  const chunk = (tag, data) => {
    const t = Buffer.from(tag, 'ascii');
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function compareImages(a, b, chanTol, diffOutPath = '') {
  if (a.width !== b.width || a.height !== b.height) {
    return { sameSize: false, widthA: a.width, heightA: a.height, widthB: b.width, heightB: b.height, maxChannelError: 255, changedPixels: a.width * a.height, totalPixels: a.width * a.height, changedRatio: 1.0 };
  }
  const total = a.width * a.height;
  let maxErr = 0, changed = 0;
  const diffRgba = diffOutPath ? new Uint8Array(total * 4) : null;
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const er = Math.abs(a.rgba[i] - b.rgba[i]);
    const eg = Math.abs(a.rgba[i + 1] - b.rgba[i + 1]);
    const eb = Math.abs(a.rgba[i + 2] - b.rgba[i + 2]);
    const ea = Math.abs(a.rgba[i + 3] - b.rgba[i + 3]);
    const me = Math.max(er, eg, eb, ea);
    if (me > maxErr) maxErr = me;
    if (me > chanTol) {
      changed++;
      if (diffRgba) {
        diffRgba[i] = 255; diffRgba[i + 1] = 0; diffRgba[i + 2] = 128; diffRgba[i + 3] = 255;
      }
    } else if (diffRgba) {
      const lum = Math.round((a.rgba[i] * 0.299 + a.rgba[i + 1] * 0.587 + a.rgba[i + 2] * 0.114) * 0.35);
      diffRgba[i] = lum; diffRgba[i + 1] = lum; diffRgba[i + 2] = lum; diffRgba[i + 3] = 255;
    }
  }
  if (diffOutPath && diffRgba) {
    mkdirSync(dirname(diffOutPath), { recursive: true });
    writeFileSync(diffOutPath, encodePngRgba(a.width, a.height, diffRgba));
  }
  return {
    sameSize: true,
    width: a.width,
    height: a.height,
    maxChannelError: maxErr,
    changedPixels: changed,
    totalPixels: total,
    changedRatio: Number((changed / total).toFixed(5)),
    diffImage: diffOutPath || null,
  };
}

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = '';
      r.on('data', d => { b += d; });
      r.on('end', () => {
        if (r.statusCode !== 200) return rej(new Error(`HTTP ${r.statusCode}: ${b.slice(0, 200)}`));
        try { res(JSON.parse(b)); } catch (e) { rej(e); }
      });
    });
    req.on('error', rej);
    req.setTimeout(5000, () => req.destroy(new Error(`Timeout: ${url}`)));
  });
}

async function launchMarrow(bin) {
  const workDir = mkdtempSync(`${tmpdir()}/marrow-rast-p-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  const proc = spawnTracked(bin, ['--socket', socket, '--vault', vault, '--cdp-port', String(port)], {
    PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  });
  let cdp = null;
  try {
    const cdpFile = `${socket}.cdp`;
    for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) await sleep(10);
    if (!existsSync(cdpFile)) throw new Error(`marrowd failed: ${proc.err}`);
    const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
    const token = cdpUrl.pathname.split('/')[1];
    const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      role: 'marrow_tier2', binary: bin, realpath: realpathSync(bin), sha256: sha256File(bin),
      pid: proc.pid, version: ver.Browser, cdp,
      stop: async () => { if (cdp) cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

async function launchChrome(bin) {
  const workDir = mkdtempSync(`${tmpdir()}/chrome-rast-p-`);
  const port = await getFreePort();
  const isFullChrome = bin.includes('Google Chrome');
  const flags = [
    ...(isFullChrome ? ['--headless=new'] : []),
    '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    '--use-mock-keychain', '--password-store=basic',
    '--disable-background-networking', '--disable-extensions',
    `--remote-debugging-port=${port}`, `--user-data-dir=${workDir}`, 'about:blank',
  ];
  const proc = spawnTracked(bin, flags, { PATH: process.env.PATH, HOME: workDir, LANG: 'C.UTF-8', TZ: 'UTC' });
  let cdp = null;
  try {
    let ver = null;
    for (let i = 0; i < 400 && proc.exitCode === null; i++) {
      try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch {}
      await sleep(25);
    }
    if (!ver) throw new Error(`Chrome failed: ${proc.err}`);
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      role: 'chromium_ref', binary: bin, realpath: realpathSync(bin), sha256: sha256File(bin),
      pid: proc.pid, version: ver.Browser, cdp,
      stop: async () => { if (cdp) cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

const FIXTURES = {
  '/canvas.html': `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'NotoTestSans'; src: url('/fonts/NotoSans-Regular.ttf'); }
body { margin: 0; background: #ffffff; }
</style></head><body><canvas id="c" width="64" height="64"></canvas></body></html>`,

  '/page_paint.html': `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'NotoTestSans'; src: url('/fonts/NotoSans-Regular.ttf'); }
* { box-sizing: border-box; }
body { margin: 0; padding: 0; background: #ffffff; font-family: 'NotoTestSans', sans-serif; font-size: 16px; line-height: 24px; color: #111827; }
#hdr { width: 320px; height: 48px; background: #2563eb; color: #ffffff; padding: 12px 16px; }
#card { width: 320px; padding: 16px; background: #f8fafc; }
#cv { display: block; width: 40px; height: 40px; margin-bottom: 12px; }
#buy { display: block; width: 120px; height: 36px; border: 0; padding: 0; background: #dc2626; color: #ffffff; font-family: 'NotoTestSans'; font-size: 14px; }
</style></head><body>
<div id="hdr">Marrow Paint</div>
<div id="card">
  <canvas id="cv" width="40" height="40"></canvas>
  <button id="buy">Buy</button>
</div>
<script>
window.__clicks = 0;
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
ctx.fillStyle = '#0f172a';
ctx.fillRect(0, 0, 40, 40);
ctx.fillStyle = '#22c55e';
ctx.fillRect(8, 8, 24, 24);
document.getElementById('buy').addEventListener('click', () => {
  window.__clicks++;
  const btn = document.getElementById('buy');
  btn.style.backgroundColor = '#16a34a';
  btn.textContent = 'Done';
});
</script></body></html>`,
  '/link_space_paint.html': `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'NotoTestSans'; src: url('/fonts/NotoSans-Regular.ttf'); }
body { margin: 0; padding: 12px; background: #ffffff; font-family: 'NotoTestSans', sans-serif; font-size: 20px; line-height: 28px; }
</style></head><body>
  <div><a id="lnk-u" href="https://example.com">LinkText</a></div>
  <div><a id="lnk-n" href="https://example.com" style="text-decoration:none">LinkText</a></div>
  <div id="sp-row"><span id="sp-h">here</span> tail</div>
</body></html>`,
};

function startFixtureServer() {
  const sansBuf = readFileSync(resolve(fontsDir, 'NotoSans-Regular.ttf'));
  return new Promise(resolveSrv => {
    const srv = createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/fonts/NotoSans-Regular.ttf') {
        res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'no-store' });
        res.end(sansBuf);
        return;
      }
      if (FIXTURES[u.pathname]) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FIXTURES[u.pathname]);
        return;
      }
      res.writeHead(404); res.end('not found');
    });
    srv.listen(0, '127.0.0.1', () => resolveSrv({ srv, baseUrl: `http://127.0.0.1:${srv.address().port}` }));
  });
}

async function openTab(cdp, url, vw = 320, vh = 240) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 1, mobile: false }, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  for (let i = 0; i < 200; i++) {
    const r = await cdp.send('Runtime.evaluate', { expression: 'JSON.stringify({rs:document.readyState,href:location.href})', returnByValue: true }, sessionId);
    try {
      const p = JSON.parse(r.result?.value || '{}');
      if (p.rs === 'complete' && p.href && p.href !== 'about:blank') break;
    } catch {}
    await sleep(15);
  }
  return { browserContextId, targetId, sessionId };
}

async function evalJs(cdp, sessionId, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(`JS exception: ${JSON.stringify(r.exceptionDetails)}`);
  return r.result ? r.result.value : undefined;
}

const CASES = [
  {
    id: 'p7_canvas_3x3_exact_pixels',
    page: '/canvas.html',
    expr: `(() => {
      const c = document.createElement('canvas'); c.width = 3; c.height = 3;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(1, 1, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 3, 3).data);
    })()`,
    compare: (m, c) => JSON.stringify(m) === JSON.stringify(c) && m[16] === 255 && m[17] === 0 && m[18] === 0 && m[19] === 255 && m[0] === 0 && m[3] === 0,
  },
  {
    id: 'canvas_compositing_alpha_put_get',
    page: '/canvas.html',
    expr: `(() => {
      const c = document.createElement('canvas'); c.width = 8; c.height = 4;
      const ctx = c.getContext('2d');
      // (0,0): opaque blue + 50% red source-over
      ctx.fillStyle = 'rgb(0,0,255)'; ctx.fillRect(0, 0, 2, 2);
      ctx.fillStyle = 'rgba(255,0,0,0.5)'; ctx.fillRect(0, 0, 2, 2);
      // (2,0): destination-out punches transparent hole
      ctx.fillStyle = 'rgb(0,255,0)'; ctx.fillRect(2, 0, 2, 2);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgb(0,0,0)'; ctx.fillRect(2, 0, 1, 1);
      // (4,0): copy replaces opaque green with semi-transparent red
      ctx.globalCompositeOperation = 'copy';
      ctx.fillStyle = 'rgba(200,10,20,0.5)'; ctx.fillRect(4, 0, 2, 2);
      // (6,0): putImageData direct raw write
      ctx.globalCompositeOperation = 'source-over';
      const id = new ImageData(new Uint8ClampedArray([11,22,33,255, 44,55,66,255]), 2, 1);
      ctx.putImageData(id, 6, 0);
      const p0 = Array.from(ctx.getImageData(0, 0, 1, 1).data);
      const p2 = Array.from(ctx.getImageData(2, 0, 1, 1).data);
      const p3 = Array.from(ctx.getImageData(3, 0, 1, 1).data);
      const p4 = Array.from(ctx.getImageData(4, 0, 1, 1).data);
      const p6 = Array.from(ctx.getImageData(6, 0, 2, 1).data);
      return { p0, p2, p3, p4, p6 };
    })()`,
    compare: (m, c) => {
      const close = (a, b, tol) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);
      return close(m.p0, c.p0, 2) && JSON.stringify(m.p2) === '[0,0,0,0]' && JSON.stringify(m.p3) === JSON.stringify(c.p3)
        && close(m.p4, c.p4, 2) && JSON.stringify(m.p6) === JSON.stringify(c.p6);
    },
  },
  {
    id: 'canvas_winding_clip_save_restore_transforms',
    page: '/canvas.html',
    expr: `(() => {
      const c = document.createElement('canvas'); c.width = 20; c.height = 20;
      const ctx = c.getContext('2d');
      // Even-odd nested squares
      ctx.beginPath(); ctx.rect(2, 2, 16, 16); ctx.rect(6, 6, 8, 8);
      ctx.fillStyle = '#0000ff'; ctx.fill('evenodd');
      const eoBorder = Array.from(ctx.getImageData(4, 4, 1, 1).data);
      const eoHole = Array.from(ctx.getImageData(10, 10, 1, 1).data);
      // Save -> translate -> clip -> fill -> restore -> fill outside clip
      ctx.clearRect(0, 0, 20, 20);
      ctx.save();
      ctx.translate(2, 2);
      ctx.beginPath(); ctx.rect(0, 0, 6, 6); ctx.clip();
      ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 16, 16);
      ctx.restore();
      const insideClip = Array.from(ctx.getImageData(4, 4, 1, 1).data);
      const outsideClip = Array.from(ctx.getImageData(12, 12, 1, 1).data);
      ctx.fillStyle = '#00ff00'; ctx.fillRect(12, 12, 4, 4);
      const afterRestore = Array.from(ctx.getImageData(13, 13, 1, 1).data);
      return { eoBorder, eoHole, insideClip, outsideClip, afterRestore };
    })()`,
    compare: (m, c) => JSON.stringify(m) === JSON.stringify(c),
  },
  {
    id: 'canvas_offscreen_todataurl_and_invalid_guards',
    page: '/canvas.html',
    expr: `(async () => {
      // Invalid dimensions must throw cleanly without OOM
      let badZero = false, badHuge = false;
      try { new ImageData(0, 10); } catch (e) { badZero = true; }
      try { new ImageData(20000, 20000); } catch (e) { badHuge = true; }
      // HTMLCanvasElement.toDataURL real PNG export
      const c = document.createElement('canvas'); c.width = 4; c.height = 4;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#123456'; ctx.fillRect(1, 1, 2, 2);
      const dataUrl = c.toDataURL('image/png');
      // OffscreenCanvas + convertToBlob real PNG export
      const oc = new OffscreenCanvas(4, 4);
      const octx = oc.getContext('2d');
      octx.fillStyle = '#abcdef'; octx.fillRect(0, 0, 2, 2);
      const blob = await oc.convertToBlob({ type: 'image/png' });
      const ab = await blob.arrayBuffer();
      const bytes = Array.from(new Uint8Array(ab));
      return { badZero, badHuge, dataUrl, blobSize: bytes.length, pngSig: bytes.slice(0, 4) };
    })()`,
    compare: (m, c) => {
      if (!m.badZero || !m.badHuge || JSON.stringify(m.pngSig) !== '[137,80,78,71]') return false;
      const ma = decodePng(Buffer.from(m.dataUrl.split(',')[1], 'base64'));
      const ca = decodePng(Buffer.from(c.dataUrl.split(',')[1], 'base64'));
      const cmp = compareImages(ma, ca, 0);
      return cmp.sameSize && cmp.maxChannelError === 0 && cmp.changedPixels === 0;
    },
  },
  {
    id: 'canvas_gradients_strokes_curves_drawimage',
    page: '/canvas.html',
    expr: `(() => {
      const c = document.getElementById('c'); c.width = 96; c.height = 64;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, 96, 64);
      // Linear gradient top half
      const g = ctx.createLinearGradient(0, 0, 96, 0);
      g.addColorStop(0, '#ef4444');
      g.addColorStop(1, '#3b82f6');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 96, 24);
      // Quadratic Bézier stroke
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(8, 48); ctx.quadraticCurveTo(48, 26, 88, 48); ctx.stroke();
      // drawImage from 2x2 offscreen checkerboard (nearest)
      const s = new OffscreenCanvas(2, 2);
      const sctx = s.getContext('2d');
      sctx.fillStyle = '#22c55e'; sctx.fillRect(0, 0, 1, 1);
      sctx.fillStyle = '#facc15'; sctx.fillRect(1, 0, 1, 1);
      sctx.fillStyle = '#a855f7'; sctx.fillRect(0, 1, 1, 1);
      sctx.fillStyle = '#ec4899'; sctx.fillRect(1, 1, 1, 1);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(s, 72, 36, 16, 16);
      return c.toDataURL('image/png');
    })()`,
    compareImagesSpec: { chanTol: 20, maxChangedRatio: 0.08 },
  },
  {
    id: 'canvas_shaped_text_outlines_noto',
    page: '/canvas.html',
    expr: `(async () => {
      await document.fonts.load("24px 'NotoTestSans'");
      await document.fonts.ready;
      const c = document.getElementById('c'); c.width = 160; c.height = 48;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 160, 48);
      ctx.fillStyle = '#000000';
      ctx.font = "24px 'NotoTestSans'";
      ctx.fillText('Hello', 10, 34);
      const url = c.toDataURL('image/png');
      const d = ctx.getImageData(0, 0, 160, 48).data;
      let ink = 0, minX = 999, maxX = -1;
      for (let y = 0; y < 48; y++) for (let x = 0; x < 160; x++) {
        if (d[(y * 160 + x) * 4] < 128) { ink++; if (x < minX) minX = x; if (x > maxX) maxX = x; }
      }
      return { url, ink, minX, maxX };
    })()`,
    compareTextCanvas: true,
  },
  {
    id: 'page_paint_cdp_screenshot_and_verified_click',
    page: '/page_paint.html',
    customRun: async (cdp, sessionId, roleTag) => {
      await evalJs(cdp, sessionId, `(async () => { await document.fonts.load("16px 'NotoTestSans'"); await document.fonts.ready; })()`);
      const beforeShot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const beforeBuf = Buffer.from(beforeShot.data, 'base64');
      const beforeImg = decodePng(beforeBuf);
      // Query #buy button bounding rect & click it via real DOM/mouse interaction!
      const rect = await evalJs(cdp, sessionId, `(() => { const r = document.getElementById('buy').getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2, w: r.width, h: r.height }; })()`);
      await evalJs(cdp, sessionId, `(() => { const el = document.elementFromPoint(${rect.x}, ${rect.y}); if (el) el.click(); return window.__clicks; })()`);
      const clicks = await evalJs(cdp, sessionId, `window.__clicks`);
      const afterShot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const afterBuf = Buffer.from(afterShot.data, 'base64');
      const afterImg = decodePng(afterBuf);
      const pxAt = (img, x, y) => {
        const ix = Math.round(x), iy = Math.round(y);
        const o = (iy * img.width + ix) * 4;
        return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2], img.rgba[o + 3]];
      };
      return {
        roleTag,
        clicks,
        rect,
        beforeImg,
        afterImg,
        // Probe exact key regions: header (#2563eb), embedded canvas green center (#22c55e), button before (#dc2626) -> after (#16a34a)
        hdrPx: pxAt(beforeImg, 250, 24),
        cvGreenPx: pxAt(beforeImg, 16 + 20, 48 + 16 + 20),
        btnBeforePx: pxAt(beforeImg, rect.x + 35, rect.y),
        btnAfterPx: pxAt(afterImg, rect.x + 35, rect.y),
      };
    },
  },
  {
    id: 'page_paint_link_underline_and_inline_space',
    page: '/link_space_paint.html',
    customLinkSpace: async (cdp, sessionId) => {
      await evalJs(cdp, sessionId, `(async () => { await document.fonts.load("20px 'NotoTestSans'"); await document.fonts.ready; })()`);
      const geo = await evalJs(cdp, sessionId, `(() => {
        const ru = document.getElementById('lnk-u').getBoundingClientRect();
        const rn = document.getElementById('lnk-n').getBoundingClientRect();
        const rh = document.getElementById('sp-h').getBoundingClientRect();
        const rg = document.createRange();
        const tn = document.getElementById('sp-row').childNodes[1];
        rg.setStart(tn, 1); rg.setEnd(tn, 5);
        const rt = rg.getBoundingClientRect();
        return {
          u: { l: ru.left, t: ru.top, w: ru.width, h: ru.height },
          n: { l: rn.left, t: rn.top, w: rn.width, h: rn.height },
          h: { l: rh.left, r: rh.right, t: rh.top, h: rh.height },
          t: { l: rt.left, r: rt.right, t: rt.top, h: rt.height },
        };
      })()`);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const img = decodePng(Buffer.from(shot.data, 'base64'));
      const countBlue = (x0, y0, x1, y1) => {
        let cnt = 0;
        for (let y = Math.max(0, Math.floor(y0)); y < Math.min(img.height, Math.ceil(y1)); y++) {
          for (let x = Math.max(0, Math.floor(x0)); x < Math.min(img.width, Math.ceil(x1)); x++) {
            const o = (y * img.width + x) * 4;
            if (img.rgba[o + 2] > 180 && img.rgba[o] < 80 && img.rgba[o + 1] < 80) cnt++;
          }
        }
        return cnt;
      };
      // Count blue pixels in upper glyph band vs bottom underline band (last 5px of line box)
      const uGlyphBlue = countBlue(geo.u.l, geo.u.t, geo.u.l + geo.u.w, geo.u.t + geo.u.h - 5);
      const uUnderBlue = countBlue(geo.u.l, geo.u.t + geo.u.h - 5, geo.u.l + geo.u.w, geo.u.t + geo.u.h + 2);
      const nGlyphBlue = countBlue(geo.n.l, geo.n.t, geo.n.l + geo.n.w, geo.n.t + geo.n.h - 5);
      const nUnderBlue = countBlue(geo.n.l, geo.n.t + geo.n.h - 5, geo.n.l + geo.n.w, geo.n.t + geo.n.h + 2);
      // Verify at least 2 blank white columns between "here" and "tail"
      let gapBlankCols = 0;
      const gx0 = Math.floor(geo.h.r);
      const gx1 = Math.ceil(geo.t.l);
      for (let x = gx0; x < gx1; x++) {
        let ink = 0;
        for (let y = Math.floor(geo.h.t); y < Math.ceil(geo.h.t + geo.h.h); y++) {
          const o = (y * img.width + x) * 4;
          if (img.rgba[o] < 240 || img.rgba[o + 1] < 240 || img.rgba[o + 2] < 240) ink++;
        }
        if (ink === 0) gapBlankCols++;
      }
      return { uGlyphBlue, uUnderBlue, nGlyphBlue, nUnderBlue, gapBlankCols, gapPx: Math.round((geo.t.l - geo.h.r) * 10) / 10 };
    },
  },
];

const { srv, baseUrl } = await startFixtureServer();
mkdirSync(diffDir, { recursive: true });
let marrow = null, chrome = null;
try {
  marrow = await launchMarrow(marrowdBin);
  chrome = await launchChrome(chromiumBin);

  const runCases = onlyCase ? CASES.filter(c => c.id === onlyCase) : CASES;
  const results = [];
  let passed = 0, failed = 0;

  for (const tc of runCases) {
    const url = `${baseUrl}${tc.page}`;
    const mt = await openTab(marrow.cdp, url, 320, 240);
    const ct = await openTab(chrome.cdp, url, 320, 240);
    let ok = false, detail = {}, err = null;
    try {
      if (tc.customLinkSpace) {
        const mVal = await tc.customLinkSpace(marrow.cdp, mt.sessionId);
        const cVal = await tc.customLinkSpace(chrome.cdp, ct.sessionId);
        ok = mVal.uGlyphBlue > 40 && cVal.uGlyphBlue > 40
          && mVal.uUnderBlue >= 30 && cVal.uUnderBlue >= 30
          && mVal.nGlyphBlue > 40 && cVal.nGlyphBlue > 40
          && mVal.nUnderBlue === 0 && cVal.nUnderBlue === 0
          && mVal.gapBlankCols >= 2 && cVal.gapBlankCols >= 2
          && Math.abs(mVal.gapPx - cVal.gapPx) <= 1.5;
        detail = { marrow: mVal, chromium: cVal };
      } else if (tc.customRun) {
        const mRes = await tc.customRun(marrow.cdp, mt.sessionId, 'marrow');
        const cRes = await tc.customRun(chrome.cdp, ct.sessionId, 'chrome');
        const diffBefore = compareImages(mRes.beforeImg, cRes.beforeImg, 24, join(diffDir, `${tc.id}_before_diff.png`));
        const diffAfter = compareImages(mRes.afterImg, cRes.afterImg, 24, join(diffDir, `${tc.id}_after_diff.png`));
        const eqPx = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 2);
        ok = mRes.clicks === 1 && cRes.clicks === 1
          && eqPx(mRes.hdrPx, [37, 99, 235, 255]) && eqPx(cRes.hdrPx, [37, 99, 235, 255])
          && eqPx(mRes.cvGreenPx, [34, 197, 94, 255]) && eqPx(cRes.cvGreenPx, [34, 197, 94, 255])
          && eqPx(mRes.btnBeforePx, [220, 38, 38, 255]) && eqPx(cRes.btnBeforePx, [220, 38, 38, 255])
          && eqPx(mRes.btnAfterPx, [22, 163, 74, 255]) && eqPx(cRes.btnAfterPx, [22, 163, 74, 255])
          && diffBefore.sameSize && diffBefore.changedRatio <= 0.08
          && diffAfter.sameSize && diffAfter.changedRatio <= 0.08;
        detail = {
          clicks: { marrow: mRes.clicks, chromium: cRes.clicks },
          hdrPx: { marrow: mRes.hdrPx, chromium: cRes.hdrPx },
          cvGreenPx: { marrow: mRes.cvGreenPx, chromium: cRes.cvGreenPx },
          btnBeforePx: { marrow: mRes.btnBeforePx, chromium: cRes.btnBeforePx },
          btnAfterPx: { marrow: mRes.btnAfterPx, chromium: cRes.btnAfterPx },
          diffBefore, diffAfter,
        };
      } else if (tc.compareImagesSpec) {
        const mUrl = await evalJs(marrow.cdp, mt.sessionId, tc.expr);
        const cUrl = await evalJs(chrome.cdp, ct.sessionId, tc.expr);
        const mImg = decodePng(Buffer.from(mUrl.split(',')[1], 'base64'));
        const cImg = decodePng(Buffer.from(cUrl.split(',')[1], 'base64'));
        const cmp = compareImages(mImg, cImg, tc.compareImagesSpec.chanTol, join(diffDir, `${tc.id}_diff.png`));
        ok = cmp.sameSize && cmp.changedRatio <= tc.compareImagesSpec.maxChangedRatio;
        detail = cmp;
      } else if (tc.compareTextCanvas) {
        const mVal = await evalJs(marrow.cdp, mt.sessionId, tc.expr);
        const cVal = await evalJs(chrome.cdp, ct.sessionId, tc.expr);
        const mImg = decodePng(Buffer.from(mVal.url.split(',')[1], 'base64'));
        const cImg = decodePng(Buffer.from(cVal.url.split(',')[1], 'base64'));
        const cmp = compareImages(mImg, cImg, 40, join(diffDir, `${tc.id}_diff.png`));
        ok = mVal.ink > 100 && cVal.ink > 100
          && Math.abs(mVal.minX - cVal.minX) <= 2 && Math.abs(mVal.maxX - cVal.maxX) <= 3
          && cmp.sameSize && cmp.changedRatio <= 0.12;
        detail = { marrow: { ink: mVal.ink, minX: mVal.minX, maxX: mVal.maxX }, chromium: { ink: cVal.ink, minX: cVal.minX, maxX: cVal.maxX }, diff: cmp };
      } else {
        const mVal = await evalJs(marrow.cdp, mt.sessionId, tc.expr);
        const cVal = await evalJs(chrome.cdp, ct.sessionId, tc.expr);
        ok = tc.compare(mVal, cVal);
        detail = { marrow: mVal, chromium: cVal };
      }
    } catch (e) {
      err = String(e.message || e);
    }
    await marrow.cdp.send('Target.disposeBrowserContext', { browserContextId: mt.browserContextId }).catch(() => {});
    await chrome.cdp.send('Target.disposeBrowserContext', { browserContextId: ct.browserContextId }).catch(() => {});
    if (ok) passed++; else failed++;
    results.push({ id: tc.id, pass: ok, detail, error: err });
    console.log(`${ok ? 'MATCH' : 'FAIL '} ${tc.id}`);
    if (!ok) {
      console.log('  detail:', JSON.stringify(detail));
      if (err) console.log('  error :', err);
    }
  }

  const report = {
    suite: 'marrow_raster_parity',
    timestamp: new Date().toISOString(),
    platform: `${process.platform}/${process.arch}`,
    diffDir,
    candidate: { role: marrow.role, binary: marrow.binary, realpath: marrow.realpath, sha256: marrow.sha256, pid: marrow.pid, version: marrow.version },
    reference: { role: chrome.role, binary: chrome.binary, realpath: chrome.realpath, sha256: chrome.sha256, pid: chrome.pid, version: chrome.version },
    passed, failed, total: runCases.length,
    cases: results,
  };
  if (outPath) {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(resolve(outPath), JSON.stringify(report, null, 2));
  }
  console.log(`\nRASTER PARITY SUMMARY: ${passed}/${runCases.length} MATCH, ${failed} FAILED`);
  if (failed > 0) process.exitCode = 1;
} finally {
  if (marrow) await marrow.stop();
  if (chrome) await chrome.stop();
  srv.close();
}
