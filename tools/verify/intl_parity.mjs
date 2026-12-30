#!/usr/bin/env node
// Real-browser Marrow Tier 2 vs pinned Chromium parity suite for `marrow-intl`.
//
// Tests:
//  1. All 5 Section 3 Intl probes + 8 held-out multilingual CLDR/IANA/UAX29/error cases
//  2. Emulated locale + timezone with no-argument Date/Number/String prototype methods
//  3. Real SSR React 18 hydrateRoot multilingual page (fr-CA / America/Toronto):
//     verifies identical rendered text, zero React #418/#423 hydration errors, retained DOM node
//     identity (===), and identical post-click state updates against pinned Chromium
//  4. Concurrent multi-profile isolation (fr-CA/America/Toronto vs ja-JP/Asia/Tokyo simultaneously)
//  5. Supports single-case replay (`--case <id>`) and strict binary provenance reporting.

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

const fixturesDir = resolve(repoDir, 'bench/compare/fixtures');
const reactJs = readFileSync(resolve(fixturesDir, 'react.js'), 'utf8');
const reactDomJs = readFileSync(resolve(fixturesDir, 'react-dom.js'), 'utf8');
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
  const workDir = mkdtempSync(`${tmpdir()}/marrow-intl-p-`);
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
  const workDir = mkdtempSync(`${tmpdir()}/chrome-intl-p-`);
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

