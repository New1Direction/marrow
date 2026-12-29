#!/bin/sh
# Track 1A End-to-End Actionability & Anti-Stuck Gate:
#   1. Fixed cookie banner covering Checkout button -> act surfaces occluded_by + diagnostics ->
#      agent dismisses banner -> click succeeds; off-screen button auto-scrolls into view.
#   2. Multi-tab popups (<a target="_blank"> & window.open()) -> popup_opened surfaced ->
#      tab.list / tab.switch / tab.close interact with popup tab; Swarm Firewall blocks
#      disallowed popup origin with 0 bytes!
#   3. Native dialogs (alert / confirm / prompt) -> default non-blocking accept, configurable
#      dialog.policy (accept + prompt text, dismiss), secret redaction, active_dialog diagnostics.
#   4. File download capture (Content-Disposition: attachment & <a download>) -> exact filename,
#      bytes, SHA-256, URL/filename secret redaction, optional 0600 local save, DOM intact,
#      firewall blocks disallowed download origin with 0 bytes, and remote TLS rejects
#      download_dir with -32602!
#   5. contenteditable rich text (act type / clear + focus/beforeinput/input/change),
#      portaled role="combobox" + role="listbox"/"option" + role="menu"/"menuitem", and
#      HTML5 constraint validation blocking invalid form submits with exact validation_errors!
set -eu
cd "$(dirname "$0")/.." || exit 1

ROOT="$(pwd)"
TMP="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT

# Generate an ephemeral self-signed TLS cert for the remote-TLS download_dir -32602 negative test.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
  -keyout "$TMP/tls.key" -out "$TMP/tls.crt" -subj "/CN=127.0.0.1" \
  -addext "subjectAltName=IP:127.0.0.1" 2>/dev/null
chmod 600 "$TMP/tls.key" "$TMP/tls.crt"

node - "$ROOT" "$TMP" <<'NODE'
'use strict';
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const tls = require('node:tls');

const [root, dir] = process.argv.slice(2);
const marrowBin = path.join(root, 'build/marrow');
const marrowdBin = path.join(root, 'build/marrowd');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const logPath = path.join(dir, 'marrowd.log');
const dlDir = path.join(dir, 'downloads');
fs.mkdirSync(dlDir, { mode: 0o700 });

const KEY = 'actionable-gate-master-key-0123456789';
const AUTH_TOK = 'actionable-tls-bearer-token-0123456789';

const SEC_ANT = 'sk-ant-api03_ABCDEFGHIJ0123456789_xy';
const SEC_GH = 'ghp_0123456789abcdefghij';
const SEC_PROJ = 'sk-proj-0123456789abcdefghij';
const SEC_AWS = 'AKIAIOSFODNN7EXAMPLE';

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = typeof want === 'string' ? want : JSON.stringify(want);
  if (g === w) {
    ok++;
    console.log(`PASS ${name}`);
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 900)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const pickFreePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});

const cli = (args, extraEnv = {}) => new Promise(resolve => {
  const proc = spawn(marrowBin, ['--socket', sock, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
  let stdout = '';
  let stderr = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => { stdout += d; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { stderr += d; });
  const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 20000);
  proc.on('exit', code => {
    clearTimeout(timer);
    let json = null;
    try { json = JSON.parse(stdout); } catch {}
    let errJson = null;
    try { errJson = JSON.parse(stderr); } catch {}
    resolve({ code, out: stdout.trim(), err: stderr.trim(), json, errJson });
  });
});

const tlsRpc = (port, method, params) => new Promise((resolve, reject) => {
  const s = tls.connect({ host: '127.0.0.1', port, ca: fs.readFileSync(path.join(dir, 'tls.crt')), rejectUnauthorized: true, minVersion: 'TLSv1.2' }, () => {
    const auth = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'auth.bearer', params: { token: AUTH_TOK } }) + '\n';
    const req = JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }) + '\n';
    s.write(auth + req);
  });
  let buf = '';
  const timer = setTimeout(() => { s.destroy(); reject(new Error('TLS RPC timeout')); }, 10000);
  s.on('data', d => {
    buf += d.toString('utf8');
    const lines = buf.split('\n').filter(Boolean);
    if (lines.length >= 2) {
      clearTimeout(timer);
      s.end();
      resolve(JSON.parse(lines[1]));
    }
  });
  s.on('error', e => { clearTimeout(timer); reject(e); });
});

