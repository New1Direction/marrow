// Fixture HTTP server for the WebAssembly Runtime end-to-end gate.
// Serves real hand-encoded .wasm binaries over HTTP with application/wasm (and intentional bad MIME).
// usage: wasm_site.js PORTFILE
const http = require('http'), fs = require('fs');

const uleb = (n) => {
  const a = [];
  do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; a.push(b); } while (n);
  return a;
};
const sleb = (n) => {
  const a = [];
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) { a.push(b); return a; }
    a.push(b | 0x80);
  }
};
const wname = (s) => { const b = [...Buffer.from(s, 'utf8')]; return [...uleb(b.length), ...b]; };
const sec = (id, body) => [id, ...uleb(body.length), ...body];
const wmod = (...secs) => Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...secs.flat()]);
const codeSec = (bodies) => sec(10, [...uleb(bodies.length), ...bodies.flatMap(b => [...uleb(b.length), ...b])]);

// 1. /math.wasm: numeric i32/i64/f32/f64, sign-ext, saturating trunc, multi-value, fib, factorial, br_table, div0, rec
const MATH_WASM = (() => {
  const types = sec(1, [
    6,
    0x60, 2, 0x7f, 0x7f, 2, 0x7f, 0x7f, // 0: (i32,i32) -> (i32,i32)
    0x60, 2, 0x7e, 0x7e, 1, 0x7e,       // 1: (i64,i64) -> i64
    0x60, 1, 0x7c, 1, 0x7f,             // 2: (f64) -> i32
    0x60, 1, 0x7f, 1, 0x7f,             // 3: (i32) -> i32
    0x60, 2, 0x7d, 0x7d, 1, 0x7d,       // 4: (f32,f32) -> f32
    0x60, 1, 0x7e, 1, 0x7e,             // 5: (i64) -> i64
  ]);
  // 0:divmod, 1:i64mul, 2:sat_i32, 3:fib, 4:fact, 5:sw, 6:ext8, 7:hyp, 8:ext16_64, 9:rec
  const funcs = sec(3, [10, 0, 1, 2, 3, 3, 3, 3, 4, 5, 3]);
  const exps = sec(7, [
    10,
    ...wname('divmod'), 0, 0,
    ...wname('i64mul'), 0, 1,
    ...wname('sat_i32'), 0, 2,
    ...wname('fib'), 0, 3,
    ...wname('fact'), 0, 4,
    ...wname('sw'), 0, 5,
    ...wname('ext8'), 0, 6,
    ...wname('hyp'), 0, 7,
    ...wname('ext16_64'), 0, 8,
    ...wname('rec'), 0, 9,
  ]);
  const custom = sec(0, [...wname('build-info'), ...Buffer.from('marrow-wasm-v1')]);

  const b0 = [0, 0x20, 0, 0x20, 1, 0x6d, 0x20, 0, 0x20, 1, 0x6f, 0x0b];
  const b1 = [0, 0x20, 0, 0x20, 1, 0x7e, 0x42, 1, 0x7c, 0x0b];
  const b2 = [0, 0x20, 0, 0xfc, 2, 0x0b];
  const b3 = [
    0,
    0x20, 0, 0x41, 2, 0x48,
    0x04, 0x7f,
      0x20, 0,
    0x05,
      0x20, 0, 0x41, 1, 0x6b, 0x10, 3,
      0x20, 0, 0x41, 2, 0x6b, 0x10, 3,
      0x6a,
    0x0b, 0x0b,
  ];
  // iterative factorial(n): local 1 = acc (init 1)
  const b4 = [
    1, 1, 0x7f,
    0x41, 1, 0x21, 1,
    0x02, 0x40,
      0x03, 0x40,
        0x20, 0, 0x41, 1, 0x4c, 0x0d, 1, // if n <= 1 break
        0x20, 1, 0x20, 0, 0x6c, 0x21, 1, // acc *= n
        0x20, 0, 0x41, 1, 0x6b, 0x21, 0, // n -= 1
        0x0c, 0,
      0x0b,
    0x0b,
    0x20, 1, 0x0b,
  ];
  // br_table switch
  const b5 = [
    0,
    0x02, 0x40,
      0x02, 0x40,
        0x02, 0x40,
          0x20, 0,
          0x0e, 2, 0, 1, 2,
        0x0b,
        0x41, 11, 0x0f,
      0x0b,
      0x41, 22, 0x0f,
    0x0b,
    0x41, 33, 0x0b,
  ];
  const b6 = [0, 0x20, 0, 0xc0, 0x0b]; // i32.extend8_s
  const b7 = [0, 0x20, 0, 0x20, 0, 0x94, 0x20, 1, 0x20, 1, 0x94, 0x92, 0x91, 0x0b]; // f32 hypot
  const b8 = [0, 0x20, 0, 0xc3, 0x0b]; // i64.extend16_s
  const b9 = [0, 0x20, 0, 0x04, 0x7f, 0x20, 0, 0x41, 1, 0x6b, 0x10, 9, 0x05, 0x41, 0, 0x0b, 0x0b];
  return wmod(custom, types, funcs, exps, codeSec([b0, b1, b2, b3, b4, b5, b6, b7, b8, b9]));
})();