function buildSsrReactHtml() {
  const nbsp = '\u00A0';
  const initHtml =
    `<main id="app">` +
      `<h1 id="title">juillet</h1>` +
      `<p id="price">1${nbsp}234,50${nbsp}$${nbsp}US</p>` +
      `<p id="dst">11:00 / 12:00</p>` +
      `<p id="plural">few</p>` +
      `<p id="rel">hier</p>` +
      `<p id="list">un, deux et trois</p>` +
      `<p id="grapheme">2:11</p>` +
      `<button id="inc" type="button">items:2</button>` +
    `</main>`;
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><title>Intl SSR Hydration</title></head><body>` +
    `<div id="root">${initHtml}</div>` +
    `<script>${reactJs}</script><script>${reactDomJs}</script>` +
    `<script>
      window.__hydErrors = [];
      const origErr = console.error;
      console.error = function() { window.__hydErrors.push([].slice.call(arguments).join(' ')); if (origErr) origErr.apply(console, arguments); };
      window.__origBtn = document.getElementById('inc');
      window.__origPrice = document.getElementById('price');
      const e = React.createElement;
      function App() {
        const [count, setCount] = React.useState(2);
        const nf = new Intl.NumberFormat('fr-CA', { style: 'currency', currency: 'USD' });
        const dtf = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        const fm = new Intl.DateTimeFormat('fr', { timeZone: 'UTC', month: 'long' });
        const pr = new Intl.PluralRules('pl');
        const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
        const lf = new Intl.ListFormat('fr', { type: 'conjunction' });
        const seg = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment('\\u{1F468}\\u200D\\u{1F469}\\u200D\\u{1F467}\\u200D\\u{1F466}X')];
        return e('main', { id: 'app' },
          e('h1', { id: 'title' }, fm.format(new Date('2026-07-01T00:00:00Z'))),
          e('p', { id: 'price' }, nf.format(1234.5 * (count / 2))),
          e('p', { id: 'dst' }, dtf.format(new Date('2026-01-01T16:00:00Z')) + ' / ' + dtf.format(new Date('2026-07-01T16:00:00Z'))),
          e('p', { id: 'plural' }, pr.select(count)),
          e('p', { id: 'rel' }, rtf.format(-1, 'day')),
          e('p', { id: 'list' }, lf.format(['un', 'deux', 'trois'])),
          e('p', { id: 'grapheme' }, seg.length + ':' + seg[1].index),
          e('button', { id: 'inc', type: 'button', onClick: () => setCount(c => c + 3) }, 'items:' + count)
        );
      }
      ReactDOM.hydrateRoot(document.getElementById('root'), e(App));
      window.__hydrated = true;
    </script></body></html>`;
}

const CASES = [
  {
    id: 's3_toronto_dst',
    expr: `(() => {
      const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      return { jan: f.format(new Date('2026-01-01T16:00:00Z')), jul: f.format(new Date('2026-07-01T16:00:00Z')) };
    })()`
  },
  {
    id: 's3_french_july',
    expr: `new Intl.DateTimeFormat('fr', { timeZone: 'UTC', month: 'long' }).format(new Date('2026-07-01T00:00:00Z'))`
  },
  {
    id: 's3_polish_plural_2',
    expr: `new Intl.PluralRules('pl').select(2)`
  },
  {
    id: 's3_grapheme_family_x',
    expr: `(() => {
      const s = '\\u{1F468}\\u200D\\u{1F469}\\u200D\\u{1F467}\\u200D\\u{1F466}X';
      const seg = new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s);
      const arr = [...seg].map(x => ({ segment: x.segment, index: x.index, len: x.segment.length }));
      return { arr, c0: seg.containing(0)?.index, c5: seg.containing(5)?.index, c11: seg.containing(11)?.segment };
    })()`
  },
  {
    id: 's3_fr_ca_usd',
    expr: `(() => {
      const f = new Intl.NumberFormat('fr-CA', { style: 'currency', currency: 'USD' });
      const s = f.format(1234.5);
      return { s, units: [...s].map(c => c.charCodeAt(0)), parts: f.formatToParts(1234.5) };
    })()`
  },
  {
    id: 'dst_half_hour_and_transitions',
    expr: `(() => {
      const f1 = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const f2 = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kathmandu', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const f3 = new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Lord_Howe', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const f4 = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      return {
        ist: f1.format(new Date('2026-01-01T00:00:00Z')),
        npt: f2.format(new Date('2026-01-01T00:00:00Z')),
        lh_jan: f3.format(new Date('2026-01-01T00:00:00Z')),
        lh_jul: f3.format(new Date('2026-07-01T00:00:00Z')),
        ny_pre: f4.format(new Date('2026-03-08T06:59:00Z')),
        ny_post: f4.format(new Date('2026-03-08T07:00:00Z')),
      };
    })()`
  },
  {
    id: 'multilingual_numbers_indian_de_ja',
    expr: `({
      en_in: new Intl.NumberFormat('en-IN').format(1234567.89),
      de_eur: new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234.5),
      ja_jpy: new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(12345),
      en_pct: new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(0.125),
      en_cmp: new Intl.NumberFormat('en-US', { notation: 'compact' }).format(1250000),
    })`
  },
  {
    id: 'plurals_ar_ru_pl_en_ord',
    expr: `(() => {
      const ar = new Intl.PluralRules('ar');
      const ru = new Intl.PluralRules('ru');
      const pl = new Intl.PluralRules('pl');
      const eo = new Intl.PluralRules('en', { type: 'ordinal' });
      return {
        ar: [0, 1, 2, 3, 11, 100].map(n => ar.select(n)),
        ru: [1, 2, 5, 21, 22, 25].map(n => ru.select(n)),
        pl: [1, 2, 5, 22, 25].map(n => pl.select(n)),
        eo: [1, 2, 3, 4, 11, 21, 22, 23].map(n => eo.select(n)),
      };
    })()`
  },
  {
    id: 'relative_list_display_locale_meta',
    expr: `({
      rt_fr: new Intl.RelativeTimeFormat('fr', { numeric: 'auto' }).format(-1, 'day'),
      rt_de: new Intl.RelativeTimeFormat('de', { numeric: 'auto' }).format(1, 'day'),
      lf_fr: new Intl.ListFormat('fr', { type: 'conjunction' }).format(['un', 'deux', 'trois']),
      lf_en_or: new Intl.ListFormat('en', { type: 'disjunction' }).format(['a', 'b', 'c']),
      dn_fr_jp: new Intl.DisplayNames('fr', { type: 'region' }).of('JP'),
      dn_de_us: new Intl.DisplayNames('de', { type: 'region' }).of('US'),
      ar_dir: new Intl.Locale('ar').getTextInfo().direction,
      en_dir: new Intl.Locale('en').getTextInfo().direction,
      fr_wk: new Intl.Locale('fr-FR').getWeekInfo().firstDay,
      us_wk: new Intl.Locale('en-US').getWeekInfo().firstDay,
      max_ar: new Intl.Locale('ar').maximize().toString(),
      min_en: new Intl.Locale('en-Latn-US').minimize().toString(),
    })`
  },
  {
    id: 'word_sentence_combining_surrogates',
    expr: `(() => {
      const ws = [...new Intl.Segmenter('en', { granularity: 'word' }).segment("Hello, don't stop 42!")].filter(x => x.isWordLike).map(x => [x.segment, x.index]);
      const ss = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment('First. Second? Third!')].map(x => x.segment);
      const gs = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment('e\\u0301\\u{1F600}a')].map(x => [x.segment, x.index]);
      return { ws, ss, gs };
    })()`
  },
  {
    id: 'collator_and_prototype_methods',
    expr: `({
      num: new Intl.Collator('en', { numeric: true }).compare('item2', 'item10') < 0,
      base_eq: new Intl.Collator('fr', { sensitivity: 'base' }).compare('café', 'cafe') === 0,
      var_ne: new Intl.Collator('fr', { sensitivity: 'variant' }).compare('café', 'cafe') !== 0,
      num_tls: (1234.5).toLocaleString('de-DE'),
      date_tlds: new Date('2026-07-01T00:00:00Z').toLocaleDateString('fr', { timeZone: 'UTC', month: 'long', year: 'numeric' }),
      inv_date: new Date(NaN).toLocaleString('en-US'),
      str_lc: 'café'.localeCompare('cafe', 'fr', { sensitivity: 'base' }) === 0,
    })`
  },
  {
    id: 'errors_invalid_tags_tz_options',
    expr: `(() => {
      const catchName = fn => { try { fn(); return 'OK'; } catch (e) { return e.name; } };
      return {
        bad_tag: catchName(() => Intl.getCanonicalLocales('en_US')),
        bad_tz: catchName(() => new Intl.DateTimeFormat('en', { timeZone: 'Mars/Olympus' })),
        no_cur: catchName(() => new Intl.NumberFormat('en', { style: 'currency' })),
        bad_cur: catchName(() => new Intl.NumberFormat('en', { style: 'currency', currency: '12' })),
        no_type_dn: catchName(() => new Intl.DisplayNames('en')),
        bad_dt: catchName(() => new Intl.DateTimeFormat('en').format(NaN)),
      };
    })()`
  },
  {
    id: 'emulated_locale_tz_noarg_prototypes',
    locale: 'fr-CA',
    tz: 'America/Toronto',
    expr: `(() => {
      const jan = new Date('2026-01-01T16:00:00Z');
      const jul = new Date('2026-07-01T16:00:00Z');
      return {
        dtf_tz: new Intl.DateTimeFormat().resolvedOptions().timeZone,
        jan_h: jan.getHours(),
        jul_h: jul.getHours(),
        jan_off: jan.getTimezoneOffset(),
        jul_off: jul.getTimezoneOffset(),
        num_noarg: (1234.5).toLocaleString(),
      };
    })()`
  },
];

async function evalExpr(cdp, sessionId, expr) {
  const r = await cdp.send('Runtime.evaluate', {
    expression: `JSON.stringify((() => { try { return { ok: true, value: (${expr}) }; } catch (e) { return { ok: false, name: e && e.name, message: String(e) }; } })())`,
    returnByValue: true,
  }, sessionId);
  if (r.exceptionDetails) return { ok: false, exceptionDetails: r.exceptionDetails };
  return JSON.parse(r.result.value);
}

async function runSuite(engine, baseUrl) {
  const results = {};
  const { browserContextId } = await engine.cdp.send('Target.createBrowserContext');
  const { targetId } = await engine.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await engine.cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await engine.cdp.send('Page.enable', {}, sessionId);
  await engine.cdp.navigate(`${baseUrl}/blank`, sessionId, 10000);

  for (const c of CASES) {
    if (onlyCase && onlyCase !== c.id) continue;
    await engine.cdp.send('Emulation.setLocaleOverride', { locale: c.locale || 'en-US' }, sessionId).catch(() => {});
    await engine.cdp.send('Emulation.setTimezoneOverride', { timezoneId: c.tz || 'UTC' }, sessionId).catch(() => {});
    results[c.id] = await evalExpr(engine.cdp, sessionId, c.expr);
  }

  if (!onlyCase || onlyCase === 'ssr_react_multilingual_hydration') {
    await engine.cdp.send('Emulation.setLocaleOverride', { locale: 'fr-CA' }, sessionId).catch(() => {});
    await engine.cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Toronto' }, sessionId).catch(() => {});
    await engine.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId).catch(() => {});
    await engine.cdp.navigate(`${baseUrl}/ssr-intl`, sessionId, 15000);
    await sleep(250);
    const before = await evalExpr(engine.cdp, sessionId, `({
      hydrated: !!window.__hydrated,
      hydErrors: window.__hydErrors,
      btnSame: document.getElementById('inc') === window.__origBtn,
      priceSame: document.getElementById('price') === window.__origPrice,
      text: document.getElementById('app').textContent,
    })`);
    await evalExpr(engine.cdp, sessionId, `(document.getElementById('inc').click(), true)`);
    await sleep(100);
    const after = await evalExpr(engine.cdp, sessionId, `({
      hydErrors: window.__hydErrors,
      btnSame: document.getElementById('inc') === window.__origBtn,
      text: document.getElementById('app').textContent,
      plural: document.getElementById('plural').textContent,
      price: document.getElementById('price').textContent,
    })`);
    results.ssr_react_multilingual_hydration = { ok: true, value: { before: before.value, after: after.value } };
  }

  try { await engine.cdp.send('Target.closeTarget', { targetId }); } catch {}
  try { await engine.cdp.send('Target.disposeBrowserContext', { browserContextId }); } catch {}

  // Concurrent isolated profile check (2 separate BrowserContexts simultaneously)
  if (!onlyCase || onlyCase === 'concurrent_profile_isolation') {
    const bc1 = (await engine.cdp.send('Target.createBrowserContext')).browserContextId;
    const bc2 = (await engine.cdp.send('Target.createBrowserContext')).browserContextId;
    const t1 = (await engine.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: bc1 })).targetId;
    const t2 = (await engine.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: bc2 })).targetId;
    const s1 = (await engine.cdp.send('Target.attachToTarget', { targetId: t1, flatten: true })).sessionId;
    const s2 = (await engine.cdp.send('Target.attachToTarget', { targetId: t2, flatten: true })).sessionId;
    await Promise.all([
      engine.cdp.send('Page.enable', {}, s1),
      engine.cdp.send('Page.enable', {}, s2),
    ]);
    await Promise.all([
      engine.cdp.navigate(`${baseUrl}/blank`, s1, 10000),
      engine.cdp.navigate(`${baseUrl}/blank`, s2, 10000),
    ]);
    await Promise.all([
      engine.cdp.send('Emulation.setLocaleOverride', { locale: 'fr-CA' }, s1),
      engine.cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Toronto' }, s1),
      engine.cdp.send('Emulation.setLocaleOverride', { locale: 'ja-JP' }, s2),
      engine.cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' }, s2),
    ]);
    const [r1, r2] = await Promise.all([
      evalExpr(engine.cdp, s1, `({ tz: new Intl.DateTimeFormat().resolvedOptions().timeZone, loc: new Intl.NumberFormat().resolvedOptions().locale, h: new Date('2026-01-01T16:00:00Z').getHours() })`),
      evalExpr(engine.cdp, s2, `({ tz: new Intl.DateTimeFormat().resolvedOptions().timeZone, loc: new Intl.NumberFormat().resolvedOptions().locale, h: new Date('2026-01-01T16:00:00Z').getHours() })`),
    ]);
    results.concurrent_profile_isolation = { ok: true, value: { p1: r1.value, p2: r2.value } };
    for (const tid of [t1, t2]) try { await engine.cdp.send('Target.closeTarget', { targetId: tid }); } catch {}
    for (const bid of [bc1, bc2]) try { await engine.cdp.send('Target.disposeBrowserContext', { browserContextId: bid }); } catch {}
  }

  return results;
}

const ssrHtml = buildSsrReactHtml();
const srv = createServer((req, res) => {
  if (req.url === '/ssr-intl') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(ssrHtml);
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('<!doctype html><html><body>ok</body></html>');
  }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${srv.address().port}`;

