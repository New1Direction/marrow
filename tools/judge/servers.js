// Independent servers for the transport gate. Test tooling only: nothing here ships in Marrow.
const http = require('http'), http2 = require('http2'), net = require('net'), fs = require('fs'), zlib = require('zlib');
const dir = process.argv[2], seen = [];
const tls = { key: fs.readFileSync(dir + '/key.pem'), cert: fs.readFileSync(dir + '/cert.pem') };
function handle(q, r) {
  const u = new URL(q.url, 'http://x');
  const big = Buffer.alloc(300000, 'abcdefghij');
  if (u.pathname === '/set') { r.writeHead(302, { 'set-cookie': ['sid=abc; Path=/; HttpOnly', 'ui=1; Max-Age=100'], location: '/echo' }); return r.end(); }
  if (u.pathname === '/echo') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ v: q.httpVersion, headers: q.headers })); }
  if (u.pathname === '/gzip') { r.writeHead(200, { 'content-encoding': 'gzip' }); return r.end(zlib.gzipSync('hello gzip')); }
  if (u.pathname === '/big') { r.writeHead(200); return r.end(big); }
  if (u.pathname === '/chunks') { r.writeHead(200); r.write('one,'); setTimeout(() => { r.write('two,'); r.end('three'); }, 20); return; }
  if (u.pathname === '/slow') return;
  if (u.pathname === '/loop') { r.writeHead(302, { location: '/loop' }); return r.end(); }
  r.writeHead(404); r.end('nope');
}
const plain = http.createServer(handle), h2 = http2.createSecureServer({ ...tls, allowHTTP1: false }, handle);
// Proxies resolve every *.test name to loopback themselves, and log what they were asked for.
const dial = (host, port) => net.connect(port, host.endsWith('.test') ? '127.0.0.1' : host);
const socks = net.createServer(c => { let st = 0, b = Buffer.alloc(0);
  c.on('error', () => {}); c.on('data', function f(d) { b = Buffer.concat([b, d]);
    if (st === 0 && b.length >= 2 + b[1]) { const auth = b.subarray(2, 2 + b[1]).includes(2); b = b.subarray(2 + b[1]); st = auth ? 1 : 2; c.write(Buffer.from([5, auth ? 2 : 0])); }
    if (st === 1 && b.length > 2) { const u = b.subarray(2, 2 + b[1]).toString(), pl = b[2 + b[1]], p = b.subarray(3 + b[1], 3 + b[1] + pl).toString(); b = b.subarray(3 + b[1] + pl); const ok = u === 'user' && p === 'p@ss'; c.write(Buffer.from([1, ok ? 0 : 1])); if (!ok) return c.end(); st = 2; }
    if (st === 2 && b.length > 5) { const name = b[3] === 3, n = b[4], host = name ? b.subarray(5, 5 + n).toString() : 'IP', port = b.readUInt16BE(5 + n); b = b.subarray(7 + n); seen.push((name ? 'name:' : 'ip:') + host);
      const s = dial(host, port); s.on('error', () => c.end()); s.on('connect', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.removeListener('data', f); if (b.length) s.write(b); c.pipe(s); s.pipe(c); }); st = 3; } }); });
const connect = http.createServer((q, r) => { const u = new URL(q.url); seen.push('abs:' + u.hostname); const p = http.request({ host: '127.0.0.1', port: u.port, path: u.pathname, headers: q.headers }, x => { r.writeHead(x.statusCode, x.headers); x.pipe(r); }); p.end(); });
connect.on('connect', (q, c, head) => { const [h, p] = q.url.split(':'); seen.push('connect:' + h + ':' + (q.headers['proxy-authorization'] ? 'auth' : 'anon')); const s = dial(h, +p); s.on('error', () => c.end()); s.on('connect', () => { c.write('HTTP/1.1 200 OK\r\n\r\n'); s.write(head); s.pipe(c); c.pipe(s); }); });
const all = [plain, h2, socks, connect]; let n = 0;
all.forEach(s => s.listen(0, '127.0.0.1', () => { if (++n === 4) fs.writeFileSync(dir + '/ports', all.map(x => x.address().port).join(' ')); }));
process.on('SIGTERM', () => { fs.writeFileSync(dir + '/seen', seen.join('\n') + '\n'); process.exit(0); });
