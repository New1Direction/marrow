// End-to-end deterministic gate for Marrow's native Tier-3 Heavy Browser Adapter.
// Exercises: unconfigured opt-in error, native C11 RFC 6455 WS client (masking, Ping/Pong,
// fragmented frames), --tier3-cdp + MARROW_TIER3_CDP, --tier3-bin + MARROW_TIER3_BIN subprocess
// spawn, argv credential hygiene, Fetch.authRequired proxy auth, 0700 temp user-data-dir cleanup,
// bidirectional AES-256-GCM vault cookie & localStorage sync across Tier 1/2/3 & restarts,
// @eN AXTree snapshot + password masking + -i/--diff/--no-snapshot, act/eval/wait/console,
// screenshot (CLI + MCP, mode 0600, full-page, base64, Tier 1/2 error), and SIGTERM/SIGKILL
// zero-orphan process teardown.
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: tier3.js WORKDIR'); process.exit(2); }
const root = path.resolve(__dirname, '../..');
const KEY = 'tier3-gate-master-key-0123456789';

// Valid 1x1 transparent PNG.
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_BYTES = Buffer.from(PNG_B64, 'base64');

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  if (want instanceof RegExp ? want.test(g) : g === w) {
    ok++;
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 700)}`);
  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pidAlive = pid => {
  if (!pid || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};

// Minimal RFC 6455 WebSocket server framing helpers (zero external deps).
function wsFrame(opcode, payload, fin = true) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  let hdr;
  const b0 = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  if (data.length < 126) {
    hdr = Buffer.from([b0, data.length]);
  } else if (data.length < 65536) {
    hdr = Buffer.from([b0, 126, (data.length >> 8) & 0xff, data.length & 0xff]);
  } else {
    hdr = Buffer.alloc(10);
    hdr[0] = b0; hdr[1] = 127;
    hdr.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([hdr, data]);
}

// Creates a realistic mock Chromium CDP WebSocket server implementing flattened Target sessions,
// Network cookies, addScriptToEvaluateOnNewDocument localStorage sync, Fetch.authRequired,
// Accessibility.getFullAXTree, DOM.describeNode/resolveNode, Runtime.evaluate/callFunctionOn,
// and Page.captureScreenshot.
function createMockCdpServer(opts = {}) {
  const state = {
    handshakes: 0,
    maskedClientFrames: 0,
    unmaskedClientFrames: 0,
    pongsReceived: [],
    createdContexts: [],
    disposedContexts: [],
    createdTargets: [],
    closedTargets: [],
    setCookiesCalls: [],
    initScriptsAdded: 0,
    initScriptsRemoved: 0,
    authResponses: [],
    screenshotCalls: [],
    lastPingSent: false,
  };

  let nextCtx = 1, nextTarget = 1, nextSess = 1, nextInit = 1;

  const server = net.createServer(sock => {
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const cookies = new Map(); // key: name|domain|path -> cookie obj
    const storageByOrigin = new Map(); // origin -> Map(k -> v)
    const initScripts = new Map(); // id -> js source
    const contexts = new Map();
    const sessions = new Map();

    // Per-connection simulated page state.
    let page = {
      url: 'about:blank',
      title: 'Tier3 App',
      userVal: '',
      pwVal: '',
      roleVal: 'viewer',
      remember: false,
      extraItems: [],
      submitted: false,
      ready: true,
      detachedBtnRemoved: false,
      pendingAuthNav: null,
    };

    const getOrigin = u => {
      try { return new URL(u).origin; } catch { return 'null'; }
    };
    const ensureStorage = origin => {
      if (!storageByOrigin.has(origin)) storageByOrigin.set(origin, new Map());
      return storageByOrigin.get(origin);
    };
    let fragLock = false;
    let pendingFrames = [];
    const writeFrameOrQueue = bufFrame => {
      if (fragLock) pendingFrames.push(bufFrame);
      else if (!sock.destroyed) sock.write(bufFrame);
    };
    const sendJson = (obj, fragment = false) => {
      const raw = Buffer.from(JSON.stringify(obj), 'utf8');
      if (fragment && raw.length > 20) {
        const mid = Math.floor(raw.length / 2);
        writeFrameOrQueue(wsFrame(0x1, raw.subarray(0, mid), false));
        writeFrameOrQueue(wsFrame(0x0, raw.subarray(mid), true));
      } else {
        writeFrameOrQueue(wsFrame(0x1, raw, true));
      }
    };
    const sendDelayedFragmentedEvent = (obj, delayMs) => {
      const raw = Buffer.from(JSON.stringify(obj), 'utf8');
      const cut = Math.floor(raw.length / 2);
      fragLock = true;
      if (!sock.destroyed) sock.write(wsFrame(0x1, raw.subarray(0, cut), false));
      setTimeout(() => {
        if (!sock.destroyed) sock.write(wsFrame(0x0, raw.subarray(cut), true));
        fragLock = false;
        const flush = pendingFrames;
        pendingFrames = [];
        for (const f of flush) if (!sock.destroyed) sock.write(f);
      }, delayMs);
    };

    const buildAxNodes = () => {
      const kids = ['2', '2b', '3', '4', '5'];
      const nodes = [
        { nodeId: '1', ignored: false, role: { type: 'role', value: 'RootWebArea' }, name: { type: 'computedString', value: page.title }, childIds: kids },
        { nodeId: '2', ignored: false, role: { type: 'role', value: 'heading' }, name: { type: 'computedString', value: page.submitted ? `Welcome ${page.userVal}` : 'Tier3 Portal' }, properties: [{ name: 'level', value: { type: 'integer', value: 1 } }], childIds: [] },
        // Malformed AX heading level must fall back to numeric 2 without producing invalid JSON.
        { nodeId: '2b', ignored: false, role: { type: 'role', value: 'heading' }, name: { type: 'computedString', value: 'Fallback Heading' }, properties: [{ name: 'level', value: { type: 'string', value: 'bad"level' } }], childIds: [] },
        { nodeId: '3', ignored: false, role: { type: 'role', value: 'StaticText' }, name: { type: 'computedString', value: 'Rich catalog prose that interactive mode hides.' }, childIds: [] },
        {
          nodeId: '4', ignored: false, role: { type: 'role', value: 'form' }, name: { type: 'computedString', value: 'Account' },
          childIds: ['10', '11', '12', '13', '14', '15', ...(page.detachedBtnRemoved ? [] : ['16'])],
        },
        { nodeId: '5', ignored: false, role: { type: 'role', value: 'list' }, childIds: page.extraItems.map((_, idx) => String(100 + idx)) },
        { nodeId: '10', ignored: false, role: { type: 'role', value: 'textbox' }, name: { type: 'computedString', value: 'User name' }, value: { type: 'string', value: page.userVal }, backendDOMNodeId: 101, childIds: [] },
        // Deliberately omit inputType:'password' here so DOM.describeNode password masking is exercised too!
        { nodeId: '11', ignored: false, role: { type: 'role', value: 'textbox' }, name: { type: 'computedString', value: 'Password' }, value: { type: 'string', value: page.pwVal }, backendDOMNodeId: 102, childIds: [] },
        { nodeId: '12', ignored: false, role: { type: 'role', value: 'combobox' }, name: { type: 'computedString', value: 'Role' }, value: { type: 'string', value: page.roleVal }, backendDOMNodeId: 103, childIds: [] },
        { nodeId: '13', ignored: false, role: { type: 'role', value: 'checkbox' }, name: { type: 'computedString', value: 'Remember' }, properties: [{ name: 'checked', value: { type: 'tristate', value: page.remember ? 'true' : 'false' } }], backendDOMNodeId: 104, childIds: [] },
        { nodeId: '14', ignored: false, role: { type: 'role', value: 'button' }, name: { type: 'computedString', value: 'Continue' }, backendDOMNodeId: 105, childIds: [] },
        { nodeId: '15', ignored: false, role: { type: 'role', value: 'link' }, name: { type: 'computedString', value: 'Docs' }, properties: [{ name: 'url', value: { type: 'string', value: '/docs' } }], backendDOMNodeId: 106, childIds: [] },
      ];
      if (!page.detachedBtnRemoved) {
        nodes.push({ nodeId: '16', ignored: false, role: { type: 'role', value: 'button' }, name: { type: 'computedString', value: 'Remove me' }, backendDOMNodeId: 107, childIds: [] });
      }
      page.extraItems.forEach((txt, idx) => {
        nodes.push({ nodeId: String(100 + idx), ignored: false, role: { type: 'role', value: 'StaticText' }, name: { type: 'computedString', value: txt }, childIds: [] });
      });
      return nodes;
    };

    const runInitScriptsFor = origin => {
      const store = ensureStorage(origin);
      const fakeLoc = { origin };
      const fakeLs = {
        setItem: (k, v) => store.set(String(k), String(v)),
        getItem: k => store.has(String(k)) ? store.get(String(k)) : null,
      };
      const fakeSs = { setItem: () => {}, getItem: () => null };
      for (const src of initScripts.values()) {
        try {
          const fn = new Function('location', 'localStorage', 'sessionStorage', src);
          fn(fakeLoc, fakeLs, fakeSs);
        } catch {}
      }
    };

    const finishNavigation = (reqId, targetUrl, sid) => {
      page.url = targetUrl;
      page.title = targetUrl.includes('/next') ? 'Next Page' : 'Tier3 App';
      const origin = getOrigin(targetUrl);
      runInitScriptsFor(origin);
      // Simulate page script writing a new localStorage item and response setting an HttpOnly cookie.
      const store = ensureStorage(origin);
      store.set('from_t3', 'vault_synced');
      if (store.has('pre_key')) store.set('saw_pre_key', store.get('pre_key'));
      const host = (() => { try { return new URL(targetUrl).hostname; } catch { return '127.0.0.1'; } })();
      cookies.set(`t3_session|${host}|/`, {
        name: 't3_session', value: 'val_from_tier3', domain: host, path: '/',
        expires: Math.floor(Date.now() / 1000) + 3600, httpOnly: true, secure: false,
        sameSite: 'Lax', session: false,
      });

      const wrap = sid ? { sessionId: sid } : {};
      // Exercise RFC 6455 Ping -> Pong right before navigation completes.
      if (!state.lastPingSent) {
        state.lastPingSent = true;
        sock.write(wsFrame(0x9, Buffer.from('ping-t3'), true));
      }
      sendJson({ ...wrap, method: 'Network.responseReceived', params: { type: 'Document', response: { status: 200, url: targetUrl } } });
      sendJson({ ...wrap, method: 'Page.frameNavigated', params: { frame: { id: 'main', url: targetUrl } } });
      sendJson({ ...wrap, method: 'Runtime.consoleAPICalled', params: { type: 'log', args: [{ type: 'string', value: 'boot ok sid=secret_console_999' }] } });
      sendJson({ ...wrap, method: 'Page.loadEventFired', params: { timestamp: Date.now() / 1000 } });
      sendJson({ id: reqId, ...(sid ? { sessionId: sid } : {}), result: { frameId: 'main', loaderId: 'L1' } });
    };

    const handleCdp = msg => {
      const { id, method, params = {}, sessionId: sid } = msg;
      const reply = (result, fragment = false) => sendJson({ id, ...(sid ? { sessionId: sid } : {}), result }, fragment);
      const fail = (code, message) => sendJson({ id, ...(sid ? { sessionId: sid } : {}), error: { code, message } });

      switch (method) {
        case 'Target.createBrowserContext': {
          const cid = `ctx-${nextCtx++}`;
          contexts.set(cid, params);
          state.createdContexts.push({ cid, params });
          return reply({ browserContextId: cid });
        }
        case 'Target.disposeBrowserContext': {
          state.disposedContexts.push(params.browserContextId);
          return reply({});
        }
        case 'Target.createTarget': {
          const tid = `tgt-${nextTarget++}`;
          state.createdTargets.push({ tid, params });
          return reply({ targetId: tid });
        }
        case 'Target.closeTarget': {
          state.closedTargets.push(params.targetId);
          return reply({ success: true });
        }
        case 'Target.attachToTarget': {
          const newSid = `sess-${nextSess++}`;
          sessions.set(newSid, params.targetId);
          return reply({ sessionId: newSid });
        }
        case 'Page.enable':
        case 'Network.enable':
        case 'Runtime.enable':
        case 'DOM.enable':
        case 'Accessibility.enable':
        case 'Emulation.setDeviceMetricsOverride':
          return reply({});
        case 'Runtime.releaseObject': {
          reply({});
          if (params.objectId === 'obj-add') {
            // Split a console event into 2 valid RFC 6455 WS fragments across act's 25ms settle recv timeout!
            sendDelayedFragmentedEvent({
              ...(sid ? { sessionId: sid } : {}),
              method: 'Runtime.consoleAPICalled',
              params: { type: 'log', args: [{ type: 'string', value: 'split-across-timeout-ok' }] },
            }, 70);
          }
          return;
        }
        case 'Fetch.enable':
          page.fetchAuth = Boolean(params.handleAuthRequests);
          return reply({});
        case 'Fetch.continueWithAuth': {
          state.authResponses.push(params);
          reply({});
          if (page.pendingAuthNav) {
            const p = page.pendingAuthNav;
            page.pendingAuthNav = null;
            finishNavigation(p.id, p.url, p.sid);
          }
          return;
        }
        case 'Network.setCookies': {
          const list = params.cookies || [];
          state.setCookiesCalls.push(list);
          for (const c of list) {
            const dom = (c.domain || '127.0.0.1').replace(/^\./, '').toLowerCase();
            cookies.set(`${c.name}|${dom}|${c.path || '/'}`, {
              name: c.name, value: c.value, domain: c.domain || dom, path: c.path || '/',
              expires: c.expires || -1, httpOnly: Boolean(c.httpOnly), secure: Boolean(c.secure),
              sameSite: c.sameSite || 'Lax', session: !c.expires,
            });
          }
          return reply({});
        }
        case 'Network.getCookies':
          return reply({ cookies: Array.from(cookies.values()) });
        case 'Page.addScriptToEvaluateOnNewDocument': {
          const iid = `init-${nextInit++}`;
          initScripts.set(iid, params.source || '');
          state.initScriptsAdded++;
          return reply({ identifier: iid });
        }
        case 'Page.removeScriptToEvaluateOnNewDocument': {
          initScripts.delete(params.identifier);
          state.initScriptsRemoved++;
          return reply({});
        }
        case 'Page.navigate': {
          if (opts.requireProxyAuth && page.fetchAuth) {
            page.pendingAuthNav = { id, url: params.url, sid };
            const wrap = sid ? { sessionId: sid } : {};
            sendJson({
              ...wrap,
              method: 'Fetch.authRequired',
              params: {
                requestId: 'auth-req-1',
                authChallenge: { source: 'Proxy', origin: 'http://127.0.0.1:18080', scheme: 'Basic', realm: 'Proxy' },
              },
            });
            return;
          }
          return finishNavigation(id, params.url, sid);
        }
        case 'Accessibility.getFullAXTree':
          // Send AXTree as a fragmented WebSocket message to exercise RFC 6455 reassembly!
          return reply({ nodes: buildAxNodes() }, true);
        case 'DOM.describeNode': {
          const bid = params.backendNodeId;
          if (bid === 102) return reply({ node: { nodeName: 'INPUT', attributes: ['type', 'password', 'name', 'pw'] } });
          if (bid === 101) return reply({ node: { nodeName: 'INPUT', attributes: ['type', 'text', 'name', 'user'] } });
          return reply({ node: { nodeName: 'DIV', attributes: [] } });
        }
        case 'DOM.resolveNode': {
          const bid = params.backendNodeId;
          if (bid === 107 && page.detachedBtnRemoved) return fail(-32000, 'No node with given id found');
          if (bid >= 101 && bid <= 107) return reply({ object: { type: 'object', objectId: `obj-${bid}` } });
          return fail(-32000, 'No node with given id found');
        }
        case 'Runtime.evaluate': {
          const expr = String(params.expression || '');
          const origin = getOrigin(page.url);
          const store = ensureStorage(origin);
          if (expr === 'document.readyState') return reply({ result: { type: 'string', value: 'complete' } });
          if (expr.includes('document.title') && expr.includes('location.href')) {
            return reply({ result: { type: 'string', value: JSON.stringify({ url: page.url, title: page.title, ready: 'complete' }) } });
          }
          if (expr.includes('localStorage.length')) {
            const items = Array.from(store.entries());
            return reply({ result: { type: 'string', value: JSON.stringify({ origin, items }) } });
          }
          if (expr.includes('document.documentElement?document.documentElement.outerHTML')) {
            return reply({ result: { type: 'string', value: `<html><head><title>${page.title}</title></head><body><h1>${page.submitted ? 'Welcome ' + page.userVal : 'Tier3 Portal'}</h1></body></html>` } });
          }
          if (expr.startsWith('document.querySelector(')) {
            if (expr.includes('#add-btn')) return reply({ result: { type: 'object', objectId: 'obj-add' } });
            if (expr.includes('#hid')) return reply({ result: { type: 'object', objectId: 'obj-hid' } });
            if (expr.includes('#dis')) return reply({ result: { type: 'object', objectId: 'obj-dis' } });
            if (expr.includes('#missing')) return reply({ result: { type: 'object', subtype: 'null', value: null } });
            return reply({ result: { type: 'object', subtype: 'null', value: null } });
          }
          if (expr.includes("document.querySelector(s)")) {
            return reply({ result: { type: 'boolean', value: expr.includes('#ready') && page.ready } });
          }
          if (expr.includes('innerText')) {
            return reply({ result: { type: 'boolean', value: expr.includes('Ready') } });
          }
          if (expr === "document.readyState==='complete'") {
            return reply({ result: { type: 'boolean', value: true } });
          }
          if (expr.includes('throw new Error')) {
            return reply({
              result: { type: 'object', subtype: 'error', description: 'Error: tier3 boom' },
              exceptionDetails: { exceptionId: 1, text: 'Uncaught', exception: { description: 'Error: tier3 boom' } },
            });
          }
          if (expr === 'localStorage.getItem("saw_pre_key")') {
            return reply({ result: { type: 'string', value: store.get('saw_pre_key') || '' } });
          }
          if (expr === '1+41') {
            return reply({ result: { type: 'number', value: 42 } });
          }
          if (expr.startsWith('localStorage.setItem(')) {
            const m = /localStorage\.setItem\(['"]([^'"]+)['"],\s*['"]([^'"]+)['"]\)/.exec(expr);
            if (m) store.set(m[1], m[2]);
            return reply({ result: { type: 'undefined' } });
          }
          return reply({ result: { type: 'string', value: `eval:${expr}` } });
        }
        case 'Runtime.callFunctionOn': {
          const oid = params.objectId;
          const fn = String(params.functionDeclaration || '');
          const arg0 = params.arguments && params.arguments[0] ? String(params.arguments[0].value) : '';
          if (oid === 'obj-hid') return reply({ result: { type: 'object', value: { err: 'hidden' } } });
          if (oid === 'obj-dis') return reply({ result: { type: 'object', value: { err: 'disabled' } } });
          if (fn.includes('HTMLInputElement')) { // type
            if (oid === 'obj-101') { page.userVal = arg0; return reply({ result: { type: 'object', value: { ok: true } } }); }
            if (oid === 'obj-102') { page.pwVal = arg0; return reply({ result: { type: 'object', value: { ok: true } } }); }
            return reply({ result: { type: 'object', value: { err: 'not_editable' } } });
          }
          if (fn.includes('SELECT')) { // select
            if (oid === 'obj-103') {
              if (!['viewer', 'admin', 'editor'].includes(arg0)) return reply({ result: { type: 'object', value: { err: 'no_option' } } });
              page.roleVal = arg0;
              return reply({ result: { type: 'object', value: { ok: true } } });
            }
            return reply({ result: { type: 'object', value: { err: 'not_interactable' } } });
          }
          if (fn.includes('requestSubmit')) { // submit
            page.submitted = true;
            return reply({ result: { type: 'object', value: { ok: true } } });
          }
          // click
          if (oid === 'obj-104') { page.remember = !page.remember; return reply({ result: { type: 'object', value: { ok: true } } }); }
          if (oid === 'obj-105') { page.submitted = true; return reply({ result: { type: 'object', value: { ok: true } } }); }
          if (oid === 'obj-107') { page.detachedBtnRemoved = true; return reply({ result: { type: 'object', value: { ok: true } } }); }
          if (oid === 'obj-add') {
            page.extraItems.push(`Dynamic item ${page.extraItems.length + 1}`);
            return reply({ result: { type: 'object', value: { ok: true } } });
          }
          return reply({ result: { type: 'object', value: { ok: true } } });
        }
        case 'Page.captureScreenshot': {
          state.screenshotCalls.push(params);
          return reply({ data: PNG_B64 });
        }
        default:
          return fail(-32601, `'${method}' wasn't found`);
      }
    };

    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx < 0) return;
        const head = buf.subarray(0, idx).toString('utf8');
        buf = buf.subarray(idx + 4);
        const m = /^sec-websocket-key:\s*([^\r\n]+)/im.exec(head);
        if (!m) { sock.destroy(); return; }
        const accept = crypto.createHash('sha1').update(m[1].trim() + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        upgraded = true;
        state.handshakes++;
      }
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let at = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          at = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          at = 10;
        }
        const need = at + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let payload = buf.subarray(at + (masked ? 4 : 0), need);
        if (masked) {
          state.maskedClientFrames++;
          const mask = buf.subarray(at, at + 4);
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        } else {
          state.unmaskedClientFrames++;
        }
        buf = buf.subarray(need);
        if (op === 0x8) {
          sock.write(wsFrame(0x8, Buffer.alloc(0)));
          sock.end();
          return;
        }
        if (op === 0x9) {
          sock.write(wsFrame(0xa, payload));
          continue;
        }
        if (op === 0xa) {
          state.pongsReceived.push(payload.toString('utf8'));
          continue;
        }
        if (op === 0x1) {
          try { handleCdp(JSON.parse(payload.toString('utf8'))); } catch {}
        }
      }
    });
    sock.on('error', () => {});
  });

  return { server, state };
}

