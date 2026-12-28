// End-to-end verification gate for Phase 7 Track 2 (Real-World Open-Web Compatibility Burn-Down):
// 1. Wasm SIMD128 (v128 loads/stores/splats/shuffle/swizzle/i8x16..f64x2 + OOB trap + fuel abort)
// 2. Cooperative Per-Lane Web Workers (classic/module/blob, importScripts, postMessage, fetch,
//    Wasm, terminate, MAX_WORKERS cap, fuel cap, NetPolicy readonly/offline, 0 OS thread leak)
// 3. Native Tier-2 Nested Iframes (depth 3 & 4 native, depth 5 escalation) & Child Module Iframes
//    (relative import, dynamic import(), importmap, child DOM & events, parent postMessage)
// 4. <dialog> (show/showModal/close/requestClose/returnValue/cancel/close/form method=dialog/inert)
//    + HTML Popover API (auto/manual/showPopover/hidePopover/togglePopover/beforetoggle/toggle/
//    popovertarget/popovertargetaction/light-dismiss) + Top Real-Audit Web API fixes.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const dir = process.argv[2];
if (!dir) { console.error('usage: openweb.js WORKDIR'); process.exit(2); }
const root = path.resolve(__dirname, '../..');
const marrowBin = path.join(root, 'build/marrow');
const daemonBin = path.join(root, 'build/marrowd');
const KEY = 'openweb-gate-master-key-0123456789ab';

