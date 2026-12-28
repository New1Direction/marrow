// Fixture HTTP server for the Real-World Web APIs & Framework compatibility gate.
// usage: webapi_site.js PORTFILE
const http = require('http'), fs = require('fs');
const readBuf = q => new Promise(r => { const chunks = []; q.on('data', d => chunks.push(d)); q.on('end', () => r(Buffer.concat(chunks))); });
const page = (t, b) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${t}</title></head><body>${b}</body></html>`;

http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  const html = (h, code = 200) => { r.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); r.end(h); };
  const json = (v, code = 200) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
  switch (u.pathname) {
    case '/api/multipart': {
      const ct = q.headers['content-type'] || '';
      const raw = await readBuf(q);
      const m = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(ct);
      if (!m) return json({ error: 'no boundary', ct }, 400);
      const sep = '--' + (m[1] || m[2]);
      const text = raw.toString('latin1');
      const fields = {}, files = {};
      for (const part of text.split(sep).slice(1)) {
        if (part.startsWith('--')) break;
        const idx = part.indexOf('\r\n\r\n');
        if (idx < 0) continue;
        const head = part.slice(0, idx), val = part.slice(idx + 4).replace(/\r\n$/, '');
        const nm = /name="([^"]*)"/i.exec(head);
        if (!nm) continue;
        const fn = /filename="([^"]*)"/i.exec(head);
        if (fn) {
          const fct = /content-type:\s*([^\r\n]+)/i.exec(head);
          files[nm[1]] = { filename: fn[1], type: fct ? fct[1].trim() : '', bytes: [...Buffer.from(val, 'latin1')] };
        } else fields[nm[1]] = val;
      }
      return json({ ct_ok: ct.startsWith('multipart/form-data;'), fields, files });
    }
    case '/api/urlencoded': {
      const ct = q.headers['content-type'] || '';
      const raw = (await readBuf(q)).toString('utf8');
      const p = new URLSearchParams(raw);
      return json({ ct_ok: ct.startsWith('application/x-www-form-urlencoded'), entries: [...p.entries()] });
    }
    case '/api/binary': {
      const raw = await readBuf(q);
      r.writeHead(200, { 'content-type': 'application/octet-stream', 'x-byte-len': String(raw.length) });
      return r.end(raw);
    }
    case '/api/slow': {
      const ms = Number(u.searchParams.get('ms') || 400);
      setTimeout(() => { if (!r.writableEnded) json({ ok: true, ms }); }, ms);
      return;
    }
    case '/api/htmx-swap': {
      const raw = (await readBuf(q)).toString('utf8');
      const p = new URLSearchParams(raw);
      return html(page('Swapped Title', `<div id="result">Saved ${p.get('item')} (token=${p.get('csrf')})</div>`));
    }
    case '/app':
      // Real-world SPA combining Next.js/React/Vue/Svelte/HTMX/Wikipedia/GitHub idioms
      return html(page('WebAPI App', `
        <main id="root">
          <section id="lazy" data-src="loaded-via-io">Pending…</section>
          <section id="sized">Measuring…</section>
          <section id="intl"></section>
          <section id="media"></section>
          <section id="shadow-host"></section>
          <form id="htmx-form" action="/api/htmx-swap" method="post">
            <input name="item" value="Widget">
            <button type="submit">Save</button>
          </form>
          <div id="htmx-target">Initial</div>
          <div id="fetch-status">Waiting</div>
        </main>
        <script>
          // 1. IntersectionObserver lazy-render (Next.js / SPA pattern)
          const lazyEl = document.getElementById('lazy');
          const io = new IntersectionObserver((entries, obs) => {
            for (const e of entries) {
              if (e.isIntersecting) {
                e.target.textContent = 'Hydrated:' + e.target.dataset.src;
                obs.unobserve(e.target);
              }
            }
          });
          io.observe(lazyEl);

          // 2. ResizeObserver (Radix / Recharts / Vue / Svelte pattern)
          const sizedEl = document.getElementById('sized');
          const ro = new ResizeObserver(entries => {
            sizedEl.textContent = 'Observed:' + entries[0].target.id + ':' + entries[0].contentBoxSize.length;
          });
          ro.observe(sizedEl);

          // 3. Intl + matchMedia (Next.js / Wikipedia / GitHub pattern)
          const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(1999.95);
          const dt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date('2026-06-15T12:00:00Z'));
          const rel = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-1, 'day');
          const sorted = ['v10', 'v2', 'v1'].sort(new Intl.Collator('en', { numeric: true }).compare).join('<');
          document.getElementById('intl').textContent = [price, dt, rel, sorted, Intl.DateTimeFormat().resolvedOptions().timeZone].join(' | ');
          document.getElementById('media').textContent = (matchMedia('(min-width: 1024px) and (max-width: 1600px)').matches ? 'desktop' : 'mobile') + ':' + (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

          // 4. Shadow DOM + adoptedStyleSheets + template clone (Lit / GitHub / Svelte pattern)
          const host = document.getElementById('shadow-host');
          const sr = host.attachShadow({ mode: 'open' });
          sr.innerHTML = '<p class="badge">ShadowOK</p>';
          document.adoptedStyleSheets.push({});
          host.dataset.shadowText = sr.querySelector('.badge').textContent;

          // 5. HTMX-style formdata event + XHR + DOMParser swap
          const hf = document.getElementById('htmx-form');
          hf.addEventListener('formdata', e => e.formData.append('csrf', 'tok42'));
          hf.addEventListener('submit', e => {
            e.preventDefault();
            const fd = new FormData(hf);
            const body = new URLSearchParams([...fd]);
            const xhr = new XMLHttpRequest();
            xhr.open('POST', hf.action);
            xhr.onload = () => {
              const doc = new DOMParser().parseFromString(xhr.responseText, 'text/html');
              document.title = doc.title;
              document.getElementById('htmx-target').textContent = doc.querySelector('#result').textContent;
            };
            xhr.send(body);
          });

          // 6. Real HTTP FormData multipart, URLSearchParams, binary Uint8Array, AbortController & timeout
          (async () => {
            const fd = new FormData();
            fd.append('title', 'Report');
            fd.append('bin', new Blob([new Uint8Array([0, 1, 128, 255])], { type: 'application/octet-stream' }), 'data.bin');
            const mp = await fetch('/api/multipart', { method: 'POST', body: fd }).then(r => r.json());

            const up = await fetch('/api/urlencoded', { method: 'POST', body: new URLSearchParams({ a: '1', b: 'two words' }) }).then(r => r.json());

            const sendBytes = new Uint8Array([0x00, 0x7F, 0x80, 0xFE, 0xFF, 0x42]);
            const binResp = await fetch('/api/binary', { method: 'POST', body: sendBytes });
            const gotBytes = await binResp.bytes();

            const ac = new AbortController();
            const abortP = fetch('/api/slow?ms=500', { signal: ac.signal }).then(() => 'completed', e => e.name);
            setTimeout(() => ac.abort(), 15);
            const abortRes = await abortP;

            const toRes = await fetch('/api/slow?ms=500', { signal: AbortSignal.timeout(20) }).then(() => 'completed', e => e.name);

            const blobUrl = URL.createObjectURL(new Blob([new Uint8Array([10, 20, 30])], { type: 'application/octet-stream' }));
            const blobBack = [...await fetch(blobUrl).then(r => r.bytes())];
            URL.revokeObjectURL(blobUrl);

            const ok = mp.ct_ok && mp.fields.title === 'Report' && mp.files.bin.filename === 'data.bin'
              && mp.files.bin.bytes.join(',') === '0,1,128,255'
              && up.ct_ok && up.entries[1][1] === 'two words'
              && [...gotBytes].join(',') === '0,127,128,254,255,66'
              && abortRes === 'AbortError' && toRes === 'TimeoutError'
              && blobBack.join(',') === '10,20,30';
            document.getElementById('fetch-status').textContent = ok ? 'ALL_FETCH_OK' : JSON.stringify({ mp, up, gotBytes: [...gotBytes], abortRes, toRes, blobBack });
          })();
        </script>
      `));
    default:
      return html(page('404', '<h1>404</h1>'), 404);
  }
}).listen(0, '127.0.0.1', function () { fs.writeFileSync(process.argv[2], String(this.address().port)); });