// Local origin HTTP server used to verify Tier 1 & Tier 2 <-> Tier 3 vault cookie/storage sync.
function createOriginSite() {
  const srv = http.createServer((req, res) => {
    if (req.url === '/seed') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'tier2_cookie=from_vault_seed; Path=/',
      });
      res.end('<!doctype html><html><head><title>Seed</title></head><body><h1>Seeded</h1><script>localStorage.setItem("pre_key","vault_before_t3");</script></body></html>');
      return;
    }
    if (req.url === '/whoami') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cookie: req.headers.cookie || '' }));
      return;
    }
    if (req.url === '/app') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>App</title></head><body><h1>App</h1><script>window.__t2 = true;</script></body></html>');
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  return srv;
}

const refByName = (snap, name) => {
  let hit;
  const walk = n => {
    if (n && typeof n === 'object') {
      if (n.name === name && n.ref) hit ??= n.ref;
      Object.values(n).forEach(walk);
    }
  };
  walk(snap);
  return hit;
};

async function startDaemon(sock, vault, logFile, extraArgs = [], extraEnv = {}) {
  const fd = fs.openSync(logFile, 'a', 0o600);
  const env = { ...process.env, MARROW_MASTER_KEY: KEY };
  delete env.MARROW_TIER3_BIN;
  delete env.MARROW_TIER3_CDP;
  Object.assign(env, extraEnv);
  const d = spawn(root + '/build/marrowd', ['--socket', sock, '--vault', vault, '--max-workers', '4', '--threads', '2', '--settle-ms', '200', ...extraArgs], {
    stdio: ['ignore', fd, fd],
    env,
  });
  fs.closeSync(fd);
  d.done = new Promise(r => d.on('exit', (c, s) => r(s || c)));
  for (let i = 0; i < 120 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(40);
  return d;
}

const makeCli = sock => (args, opts = {}) => new Promise(resolve => {
  const child = spawn(root + '/build/marrow', ['--socket', sock, ...args], {
    stdio: ['pipe', 'pipe', 'pipe'],
    ...opts,
  });
  let out = '', err = '';
  child.stdout.on('data', d => out += d.toString('utf8'));
  child.stderr.on('data', d => err += d.toString('utf8'));
  const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, opts.timeout || 20000);
  child.on('close', code => {
    clearTimeout(t);
    const o = out.trim(), e = err.trim();
    resolve({
      code,
      out: o,
      err: e,
      json: (() => { try { return JSON.parse(o); } catch { return null; } })(),
      errJson: (() => { try { return JSON.parse(e); } catch { return null; } })(),
    });
  });
  if (opts.input) child.stdin.end(opts.input); else child.stdin.end();
});

