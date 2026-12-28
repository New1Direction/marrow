// Fixture site for the DOM gate: an independent server. usage: site.js PORTFILE
const http = require('http'), fs = require('fs');
const sessions = new Map(); let n = 0;
const page = (t, b, h = '') => `<!doctype html><html lang=en><head><meta charset=utf-8><title>${t}</title>${h}</head><body>${b}</body></html>`;
const cookies = q => Object.fromEntries((q.headers.cookie || '').split('; ').filter(Boolean).map(c => c.split('=')));
const body = q => new Promise(r => { let s = ''; q.on('data', d => s += d); q.on('end', () => r(s)); });
const spa = `<div id=app>Loading…</div><script>
const app = document.getElementById('app');
const store = { get todos() { return JSON.parse(localStorage.getItem('todos') || '[]') }, set todos(v) { localStorage.setItem('todos', JSON.stringify(v)) } };
const nav = (path) => { history.pushState({ path }, '', path); render(); };
class Api { async #call(path, o) { const r = await fetch(path, o); if (!r.ok) throw new Error(r.status + ' ' + r.statusText); return r.json(); }
  user() { return this.#call('/api/user'); } add(text) { return this.#call('/api/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) }); } }
const api = new Api();
async function render() {
  const route = location.pathname;
  app.innerHTML = '<nav><a href="/spa" data-link>Home</a> <a href="/spa/todos" data-link>Todos</a></nav><main></main>';
  app.querySelectorAll('[data-link]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); nav(a.getAttribute('href')); }));
  const main = app.querySelector('main');
  if (route === '/spa') { const { name, tags: [first, ...rest] } = await api.user(); main.innerHTML = \`<h1>Hello \${name}</h1><p>\${first}+\${rest.length}</p>\`; return; }
  main.innerHTML = '<h1>Todos</h1><form><input name=t placeholder="New todo" required><button>Add</button></form><ul></ul><p class=count></p>';
  const ul = main.querySelector('ul'), draw = () => { ul.replaceChildren(...store.todos.map(t => { const li = document.createElement('li'); li.textContent = t; li.classList.add('todo'); return li; })); main.querySelector('.count').textContent = store.todos.length + ' items'; };
  main.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); const f = new FormData(e.target); const r = await api.add(f.get('t')); store.todos = [...store.todos, r.text]; e.target.reset(); draw(); });
  draw();
}
window.addEventListener('popstate', render);
document.addEventListener('DOMContentLoaded', render);
</script>`;
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x'), c = cookies(q), s = sessions.get(c.sid), port = q.socket.localPort;
  const html = (h, code = 200, extra = {}) => { r.writeHead(code, { 'content-type': 'text/html; charset=utf-8', ...extra }); r.end(h); };
  const json = (v, extra = {}) => { r.writeHead(200, { 'content-type': 'application/json', ...extra }); r.end(JSON.stringify(v)); };
  switch (u.pathname) {
    case '/static': return html(page('Static & plain', `<header><a href="/login">Sign in</a></header><main><h1>Welcome</h1><p>Some <b>bold</b> text,
      wrapped.</p><img src=x.png alt="A cat"><div style="display:none"><button>Hidden</button></div><button disabled>Off</button><ul><li>One<li>Two <a href=/two>link</a></ul></main>`));
    case '/login': { if (q.method === 'POST') { const f = new URLSearchParams(await body(q)); if (f.get('csrf') !== c.csrf || !c.csrf) return html(page('Error', '<p role=alert>Bad token</p>'), 403); const id = 's' + (++n); sessions.set(id, { user: f.get('user'), remember: f.get('remember'), plan: '' }); r.writeHead(303, { 'set-cookie': [`sid=${id}; Path=/; HttpOnly; SameSite=Lax`, 'csrf=; Max-Age=0; Path=/'], location: '/plan' }); return r.end(); }
      return html(page('Sign in', `<h1>Sign in</h1><form method=post><input type=hidden name=csrf value=tok${n}><label for=u>User name</label><input id=u name=user required><label>Password <input type=password name=pass></label><label><input type=checkbox name=remember value=yes> Remember me</label><button>Continue</button></form><p>${s ? 'in' : 'out'}</p>`), 200, { 'set-cookie': `csrf=tok${n}; Path=/` }); }
    case '/plan': if (!s) { r.writeHead(302, { location: '/login' }); return r.end(); } if (u.searchParams.get('plan')) { s.plan = u.searchParams.get('plan'); r.writeHead(302, { location: '/done' }); return r.end(); }
      return html(page('Plan', `<h1>Hi ${s.user}</h1><form action=/plan><select name=plan aria-label=Plan><option value=free>Free<option value=pro>Pro plan</select><input type=submit value=Finish></form>`));
    case '/done': if (!s) { r.writeHead(302, { location: '/login' }); return r.end(); } return html(page('Done', `<h1>Done</h1><p>${s.user} chose ${s.plan}, remember=${s.remember}</p><script>document.body.append(' cookies:[' + document.cookie + ']')</script>`));
    case '/spa': case '/spa/todos': return html(page('SPA', spa));
    case '/api/user': return json({ name: 'Ada', tags: ['x', 'y', 'z'] });
    case '/api/echo': return json({ text: JSON.parse(await body(q)).text.trim() });
    case '/secret': return json({ secret: 's3cret', sid: c.sid || null });
    case '/open': return json({ open: true, sid: c.sid || null }, { 'access-control-allow-origin': '*' });
    case '/pre': if (q.method === 'OPTIONS') { r.writeHead(204, { 'access-control-allow-origin': q.headers.origin, 'access-control-allow-headers': 'x-ok' }); return r.end(); } return json({ pre: true }, { 'access-control-allow-origin': '*' });
    case '/hostile': return html(page('Hostile', `<p id=o></p><script>window.name; const other = 'http://localhost:${port}'; const out = {}; const t = (k, p) => p.then(v => out[k] = v, e => out[k] = e.name);
      Promise.all([t('secret', fetch(other + '/secret', { credentials: 'include' }).then(r => r.text())), t('open', fetch(other + '/open').then(r => r.json()).then(j => j.open)), t('pre', fetch(other + '/pre', { headers: { 'x-ok': '1' } }).then(r => r.json()).then(j => j.pre)), t('nopre', fetch(other + '/pre', { headers: { 'x-no': '1' } }).then(r => r.text()))]).then(() => { document.getElementById('o').textContent = JSON.stringify(out); });</script>`));
    case '/spin': return html(page('Spin', '<h1>Still here</h1><button>Ok</button><script>while (true) {}</script><script>document.body.append("later")</script>'));
    case '/bomb': return html(page('Bomb', '<h1>Alive</h1><script>const a = []; for (;;) a.push(new Array(1000).fill({}))</script>'));
    case '/ticker': return html(page('Ticker', '<b id=t>0</b><script>setInterval(() => { t.textContent = +t.textContent + 1 }, 10)</script>'));
    case '/module': return html(page('Module', '<div id=root></div>', '<script type=module>const root = document.querySelector("#root"); root.append("module ran " + (this === undefined)); </script><script nomodule>window.legacy = 1</script>'));
    case '/who': return html(page('Who', '<pre></pre><script>document.querySelector("pre").textContent = JSON.stringify([navigator.webdriver, navigator.userAgent.includes("Marrow"), navigator.languages, innerWidth])</script>'));
    case '/ergonomics': {
      const items = Array.from({ length: 80 }, (_, i) => `<li>Catalog item #${i} with descriptive static prose for diff compression checks</li>`).join('');
      return html(page('Ergonomics', `<h1>Workspace</h1><p>Static guide paragraph repeated so interactive and diff snapshots show dramatic token reduction.</p>` +
        `<form><label for=q>Query</label><input id=q name=q><label for=pw>Secret</label><input id=pw type=password name=pw></form>` +
        `<button id=add>Add item</button><button id=detach>Remove temp</button><button id=temp>Temporary</button>` +
        `<button id=boom>Trigger error</button><button id=slow>Start async</button>` +
        `<button id=hid style="display:none">Hidden btn</button><button id=dis disabled>Disabled btn</button>` +
        `<div id=delayed style="display:none">Async ready</div><p id=count>80 items</p><ul id=list>${items}</ul>` +
        `<script>
          let n = 80;
          document.getElementById('add').addEventListener('click', () => {
            const li = document.createElement('li'); li.textContent = 'Added item ' + (++n);
            document.getElementById('list').appendChild(li);
            document.getElementById('count').textContent = n + ' items';
          });
          document.getElementById('detach').addEventListener('click', () => { const el = document.getElementById('temp'); if (el) el.remove(); });
          document.getElementById('boom').addEventListener('click', () => { throw new Error('handler exploded sid=s999 password=topsecret'); });
          document.getElementById('slow').addEventListener('click', () => {
            setTimeout(() => {
              document.getElementById('delayed').removeAttribute('style');
              history.pushState({}, '', '/ergonomics/ready');
            }, 600);
          });
        </script>`));
    }
    default: return html(page('Not found', '<h1>404</h1>'), 404);
  }
}).listen(0, '127.0.0.1', function () { fs.writeFileSync(process.argv[2], String(this.address().port)); });
