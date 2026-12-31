// End-to-end gate for State Effects ledger & Idempotency deduplication. usage: effects.js WORKDIR
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');

const [dir] = process.argv.slice(2);
const root = __dirname + '/../..';
const sock = dir + '/m.sock';
const vault = dir + '/v.db';
const log = dir + '/marrowd.log';
const KEY = 'effects-gate-master-key-1234';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp ? want.test(g) : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) ok++;
  else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 800)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cli = (...a) => new Promise(resolve => {
  const p = spawn(root + '/build/marrow', ['--socket', sock, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  const t = setTimeout(() => p.kill('SIGKILL'), 20000);
  const parse = s => { try { return JSON.parse(s); } catch { return null; } };
  p.on('close', code => {
    clearTimeout(t);
    resolve({ code, out: out.trim(), err: err.trim(), json: parse(out), errJson: parse(err) });
  });
});
const mcpRun = (input) => new Promise((resolve, reject) => {
  const p = spawn(root + '/build/marrow', ['--socket', sock, 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('mcp timeout: ' + err)); }, 15000);
  p.on('close', () => {
    clearTimeout(t);
    try { resolve(out.trim().split('\n').filter(Boolean).map(JSON.parse)); } catch (e) { reject(e); }
  });
  p.stdin.end(input);
});
const rpcOnce = (payload, timeoutMs = 10000) => new Promise((resolve, reject) => {
  const s = net.connect(sock);
  let buf = '';
  const t = setTimeout(() => { s.destroy(); reject(new Error('rpc timeout')); }, timeoutMs);
  s.on('data', d => {
    buf += d;
    const nl = buf.indexOf('\n');
    if (nl >= 0) {
      clearTimeout(t);
      s.end();
      try { resolve(JSON.parse(buf.slice(0, nl))); } catch (e) { reject(e); }
    }
  });
  s.on('error', e => { clearTimeout(t); reject(e); });
  s.write(JSON.stringify(payload) + '\n');
});

let daemon;
const startDaemon = async () => {
  const fd = fs.openSync(log, 'a', 0o600);
  daemon = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, '--max-workers', '8', '--threads', '4', '--settle-ms', '200'], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(r => daemon.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 150; i++) {
    if (fs.existsSync(sock)) {
      try {
        const pong = await rpcOnce({ jsonrpc: '2.0', id: 0, method: 'stats', params: {} }, 250);
        if (pong && pong.result) return;
      } catch {}
    }
    await sleep(25);
  }
  throw new Error('marrowd did not become ready on ' + sock);
};
const stopDaemon = async (sig = 'SIGTERM') => {
  if (!daemon) return;
  daemon.kill(sig);
  const code = await daemon.done;
  daemon = null;
  return code;
};

// Instrumented HTTP fixture server
const counts = { ping: 0, charge: 0, checkout: 0, clickSide: 0, batch: 0 };
const readBody = req => new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => r(b)); });

