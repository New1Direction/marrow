#!/usr/bin/env node
// Family 3: Live Tier 2 Marrow vs pinned Headless Chromium parity suite
// for Event Loop & Navigation:
// capture/target/bubble, {once: true} + re-entrant dispatch, listener removal/addition during dispatch,
// stopPropagation / stopImmediatePropagation / preventDefault / passive, nested dispatch,
// Promise microtask FIFO + queueMicrotask, MutationObserver vs Promise microtask order,
// timers + clearTimeout, AbortController + signal removal, HTTP redirects (with server request ledger),
// history traversal (pushState/replaceState/back/forward/popstate), iframe context + postMessage,
// and stale callback cancellation across navigation.

import { resolve } from 'node:path';
import {
  DEFAULT_CHROMIUM,
  assertDistinctEngines,
  assertMarrowTier2Tree,
  compareSuiteResults,
  launchMarrowTier2,
  launchPinnedChromium,
  loadKnownDiscrepancies,
  openFreshSession,
  runObservedCase,
  startFixtureServer,
  summarizeEngineMeta,
  writeReport,
} from './lib/harness.mjs';

function makeHtml(title, body = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
}

function buildInPageCases(baseUrl) {
  return [
    {
      caseId: 'ev3_01_capture_target_bubble_and_phase_order',
      expr: `() => {
        const outer = document.createElement('div');
        const mid = document.createElement('div');
        const inner = document.createElement('button');
        outer.appendChild(mid);
        mid.appendChild(inner);
        document.body.appendChild(outer);
        const log = [];
        outer.addEventListener('ping', e => log.push('outer:cap:' + e.eventPhase), true);
        outer.addEventListener('ping', e => log.push('outer:bub:' + e.eventPhase), false);
        mid.addEventListener('ping', e => log.push('mid:cap:' + e.eventPhase), true);
        mid.addEventListener('ping', e => log.push('mid:bub:' + e.eventPhase), false);
        inner.addEventListener('ping', e => log.push('inner:bub:' + e.eventPhase), false);
        inner.addEventListener('ping', e => log.push('inner:cap:' + e.eventPhase), true);
        const ev = new CustomEvent('ping', { bubbles: true, cancelable: true, detail: 42 });
        const ret = inner.dispatchEvent(ev);
        const afterPhase = ev.eventPhase;
        const afterCur = ev.currentTarget;
        outer.remove();
        return { ret, afterPhase, afterCur, log };
      }`,
    },
    {
      caseId: 'ev3_02_once_handler_and_reentrant_dispatch',
      expr: `() => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        let calls = 0;
        const log = [];
        el.addEventListener('go', () => {
          calls++;
          log.push('once:' + calls);
          // Re-entrant dispatch MUST NOT re-invoke the {once: true} handler!
          if (calls === 1) el.dispatchEvent(new Event('go'));
        }, { once: true });
        el.addEventListener('go', () => log.push('persist:' + calls));
        el.dispatchEvent(new Event('go'));
        el.dispatchEvent(new Event('go'));
        el.remove();
        return { calls, log };
      }`,
    },
    {
      caseId: 'ev3_03_removal_addition_and_cancellation',
      expr: `() => {
        const par = document.createElement('div');
        const child = document.createElement('span');
        par.appendChild(child);
        document.body.appendChild(par);
        const log = [];
        const l2 = () => log.push('l2');
        const late = () => log.push('late');
        child.addEventListener('x', () => {
          log.push('l1');
          child.removeEventListener('x', l2);
          child.addEventListener('x', late);
        });
        child.addEventListener('x', l2);
        child.dispatchEvent(new Event('x'));
        child.dispatchEvent(new Event('x'));

        // stopPropagation vs stopImmediatePropagation & preventDefault
        const cLog = [];
        par.addEventListener('stop', () => cLog.push('par'));
        child.addEventListener('stop', e => { cLog.push('c1'); e.stopPropagation(); e.preventDefault(); });
        child.addEventListener('stop', () => cLog.push('c2'));
        const r1 = child.dispatchEvent(new Event('stop', { bubbles: true, cancelable: true }));

        const iLog = [];
        child.addEventListener('imm', e => { iLog.push('i1'); e.stopImmediatePropagation(); });
        child.addEventListener('imm', () => iLog.push('i2'));
        const r2 = child.dispatchEvent(new Event('imm', { bubbles: true, cancelable: false }));

        const pLog = [];
        child.addEventListener('pass', e => { e.preventDefault(); pLog.push(e.defaultPrevented); }, { passive: true });
        const r3 = child.dispatchEvent(new Event('pass', { cancelable: true }));

        par.remove();
        return { log, cLog, r1, iLog, r2, pLog, r3 };
      }`,
    },
    {
      caseId: 'ev3_04_nested_dispatch_and_promise_microtask_fifo',
      expr: `async () => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        const log = [];
        el.addEventListener('outer', () => {
          log.push('outer:start');
          Promise.resolve().then(() => {
            log.push('m1');
            Promise.resolve().then(() => log.push('m1.1'));
          });
          queueMicrotask(() => log.push('m2'));
          el.dispatchEvent(new Event('inner'));
          log.push('outer:end');
        });
        el.addEventListener('inner', () => {
          log.push('inner:sync');
          Promise.resolve().then(() => log.push('m3'));
        });
        el.dispatchEvent(new Event('outer'));
        log.push('after:dispatch');
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        el.remove();
        return log;
      }`,
    },
    {
      caseId: 'ev3_05_mutation_observer_and_promise_microtask_order',
      expr: `async () => {
        const box = document.createElement('div');
        document.body.appendChild(box);
        const log = [];
        const mo = new MutationObserver(recs => log.push('mo:' + recs.length));
        mo.observe(box, { childList: true });
        Promise.resolve().then(() => log.push('p1'));
        box.appendChild(document.createElement('span'));
        Promise.resolve().then(() => log.push('p2'));
        await Promise.resolve();
        await Promise.resolve();
        mo.disconnect();
        box.remove();
        return log;
      }`,
    },
    {
      caseId: 'ev3_06_timers_deterministic_order_and_clearTimeout',
      expr: `async () => {
        const log = [];
        const cancelled = setTimeout(() => log.push('NEVER'), 10);
        clearTimeout(cancelled);
        await new Promise(resolve => {
          setTimeout(() => log.push('t_slow'), 45);
          setTimeout(() => {
            log.push('t_fast');
            Promise.resolve().then(() => log.push('t_fast_micro'));
          }, 5);
          setTimeout(() => {
            log.push('t_done');
            resolve();
          }, 70);
        });
        return log;
      }`,
    },
    {
      caseId: 'ev3_07_abort_controller_signal_and_listener_teardown',
      expr: `() => {
        const el = document.createElement('div');
        const ac = new AbortController();
        const log = [];
        ac.signal.addEventListener('abort', () => log.push('aborted:' + ac.signal.reason));
        el.addEventListener('hit', () => log.push('el:hit'), { signal: ac.signal });
        el.dispatchEvent(new Event('hit'));
        ac.abort('stop-now');
        // Second abort is a no-op; listener was removed; adding with aborted signal is ignored!
        ac.abort('second');
        el.addEventListener('hit', () => log.push('el:late'), { signal: ac.signal });
        el.dispatchEvent(new Event('hit'));
        const pre = AbortSignal.abort('pre');
        let threw = null;
        try { pre.throwIfAborted(); } catch (e) { threw = e; }
        return { aborted: ac.signal.aborted, reason: ac.signal.reason, preAborted: pre.aborted, threw, log };
      }`,
    },
    {
      caseId: 'ev3_08_history_pushState_replaceState_back_forward',
      expr: `async () => {
        const startLen = history.length;
        const pops = [];
        const onPop = (e) => pops.push({ path: location.pathname + location.search, state: e.state });
        window.addEventListener('popstate', onPop);
        history.pushState({ step: 1 }, '', '/step1?a=1');
        const s1 = { path: location.pathname + location.search, state: history.state, delta: history.length - startLen };
        history.pushState({ step: 2 }, '', '/step2');
        history.replaceState({ step: 2, replaced: true }, '', '/step2r');
        const s2 = { path: location.pathname + location.search, state: history.state, delta: history.length - startLen };

        await new Promise(r => {
          const h = () => { window.removeEventListener('popstate', h); r(); };
          window.addEventListener('popstate', h);
          history.back();
        });
        const afterBack = { path: location.pathname + location.search, state: history.state };

        await new Promise(r => {
          const h = () => { window.removeEventListener('popstate', h); r(); };
          window.addEventListener('popstate', h);
          history.forward();
        });
        const afterFwd = { path: location.pathname + location.search, state: history.state };
        window.removeEventListener('popstate', onPop);
        return { s1, s2, afterBack, afterFwd, pops };
      }`,
    },
    {
      caseId: 'ev3_09_iframe_context_isolation_and_postMessage',
      expr: `async () => {
        window.__parentTag = 'P';
        const ifr = document.createElement('iframe');
        ifr.src = '${baseUrl}/frame.html';
        const loaded = new Promise(resolve => { ifr.addEventListener('load', () => resolve(), { once: true }); });
        const msgP = new Promise(resolve => {
          const h = (e) => {
            if (e.data && e.data.from === 'iframe') {
              window.removeEventListener('message', h);
              resolve(e.data);
            }
          };
          window.addEventListener('message', h);
        });
        document.body.appendChild(ifr);
        await loaded;
        const frameText = ifr.contentDocument.getElementById('ft').textContent;
        const isolated = ifr.contentWindow.__parentTag === undefined && ifr.contentWindow.__frameTag === 'F';
        ifr.contentWindow.postMessage({ ask: 21 }, '*');
        const reply = await msgP;
        ifr.remove();
        return { frameText, isolated, reply };
      }`,
    },
  ];
}

