#!/usr/bin/env node
// 60-Feature Real-Website Rendering Scoreboard + 4 Real-Site Side-by-Side Comparison
// (Marrow Tier 2 vs Pinned Chrome via CDP Page.captureScreenshot).
//
// Usage:
//   node tools/verify/render_scoreboard.mjs \
//     [--marrowd ./build/marrowd] \
//     [--marrow ./build/marrow] \
//     [--chromium "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"] \
//     [--fonts ~/.marrow-four-libs/fonts] \
//     [--only a01_link_stylesheet,lane:A,wave:1] \
//     [--diff-dir /tmp/scoreboard-diffs] \
//     [--sites] [--sites-only] [--sites-dir eval/render-scoreboard/baseline_sites] \
//     [--no-bench] \
//     [--out eval/render-scoreboard/baseline.json]

import http from 'node:http';
import { createServer } from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDir = resolve(__dirname, '../..');
const fixturesDir = resolve(__dirname, 'fixtures/scoreboard');

const argv = process.argv.slice(2);
const hasFlag = flag => argv.includes(flag);
const getArg = (flag, def = '') => {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};

const defaultChrome = process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/local/bin/chrome-headless-shell';

const marrowdBin = resolve(getArg('--marrowd', resolve(repoDir, 'build/marrowd')));
const marrowBin = resolve(getArg('--marrow', resolve(repoDir, 'build/marrow')));
const chromeBin = resolve(getArg('--chromium', process.env.CHROMIUM || defaultChrome));
const fontsDir = resolve(getArg('--fonts', process.env.MARROW_FONTS_DIR || join(homedir(), '.marrow-four-libs/fonts')));
const outPath = getArg('--out', '');
const diffDir = getArg('--diff-dir', '');
const onlySpec = getArg('--only', '');
const runSites = hasFlag('--sites') || hasFlag('--sites-only');
const sitesOnly = hasFlag('--sites-only');
const sitesDir = resolve(getArg('--sites-dir', resolve(repoDir, 'eval/render-scoreboard/baseline_sites')));
const runBench = !hasFlag('--no-bench') && !sitesOnly && !onlySpec;

const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));

const VP_W = 400;
const VP_H = 300;
const CHAN_TOL = 16;
const PASS_MAX_DIFF_PCT = 10.0;

const USER_HOME_RX = new RegExp('^/' + 'Users/[^/]+');
const LINUX_HOME_RX = new RegExp('^/' + 'home/[^/]+');

function portablePath(p) {
  if (!p) return '';
  const abs = resolve(p);
  const rel = relative(repoDir, abs);
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return rel.split(sep).join('/');
  return abs.replace(USER_HOME_RX, '$HOME').replace(LINUX_HOME_RX, '$HOME');
}

function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  const v = s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
  return Number(v.toFixed(2));
}

// ---- Pure Node PNG Decoder & Encoder (RFC 2083) ----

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
    } else if (type === 'IEND') {
      break;
    }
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
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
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

function comparePngBuffers(marrowBuf, chromeBuf, diffOut = '') {
  const a = decodePng(marrowBuf);
  const b = decodePng(chromeBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      same_size: false,
      marrow_size: [a.width, a.height],
      chrome_size: [b.width, b.height],
      diff_pixels: b.width * b.height,
      total_pixels: b.width * b.height,
      diff_pct: 100.0,
      max_channel_err: 255,
      pass: false,
    };
  }
  const total = a.width * a.height;
  let diffPixels = 0;
  let maxErr = 0;
  const diffRgba = diffOut ? new Uint8Array(total * 4) : null;
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const me = Math.max(
      Math.abs(a.rgba[i] - b.rgba[i]),
      Math.abs(a.rgba[i + 1] - b.rgba[i + 1]),
      Math.abs(a.rgba[i + 2] - b.rgba[i + 2]),
      Math.abs(a.rgba[i + 3] - b.rgba[i + 3]),
    );
    if (me > maxErr) maxErr = me;
    if (me > CHAN_TOL) {
      diffPixels++;
      if (diffRgba) {
        diffRgba[i] = 255; diffRgba[i + 1] = 0; diffRgba[i + 2] = 128; diffRgba[i + 3] = 255;
      }
    } else if (diffRgba) {
      const lum = Math.round((a.rgba[i] * 0.299 + a.rgba[i + 1] * 0.587 + a.rgba[i + 2] * 0.114) * 0.35);
      diffRgba[i] = lum; diffRgba[i + 1] = lum; diffRgba[i + 2] = lum; diffRgba[i + 3] = 255;
    }
  }
  if (diffOut && diffRgba) {
    mkdirSync(dirname(diffOut), { recursive: true });
    writeFileSync(diffOut, encodePngRgba(a.width, a.height, diffRgba));
  }
  const diffPct = Number(((diffPixels / total) * 100).toFixed(2));
  return {
    same_size: true,
    width: a.width,
    height: a.height,
    diff_pixels: diffPixels,
    total_pixels: total,
    diff_pct: diffPct,
    max_channel_err: maxErr,
    pass: diffPct <= PASS_MAX_DIFF_PCT,
  };
}

// ---- Shared Assets & 60 Honest High-Contrast Feature Pages ----

const PNG_BYTES = readFileSync(join(fixturesDir, 'test.png'));
const WIDE_PNG_BYTES = readFileSync(join(fixturesDir, 'wide_2x1.png'));
const JPG_BYTES = readFileSync(join(fixturesDir, 'test.jpg'));
const WEBP_BYTES = readFileSync(join(fixturesDir, 'test.webp'));
const GIF_BYTES = readFileSync(join(fixturesDir, 'test.gif'));
const SVG_BYTES = readFileSync(join(fixturesDir, 'test.svg'));
const VAR_TTF_BYTES = readFileSync(join(fixturesDir, 'var_bar.ttf'));
const BLOCKY_WOFF2_BYTES = readFileSync(join(fixturesDir, 'blocky.woff2'));
const PNG_DATA_URI = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

const NOTO_FILES = {
  'NotoSans-Regular.ttf': join(fontsDir, 'NotoSans-Regular.ttf'),
  'NotoSans-Bold.ttf': join(fontsDir, 'NotoSans-Bold.ttf'),
  'NotoSansMono-Regular.ttf': join(fontsDir, 'NotoSansMono-Regular.ttf'),
};
const NOTO_CACHE = {};
for (const [k, fp] of Object.entries(NOTO_FILES)) {
  if (existsSync(fp)) NOTO_CACHE[k] = readFileSync(fp);
}
const REQUIRED_NOTO = ['NotoSans-Regular.ttf', 'NotoSans-Bold.ttf'];
const missingNoto = REQUIRED_NOTO.filter(k => !NOTO_CACHE[k]);
if (missingNoto.length > 0) {
  console.error(
    `ERROR: Missing required Noto font(s) in ${fontsDir}: ${missingNoto.join(', ')}\n` +
    `Pass --fonts <dir> or set MARROW_FONTS_DIR (e.g. ~/.marrow-four-libs/fonts).`
  );
  process.exit(2);
}

const NOTO_FACE_CSS = `
@font-face { font-family: 'ScoreSans'; src: url('/fonts/NotoSans-Regular.ttf') format('truetype'); font-weight: 400; font-style: normal; }
@font-face { font-family: 'ScoreSans'; src: url('/fonts/NotoSans-Bold.ttf') format('truetype'); font-weight: 700; font-style: normal; }
`;