// Writes a small executable mock browser binary in `dir` that parses argv, opens a real CDP WS
// server, prints `DevTools listening on ws://127.0.0.1:<port>/devtools/browser/subproc` on stderr,
// records its argv/pid/user-data-dir/mode/auth to `recordFile`, and exits cleanly on SIGTERM
// (or ignores SIGTERM when `stubborn` is true so we test SIGTERM->SIGKILL escalation!).
function writeFakeBrowser(binPath, recordFile, stubborn = false) {
  const script = `#!/usr/bin/env node
'use strict';
const fs = require('fs'), path = require('path'), net = require('net'), crypto = require('crypto');
const argv = process.argv.slice(2);
const uddArg = argv.find(a => a.startsWith('--user-data-dir=')) || '';
const udd = uddArg.slice('--user-data-dir='.length);
let uddMode = '';
if (udd && fs.existsSync(udd)) {
  uddMode = (fs.statSync(udd).mode & 0o777).toString(8);
  fs.mkdirSync(path.join(udd, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(udd, 'nested', 'cache.bin'), 'ephemeral');
}
let leakedVaultOrSock = false;
try {
  for (const name of fs.readdirSync('/proc/self/fd')) {
    const fdNum = Number(name);
    if (fdNum >= 3) {
      try {
        const target = fs.readlinkSync('/proc/self/fd/' + name);
        if (target.includes('.db') || target.includes('.sock')) leakedVaultOrSock = true;
      } catch {}
    }
  }
} catch {}
const rec = { pid: process.pid, argv, udd, uddMode, leakedVaultOrSock, sigterm: false, auth: null };
const save = () => fs.writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify(rec));
save();

process.on('SIGTERM', () => {
  rec.sigterm = true;
  save();
  if (!${stubborn ? 'true' : 'false'}) process.exit(0);
});

function wsFrame(op, payload) {
  const d = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const h = d.length < 126 ? Buffer.from([0x80 | op, d.length]) : Buffer.from([0x80 | op, 126, d.length >> 8, d.length & 255]);
  return Buffer.concat([h, d]);
}

const srv = net.createServer(sock => {
  let buf = Buffer.alloc(0), up = false, url = 'about:blank', pendingNav = null, fetchAuth = false;
  const send = o => sock.write(wsFrame(1, JSON.stringify(o)));
  sock.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    if (!up) {
      const i = buf.indexOf('\\r\\n\\r\\n');
      if (i < 0) return;
      const head = buf.subarray(0, i).toString();
      buf = buf.subarray(i + 4);
      const m = /^sec-websocket-key:\\s*([^\\r\\n]+)/im.exec(head);
      if (!m) return sock.destroy();
      const acc = crypto.createHash('sha1').update(m[1].trim() + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      sock.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + acc + '\\r\\n\\r\\n');
      up = true;
    }
    while (buf.length >= 2) {
      const op = buf[0] & 15, masked = (buf[1] & 128) !== 0;
      let len = buf[1] & 127, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      const need = at + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let d = Buffer.from(buf.subarray(at + (masked ? 4 : 0), need));
      if (masked) { const mk = buf.subarray(at, at + 4); for (let k = 0; k < d.length; k++) d[k] ^= mk[k & 3]; }
      buf = buf.subarray(need);
      if (op === 8) { sock.write(wsFrame(8, Buffer.alloc(0))); return sock.end(); }
      if (op !== 1) continue;
      const msg = JSON.parse(d.toString());
      const { id, method, params = {}, sessionId: sid } = msg;
      const ok = r => send({ id, ...(sid ? { sessionId: sid } : {}), result: r });
      if (method === 'Target.createTarget') ok({ targetId: 't1' });
      else if (method === 'Target.attachToTarget') ok({ sessionId: 's1' });
      else if (method === 'Fetch.enable') { fetchAuth = Boolean(params.handleAuthRequests); ok({}); }
      else if (method === 'Fetch.continueWithAuth') {
        rec.auth = params.authChallengeResponse;
        save();
        ok({});
        if (pendingNav) {
          const p = pendingNav; pendingNav = null;
          url = p.url;
          send({ sessionId: p.sid, method: 'Network.responseReceived', params: { type: 'Document', response: { status: 200 } } });
          send({ sessionId: p.sid, method: 'Page.loadEventFired', params: {} });
          send({ id: p.id, sessionId: p.sid, result: { frameId: 'main' } });
        }
      } else if (method === 'Page.navigate') {
        if (fetchAuth) {
          pendingNav = { id, url: params.url, sid };
          send({ sessionId: sid, method: 'Fetch.authRequired', params: { requestId: 'r-auth', authChallenge: { source: 'Proxy' } } });
        } else {
          url = params.url;
          send({ sessionId: sid, method: 'Network.responseReceived', params: { type: 'Document', response: { status: 200 } } });
          send({ sessionId: sid, method: 'Page.loadEventFired', params: {} });
          ok({ frameId: 'main' });
        }
      } else if (method === 'Runtime.evaluate') {
        const e = String(params.expression || '');
        if (e.includes('document.title')) ok({ result: { type: 'string', value: JSON.stringify({ url, title: 'Subproc Page', ready: 'complete' }) } });
        else if (e === 'document.readyState') ok({ result: { type: 'string', value: 'complete' } });
        else if (e.includes('localStorage.length')) ok({ result: { type: 'string', value: JSON.stringify({ origin: new URL(url).origin, items: [['subproc_k', 'subproc_v']] }) } });
        else ok({ result: { type: 'string', value: '' } });
      } else if (method === 'Network.getCookies') ok({ cookies: [] });
      else if (method === 'Accessibility.getFullAXTree') ok({ nodes: [{ nodeId: '1', ignored: false, role: { value: 'RootWebArea' }, name: { value: 'Subproc Page' }, childIds: ['2'] }, { nodeId: '2', ignored: false, role: { value: 'heading' }, name: { value: 'Spawned OK' }, properties: [{ name: 'level', value: { value: 1 } }], childIds: [] }] });
      else if (method === 'Page.captureScreenshot') ok({ data: ${JSON.stringify(PNG_B64)} });
      else ok({});
    }
  });
  sock.on('error', () => {});
});
srv.listen(0, '127.0.0.1', () => {
  const port = srv.address().port;
  process.stderr.write('DevTools listening on ws://127.0.0.1:' + port + '/devtools/browser/subproc\\n');
});
`;
  fs.writeFileSync(binPath, script, { mode: 0o700 });
  fs.chmodSync(binPath, 0o700);
}