async function runRedirectAndStaleNavCases(engine, srv) {
  const results = new Map();

  // Case 10: HTTP redirect chain 302 -> 307 -> 200 (verifies final URL, page content, and server request ledger!)
  srv.clearRequests();
  const sRedir = await openFreshSession(engine.cdp, srv.url('/redir1'));
  try {
    const obs = await runObservedCase(engine.cdp, sRedir.sessionId, `() => ({
      path: location.pathname + location.search,
      title: document.title,
      bodyText: document.getElementById('final')?.textContent || null,
    })`);
    const paths = srv.requests.map(r => `${r.method}:${r.url}`);
    results.set('ev3_10_http_redirect_chain_302_307_200', {
      raw: obs.raw,
      decoded: { page: obs.decoded, requestLedger: paths },
    });
  } finally {
    await sRedir.close();
  }

  // Case 11: Stale callback cancellation across navigation!
  // Page A schedules a 40ms timer that would set localStorage['stale_fired'] = 'YES';
  // Immediately navigate to Page B, wait 100ms, verify stale timer from Page A NEVER ran!
  const sNav = await openFreshSession(engine.cdp, srv.url('/nav_a'));
  try {
    await runObservedCase(engine.cdp, sNav.sessionId, `() => {
      localStorage.removeItem('stale_fired');
      setTimeout(() => { localStorage.setItem('stale_fired', 'YES'); }, 35);
      return 'armed';
    }`);
    await engine.cdp.navigate(srv.url('/nav_b'), sNav.sessionId);
    const obs = await runObservedCase(engine.cdp, sNav.sessionId, `async () => {
      await new Promise(r => setTimeout(r, 90));
      return {
        path: location.pathname,
        title: document.title,
        staleFired: localStorage.getItem('stale_fired'),
        marker: window.__pageMarker || null,
      };
    }`);
    results.set('ev3_11_stale_callback_cancelled_on_navigation', obs);
  } finally {
    await sNav.close();
  }

  return results;
}