const STATIC_ASSETS = {
  '/assets/test.png': { type: 'image/png', body: PNG_BYTES },
  '/assets/wide_2x1.png': { type: 'image/png', body: WIDE_PNG_BYTES },
  '/assets/test.jpg': { type: 'image/jpeg', body: JPG_BYTES },
  '/assets/test.webp': { type: 'image/webp', body: WEBP_BYTES },
  '/assets/test.gif': { type: 'image/gif', body: GIF_BYTES },
  '/assets/test.svg': { type: 'image/svg+xml', body: SVG_BYTES },
  '/assets/var_bar.ttf': { type: 'font/ttf', body: VAR_TTF_BYTES },
  '/assets/blocky.woff2': { type: 'font/woff2', body: BLOCKY_WOFF2_BYTES },
  '/assets/a01.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`html, body { margin: 0; padding: 0; }
.hero { width: 400px; height: 180px; background: #1d4ed8; }
.bar { width: 400px; height: 120px; background: #f59e0b; }`),
  },
  '/assets/a02_first.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`.top { background: #16a34a; } .bot { background: #dc2626; }`),
  },
  '/assets/a02_second.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`.top { background: #2563eb; }`),
  },
  '/assets/a03.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`html, body { margin: 0; padding: 0; }
.a { width: 400px; height: 160px; background: #0f766e; }
.b { width: 400px; height: 140px; background: #eab308; }`),
  },
  '/assets/a04_outer.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`@import "./a04_inner.css";
html, body { margin: 0; padding: 0; }
.top { width: 400px; height: 150px; background: #7c3aed; }`),
  },
  '/assets/a04_inner.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`.bot { width: 400px; height: 150px; background: #ea580c; }`),
  },
  '/assets/a05.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`.box { background: #059669; }`),
  },
  '/assets/a06_screen.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`.box { background: #1d4ed8; }`),
  },
  '/assets/a06_print.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`.box { background: #dc2626; }`),
  },
  '/assets/a06_wide.css': {
    type: 'text/css; charset=utf-8',
    body: Buffer.from(`.box { background: #dc2626; }`),
  },
  '/assets/g01_child.html': {
    type: 'text/html; charset=utf-8',
    body: Buffer.from(`<!doctype html><html><head><style>
      html, body { margin: 0; padding: 0; }
      .t { width: 100%; height: 120px; background: #16a34a; }
      .b { width: 100%; height: 120px; background: #f59e0b; }
    </style></head><body><div class="t"></div><div class="b"></div></body></html>`),
  },
};

const doc = (head, body) => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;
const baseReset = `html { margin: 0; padding: 0; width: 400px; height: 300px; background: #ffffff; overflow: hidden; } body { margin: 0; padding: 0; background: #ffffff; }`;