(async () => {
  const siteSrv = createOriginSite();
  await new Promise(r => siteSrv.listen(0, '127.0.0.1', r));
  const siteUrl = `http://127.0.0.1:${siteSrv.address().port}`;

  const mock = createMockCdpServer();
  await new Promise(r => mock.server.listen(0, '127.0.0.1', r));
  const cdpUrl = `ws://127.0.0.1:${mock.server.address().port}/devtools/browser/mock`;

  const sock1 = path.join(dir, 'm1.sock');
  const vault1 = path.join(dir, 'v1.db');
  const log1 = path.join(dir, 'm1.log');

  // --- Phase 1: Unconfigured Tier 3 must stay strictly opt-in & fail cleanly ---
  let d = await startDaemon(sock1, vault1, log1);
  let cli = makeCli(sock1);
  check('create profiles', (await cli(['profile', 'create', '--count', '3'])).json, { first: 'p1', last: 'p3', count: 3 });
  check('unconfigured tier 3 open fails clearly', (await cli(['open', 'p1', siteUrl + '/app', '--tier', '3'])).err, /no Tier 3/);
  const noShotPath = path.join(dir, 'should-not-exist.png');
  const unconfShot = await cli(['screenshot', 'p1', '--out', noShotPath]);
  check('screenshot on non-tier3 profile fails with tier3_required', [
    unconfShot.code,
    unconfShot.errJson && unconfShot.errJson.error && unconfShot.errJson.error.data && unconfShot.errJson.error.data.reason,
    fs.existsSync(noShotPath),
  ], [1, 'tier3_required', false]);

  // Seed p2 cookies + localStorage via Tier 2 before switching to Tier 3!
  const seedOpen = await cli(['open', 'p2', siteUrl + '/seed']);
  check('tier 2 seed opens cleanly', [seedOpen.code, seedOpen.json && seedOpen.json.title, seedOpen.json && seedOpen.json.tier], [0, 'Seed', 2]);
  d.kill('SIGTERM');
  check('phase 1 daemon stops cleanly', await d.done, 0);

  // --- Phase 2: Full CDP WebSocket mode (--tier3-cdp), vault sync, AX snapshot, act, screenshot ---
  const sock2 = path.join(dir, 'm2.sock');
  const log2 = path.join(dir, 'm2.log');
  d = await startDaemon(sock2, vault1, log2, ['--tier3-cdp', cdpUrl]);
  cli = makeCli(sock2);

  // Open p2 on Tier 3: vault cookies + localStorage MUST be pushed into Tier 3, and new Tier-3 state pulled back!
  const t3Open = await cli(['open', 'p2', siteUrl + '/app', '--tier', '3']);
  check('tier 3 open returns tier:3 snapshot', [
    t3Open.code,
    t3Open.json && t3Open.json.tier,
    t3Open.json && t3Open.json.title,
    t3Open.json && t3Open.json.status,
  ], [0, 3, 'Tier3 App', 200]);

  // Verify RFC 6455 compliance: handshake, client masking, Ping->Pong, fragmented AXTree reassembly.
  check('RFC 6455 client masking & Ping/Pong', [
    mock.state.handshakes >= 1,
    mock.state.maskedClientFrames > 0,
    mock.state.unmaskedClientFrames,
    mock.state.pongsReceived.includes('ping-t3'),
  ], [true, true, 0, true]);

  // Verify vault -> Tier 3 cookie & localStorage push (and one-shot init script cleanup!).
  check('vault cookies pushed into Tier 3 via Network.setCookies',
    mock.state.setCookiesCalls.some(list => list.some(c => c.name === 'tier2_cookie' && c.value === 'from_vault_seed')),
    true);
  check('vault localStorage pushed via init script and removed after load', [
    mock.state.initScriptsAdded >= 1,
    mock.state.initScriptsRemoved >= 1,
    (await cli(['act', 'p2', 'eval', 'localStorage.getItem("saw_pre_key")'])).json,
  ], [true, true, { value: 'vault_before_t3' }]);

  // Verify password masking on initial snapshot (empty) and after typing (via DOM.describeNode fallback!),
  // plus malformed AX heading level sanitized cleanly to numeric 2.
  const fbHead = t3Open.json && t3Open.json.nodes && t3Open.json.nodes.find(n => n.name === 'Fallback Heading');
  check('initial Tier 3 snapshot has Password control & sanitized heading level', [
    Boolean(refByName(t3Open.json, 'Password')),
    fbHead && fbHead.level,
  ], [true, 2]);

  // Interactive snapshot (-i) and diff snapshot (--diff).
  const t3Inter = await cli(['snapshot', 'p2', '-i']);
  check('Tier 3 interactive snapshot omits prose & has @eN refs', [
    t3Inter.json.interactive,
    t3Inter.json.nodes.length >= 6,
    t3Inter.json.nodes.every(n => Boolean(n.ref)),
    t3Inter.out.includes('Rich catalog prose'),
  ], [true, true, true, false]);

  const t3Full = await cli(['snapshot', 'p2']);
  const t3DiffSame = (await cli(['snapshot', 'p2', '--diff'])).json;
  check('Tier 3 diff unchanged fast path', [
    t3DiffSame.diff, t3DiffSame.changed,
    t3DiffSame.delta.added.length, t3DiffSame.delta.removed.length, t3DiffSame.delta.changed.length,
  ], [true, false, 0, 0, 0]);

  // Act: type user, type password (masked!), select role, click checkbox, submit, eval.
  const userRef = refByName(t3Full.json, 'User name');
  const pwRef = refByName(t3Full.json, 'Password');
  const roleRef = refByName(t3Full.json, 'Role');
  const submitRef = refByName(t3Full.json, 'Continue');
  const removeRef = refByName(t3Full.json, 'Remove me');

  const typedUser = await cli(['act', 'p2', 'type', userRef, 'Ada', '--diff']);
  check('Tier 3 act type updates ref with --diff', [
    typedUser.code, typedUser.json.diff, typedUser.json.changed,
    JSON.stringify(typedUser.json.delta.changed).includes('Ada'),
  ], [0, true, true, true]);

  const typedPw = await cli(['act', 'p2', 'type', pwRef, 'hunter2', '--diff']);
  const snapAfterPw = await cli(['snapshot', 'p2']);
  check('Tier 3 act type masks password in both --diff and full snapshot and never leaks plaintext', [
    typedPw.code,
    typedPw.out.includes('•••'),
    typedPw.out.includes('hunter2'),
    snapAfterPw.out.includes('•••'),
    snapAfterPw.out.includes('hunter2'),
  ], [0, true, false, true, false]);

  const selRole = await cli(['act', 'p2', 'select', roleRef, 'admin', '--no-snapshot']);
  check('Tier 3 act select honors --no-snapshot', [
    selRole.code, selRole.json.ok, selRole.json.changed, 'nodes' in selRole.json,
  ], [0, true, true, false]);

  const badOpt = await cli(['act', 'p2', 'select', roleRef, 'supervillain']);
  check('Tier 3 act select bad option returns actionable error', [
    badOpt.code, badOpt.errJson.error.data.reason,
  ], [1, 'option_not_found']);

  const clickedSub = await cli(['act', 'p2', 'click', submitRef]);
  check('Tier 3 act click submits form and updates snapshot', [
    clickedSub.code, clickedSub.out.includes('Welcome Ada'),
  ], [0, true]);

  // CSS selector click + diff, detached ref error, hidden/disabled errors, eval & eval error.
  const cssAdd = await cli(['act', 'p2', 'click', '#add-btn', '--diff']);
  check('Tier 3 CSS selector click + --diff detects added item', [
    cssAdd.code, cssAdd.json.changed, JSON.stringify(cssAdd.json.delta.added).includes('Dynamic item 1'),
  ], [0, true, true]);

  await cli(['act', 'p2', 'click', removeRef, '--no-snapshot']);
  const staleErr = await cli(['act', 'p2', 'click', removeRef]);
  check('Tier 3 detached ref returns stale_ref diagnostic', [
    staleErr.code, staleErr.errJson.error.code, staleErr.errJson.error.data.reason, staleErr.errJson.error.data.detached,
  ], [1, -32011, 'stale_ref', true]);

  check('Tier 3 hidden element error', (await cli(['act', 'p2', 'click', '#hid'])).errJson.error.data.reason, 'element_hidden');
  check('Tier 3 disabled element error', (await cli(['act', 'p2', 'click', '#dis'])).errJson.error.data.reason, 'element_disabled');
  check('Tier 3 unmatched selector error', (await cli(['act', 'p2', 'click', '#missing'])).errJson.error.data.reason, 'selector_unmatched');
  check('Tier 3 eval returns value', (await cli(['act', 'p2', 'eval', '1+41'])).json, { value: 42 });
  check('Tier 3 eval script error', (await cli(['act', 'p2', 'eval', 'throw new Error("x")'])).errJson.error.data.reason, 'script_error');

  // Console redaction + delayed fragmented WS event across recv timeout boundary + wait on Tier 3.
  const conOut = (await cli(['console', 'p2'])).out;
  check('Tier 3 console redacts cookie tokens and reassembles cross-timeout WS fragments', [
    conOut.includes('sid=[redacted]'),
    conOut.includes('secret_console_999'),
    conOut.includes('split-across-timeout-ok'),
  ], [true, false, true]);
  const waitOut = (await cli(['wait', 'p2', '--selector', '#ready', '--text', 'Ready', '--idle', '--timeout-ms', '1000'])).json;
  check('Tier 3 wait matches selector+text+idle', [waitOut.ok, waitOut.matched], [true, 'selector,text,idle']);

  // Screenshot: CLI --out (0600), --full-page (0600), relative --out (0600), base64, MCP, and Tier 2 refusal!
  const shot1 = path.join(dir, 'shot1.png');
  const shotRes1 = await cli(['screenshot', 'p2', '--out', shot1]);
  check('screenshot --out writes valid PNG with mode 0600', [
    shotRes1.code,
    shotRes1.json.ok,
    shotRes1.json.path,
    shotRes1.json.bytes,
    fs.readFileSync(shot1).equals(PNG_BYTES),
    (fs.statSync(shot1).mode & 0o777).toString(8),
  ], [0, true, shot1, PNG_BYTES.length, true, '600']);

  const shotFull = path.join(dir, 'full.png');
  const shotResFull = await cli(['screenshot', 'p2', '--out', shotFull, '--full-page']);
  check('screenshot --full-page passes captureBeyondViewport & mode 0600', [
    shotResFull.code,
    shotResFull.json.full_page,
    mock.state.screenshotCalls.some(c => c.captureBeyondViewport === true),
    (fs.statSync(shotFull).mode & 0o777).toString(8),
  ], [0, true, true, '600']);

  const shotRel = await cli(['screenshot', 'p2', '--out', 'rel-shot.png'], { cwd: dir });
  check('screenshot resolves relative --out against CLI cwd with mode 0600', [
    shotRel.code,
    fs.existsSync(path.join(dir, 'rel-shot.png')),
    (fs.statSync(path.join(dir, 'rel-shot.png')).mode & 0o777).toString(8),
  ], [0, true, '600']);

  const shotB64 = await cli(['screenshot', 'p2']);
  check('screenshot without --out returns base64 PNG', [
    shotB64.code, shotB64.json.ok, shotB64.json.format, shotB64.json.data,
  ], [0, true, 'png', PNG_B64]);

  // Symlink target must be refused (O_NOFOLLOW) so screenshot cannot overwrite arbitrary files.
  const symTarget = path.join(dir, 'protected.txt');
  const symLink = path.join(dir, 'evil-link.png');
  fs.writeFileSync(symTarget, 'untouched', { mode: 0o600 });
  fs.symlinkSync(symTarget, symLink);
  const symShot = await cli(['screenshot', 'p2', '--out', symLink]);
  check('screenshot --out refuses symlink (O_NOFOLLOW)', [
    symShot.code, fs.readFileSync(symTarget, 'utf8'),
  ], [1, 'untouched']);

  // Tier-2 profile p3 refuses screenshot with clear structured error.
  await cli(['open', 'p3', siteUrl + '/app', '--tier', '2']);
  const t2Shot = await cli(['screenshot', 'p3', '--out', path.join(dir, 'p3.png')]);
  check('screenshot refuses Tier 2 profile cleanly', [
    t2Shot.code, t2Shot.errJson.error.data.reason, fs.existsSync(path.join(dir, 'p3.png')),
  ], [1, 'tier3_required', false]);

  // MCP screenshot tool (both --out 0600 and base64).
  const mcpShotFile = path.join(dir, 'mcp-shot.png');
  const mcpRaw = await cli(['mcp'], {
    input: [
      '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'screenshot', arguments: { profile: 'p2', out: mcpShotFile, full_page: true } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'screenshot', arguments: { profile: 'p3' } } }),
    ].join('\n') + '\n',
  });
  const mcpOut = mcpRaw.out.split('\n').map(JSON.parse);
  const byId = id => mcpOut.find(m => m.id === id);
  check('MCP exposes screenshot tool and writes mode 0600 PNG', [
    byId(1).result.tools.some(t => t.name === 'screenshot'),
    JSON.parse(byId(2).result.content[0].text).ok,
    (fs.statSync(mcpShotFile).mode & 0o777).toString(8),
    byId(3).result.isError,
    JSON.parse(byId(3).result.content[0].text).reason,
  ], [true, true, '600', true, 'tier3_required']);

  // Evict p2 -> verifies CDP target & browser context teardown!
  check('evict p2 tears down Tier 3 target & browserContext', [
    (await cli(['evict', 'p2'])).json.evicted,
    mock.state.closedTargets.length >= 1,
    mock.state.disposedContexts.length >= 1,
  ], [true, true, true]);

  d.kill('SIGTERM');
  check('phase 2 daemon stops cleanly', await d.done, 0);

  // --- Phase 3: Restart daemon WITHOUT Tier 3 -> prove Tier-3 cookies & localStorage persisted in AES-256-GCM vault! ---
  const sock3 = path.join(dir, 'm3.sock');
  const log3 = path.join(dir, 'm3.log');
  d = await startDaemon(sock3, vault1, log3);
  cli = makeCli(sock3);

  const who = (await cli(['fetch', 'p2', 'GET', siteUrl + '/whoami'])).json;
  check('Tier 3 cookies persisted in vault and sent by Tier 1 fetch after restart', [
    who.status,
    JSON.parse(who.body).cookie.includes('t3_session=val_from_tier3'),
    JSON.parse(who.body).cookie.includes('tier2_cookie=from_vault_seed'),
  ], [200, true, true]);

  const lsBack = (await cli(['act', 'p2', 'eval', 'localStorage.getItem("from_t3")'])).json;
  check('Tier 3 localStorage persisted in vault and readable by Tier 2 after restart', lsBack, { value: 'vault_synced' });

  d.kill('SIGTERM');
  check('phase 3 daemon stops cleanly', await d.done, 0);

  // --- Phase 4: --tier3-bin real subprocess spawn, argv credential hygiene, Fetch.authRequired, 0700 temp dir & SIGTERM/SIGKILL zero-orphan cleanup ---
  const fakeBin = path.join(dir, 'fake-chromium');
  const recFile1 = path.join(dir, 'subproc1.json');
  writeFakeBrowser(fakeBin, recFile1, false);

  const sock4 = path.join(dir, 'm4.sock');
  const vault4 = path.join(dir, 'v4.db');
  const log4 = path.join(dir, 'm4.log');
  d = await startDaemon(sock4, vault4, log4, ['--tier3-bin', fakeBin]);
  cli = makeCli(sock4);

  const proxyFile = path.join(dir, 'proxies.txt');
  fs.writeFileSync(proxyFile, 'http://proxyuser:proxypass123@127.0.0.1:18080\n');
  check('create proxied profile', (await cli(['profile', 'create', '--count', '2', '--proxies', proxyFile])).json.count, 2);

  const subOpen = await cli(['open', 'p1', siteUrl + '/app', '--tier', '3']);
  check('subprocess Tier 3 open succeeds', [subOpen.code, subOpen.json && subOpen.json.tier, subOpen.out.includes('Spawned OK')], [0, 3, true]);

  const rec1 = JSON.parse(fs.readFileSync(recFile1, 'utf8'));
  const argvStr = rec1.argv.join(' ');
  check('subprocess argv flags & ZERO proxy credentials on command line', [
    rec1.argv.includes('--headless=new'),
    rec1.argv.includes('--remote-debugging-port=0'),
    rec1.argv.includes('--no-first-run'),
    rec1.argv.includes('--disable-background-networking'),
    rec1.argv.includes('--disable-sync'),
    rec1.argv.includes('--proxy-server=http://127.0.0.1:18080'),
    argvStr.includes('proxyuser'),
    argvStr.includes('proxypass123'),
  ], [true, true, true, true, true, true, false, false]);

  check('ephemeral user-data-dir is mode 0700 under /tmp/marrow-t3- and zero leaked fds', [
    rec1.udd.startsWith('/tmp/marrow-t3-'),
    rec1.uddMode,
    fs.existsSync(rec1.udd),
    rec1.leakedVaultOrSock,
  ], [true, '700', true, false]);

  check('proxy auth handled via CDP Fetch.authRequired', [
    rec1.auth && rec1.auth.response,
    rec1.auth && rec1.auth.username,
    rec1.auth && rec1.auth.password,
  ], ['ProvideCredentials', 'proxyuser', 'proxypass123']);

  check('subprocess pid is alive before evict', pidAlive(rec1.pid), true);
  check('evict p1 stops subprocess cleanly', (await cli(['evict', 'p1'])).json.evicted, true);
  await sleep(100);
  const rec1After = JSON.parse(fs.readFileSync(recFile1, 'utf8'));
  check('evict sent SIGTERM, reaped child (zero orphans), and removed temp dir recursively', [
    rec1After.sigterm,
    pidAlive(rec1.pid),
    fs.existsSync(rec1.udd),
  ], [true, false, false]);

  // Open p2 (spawns another subprocess) and stop daemon via SIGTERM without evicting -> must clean up child & temp dir!
  const subOpen2 = await cli(['open', 'p2', siteUrl + '/app', '--tier', '3']);
  check('second subprocess open succeeds', subOpen2.code, 0);
  const rec2 = JSON.parse(fs.readFileSync(recFile1, 'utf8'));
  check('second subprocess alive before daemon SIGTERM', [pidAlive(rec2.pid), fs.existsSync(rec2.udd)], [true, true]);
  d.kill('SIGTERM');
  check('phase 4 daemon stops cleanly on SIGTERM', await d.done, 0);
  await sleep(100);
  check('daemon SIGTERM cleaned up active Tier 3 subprocess & temp dir (zero orphans)', [
    pidAlive(rec2.pid),
    fs.existsSync(rec2.udd),
  ], [false, false]);

  // --- Phase 5: MARROW_TIER3_BIN env var + stubborn child SIGTERM->SIGKILL escalation ---
  const fakeStubborn = path.join(dir, 'fake-stubborn');
  const recFileStub = path.join(dir, 'subproc-stub.json');
  writeFakeBrowser(fakeStubborn, recFileStub, true);
  const sock5 = path.join(dir, 'm5.sock');
  const log5 = path.join(dir, 'm5.log');
  d = await startDaemon(sock5, vault4, log5, [], { MARROW_TIER3_BIN: fakeStubborn });
  cli = makeCli(sock5);
  check('MARROW_TIER3_BIN env var spawns Tier 3', (await cli(['open', 'p1', siteUrl + '/app', '--tier', '3'])).code, 0);
  const recStub = JSON.parse(fs.readFileSync(recFileStub, 'utf8'));
  check('stubborn child alive before evict', pidAlive(recStub.pid), true);
  check('evict escalates SIGTERM->SIGKILL on stubborn child', (await cli(['evict', 'p1'])).json.evicted, true);
  await sleep(100);
  const recStubAfter = JSON.parse(fs.readFileSync(recFileStub, 'utf8'));
  check('stubborn child received SIGTERM, was SIGKILLed & reaped, temp dir removed', [
    recStubAfter.sigterm, pidAlive(recStub.pid), fs.existsSync(recStub.udd),
  ], [true, false, false]);
  d.kill('SIGTERM');
  check('phase 5 daemon stops cleanly', await d.done, 0);

  // --- Phase 5b: MARROW_TIER3_CDP env var + oversized WebSocket frame rejection (32 MiB cap) ---
  const sock5b = path.join(dir, 'm5b.sock');
  const log5b = path.join(dir, 'm5b.log');
  d = await startDaemon(sock5b, vault1, log5b, [], { MARROW_TIER3_CDP: cdpUrl });
  cli = makeCli(sock5b);
  const envCdpOpen = await cli(['open', 'p1', siteUrl + '/app', '--tier', '3']);
  check('MARROW_TIER3_CDP env var connects cleanly', [envCdpOpen.code, envCdpOpen.json && envCdpOpen.json.tier], [0, 3]);
  d.kill('SIGTERM');
  check('phase 5b daemon stops cleanly', await d.done, 0);

  // Rogue WS server sending a 64-bit frame claiming 64 MiB (> 32 MiB limit) must be rejected cleanly without crash.
  const rogueSrv = net.createServer(sock => {
    let b = Buffer.alloc(0);
    sock.on('data', chunk => {
      b = Buffer.concat([b, chunk]);
      const idx = b.indexOf('\r\n\r\n');
      if (idx < 0) return;
      const m = /^sec-websocket-key:\s*([^\r\n]+)/im.exec(b.subarray(0, idx).toString());
      if (!m) return sock.destroy();
      const acc = crypto.createHash('sha1').update(m[1].trim() + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      const hugeHdr = Buffer.alloc(10);
      hugeHdr[0] = 0x81; hugeHdr[1] = 127;
      hugeHdr.writeBigUInt64BE(BigInt(64 * 1024 * 1024), 2);
      sock.write(Buffer.concat([
        Buffer.from(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`),
        hugeHdr,
      ]));
    });
    sock.on('error', () => {});
  });
  await new Promise(r => rogueSrv.listen(0, '127.0.0.1', r));
  const rogueUrl = `ws://127.0.0.1:${rogueSrv.address().port}/devtools/page/rogue`;
  const sock5c = path.join(dir, 'm5c.sock');
  const log5c = path.join(dir, 'm5c.log');
  d = await startDaemon(sock5c, vault1, log5c, ['--tier3-cdp', rogueUrl]);
  cli = makeCli(sock5c);
  const rogueOpen = await cli(['open', 'p1', siteUrl + '/app', '--tier', '3']);
  check('oversized WebSocket frame (>32 MiB) rejected cleanly and daemon stays healthy', [
    rogueOpen.code,
    /32 MiB/.test(rogueOpen.err),
    (await cli(['stats'])).code,
  ], [1, true, 0]);
  d.kill('SIGTERM');
  check('phase 5c daemon stops cleanly', await d.done, 0);
  rogueSrv.close();

  // --- Phase 6: Security & encryption audit across vault files & daemon logs ---
  const allLogs = [log1, log2, log3, log4, log5, log5b, log5c].map(f => fs.existsSync(f) ? fs.readFileSync(f, 'latin1') : '').join('\n');
  check('daemon logs hold ZERO secrets (passwords, cookies, proxy creds, master key)', [
    allLogs.includes('hunter2'),
    allLogs.includes('proxypass123'),
    allLogs.includes('val_from_tier3'),
    allLogs.includes('secret_console_999'),
    allLogs.includes(KEY),
  ], [false, false, false, false, false]);

  const rawVault1 = fs.readFileSync(vault1, 'latin1');
  const rawVault4 = fs.readFileSync(vault4, 'latin1');
  check('AES-256-GCM vaults hold ZERO plaintext cookies, localStorage, or proxy creds', [
    rawVault1.includes('val_from_tier3'),
    rawVault1.includes('vault_synced'),
    rawVault1.includes('from_vault_seed'),
    rawVault1.includes('hunter2'),
    rawVault4.includes('proxypass123'),
    rawVault4.includes('subproc_v'),
  ], [false, false, false, false, false, false]);

  mock.server.close();
  siteSrv.close();
  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL tier3 gate crashed:', e);
  process.exit(1);
});