let ok = 0, bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = want instanceof RegExp ? want : (typeof want === 'string' ? want : JSON.stringify(want));
  const pass = want instanceof RegExp ? want.test(g) : g === w;
  if (pass) {
    ok++;
    console.log(`ok   ${name}`);
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 700)}`);
  }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

function threadCountOf(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = /^Threads:\s*(\d+)/m.exec(s);
    return m ? Number(m[1]) : -1;
  } catch { return -1; }
}

function createFixtureSite() {
  return http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    const html = body => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    };
    const js = body => {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(body);
    };

    if (p === '/plain') return html('<!doctype html><html><head><title>Plain</title></head><body><h1>Plain</h1><p>Done</p></body></html>');

    // ---- 1. Wasm SIMD128 Page ----
    if (p === '/simd') {
      return html(`<!doctype html><html><head><title>SIMD128</title></head><body>
        <pre id="out">pending</pre>
        <script>
          function uleb(n) { const a = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; a.push(b); } while (n); return a; }
          function sleb(n) { const a = []; for (;;) { let b = n & 0x7f; n >>= 7; if ((n === 0 && !(b & 0x40)) || (n === -1 && (b & 0x40))) { a.push(b); break; } a.push(b | 0x80); } return a; }
          function sec(id, body) { return [id, ...uleb(body.length), ...body]; }
          function str(s) { const b = [...new TextEncoder().encode(s)]; return [...uleb(b.length), ...b]; }
          function fd(op) { return [0xfd, ...uleb(op)]; }
          function f32b(x) { const dv = new DataView(new ArrayBuffer(4)); dv.setFloat32(0, x, true); return [...new Uint8Array(dv.buffer)]; }
          function f64b(x) { const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, x, true); return [...new Uint8Array(dv.buffer)]; }
          function i32b(x) { const dv = new DataView(new ArrayBuffer(4)); dv.setInt32(0, x, true); return [...new Uint8Array(dv.buffer)]; }

          // Module with:
          // f0(): i32x4.add + extract_lane -> (10+1) + (20+2) + (30+3) + (40+4) = 110
          // f1(): f32x4.sqrt + mul + extract_lane -> sqrt([4,9,16,25]) * 2 -> lane 3 = 10
          // f2(): v128.store + v128.load + i8x16.shuffle + i8x16.swizzle + v128.bitselect + v128.any_true
          // f3(): f64x2.add + i64x2.shl + i32x4.dot_i16x8_s + i32x4.trunc_sat_f32x4_s
          // f4(): OOB v128.load trap
          // f5(v128): exported v128 param -> JS boundary TypeError
          const types = [
            0x60, 0, 1, 0x7f,
            0x60, 0, 1, 0x7d,
            0x60, 0, 1, 0x7f,
            0x60, 0, 1, 0x7f,
            0x60, 0, 1, 0x7f,
            0x60, 1, 0x7b, 1, 0x7f,
          ];
          const b0 = [
            0, // 0 locals
            ...fd(12), ...i32b(10), ...i32b(20), ...i32b(30), ...i32b(40),
            ...fd(12), ...i32b(1), ...i32b(2), ...i32b(3), ...i32b(4),
            ...fd(174), // i32x4.add
            0x21, 0, // oops no local - use local 0!
          ];
          // Rebuild bodies cleanly with explicit locals
          const body0 = [
            1, 1, 0x7b, // 1 local of v128
            ...fd(12), ...i32b(10), ...i32b(20), ...i32b(30), ...i32b(40),
            ...fd(12), ...i32b(1), ...i32b(2), ...i32b(3), ...i32b(4),
            ...fd(174), // i32x4.add
            0x21, 0,
            0x20, 0, ...fd(27), 0,
            0x20, 0, ...fd(27), 1, 0x6a,
            0x20, 0, ...fd(27), 2, 0x6a,
            0x20, 0, ...fd(27), 3, 0x6a,
            0x0b
          ];
          const body1 = [
            0,
            ...fd(12), ...f32b(4), ...f32b(9), ...f32b(16), ...f32b(25),
            ...fd(227), // f32x4.sqrt -> [2, 3, 4, 5]
            0x43, ...f32b(2), ...fd(19), // f32x4.splat(2)
            ...fd(230), // f32x4.mul -> [4, 6, 8, 10]
            ...fd(31), 3, // f32x4.extract_lane 3 -> 10.0
            0x0b
          ];
          const body2 = [
            1, 1, 0x7b,
            // store [10,20,30,40, ...] at offset 0
            0x41, 0,
            ...fd(12), 10,20,30,40,50,60,70,80, 1,2,3,4,5,6,7,8,
            ...fd(11), 0, 0, // v128.store align=0 offset=0
            0x41, 0, ...fd(0), 0, 0, // v128.load
            // swizzle with indices [3, 2, 1, 0, 16, 0, 0, 0, ...] -> [40, 30, 20, 10, 0, ...]
            ...fd(12), 3,2,1,0,16,0,0,0, 0,0,0,0,0,0,0,0,
            ...fd(14), // i8x16.swizzle
            // shuffle with [0,1,2,3, 16,17, ...] and second vec [100, ...]
            ...fd(12), 100,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,
            ...fd(13), 0,1,2,3,16,4,0,0, 0,0,0,0,0,0,0,0, // i8x16.shuffle -> [40,30,20,10,100,0,...]
            0x21, 0,
            0x20, 0, ...fd(22), 0, // u8[0]=40
            0x20, 0, ...fd(22), 4, 0x6a, // +100 = 140
            0x20, 0, ...fd(22), 5, 0x6a, // +0 = 140
            0x20, 0, ...fd(83), 0x6a, // + any_true(1) = 141
            0x0b
          ];
          const body3 = [
            0,
            // i32x4.dot_i16x8_s([1,2,3,4,0,0,0,0], [5,6,7,8,0,0,0,0]) -> lane0 = 1*5+2*6=17, lane1 = 3*7+4*8=53
            ...fd(12), 1,0, 2,0, 3,0, 4,0, 0,0, 0,0, 0,0, 0,0,
            ...fd(12), 5,0, 6,0, 7,0, 8,0, 0,0, 0,0, 0,0, 0,0,
            ...fd(186), // i32x4.dot_i16x8_s
            ...fd(27), 1, // lane 1 = 53
            // + f64x2.add([1.5, 2.5], [2.5, 4.5]) -> lane 1 = 7.0 -> i32.trunc_f64_s = 7 -> 60
            ...fd(12), ...f64b(1.5), ...f64b(2.5),
            ...fd(12), ...f64b(2.5), ...f64b(4.5),
            ...fd(240), // f64x2.add
            ...fd(33), 1, // f64x2.extract_lane 1 = 7.0
            0xaa, // i32.trunc_f64_s
            0x6a, // 53 + 7 = 60
            // + i32x4.trunc_sat_f32x4_s([3.9, -2.9, 1e20, NaN]) lane 0 = 3 -> 63
            ...fd(12), ...f32b(3.9), ...f32b(-2.9), ...f32b(1e20), ...f32b(NaN),
            ...fd(248), // i32x4.trunc_sat_f32x4_s
            ...fd(27), 0, // 3
            0x6a, // 63
            0x0b
          ];
          const body4 = [
            0,
            0x41, ...sleb(65530), ...fd(0), 0, 0, // v128.load at 65530 (> 65536 - 16) -> OOB trap!
            ...fd(27), 0,
            0x0b
          ];
          const body5 = [ 0, 0x20, 0, ...fd(27), 0, 0x0b ];

          const wasm = new Uint8Array([
            0x00,0x61,0x73,0x6d, 0x01,0x00,0x00,0x00,
            ...sec(1, [6, ...types]),
            ...sec(3, [6, 0, 1, 2, 3, 4, 5]),
            ...sec(5, [1, 0x00, 1]), // 1 page memory
            ...sec(7, [6,
              ...str('f0'), 0, 0,
              ...str('f1'), 0, 1,
              ...str('f2'), 0, 2,
              ...str('f3'), 0, 3,
              ...str('f4'), 0, 4,
              ...str('f5'), 0, 5,
            ]),
            ...sec(10, [6,
              ...uleb(body0.length), ...body0,
              ...uleb(body1.length), ...body1,
              ...uleb(body2.length), ...body2,
              ...uleb(body3.length), ...body3,
              ...uleb(body4.length), ...body4,
              ...uleb(body5.length), ...body5,
            ]),
          ]);
          const inst = new WebAssembly.Instance(new WebAssembly.Module(wasm));
          const r = {
            valid: WebAssembly.validate(wasm),
            f0: inst.exports.f0(),
            f1: inst.exports.f1(),
            f2: inst.exports.f2(),
            f3: inst.exports.f3(),
            oobTrap: false,
            v128TypeErr: false,
          };
          try { inst.exports.f4(); } catch (e) { r.oobTrap = e instanceof WebAssembly.RuntimeError; }
          try { inst.exports.f5(0); } catch (e) { r.v128TypeErr = e instanceof TypeError; }
          document.getElementById('out').textContent = JSON.stringify(r);
        </script>
      </body></html>`);
    }

    // ---- 2. Web Workers fixtures ----
    if (p === '/api/worker-data') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ method: req.method, ok: true, value: 99 }));
    }
    if (p === '/worker-lib.js') {
      return js('function triple(x) { return x * 3; }\n');
    }
    if (p === '/worker-classic.js') {
      return js(`
        importScripts('/worker-lib.js');
        const enc = new TextEncoder().encode('hi');
        const dec = new TextDecoder().decode(enc);
        const hasWin = typeof window !== 'undefined';
        const hasDoc = typeof document !== 'undefined';
        const uuidOk = typeof crypto.randomUUID() === 'string' && crypto.randomUUID().length === 36;
        // Tiny Wasm add(a,b) inside worker
        const wb = new Uint8Array([0,97,115,109,1,0,0,0,1,7,1,96,2,127,127,1,127,3,2,1,0,7,7,1,3,97,100,100,0,0,10,9,1,7,0,32,0,32,1,106,11]);
        const wsum = new WebAssembly.Instance(new WebAssembly.Module(wb)).exports.add(17, 25);
        self.onmessage = async function(ev) {
          const d = ev.data;
          if (d.cmd === 'work') {
            const resp = await fetch('/api/worker-data');
            const j = await resp.json();
            setTimeout(() => {
              self.postMessage({
                name: self.name,
                tripled: triple(d.n),
                dec, hasWin, hasDoc, uuidOk, wsum,
                fetched: j.value,
                mapVal: d.map.get('k'),
                bytesLen: d.bytes.byteLength,
                big: d.big + 1n,
              });
            }, 10);
          } else if (d.cmd === 'post') {
            try {
              const r = await fetch('/api/worker-data', { method: 'POST', body: 'x=1' });
              self.postMessage({ postOk: r.ok, status: r.status });
            } catch (e) {
              self.postMessage({ postBlocked: true, err: String(e && e.message || e) });
            }
          }
        };
      `);
    }
    if (p === '/worker-helper.mjs') {
      return js('export const FACTOR = 7;\nexport function compute(x) { return x * FACTOR; }\n');
    }
    if (p === '/worker-mod.mjs') {
      return js(`
        import { compute } from './worker-helper.mjs';
        self.addEventListener('message', ev => {
          self.postMessage({ modResult: compute(ev.data.x), name: self.name });
          self.close();
        });
      `);
    }
    if (p === '/workers-page') {
      return html(`<!doctype html><html><head><title>Workers</title></head><body>
        <pre id="out">pending</pre>
        <button id="post-btn" type="button">Worker POST</button>
        <pre id="post-out">idle</pre>
        <script>
          const state = {};
          const done = () => {
            if (state.classic && state.mod && state.blob && state.fuelErr && state.secErr && state.capErr) {
              document.getElementById('out').textContent = JSON.stringify(state);
            }
          };
          // 1. Classic HTTP Worker
          const w1 = new Worker('/worker-classic.js', { name: 'calc' });
          window._w1 = w1;
          w1.onmessage = ev => {
            if (ev.data.postOk || ev.data.postBlocked) {
              document.getElementById('post-out').textContent = JSON.stringify(ev.data);
              return;
            }
            state.classic = { ...ev.data, big: String(ev.data.big) };
            done();
          };
          w1.postMessage({ cmd: 'work', n: 14, map: new Map([['k', 'v1']]), bytes: new Uint8Array([1,2,3,4]), big: 9007199254740993n });

          document.getElementById('post-btn').addEventListener('click', () => {
            w1.postMessage({ cmd: 'post' });
          });

          // 2. Module HTTP Worker (self.close() after reply)
          const w2 = new Worker('/worker-mod.mjs', { type: 'module', name: 'esm-w' });
          w2.addEventListener('message', ev => { state.mod = ev.data; done(); });
          w2.postMessage({ x: 6 });

          // 3. Blob URL Worker + terminate()
          const burl = URL.createObjectURL(new Blob([
            'let n = 0; self.onmessage = e => { n++; self.postMessage({ blob: e.data.v + ":" + n }); setTimeout(() => self.postMessage({ late: true }), 120); };'
          ], { type: 'application/javascript' }));
          const w3 = new Worker(burl);
          let lateSeen = false;
          w3.onmessage = ev => {
            if (ev.data.late) { lateSeen = true; return; }
            w3.terminate();
            setTimeout(() => { state.blob = { got: ev.data.blob, lateSeen }; done(); }, 180);
          };
          w3.postMessage({ v: 'ok' });

          // 4. Worker fuel cap: infinite loop kills ONLY worker, parent survives!
          const loopUrl = URL.createObjectURL(new Blob(['while(true){}'], { type: 'application/javascript' }));
          const w4 = new Worker(loopUrl);
          w4.onerror = ev => { state.fuelErr = String(ev.message || 'err'); done(); };

          // 5. Cross-origin SecurityError
          try { new Worker('http://cross.invalid/w.js'); state.secErr = 'none'; }
          catch (e) { state.secErr = e.name; }

          // 6. MAX_WORKERS = 8 cap check (spawn idle blob workers, 9th must trigger error, then clean up!)
          const idleUrl = URL.createObjectURL(new Blob(['self.onmessage = () => {};'], { type: 'application/javascript' }));
          setTimeout(() => {
            const extras = [];
            let capHit = '';
            for (let i = 0; i < 10; i++) {
              const ew = new Worker(idleUrl);
              ew.onerror = ev => { if (!capHit) { capHit = ev.message; } };
              extras.push(ew);
            }
            setTimeout(() => {
              for (const ew of extras) ew.terminate();
              state.capErr = capHit || 'missed';
              done();
            }, 60);
          }, 50);
        </script>
      </body></html>`);
    }

    // ---- 3. Nested Iframes (depth 3 & 4 native, depth 5 escalate) & Child Module Iframes ----
    if (p === '/nest/leaf') {
      return html(`<!doctype html><html><body>
        <h4>Depth Leaf</h4>
        <p id="leaf-out">leaf-idle</p>
        <input id="leaf-in" type="text" placeholder="Deep Leaf Input">
        <button id="leaf-btn" type="button">Deep Leaf Go</button>
        <script>
          document.getElementById('leaf-btn').addEventListener('click', () => {
            const chainOk = window.parent !== window && window.top !== window && window.parent !== window.top;
            document.getElementById('leaf-out').textContent = 'leaf:' + document.getElementById('leaf-in').value + ':chain=' + chainOk;
          });
        </script>
      </body></html>`);
    }
    if (p === '/nest/l4') return html('<!doctype html><html><body><h3>L4</h3><iframe title="L5" src="/nest/leaf"></iframe></body></html>');
    if (p === '/nest/l3') return html('<!doctype html><html><body><h3>L3</h3><iframe title="L4" src="/nest/leaf"></iframe></body></html>');
    if (p === '/nest/l3-deep') return html('<!doctype html><html><body><h3>L3</h3><iframe title="L4" src="/nest/l4"></iframe></body></html>');
    if (p === '/nest/l2') return html('<!doctype html><html><body><h2>L2</h2><iframe title="L3" src="/nest/l3"></iframe></body></html>');
    if (p === '/nest/l2-deep') return html('<!doctype html><html><body><h2>L2</h2><iframe title="L3" src="/nest/l3-deep"></iframe></body></html>');
    if (p === '/nest/l1') return html('<!doctype html><html><body><h2>L1</h2><iframe title="L2" src="/nest/l2"></iframe></body></html>');
    if (p === '/nest/l1-deep') return html('<!doctype html><html><body><h2>L1</h2><iframe title="L2" src="/nest/l2-deep"></iframe></body></html>');
    if (p === '/nested-depth4') return html('<!doctype html><html><head><title>Depth 4 Native</title></head><body><h1>Outer D4</h1><iframe title="L1" src="/nest/l1"></iframe></body></html>');
    if (p === '/nested-depth5') return html('<!doctype html><html><head><title>Depth 5 Wall</title></head><body><h1>Outer D5</h1><iframe title="L1" src="/nest/l1-deep"></iframe></body></html>');

    if (p === '/mframe/sub/helper.mjs') return js('export const PREFIX = "CHILD_MOD";\nexport function fmt(a, b) { return `${PREFIX}:${a}:${b}`; }\n');
    if (p === '/mframe/sub/dyn.mjs') return js('export const DYN = "DYN_OK";\n');
    if (p === '/mframe/sub/mapped.mjs') return js('export const MAP_VAL = "IMAP_OK";\n');
    if (p === '/mframe/entry.mjs') {
      return js(`
        import { fmt } from './sub/helper.mjs';
        import { MAP_VAL } from 'child-alias';
        const dyn = await import('./sub/dyn.mjs');
        const out = document.getElementById('m-out');
        out.textContent = fmt(MAP_VAL, dyn.DYN) + ':' + import.meta.url.endsWith('/mframe/entry.mjs');
        document.getElementById('m-btn').addEventListener('click', () => {
          out.textContent = 'CHILD_MOD_CLICKED:' + document.getElementById('m-in').value;
        });
        window.parent.postMessage({ fromChildMod: out.textContent }, '*');
      `);
    }
    if (p === '/mframe/child.html') {
      return html(`<!doctype html><html><body>
        <h2>Module Child</h2>
        <p id="m-out">waiting</p>
        <input id="m-in" type="text" placeholder="Child Mod Input">
        <button id="m-btn" type="button">Child Mod Action</button>
        <script type="importmap">{"imports":{"child-alias":"./sub/mapped.mjs"}}</script>
        <script type="module" src="./entry.mjs"></script>
      </body></html>`);
    }
    if (p === '/module-iframe-native') {
      return html(`<!doctype html><html><head><title>Module Iframe Native</title></head><body>
        <h1>Host Page</h1>
        <p id="host-msg">host-waiting</p>
        <iframe id="mf" title="Mod Child" src="/mframe/child.html"></iframe>
        <script>
          window.addEventListener('message', ev => {
            if (ev.data && ev.data.fromChildMod) {
              document.getElementById('host-msg').textContent = 'HOST_GOT:' + ev.data.fromChildMod;
            }
          });
        </script>
      </body></html>`);
    }

    // ---- 4. <dialog>, Popover API & Real-Audit Web API Fixes ----
    if (p === '/dialog-popover') {
      return html(`<!doctype html><html><head><title>Dialog & Popover</title></head><body>
        <h1>Main Page</h1>
        <button id="bg-btn" type="button">Background Action</button>
        <p id="bg-out">bg-0</p>

        <dialog id="dlg">
          <h2>Confirm Modal</h2>
          <form method="dialog">
            <button id="dlg-yes" value="accepted" type="submit">Accept Dialog</button>
            <button id="dlg-no" value="declined" type="submit">Decline Dialog</button>
          </form>
        </dialog>

        <button id="open-modal" type="button">Open Modal</button>
        <button id="pop-btn" type="button" popovertarget="pop-auto">Toggle Auto Popover</button>
        <button id="pop-man-btn" type="button" popovertarget="pop-man" popovertargetaction="show">Show Manual Popover</button>
        <button id="outside-btn" type="button">Outside Click</button>

        <div id="pop-auto" popover="auto">
          <p>Auto Popover Body</p>
          <button id="inside-pop" type="button">Inside Auto Popover</button>
        </div>
        <div id="pop-man" popover="manual">
          <p>Manual Popover Body</p>
        </div>

        <pre id="diag-log"></pre>
        <script>
          const log = [];
          const flush = () => { document.getElementById('diag-log').textContent = JSON.stringify(log); };
          const dlg = document.getElementById('dlg');
          const popAuto = document.getElementById('pop-auto');
          const popMan = document.getElementById('pop-man');

          // Initial closed rects must be 0x0!
          log.push({ initDlgW: dlg.getBoundingClientRect().width, initPopW: popAuto.getBoundingClientRect().width });

          // InvalidStateError check for disconnected dialog.showModal()
          try { document.createElement('dialog').showModal(); log.push('no-err'); }
          catch (e) { log.push({ discErr: e.name }); }

          document.getElementById('bg-btn').addEventListener('click', () => {
            document.getElementById('bg-out').textContent = 'bg-clicked';
          });
          document.getElementById('open-modal').addEventListener('click', () => {
            dlg.showModal();
          });
          dlg.addEventListener('close', () => {
            log.push({ closed: true, rv: dlg.returnValue, open: dlg.open });
            flush();
          });
          popAuto.addEventListener('beforetoggle', ev => {
            log.push({ bt: 'auto', old: ev.oldState, nw: ev.newState });
            flush();
          });
          popAuto.addEventListener('toggle', ev => {
            log.push({ tg: 'auto', old: ev.oldState, nw: ev.newState });
            flush();
          });
          popMan.addEventListener('toggle', ev => {
            log.push({ tg: 'man', old: ev.oldState, nw: ev.newState });
            flush();
          });
          flush();
        </script>
      </body></html>`);
    }

    if (p === '/audit-fixes') {
      return html(`<!doctype html><html><head><title>Audit Fixes</title></head><body>
        <div id="target" data-a="1" data-b="2" data-c="3"><span class="x">one</span><span class="x">two</span></div>
        <link id="lnk" rel="stylesheet" href="/a.css">
        <button id="ev-btn" type="button">EvBtn</button>
        <pre id="out">pending</pre>
        <script>
          const res = {};
          // 1. React 19 live attributes + removeAttributeNode
          const t = document.getElementById('target');
          let removed = 0;
          for (var i = t.attributes; i.length; ) { t.removeAttributeNode(i[0]); removed++; }
          res.removedAttrs = removed;
          res.remainingAttrs = t.attributes.length;

          // 2. document.adoptedStyleSheets setter
          const s1 = new CSSStyleSheet();
          s1.replaceSync('body { color: red; }');
          const beforeLen = document.adoptedStyleSheets.length;
          document.adoptedStyleSheets = [s1];
          res.adoptedLen = [beforeLen, document.adoptedStyleSheets.length];

          // 3. Annex B escape / unescape + Date.prototype.toGMTString
          res.esc = escape('a b+c/é€');
          res.unesc = unescape(res.esc);
          res.gmtSame = Date.prototype.toGMTString === Date.prototype.toUTCString;
          res.gmtVal = new Date(0).toGMTString();

          // 4. ES2025 Iterator.prototype helpers
          res.iterFind = t.querySelectorAll('span').values().find(el => el.textContent === 'two')?.textContent;
          res.iterMap = [1, 2, 3, 4].values().filter(x => x % 2 === 0).map(x => x * 10).toArray();

          // 5. Unicode RegExp \\p{Cased}
          res.cased = /^\\p{Cased}+$/u.test('Hello') && !/^\\p{Cased}+$/u.test('123');

          // 6. DOMTokenList.prototype.supports
          res.relSup = [
            document.getElementById('lnk').relList.supports('modulepreload'),
            document.getElementById('lnk').relList.supports('not-a-real-rel'),
          ];

          // 7. window.event during dispatch
          let seenEvType = null;
          document.getElementById('ev-btn').addEventListener('click', () => { seenEvType = window.event && window.event.type; });
          document.getElementById('ev-btn').click();
          res.winEvent = [seenEvType, window.event === undefined];

          // 8. BroadcastChannel + MessageChannel
          const mc = new MessageChannel();
          mc.port2.onmessage = ev => { res.mc = ev.data; mc.port1.close(); mc.port2.close(); };
          mc.port1.postMessage({ chan: 77 });
          const bc1 = new BroadcastChannel('sync-ch');
          const bc2 = new BroadcastChannel('sync-ch');
          bc2.onmessage = ev => {
            res.bc = ev.data;
            bc1.close(); bc2.close();
            setTimeout(() => { document.getElementById('out').textContent = JSON.stringify(res); }, 0);
          };
          bc1.postMessage({ ping: 42 });
        </script>
      </body></html>`);
    }

    res.writeHead(404);
    res.end('not found');
  });
}

async function startDaemon(sock, vault, logFile, extraArgs = []) {
  const fd = fs.openSync(logFile, 'w', 0o600);
  const proc = spawn(daemonBin, [
    '--socket', sock, '--vault', vault, '--threads', '2', '--max-workers', '8', '--settle-ms', '300',
    ...extraArgs,
  ], { env: { ...process.env, MARROW_MASTER_KEY: KEY }, stdio: ['ignore', fd, fd] });
  let exited = null;
  const done = new Promise(resolve => proc.on('exit', code => { exited = code; try { fs.closeSync(fd); } catch {} resolve(code); }));
  for (let i = 0; i < 120; i++) {
    if (exited !== null) throw new Error(`marrowd exited early (${exited}): ${fs.readFileSync(logFile, 'utf8')}`);
    if (fs.existsSync(sock)) break;
    await sleep(40);
  }
  if (!fs.existsSync(sock)) throw new Error('marrowd socket did not appear');
  await sleep(30);
  return { proc, done, kill: sig => proc.kill(sig || 'SIGTERM') };
}

function makeCli(sock) {
  return (args, opts = {}) => new Promise(resolve => {
    const p = spawn(marrowBin, ['--socket', sock, ...args], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', c => { out += c; });
    p.stderr.on('data', c => { err += c; });
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, opts.timeout || 30000);
    p.stdin.end();
    p.on('close', code => {
      clearTimeout(t);
      let json = null, errJson = null;
      try { json = JSON.parse(out.trim()); } catch {}
      try { errJson = JSON.parse(err.trim()); } catch {}
      resolve({ code, out: out.trim(), err: err.trim(), json, errJson });
    });
  });
}

function findText(snapJson) {
  return JSON.stringify(snapJson);
}

(async () => {
  const srv = createFixtureSite();
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${srv.address().port}`;

  const sock = path.join(dir, 'ow.sock');
  const vault = path.join(dir, 'ow.db');
  const log = path.join(dir, 'ow.log');
  const d = await startDaemon(sock, vault, log, ['--auto-escalate']);
  const cli = makeCli(sock);

  try {
    check('create profiles', (await cli(['profile', 'create', '--count', '4'])).json.count, 4);

    // ---- 1. Wasm SIMD128 ----
    const rSimd = await cli(['open', 'p1', `${site}/simd`]);
    const simdEval = await cli(['act', 'p1', 'eval', 'document.getElementById("out").textContent']);
    const simdObj = JSON.parse(simdEval.json.value);
    check('Wasm SIMD128 validates & executes all lane families + OOB trap + v128 TypeError', [
      rSimd.code, simdObj.valid, simdObj.f0, simdObj.f1, simdObj.f2, simdObj.f3, simdObj.oobTrap, simdObj.v128TypeErr,
    ], [0, true, 110, 10, 141, 63, true, true]);

    // ---- 2. Cooperative Per-Lane Web Workers + Zero Thread Leak + NetPolicy ----
    const threadsBefore = threadCountOf(d.proc.pid);
    const rWork = await cli(['open', 'p2', `${site}/workers-page`]);
    await cli(['wait', 'p2', '--text', 'capErr', '--timeout', '5000', '--no-snapshot']);
    const threadsDuring = threadCountOf(d.proc.pid);
    const workEval = await cli(['act', 'p2', 'eval', 'document.getElementById("out").textContent']);
    const wObj = JSON.parse(workEval.json.value);
    check('Classic HTTP Worker: importScripts, fetch, TextEncoder/Decoder, crypto, Wasm, structured clone, no window/document', [
      rWork.code,
      wObj.classic.name, wObj.classic.tripled, wObj.classic.dec,
      wObj.classic.hasWin, wObj.classic.hasDoc, wObj.classic.uuidOk, wObj.classic.wsum,
      wObj.classic.fetched, wObj.classic.mapVal, wObj.classic.bytesLen, wObj.classic.big,
    ], [0, 'calc', 42, 'hi', false, false, true, 42, 99, 'v1', 4, '9007199254740994']);

    check('Module HTTP Worker, Blob Worker + terminate(), fuel cap, SecurityError, MAX_WORKERS cap', [
      wObj.mod.modResult, wObj.mod.name,
      wObj.blob.got, wObj.blob.lateSeen,
      wObj.fuelErr.includes('Worker scripts stopped'),
      wObj.secErr,
      wObj.capErr.includes('Worker limit exceeded'),
    ], [42, 'esm-w', 'ok:1', false, true, 'SecurityError', true]);

    // Speculative readonly firewall blocks Worker POST fetch!
    await cli(['checkpoint', 'fork', 'p2', '--into', 'spec_ro', '--speculative', '--net-policy', 'readonly']);
    await cli(['open', 'spec_ro', `${site}/workers-page`, '--no-snapshot']);
    await cli(['wait', 'spec_ro', '--text', 'capErr', '--timeout', '5000', '--no-snapshot']);
    await cli(['act', 'spec_ro', 'click', 'role=button[name="Worker POST"]', '--no-snapshot']);
    await cli(['wait', 'spec_ro', '--text', 'postBlocked', '--timeout', '4000', '--no-snapshot']);
    const roPost = JSON.parse((await cli(['act', 'spec_ro', 'eval', 'document.getElementById("post-out").textContent'])).json.value);
    check('Cooperative Worker respects speculative readonly NetPolicy firewall on POST fetch', [
      roPost.postBlocked, roPost.err.includes('SpeculativeBlocked'),
    ], [true, true]);
    await cli(['checkpoint', 'discard', 'spec_ro']);

    // Speculative offline firewall blocks Worker HTTP script load!
    await cli(['checkpoint', 'fork', 'p2', '--into', 'spec_off', '--speculative', '--net-policy', 'offline']);
    await cli(['act', 'spec_off', 'eval', `window._offErr=''; const w = new Worker('/worker-classic.js'); w.onerror = e => { window._offErr = e.message; document.title = 'OFF_BLOCKED'; };`]);
    await cli(['wait', 'spec_off', '--idle', '--timeout', '3000', '--no-snapshot']);
    const offErr = (await cli(['act', 'spec_off', 'eval', 'window._offErr'])).json.value;
    check('Cooperative Worker respects speculative offline NetPolicy firewall', offErr.includes('SpeculativeBlocked'), true);
    await cli(['checkpoint', 'discard', 'spec_off']);

    // Navigate away -> clean worker teardown + ZERO OS thread leak!
    await cli(['open', 'p2', `${site}/plain`]);
    const threadsAfter = threadCountOf(d.proc.pid);
    check('Cooperative Web Workers spawn ZERO extra OS threads', [
      threadsBefore > 0, threadsDuring <= threadsBefore, threadsAfter <= threadsBefore,
    ], [true, true, true]);

    // ---- 3. Native Tier-2 Nested Iframes (depth 4 native, depth 5 escalate) & Child Module Iframes ----
    const rD4 = await cli(['open', 'p3', `${site}/nested-depth4`]);
    check('Depth-4 nested same-origin iframes run natively in Tier 2 with 0 escalation', [
      rD4.code, rD4.json.tier, rD4.json.escalation_suggested === undefined,
      rD4.out.includes('Depth Leaf'), rD4.out.includes('Deep Leaf Go'),
    ], [0, 2, true, true, true]);

    check('Depth-4 nested leaf placeholder= typing works in Tier 2',
      (await cli(['act', 'p3', 'type', 'placeholder="Deep Leaf Input"', 'd4-val', '--no-snapshot'])).code, 0);
    const rD4Act = await cli(['act', 'p3', 'click', 'role=button[name="Deep Leaf Go"]']);
    check('Depth-4 nested leaf button click updates leaf DOM & window.parent/top chain', [
      rD4Act.code, rD4Act.out.includes('leaf:d4-val:chain=true'),
    ], [0, true]);

    const rD5 = await cli(['open', 'p3', `${site}/nested-depth5`]);
    check('Depth-5 nested iframe (> depth 4 cap) suggests nested_iframe escalation', [
      rD5.code, rD5.json.escalation_suggested, rD5.json.escalation_reason,
    ], [0, true, 'nested_iframe']);

    const rMod = await cli(['open', 'p3', `${site}/module-iframe-native`]);
    check('Same-origin child <script type="module"> (relative import, dynamic import(), importmap, import.meta, postMessage) runs natively in Tier 2', [
      rMod.code, rMod.json.tier, rMod.json.escalation_suggested === undefined,
      rMod.out.includes('CHILD_MOD:IMAP_OK:DYN_OK:true'),
      rMod.out.includes('HOST_GOT:CHILD_MOD:IMAP_OK:DYN_OK:true'),
    ], [0, 2, true, true, true]);

    check('Child module iframe input + module-wired click listener work in Tier 2', [
      (await cli(['act', 'p3', 'type', 'placeholder="Child Mod Input"', 'esm42', '--no-snapshot'])).code,
      (await cli(['act', 'p3', 'click', 'role=button[name="Child Mod Action"]'])).out.includes('CHILD_MOD_CLICKED:esm42'),
    ], [0, true]);

    // ---- 4. <dialog> + HTML Popover API ----
    const rDp = await cli(['open', 'p4', `${site}/dialog-popover`]);
    check('Closed <dialog> and closed [popover] are hidden from snapshot & layout (0x0)', [
      rDp.code,
      rDp.out.includes('Confirm Modal'),
      rDp.out.includes('Auto Popover Body'),
      rDp.out.includes('Manual Popover Body'),
      rDp.out.includes('Background Action'),
    ], [0, false, false, false, true]);

    const initLog = JSON.parse((await cli(['act', 'p4', 'eval', 'document.getElementById("diag-log").textContent'])).json.value);
    check('<dialog> initial closed layout 0x0 and disconnected showModal() throws InvalidStateError', [
      initLog[0].initDlgW, initLog[0].initPopW, initLog[1].discErr,
    ], [0, 0, 'InvalidStateError']);

    // Find bg-btn ref before opening modal
    const bgSnap = await cli(['snapshot', 'p4', '-i']);
    const bgRef = (bgSnap.json.nodes.find(n => n.name === 'Background Action') || {}).ref;

    // Open modal <dialog>: background becomes inert!
    const modalSnap = await cli(['act', 'p4', 'click', 'role=button[name="Open Modal"]']);
    const inertClick = await cli(['act', 'p4', 'click', bgRef]);
    check('showModal() exposes modal dialog, hides inert background in snapshot, and blocks inert ref act', [
      modalSnap.code,
      modalSnap.out.includes('"modal":true'),
      modalSnap.out.includes('Confirm Modal'),
      modalSnap.out.includes('Background Action'),
      inertClick.code !== 0 && inertClick.err.includes('inert'),
    ], [0, true, true, false, true]);

    // Close modal via <form method="dialog"> submit button -> sets returnValue="accepted" & restores background!
    const afterClose = await cli(['act', 'p4', 'click', 'role=button[name="Accept Dialog"]']);
    const afterCloseLog = JSON.parse((await cli(['act', 'p4', 'eval', 'document.getElementById("diag-log").textContent'])).json.value);
    const closeEv = afterCloseLog.find(x => x && x.closed);
    check('<form method="dialog"> closes modal, sets returnValue, fires close, restores background', [
      afterClose.code,
      afterClose.out.includes('Confirm Modal'),
      afterClose.out.includes('Background Action'),
      closeEv && closeEv.rv, closeEv && closeEv.open,
    ], [0, false, true, 'accepted', false]);

    // Popover API: show manual popover first, then toggle auto popover (opening auto does not hide manual!)
    const pop1 = await cli(['act', 'p4', 'click', 'role=button[name="Show Manual Popover"]']);
    const pop2 = await cli(['act', 'p4', 'click', 'role=button[name="Toggle Auto Popover"]']);
    check('popovertarget opens manual & auto popovers and exposes both in snapshot', [
      pop1.out.includes('Manual Popover Body'),
      pop2.out.includes('Auto Popover Body'),
      pop2.out.includes('Manual Popover Body'),
    ], [true, true, true]);

    // Clicking outside light-dismisses auto popover, keeps manual popover open!
    const afterDismiss = await cli(['act', 'p4', 'click', 'role=button[name="Outside Click"]']);
    const popLog = JSON.parse((await cli(['act', 'p4', 'eval', 'document.getElementById("diag-log").textContent'])).json.value);
    check('Light-dismiss hides auto popover (firing beforetoggle/toggle) while manual popover stays open', [
      afterDismiss.out.includes('Auto Popover Body'),
      afterDismiss.out.includes('Manual Popover Body'),
      popLog.some(x => x && x.bt === 'auto' && x.old === 'closed' && x.nw === 'open'),
      popLog.some(x => x && x.tg === 'auto' && x.old === 'open' && x.nw === 'closed'),
      popLog.some(x => x && x.tg === 'man' && x.old === 'closed' && x.nw === 'open'),
    ], [false, true, true, true, true]);

    // ---- 5. Top Real-Audit Web API Fixes ----
    const rAud = await cli(['open', 'p4', `${site}/audit-fixes`]);
    await cli(['wait', 'p4', '--text', 'removedAttrs', '--timeout', '3000', '--no-snapshot']);
    const aud = JSON.parse((await cli(['act', 'p4', 'eval', 'document.getElementById("out").textContent'])).json.value);
    check('Top Real-Audit Web API fixes (live NamedNodeMap + removeAttributeNode, adoptedStyleSheets, escape/unescape, toGMTString, Iterator helpers, \\p{Cased}, relList.supports, window.event, BroadcastChannel)', [
      rAud.code,
      aud.removedAttrs, aud.remainingAttrs,
      aud.adoptedLen,
      aud.unesc === 'a b+c/é€',
      aud.gmtSame, aud.gmtVal,
      aud.iterFind, aud.iterMap,
      aud.cased,
      aud.relSup,
      aud.winEvent,
      aud.bc && aud.bc.ping,
      aud.mc && aud.mc.chan,
    ], [0, 4, 0, [0, 1], true, true, 'Thu, 01 Jan 1970 00:00:00 GMT', 'two', [20, 40], true, [true, false], ['click', true], 42, 77]);

  } finally {
    d.kill('SIGTERM');
    await d.done;
    srv.close();
  }

  console.log(JSON.stringify({ checks: ok + bad, passed: ok, failed: bad }));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('FAIL openweb gate crashed:', e);
  process.exit(1);
});