// 2. /interop.wasm: JS import mutating DOM, shared memory, bulk ops, Table call_indirect, Global, start section
const INTEROP_WASM = (() => {
  const types = sec(1, [
    4,
    0x60, 2, 0x7f, 0x7f, 0,       // 0: (i32,i32) -> ()
    0x60, 1, 0x7f, 1, 0x7f,       // 1: (i32) -> i32
    0x60, 2, 0x7f, 0x7f, 1, 0x7f, // 2: (i32,i32) -> i32
    0x60, 3, 0x7f, 0x7f, 0x7f, 0, // 3: (i32,i32,i32) -> ()
  ]);
  const imps = sec(2, [
    4,
    ...wname('env'), ...wname('onMsg'), 0x00, 0,          // func 0
    ...wname('env'), ...wname('mem'), 0x02, 0x01, 1, 4,   // mem 0
    ...wname('env'), ...wname('tbl'), 0x01, 0x70, 0x00, 2,// table 0 (funcref, min 2)
    ...wname('env'), ...wname('counter'), 0x03, 0x7f, 1,  // global 0 (mut i32)
  ]);
  // defined funcs: 1=start_fn (need type ()->() -> add type 4!), let's add type 4: ()->()
  const types5 = sec(1, [
    5,
    0x60, 2, 0x7f, 0x7f, 0,       // 0: (i32,i32) -> ()
    0x60, 1, 0x7f, 1, 0x7f,       // 1: (i32) -> i32
    0x60, 2, 0x7f, 0x7f, 1, 0x7f, // 2: (i32,i32) -> i32
    0x60, 3, 0x7f, 0x7f, 0x7f, 0, // 3: (i32,i32,i32) -> ()
    0x60, 0, 0,                   // 4: () -> ()
  ]);
  // funcs: 1=start(t4), 2=inc(t1), 3=mul3(t1), 4=dispatch(t2), 5=upperAndEmit(t0), 6=memCopy(t3), 7=memFill(t3), 8=loadI32(t1), 9=growMem(t1)
  const funcs = sec(3, [9, 4, 1, 1, 2, 0, 3, 3, 1, 1]);
  const exps = sec(7, [
    7,
    ...wname('inc'), 0, 2,
    ...wname('mul3'), 0, 3,
    ...wname('dispatch'), 0, 4,
    ...wname('upperAndEmit'), 0, 5,
    ...wname('memCopy'), 0, 6,
    ...wname('memFill'), 0, 7,
    ...wname('loadI32'), 0, 8,
  ]);
  const exps8 = sec(7, [
    8,
    ...wname('inc'), 0, 2,
    ...wname('mul3'), 0, 3,
    ...wname('dispatch'), 0, 4,
    ...wname('upperAndEmit'), 0, 5,
    ...wname('memCopy'), 0, 6,
    ...wname('memFill'), 0, 7,
    ...wname('loadI32'), 0, 8,
    ...wname('growMem'), 0, 9,
  ]);
  const startSec = sec(8, [1]);
  const elems = sec(9, [1, 0x00, 0x41, 0, 0x0b, 2, 2, 3]); // tbl[0]=inc, tbl[1]=mul3
  const dataCount = sec(12, [1]);

  // b1 (start): memory.init seg 0 -> offset 0, len 4 ("BOOT"), global.set 0 (global.get 0 + 1)
  const b1 = [0, 0x41, 0, 0x41, 0, 0x41, 4, 0xfc, 8, 0, 0, 0x23, 0, 0x41, 1, 0x6a, 0x24, 0, 0x0b];
  // b2 (inc): x + 1
  const b2 = [0, 0x20, 0, 0x41, 1, 0x6a, 0x0b];
  // b3 (mul3): x * 3
  const b3 = [0, 0x20, 0, 0x41, 3, 0x6c, 0x0b];
  // b4 (dispatch(idx, x)): call_indirect type 1 table 0 (arg=x, idx=idx)
  const b4 = [0, 0x20, 1, 0x20, 0, 0x11, 1, 0, 0x0b];
  // b5 (upperAndEmit(ptr, len)): uppercase ASCII in-place, bump counter, call onMsg(ptr, len)
  const b5 = [
    1, 2, 0x7f, // locals: 2=i, 3=c
    0x02, 0x40,
      0x03, 0x40,
        0x20, 2, 0x20, 1, 0x4f, 0x0d, 1,
        0x20, 0, 0x20, 2, 0x6a, 0x2d, 0, 0, 0x22, 3,
        0x41, ...sleb(0x61), 0x4f,
        0x20, 3, 0x41, ...sleb(0x7a), 0x4d,
        0x71,
        0x04, 0x40,
          0x20, 0, 0x20, 2, 0x6a,
          0x20, 3, 0x41, ...sleb(32), 0x6b,
          0x3a, 0, 0,
        0x0b,
        0x20, 2, 0x41, 1, 0x6a, 0x21, 2,
        0x0c, 0,
      0x0b,
    0x0b,
    0x23, 0, 0x41, 1, 0x6a, 0x24, 0,
    0x20, 0, 0x20, 1, 0x10, 0,
    0x0b,
  ];
  const b6 = [0, 0x20, 0, 0x20, 1, 0x20, 2, 0xfc, 10, 0, 0, 0x0b];
  const b7 = [0, 0x20, 0, 0x20, 1, 0x20, 2, 0xfc, 11, 0, 0x0b];
  const b8 = [0, 0x20, 0, 0x28, 2, 0, 0x0b];
  const b9 = [0, 0x20, 0, 0x40, 0, 0x0b];
  const datas = sec(11, [1, 0x01, 4, 0x42, 0x4f, 0x4f, 0x54]); // passive "BOOT"
  return wmod(types5, imps, funcs, exps8, startSec, elems, dataCount, codeSec([b1, b2, b3, b4, b5, b6, b7, b8, b9]), datas);
})();