function parseArgs(argv) {
  const opts = {
    marrowd: null,
    chromium: DEFAULT_CHROMIUM,
    out: null,
    discrepancies: resolve('tools/verify/base_discrepancies.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--marrowd') opts.marrowd = argv[++i];
    else if (a === '--chromium') opts.chromium = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--discrepancies') opts.discrepancies = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.marrowd) throw new Error('Required: --marrowd <path>');
  return opts;
}

async function runAllOnEngine(engine, srv, inPageCases) {
  const results = new Map();
  const sess = await openFreshSession(engine.cdp, srv.url('/base.html'));
  try {
    for (const tc of inPageCases) {
      const obs = await runObservedCase(engine.cdp, sess.sessionId, tc.expr);
      results.set(tc.caseId, obs);
    }
  } finally {
    await sess.close();
  }
  const navRes = await runRedirectAndStaleNavCases(engine, srv);
  for (const [k, v] of navRes) results.set(k, v);
  return results;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const known = loadKnownDiscrepancies(opts.discrepancies, 'family3_events_nav');
  const srv = await startFixtureServer((req, res) => {
    if (req.url === '/redir1') {
      res.writeHead(302, { Location: '/redir2?hop=1', 'Cache-Control': 'no-store' });
      res.end('');
      return;
    }
    if (req.url === '/redir2?hop=1') {
      res.writeHead(307, { Location: '/final?hop=2', 'Cache-Control': 'no-store' });
      res.end('');
      return;
    }
    if (req.url === '/final?hop=2') {
      const buf = Buffer.from(makeHtml('Redirect Final', '<p id="final">landed-ok</p>'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    if (req.url === '/frame.html') {
      const html = makeHtml('Child Frame', `<div id="ft">inside-frame</div><script>
        window.__frameTag = 'F';
        window.addEventListener('message', (e) => {
          if (e.data && typeof e.data.ask === 'number') {
            parent.postMessage({ from: 'iframe', ans: e.data.ask * 2 }, '*');
          }
        });
      </script>`);
      const buf = Buffer.from(html, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    if (req.url === '/nav_a') {
      const buf = Buffer.from(makeHtml('Page A', '<script>window.__pageMarker = "A";</script>'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    if (req.url === '/nav_b') {
      const buf = Buffer.from(makeHtml('Page B', '<script>window.__pageMarker = "B";</script>'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    const buf = Buffer.from(makeHtml('Events Base', ''), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
    res.end(buf);
  });

  const inPageCases = buildInPageCases(srv.url(''));
  const allCases = [
    ...inPageCases,
    { caseId: 'ev3_10_http_redirect_chain_302_307_200' },
    { caseId: 'ev3_11_stale_callback_cancelled_on_navigation' },
  ];

  const engines = [];
  try {
    const chromium = await launchPinnedChromium(opts.chromium);
    engines.push(chromium);
    const marrow = await launchMarrowTier2(opts.marrowd, 'candidate_tier2');
    engines.push(marrow);
    assertDistinctEngines(marrow, chromium);

    const crRes = await runAllOnEngine(chromium, srv, inPageCases);
    const mwRes = await runAllOnEngine(marrow, srv, inPageCases);

    const mwFinalTree = assertMarrowTier2Tree(marrow, 'post-run');
    const crFinalTree = chromium.checkTree();
    const cmp = compareSuiteResults('family3_events_nav', allCases, mwRes, crRes, known);

    const report = {
      schemaVersion: 'marrow.verify.family_parity.v1',
      family: 'family3_events_nav',
      timestamp: new Date().toISOString(),
      engines: {
        marrow_tier2: summarizeEngineMeta(marrow, mwFinalTree),
        chromium: summarizeEngineMeta(chromium, crFinalTree),
      },
      comparison: cmp,
    };
    writeReport(opts.out, report);
    console.log(JSON.stringify({
      family: 'family3_events_nav',
      allPass: cmp.allPass,
      matched: cmp.matched,
      inventoried: cmp.inventoried,
      mismatched: cmp.mismatched,
      total: cmp.total,
      mismatches: cmp.mismatches,
    }, null, 2));
    if (!cmp.allPass) process.exit(1);
  } finally {
    for (const e of engines) { try { await e.stop(); } catch {} }
    await srv.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