const marrow = await launchMarrow(marrowdBin);
const chrome = await launchChrome(chromiumBin);
try {
  const mRes = await runSuite(marrow, baseUrl);
  const cRes = await runSuite(chrome, baseUrl);
  let passed = 0, failed = 0;
  const diffs = [];
  for (const id of Object.keys(mRes)) {
    const mStr = JSON.stringify(mRes[id]);
    const cStr = JSON.stringify(cRes[id]);
    if (mStr === cStr) {
      passed++;
      console.log(`[MATCH] ${id}`);
    } else {
      failed++;
      console.log(`[FAIL ] ${id}\n  marrow: ${mStr}\n  chrome: ${cStr}`);
      diffs.push({ id, marrow: mRes[id], chromium: cRes[id] });
    }
  }
  const report = {
    schemaVersion: 'marrow.fourlibs.intl_parity.v1',
    timestamp: new Date().toISOString(),
    platform: `${process.platform}/${process.arch}`,
    marrow: { binary: marrow.binary, sha256: marrow.sha256, pid: marrow.pid, version: marrow.version },
    chromium: { binary: chrome.binary, sha256: chrome.sha256, pid: chrome.pid, version: chrome.version },
    passed, failed, diffs,
    results: { marrow: mRes, chromium: cRes },
  };
  if (outPath) {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(resolve(outPath), JSON.stringify(report, null, 2) + '\n');
  }
  console.log(`=== intl_parity (${process.platform}/${process.arch}): passed=${passed} failed=${failed} ===`);
  process.exitCode = failed === 0 ? 0 : 1;
} finally {
  await marrow.stop();
  await chrome.stop();
  srv.close();
}