let orderHits = 0;
let formHits = 0;
let disallowedHits = 0;

const BIN_PAYLOAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x4d, 0x41, 0x52, 0x52, 0x4f, 0x57, 0x01, 0x02, 0x03]);
const BIN_SHA256 = crypto.createHash('sha256').update(BIN_PAYLOAD).digest('hex');
const CSV_PAYLOAD = Buffer.from('id,sku,price\n1,widget,19.99\n2,gadget,29.99\n', 'utf8');
const CSV_SHA256 = crypto.createHash('sha256').update(CSV_PAYLOAD).digest('hex');

let disallowedUrl = '';

const disallowedSrv = http.createServer((req, res) => {
  disallowedHits++;
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<html><body>SHOULD NEVER BE REACHED</body></html>');
});

const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/order' && req.method === 'POST') {
    orderHits++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, orders: orderHits }));
    return;
  }
  if (u.pathname === '/checkout') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Checkout</title><style>
      body { margin: 0; }
      #checkout-btn { position: absolute; top: 20px; left: 20px; width: 160px; height: 40px; z-index: 1; }
      #cookie-banner { position: fixed; top: 0; left: 0; width: 1280px; height: 80px; z-index: 9999; background: #111; color: #fff; }
      #accept-cookies { position: absolute; top: 18px; left: 420px; width: 160px; height: 40px; }
      #spacer { height: 1800px; }
      #footer-buy { width: 160px; height: 40px; }
    </style></head><body>
      <button id="checkout-btn" onclick="window.__orders=(window.__orders||0)+1; fetch('/order',{method:'POST'}); document.title='Ordered '+window.__orders;">Checkout</button>
      <div id="cookie-banner" role="dialog" aria-label="Cookie Consent ${SEC_ANT}">
        <button id="accept-cookies" onclick="document.getElementById('cookie-banner').style.display='none';">Accept Cookies</button>
      </div>
      <div id="spacer"></div>
      <button id="footer-buy" onclick="window.__footer=(window.__footer||0)+1; window.__footerScrollY=window.scrollY; document.title='Footer '+window.__footer;">Buy Below Fold</button>
    </body></html>`);
    return;
  }
  if (u.pathname === '/popups') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Main Tab</title></head><body>
      <h1>Main Window</h1>
      <a id="blank-link" href="/popup-a" target="_blank">Open Popup A</a>
      <button id="js-popup" onclick="window.__pw = window.open('/popup-b', '_blank')">Open Popup B</button>
      <a id="evil-blank" href="${disallowedUrl}/evil-a" target="_blank">Blocked Popup A</a>
      <button id="evil-js" onclick="window.open('${disallowedUrl}/evil-b', '_blank')">Blocked Popup B</button>
      <a id="evil-dl" href="${disallowedUrl}/loot.bin" download="loot.bin">Blocked Download</a>
    </body></html>`);
    return;
  }
  if (u.pathname === '/popup-a') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Popup Alpha</title></head><body>
      <h1>Popup Alpha</h1>
      <button id="pop-act" onclick="document.getElementById('pop-out').textContent='clicked-alpha'">Click Alpha</button>
      <div id="pop-out">idle</div>
    </body></html>`);
    return;
  }
  if (u.pathname === '/popup-b') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Popup Beta</title></head><body><h1>Popup Beta</h1></body></html>`);
    return;
  }
  if (u.pathname === '/dialogs') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Dialogs</title></head><body>
      <button id="run-all" onclick="
        alert('Alert key ${SEC_AWS}');
        const c = confirm('Confirm action?');
        const p = prompt('Enter code:');
        document.getElementById('res').textContent = JSON.stringify({ c, p });
      ">Run Dialogs</button>
      <button id="noop-alert" onclick="alert('Notice ${SEC_ANT}')">Alert Only</button>
      <div id="res">none</div>
    </body></html>`);
    return;
  }
  if (u.pathname === '/downloads-page') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Downloads Hub</title></head><body>
      <h1>Downloads Hub</h1>
      <a id="dl-attach" href="/attachment?api_key=supersecret&tok=${SEC_PROJ}">Attachment Link</a>
      <a id="dl-attr" href="/raw-csv" download="export.csv">CSV Download</a>
    </body></html>`);
    return;
  }
  if (u.pathname === '/attachment') {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="report-${SEC_GH}.bin"`,
    });
    res.end(BIN_PAYLOAD);
    return;
  }
  if (u.pathname === '/raw-csv') {
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8' });
    res.end(CSV_PAYLOAD);
    return;
  }
  if (u.pathname === '/widgets') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Modern Widgets</title></head><body>
      <label for="rich">Rich Editor</label>
      <div id="rich" contenteditable="true">Old text</div>
      <div id="rich-log"></div>

      <label for="plan-cb">Plan</label>
      <button id="plan-cb" role="combobox" aria-expanded="false" aria-controls="plan-list" aria-activedescendant="opt-free">Free</button>
      <div id="plan-selected">Free</div>

      <form id="signup" action="/form-ok" method="POST">
        <label for="fname">Full Name</label>
        <input id="fname" name="fname" required minlength="3">
        <label for="femail">Email</label>
        <input id="femail" name="femail" type="email" required value="bad-email">
        <label for="fqty">Seats</label>
        <input id="fqty" name="fqty" type="number" min="2" max="10" value="1">
        <button id="fsubmit" type="submit">Create Account</button>
      </form>
      <button id="dis-btn" disabled>Disabled Action</button>

      <!-- Portaled Radix/Shadcn-style listbox at end of body -->
      <div id="plan-list" role="listbox" aria-label="Plans" hidden>
        <div id="opt-free" role="option" aria-selected="true" data-value="free">Free</div>
        <div id="opt-pro" role="option" aria-selected="false" data-value="pro">Pro Tier</div>
        <div id="opt-team" role="option" aria-selected="false" data-value="team">Team Tier</div>
      </div>
      <div id="row-menu" role="menu" aria-label="Actions">
        <div id="mi-archive" role="menuitem" onclick="document.getElementById('menu-out').textContent='archived'">Archive</div>
      </div>
      <div id="menu-out">none</div>

      <script>
        const rich = document.getElementById('rich');
        window.__richEv = [];
        for (const ev of ['focus', 'beforeinput', 'input', 'change']) {
          rich.addEventListener(ev, () => {
            window.__richEv.push(ev);
            document.getElementById('rich-log').textContent = window.__richEv.join(',');
          });
        }
        const cb = document.getElementById('plan-cb');
        const list = document.getElementById('plan-list');
        cb.addEventListener('click', () => {
          const opening = list.hasAttribute('hidden');
          if (opening) list.removeAttribute('hidden'); else list.setAttribute('hidden', '');
          cb.setAttribute('aria-expanded', opening ? 'true' : 'false');
        });
        for (const o of list.querySelectorAll('[role="option"]')) {
          o.addEventListener('click', () => {
            for (const x of list.querySelectorAll('[role="option"]')) x.setAttribute('aria-selected', 'false');
            o.setAttribute('aria-selected', 'true');
            cb.textContent = o.textContent;
            cb.setAttribute('aria-activedescendant', o.id);
            cb.setAttribute('aria-expanded', 'false');
            list.setAttribute('hidden', '');
            document.getElementById('plan-selected').textContent = o.textContent;
          });
        }
      </script>
    </body></html>`);
    return;
  }
  if (u.pathname === '/form-ok') {
    formHits++;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Account Created</title></head><body><h1>Success ${formHits}</h1></body></html>`);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

let daemon = null;
let tlsPort = 0;
const startDaemon = async () => {
  tlsPort = await pickFreePort();
  const fd = fs.openSync(logPath, 'a', 0o600);
  daemon = spawn(marrowdBin, [
    '--socket', sock, '--vault', vault, '--max-workers', '8', '--threads', '2', '--settle-ms', '200',
    '--listen', `127.0.0.1:${tlsPort}`,
    '--tls-cert', path.join(dir, 'tls.crt'),
    '--tls-key', path.join(dir, 'tls.key'),
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY, MARROW_AUTH_TOKEN: AUTH_TOK },
  });
  daemon.done = new Promise(r => daemon.on('exit', (code, sig) => r(sig || code)));
  for (let i = 0; i < 150 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(100);
};
const stopDaemon = async () => {
  if (!daemon) return 0;
  daemon.kill('SIGTERM');
  const rc = await daemon.done;
  daemon = null;
  return rc;
};

(async () => {
  await new Promise(r => disallowedSrv.listen(0, '127.0.0.1', r));
  disallowedUrl = `http://127.0.0.1:${disallowedSrv.address().port}`;
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const baseOrigin = new URL(baseUrl).origin;

  await startDaemon();
  check('profile create 5', (await cli(['profile', 'create', '--count', '5'])).code, 0);

  // ---- 1. Cookie Banner Occlusion + Auto-Scroll ----
  check('open /checkout', (await cli(['open', 'p1', `${baseUrl}/checkout`])).code, 0);
  const blocked = await cli(['act', 'p1', 'click', '#checkout-btn']);
  check('cookie banner covering Checkout surfaces occluded_by + redacted diagnostics + 0 orders', [
    blocked.code,
    Boolean(blocked.json && blocked.json.ok === false && blocked.json.occluded === true),
    Boolean(blocked.json && blocked.json.occluded_by && blocked.json.occluded_by.role === 'dialog' && blocked.json.occluded_by.name.includes('[REDACTED_SECRET]') && !blocked.json.occluded_by.name.includes(SEC_ANT)),
    Boolean(blocked.json && blocked.json.diagnostics && blocked.json.diagnostics.no_state_change === true && blocked.json.diagnostics.occluded_by && blocked.json.diagnostics.recovery_candidates && blocked.json.diagnostics.recovery_candidates.some(c => c.name === 'Accept Cookies')),
    orderHits,
  ], [0, true, true, true, 0]);

  // Dismiss cookie banner -> Checkout click succeeds!
  check('dismiss cookie banner', (await cli(['act', 'p1', 'click', '#accept-cookies', '--no-snapshot'])).code, 0);
  const bought = await cli(['act', 'p1', 'click', '#checkout-btn']);
  check('Checkout succeeds after dismissing cookie banner', [
    bought.code,
    bought.json && bought.json.title,
    orderHits,
  ], [0, 'Ordered 1', 1]);

  // Auto-scroll off-screen button into view and click cleanly!
  const footerClick = await cli(['act', 'p1', 'click', '#footer-buy']);
  const scrollState = await cli(['act', 'p1', 'eval', '({ sy: window.__footerScrollY, top: document.getElementById("footer-buy").getBoundingClientRect().top })']);
  check('off-screen button auto-scrolls into view cleanly before acting', [
    footerClick.code,
    footerClick.json && footerClick.json.title,
    Boolean(scrollState.json && scrollState.json.value && scrollState.json.value.sy > 1000 && scrollState.json.value.top >= 0 && scrollState.json.value.top <= 800),
  ], [0, 'Footer 1', true]);

  // ---- 2. Multi-Tab Popups + tab list/switch/close + Firewall 0-byte block ----
  check('open /popups', (await cli(['open', 'p2', `${baseUrl}/popups`])).code, 0);
  const popA = await cli(['act', 'p2', 'click', '#blank-link']);
  check('<a target="_blank"> opens tracked child tab t2 and returns popup_opened', [
    popA.code,
    Boolean(popA.json && popA.json.popup_opened && popA.json.popup_opened.tab_id === 't2' && popA.json.popup_opened.url === `${baseUrl}/popup-a`),
  ], [0, true]);

  const popB = await cli(['act', 'p2', 'click', '#js-popup']);
  check('window.open() opens tracked child tab t3 and returns popup_opened', [
    popB.code,
    Boolean(popB.json && popB.json.popup_opened && popB.json.popup_opened.tab_id === 't3' && popB.json.popup_opened.url === `${baseUrl}/popup-b`),
  ], [0, true]);

  const tlist = await cli(['tab', 'list', 'p2']);
  check('marrow tab list returns t1 (active), t2, t3', [
    tlist.code,
    tlist.json && tlist.json.active_tab,
    tlist.json && tlist.json.tabs && tlist.json.tabs.map(t => t.tab_id),
  ], [0, 't1', ['t1', 't2', 't3']]);

  const tsw = await cli(['tab', 'switch', 'p2', 't2']);
  check('marrow tab switch switches to popup t2', [
    tsw.code,
    tsw.json && tsw.json.active_tab,
    tsw.json && tsw.json.title,
  ], [0, 't2', 'Popup Alpha']);

  const popAct = await cli(['act', 'p2', 'click', '#pop-act']);
  check('act interacts with switched popup tab t2 DOM', [
    popAct.code,
    popAct.out.includes('clicked-alpha'),
  ], [0, true]);

  const tclose = await cli(['tab', 'close', 'p2', 't2']);
  check('marrow tab close closes t2 and restores active tab', [
    tclose.code,
    tclose.json && tclose.json.closed,
    tclose.json && tclose.json.remaining_tabs,
  ], [0, 't2', 2]);

  // Switch back to t1 and arm Swarm Firewall allowing ONLY baseOrigin!
  check('switch back to t1', (await cli(['tab', 'switch', 'p2', 't1'])).code, 0);
  const fwPolicy = JSON.stringify({ allowed_origins: [baseOrigin], block_third_party_exfil: true, block_private_ips: true });
  check('arm firewall on p2', (await cli(['firewall', 'policy', '--profile', 'p2', '--json', fwPolicy])).code, 0);

  const evilBlank = await cli(['act', 'p2', 'click', '#evil-blank']);
  const evilJs = await cli(['act', 'p2', 'click', '#evil-js']);
  const evilDl = await cli(['act', 'p2', 'click', '#evil-dl']);
  const tlistAfterFw = await cli(['tab', 'list', 'p2']);
  check('Swarm Firewall blocks disallowed target=_blank, window.open, and <a download> with 0 bytes', [
    evilBlank.code !== 0,
    evilJs.code !== 0,
    evilDl.code !== 0,
    disallowedHits,
    tlistAfterFw.json && tlistAfterFw.json.tabs.length,
  ], [true, true, true, 0, 2]);

  // RequireApproval on popup channel stages approval cleanly and opens 0 phantom about:blank tabs!
  const fwApprPop = JSON.stringify({
    allowed_origins: [baseOrigin],
    block_third_party_exfil: true,
    block_private_ips: true,
    require_approval_methods: ['GET'],
  });
  check('arm RequireApproval GET policy on p2', (await cli(['firewall', 'policy', '--profile', 'p2', '--json', fwApprPop])).code, 0);
  const popAppr = await cli(['act', 'p2', 'click', '#blank-link']);
  const tlistAfterAppr = await cli(['tab', 'list', 'p2']);
  check('popup RequireApproval returns blocked_for_approval and opens 0 phantom tabs', [
    popAppr.code,
    Boolean(popAppr.json && popAppr.json.blocked_for_approval === true && popAppr.json.mutation_id),
    tlistAfterAppr.json && tlistAfterAppr.json.tabs.length,
  ], [0, true, 2]);

  // ---- 3. Native Dialogs (alert/confirm/prompt) + policy + redaction ----
  check('open /dialogs', (await cli(['open', 'p3', `${baseUrl}/dialogs`])).code, 0);
  const dlgDef = await cli(['act', 'p3', 'click', '#run-all']);
  check('default dialog policy accepts confirm/prompt non-blocking and redacts secrets', [
    dlgDef.code,
    Boolean(dlgDef.json && Array.isArray(dlgDef.json.dialogs) && dlgDef.json.dialogs.length === 3),
    Boolean(dlgDef.json && dlgDef.json.dialogs[0].kind === 'alert' && dlgDef.json.dialogs[0].message.includes('[REDACTED_SECRET]') && !dlgDef.out.includes(SEC_AWS)),
    Boolean(dlgDef.json && dlgDef.json.dialogs[1].kind === 'confirm' && dlgDef.json.dialogs[1].accepted === true),
    Boolean(dlgDef.json && dlgDef.json.dialogs[2].kind === 'prompt' && dlgDef.json.dialogs[2].accepted === true && dlgDef.json.dialogs[2].response === ''),
    dlgDef.out.includes('\\"c\\":true,\\"p\\":\\"\\"'),
  ], [0, true, true, true, true, true]);

  check('set dialog policy accept with custom prompt', (await cli(['dialog', 'policy', 'p3', 'accept', '--prompt', 'PROMO42'])).code, 0);
  const dlgPrompt = await cli(['act', 'p3', 'click', '#run-all']);
  check('custom prompt text delivered to JS and captured in dialogs', [
    dlgPrompt.code,
    Boolean(dlgPrompt.json && dlgPrompt.json.dialogs && dlgPrompt.json.dialogs[2].response === 'PROMO42'),
    dlgPrompt.out.includes('PROMO42'),
  ], [0, true, true]);

  check('set dialog policy dismiss', (await cli(['dialog', 'policy', 'p3', 'dismiss'])).code, 0);
  const dlgDismiss = await cli(['act', 'p3', 'click', '#run-all']);
  check('dismiss policy returns false/null and captures accepted:false', [
    dlgDismiss.code,
    Boolean(dlgDismiss.json && dlgDismiss.json.dialogs && dlgDismiss.json.dialogs[1].accepted === false && dlgDismiss.json.dialogs[2].accepted === false && dlgDismiss.json.dialogs[2].response === null),
    dlgDismiss.out.includes('\\"c\\":false,\\"p\\":null'),
  ], [0, true, true]);

  const dlgNoop = await cli(['act', 'p3', 'click', '#noop-alert']);
  check('alert-only zero-effect click surfaces redacted active_dialog in diagnostics', [
    dlgNoop.code,
    Boolean(dlgNoop.json && dlgNoop.json.diagnostics && dlgNoop.json.diagnostics.no_state_change === true && dlgNoop.json.diagnostics.active_dialog && dlgNoop.json.diagnostics.active_dialog.kind === 'alert' && dlgNoop.json.diagnostics.active_dialog.message.includes('[REDACTED_SECRET]') && !dlgNoop.out.includes(SEC_ANT)),
  ], [0, true]);

  // ---- 4. File Downloads (Content-Disposition: attachment & <a download>) + 0600 + Remote TLS -32602 ----
  check('open /downloads-page', (await cli(['open', 'p4', `${baseUrl}/downloads-page`])).code, 0);
  const dlAttach = await cli(['act', 'p4', 'click', '#dl-attach']);
  const dl0 = dlAttach.json && dlAttach.json.downloads && dlAttach.json.downloads[0];
  check('Content-Disposition: attachment captured with exact bytes/SHA-256, redacted filename/URL, DOM intact', [
    dlAttach.code,
    dlAttach.json && dlAttach.json.title,
    Boolean(dlAttach.json && Array.isArray(dlAttach.json.downloads) && dlAttach.json.downloads.length === 1),
    dl0 && dl0.bytes,
    dl0 && dl0.sha256,
    Boolean(dl0 && dl0.filename.includes('[REDACTED_SECRET]') && !dl0.filename.includes(SEC_GH)),
    Boolean(dl0 && dl0.url.includes('api_key=[REDACTED_SECRET]') && !dl0.url.includes('supersecret') && !dl0.url.includes(SEC_PROJ)),
    Boolean(!dlAttach.out.includes(SEC_GH) && !dlAttach.out.includes(SEC_PROJ)),
  ], [0, 'Downloads Hub', true, BIN_PAYLOAD.length, BIN_SHA256, true, true, true]);

  const dlAttr = await cli(['act', 'p4', 'click', '#dl-attr', '--download-dir', dlDir]);
  const savedCsvPath = path.join(dlDir, 'export.csv');
  const savedExists = fs.existsSync(savedCsvPath);
  const savedMode = savedExists ? (fs.statSync(savedCsvPath).mode & 0o777).toString(8) : '';
  const savedContent = savedExists ? fs.readFileSync(savedCsvPath) : Buffer.alloc(0);
  check('<a download> captured with exact filename/bytes/SHA-256, 0600 local save, DOM intact', [
    dlAttr.code,
    dlAttr.json && dlAttr.json.title,
    Boolean(dlAttr.json && dlAttr.json.downloads && dlAttr.json.downloads.length === 1 && dlAttr.json.downloads[0].filename === 'export.csv'),
    dlAttr.json && dlAttr.json.downloads[0].bytes,
    dlAttr.json && dlAttr.json.downloads[0].sha256,
    savedMode,
    savedContent.equals(CSV_PAYLOAD),
  ], [0, 'Downloads Hub', true, CSV_PAYLOAD.length, CSV_SHA256, '600', true]);

  // Failed local open/act with --download-dir MUST clear download_dir so subsequent calls (incl. remote TLS!) never write files!
  fs.unlinkSync(savedCsvPath);
  const failOpenDl = await cli(['open', 'p4', 'http://127.0.0.1:1/unreachable', '--download-dir', dlDir]);
  const failActDl = await cli(['act', 'p4', 'click', '#nonexistent-btn', '--download-dir', dlDir]);
  const tlsDlNoDir = await tlsRpc(tlsPort, 'act', { profile: 'p4', action: 'click', ref: '#dl-attr' });
  check('failed local open/act clears download_dir (no sticky leak into subsequent remote TLS download)', [
    failOpenDl.code !== 0,
    failActDl.code !== 0,
    Boolean(tlsDlNoDir.result && tlsDlNoDir.result.downloads && tlsDlNoDir.result.downloads.length === 1 && !tlsDlNoDir.result.downloads[0].saved_path),
    fs.existsSync(savedCsvPath),
  ], [true, true, true, false]);

  // Remote TLS MUST reject download_dir / download_out with -32602 across open, act, fetch, preview!
  const tlsOpenReject = await tlsRpc(tlsPort, 'open', { profile: 'p4', url: `${baseUrl}/attachment`, download_dir: dlDir });
  const tlsActReject = await tlsRpc(tlsPort, 'act', { profile: 'p4', action: 'click', ref: '#dl-attr', download_dir: dlDir });
  const tlsFetchReject = await tlsRpc(tlsPort, 'fetch', { profile: 'p4', method: 'GET', url: `${baseUrl}/raw-csv`, download_dir: dlDir });
  const tlsPreviewReject = await tlsRpc(tlsPort, 'preview', { profile: 'p4', action: 'click', ref: '#dl-attr', download_out: dlDir });
  check('remote TLS rejects server-side download_dir/download_out on open, act, fetch, preview with -32602', [
    tlsOpenReject.error && tlsOpenReject.error.code,
    tlsActReject.error && tlsActReject.error.code,
    tlsFetchReject.error && tlsFetchReject.error.code,
    tlsPreviewReject.error && tlsPreviewReject.error.code,
  ], [-32602, -32602, -32602, -32602]);

  // ---- 5. contenteditable, Radix/Shadcn/MUI Combobox/Menu, & HTML5 Validation ----
  check('open /widgets', (await cli(['open', 'p5', `${baseUrl}/widgets`])).code, 0);

  const ceType = await cli(['act', 'p5', 'type', '#rich', 'Hello Marrow Editor']);
  const ceEv = await cli(['act', 'p5', 'eval', 'window.__richEv']);
  check('contenteditable receives act type, fires focus/beforeinput/input/change, surfaces in snapshot', [
    ceType.code,
    ceType.out.includes('Hello Marrow Editor'),
    Boolean(ceEv.json && ceEv.json.value && ceEv.json.value.includes('focus') && ceEv.json.value.includes('beforeinput') && ceEv.json.value.includes('input') && ceEv.json.value.includes('change')),
  ], [0, true, true]);

  const ceClear = await cli(['act', 'p5', 'clear', '#rich']);
  const ceAfterClear = await cli(['act', 'p5', 'eval', 'document.getElementById("rich").textContent']);
  check('contenteditable act clear empties editor cleanly', [
    ceClear.code,
    ceAfterClear.json && ceAfterClear.json.value,
  ], [0, '']);

  // Portaled combobox + option + menuitem!
  const cbSelect = await cli(['act', 'p5', 'select', 'role=combobox[name="Plan"]', 'Pro Tier']);
  const cbAfter = await cli(['act', 'p5', 'eval', 'document.getElementById("plan-selected").textContent']);
  check('act select works cleanly on portaled Radix/Shadcn role=combobox + role=option', [
    cbSelect.code,
    cbAfter.json && cbAfter.json.value,
  ], [0, 'Pro Tier']);

  // Expand combobox -> snapshot -i exposes portaled role="option" -> click role=option directly!
  check('expand combobox', (await cli(['act', 'p5', 'click', '#plan-cb', '--no-snapshot'])).code, 0);
  const cbSnap = await cli(['snapshot', 'p5', '-i']);
  check('expanded combobox & portaled role=option appear in snapshot -i', [
    cbSnap.code,
    Boolean(cbSnap.json && cbSnap.json.nodes.some(n => n.role === 'combobox' && n.expanded === true && n.controls === 'plan-list')),
    Boolean(cbSnap.json && cbSnap.json.nodes.some(n => n.role === 'option' && n.name === 'Team Tier')),
  ], [0, true, true]);
  check('act click on portaled role=option locator selects Team Tier', [
    (await cli(['act', 'p5', 'click', 'role=option[name="Team Tier"]', '--no-snapshot'])).code,
    (await cli(['act', 'p5', 'eval', 'document.getElementById("plan-selected").textContent'])).json.value,
  ], [0, 'Team Tier']);
  check('act click on portaled role=menuitem locator succeeds', [
    (await cli(['act', 'p5', 'click', 'role=menuitem[name="Archive"]', '--no-snapshot'])).code,
    (await cli(['act', 'p5', 'eval', 'document.getElementById("menu-out").textContent'])).json.value,
  ], [0, 'archived']);

  // Invalid HTML5 form submit blocked & surfaces exact validation_errors!
  const badSub = await cli(['act', 'p5', 'click', '#fsubmit']);
  const vErrs = badSub.json && badSub.json.diagnostics && badSub.json.diagnostics.validation_errors;
  check('invalid HTML5 form submit blocks and returns exact validation_errors in diagnostics', [
    badSub.code,
    formHits,
    Boolean(badSub.json && badSub.json.diagnostics && badSub.json.diagnostics.no_state_change === true),
    Array.isArray(vErrs) && vErrs.length === 3,
    Boolean(vErrs && vErrs.some(e => e.name === 'Full Name') && vErrs.some(e => e.name === 'Email') && vErrs.some(e => e.name === 'Seats')),
  ], [0, 0, true, true, true]);

  // Disabled button failure surfaces recovery_candidates!
  const disErr = await cli(['act', 'p5', 'click', '#dis-btn']);
  check('disabled element error includes recovery_candidates in diagnostics', [
    disErr.code,
    Boolean(disErr.errJson && disErr.errJson.error && disErr.errJson.error.data && disErr.errJson.error.data.reason === 'element_disabled' && disErr.errJson.error.data.diagnostics && disErr.errJson.error.data.diagnostics.recovery_candidates.length > 0),
  ], [1, true]);

  // Fix invalid form fields -> submit now succeeds!
  check('fill valid fname', (await cli(['act', 'p5', 'type', '#fname', 'Ada Lovelace', '--no-snapshot'])).code, 0);
  check('fill valid email', (await cli(['act', 'p5', 'type', '#femail', 'ada@example.com', '--no-snapshot'])).code, 0);
  check('fill valid seats', (await cli(['act', 'p5', 'type', '#fqty', '5', '--no-snapshot'])).code, 0);
  const goodSub = await cli(['act', 'p5', 'click', '#fsubmit']);
  check('valid HTML5 form submit succeeds after fixing constraints', [
    goodSub.code,
    goodSub.json && goodSub.json.title,
    formHits,
  ], [0, 'Account Created', 1]);

  check('clean daemon stop', await stopDaemon(), 0);
  srv.close();
  disallowedSrv.close();

  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad, orderHits, formHits, disallowedHits }));
  if (bad) {
    try { console.error('--- marrowd.log ---\n' + fs.readFileSync(logPath, 'utf8').slice(-2000)); } catch {}
  }
  process.exit(bad ? 1 : 0);
})().catch(async e => {
  console.error('FAIL actionable_gate crashed:', e);
  try { console.error('--- marrowd.log ---\n' + fs.readFileSync(logPath, 'utf8').slice(-2000)); } catch {}
  try { await stopDaemon(); } catch {}
  try { srv.close(); } catch {}
  try { disallowedSrv.close(); } catch {}
  process.exit(1);
});
NODE