const mainPage = `<!doctype html><html><head><title>Effects Lab</title></head><body>
  <h1>Effects Lab</h1>
  <div id="box" data-state="init">Box</div>
  <p id="msg">Initial text</p>
  <span id="removable">Remove me</span>
  <ul id="list"><li>Seed</li></ul>
  <p id="click-count">0</p>
  <div id="delayed-box" style="display:none">Delayed Ready</div>
  <button id="noop" type="button">Noop</button>
  <button id="noop-attr" type="button">Noop Attr</button>
  <button id="dom-add" type="button">Add</button>
  <button id="dom-remove" type="button">Remove</button>
  <button id="dom-attr" type="button">Attr</button>
  <button id="dom-text" type="button">Text</button>
  <button id="store-local-set" type="button">LS Set</button>
  <button id="store-local-noop" type="button">LS Noop</button>
  <button id="store-local-remove" type="button">LS Remove</button>
  <button id="store-local-clear" type="button">LS Clear</button>
  <button id="store-session-set" type="button">SS Set</button>
  <button id="store-session-clear" type="button">SS Clear</button>
  <button id="cookie-set" type="button">Cookie Set</button>
  <button id="cookie-noop" type="button">Cookie Noop</button>
  <button id="cookie-del" type="button">Cookie Del</button>
  <button id="cookie-del-missing" type="button">Cookie Del Missing</button>
  <button id="only-fetch" type="button">Only Fetch</button>
  <button id="many-fetch" type="button">Many Fetch</button>
  <button id="fail-fetch" type="button">Fail Fetch</button>
  <button id="spa-push" type="button">SPA Push</button>
  <button id="counter-btn" type="button">Count Click</button>
  <button id="delayed-mut" type="button">Delayed Mut</button>
  <form id="pay-form" method="POST" action="/checkout">
    <input name="amount" value="49">
    <button id="pay-btn" type="submit">Pay</button>
  </form>
  <script>
    let itemN = 0, clickN = 0;
    document.getElementById('noop').addEventListener('click', () => {});
    document.getElementById('noop-attr').addEventListener('click', () => {
      const b = document.getElementById('box');
      b.setAttribute('data-state', 'init');
      b.removeAttribute('nonexistent');
    });
    document.getElementById('dom-add').addEventListener('click', () => {
      const li = document.createElement('li');
      li.textContent = 'Added ' + (++itemN);
      document.getElementById('list').appendChild(li);
    });
    document.getElementById('dom-remove').addEventListener('click', () => {
      const el = document.getElementById('removable');
      if (el) el.remove();
    });
    document.getElementById('dom-attr').addEventListener('click', () => {
      const b = document.getElementById('box');
      b.setAttribute('data-state', 'updated');
      b.setAttribute('aria-expanded', 'true');
    });
    document.getElementById('dom-text').addEventListener('click', () => {
      document.getElementById('msg').textContent = 'Updated text';
    });
    document.getElementById('store-local-set').addEventListener('click', () => {
      localStorage.setItem('api_token', 'SUPER_SECRET_LS_VAL_999');
      localStorage.setItem('theme', 'dark');
    });
    document.getElementById('store-local-noop').addEventListener('click', () => {
      localStorage.setItem('theme', 'dark');
    });
    document.getElementById('store-local-remove').addEventListener('click', () => {
      localStorage.removeItem('api_token');
    });
    document.getElementById('store-local-clear').addEventListener('click', () => {
      localStorage.clear();
    });
    document.getElementById('store-session-set').addEventListener('click', () => {
      sessionStorage.setItem('draft_secret', 'SESSION_SECRET_VAL_888');
    });
    document.getElementById('store-session-clear').addEventListener('click', () => {
      sessionStorage.clear();
    });
    document.getElementById('cookie-set').addEventListener('click', () => {
      document.cookie = 'pref_tok=COOKIE_SECRET_VAL_777; Path=/';
    });
    document.getElementById('cookie-noop').addEventListener('click', () => {
      document.cookie = 'pref_tok=COOKIE_SECRET_VAL_777; Path=/';
    });
    document.getElementById('cookie-del').addEventListener('click', () => {
      document.cookie = 'pref_tok=; Max-Age=0; Path=/';
    });
    document.getElementById('cookie-del-missing').addEventListener('click', () => {
      document.cookie = 'nonexistent=; Max-Age=0; Path=/';
    });
    document.getElementById('only-fetch').addEventListener('click', () => {
      fetch('/api/ping?token=QUERY_SECRET_666&pw=hunter2', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer AUTH_SECRET_555' },
        body: 'ping'
      });
    });
    document.getElementById('many-fetch').addEventListener('click', () => {
      for (let i = 0; i < 40; i++) {
        fetch('/api/batch/' + i + '?secret=BATCH_SEC_' + i);
      }
    });
    document.getElementById('fail-fetch').addEventListener('click', () => {
      fetch('http://127.0.0.1:1/unreachable?secret=FAIL_SEC_444').catch(() => {});
    });
    document.getElementById('spa-push').addEventListener('click', () => {
      history.pushState({ step: 2 }, '', '/page/step2');
    });
    document.getElementById('counter-btn').addEventListener('click', () => {
      clickN++;
      document.getElementById('click-count').textContent = String(clickN);
      fetch('/api/click-side-effect', { method: 'POST', body: String(clickN) });
    });
    document.getElementById('delayed-mut').addEventListener('click', () => {
      setTimeout(() => {
        document.getElementById('delayed-box').removeAttribute('style');
        localStorage.setItem('async_key', 'ASYNC_SECRET_VAL_321');
      }, 650);
    });
  </script>
</body></html>`;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const html = (h, code = 200, extra = {}) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', ...extra }); res.end(h); };
  const json = (v, code = 200, extra = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...extra }); res.end(JSON.stringify(v)); };

  if (u.pathname === '/page' || u.pathname === '/page/step2') return html(mainPage);
  if (u.pathname === '/redirect-start') {
    res.writeHead(302, { location: '/redirect-mid', 'set-cookie': 'hop_cookie=HOP_SECRET_111; Path=/' });
    return res.end();
  }
  if (u.pathname === '/redirect-mid') {
    res.writeHead(303, { location: '/redirect-end' });
    return res.end();
  }
  if (u.pathname === '/redirect-end') {
    return html('<!doctype html><html><head><title>Landed</title></head><body><h1>Landed</h1></body></html>', 200, {
      'set-cookie': 'final_cookie=FINAL_SECRET_222; Path=/; HttpOnly',
    });
  }
  if (u.pathname === '/no-content') { res.writeHead(204); return res.end(); }
  if (u.pathname === '/set-and-del-cookie') {
    return json({ ok: true }, 200, {
      'set-cookie': ['session_id=SID_SECRET_333; Path=/; HttpOnly', 'hop_cookie=; Max-Age=0; Path=/'],
    });
  }
  if (u.pathname === '/checkout' && req.method === 'POST') {
    await readBody(req);
    counts.checkout++;
    res.writeHead(303, { location: '/receipt?order=' + counts.checkout });
    return res.end();
  }
  if (u.pathname === '/receipt') {
    const ord = u.searchParams.get('order') || '0';
    return html(`<!doctype html><html><head><title>Receipt ${ord}</title></head><body><h1>Order ${ord}</h1></body></html>`);
  }
  if (u.pathname === '/api/ping') {
    await readBody(req);
    counts.ping++;
    return json({ ok: true, ping: counts.ping });
  }
  if (u.pathname === '/api/click-side-effect') {
    await readBody(req);
    counts.clickSide++;
    return json({ ok: true, clicks: counts.clickSide });
  }
  if (u.pathname === '/api/charge') {
    const body = await readBody(req);
    const delay = Number(u.searchParams.get('delay') || '0');
    if (delay > 0) await sleep(delay);
    counts.charge++;
    return json({ charged: counts.charge, body });
  }
  if (u.pathname.startsWith('/api/batch/')) {
    counts.batch++;
    return json({ path: u.pathname });
  }
  return html('<h1>404</h1>', 404);
});

