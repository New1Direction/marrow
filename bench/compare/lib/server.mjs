import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildComputeWasm } from '../fixtures/gen_wasm.mjs';
import { sha256 } from './metrics.mjs';

const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures');

export async function startFixtureServer() {
  const staticList = [
    ['read.html', 'text/html; charset=utf-8'],
    ['cart.html', 'text/html; charset=utf-8'],
    ['react.html', 'text/html; charset=utf-8'],
    ['react.js', 'text/javascript; charset=utf-8'],
    ['react-dom.js', 'text/javascript; charset=utf-8'],
    ['module.html', 'text/html; charset=utf-8'],
    ['esm/a.js', 'text/javascript; charset=utf-8'],
    ['esm/b.js', 'text/javascript; charset=utf-8'],
    ['esm/dyn.js', 'text/javascript; charset=utf-8'],
    ['box.html', 'text/html; charset=utf-8'],
    ['webapi.html', 'text/html; charset=utf-8'],
    ['wasm.html', 'text/html; charset=utf-8'],
    ['agent-app.html', 'text/html; charset=utf-8'],
    ['checkpoint.html', 'text/html; charset=utf-8']
  ];

  const files = new Map();
  const hashes = {};
  for (const [rel, contentType] of staticList) {
    const buf = readFileSync(resolve(fixturesDir, rel));
    files.set('/' + rel, { buf, contentType });
    hashes['/' + rel] = sha256(buf);
  }

  const stateTemplate = readFileSync(resolve(fixturesDir, 'state.html'), 'utf8');
  hashes['/state.html'] = sha256(Buffer.from(stateTemplate, 'utf8'));

  const wasmPath = resolve(fixturesDir, 'compute.wasm');
  const wasmBuf = existsSync(wasmPath) ? readFileSync(wasmPath) : buildComputeWasm();
  files.set('/compute.wasm', { buf: wasmBuf, contentType: 'application/wasm' });
  hashes['/compute.wasm'] = sha256(wasmBuf);

  const itemsBuf = Buffer.from(
    JSON.stringify(Array.from({ length: 100 }, (_, id) => ({ id, label: `Item ${id}` }))),
    'utf8'
  );
  files.set('/items', { buf: itemsBuf, contentType: 'application/json; charset=utf-8' });
  hashes['/items'] = sha256(itemsBuf);

  let mutateCount = 0;

  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;

    if (p === '/state.html') {
      const setVal = u.searchParams.get('set');
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      };
      if (setVal !== null) {
        headers['Set-Cookie'] = `sess=${setVal}; Path=/`;
      }
      const cookieHdr = (req.headers.cookie || '').replace(/[<>&]/g, '');
      const body = Buffer.from(stateTemplate.replace('{{COOKIE}}', cookieHdr), 'utf8');
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      res.end(body);
      return;
    }

    if (p === '/echo-form') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const out = Buffer.from(JSON.stringify({
          ok: req.method === 'POST',
          hasVal: text.includes('marrow-fd-val'),
          len: text.length
        }), 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Length': out.length
        });
        res.end(out);
      });
      return;
    }

    if (p === '/mutate') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          mutateCount++;
        }
        const out = Buffer.from(String(mutateCount), 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Length': out.length
        });
        res.end(out);
      });
      return;
    }

    const hit = files.get(p);
    if (!hit) {
      res.writeHead(404, { 'Cache-Control': 'no-store', 'Content-Length': 0 });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': hit.contentType,
      'Cache-Control': 'no-store',
      'Content-Length': hit.buf.length
    });
    res.end(hit.buf);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    port,
    hashes,
    getMutateCount: () => mutateCount,
    resetMutateCount: () => { mutateCount = 0; },
    close: () => new Promise(r => server.close(r))
  };
}