const CASES = [
  // ---- Wave 1 — Lane A: CSS loading (6) ----
  {
    id: 'a01_link_stylesheet', wave: 1, lane: 'A',
    html: doc(`<link rel="stylesheet" href="/assets/a01.css">`, `<div class="hero"></div><div class="bar"></div>`),
  },
  {
    id: 'a02_link_cascade_order', wave: 1, lane: 'A',
    html: doc(`
      <style>${baseReset} .top, .bot { width: 400px; height: 150px; background: #dc2626; }</style>
      <link rel="stylesheet" href="/assets/a02_first.css">
      <link rel="stylesheet" href="/assets/a02_second.css">
      <style>.bot { background: #16a34a; }</style>`,
      `<div class="top"></div><div class="bot"></div>`),
  },
  {
    id: 'a03_at_import', wave: 1, lane: 'A',
    html: doc(`<style>@import url("/assets/a03.css");</style>`, `<div class="a"></div><div class="b"></div>`),
  },
  {
    id: 'a04_at_import_nested', wave: 1, lane: 'A',
    html: doc(`<link rel="stylesheet" href="/assets/a04_outer.css">`, `<div class="top"></div><div class="bot"></div>`),
  },
  {
    id: 'a05_media_match', wave: 1, lane: 'A',
    html: doc(`
      <style>${baseReset} .box { width: 400px; height: 300px; background: #dc2626; }</style>
      <link rel="stylesheet" media="(min-width: 300px) and (max-width: 500px)" href="/assets/a05.css">`,
      `<div class="box"></div>`),
  },
  {
    id: 'a06_media_nomatch', wave: 1, lane: 'A',
    html: doc(`
      <style>${baseReset} .box { width: 400px; height: 300px; background: #facc15; }</style>
      <link rel="stylesheet" media="screen" href="/assets/a06_screen.css">
      <link rel="stylesheet" media="print" href="/assets/a06_print.css">
      <link rel="stylesheet" media="(min-width: 900px)" href="/assets/a06_wide.css">`,
      `<div class="box"></div>`),
  },

  // ---- Wave 1 — Lane B: CSS values (10) ----
  {
    id: 'b01_css_var_basic', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      :root { --bg: #1d4ed8; --accent: #f59e0b; --w: 360px; --h: 90px; }
      .a { width: var(--w); height: var(--h); background: var(--bg); margin: 10px 20px; }
      .scope { --bg: #16a34a; }
      .b { width: var(--w); height: var(--h); background: var(--bg); margin: 10px 20px; }
      .c { width: var(--w); height: var(--h); background: var(--accent); margin: 10px 20px; }
    </style>`, `<div class="a"></div><div class="scope"><div class="b"></div></div><div class="c"></div>`),
  },
  {
    id: 'b02_css_var_fallback', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .a { width: var(--missing-w, 360px); height: var(--missing-h, 130px); background: var(--missing-c, #7c3aed); margin: 10px 20px; }
      .b { width: var(--x, var(--y, 360px)); height: 130px; background: var(--c1, var(--c2, #059669)); margin: 10px 20px; }
    </style>`, `<div class="a"></div><div class="b"></div>`),
  },
  {
    id: 'b03_css_nesting', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .card {
        width: 400px; height: 300px; background: #e2e8f0;
        & .header { width: 400px; height: 100px; background: #1e3a8a; }
        .body {
          width: 320px; height: 140px; margin: 25px auto; background: #10b981;
          &.active { background: #f97316; }
        }
      }
    </style>`, `<div class="card"><div class="header"></div><div class="body active"></div></div>`),
  },
  {
    id: 'b04_at_layer', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      @layer base, theme, override;
      @layer override { .top { background: #16a34a; } .bot { background: #dc2626; } }
      @layer theme { #t1.top { background: #dc2626; } }
      @layer base { .top, .bot { width: 400px; height: 150px; background: #94a3b8; } }
      .bot { background: #2563eb; }
    </style>`, `<div id="t1" class="top"></div><div id="t2" class="bot"></div>`),
  },
  {
    id: 'b05_at_container', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .narrow { container-type: inline-size; width: 160px; margin: 15px 20px; }
      .wide { container-type: inline-size; width: 360px; margin: 15px 20px; }
      .box { width: 100%; height: 120px; background: #dc2626; }
      @container (min-width: 250px) { .box { background: #16a34a; } }
      @container (max-width: 200px) { .box { background: #2563eb; } }
    </style>`, `<div class="narrow"><div class="box"></div></div><div class="wide"><div class="box"></div></div>`),
  },
  {
    id: 'b06_oklch', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .g { display: flex; flex-wrap: wrap; width: 400px; height: 300px; background: #0f172a; }
      .c { width: 200px; height: 150px; }
      .c1 { background: oklch(62% 0.21 255); }
      .c2 { background: oklch(70% 0.19 145); }
      .c3 { background: oklch(65% 0.22 30); }
      .c4 { background: oklch(82% 0.17 95 / 0.8); }
    </style>`, `<div class="g"><div class="c c1"></div><div class="c c2"></div><div class="c c3"></div><div class="c c4"></div></div>`),
  },
  {
    id: 'b07_color_mix', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .g { display: flex; flex-wrap: wrap; width: 400px; height: 300px; background: #ffffff; }
      .c { width: 200px; height: 150px; }
      .c1 { background: color-mix(in srgb, #ff0000 50%, #0000ff); }
      .c2 { background: color-mix(in oklch, #2563eb 60%, #facc15); }
      .c3 { background: color-mix(in srgb, #16a34a 75%, white); }
      .c4 { background: color-mix(in srgb, #dc2626, transparent 50%); }
    </style>`, `<div class="g"><div class="c c1"></div><div class="c c2"></div><div class="c c3"></div><div class="c c4"></div></div>`),
  },
  {
    id: 'b08_light_dark', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .l { color-scheme: light; width: 400px; height: 150px; background: light-dark(#dbeafe, #1e3a8a); padding: 25px; box-sizing: border-box; }
      .d { color-scheme: dark; width: 400px; height: 150px; background: light-dark(#fee2e2, #7f1d1d); padding: 25px; box-sizing: border-box; }
      .li { width: 350px; height: 100px; background: light-dark(#1d4ed8, #93c5fd); }
      .di { width: 350px; height: 100px; background: light-dark(#dc2626, #fca5a5); }
    </style>`, `<div class="l"><div class="li"></div></div><div class="d"><div class="di"></div></div>`),
  },
  {
    id: 'b09_clamp', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .r { height: 80px; margin: 15px 0; }
      .a { width: clamp(120px, 10vw, 300px); background: #2563eb; }
      .b { width: clamp(100px, 60vw, 350px); background: #16a34a; }
      .c { width: clamp(100px, 95vw, 320px); background: #ea580c; }
    </style>`, `<div class="r a"></div><div class="r b"></div><div class="r c"></div>`),
  },
  {
    id: 'b10_min_max', wave: 1, lane: 'B',
    html: doc(`<style>
      ${baseReset}
      .r { height: 80px; margin: 15px 0; }
      .a { width: min(200px, 80vw); background: #7c3aed; }
      .b { width: max(280px, 40vw); background: #0891b2; }
      .c { width: min(max(140px, 25%), 300px); background: #ca8a04; }
    </style>`, `<div class="r a"></div><div class="r b"></div><div class="r c"></div>`),
  },

  // ---- Wave 1 — Lane C: Images (9) ----
  {
    id: 'c01_img_png', wave: 1, lane: 'C',
    html: doc(`<style>${baseReset} img { display: block; margin: 60px auto; }</style>`,
      `<img src="/assets/test.png" width="240" height="180" alt="">`),
  },
  {
    id: 'c02_img_jpeg', wave: 1, lane: 'C',
    html: doc(`<style>${baseReset} img { display: block; margin: 60px auto; }</style>`,
      `<img src="/assets/test.jpg" width="240" height="180" alt="">`),
  },
  {
    id: 'c03_img_webp', wave: 1, lane: 'C',
    html: doc(`<style>${baseReset} img { display: block; margin: 60px auto; }</style>`,
      `<img src="/assets/test.webp" width="240" height="180" alt="">`),
  },
  {
    id: 'c04_img_gif', wave: 1, lane: 'C',
    html: doc(`<style>${baseReset} img { display: block; margin: 60px auto; }</style>`,
      `<img src="/assets/test.gif" width="240" height="180" alt="">`),
  },
  {
    id: 'c05_img_data_uri', wave: 1, lane: 'C',
    html: doc(`<style>${baseReset} img { display: block; margin: 60px auto; }</style>`,
      `<img src="${PNG_DATA_URI}" width="240" height="180" alt="">`),
  },
  {
    id: 'c06_img_svg_file', wave: 1, lane: 'C',
    html: doc(`<style>${baseReset} img { display: block; margin: 60px auto; }</style>`,
      `<img src="/assets/test.svg" width="240" height="180" alt="">`),
  },
  {
    id: 'c07_inline_svg', wave: 1, lane: 'C',
    html: doc(`<style>${baseReset} svg { display: block; margin: 40px auto; }</style>`,
      `<svg width="280" height="220" viewBox="0 0 240 180">
        <rect x="0" y="0" width="120" height="90" fill="#dc2626"/>
        <rect x="120" y="0" width="120" height="90" fill="#2563eb"/>
        <rect x="0" y="90" width="120" height="90" fill="#16a34a"/>
        <rect x="120" y="90" width="120" height="90" fill="#eab308"/>
        <circle cx="120" cy="90" r="46" fill="#0f172a"/>
        <polygon points="120,56 154,90 120,124 86,90" fill="#f8fafc"/>
      </svg>`),
  },
  {
    id: 'c08_background_image', wave: 1, lane: 'C',
    html: doc(`<style>
      ${baseReset}
      .bg { width: 320px; height: 240px; margin: 30px auto; background-image: url('/assets/test.png'); background-size: cover; background-repeat: no-repeat; }
    </style>`, `<div class="bg"></div>`),
  },
  {
    id: 'c09_img_intrinsic_aspect', wave: 1, lane: 'C',
    html: doc(`<style>
      ${baseReset}
      img { display: block; width: 320px; height: auto; }
      .below { width: 320px; height: 110px; background: #1d4ed8; }
    </style>`, `<img src="/assets/wide_2x1.png" alt=""><div class="below"></div>`),
  },

  // ---- Wave 1 — Lane D: Layout (9) ----
  {
    id: 'd01_float_left_right', wave: 1, lane: 'D',
    html: doc(`<style>
      ${baseReset}
      .fl1 { float: left; width: 140px; height: 160px; background: #2563eb; }
      .fr1 { float: right; width: 140px; height: 160px; background: #dc2626; }
      .fl2 { float: left; width: 100px; height: 120px; background: #16a34a; }
    </style>`, `<div class="fl1"></div><div class="fr1"></div><div class="fl2"></div>`),
  },
  {
    id: 'd02_clear_both', wave: 1, lane: 'D',
    html: doc(`<style>
      ${baseReset}
      .fl { float: left; width: 180px; height: 110px; background: #2563eb; }
      .fr { float: right; width: 180px; height: 170px; background: #f59e0b; }
      .cl { clear: both; width: 400px; height: 110px; background: #16a34a; }
    </style>`, `<div class="fl"></div><div class="fr"></div><div class="cl"></div>`),
  },
  {
    id: 'd03_table_col_widths', wave: 1, lane: 'D',
    html: doc(`<style>
      ${baseReset}
      table { width: 400px; border-collapse: collapse; border-spacing: 0; table-layout: fixed; }
      td { padding: 0; }
    </style>`, `<table>
      <tr>
        <td style="width:50px; height:150px; background:#1d4ed8;"></td>
        <td style="width:300px; height:150px; background:#16a34a;"></td>
        <td style="width:50px; height:150px; background:#ea580c;"></td>
      </tr>
      <tr>
        <td colspan="2" style="height:150px; background:#7c3aed;"></td>
        <td style="height:150px; background:#eab308;"></td>
      </tr>
    </table>`),
  },
  {
    id: 'd04_table_bgcolor', wave: 1, lane: 'D',
    html: doc(`<style>${baseReset} table { border-collapse: collapse; }</style>`,
      `<table bgcolor="#1e3a8a" width="400" cellpadding="0" cellspacing="0">
        <tr bgcolor="#16a34a">
          <td width="200" height="150"></td>
          <td width="200" height="150" bgcolor="#ea580c"></td>
        </tr>
        <tr>
          <td height="150"></td>
          <td height="150" bgcolor="#facc15"></td>
        </tr>
      </table>`),
  },
  {
    id: 'd05_before_after', wave: 1, lane: 'D',
    html: doc(`<style>
      ${baseReset}
      .wrap { display: flex; width: 400px; height: 260px; padding: 20px; box-sizing: border-box; background: #e2e8f0; gap: 15px; }
      .wrap::before { content: ""; display: block; width: 110px; height: 220px; background: #1d4ed8; }
      .mid { width: 110px; height: 220px; background: #16a34a; }
      .wrap::after { content: ""; display: block; width: 110px; height: 220px; background: #dc2626; }
    </style>`, `<div class="wrap"><div class="mid"></div></div>`),
  },
  {
    id: 'd06_aspect_ratio', wave: 1, lane: 'D',
    html: doc(`<style>
      ${baseReset}
      .a { width: 320px; aspect-ratio: 2 / 1; background: #2563eb; }
      .b { height: 100px; aspect-ratio: 3 / 1; background: #ea580c; margin-top: 20px; }
    </style>`, `<div class="a"></div><div class="b"></div>`),
  },
  {
    id: 'd07_grid_areas', wave: 1, lane: 'D',
    html: doc(`<style>
      ${baseReset}
      .g {
        display: grid; width: 400px; height: 300px;
        grid-template-columns: 120px 1fr;
        grid-template-rows: 70px 1fr 60px;
        grid-template-areas: "hdr hdr" "nav main" "ftr ftr";
      }
      .hdr { grid-area: hdr; background: #1e3a8a; }
      .nav { grid-area: nav; background: #0f766e; }
      .main { grid-area: main; background: #f59e0b; }
      .ftr { grid-area: ftr; background: #7c3aed; }
    </style>`, `<div class="g"><div class="ftr"></div><div class="main"></div><div class="hdr"></div><div class="nav"></div></div>`),
  },
  {
    id: 'd08_multicol', wave: 1, lane: 'D',
    html: doc(`<style>
      ${baseReset}
      .mc { width: 380px; margin: 10px; column-count: 3; column-gap: 20px; column-rule: 4px solid #0f172a; }
      .it { height: 120px; margin-bottom: 12px; break-inside: avoid; }
    </style>`, `<div class="mc">
      <div class="it" style="background:#2563eb;"></div>
      <div class="it" style="background:#16a34a;"></div>
      <div class="it" style="background:#dc2626;"></div>
      <div class="it" style="background:#f59e0b;"></div>
      <div class="it" style="background:#7c3aed;"></div>
      <div class="it" style="background:#0891b2;"></div>
    </div>`),
  },
  {
    id: 'd09_span_midline_wrap', wave: 1, lane: 'D',
    html: doc(`<style>
      ${NOTO_FACE_CSS}
      ${baseReset}
      body { font-family: 'ScoreSans', sans-serif; font-size: 26px; line-height: 36px; }
      .box { width: 280px; margin: 14px; padding: 12px; background: #f1f5f9; color: #0f172a; }
      .hi1 { background: #facc15; }
      .hi2 { background: #38bdf8; }
    </style>`, `<div class="box">Start <span class="hi1">one two three four five</span> mid <span class="hi2">six seven eight nine</span> end.</div>`),
  },

  // ---- Wave 2 — Lane E: Painting (11) ----
  {
    id: 'e01_border_color_sides', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .box {
        width: 340px; height: 240px; margin: 30px; box-sizing: border-box; background: #f8fafc;
        border-top: 32px solid #dc2626;
        border-right: 32px solid #16a34a;
        border-bottom: 32px solid #2563eb;
        border-left: 32px solid #eab308;
      }
    </style>`, `<div class="box"></div>`),
  },
  {
    id: 'e02_border_radius', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .g { display: flex; flex-wrap: wrap; width: 400px; height: 300px; }
      .c { width: 100px; height: 100px; border-radius: 50%; }
      .a { background: #1d4ed8; }
      .b { background: #ea580c; }
      .d { background: #16a34a; }
    </style>`, `<div class="g">
      <div class="c a"></div><div class="c b"></div><div class="c d"></div><div class="c a"></div>
      <div class="c b"></div><div class="c d"></div><div class="c a"></div><div class="c b"></div>
      <div class="c d"></div><div class="c a"></div><div class="c b"></div><div class="c d"></div>
    </div>`),
  },
  {
    id: 'e03_box_shadow', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .box {
        width: 220px; height: 140px; margin: 45px 0 0 55px; background: #2563eb;
        box-shadow: 48px 48px 0 12px #0f172a, -30px -30px 0 0 #f59e0b;
      }
    </style>`, `<div class="box"></div>`),
  },
  {
    id: 'e04_text_shadow', wave: 2, lane: 'E',
    html: doc(`<style>
      ${NOTO_FACE_CSS}
      ${baseReset}
      body { background: #e2e8f0; font-family: 'ScoreSans', sans-serif; font-weight: 700; font-size: 92px; line-height: 120px; padding: 24px 12px; }
      .t { color: #ffffff; text-shadow: 12px 12px 0 #dc2626, -10px -10px 0 #1d4ed8; }
    </style>`, `<div class="t">TEXT<br>DROP</div>`),
  },
  {
    id: 'e05_linear_gradient', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .g { width: 400px; height: 300px; background: linear-gradient(135deg, #dc2626 0%, #facc15 50%, #2563eb 100%); }
    </style>`, `<div class="g"></div>`),
  },
  {
    id: 'e06_radial_gradient', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .g { width: 400px; height: 300px; background: radial-gradient(circle at center, #facc15 0%, #dc2626 45%, #1e1b4b 100%); }
    </style>`, `<div class="g"></div>`),
  },
  {
    id: 'e07_overflow_clip', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .clip { width: 160px; height: 140px; margin: 30px; overflow: hidden; background: #e2e8f0; }
      .big { width: 350px; height: 250px; background: #dc2626; }
    </style>`, `<div class="clip"><div class="big"></div></div>`),
  },
  {
    id: 'e08_transform', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .box { width: 180px; height: 130px; background: #16a34a; transform: translate(115px, 85px) rotate(18deg) scale(1.15); }
    </style>`, `<div class="box"></div>`),
  },
  {
    id: 'e09_clip_path', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .dia { width: 360px; height: 260px; margin: 20px; background: #7c3aed; clip-path: polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%); }
    </style>`, `<div class="dia"></div>`),
  },
  {
    id: 'e10_mask', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .m {
        width: 360px; height: 260px; margin: 20px; background: #dc2626;
        -webkit-mask-image: linear-gradient(to right, black 0%, black 45%, transparent 55%, transparent 100%);
        mask-image: linear-gradient(to right, black 0%, black 45%, transparent 55%, transparent 100%);
      }
    </style>`, `<div class="m"></div>`),
  },
  {
    id: 'e11_filter', wave: 2, lane: 'E',
    html: doc(`<style>
      ${baseReset}
      .row { display: flex; width: 400px; height: 300px; }
      .a { width: 200px; height: 300px; background: #2563eb; filter: invert(100%); }
      .b { width: 200px; height: 300px; background: #dc2626; filter: grayscale(100%); }
    </style>`, `<div class="row"><div class="a"></div><div class="b"></div></div>`),
  },

  // ---- Wave 2 — Lane F: Text (10) ----
  {
    id: 'f01_system_font_fallback', wave: 2, lane: 'F',
    html: doc(`<style>
      ${baseReset}
      body { font-family: sans-serif; font-size: 54px; line-height: 68px; color: #0f172a; padding: 6px 12px; }
    </style>`, `<div>日本語漢字文</div><div>中文繁體字</div><div dir="rtl">مرحبا بالعالم</div><div>Привет мир</div>`),
  },
  {
    id: 'f02_nbsp', wave: 2, lane: 'F',
    html: doc(`<style>
      ${baseReset}
      body { font-family: sans-serif; font-weight: 700; font-size: 46px; line-height: 68px; padding: 8px 10px; color: #ffffff; }
      .row { margin-bottom: 4px; }
      .pill { background: #1e3a8a; padding: 2px 10px; }
    </style>`, `<div class="row"><span class="pill">A&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;B</span></div>
      <div class="row"><span class="pill">C&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;D</span></div>
      <div class="row"><span class="pill">E&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;F</span></div>
      <div class="row"><span class="pill">G&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;H</span></div>`),
  },
  {
    id: 'f03_dashes_ellipsis', wave: 2, lane: 'F',
    html: doc(`<style>
      ${baseReset}
      body { font-family: sans-serif; font-weight: 700; font-size: 60px; line-height: 36px; color: #0f172a; padding: 4px 6px; }
      div { white-space: nowrap; }
    </style>`, `<div>&mdash;&mdash;&ndash;&hellip;&ldquo;&rdquo;&mdash;</div>
      <div>&ldquo;&rdquo;&lsquo;&rsquo;&mdash;&mdash;&ndash;&hellip;</div>
      <div>&hellip;&mdash;&mdash;&ndash;&ldquo;&rdquo;&lsquo;&rsquo;</div>
      <div>&ndash;&mdash;&mdash;&hellip;&ldquo;&rdquo;&mdash;</div>
      <div>&ldquo;&mdash;&rdquo;&mdash;&hellip;&ndash;&mdash;</div>
      <div>&mdash;&hellip;&mdash;&ldquo;&rdquo;&lsquo;&rsquo;&ndash;</div>
      <div>&ndash;&mdash;&ndash;&mdash;&hellip;&ldquo;&rdquo;</div>
      <div>&ldquo;&rdquo;&mdash;&mdash;&hellip;&lsquo;&rsquo;&mdash;</div>`),
  },
  {
    id: 'f04_bold_italic', wave: 2, lane: 'F',
    html: doc(`<style>
      ${NOTO_FACE_CSS}
      ${baseReset}
      body { font-family: 'ScoreSans', sans-serif; font-size: 64px; line-height: 70px; color: #0f172a; padding: 4px 10px; }
      .b { font-weight: 700; color: #1e3a8a; }
      .i { font-style: italic; color: #dc2626; }
      .bi { font-weight: 700; font-style: italic; color: #0f766e; }
    </style>`, `<div class="i">ItalicText</div><div class="bi">BoldItalic</div><div class="i">SlantedMW</div><div class="b">HeavyBold</div>`),
  },
  {
    id: 'f05_serif_sans_mono', wave: 2, lane: 'F',
    html: doc(`<style>
      ${baseReset}
      div { font-size: 44px; line-height: 56px; padding: 0 10px; color: #0f172a; }
      .s1 { font-family: serif; background: #fef3c7; }
      .s2 { font-family: sans-serif; background: #dbeafe; }
      .s3 { font-family: monospace; background: #dcfce7; }
    </style>`, `<div class="s1">Serif MWHgQ</div><div class="s1">Times R&amp;012</div><div class="s2">Sans MWHgQ</div><div class="s3">Mono 01234</div><div class="s3">Code {}[]/</div>`),
  },
  {
    id: 'f06_color_emoji', wave: 2, lane: 'F',
    html: doc(`<style>
      ${baseReset}
      body { font-size: 72px; line-height: 110px; padding: 24px 16px; text-align: center; }
    </style>`, `<div>&#x1F600; &#x1F680; &#x1F525;</div><div>&#x1F389; &#x2764;&#xFE0F; &#x1F31F;</div>`),
  },
  {
    id: 'f07_list_markers', wave: 2, lane: 'F',
    html: doc(`<style>
      ${NOTO_FACE_CSS}
      ${baseReset}
      body { font-family: 'ScoreSans', sans-serif; font-weight: 700; font-size: 38px; line-height: 46px; color: #0f172a; }
      .cols { display: flex; width: 400px; height: 280px; padding-top: 8px; }
      .col { width: 133px; }
      ul, ol { margin: 0; padding-left: 96px; }
      ul { list-style-type: square; padding-left: 56px; }
      li { color: #1e3a8a; }
    </style>`, `<div class="cols">
      <div class="col"><ol start="100"><li>A</li><li>B</li><li>C</li><li>D</li><li>E</li><li>F</li></ol></div>
      <div class="col"><ol start="200"><li>G</li><li>H</li><li>I</li><li>J</li><li>K</li><li>L</li></ol></div>
      <div class="col"><ul><li>M</li><li>N</li><li>O</li><li>P</li><li>Q</li><li>R</li></ul></div>
    </div>`),
  },
  {
    id: 'f08_text_overflow_ellipsis', wave: 2, lane: 'F',
    html: doc(`<style>
      ${NOTO_FACE_CSS}
      ${baseReset}
      body { font-family: 'ScoreSans', sans-serif; font-size: 26px; line-height: 36px; padding: 16px; }
      .ell {
        width: 200px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        background: #1e293b; color: #facc15; padding: 12px; margin-bottom: 14px;
      }
    </style>`, `<div class="ell">Supercalifragilisticexpialidocious Overflow</div>
      <div class="ell">Another Long Unbroken Headline That Truncates</div>
      <div class="ell">Third Ellipsis Clipped Line Example</div>`),
  },
  {
    id: 'f09_variable_font', wave: 2, lane: 'F',
    html: doc(`<style>
      @font-face { font-family: 'VarBar'; src: url('/assets/var_bar.ttf') format('truetype'); font-weight: 100 900; }
      ${baseReset}
      body { font-family: 'VarBar', sans-serif; font-size: 96px; line-height: 130px; padding: 15px 24px; }
      .thin { font-weight: 100; color: #1d4ed8; }
      .bold { font-weight: 900; color: #dc2626; }
    </style>`, `<div class="thin">AAAA</div><div class="bold">AAAA</div>`),
  },
  {
    id: 'f10_woff2_webfont', wave: 2, lane: 'F',
    html: doc(`<style>
      @font-face { font-family: 'BlockyW2'; src: url('/assets/blocky.woff2') format('woff2'); }
      ${baseReset}
      body { font-family: 'BlockyW2', sans-serif; font-size: 110px; line-height: 140px; color: #0f766e; padding: 20px; }
    </style>`, `<div>ABC</div><div>CBA</div>`),
  },

  // ---- Wave 2 — Lane G: Page parts (5) ----
  {
    id: 'g01_iframe_render', wave: 2, lane: 'G',
    html: doc(`<style>
      ${baseReset}
      iframe { display: block; width: 340px; height: 240px; margin: 26px auto; border: 4px solid #0f172a; }
    </style>`, `<iframe src="/assets/g01_child.html"></iframe>`),
  },
  {
    id: 'g02_iframe_srcdoc', wave: 2, lane: 'G',
    html: doc(`<style>
      ${baseReset}
      iframe { display: block; width: 340px; height: 240px; margin: 26px auto; border: 4px solid #0f172a; }
    </style>`, `<iframe srcdoc="<!doctype html><html><body style='margin:0'><div style='height:120px;background:#7c3aed'></div><div style='height:120px;background:#06b6d4'></div></body></html>"></iframe>`),
  },
  {
    id: 'g03_shadow_dom_styles', wave: 2, lane: 'G',
    html: doc(`<style>
      ${baseReset}
      .inner { width: 400px; height: 40px; background: #cbd5e1; }
    </style>`, `<div class="inner"></div><div id="host"></div><script>
      const h = document.getElementById('host');
      const sr = h.attachShadow({ mode: 'open' });
      sr.innerHTML = '<style>:host { display: block; width: 360px; height: 220px; margin: 18px 20px; background: #1e3a8a; padding: 20px; box-sizing: border-box; } .inner { width: 100%; height: 100%; background: #f59e0b; padding: 20px; box-sizing: border-box; } .core { width: 100%; height: 100%; background: #16a34a; }</style><div class="inner"><div class="core"></div></div>';
    </script>`),
  },
  {
    id: 'g04_form_controls', wave: 2, lane: 'G',
    html: doc(`<style>
      ${NOTO_FACE_CSS}
      ${baseReset}
      body { font-family: 'ScoreSans', sans-serif; padding: 8px 14px; background: #f8fafc; }
      .row { margin-bottom: 8px; }
      input[type=text], select, textarea { font-family: 'ScoreSans', sans-serif; font-weight: 700; font-size: 28px; width: 370px; box-sizing: border-box; color: #0f172a; }
      input[type=text] { height: 46px; padding: 4px 8px; }
      input[type=checkbox], input[type=radio] { width: 36px; height: 36px; vertical-align: middle; }
      select { height: 46px; }
      textarea { height: 92px; padding: 6px 8px; }
    </style>`, `
      <div class="row"><input type="text" value="INPUT VALUE"></div>
      <div class="row"><input type="checkbox" checked> <input type="radio" checked> <input type="checkbox" checked> <input type="radio" checked></div>
      <div class="row"><select><option selected>SELECT OPTION</option><option>OTHER</option></select></div>
      <div class="row"><textarea>TEXTAREA ONE&#10;TEXTAREA TWO</textarea></div>`),
  },
  {
    id: 'g05_window_id_access', wave: 2, lane: 'G',
    html: doc(`<style>
      ${baseReset}
      #heroBox, #panel2 { width: 400px; height: 150px; background: #dc2626; }
    </style>`, `<div id="heroBox"></div><div id="panel2"></div><script>
      if (window.heroBox) { heroBox.style.background = '#16a34a'; }
      if (window.panel2) { panel2.style.background = '#2563eb'; }
    </script>`),
  },
];

if (CASES.length !== 60) {
  throw new Error(`Expected exactly 60 scoreboard cases, got ${CASES.length}`);
}

const REAL_SITES = [
  { id: 'hn', label: 'Hacker News', url: 'https://news.ycombinator.com/' },
  { id: 'wikipedia', label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Web_browser' },
  { id: 'github', label: 'GitHub', url: 'https://github.com/New1Direction/marrow' },
  { id: 'mdn', label: 'MDN', url: 'https://developer.mozilla.org/en-US/docs/Web/HTML' },
];

// ---- Engine Launchers ----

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

async function launchMarrow() {
  const wd = mkdtempSync(join(tmpdir(), 'marrow-sb-'));
  const socket = join(wd, 'm.sock');
  const vault = join(wd, 'v.db');
  const port = await getFreePort();
  const proc = spawnTracked(marrowdBin, ['--socket', socket, '--vault', vault, '--cdp-port', String(port)], {
    PATH: process.env.PATH,
    HOME: wd,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  });
  let cdp = null;
  try {
    const cdpFile = `${socket}.cdp`;
    for (let i = 0; i < 400 && !existsSync(cdpFile) && proc.exitCode === null; i++) await sleep(10);
    if (!existsSync(cdpFile)) throw new Error(`marrowd failed to start: ${proc.err}`);
    const cdpUrl = new URL(readFileSync(cdpFile, 'utf8').trim());
    const token = cdpUrl.pathname.split('/')[1];
    const ver = await getJson(`http://127.0.0.1:${port}/${token}/json/version`);
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      cdp,
      version: ver.Browser || 'Marrow/0.1',
      stop: async () => {
        if (cdp) cdp.close();
        await killTree([proc]);
        rmSync(wd, { recursive: true, force: true });
      },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(wd, { recursive: true, force: true });
    throw e;
  }
}

async function launchChrome() {
  const wd = mkdtempSync(join(tmpdir(), 'chrome-sb-'));
  const port = await getFreePort();
  const isFullChrome = chromeBin.includes('Google Chrome');
  const flags = [
    ...(isFullChrome ? ['--headless=new'] : []),
    '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    '--use-mock-keychain', '--password-store=basic',
    '--disable-background-networking', '--disable-extensions',
    `--remote-debugging-port=${port}`, `--user-data-dir=${wd}`, 'about:blank',
  ];
  const proc = spawnTracked(chromeBin, flags, {
    PATH: process.env.PATH,
    HOME: wd,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
  });
  let cdp = null;
  try {
    let ver = null;
    for (let i = 0; i < 400 && proc.exitCode === null; i++) {
      try { ver = await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch {}
      await sleep(25);
    }
    if (!ver) throw new Error(`Chrome failed to start: ${proc.err}`);
    cdp = await CdpClient.connect(ver.webSocketDebuggerUrl);
    return {
      cdp,
      version: ver.Browser || 'Chrome',
      stop: async () => {
        if (cdp) cdp.close();
        await killTree([proc]);
        rmSync(wd, { recursive: true, force: true });
      },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(wd, { recursive: true, force: true });
    throw e;
  }
}

async function capturePage(eng, url, vw, vh, { waitFonts = true, settleMs = 80, navTimeoutMs = 15000 } = {}) {
  const { browserContextId } = await eng.cdp.send('Target.createBrowserContext', {});
  let targetId = '';
  try {
    const tRes = await eng.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    targetId = tRes.targetId;
    const { sessionId } = await eng.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await eng.cdp.send('Page.enable', {}, sessionId);
    await eng.cdp.send('Runtime.enable', {}, sessionId);
    await eng.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vw, height: vh, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    const tNav0 = performance.now();
    try {
      await eng.cdp.navigate(url, sessionId, navTimeoutMs);
    } catch (e) {
      // On live external sites, loadEventFired may time out on slow trackers; still capture what rendered.
      if (!String(e.message).includes('waitEvent timeout')) throw e;
    }
    const loadMs = Number((performance.now() - tNav0).toFixed(2));
    if (waitFonts) {
      try {
        await eng.cdp.send('Runtime.evaluate', {
          expression: 'document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true',
          awaitPromise: true,
          returnByValue: true,
        }, sessionId, 5000);
      } catch {}
    }
    if (settleMs > 0) await sleep(settleMs);
    const tShot0 = performance.now();
    const sh = await eng.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId, 20000);
    const shotMs = Number((performance.now() - tShot0).toFixed(2));
    return { png: Buffer.from(sh.data, 'base64'), loadMs, shotMs };
  } finally {
    if (targetId) {
      try { await eng.cdp.send('Target.closeTarget', { targetId }); } catch {}
    }
    try { await eng.cdp.send('Target.disposeBrowserContext', { browserContextId }); } catch {}
  }
}

function measureCoreMcpSchema() {
  const wd = mkdtempSync(join(tmpdir(), 'marrow-mcp-sz-'));
  try {
    const input = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    ].join('\n') + '\n';
    const r = spawnSync(marrowBin, ['--socket', join(wd, 'absent.sock'), 'mcp', '--profile', 'core'], {
      input,
      encoding: 'utf8',
      timeout: 10000,
      env: { PATH: process.env.PATH, HOME: wd },
    });
    if (r.status !== 0) throw new Error(`marrow mcp failed (${r.status}): ${r.stderr}`);
    const lines = r.stdout.trim().split('\n').filter(Boolean);
    const toolsLine = lines[1] || '';
    const parsed = JSON.parse(toolsLine);
    const tools = parsed?.result?.tools || [];
    const bytes = Buffer.byteLength(toolsLine, 'utf8');
    return {
      tools_count: tools.length,
      tool_names: tools.map(t => t.name),
      response_bytes: bytes,
      budget_bytes: 3500,
      under_budget: bytes <= 3500,
    };
  } finally {
    rmSync(wd, { recursive: true, force: true });
  }
}

// ---- HTTP Fixture & Side-by-Side Compositor Server ----

const caseById = new Map(CASES.map(c => [c.id, c]));
let composePayload = null;

const srv = createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/blank') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>Blank</title></head><body></body></html>');
    return;
  }
  if (u.pathname.startsWith('/case/')) {
    const id = u.pathname.slice('/case/'.length);
    const c = caseById.get(id);
    if (c) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(c.html);
      return;
    }
  }
  if (u.pathname.startsWith('/fonts/')) {
    const f = u.pathname.slice('/fonts/'.length);
    if (NOTO_CACHE[f]) {
      res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'no-store' });
      res.end(NOTO_CACHE[f]);
      return;
    }
  }
  if (STATIC_ASSETS[u.pathname]) {
    const a = STATIC_ASSETS[u.pathname];
    res.writeHead(200, { 'Content-Type': a.type, 'Cache-Control': 'no-store' });
    res.end(a.body);
    return;
  }
  if (u.pathname === '/compose-site' && composePayload) {
    const { label, url, diffPct, marrowB64, chromeB64, chromeLabel } = composePayload;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><style>
      ${NOTO_FACE_CSS}
      * { box-sizing: border-box; }
      body {
        margin: 0; padding: 16px; width: 1968px; height: 696px; overflow: hidden;
        background: #0b1120; color: #f8fafc; font-family: 'ScoreSans', -apple-system, sans-serif;
      }
      .hdr {
        display: flex; justify-content: space-between; align-items: center;
        margin-bottom: 12px; padding: 0 4px;
      }
      .hdr-title { font-size: 18px; font-weight: 700; color: #f8fafc; }
      .hdr-meta { font-size: 13px; color: #94a3b8; }
      .grid { display: flex; gap: 16px; }
      .panel {
        width: 960px; background: #1e293b; border: 1px solid #334155; border-radius: 8px; overflow: hidden;
      }
      .bar {
        padding: 8px 14px; background: #0f172a; border-bottom: 1px solid #334155;
        font-size: 14px; font-weight: 700; color: #e2e8f0;
      }
      .bar.marrow { color: #38bdf8; }
      .bar.chrome { color: #4ade80; }
      img { display: block; width: 960px; height: 600px; background: #ffffff; }
    </style></head><body>
      <div class="hdr">
        <span class="hdr-title">${label} — 1280&times;800 Side-by-Side Comparison</span>
        <span class="hdr-meta">${url} &nbsp;|&nbsp; pixel diff (&gt;16/ch): ${diffPct.toFixed(2)}%</span>
      </div>
      <div class="grid">
        <div class="panel">
          <div class="bar marrow">Marrow Tier 2 (Native Pure-Blood)</div>
          <img src="data:image/png;base64,${marrowB64}" />
        </div>
        <div class="panel">
          <div class="bar chrome">${chromeLabel} (Reference)</div>
          <img src="data:image/png;base64,${chromeB64}" />
        </div>
      </div>
    </body></html>`);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise(r => srv.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${srv.address().port}`;

function filterCases() {
  if (!onlySpec) return CASES;
  const tokens = onlySpec.split(',').map(s => s.trim()).filter(Boolean);
  return CASES.filter(c => tokens.some(t => {
    if (t.toLowerCase().startsWith('lane:')) return c.lane.toUpperCase() === t.slice(5).toUpperCase();
    if (t.toLowerCase().startsWith('wave:')) return String(c.wave) === t.slice(5);
    return c.id === t || c.id.startsWith(t);
  }));
}

let marrow = null;
let chrome = null;

try {
  marrow = await launchMarrow();
  chrome = await launchChrome();
  const chromeMajor = (chrome.version.match(/Chrome\/(\d+)/) || [])[1];
  const chromeLabel = chromeMajor ? `Google Chrome ${chromeMajor}` : chrome.version;

  let gitSha = 'unknown';
  try {
    gitSha = execFileSync('git', ['-C', repoDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {}

  const report = {
    schema_version: 'marrow.render_scoreboard.v1',
    timestamp_utc: new Date().toISOString(),
    git_commit: gitSha,
    viewport: { width: VP_W, height: VP_H, device_scale_factor: 1 },
    thresholds: { channel_tolerance: CHAN_TOL, pass_max_diff_pct: PASS_MAX_DIFF_PCT },
    engines: {
      marrow: { binary: portablePath(marrowdBin), sha256: sha256File(marrowdBin), version: marrow.version },
      chrome: { binary: portablePath(chromeBin), version: chrome.version },
    },
    summary: null,
    lanes: {},
    waves: {},
    cases: [],
    blank_page_1280x800: null,
    core_mcp_schema: null,
    sites: [],
  };

  // ---- 1. Run 60-Feature Scoreboard ----
  if (!sitesOnly) {
    const selected = filterCases();
    for (const c of selected) {
      const url = `${baseUrl}/case/${c.id}`;
      let entry;
      try {
        const mCap = await capturePage(marrow, url, VP_W, VP_H, { waitFonts: true, settleMs: 60 });
        const cCap = await capturePage(chrome, url, VP_W, VP_H, { waitFonts: true, settleMs: 60 });
        const dPath = diffDir ? join(diffDir, `${c.id}_diff.png`) : '';
        if (diffDir) {
          mkdirSync(diffDir, { recursive: true });
          writeFileSync(join(diffDir, `${c.id}_marrow.png`), mCap.png);
          writeFileSync(join(diffDir, `${c.id}_chrome.png`), cCap.png);
        }
        const cmp = comparePngBuffers(mCap.png, cCap.png, dPath);
        entry = {
          id: c.id,
          wave: c.wave,
          lane: c.lane,
          pass: cmp.pass,
          diff_pct: cmp.diff_pct,
          diff_pixels: cmp.diff_pixels,
          total_pixels: cmp.total_pixels,
          max_channel_err: cmp.max_channel_err,
          same_size: cmp.same_size,
          marrow_load_ms: mCap.loadMs,
          marrow_shot_ms: mCap.shotMs,
          chrome_load_ms: cCap.loadMs,
          chrome_shot_ms: cCap.shotMs,
        };
      } catch (err) {
        entry = {
          id: c.id,
          wave: c.wave,
          lane: c.lane,
          pass: false,
          diff_pct: 100.0,
          error: String(err.message || err),
        };
      }
      report.cases.push(entry);
      const tag = entry.pass ? 'PASS' : 'FAIL';
      console.error(`[${tag}] ${entry.id.padEnd(28)} wave=${entry.wave} lane=${entry.lane} diff=${String(entry.diff_pct).padStart(6)}%${entry.error ? ` err=${entry.error}` : ''}`);
    }

    const passedTotal = report.cases.filter(x => x.pass).length;
    report.summary = {
      passed: passedTotal,
      total: report.cases.length,
      pass_pct: Number(((passedTotal / Math.max(report.cases.length, 1)) * 100).toFixed(2)),
    };
    for (const lane of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) {
      const sub = report.cases.filter(x => x.lane === lane);
      if (sub.length) {
        report.lanes[lane] = {
          wave: sub[0].wave,
          passed: sub.filter(x => x.pass).length,
          total: sub.length,
          avg_diff_pct: Number((sub.reduce((s, x) => s + (x.diff_pct || 0), 0) / sub.length).toFixed(2)),
        };
      }
    }
    for (const wave of [1, 2]) {
      const sub = report.cases.filter(x => x.wave === wave);
      if (sub.length) {
        report.waves[String(wave)] = {
          passed: sub.filter(x => x.pass).length,
          total: sub.length,
        };
      }
    }
  }

  // ---- 2. Blank-page 1280x800 screenshot timing (10 runs) + Core MCP schema bytes ----
  if (runBench) {
    const runs = 10;
    const mLoad = [], mShot = [], mTot = [];
    const cLoad = [], cShot = [], cTot = [];
    const blankUrl = `${baseUrl}/blank`;
    // 1 warmup run each
    await capturePage(marrow, blankUrl, 1280, 800, { waitFonts: false, settleMs: 0 });
    await capturePage(chrome, blankUrl, 1280, 800, { waitFonts: false, settleMs: 0 });
    for (let i = 0; i < runs; i++) {
      const mc = await capturePage(marrow, blankUrl, 1280, 800, { waitFonts: false, settleMs: 0 });
      mLoad.push(mc.loadMs); mShot.push(mc.shotMs); mTot.push(Number((mc.loadMs + mc.shotMs).toFixed(2)));
      const cc = await capturePage(chrome, blankUrl, 1280, 800, { waitFonts: false, settleMs: 0 });
      cLoad.push(cc.loadMs); cShot.push(cc.shotMs); cTot.push(Number((cc.loadMs + cc.shotMs).toFixed(2)));
    }
    report.blank_page_1280x800 = {
      runs,
      marrow: {
        load_median_ms: median(mLoad),
        screenshot_median_ms: median(mShot),
        total_median_ms: median(mTot),
        load_samples_ms: mLoad,
        screenshot_samples_ms: mShot,
      },
      chrome: {
        load_median_ms: median(cLoad),
        screenshot_median_ms: median(cShot),
        total_median_ms: median(cTot),
        load_samples_ms: cLoad,
        screenshot_samples_ms: cShot,
      },
    };
    if (existsSync(marrowBin)) {
      report.core_mcp_schema = measureCoreMcpSchema();
    }
  }

  // ---- 3. 4 Real-Site 1280x800 Side-by-Side Comparisons ----
  if (runSites) {
    mkdirSync(sitesDir, { recursive: true });
    for (const site of REAL_SITES) {
      console.error(`[SITE] Rendering ${site.label} (${site.url}) @ 1280x800 ...`);
      try {
        const mCap = await capturePage(marrow, site.url, 1280, 800, { waitFonts: true, settleMs: 400, navTimeoutMs: 25000 });
        const cCap = await capturePage(chrome, site.url, 1280, 800, { waitFonts: true, settleMs: 1200, navTimeoutMs: 25000 });
        const cmp = comparePngBuffers(mCap.png, cCap.png);
        composePayload = {
          label: site.label,
          url: site.url,
          diffPct: cmp.diff_pct,
          marrowB64: mCap.png.toString('base64'),
          chromeB64: cCap.png.toString('base64'),
          chromeLabel,
        };
        const compCap = await capturePage(chrome, `${baseUrl}/compose-site`, 1968, 696, { waitFonts: true, settleMs: 100 });
        const outPng = join(sitesDir, `${site.id}.png`);
        writeFileSync(outPng, compCap.png);
        report.sites.push({
          id: site.id,
          label: site.label,
          url: site.url,
          viewport: { width: 1280, height: 800 },
          diff_pct: cmp.diff_pct,
          diff_pixels: cmp.diff_pixels,
          total_pixels: cmp.total_pixels,
          marrow_load_ms: mCap.loadMs,
          marrow_shot_ms: mCap.shotMs,
          chrome_load_ms: cCap.loadMs,
          chrome_shot_ms: cCap.shotMs,
          side_by_side_png: portablePath(outPng),
          side_by_side_bytes: compCap.png.length,
        });
        console.error(`[SITE] ${site.label}: diff=${cmp.diff_pct}% marrow=${mCap.loadMs}+${mCap.shotMs}ms chrome=${cCap.loadMs}+${cCap.shotMs}ms -> ${portablePath(outPng)} (${compCap.png.length} B)`);
      } catch (err) {
        report.sites.push({
          id: site.id,
          label: site.label,
          url: site.url,
          error: String(err.message || err),
        });
        console.error(`[SITE] ${site.label} ERROR: ${err.message || err}`);
      }
    }
  }

  if (outPath) {
    const absOut = resolve(outPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, `${JSON.stringify(report, null, 2)}\n`);
  }

  // Concise stdout JSON summary
  console.log(JSON.stringify({
    summary: report.summary,
    waves: report.waves,
    lanes: report.lanes,
    blank_page_1280x800: report.blank_page_1280x800 ? {
      marrow_load_median_ms: report.blank_page_1280x800.marrow.load_median_ms,
      marrow_screenshot_median_ms: report.blank_page_1280x800.marrow.screenshot_median_ms,
      marrow_total_median_ms: report.blank_page_1280x800.marrow.total_median_ms,
      chrome_load_median_ms: report.blank_page_1280x800.chrome.load_median_ms,
      chrome_screenshot_median_ms: report.blank_page_1280x800.chrome.screenshot_median_ms,
      chrome_total_median_ms: report.blank_page_1280x800.chrome.total_median_ms,
    } : null,
    core_mcp_schema: report.core_mcp_schema,
    sites: report.sites,
    out: outPath ? portablePath(resolve(outPath)) : null,
  }, null, 2));
} finally {
  if (marrow) await marrow.stop();
  if (chrome) await chrome.stop();
  srv.close();
}
