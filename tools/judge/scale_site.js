// HTTPS and HTTP/2 site for the scale benchmark. usage: scale_site.js DIR REACT_DIR (DIR holds key.pem and cert.pem)
const http2 = require('http2'), fs = require('fs'), [dir, react] = process.argv.slice(2);
const lib = Object.fromEntries(['react', 'react-dom'].map(n => [`/${n}.js`, fs.readFileSync(`${react}/${n}.production.min.js`)]));
// Holds every caller until `n` are waiting at once, which proves they are concurrent.
const gates = {}; const gate = (name, n, go) => { const g = gates[name] ??= { waiting: [], most: 0 }; g.waiting.push(go); g.most = Math.max(g.most, g.waiting.length); if (g.waiting.length >= n) g.waiting.splice(0).forEach(f => f()); };
const app = `<!doctype html><title>App</title><div id=root></div><script src=/react.js></script><script src=/react-dom.js></script><script>
const e = React.createElement, { useState, useEffect } = React;
function App() { const [n, setN] = useState(+(localStorage.n || 0)), [items, setItems] = useState(null), [q, setQ] = useState('');
  useEffect(() => { fetch('/items').then(r => r.json()).then(setItems); }, []); useEffect(() => { localStorage.n = n; document.title = 'n=' + n; }, [n]);
  if (!items) return e('p', null, 'Loading');
  return e('main', null, e('h1', null, 'Items'), e('button', { onClick: () => setN(n + 1) }, 'Add one'), e('input', { value: q, placeholder: 'Filter', onChange: v => setQ(v.target.value) }),
    e('ul', null, items.filter(i => i.name.includes(q)).map(i => e('li', { key: i.id }, i.name, ' ', e('a', { href: '/item/' + i.id }, 'open'))))); }
ReactDOM.createRoot(document.getElementById('root')).render(e(App));</script>`;
const items = JSON.stringify(Array.from({ length: 100 }, (_, id) => ({ id, name: 'Item number ' + id })));
const s = http2.createSecureServer({ key: fs.readFileSync(dir + '/key.pem'), cert: fs.readFileSync(dir + '/cert.pem'), allowHTTP1: true }, (q, r) => {
  const u = new URL(q.url, 'https://x'), send = (type, b, h = {}) => { r.writeHead(200, { 'content-type': type, ...h }); r.end(b); };
  if (lib[u.pathname]) return send('text/javascript', lib[u.pathname]);
  switch (u.pathname) {
    case '/app': return send('text/html', app, { 'set-cookie': 'seen=1; Path=/' });
    case '/items': return gate('tabs' + (u.searchParams.get('r') || ''), stage.tabs, () => send('application/json', items));
    case '/slow': return gate('fetch', stage.fetches, () => send('application/json', JSON.stringify({ echo: u.searchParams.get('i'), h2: q.httpVersion === '2.0' })));
    case '/light': return send('text/html', '<!doctype html><title>Light</title><h1>Light</h1><script>localStorage.visits = +(localStorage.visits || 0) + 1</script>', { 'set-cookie': 'light=1; Path=/' });
    default: return send('text/plain', 'ok');
  }
});
let stage = { tabs: 1, fetches: 1 };
process.on('message', m => { if (m.stage) stage = m.stage; process.send({ most: Object.fromEntries(Object.entries(gates).map(([k, g]) => [k, g.most])) }); });
s.listen(0, '127.0.0.1', () => process.send({ port: s.address().port }));