// 3. /inf.wasm: infinite loop for fuel cap test
const INF_WASM = wmod(
  sec(1, [1, 0x60, 0, 0]),
  sec(3, [1, 0]),
  sec(7, [1, ...wname('spin'), 0, 0]),
  codeSec([[0, 0x03, 0x40, 0x0c, 0, 0x0b, 0x0b]])
);

// 4. /tiny.wasm: tiny module for GC churn test
const TINY_WASM = wmod(
  sec(1, [1, 0x60, 1, 0x7f, 1, 0x7f]),
  sec(3, [1, 0]),
  sec(5, [1, 0, 1]),
  sec(7, [1, ...wname('add1'), 0, 0]),
  codeSec([[0, 0x20, 0, 0x41, 1, 0x6a, 0x0b]])
);

// 5. /invalid.wasm: malformed body type mismatch
const INVALID_WASM = wmod(
  sec(1, [1, 0x60, 0, 1, 0x7f]),
  sec(3, [1, 0]),
  codeSec([[0, 0x42, 1, 0x0b]])
);

const page = (t, b) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${t}</title></head><body>${b}</body></html>`;

http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  const html = (h, code = 200) => { r.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); r.end(h); };
  const wasm = (buf, ct = 'application/wasm') => { r.writeHead(200, { 'content-type': ct, 'content-length': String(buf.length) }); r.end(buf); };

  switch (u.pathname) {
    case '/math.wasm': return wasm(MATH_WASM);
    case '/interop.wasm': return wasm(INTEROP_WASM);
    case '/badmime.wasm': return wasm(MATH_WASM, 'application/octet-stream');
    case '/invalid.wasm': return wasm(INVALID_WASM);
    case '/inf.wasm': return wasm(INF_WASM);
    case '/tiny.wasm': return wasm(TINY_WASM);

    case '/app':
      return html(page('Wasm Gate App', `
        <main>
          <div id="dom-log">initial</div>
          <pre id="report">pending</pre>
        </main>
        <script>
          (async () => {
            const report = {};
            // 1. Streaming compile & instantiate over real HTTP
            const { module: mathMod, instance: mathInst } = await WebAssembly.instantiateStreaming(fetch('/math.wasm'));
            const m = mathInst.exports;
            report.divmod = m.divmod(29, 6);
            report.i64 = String(m.i64mul(1000000000000n, 7n));
            report.sat = [m.sat_i32(1e30), m.sat_i32(-1e30), m.sat_i32(NaN)];
            report.fib16 = m.fib(16);
            report.fact10 = m.fact(10);
            report.sw = [m.sw(0), m.sw(1), m.sw(99)];
            report.ext8 = m.ext8(0xff);
            report.ext16_64 = String(m.ext16_64(0xffffn));
            report.hyp = m.hyp(3, 4);
            report.custom = new TextDecoder().decode(WebAssembly.Module.customSections(mathMod, 'build-info')[0]);

            // 2. Wrong MIME & invalid binary checks
            try { await WebAssembly.instantiateStreaming(fetch('/badmime.wasm')); report.badMime = 'unexpected'; }
            catch (e) { report.badMime = e.name; }
            const invBytes = await fetch('/invalid.wasm').then(x => x.arrayBuffer());
            report.validateInvalid = WebAssembly.validate(invBytes);
            try { await WebAssembly.compile(invBytes); report.compileInvalid = 'unexpected'; }
            catch (e) { report.compileInvalid = e.name + ':' + (e instanceof WebAssembly.CompileError); }

            // 3. Arithmetic & stack traps
            try { m.divmod(1, 0); report.div0 = 'unexpected'; }
            catch (e) { report.div0 = e.name + ':' + (e instanceof WebAssembly.RuntimeError); }
            try { m.divmod(-2147483648, -1); report.ovf = 'unexpected'; }
            catch (e) { report.ovf = e.name; }
            try { m.rec(1000); report.stack = 'unexpected'; }
            catch (e) { report.stack = e.name; }

            // 4. Interop: shared Memory + Table + Global + JS import mutating DOM + bulk ops + memory.grow detach
            const mem = new WebAssembly.Memory({ initial: 1, maximum: 4 });
            const tbl = new WebAssembly.Table({ initial: 2, maximum: 8, element: 'funcref' });
            const counter = new WebAssembly.Global({ value: 'i32', mutable: true }, 10);
            const { instance: interop } = await WebAssembly.instantiateStreaming(fetch('/interop.wasm'), {
              env: {
                mem, tbl, counter,
                onMsg(ptr, len) {
                  const text = new TextDecoder().decode(new Uint8Array(mem.buffer, ptr, len));
                  document.getElementById('dom-log').textContent = 'WASM_DOM:' + text + ':c=' + counter.value;
                },
              },
            });
            const dec = new TextDecoder();
            report.bootTag = dec.decode(new Uint8Array(mem.buffer, 0, 4));
            report.afterStartCounter = counter.value;

            // Write UTF-8 into shared linear memory via Uint8Array, transform in Wasm, observe DOM + memory
            const u8 = new Uint8Array(mem.buffer);
            const msgBytes = new TextEncoder().encode('agent wasm ok');
            u8.set(msgBytes, 64);
            interop.exports.upperAndEmit(64, msgBytes.length);
            report.memAfter = dec.decode(u8.subarray(64, 64 + msgBytes.length));
            report.domAfter = document.getElementById('dom-log').textContent;

            // Table call_indirect + Table.grow + Table.set/get
            report.indirect = [interop.exports.dispatch(0, 41), interop.exports.dispatch(1, 7)];
            const oldTblLen = tbl.grow(2);
            tbl.set(2, interop.exports.mul3);
            report.tblGrow = [oldTblLen, tbl.length, tbl.get(2)(9), interop.exports.dispatch(2, 5)];
            try { interop.exports.dispatch(3, 1); report.uninitTbl = 'unexpected'; }
            catch (e) { report.uninitTbl = e.name; }

            // Bulk memory fill + copy
            interop.exports.memFill(256, 0x42, 4);
            interop.exports.memCopy(260, 256, 4);
            report.bulk = interop.exports.loadI32(260); // 0x42424242 = 1111638594

            // memory.grow() detaches old ArrayBuffer & Uint8Array cleanly
            const oldBuf = mem.buffer;
            const prevPages = interop.exports.growMem(1);
            report.grow = [prevPages, oldBuf.byteLength, u8.length, mem.buffer.byteLength, dec.decode(new Uint8Array(mem.buffer, 64, msgBytes.length))];

            // OOB load trap, LinkError, oversized Memory cap RangeError
            try { interop.exports.loadI32(131072); report.oob = 'unexpected'; }
            catch (e) { report.oob = e.name; }
            try { await WebAssembly.instantiateStreaming(fetch('/interop.wasm'), { env: { mem, tbl, counter, onMsg: 42 } }); report.linkErr = 'unexpected'; }
            catch (e) { report.linkErr = e.name + ':' + (e instanceof WebAssembly.LinkError); }
            try { new WebAssembly.Memory({ initial: 1000 }); report.memCap = 'unexpected'; }
            catch (e) { report.memCap = e.name; }

            document.getElementById('report').textContent = JSON.stringify(report);
          })();
        </script>
      `));

    case '/loop':
      return html(page('Loop Page', `
        <div id="status">loaded</div>
        <script>
          (async () => {
            const { instance } = await WebAssembly.instantiateStreaming(fetch('/inf.wasm'));
            instance.exports.spin();
            document.getElementById('status').textContent = 'unreachable';
          })();
        </script>
      `));

    case '/gc':
      return html(page('GC Page', `
        <div id="gc-out">pending</div>
        <script>
          (async () => {
            const buf = await fetch('/tiny.wasm').then(x => x.arrayBuffer());
            let sum = 0;
            for (let i = 0; i < 60; i++) {
              const m = new WebAssembly.Module(buf);
              const inst = new WebAssembly.Instance(m);
              const t = new WebAssembly.Table({ initial: 4, element: 'funcref' });
              const g = new WebAssembly.Global({ value: 'i32', mutable: true }, i);
              sum += inst.exports.add1(g.value) + t.length;
            }
            document.getElementById('gc-out').textContent = 'GC_SUM:' + sum;
          })();
        </script>
      `));

    case '/simple':
      return html(page('Simple Page', '<p id="ok">SIMPLE_OK</p>'));

    default:
      return html(page('404', '<h1>404</h1>'), 404);
  }
}).listen(0, '127.0.0.1', function () { fs.writeFileSync(process.argv[2], String(this.address().port)); });
