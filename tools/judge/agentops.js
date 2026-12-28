// End-to-end gate for Track 4 Agent-First Ergonomics:
//  1. Semantic Locators (role=, label=, placeholder=, text=, testid=, wait, snapshot --scope,
//     backwards compat @eN/CSS, structured locator_ambiguous & locator_unmatched diagnostics)
//  2. Low-Token Read Mode (--format markdown|tables, --main-only, MCP format/scope,
//     token/size reduction vs a11y/HTML, password masking)
//  3. Time-Travel Flight Recorder (marrow trace record -> kill server -> offline zero-daemon inspect
//     -> tamper detection -> offline deterministic replay --step N with 0 egress & byte-identical
//     output -> trace fork --step N & clean divergence; mode 0600 & secret scrubbing)
//  4. Loopback Prometheus /metrics + /healthz + security guards + zero-overhead when disabled
//  5. Release packaging check (tools/release.sh --check)
//
// usage: node tools/judge/agentops.js WORKDIR
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const daemonBin = path.join(root, 'build/marrowd');
const KEY = 'agentops-gate-master-key-12345';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const pass = want instanceof RegExp
    ? want.test(g)
    : g === (typeof want === 'string' ? want : JSON.stringify(want));
  if (pass) {
    ok++;
    console.log(`ok   ${name}`);
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${want}\n  got:  ${String(g).slice(0, 700)}`);
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

const startDaemon = async (sock, vault, log, extra = []) => {
  const fd = fs.openSync(log, 'a', 0o600);
  const proc = spawn(daemonBin, ['--socket', sock, '--vault', vault, '--max-workers', '16', '--threads', '4', '--settle-ms', '200', ...extra], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  proc.done = new Promise(r => proc.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(40);
  return proc;
};

const stopDaemon = async proc => {
  if (!proc) return;
  try { proc.kill('SIGTERM'); } catch {}
  await proc.done;
};

const cli = (sock, ...args) => new Promise(resolve => {
  const full = sock ? ['--socket', sock, ...args] : args;
  const p = spawn(marrowBin, full, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 25000);
  const parse = s => { try { return JSON.parse(s.trim()); } catch { return null; } };
  p.on('close', code => {
    clearTimeout(t);
    resolve({
      code,
      out,
      err,
      json: parse(out),
      errJson: parse(err),
    });
  });
});

const mcpRun = (sock, lines) => new Promise((resolve, reject) => {
  const p = spawn(marrowBin, ['--socket', sock, 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', d => out += d);
  p.stderr.on('data', d => err += d);
  const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} reject(new Error('mcp timeout: ' + err)); }, 15000);
  p.on('close', () => {
    clearTimeout(t);
    try { resolve(out.trim().split('\n').filter(Boolean).map(JSON.parse)); } catch (e) { reject(e); }
  });
  p.stdin.end(lines.map(JSON.stringify).join('\n') + '\n');
});

const rawHttp = (port, reqStr) => new Promise((resolve, reject) => {
  const s = net.connect(port, '127.0.0.1');
  let data = '';
  const t = setTimeout(() => { s.destroy(); reject(new Error('http timeout')); }, 5000);
  s.on('data', d => data += d.toString('utf8'));
  s.on('end', () => { clearTimeout(t); resolve(data); });
  s.on('error', e => { clearTimeout(t); reject(e); });
  s.write(reqStr);
});

const threadCountOf = pid => {
  try {
    const st = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = /Threads:\s+(\d+)/.exec(st);
    return m ? Number(m[1]) : -1;
  } catch { return -1; }
};

const listeningPortsOf = pid => {
  try {
    const inodes = new Set();
    for (const f of fs.readdirSync(`/proc/${pid}/fd`)) {
      try {
        const tgt = fs.readlinkSync(`/proc/${pid}/fd/${f}`);
        const m = /^socket:\[(\d+)\]$/.exec(tgt);
        if (m) inodes.add(m[1]);
      } catch {}
    }
    const tcp = fs.readFileSync(`/proc/${pid}/net/tcp`, 'utf8').trim().split('\n').slice(1);
    const out = [];
    for (const row of tcp) {
      const cols = row.trim().split(/\s+/);
      if (cols.length < 10) continue;
      if (cols[3] === '0A' && inodes.has(cols[9])) {
        const [ipHex, portHex] = cols[1].split(':');
        out.push({ ipHex, port: parseInt(portHex, 16) });
      }
    }
    return out;
  } catch { return null; }
};

const SHOP_HTML = `<!doctype html><html><head><title>Marrow Shop</title></head><body>
  <header><nav><a href="/signin">Sign in</a></nav></header>
  <main>
    <h1 id="page-h">Storefront</h1>
    <h2 id="lbl-ship">Shipping Note</h2>
    <div id="status">idle</div>
    <form id="f">
      <label for="email-in">Email</label>
      <input id="email-in" type="email" placeholder="buyer@example.com">
      <label>Password <input id="pw-in" type="password" placeholder="Secret passphrase"></label>
      <input id="promo-in" type="text" aria-label="Promo Code" placeholder="SAVE20">
      <input id="ship-in" type="text" aria-labelledby="lbl-ship">
      <input id="search-in" type="search" placeholder="Search catalog...">
      <button id="b-main" type="button" data-testid="checkout-main"><span>Checkout</span></button>
      <button id="b-exp" type="button" data-test-id="checkout-express">Checkout Express</button>
      <button id="b-coupon" type="button"><span>Apply Coupon</span></button>
      <button id="b-hid" type="button" style="display:none">Secret Button</button>
    </form>
    <section data-testid="cart-panel">
      <h2>Cart Panel</h2>
      <p>Items: <span id="cart-qty">1</span></p>
      <button id="b-qty" type="button" data-testid="qty-btn">Add One</button>
    </section>
    <aside data-testid="sidebar">
      <p>Sidebar Recommendations</p>
      <a href="/help">Help Center</a>
    </aside>
    <div id="delayed-zone"></div>
  </main>
  <script>
    const setSt = s => { document.getElementById('status').textContent = s; };
    document.getElementById('b-main').addEventListener('click', () => setSt('checkout-main:' + document.getElementById('email-in').value + ':' + document.getElementById('promo-in').value + ':' + document.getElementById('ship-in').value + ':' + document.getElementById('search-in').value));
    document.getElementById('b-exp').addEventListener('click', () => setSt('checkout-express'));
    document.getElementById('b-coupon').addEventListener('click', () => setSt('coupon-applied'));
    document.getElementById('b-qty').addEventListener('click', () => {
      const el = document.getElementById('cart-qty');
      el.textContent = String(Number(el.textContent) + 1);
    });
    setTimeout(() => {
      const dz = document.getElementById('delayed-zone');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Delayed Confirm';
      btn.setAttribute('data-testid', 'delayed-confirm');
      dz.appendChild(btn);
    }, 650);
  </script>
</body></html>`;

const ARTICLE_HTML = `<!doctype html><html><head><title>Research Report</title>
  <style>.hero { font-weight: bold; } .hidden { display: none; }</style>
</head><body>
  <header>
    <nav>
      <a href="/">Home</a> | <a href="/pricing">Pricing</a> | <a href="/blog">Blog</a> | <a href="/about">About</a>
    </nav>
  </header>
  <main>
    <article>
      <h1>Quarterly Systems Benchmark</h1>
      <p>Marrow renders <strong>10,000 isolated profiles</strong> cleanly. See the <a href="https://marrow.dev/spec">full specification</a> and run <code>marrow stats</code>.</p>
      <div style="display:none"><p>HIDDEN_LEAK_TOKEN_999</p><button>Ghost Button</button></div>
      <noscript><p>NOSCRIPT_BANNER_999</p></noscript>
      <script>const NEVER_SHOW = "SCRIPT_BODY_LEAK_999";</script>
      <h2>Key Highlights</h2>
      <ul>
        <li>Zero JIT overhead</li>
        <li>Encrypted vault<ul><li>AES-256-GCM per profile</li></ul></li>
      </ul>
      <ol>
        <li>Boot daemon</li>
        <li>Run queries</li>
      </ol>
      <blockquote><p>Measure everything end to end.</p></blockquote>
      <pre><code class="language-bash">marrow snapshot p1 --format markdown --main-only</code></pre>
      <h2>Comparison Table</h2>
      <table>
        <caption>Engine   Comparison</caption>
        <thead><tr><th>Engine</th><th>Peak   RSS</th><th>Secret Field</th></tr></thead>
        <tbody>
          <tr><td>  Marrow\n  Tier 2 </td><td>185 MB</td><td><input type="password" value="TABLE_PW_SECRET_999"></td></tr>
          <tr><td>Baseline</td><td>640 MB</td><td><input type="text" value="public-ok"></td></tr>
        </tbody>
      </table>
      <table style="display:none"><tr><td>HIDDEN_TABLE_CELL</td></tr></table>
      <table>
        <tr><th>Metric</th><th>Target</th></tr>
        <tr><td>Cold Swap</td><td>&lt; 5 ms</td></tr>
      </table>
      <p>Additional paragraph one with plenty of prose explaining why low-token markdown extraction reduces prompt size for research and retrieval agents dramatically compared to verbose accessibility trees and raw HTML documents.</p>
      <p>Additional paragraph two with structured references, links like <a href="/appendix">Appendix A</a>, and concise takeaways so the token delta between HTML, a11y JSON, and CommonMark markdown is clear and measurable.</p>
    </article>
  </main>
  <aside><p>SIDEBAR_AD_CHROME_999</p></aside>
  <footer><p>FOOTER_LEGAL_CHROME_999</p></footer>
</body></html>`;

const FLOW_LOGIN_HTML = `<!doctype html><html><head><title>Trace App</title></head><body>
  <h1>Agent Workspace</h1>
  <div id="det-meta"></div>
  <div id="step-state">logged-out</div>
  <div id="counter">0</div>
  <div id="branch">main-line</div>
  <form id="login-form">
    <label for="u">Username</label><input id="u" type="text">
    <label>Password <input id="p" type="password"></label>
    <button id="login-btn" type="button">Log In</button>
  </form>
  <button id="add-btn" type="button" data-testid="add-item">Add Item</button>
  <button id="alt-btn" type="button" data-testid="alt-action">Alternate Path</button>
  <script>
    document.getElementById('det-meta').textContent = 'ts=' + Date.now() + ';rnd=' + Math.random().toFixed(6);
    document.getElementById('login-btn').addEventListener('click', () => {
      const u = document.getElementById('u').value;
      localStorage.setItem('user', u);
      document.getElementById('step-state').textContent = 'logged-in:' + u;
    });
    document.getElementById('add-btn').addEventListener('click', () => {
      const c = document.getElementById('counter');
      c.textContent = String(Number(c.textContent) + 1);
    });
    document.getElementById('alt-btn').addEventListener('click', () => {
      document.getElementById('branch').textContent = 'diverged-from-step-6';
      localStorage.setItem('branch', 'diverged-from-step-6');
    });
  </script>
</body></html>`;

(async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/shop') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(SHOP_HTML);
    }
    if (u.pathname === '/article') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(ARTICLE_HTML);
    }
    if (u.pathname === '/flow/login') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': 'sid=TRACE_SECRET_COOKIE_777; Path=/; HttpOnly; SameSite=Lax',
      });
      return res.end(FLOW_LOGIN_HTML);
    }
    if (u.pathname === '/flow/api/cart') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': 'cart_tok=TRACE_SECRET_CART_555; Path=/; HttpOnly',
      });
      return res.end(JSON.stringify({ ok: true, items: 2, authed: Boolean(req.headers.authorization) }));
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const site = `http://127.0.0.1:${port}`;

  const sock = path.join(dir, 'm.sock');
  const vault = path.join(dir, 'v.db');
  const log = path.join(dir, 'marrowd.log');
  let daemon = await startDaemon(sock, vault, log);

  const idleThreads = threadCountOf(daemon.pid);
  const idleListeners = listeningPortsOf(daemon.pid);
  check('marrowd without --metrics-port binds ZERO TCP sockets', idleListeners, []);

  try {
    const cr = await cli(sock, 'profile', 'create', '--count', '4');
    check('profiles created', [cr.code, cr.json && cr.json.count], [0, 4]);

    // =========================================================================
    // 1. SEMANTIC LOCATORS
    // =========================================================================
    const openShop = await cli(sock, 'open', 'p1', `${site}/shop`);
    check('open /shop succeeds', [openShop.code, openShop.json && openShop.json.title], [0, 'Marrow Shop']);

    // 1a. Ambiguity diagnostic on role=button[name="Checkout"]
    const amb = await cli(sock, 'act', 'p1', 'click', 'role=button[name="Checkout"]');
    const ambData = amb.errJson && amb.errJson.error && amb.errJson.error.data;
    check('locator_ambiguous reports matched_count=2 and candidate {ref,role,name} previews', [
      amb.code,
      ambData && ambData.reason,
      ambData && ambData.matched_count,
      ambData && Array.isArray(ambData.candidates) && ambData.candidates.length,
      ambData && ambData.candidates[0] && /^@e\d+$/.test(ambData.candidates[0].ref),
      ambData && ambData.candidates[0] && ambData.candidates[0].role,
      ambData && ambData.candidates[0] && ambData.candidates[0].name,
      ambData && ambData.candidates[1] && ambData.candidates[1].name,
    ], [1, 'locator_ambiguous', 2, 2, true, 'button', 'Checkout', 'Checkout Express']);

    // 1b. Self-correct in 1 step using candidate @eN ref returned in ambiguity diagnostic!
    const candExpRef = ambData.candidates[1].ref;
    const clickByCand = await cli(sock, 'act', 'p1', 'click', candExpRef, '--no-snapshot');
    const stAfterCand = await cli(sock, 'act', 'p1', 'eval', 'document.getElementById("status").textContent');
    check('agent self-corrects in 1 step using returned @eN ref (backwards compat)', [clickByCand.code, stAfterCand.json && stAfterCand.json.value], [0, 'checkout-express']);

    // 1c. Unmatched diagnostic on hidden/missing locator
    const unm = await cli(sock, 'act', 'p1', 'click', 'role=button[name="Secret Button"]');
    const unmData = unm.errJson && unm.errJson.error && unm.errJson.error.data;
    check('locator_unmatched reports matched_count=0 and candidate previews', [
      unm.code,
      unmData && unmData.reason,
      unmData && unmData.matched_count,
      unmData && Array.isArray(unmData.candidates) && unmData.candidates.length >= 2,
    ], [1, 'locator_unmatched', 0, true]);

    // 1d. label= (<label for>, wrapping <label>, aria-label, aria-labelledby) & placeholder=
    check('label= (<label for>) types email', (await cli(sock, 'act', 'p1', 'type', 'label="Email"', 'ada@marrow.test', '--no-snapshot')).code, 0);
    check('label= (wrapping <label>) types password', (await cli(sock, 'act', 'p1', 'type', 'label="Password"', 'TopSecretPw!', '--no-snapshot')).code, 0);
    check('label= (aria-label) types promo', (await cli(sock, 'act', 'p1', 'type', 'label="Promo Code"', 'SAVE20', '--no-snapshot')).code, 0);
    check('label= (aria-labelledby) types note', (await cli(sock, 'act', 'p1', 'type', 'label="Shipping Note"', 'Leave at door', '--no-snapshot')).code, 0);
    check('placeholder= types search', (await cli(sock, 'act', 'p1', 'type', 'placeholder="Search catalog..."', 'routers', '--no-snapshot')).code, 0);

    // 1e. role= with exact=true disambiguates Checkout vs Checkout Express
    const clickExact = await cli(sock, 'act', 'p1', 'click', 'role=button[name="Checkout", exact=true]', '--no-snapshot');
    const stExact = await cli(sock, 'act', 'p1', 'eval', 'document.getElementById("status").textContent');
    check('role=button[name="Checkout", exact=true] clicks exact button with all typed values', [
      clickExact.code,
      stExact.json && stExact.json.value,
    ], [0, 'checkout-main:ada@marrow.test:SAVE20:Leave at door:routers']);

    // 1f. text= prefers deepest interactive control (<button><span>Apply Coupon</span></button>)
    const clickText = await cli(sock, 'act', 'p1', 'click', 'text="Apply Coupon"', '--no-snapshot');
    const stText = await cli(sock, 'act', 'p1', 'eval', 'document.getElementById("status").textContent');
    check('text= clicks deepest interactive control', [clickText.code, stText.json && stText.json.value], [0, 'coupon-applied']);

    // 1g. testid= supports data-testid and data-test-id
    check('testid= (data-testid) clicks qty button', (await cli(sock, 'act', 'p1', 'click', 'testid="qty-btn"', '--no-snapshot')).code, 0);
    check('CSS selector backwards compat still clicks #b-qty', (await cli(sock, 'act', 'p1', 'click', '#b-qty', '--no-snapshot')).code, 0);
    const qtyVal = await cli(sock, 'act', 'p1', 'eval', 'document.getElementById("cart-qty").textContent');
    check('testid= + CSS selector both incremented cart-qty to 3', qtyVal.json && qtyVal.json.value, '3');
    check('testid= (data-test-id) clicks checkout-express', (await cli(sock, 'act', 'p1', 'click', 'testid="checkout-express"', '--no-snapshot')).code, 0);

    // 1h. wait --selector with semantic locator (role= for delayed button!)
    const waitLoc = await cli(sock, 'wait', 'p1', '--selector', 'role=button[name="Delayed Confirm"]', '--timeout-ms', '3000');
    check('wait --selector works with semantic locator', [waitLoc.code, waitLoc.json && waitLoc.json.ok, waitLoc.json && waitLoc.json.matched], [0, true, 'selector']);

    // 1i. snapshot --scope with semantic locator (testid=)
    const scopedSnap = await cli(sock, 'snapshot', 'p1', '--scope', 'testid="cart-panel"');
    const scopedStr = JSON.stringify(scopedSnap.json);
    check('snapshot --scope restricts output to cart-panel subtree', [
      scopedSnap.code,
      scopedSnap.json && scopedSnap.json.scoped,
      scopedStr.includes('Cart Panel'),
      scopedStr.includes('Add One'),
      scopedStr.includes('Sidebar Recommendations'),
    ], [0, true, true, true, false]);

    // =========================================================================
    // 2. LOW-TOKEN READ MODE: MARKDOWN & STRUCTURED TABLES
    // =========================================================================
    const openA11y = await cli(sock, 'open', 'p2', `${site}/article`);
    const openMdMain = await cli(sock, 'open', 'p3', `${site}/article`, '--format', 'markdown', '--main-only');
    const snapMdFull = await cli(sock, 'snapshot', 'p2', '--format', 'markdown');
    const snapMdMain = await cli(sock, 'snapshot', 'p2', '--format', 'markdown', '--main-only');
    const snapTables = await cli(sock, 'snapshot', 'p2', '--format', 'tables');

    const mdMain = snapMdMain.json && snapMdMain.json.markdown || '';
    const mdFull = snapMdFull.json && snapMdFull.json.markdown || '';
    const a11yBytes = openA11y.out.length;
    const mdMainBytes = mdMain.length;
    console.log(`info token/size compare: HTML=${ARTICLE_HTML.length}B, a11yJSON=${a11yBytes}B, markdown(--main-only)=${mdMainBytes}B (${((1 - mdMainBytes / ARTICLE_HTML.length) * 100).toFixed(1)}% smaller than HTML, ${((1 - mdMainBytes / a11yBytes) * 100).toFixed(1)}% smaller than a11y)`);

    check('open --format markdown --main-only matches snapshot --format markdown --main-only and strips noise/chrome', [
      openMdMain.code,
      openMdMain.json && openMdMain.json.format,
      openMdMain.json && openMdMain.json.main_only,
      openMdMain.json && openMdMain.json.markdown === mdMain,
      mdMain.includes('# Quarterly Systems Benchmark'),
      mdMain.includes('[full specification](https://marrow.dev/spec)'),
      mdMain.includes('`marrow stats`'),
      mdMain.includes('- Zero JIT overhead'),
      mdMain.includes('  - AES-256-GCM per profile'),
      mdMain.includes('1. Boot daemon'),
      mdMain.includes('> Measure everything end to end.'),
      mdMain.includes('```bash\nmarrow snapshot p1 --format markdown --main-only\n```'),
      mdMain.includes('| Engine | Peak RSS | Secret Field |'),
      mdMain.includes('| Marrow Tier 2 | 185 MB | ••• |'),
      mdMain.includes('TABLE_PW_SECRET_999'),
      mdMain.includes('HIDDEN_LEAK_TOKEN_999'),
      mdMain.includes('NOSCRIPT_BANNER_999'),
      mdMain.includes('SCRIPT_BODY_LEAK_999'),
      mdMain.includes('SIDEBAR_AD_CHROME_999'),
      mdMain.includes('FOOTER_LEGAL_CHROME_999'),
      mdFull.includes('SIDEBAR_AD_CHROME_999'),
      mdMainBytes < a11yBytes && mdMainBytes < ARTICLE_HTML.length,
    ], [0, 'markdown', true, true, true, true, true, true, true, true, true, true, true, true, false, false, false, false, false, false, true, true]);

    const tbls = snapTables.json && snapTables.json.tables || [];
    check('snapshot --format tables extracts structured captions/headers/rows with whitespace norm & password masking', [
      snapTables.code,
      snapTables.json && snapTables.json.format,
      tbls.length,
      tbls[0] && tbls[0].caption,
      tbls[0] && tbls[0].headers,
      tbls[0] && tbls[0].rows,
      tbls[1] && tbls[1].headers,
      tbls[1] && tbls[1].rows,
      snapTables.out.includes('TABLE_PW_SECRET_999'),
      snapTables.out.includes('HIDDEN_TABLE_CELL'),
    ], [
      0, 'tables', 2, 'Engine Comparison',
      ['Engine', 'Peak RSS', 'Secret Field'],
      [['Marrow Tier 2', '185 MB', '•••'], ['Baseline', '640 MB', 'public-ok']],
      ['Metric', 'Target'],
      [['Cold Swap', '< 5 ms']],
      false, false,
    ]);

    // Verify MCP exposes format/main_only/scope and returns markdown & tables cleanly
    const mcpReplies = await mcpRun(sock, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'snapshot', arguments: { profile: 'p2', format: 'markdown', main_only: true } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'snapshot', arguments: { profile: 'p2', format: 'tables' } } },
    ]);
    const mcpMd = JSON.parse(mcpReplies[1].result.content[0].text);
    const mcpTb = JSON.parse(mcpReplies[2].result.content[0].text);
    check('MCP snapshot tool supports format=markdown & format=tables', [
      mcpReplies[1].result.isError,
      mcpMd.format,
      mcpMd.markdown.includes('# Quarterly Systems Benchmark'),
      mcpReplies[2].result.isError,
      mcpTb.format,
      mcpTb.tables.length,
    ], [false, 'markdown', true, false, 'tables', 2]);

    // =========================================================================
    // 3. TIME-TRAVEL FLIGHT RECORDER (.marrowtrace)
    // =========================================================================
    const traceFile = path.join(dir, 'session.marrowtrace');
    const traceBatch = path.join(dir, 'trace_batch.jsonl');
    const traceCmds = [
      { id: 's1', method: 'open', params: { profile: 'p4', url: `${site}/flow/login` } },
      { id: 's2', method: 'act', params: { profile: 'p4', action: 'type', ref: 'label="Username"', value: 'ada@marrow.test' } },
      { id: 's3', method: 'act', params: { profile: 'p4', action: 'type', ref: 'label="Password"', value: 'TRACE_SECRET_PASSWORD_999' } },
      { id: 's4', method: 'act', params: { profile: 'p4', action: 'click', ref: 'role=button[name="Log In", exact=true]' } },
      { id: 's5', method: 'fetch', params: { profile: 'p4', method: 'GET', url: `http://bob:TRACE_PROXY_PASS_666@127.0.0.1:${port}/flow/api/cart`, headers: { Authorization: 'Bearer TRACE_SECRET_BEARER_888', Cookie: 'sid=TRACE_SECRET_COOKIE_777' } } },
      { id: 's6', method: 'act', params: { profile: 'p4', action: 'click', ref: 'testid="add-item"' } },
      { id: 's7', method: 'act', params: { profile: 'p4', action: 'click', ref: 'testid="add-item"' } },
    ];
    fs.writeFileSync(traceBatch, traceCmds.map(JSON.stringify).join('\n') + '\n');

    const recRes = await cli(sock, 'trace', 'record', '--out', traceFile, '--input', traceBatch, '--replay-seed', '777123');
    const traceRaw = fs.readFileSync(traceFile, 'utf8');
    const traceMode = (fs.statSync(traceFile).mode & 0o777).toString(8);
    check('trace record writes mode 0600 self-contained .marrowtrace and scrubs ALL secrets', [
      recRes.code,
      recRes.json && recRes.json.ok,
      recRes.json && recRes.json.steps,
      recRes.json && recRes.json.errors,
      recRes.json && recRes.json.fixtures >= 2,
      recRes.json && recRes.json.seed,
      traceMode,
      traceRaw.includes('TRACE_SECRET_COOKIE_777'),
      traceRaw.includes('TRACE_SECRET_CART_555'),
      traceRaw.includes('TRACE_SECRET_PASSWORD_999'),
      traceRaw.includes('TRACE_SECRET_BEARER_888'),
      traceRaw.includes('TRACE_PROXY_PASS_666'),
      traceRaw.includes('sid=rpl_'),
    ], [0, true, 7, 0, true, 777123, '600', false, false, false, false, false, true]);

    // KILL THE HTTP SERVER COMPLETELY before inspect, replay, and fork!
    await new Promise(r => server.close(r));

    // 3a. Offline zero-daemon trace inspect (point at nonexistent socket to prove zero daemon contact!)
    const deadSock = path.join(dir, 'does-not-exist.sock');
    const inspAll = await cli(deadSock, 'trace', 'inspect', traceFile);
    const inspStep4 = await cli(deadSock, 'trace', 'inspect', traceFile, '--step', '4');
    check('trace inspect runs 100% offline zero-daemon with timeline, effects, network & valid integrity', [
      inspAll.code,
      inspAll.json && inspAll.json.steps_count,
      inspAll.json && inspAll.json.errors_count,
      inspAll.json && inspAll.json.seed,
      inspAll.json && inspAll.json.network && inspAll.json.network.fixtures >= 2,
      inspAll.json && inspAll.json.timeline && inspAll.json.timeline.length,
      inspAll.json && inspAll.json.integrity && inspAll.json.integrity.valid,
      inspStep4.code,
      inspStep4.json && inspStep4.json.step,
      inspStep4.json && inspStep4.json.record && inspStep4.json.record.effects && inspStep4.json.record.effects.storage.local_set,
    ], [0, 7, 0, 777123, true, 7, true, 0, 4, ['user']]);

    // 3b. Integrity tamper detection
    const tampered = path.join(dir, 'tampered.marrowtrace');
    fs.writeFileSync(tampered, traceRaw.replace(inspStep4.json.record.result_sha256, '0'.repeat(64)));
    const inspTampered = await cli(deadSock, 'trace', 'inspect', tampered);
    check('trace inspect detects tampered step hash', [inspTampered.code, inspTampered.json && inspTampered.json.integrity && inspTampered.json.integrity.valid], [0, false]);

    // 3c. Offline deterministic trace replay --step 6 (HTTP server is DEAD!)
    const rpl6a = await cli(sock, 'trace', 'replay', traceFile, '--step', '6');
    const rpl6b = await cli(sock, 'trace', 'replay', traceFile, '--step', '6');
    const rplFull = await cli(sock, 'trace', 'replay', traceFile);
    const snap6Str = JSON.stringify(rpl6a.json && rpl6a.json.snapshot);
    const snap7Str = JSON.stringify(rplFull.json && rplFull.json.snapshot);
    check('offline trace replay --step 6 stops cleanly at step 6, is BYTE-IDENTICAL on repeat, and matches full digest', [
      rpl6a.code,
      rpl6b.code,
      rpl6a.out === rpl6b.out,
      rpl6a.json && rpl6a.json.offline,
      rpl6a.json && rpl6a.json.step,
      snap6Str.includes('logged-in:ada@marrow.test'),
      snap6Str.includes('"1"'),
      !snap6Str.includes('"2"'),
      rplFull.code,
      rplFull.json && rplFull.json.step,
      rplFull.json && rplFull.json.digest_matched,
      snap7Str.includes('"2"'),
    ], [0, 0, true, true, 6, true, true, true, 0, 7, true, true]);

    // 3d. Verify strace ZERO AF_INET/AF_INET6 connect syscalls during trace replay!
    if (spawnSync('which', ['strace']).status === 0) {
      const stSock = path.join(dir, 'st.sock'), stVault = path.join(dir, 'st.db'), stTrace = path.join(dir, 'replay.strace');
      const stProc = spawn('strace', ['-f', '-e', 'trace=connect', '-o', stTrace, daemonBin, '--socket', stSock, '--vault', stVault, '--max-workers', '4', '--threads', '2'], {
        stdio: 'ignore',
        env: { ...process.env, MARROW_MASTER_KEY: KEY, MARROW_TUNED: '1' },
      });
      for (let i = 0; i < 150 && !fs.existsSync(stSock); i++) await sleep(20);
      await sleep(40);
      await cli(stSock, 'profile', 'create', '--count', '4');
      const stRpl = await cli(stSock, 'trace', 'replay', traceFile, '--step', '6');
      spawnSync('pkill', ['-TERM', '-P', String(stProc.pid)]);
      await Promise.race([new Promise(r => stProc.on('exit', r)), sleep(3000)]);
      try { stProc.kill('SIGKILL'); } catch {}
      const straceOut = fs.existsSync(stTrace) ? fs.readFileSync(stTrace, 'utf8') : '';
      check('strace proves ZERO AF_INET/AF_INET6 network egress during trace replay', [
        stRpl.code,
        stRpl.out === rpl6a.out,
        straceOut.length > 0,
        /AF_INET|AF_INET6/.test(straceOut),
      ], [0, true, true, false]);
    }

    // 3e. trace fork --step 6 --profile fork_s6 (offline replay -> mount -> diverge cleanly!)
    const fkSpec = await cli(sock, 'trace', 'fork', traceFile, '--step', '6', '--profile', 'fork_s6');
    const cpList = await cli(sock, 'checkpoint', 'list');
    check('trace fork --step 6 mounts speculative profile at step 6 and records named checkpoint', [
      fkSpec.code,
      fkSpec.json && fkSpec.json.forked,
      fkSpec.json && fkSpec.json.step,
      fkSpec.json && fkSpec.json.profile,
      fkSpec.json && fkSpec.json.speculative,
      Boolean(fkSpec.json && fkSpec.json.checkpoint_id),
      JSON.stringify(fkSpec.json && fkSpec.json.snapshot).includes('"1"'),
      JSON.stringify(cpList.json).includes('trace-fork-step-6'),
    ], [0, true, 6, 'fork_s6', true, true, true, true]);

    // Diverge on fork_s6 (click alt-action -> sets branch='diverged-from-step-6'!)
    const divClick = await cli(sock, 'act', 'fork_s6', 'click', 'testid="alt-action"');
    const divEval = await cli(sock, 'act', 'fork_s6', 'eval', 'JSON.stringify({c:document.getElementById("counter").textContent,b:document.getElementById("branch").textContent,u:localStorage.getItem("user")})');
    // Also fork into vaulted profile p3 at step 6 and verify it still sees untouched main-line!
    const fkVault = await cli(sock, 'trace', 'fork', traceFile, '--step', '6', '--profile', 'p3');
    const p3Eval = await cli(sock, 'act', 'p3', 'eval', 'JSON.stringify({c:document.getElementById("counter").textContent,b:document.getElementById("branch").textContent})');
    check('forked profile diverges cleanly from step 6 while other profiles stay isolated', [
      divClick.code,
      divEval.json && divEval.json.value,
      fkVault.code,
      p3Eval.json && p3Eval.json.value,
    ], [
      0,
      JSON.stringify({ c: '1', b: 'diverged-from-step-6', u: 'ada@marrow.test' }),
      0,
      JSON.stringify({ c: '1', b: 'main-line' }),
    ]);

    await stopDaemon(daemon);
    daemon = null;

    // =========================================================================
    // 4. LOOPBACK PROMETHEUS METRICS & /healthz (ZERO EXTRA THREADS)
    // =========================================================================
    const mPort = 32000 + Math.floor(Math.random() * 10000);
    const mSock = path.join(dir, 'metrics.sock');
    const mVault = path.join(dir, 'metrics.db');
    const mLog = path.join(dir, 'metrics.log');
    daemon = await startDaemon(mSock, mVault, mLog, ['--metrics-port', String(mPort)]);

    const metricsThreads = threadCountOf(daemon.pid);
    const metricsListeners = listeningPortsOf(daemon.pid);
    check('marrowd --metrics-port spawns ZERO extra threads and binds loopback 127.0.0.1 only', [
      metricsThreads === idleThreads,
      metricsListeners && metricsListeners.length === 1,
      metricsListeners && metricsListeners[0].ipHex === '0100007F',
      metricsListeners && metricsListeners[0].port === mPort,
    ], [true, true, true, true]);

    // Exercise requests, WAL commits, checkpoints, evictions, and an error!
    await cli(mSock, 'profile', 'create', '--count', '2');
    await cli(mSock, 'checkpoint', 'create', 'p1', '--label', 'm-cp');
    await cli(mSock, 'evict', 'p1');
    await cli(mSock, 'snapshot', 'p99999'); // intentional error

    const hzRaw = await rawHttp(mPort, `GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:${mPort}\r\nConnection: close\r\n\r\n`);
    const hzBody = JSON.parse(hzRaw.split('\r\n\r\n')[1]);
    check('GET /healthz returns 200 JSON with ok=true', [
      hzRaw.startsWith('HTTP/1.1 200 OK\r\n'),
      hzBody.ok,
      hzBody.vaulted_profiles,
      typeof hzBody.rss_bytes === 'number' && hzBody.rss_bytes > 0,
    ], [true, true, 2, true]);

    const mtRaw = await rawHttp(mPort, `GET /metrics HTTP/1.1\r\nHost: 127.0.0.1:${mPort}\r\nConnection: close\r\n\r\n`);
    const [mtHead, mtBody] = mtRaw.split('\r\n\r\n');
    const metricVal = name => {
      const m = new RegExp(`^${name}\\s+([0-9.]+)$`, 'm').exec(mtBody);
      return m ? Number(m[1]) : null;
    };
    check('GET /metrics returns valid Prometheus 0.0.4 exposition with all 10 metrics & zero secrets', [
      mtHead.startsWith('HTTP/1.1 200 OK\r\n'),
      mtHead.includes('text/plain; version=0.0.4; charset=utf-8'),
      metricVal('marrow_requests_total') >= 4,
      metricVal('marrow_errors_total') >= 1,
      metricVal('marrow_profiles_mounted') !== null,
      metricVal('marrow_evictions_total') >= 1,
      metricVal('marrow_wal_commits_total') >= 1,
      metricVal('marrow_checkpoints_count'),
      metricVal('marrow_checkpoints_bytes') > 0,
      metricVal('marrow_rss_bytes') > 0,
      metricVal('marrow_uptime_seconds') >= 0,
      /marrow_request_duration_ms_bucket\{le="\+Inf"\}\s+[1-9]\d*/.test(mtBody),
      /marrow_request_duration_ms_count\s+[1-9]\d*/.test(mtBody),
      !mtBody.includes('http://') && !mtBody.includes('cookie') && !mtBody.includes(KEY),
    ], [true, true, true, true, true, true, true, 1, true, true, true, true, true, true]);

    const badOrig = await rawHttp(mPort, `GET /metrics HTTP/1.1\r\nHost: 127.0.0.1:${mPort}\r\nOrigin: https://evil.test\r\n\r\n`);
    const badHost = await rawHttp(mPort, `GET /metrics HTTP/1.1\r\nHost: evil.test:${mPort}\r\n\r\n`);
    const badMeth = await rawHttp(mPort, `POST /metrics HTTP/1.1\r\nHost: 127.0.0.1:${mPort}\r\n\r\n`);
    const badPath = await rawHttp(mPort, `GET /nope HTTP/1.1\r\nHost: 127.0.0.1:${mPort}\r\n\r\n`);
    check('metrics HTTP guards reject browser Origin, non-loopback Host, POST, and unknown paths', [
      badOrig.startsWith('HTTP/1.1 403'),
      badHost.startsWith('HTTP/1.1 403'),
      badMeth.startsWith('HTTP/1.1 405'),
      badPath.startsWith('HTTP/1.1 404'),
    ], [true, true, true, true]);

    await stopDaemon(daemon);
    daemon = null;

    // =========================================================================
    // 5. RELEASE PACKAGING CHECK (tools/release.sh --check)
    // =========================================================================
    const rel = spawnSync(path.join(root, 'tools/release.sh'), ['--check', '--skip-build'], { encoding: 'utf8', timeout: 60000 });
    let relJson = null;
    try { relJson = JSON.parse(rel.stdout.trim()); } catch {}
    const distDir = path.join(root, 'build/dist');
    const shaChk = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: distDir, encoding: 'utf8' });
    check('tools/release.sh --check produces stripped binaries, verified SHA256SUMS, and @marrow/connectors tarball', [
      rel.status,
      relJson && relJson.ok,
      relJson && relJson.binaries.marrow.stripped_bytes > 0 && relJson.binaries.marrow.stripped_bytes <= relJson.binaries.marrow.unstripped_bytes,
      relJson && relJson.binaries.marrowd.stripped_bytes > 0 && relJson.binaries.marrowd.stripped_bytes <= relJson.binaries.marrowd.unstripped_bytes,
      relJson && relJson.connectors && relJson.connectors.dry_run_ok,
      shaChk.status,
    ], [0, true, true, true, true, 0]);
    fs.rmSync(distDir, { recursive: true, force: true });
  } finally {
    await stopDaemon(daemon);
    try { server.close(); } catch {}
    try { fs.rmSync(path.join(root, 'build/dist'), { recursive: true, force: true }); } catch {}
  }

  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL stopped early:', e);
  process.exit(1);
});
