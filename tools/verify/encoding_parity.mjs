#!/usr/bin/env node
// Real-browser Marrow Tier 2 vs pinned Chromium parity suite for `marrow-encoding`.
//
// Verifies Section 3 Probe 6 + all Section 4.B WHATWG Encoding Standard consumers:
//   TextDecoder (all labels/aliases/streaming/BOM/fatal/legacy CJK/single-byte),
//   TextEncoder (UTF-8 + lone surrogates + encodeInto nonzero offsets/tight buffers),
//   TextDecoderStream & TextEncoderStream,
//   HTML <meta charset> prescan, HTTP Content-Type charset, BOM precedence,
//   external <script charset> + HTTP header + document fallback,
//   <form accept-charset> GET & POST submission (incl. HTML &#N; fallback),
//   Fetch Response.text() strict UTF-8, XMLHttpRequest charset + overrideMimeType,
//   Blob.text() BOM strip, FileReader.readAsText, and concurrent multi-profile isolation.

import http from 'node:http';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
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
const outPath = getArg('--out', '');
const onlyCase = getArg('--case', '');

const { CdpClient } = await import(resolve(repoDir, 'bench/compare/lib/cdp.mjs'));
const { getFreePort, spawnTracked, killTree } = await import(resolve(repoDir, 'bench/compare/lib/engines.mjs'));
const sha256File = p => createHash('sha256').update(readFileSync(p)).digest('hex');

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
  const workDir = mkdtempSync(`${tmpdir()}/marrow-enc-p-`);
  const socket = `${workDir}/m.sock`;
  const vault = `${workDir}/vault.db`;
  const port = await getFreePort();
  const env = {
    PATH: process.env.PATH,
    HOME: workDir,
    LANG: 'C.UTF-8',
    TZ: 'UTC',
    MARROW_MASTER_KEY: randomBytes(32).toString('hex'),
  };
  const proc = spawnTracked(bin, ['--socket', socket, '--vault', vault, '--cdp-port', String(port)], env);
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
      role: 'marrow_tier2',
      binary: bin,
      realpath: realpathSync(bin),
      sha256: sha256File(bin),
      pid: proc.pid,
      version: ver.Browser,
      cdp,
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
  const workDir = mkdtempSync(`${tmpdir()}/chrome-enc-p-`);
  const port = await getFreePort();
  const isFullChrome = bin.includes('Google Chrome');
  const flags = [
    ...(isFullChrome ? ['--headless=new'] : []),
    '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    '--use-mock-keychain', '--password-store=basic',
    '--disable-background-networking', '--disable-extensions',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${workDir}`,
    'about:blank',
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
      role: 'chromium_ref',
      binary: bin,
      realpath: realpathSync(bin),
      sha256: sha256File(bin),
      pid: proc.pid,
      version: ver.Browser,
      cdp,
      stop: async () => { if (cdp) cdp.close(); await killTree([proc]); rmSync(workDir, { recursive: true, force: true }); },
    };
  } catch (e) {
    if (cdp) cdp.close();
    await killTree([proc]);
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
}

// Loopback fixture server serving raw byte responses with exact Content-Type headers.
async function startFixtureServer() {
  let lastPost = null;
  let lastGetQuery = null;

  const srv = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const path = u.pathname;
    if (path === '/blank') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>enc</title></head><body>ok</body></html>');
      return;
    }
    if (path === '/meta-sjis') {
      // No charset in HTTP header; comment trap before real <meta charset=shift_jis>
      const head = Buffer.from('<!doctype html><html><head><!-- <meta charset=windows-1252> --><meta charset="shift_jis"></head><body><p id="t">', 'ascii');
      const jp = Buffer.from([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]); // 日本語
      const tail = Buffer.from('</p></body></html>', 'ascii');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(Buffer.concat([head, jp, tail]));
      return;
    }
    if (path === '/http-gb18030') {
      // HTTP header charset=gb18030 overrides conflicting <meta charset=windows-1252>
      const head = Buffer.from('<!doctype html><html><head><meta charset="windows-1252"></head><body><p id="t">', 'ascii');
      const gb = Buffer.from([0xD6, 0xD0, 0xCE, 0xC4, 0x94, 0x39, 0xFC, 0x36]); // 中文😀
      const tail = Buffer.from('</p></body></html>', 'ascii');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=gb18030' });
      res.end(Buffer.concat([head, gb, tail]));
      return;
    }
    if (path === '/bom-wins') {
      // UTF-8 BOM overrides HTTP Content-Type: text/html; charset=windows-1252
      const bom = Buffer.from([0xEF, 0xBB, 0xBF]);
      const body = Buffer.from('<!doctype html><html><body><p id="t">café 日本語 🚀</p></body></html>', 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=windows-1252' });
      res.end(Buffer.concat([bom, body]));
      return;
    }
    if (path === '/win1251-page') {
      const head = Buffer.from('<!doctype html><html><head><meta charset="windows-1251"></head><body><p id="t">', 'ascii');
      const cyr = Buffer.from([0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2]); // Привет
      const tail = Buffer.from('</p></body></html>', 'ascii');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(Buffer.concat([head, cyr, tail]));
      return;
    }
    if (path === '/scripts-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=shift_jis' });
      res.end(Buffer.from(
        '<!doctype html><html><head></head><body>' +
        '<script src="/s1.js"></script>' +
        '<script src="/s2.js" charset="windows-1251"></script>' +
        '<script src="/s3.js" charset="windows-1252"></script>' +
        '</body></html>', 'ascii'));
      return;
    }
    if (path === '/s1.js') {
      // Inherits document Shift_JIS
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(Buffer.concat([Buffer.from('window.R1="', 'ascii'), Buffer.from([0x93, 0xFA, 0x96, 0x7B]), Buffer.from('";', 'ascii')]));
      return;
    }
    if (path === '/s2.js') {
      // Uses <script charset="windows-1251">
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(Buffer.concat([Buffer.from('window.R2="', 'ascii'), Buffer.from([0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2]), Buffer.from('";', 'ascii')]));
      return;
    }
    if (path === '/s3.js') {
      // HTTP Content-Type charset=euc-kr overrides <script charset="windows-1252">
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=euc-kr' });
      res.end(Buffer.concat([Buffer.from('window.R3="', 'ascii'), Buffer.from([0xC7, 0xD1, 0xB1, 0xDB]), Buffer.from('";', 'ascii')]));
      return;
    }
    if (path === '/form-get') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><body>' +
        '<form id="f" action="/echo-get" method="get" accept-charset="shift_jis">' +
        '<input name="q" value="日本 😀"><button id="b" type="submit">Go</button>' +
        '</form></body></html>'
      );
      return;
    }
    if (path === '/echo-get') {
      const rawQ = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
      lastGetQuery = rawQ;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body><pre id="out">${rawQ}</pre></body></html>`);
      return;
    }
    if (path === '/form-post') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><body>' +
        '<form id="f" action="/echo-post" method="post" accept-charset="windows-1251">' +
        '<input name="q" value="Привет 😀"><button id="b" type="submit">Go</button>' +
        '</form></body></html>'
      );
      return;
    }
    if (path === '/echo-post') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('latin1');
        lastPost = raw;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><body><pre id="out">${raw}</pre></body></html>`);
      });
      return;
    }
    if (path === '/api-utf8-bom-sjis-header') {
      // UTF-8 BOM + UTF-8 bytes, but lying Content-Type: text/plain; charset=shift_jis
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=shift_jis' });
      res.end(Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('café 日本語', 'utf8')]));
      return;
    }
    if (path === '/api-sjis') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=shift_jis' });
      res.end(Buffer.from([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA])); // 日本語
      return;
    }
    if (path === '/api-iso2022jp') {
      // 7-bit ASCII bytes (valid UTF-8!) that decode as 日本 in ISO-2022-JP when overridden!
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(Buffer.from([0x1B, 0x24, 0x42, 0x46, 0x7C, 0x4B, 0x5C, 0x1B, 0x28, 0x42, 0x21]));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise(r => srv.close(r)),
  };
}

async function openTab(cdp, url) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', {});
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  // Wait for document readyState === 'complete' and expected non-blank URL
  for (let i = 0; i < 200; i++) {
    const r = await cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify({rs: document.readyState, href: location.href})',
      returnByValue: true,
    }, sessionId);
    try {
      const parsed = JSON.parse(r.result?.value || '{}');
      if (parsed.rs === 'complete' && parsed.href && parsed.href !== 'about:blank') break;
    } catch {}
    await sleep(15);
  }
  return {
    sessionId,
    async evalJson(expr) {
      try {
        const r = await cdp.send('Runtime.evaluate', {
          expression: `(async () => { ${expr} })().then(v => JSON.stringify({ok: true, v})).catch(e => JSON.stringify({ok: false, err: String(e && e.stack || e)}))`,
          awaitPromise: true,
          returnByValue: true,
        }, sessionId);
        const raw = r.result?.value;
        if (typeof raw !== 'string') return { ok: false, err: JSON.stringify(r) };
        return JSON.parse(raw);
      } catch (e) {
        return { ok: false, err: String(e && e.message || e) };
      }
    },
    async close() {
      await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    },
  };
}

const CASES = [
  {
    id: 'p6_chunked_decoding',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      function testSplits(label, bytes, opts) {
        const u8 = new Uint8Array(bytes);
        const one = new TextDecoder(label, opts).decode(u8);
        const dec = new TextDecoder(label, opts);
        let b2b = '';
        for (let i = 0; i < u8.length; i++) b2b += dec.decode(u8.subarray(i, i + 1), { stream: true });
        b2b += dec.decode();
        let allSplitsMatch = true;
        for (let k = 0; k <= u8.length; k++) {
          const d = new TextDecoder(label, opts);
          const s = d.decode(u8.subarray(0, k), { stream: true }) + d.decode(u8.subarray(k), { stream: false });
          if (s !== one) { allSplitsMatch = false; break; }
        }
        return { one, b2b, eq: one === b2b && allSplitsMatch };
      }
      return {
        utf8: testSplits('utf-8', [0x63,0x61,0x66,0xC3,0xA9,0x20,0xF0,0x9F,0x9A,0x80,0x20,0xE6,0x97,0xA5,0xE6,0x9C,0xAC,0xE8,0xAA,0x9E]),
        utf16le_bom: testSplits('utf-16le', [0xFF,0xFE,0x41,0x00,0x3D,0xD8,0x00,0xDE,0x42,0x00]),
        utf16be_bom: testSplits('utf-16be', [0xFE,0xFF,0x00,0x41,0xD8,0x3D,0xDE,0x00,0x00,0x42]),
        sjis: testSplits('shift_jis', [0x93,0xFA,0x96,0x7B,0x8C,0xEA,0x41,0xB1,0xB2]),
      };
    `),
  },
  {
    id: 'all_whatwg_labels_and_replacement',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      const labels = [
        ' \\t\\n\\f\\r UTF-8 \\r\\n ', 'latin1', 'US-ASCII', 'ms932', 'windows-31j',
        'gb2312', 'gb18030', 'big5-hkscs', 'euc-jp', 'csiso2022jp', 'windows-949',
        'iso-8859-8-i', 'unicode', 'unicodefffe', 'x-user-defined', 'x-mac-cyrillic'
      ];
      const mapped = labels.map(l => new TextDecoder(l).encoding);
      const rejects = ['replacement', 'iso-2022-kr', 'hz-gb-2312', 'iso-2022-cn', '\\u00A0utf-8', '\\x0Butf-8', 'unknown-enc'].map(l => {
        try { new TextDecoder(l); return 'NO_THROW'; } catch (e) { return e.name; }
      });
      return { mapped, rejects };
    `),
  },
  {
    id: 'legacy_cjk_and_single_byte_decoders',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      const d = (enc, arr) => new TextDecoder(enc).decode(new Uint8Array(arr));
      return {
        sjis_eudc: d('shift_jis', [0x93,0xFA,0xF0,0x40,0x81,0x20,0x41]),
        eucjp: d('euc-jp', [0xC6,0xFC,0xCB,0xDC,0x8E,0xB1,0x8F,0xA2,0xAF]),
        iso2022jp: d('iso-2022-jp', [0x41,0x1B,0x24,0x42,0x46,0x7C,0x1B,0x28,0x4A,0x5C,0x7E,0x1B,0x28,0x49,0x31,0x1B,0x28,0x42,0x21]),
        iso2022jp_dup: d('iso-2022-jp', [0x1B,0x28,0x42,0x1B,0x28,0x42,0x41]),
        iso2022jp_trunc: d('iso-2022-jp', [0x1B,0x28]),
        gb18030: d('gb18030', [0x80,0xD6,0xD0,0xCE,0xC4,0x94,0x39,0xFC,0x36,0x81,0x35,0xF4,0x37]),
        gbk_same: d('gbk', [0x80,0x94,0x39,0xFC,0x36]),
        big5: d('big5', [0xC1,0x63,0xC5,0xE9,0x87,0x45]),
        euckr: d('euc-kr', [0xC7,0xD1,0xB1,0xDB]),
        win1252: d('windows-1252', [0x80,0x81,0xE9]),
        win1251: d('windows-1251', [0xCF,0xF0,0xE8,0xE2,0xE5,0xF2]),
        win874: d('windows-874', [0xA1,0xA2,0xDB]),
        xud: d('x-user-defined', [0x41,0x80,0xFF]),
      };
    `),
  },
  {
    id: 'big5_two_codepoint_spec_check',
    path: '/blank',
    specVsChromiumNote: 'WHATWG Encoding Standard §11.1 maps Big5 pointers 1133/1135/1164/1166 (0x88 0x62/64/A3/A5) to 2 scalar values (U+00CA/EA + U+0304/030C); Chrome 159/161 ICU emits unpaired low surrogates (0x0093/B3 + 0xDF04/0C). Preserved per Section 5.',
    expectedSpec: {
      p1133: ['00ca', '0304'],
      p1135: ['00ca', '030c'],
      p1164: ['00ea', '0304'],
      p1166: ['00ea', '030c'],
    },
    run: async (tab) => tab.evalJson(`
      const u16 = arr => {
        const s = new TextDecoder('big5').decode(new Uint8Array(arr));
        return Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0'));
      };
      return {
        p1133: u16([0x88, 0x62]),
        p1135: u16([0x88, 0x64]),
        p1164: u16([0x88, 0xA3]),
        p1166: u16([0x88, 0xA5]),
      };
    `),
  },
  {
    id: 'fatal_and_bom_streaming',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      const df = new TextDecoder('utf-8', { fatal: true });
      let errName = '';
      try { df.decode(new Uint8Array([0xE2, 0x82])); } catch (e) { errName = e.name; }
      const afterReset = df.decode(new Uint8Array([0xEF, 0xBB, 0xBF, 0x4F, 0x4B]));
      const db = new TextDecoder('utf-8');
      const s1 = db.decode(new Uint8Array([0xEF]), { stream: true });
      const s2 = db.decode(new Uint8Array([0xBB, 0xBF, 0xEF, 0xBB, 0xBF, 0x41]), { stream: false });
      const dk = new TextDecoder('utf-8', { ignoreBOM: true });
      const kept = dk.decode(new Uint8Array([0xEF, 0xBB, 0xBF, 0x41]));
      const u16restore = new TextDecoder('utf-16be').decode(new Uint8Array([0xD8,0x00,0xD8,0x3D,0xDE,0x00]));
      return { errName, afterReset, splitBom: s1 + s2, keptCode0: kept.charCodeAt(0), kept, u16restore };
    `),
  },
  {
    id: 'textencoder_encode_and_into',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      const enc = new TextEncoder();
      const lone = Array.from(enc.encode('A' + String.fromCharCode(0xD800) + 'B' + String.fromCharCode(0xDC00)));
      const full = new Uint8Array(10); full.fill(0x77);
      const r1 = enc.encodeInto('A😀B', full.subarray(2, 6));
      const snap1 = Array.from(full);
      full.fill(0x77);
      const r2 = enc.encodeInto('A😀B', full.subarray(2, 7));
      const snap2 = Array.from(full);
      return { encoding: enc.encoding, lone, r1, snap1, r2, snap2 };
    `),
  },
  {
    id: 'textdecoder_and_encoder_streams',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      async function drain(rs) {
        const reader = rs.getReader(), out = [];
        while (true) { const { value, done } = await reader.read(); if (done) break; out.push(value); }
        return out;
      }
      const sjisStream = new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([0x93]));
          c.enqueue(new Uint8Array([0xFA, 0x96]));
          c.enqueue(new Uint8Array([0x7B, 0x8C, 0xEA]));
          c.close();
        }
      }).pipeThrough(new TextDecoderStream('shift_jis'));
      const decOut = (await drain(sjisStream)).join('');

      const encStream = new ReadableStream({
        start(c) {
          c.enqueue('A' + String.fromCharCode(0xD83D));
          c.enqueue(String.fromCharCode(0xDE00) + 'B' + String.fromCharCode(0xD800));
          c.close();
        }
      }).pipeThrough(new TextEncoderStream());
      const chunks = await drain(encStream);
      const flat = []; for (const ch of chunks) for (const b of ch) flat.push(b);
      return { decOut, flat };
    `),
  },
  {
    id: 'html_meta_charset_prescan',
    path: '/meta-sjis',
    run: async (tab) => tab.evalJson(`
      return { charset: document.characterSet, text: document.getElementById('t').textContent };
    `),
  },
  {
    id: 'http_content_type_charset',
    path: '/http-gb18030',
    run: async (tab) => tab.evalJson(`
      return { charset: document.characterSet, text: document.getElementById('t').textContent };
    `),
  },
  {
    id: 'bom_precedence_over_http',
    path: '/bom-wins',
    run: async (tab) => tab.evalJson(`
      return { charset: document.characterSet, text: document.getElementById('t').textContent };
    `),
  },
  {
    id: 'external_script_charset',
    path: '/scripts-page',
    run: async (tab) => tab.evalJson(`
      return { charset: document.characterSet, r1: window.R1, r2: window.R2, r3: window.R3 };
    `),
  },
  {
    id: 'form_accept_charset_get',
    path: '/form-get',
    run: async (tab) => {
      await tab.evalJson(`document.getElementById('b').click(); return true;`);
      for (let i = 0; i < 100; i++) {
        const cur = await tab.evalJson(`return { href: location.href, out: document.getElementById('out') ? document.getElementById('out').textContent : null };`);
        if (cur.ok && cur.v.out !== null) return cur;
        await sleep(20);
      }
      return tab.evalJson(`return { href: location.href, out: document.getElementById('out') ? document.getElementById('out').textContent : null };`);
    },
  },
  {
    id: 'form_accept_charset_post',
    path: '/form-post',
    run: async (tab) => {
      await tab.evalJson(`document.getElementById('b').click(); return true;`);
      for (let i = 0; i < 100; i++) {
        const cur = await tab.evalJson(`return { href: location.href, out: document.getElementById('out') ? document.getElementById('out').textContent : null };`);
        if (cur.ok && cur.v.out !== null) return cur;
        await sleep(20);
      }
      return tab.evalJson(`return { href: location.href, out: document.getElementById('out') ? document.getElementById('out').textContent : null };`);
    },
  },
  {
    id: 'fetch_response_text_utf8_strict',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      const r1 = await fetch('/api-utf8-bom-sjis-header');
      const t1 = await r1.text();
      const r2 = await fetch('/api-sjis');
      const t2 = await r2.text();
      return { t1, t1Code0: t1.charCodeAt(0), t2HasFFFD: t2.includes('\uFFFD'), t2 };
    `),
  },
  {
    id: 'xhr_charset_and_override_mime',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      function doXhr(url, override) {
        return new Promise((res, rej) => {
          const x = new XMLHttpRequest();
          x.open('GET', url);
          if (override) x.overrideMimeType(override);
          x.onload = () => {
            let lateErr = '';
            try { x.overrideMimeType('text/plain'); } catch (e) { lateErr = e.name; }
            res({ text: x.responseText, lateErr });
          };
          x.onerror = () => rej('xhr error');
          x.send();
        });
      }
      const sjis = await doXhr('/api-sjis', null);
      const iso = await doXhr('/api-iso2022jp', 'text/plain; charset=iso-2022-jp');
      const bom = await doXhr('/api-utf8-bom-sjis-header', null);
      return { sjis, iso, bom };
    `),
  },
  {
    id: 'blob_and_filereader',
    path: '/blank',
    run: async (tab) => tab.evalJson(`
      function readAsText(blob, enc) {
        return new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result);
          fr.onerror = () => rej(fr.error);
          if (enc === undefined) fr.readAsText(blob); else fr.readAsText(blob, enc);
        });
      }
      const blobBomText = await new Blob(['\uFEFFhi']).text();
      const sjisBlob = new Blob([new Uint8Array([0x93,0xFA,0x96,0x7B,0x8C,0xEA])]);
      const utf8BomBlob = new Blob([new Uint8Array([0xEF,0xBB,0xBF,0x63,0x61,0x66,0xC3,0xA9])]);
      const plainBlob = new Blob(['ok-utf8']);
      return {
        blobBomText,
        frSjis: await readAsText(sjisBlob, 'shift_jis'),
        frBomWins: await readAsText(utf8BomBlob, 'windows-1252'),
        frInvalidFallback: await readAsText(plainBlob, 'bogus-encoding-xyz'),
      };
    `),
  },
  {
    id: 'concurrent_isolation',
    path: null,
    runConcurrent: async (cdp, baseUrl) => {
      const [t1, t2] = await Promise.all([
        openTab(cdp, `${baseUrl}/meta-sjis`),
        openTab(cdp, `${baseUrl}/win1251-page`),
      ]);
      try {
        const [r1, r2] = await Promise.all([
          t1.evalJson(`return { cs: document.characterSet, text: document.getElementById('t').textContent };`),
          t2.evalJson(`return { cs: document.characterSet, text: document.getElementById('t').textContent };`),
        ]);
        return { ok: r1.ok && r2.ok, v: { sjis: r1.v, win1251: r2.v } };
      } finally {
        await Promise.all([t1.close(), t2.close()]);
      }
    },
  },
];

async function runSuite(engine, baseUrl, cases) {
  const results = {};
  for (const c of cases) {
    if (c.runConcurrent) {
      results[c.id] = await c.runConcurrent(engine.cdp, baseUrl);
    } else {
      const tab = await openTab(engine.cdp, `${baseUrl}${c.path}`);
      try {
        results[c.id] = await c.run(tab);
      } finally {
        await tab.close();
      }
    }
  }
  return results;
}

const activeCases = onlyCase ? CASES.filter(c => c.id === onlyCase) : CASES;
if (!activeCases.length) {
  console.error(`Unknown --case '${onlyCase}'`);
  process.exit(2);
}

const srv = await startFixtureServer();
let marrow = null, chrome = null;
try {
  marrow = await launchMarrow(marrowdBin);
  chrome = await launchChrome(chromiumBin);

  const [mRes, cRes] = await Promise.all([
    runSuite(marrow, srv.baseUrl, activeCases),
    runSuite(chrome, srv.baseUrl, activeCases),
  ]);

  let matched = 0, failed = 0, specDisagree = 0;
  const casesOut = [];
  for (const c of activeCases) {
    const mv = mRes[c.id];
    const cv = cRes[c.id];
    const mj = JSON.stringify(mv);
    const cj = JSON.stringify(cv);
    if (c.expectedSpec) {
      const marrowMatchesSpec = mv?.ok === true && JSON.stringify(mv.v) === JSON.stringify(c.expectedSpec);
      const chromeMatchesSpec = cv?.ok === true && JSON.stringify(cv.v) === JSON.stringify(c.expectedSpec);
      if (marrowMatchesSpec) {
        matched++;
        if (!chromeMatchesSpec) specDisagree++;
      } else {
        failed++;
      }
      casesOut.push({
        id: c.id,
        match: marrowMatchesSpec,
        marrow_matches_spec: marrowMatchesSpec,
        chromium_matches_spec: chromeMatchesSpec,
        note: c.specVsChromiumNote,
        expected_spec: c.expectedSpec,
        marrow: mv,
        chromium: cv,
      });
      console.log(`${marrowMatchesSpec ? (chromeMatchesSpec ? 'MATCH' : 'SPEC*') : 'DIFF '} ${c.id}${!chromeMatchesSpec ? ' (Marrow matches WHATWG spec; Chromium diverges — both recorded)' : ''}`);
      if (!marrowMatchesSpec) {
        console.log(`  marrow:   ${mj}`);
        console.log(`  expected: ${JSON.stringify(c.expectedSpec)}`);
      }
      continue;
    }
    const ok = mv?.ok === true && cv?.ok === true && mj === cj;
    if (ok) matched++; else failed++;
    casesOut.push({ id: c.id, match: ok, marrow: mv, chromium: cv });
    console.log(`${ok ? 'MATCH' : 'DIFF '} ${c.id}`);
    if (!ok) {
      console.log(`  marrow:   ${mj}`);
      console.log(`  chromium: ${cj}`);
    }
  }

  const report = {
    suite: 'marrow-encoding-parity',
    platform: `${process.platform}/${process.arch}`,
    marrow: { binary: marrow.binary, realpath: marrow.realpath, sha256: marrow.sha256, pid: marrow.pid, version: marrow.version },
    chromium: { binary: chrome.binary, realpath: chrome.realpath, sha256: chrome.sha256, pid: chrome.pid, version: chrome.version },
    total: activeCases.length,
    matched,
    failed,
    spec_vs_chromium_disagreements: specDisagree,
    cases: casesOut,
  };
  if (outPath) {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(resolve(outPath), JSON.stringify(report, null, 2));
  }
  console.log(`\nSummary: ${matched}/${activeCases.length} MATCH, ${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
} finally {
  if (marrow) await marrow.stop();
  if (chrome) await chrome.stop();
  await srv.close();
}