const vaultStat = () => {
  const st = p => { try { const s = fs.statSync(p); return `${s.size}:${Math.round(s.mtimeMs)}`; } catch { return 'none'; } };
  return `${st(vault)}|${st(vault + '-wal')}`;
};

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${server.address().port}`;
  try {
    await startDaemon();
    check('create profiles', (await cli('profile', 'create', '--count', '6')).json.count, 6);

    // ---- 1. Open + DOM + Persistence baseline ----
    const o1 = await cli('open', 'p1', site + '/page', '--effects');
    check('open --effects succeeds', o1.code, 0);
    const e1 = o1.json.effects;
    check('open effects dom+nav+net+persistence', [
      o1.json.changed,
      e1.dom.changed, e1.dom.nodes_added > 0, e1.dom.version_after > 0,
      e1.navigation.changed, e1.navigation.from_url, e1.navigation.to_url, e1.navigation.status, e1.navigation.redirected, e1.navigation.hops,
      e1.network.count, e1.network.completed, e1.network.failed,
      e1.persistence.dirty, e1.persistence.persisted, e1.persistence.vault_seq > 0,
    ], [
      true,
      true, true, true,
      true, 'about:blank', site + '/page', 200, false, 0,
      1, 1, 0,
      true, true, true,
    ]);
    const seqAfterOpen = e1.persistence.vault_seq;

    // Re-opening exact same static URL must NOT dirty or write SQLite!
    const oSame = await cli('open', 'p1', site + '/page', '--no-snapshot');
    check('reopen same url is clean (zero SQLite writes)', [
      oSame.json.effects.persistence.dirty,
      oSame.json.effects.persistence.persisted,
      oSame.json.effects.persistence.vault_seq,
    ], [false, false, seqAfterOpen]);

    // ---- 2. DOM mutations & no-op accuracy ----
    const vStatBeforeClean = vaultStat();
    const noop1 = await cli('act', 'p1', 'click', '#noop', '--no-snapshot');
    check('pure noop click reports changed:false and zero DOM/persistence changes', [
      noop1.json.ok, noop1.json.changed,
      noop1.json.effects.dom.changed,
      noop1.json.effects.dom.version_before === noop1.json.effects.dom.version_after,
      noop1.json.effects.dom.nodes_added, noop1.json.effects.dom.nodes_removed,
      noop1.json.effects.dom.attrs_changed, noop1.json.effects.dom.text_changed,
      noop1.json.effects.persistence.dirty, noop1.json.effects.persistence.persisted,
    ], [true, false, false, true, 0, 0, 0, 0, false, false]);

    const noopAttr = await cli('act', 'p1', 'click', '#noop-attr', '--no-snapshot');
    check('noop setAttribute/removeAttribute reports changed:false', [
      noopAttr.json.changed, noopAttr.json.effects.dom.changed, noopAttr.json.effects.dom.attrs_changed,
    ], [false, false, 0]);

    const domAdd = await cli('act', 'p1', 'click', '#dom-add', '--no-snapshot');
    check('DOM add tracks nodes_added + text_changed and stays clean (no vault write)', [
      domAdd.json.changed,
      domAdd.json.effects.dom.changed,
      domAdd.json.effects.dom.nodes_added >= 2,
      domAdd.json.effects.dom.nodes_removed,
      domAdd.json.effects.dom.text_changed >= 1,
      domAdd.json.effects.dom.version_after > domAdd.json.effects.dom.version_before,
      domAdd.json.effects.persistence.dirty, domAdd.json.effects.persistence.persisted,
    ], [true, true, true, 0, true, true, false, false]);

    const domRem = await cli('act', 'p1', 'click', '#dom-remove', '--no-snapshot');
    check('DOM remove tracks nodes_removed', [
      domRem.json.changed, domRem.json.effects.dom.changed, domRem.json.effects.dom.nodes_removed >= 1, domRem.json.effects.persistence.dirty,
    ], [true, true, true, false]);

    const domAttr = await cli('act', 'p1', 'click', '#dom-attr', '--no-snapshot');
    check('DOM attr tracks attrs_changed', [
      domAttr.json.changed, domAttr.json.effects.dom.changed, domAttr.json.effects.dom.attrs_changed >= 2, domAttr.json.effects.persistence.dirty,
    ], [true, true, true, false]);

    const domTxt = await cli('act', 'p1', 'click', '#dom-text', '--no-snapshot');
    check('DOM text tracks text_changed', [
      domTxt.json.changed, domTxt.json.effects.dom.changed, domTxt.json.effects.dom.text_changed >= 1, domTxt.json.effects.persistence.dirty,
    ], [true, true, true, false]);

    // Clean eval + clean fetch must NOT write to SQLite either!
    const cleanEval = await cli('act', 'p1', 'eval', '1 + 2', '--effects');
    check('clean eval reports value + changed:false + clean persistence', [
      cleanEval.json.value, cleanEval.json.changed, cleanEval.json.effects.persistence.dirty, cleanEval.json.effects.persistence.persisted,
    ], [3, false, false, false]);

    const cleanFetch = await cli('fetch', 'p1', 'GET', site + '/api/ping?token=CLEAN_Q_SECRET');
    check('clean Tier 1 fetch scrubs query secret in network effects and does not write vault', [
      cleanFetch.json.status, cleanFetch.json.changed,
      cleanFetch.json.effects.network.count, cleanFetch.json.effects.network.completed,
      cleanFetch.json.effects.network.requests[0].origin_path,
      JSON.stringify(cleanFetch.json.effects.network).includes('CLEAN_Q_SECRET'),
      cleanFetch.json.effects.persistence.dirty, cleanFetch.json.effects.persistence.persisted,
    ], [200, true, 1, 1, site + '/api/ping', false, false, false]);

    const vStatAfterClean = vaultStat();
    check('zero SQLite writes across all clean reads/DOM-only ops', vStatAfterClean, vStatBeforeClean);

    // ---- 3. Storage effects + value redaction ----
    const lsSet = await cli('act', 'p1', 'click', '#store-local-set', '--no-snapshot');
    check('localStorage set marks changed:true (no DOM change), keys only, redacts value, persists to WAL', [
      lsSet.json.changed,
      lsSet.json.effects.dom.changed,
      lsSet.json.effects.storage.changed,
      lsSet.json.effects.storage.local_set,
      lsSet.json.effects.storage.local_cleared,
      lsSet.out.includes('SUPER_SECRET_LS_VAL_999'),
      lsSet.json.effects.persistence.dirty,
      lsSet.json.effects.persistence.persisted,
      lsSet.json.effects.persistence.vault_seq > seqAfterOpen,
    ], [true, false, true, ['api_token', 'theme'], false, false, true, true, true]);
    const seqAfterLs = lsSet.json.effects.persistence.vault_seq;

    const lsNoop = await cli('act', 'p1', 'click', '#store-local-noop', '--no-snapshot');
    check('localStorage identical set is no-op (changed:false, dirty:false)', [
      lsNoop.json.changed, lsNoop.json.effects.storage.changed, lsNoop.json.effects.persistence.dirty,
    ], [false, false, false]);

    const lsRem = await cli('act', 'p1', 'click', '#store-local-remove', '--no-snapshot');
    check('localStorage remove tracks local_removed and persists', [
      lsRem.json.changed, lsRem.json.effects.storage.changed, lsRem.json.effects.storage.local_removed,
      lsRem.json.effects.persistence.dirty, lsRem.json.effects.persistence.persisted,
      lsRem.json.effects.persistence.vault_seq > seqAfterLs,
    ], [true, true, ['api_token'], true, true, true]);

    const lsClr = await cli('act', 'p1', 'click', '#store-local-clear', '--no-snapshot');
    check('localStorage clear tracks local_cleared + removed keys and persists', [
      lsClr.json.changed, lsClr.json.effects.storage.changed, lsClr.json.effects.storage.local_cleared,
      lsClr.json.effects.storage.local_removed, lsClr.json.effects.persistence.dirty, lsClr.json.effects.persistence.persisted,
    ], [true, true, true, ['theme'], true, true]);

    const lsClrEmpty = await cli('act', 'p1', 'click', '#store-local-clear', '--no-snapshot');
    check('localStorage clear when empty is no-op (dirty:false)', [
      lsClrEmpty.json.changed, lsClrEmpty.json.effects.storage.changed, lsClrEmpty.json.effects.storage.local_cleared, lsClrEmpty.json.effects.persistence.dirty,
    ], [false, false, false, false]);

    const ssSet = await cli('act', 'p1', 'click', '#store-session-set', '--no-snapshot');
    check('sessionStorage set tracks session_set only and redacts value', [
      ssSet.json.changed, ssSet.json.effects.storage.changed, ssSet.json.effects.storage.session_set,
      ssSet.out.includes('SESSION_SECRET_VAL_888'), ssSet.json.effects.persistence.dirty, ssSet.json.effects.persistence.persisted,
    ], [true, true, ['draft_secret'], false, true, true]);

    const ssClr = await cli('act', 'p1', 'click', '#store-session-clear', '--no-snapshot');
    check('sessionStorage clear tracks session_cleared + session_removed', [
      ssClr.json.changed, ssClr.json.effects.storage.session_cleared, ssClr.json.effects.storage.session_removed,
    ], [true, true, ['draft_secret']]);

    // ---- 4. Cookie effects + value redaction ----
    const ckSet = await cli('act', 'p1', 'click', '#cookie-set', '--no-snapshot');
    check('document.cookie set tracks domain+name only, redacts value, persists', [
      ckSet.json.changed, ckSet.json.effects.dom.changed,
      ckSet.json.effects.cookies.changed, ckSet.json.effects.cookies.set,
      ckSet.out.includes('COOKIE_SECRET_VAL_777'),
      ckSet.json.effects.persistence.dirty, ckSet.json.effects.persistence.persisted,
    ], [true, false, true, [{ domain: '127.0.0.1', name: 'pref_tok' }], false, true, true]);

    const ckNoop = await cli('act', 'p1', 'click', '#cookie-noop', '--no-snapshot');
    check('document.cookie identical re-set is no-op (dirty:false)', [
      ckNoop.json.changed, ckNoop.json.effects.cookies.changed, ckNoop.json.effects.persistence.dirty,
    ], [false, false, false]);

    const ckDel = await cli('act', 'p1', 'click', '#cookie-del', '--no-snapshot');
    check('document.cookie delete tracks removed domain+name and persists', [
      ckDel.json.changed, ckDel.json.effects.cookies.changed, ckDel.json.effects.cookies.removed,
      ckDel.json.effects.persistence.dirty, ckDel.json.effects.persistence.persisted,
    ], [true, true, [{ domain: '127.0.0.1', name: 'pref_tok' }], true, true]);

    const ckDelMissing = await cli('act', 'p1', 'click', '#cookie-del-missing', '--no-snapshot');
    check('deleting non-existent cookie is no-op (dirty:false)', [
      ckDelMissing.json.changed, ckDelMissing.json.effects.cookies.changed, ckDelMissing.json.effects.persistence.dirty,
    ], [false, false, false]);

    // ---- 5. Network effects + secret scrubbing + 32-entry cap ----
    const onlyFetch = await cli('act', 'p1', 'click', '#only-fetch', '--no-snapshot');
    check('fetch-only click reports changed:true, scrubs query/auth secrets', [
      onlyFetch.json.changed, onlyFetch.json.effects.dom.changed,
      onlyFetch.json.effects.network.count, onlyFetch.json.effects.network.completed, onlyFetch.json.effects.network.failed,
      onlyFetch.json.effects.network.requests[0],
      onlyFetch.out.includes('QUERY_SECRET_666'),
      onlyFetch.out.includes('hunter2'),
      onlyFetch.out.includes('AUTH_SECRET_555'),
    ], [
      true, false, 1, 1, 0,
      { method: 'POST', origin_path: site + '/api/ping', status: 200, ok: true },
      false, false, false,
    ]);

    const manyFetch = await cli('act', 'p1', 'click', '#many-fetch', '--no-snapshot');
    check('40 page fetches report exact count=40, bounded cap=32, zero query secrets', [
      manyFetch.json.effects.network.count,
      manyFetch.json.effects.network.completed,
      manyFetch.json.effects.network.failed,
      manyFetch.json.effects.network.requests.length,
      manyFetch.out.includes('BATCH_SEC_'),
    ], [40, 40, 0, 32, false]);

    const failFetch = await cli('act', 'p1', 'click', '#fail-fetch', '--no-snapshot');
    check('failed page fetch records failed=1, status=0, ok=false, scrubs query secret', [
      failFetch.json.changed,
      failFetch.json.effects.network.count,
      failFetch.json.effects.network.failed,
      failFetch.json.effects.network.requests[0].status,
      failFetch.json.effects.network.requests[0].ok,
      failFetch.json.effects.network.requests[0].origin_path,
      failFetch.out.includes('FAIL_SEC_444'),
    ], [true, 1, 1, 0, false, 'http://127.0.0.1:1/unreachable', false]);

    // ---- 6. Navigation, multi-hop redirect, 204, SPA pushState, HTTP cookie set/delete ----
    const spaNav = await cli('act', 'p1', 'click', '#spa-push', '--no-snapshot');
    check('SPA pushState tracks navigation changed + persists new URL', [
      spaNav.json.changed, spaNav.json.effects.dom.changed,
      spaNav.json.effects.navigation.changed,
      spaNav.json.effects.navigation.from_url,
      spaNav.json.effects.navigation.to_url,
      spaNav.json.effects.navigation.redirected, spaNav.json.effects.navigation.hops,
      spaNav.json.effects.persistence.dirty, spaNav.json.effects.persistence.persisted,
    ], [true, false, true, site + '/page', site + '/page/step2', false, 0, true, true]);

    const redir = await cli('open', 'p2', site + '/redirect-start', '--effects');
    check('multi-hop redirect tracks hops=2, redirected=true, HttpOnly cookie set, zero value leak', [
      redir.json.effects.navigation.changed,
      redir.json.effects.navigation.redirected,
      redir.json.effects.navigation.hops,
      redir.json.effects.navigation.to_url,
      redir.json.effects.navigation.status,
      redir.json.effects.network.count,
      redir.json.effects.cookies.changed,
      redir.json.effects.cookies.set,
      redir.out.includes('HOP_SECRET_111'),
      redir.out.includes('FINAL_SECRET_222'),
      redir.json.effects.persistence.dirty, redir.json.effects.persistence.persisted,
    ], [
      true, true, 2, site + '/redirect-end', 200, 3, true,
      [{ domain: '127.0.0.1', name: 'hop_cookie' }, { domain: '127.0.0.1', name: 'final_cookie' }],
      false, false, true, true,
    ]);

    const noContent = await cli('open', 'p2', site + '/no-content', '--effects');
    check('HTTP 204 leaves page intact (nav.changed:false, dom.changed:false, status:204)', [
      noContent.json.effects.navigation.changed,
      noContent.json.effects.navigation.status,
      noContent.json.effects.navigation.to_url,
      noContent.json.effects.dom.changed,
      noContent.json.effects.network.count,
    ], [false, 204, site + '/redirect-end', false, 1]);

    const fetchCk = await cli('fetch', 'p2', 'GET', site + '/set-and-del-cookie');
    check('Tier 1 fetch tracks Set-Cookie set & removal, redacts value, persists to WAL', [
      fetchCk.json.effects.cookies.changed,
      fetchCk.json.effects.cookies.set,
      fetchCk.json.effects.cookies.removed,
      fetchCk.out.includes('SID_SECRET_333'),
      fetchCk.json.effects.persistence.dirty,
      fetchCk.json.effects.persistence.persisted,
      fetchCk.json.effects.persistence.vault_seq > 0,
    ], [
      true,
      [{ domain: '127.0.0.1', name: 'session_id' }],
      [{ domain: '127.0.0.1', name: 'hop_cookie' }],
      false, true, true, true,
    ]);

    // ---- 7. Wait effects (async DOM + storage mutation) ----
    await cli('open', 'p1', site + '/page', '--no-snapshot');
    await cli('act', 'p1', 'click', '#delayed-mut', '--no-snapshot');
    const waitRes = await cli('wait', 'p1', '--selector', '#delayed-box', '--timeout-ms', '2000');
    check('wait captures delayed DOM + localStorage effects and redacts secret value', [
      waitRes.json.ok, waitRes.json.changed,
      waitRes.json.effects.dom.changed, waitRes.json.effects.dom.attrs_changed >= 1,
      waitRes.json.effects.storage.changed, waitRes.json.effects.storage.local_set,
      waitRes.out.includes('ASYNC_SECRET_VAL_321'),
      waitRes.json.effects.persistence.dirty, waitRes.json.effects.persistence.persisted,
    ], [true, true, true, true, true, ['async_key'], false, true, true]);

    // ---- 8. Idempotency: prevent double-POST, double-click, double-submit, key-mismatch conflict ----
    counts.charge = 0;
    const chg1 = await cli('fetch', 'p3', 'POST', site + '/api/charge', '--json', '{"amount":99}', '--idempotency-key', 'chg-1');
    const chg2 = await cli('fetch', 'p3', 'POST', site + '/api/charge', '--json', '{"amount":99}', '--idempotency-key', 'chg-1');
    check('idempotent fetch retry returns cached reply with deduplicated:true and ZERO duplicate POSTs', [
      chg1.code, chg2.code,
      counts.charge,
      Boolean(chg1.json.deduplicated),
      chg2.json.deduplicated,
      chg2.json.body,
    ], [0, 0, 1, false, true, chg1.json.body]);

    // Same key with reordered JSON keys & numeric profile id must still deduplicate!
    const chg3 = await rpcOnce({
      jsonrpc: '2.0', id: 701, method: 'fetch',
      params: { idempotency_key: 'chg-1', json: { amount: 99 }, url: site + '/api/charge', method: 'post', profile: 3 },
    });
    check('canonical params match across JSON key order and profile format', [
      counts.charge, chg3.id, chg3.result.deduplicated, chg3.result.body,
    ], [1, 701, true, chg1.json.body]);

    // Same key with DIFFERENT params -> structured idempotency_conflict!
    const chgConflict = await cli('fetch', 'p3', 'POST', site + '/api/charge', '--json', '{"amount":100}', '--idempotency-key', 'chg-1');
    check('idempotency key reuse with different params returns structured idempotency_conflict', [
      chgConflict.code, counts.charge,
      chgConflict.errJson.error.code,
      chgConflict.errJson.error.data.reason,
      chgConflict.errJson.error.data.in_flight,
    ], [1, 1, -32009, 'idempotency_conflict', false]);

    // Same key with DIFFERENT method -> structured idempotency_conflict!
    const methConflict = await cli('open', 'p3', site + '/page', '--idempotency-key', 'chg-1');
    check('idempotency key reuse with different method returns idempotency_conflict', [
      methConflict.code, methConflict.errJson.error.code,
      methConflict.errJson.error.data.reason,
      methConflict.errJson.error.data.original_method,
    ], [1, -32009, 'idempotency_conflict', 'fetch']);

    // Idempotent DOM click prevents double-click and double side-effect!
    await cli('open', 'p3', site + '/page', '--no-snapshot');
    counts.clickSide = 0;
    const clk1 = await cli('act', 'p3', 'click', '#counter-btn', '--no-snapshot', '--idempotency-key', 'clk-1');
    const clk2 = await cli('act', 'p3', 'click', '#counter-btn', '--no-snapshot', '--idempotency-key', 'clk-1');
    const domCountAfterClk = (await cli('act', 'p3', 'eval', 'document.getElementById("click-count").textContent')).json.value;
    check('idempotent DOM click executes once (zero duplicate click or side-effect POST)', [
      counts.clickSide, domCountAfterClk, Boolean(clk1.json.deduplicated), clk2.json.deduplicated,
      clk2.json.effects.network.count,
    ], [1, '1', false, true, 1]);

    // Idempotent form submit prevents double checkout!
    counts.checkout = 0;
    const sub1 = await cli('act', 'p3', 'click', '#pay-btn', '--effects', '--idempotency-key', 'pay-1');
    const sub2 = await cli('act', 'p3', 'click', '#pay-btn', '--effects', '--idempotency-key', 'pay-1');
    check('idempotent form submit executes once and returns cached receipt', [
      counts.checkout,
      sub1.json.title, sub2.json.title,
      Boolean(sub1.json.deduplicated), sub2.json.deduplicated,
      sub2.json.effects.navigation.redirected,
    ], [1, 'Receipt 1', 'Receipt 1', false, true, true]);

    // Idempotent open, wait, and evict!
    const op1 = await cli('open', 'p4', site + '/page', '--idempotency-key', 'open-1');
    const op2 = await cli('open', 'p4', site + '/page', '--idempotency-key', 'open-1');
    check('idempotent open caches reply with effects and deduplicated:true', [
      Boolean(op1.json.effects), Boolean(op1.json.deduplicated), op2.json.deduplicated, op2.json.title,
    ], [true, false, true, 'Effects Lab']);

    const wt1 = await cli('wait', 'p4', '--idle', '--idempotency-key', 'wait-1');
    const wt2 = await cli('wait', 'p4', '--idle', '--idempotency-key', 'wait-1');
    check('idempotent wait deduplicates', [wt1.json.ok, wt2.json.ok, wt2.json.deduplicated], [true, true, true]);

    const ev1 = await cli('evict', 'p4', '--idempotency-key', 'evict-1');
    const ev2 = await cli('evict', 'p4', '--idempotency-key', 'evict-1');
    check('idempotent evict preserves evicted:true on retry', [
      ev1.json.evicted, ev2.json.evicted, ev2.json.deduplicated, Boolean(ev1.json.effects),
    ], [true, true, true, true]);

    // ---- 9. Concurrent same-key races (coalescing + in-flight conflict) ----
    counts.charge = 0;
    const racePost = await Promise.all([1, 2, 3, 4, 5].map(id => rpcOnce({
      jsonrpc: '2.0', id, method: 'fetch',
      params: { profile: 'p5', method: 'POST', url: site + '/api/charge?delay=150', body: 'once', idempotency_key: 'race-post-1' },
    })));
    const primaryCount = racePost.filter(r => r.result && !r.result.deduplicated).length;
    const dedupCount = racePost.filter(r => r.result && r.result.deduplicated === true).length;
    check('5 concurrent identical POSTs coalesce into EXACTLY 1 HTTP POST', [
      counts.charge, primaryCount, dedupCount,
      racePost.every(r => r.result && JSON.parse(r.result.body).charged === 1),
    ], [1, 1, 4, true]);

    // Concurrent conflict while request is in flight!
    counts.charge = 0;
    const slowP = rpcOnce({
      jsonrpc: '2.0', id: 801, method: 'fetch',
      params: { profile: 'p5', method: 'POST', url: site + '/api/charge?delay=180', body: 'body-A', idempotency_key: 'race-conflict-1' },
    });
    await sleep(30);
    const conflictP = await rpcOnce({
      jsonrpc: '2.0', id: 802, method: 'fetch',
      params: { profile: 'p5', method: 'POST', url: site + '/api/charge?delay=180', body: 'body-B', idempotency_key: 'race-conflict-1' },
    });
    const slowRes = await slowP;
    check('concurrent conflicting key fails immediately with in_flight:true while primary succeeds', [
      counts.charge,
      conflictP.error && conflictP.error.code,
      conflictP.error && conflictP.error.data && conflictP.error.data.reason,
      conflictP.error && conflictP.error.data && conflictP.error.data.in_flight,
      slowRes.result && JSON.parse(slowRes.result.body).body,
    ], [1, -32009, 'idempotency_conflict', true, 'body-A']);

    // Concurrent same-key race on DOM click!
    await cli('open', 'p5', site + '/page', '--no-snapshot');
    counts.clickSide = 0;
    const raceClicks = await Promise.all([901, 902, 903, 904].map(id => rpcOnce({
      jsonrpc: '2.0', id, method: 'act',
      params: { profile: 'p5', action: 'click', ref: '#counter-btn', snapshot: false, idempotency_key: 'race-click-1' },
    })));
    const p5DomClicks = (await cli('act', 'p5', 'eval', 'document.getElementById("click-count").textContent')).json.value;
    check('4 concurrent identical DOM clicks execute EXACTLY once', [
      counts.clickSide, p5DomClicks,
      raceClicks.filter(r => r.result && !r.result.deduplicated).length,
      raceClicks.filter(r => r.result && r.result.deduplicated === true).length,
    ], [1, '1', 1, 3]);

    // ---- 10. MCP effects + idempotency_key end-to-end ----
    counts.charge = 0;
    const mcpLines = [
      '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'fetch', arguments: { profile: 'p6', method: 'POST', url: site + '/api/charge', body: 'mcp', effects: true, idempotency_key: 'mcp-k1' } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'fetch', arguments: { profile: 'p6', method: 'POST', url: site + '/api/charge', body: 'mcp', effects: true, idempotency_key: 'mcp-k1' } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'fetch', arguments: { profile: 'p6', method: 'POST', url: site + '/api/charge', body: 'diff', effects: true, idempotency_key: 'mcp-k1' } } }),
    ].join('\n') + '\n';
    const mcpOut = await mcpRun(mcpLines);
    const byId = id => mcpOut.find(m => m.id === id);
    const fetchSchema = byId(1).result.tools.find(t => t.name === 'fetch').inputSchema.properties;
    const mcp1 = JSON.parse(byId(2).result.content[0].text);
    const mcp2 = JSON.parse(byId(3).result.content[0].text);
    const mcp3 = JSON.parse(byId(4).result.content[0].text);
    check('MCP exposes effects+idempotency_key schema, deduplicates retries, rejects conflicts', [
      byId(1).result.tools.length >= 9,
      Boolean(fetchSchema.effects && fetchSchema.idempotency_key),
      counts.charge,
      Boolean(mcp1.effects && !mcp1.deduplicated),
      mcp2.deduplicated,
      byId(4).result.isError,
      mcp3.reason,
    ], [true, true, 1, true, true, true, 'idempotency_conflict']);

    // ---- 11. Bounded 64-key LRU eviction ----
    counts.charge = 0;
    for (let i = 0; i < 70; i++) {
      const r = await rpcOnce({
        jsonrpc: '2.0', id: 1000 + i, method: 'fetch',
        params: { profile: 'p6', method: 'POST', url: site + '/api/charge', body: 'k-' + i, idempotency_key: 'lru-' + i },
      });
      if (r.error) throw new Error('lru insert failed: ' + JSON.stringify(r));
    }
    const stillCached = await rpcOnce({
      jsonrpc: '2.0', id: 2001, method: 'fetch',
      params: { profile: 'p6', method: 'POST', url: site + '/api/charge', body: 'k-69', idempotency_key: 'lru-69' },
    });
    const evictedOld = await rpcOnce({
      jsonrpc: '2.0', id: 2002, method: 'fetch',
      params: { profile: 'p6', method: 'POST', url: site + '/api/charge', body: 'k-0', idempotency_key: 'lru-0' },
    });
    check('per-profile LRU keeps newest 64 keys and evicts oldest cleanly', [
      stillCached.result.deduplicated,
      Boolean(evictedOld.result.deduplicated),
      counts.charge,
    ], [true, false, 71]);

    // ---- 12. Crash durability proof (persisted:true survives SIGKILL) ----
    const durableWrite = await cli('act', 'p1', 'eval', 'localStorage.setItem("crash_key", "DURABLE_SECRET_VALUE")', '--effects');
    check('durable write reports persisted:true and redacts value', [
      durableWrite.json.changed,
      durableWrite.json.effects.storage.local_set,
      durableWrite.out.includes('DURABLE_SECRET_VALUE'),
      durableWrite.json.effects.persistence.dirty,
      durableWrite.json.effects.persistence.persisted,
    ], [true, ['crash_key'], false, true, true]);
    await stopDaemon('SIGKILL');
    await startDaemon();
    const afterCrash = await cli('act', 'p1', 'eval', 'localStorage.getItem("crash_key")');
    check('persisted:true state survives SIGKILL + restart', afterCrash.json.value, 'DURABLE_SECRET_VALUE');

    await stopDaemon('SIGTERM');
    const logText = fs.readFileSync(log, 'latin1');
    check('daemon log leaks zero secrets', [
      logText.includes('SUPER_SECRET_LS_VAL_999'),
      logText.includes('COOKIE_SECRET_VAL_777'),
      logText.includes('AUTH_SECRET_555'),
      logText.includes('DURABLE_SECRET_VALUE'),
    ], [false, false, false, false]);
  } finally {
    await stopDaemon('SIGKILL').catch(() => {});
    server.close();
  }
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(async e => {
  console.error('FAIL stopped early:', e);
  try { await stopDaemon('SIGKILL'); } catch {}
  server.close();
  process.exit(1);
});
