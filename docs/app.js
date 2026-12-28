// One fixed WebGL stage behind a normal scrolling page. A 3D scene plays only while its section is on screen.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ss, clamp } from './kit.js';

const RATE = 6309, root = document.documentElement, $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)], Q = new URLSearchParams(location.search), shot = Q.has('shot');
const reduced = matchMedia('(prefers-reduced-motion: reduce)'); root.classList.add('js'); const calm = () => root.classList.toggle('still', reduced.matches); calm(); reduced.addEventListener('change', calm);

// ---- what the whole page knows: is the head off, and since when
const store = { headless: false, since: 0, toggle() {}, change() { root.classList.toggle('off', store.headless); for (const b of $$('[data-toggle]')) b.textContent = store.headless ? b.dataset.off : b.dataset.on; if (store.headless) root.classList.add('counting'); } };
for (const b of $$('[data-toggle]')) b.onclick = () => store.toggle(); store.change();
const counts = $$('[data-count]'); let shown = 0; const tally = () => { if (!store.since) return; const n = Math.floor(((performance.now() - store.since) / 1000) * RATE); if (n === shown) return; shown = n; const t = n.toLocaleString('en-US'); for (const c of counts) c.textContent = t; };

// ---- stage
const stage = $('#stage'); let renderer = null;
try { renderer = new THREE.WebGLRenderer({ canvas: stage, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: shot }); } catch { root.classList.add('flat'); store.headless = true; store.since = performance.now(); store.change(); setInterval(tally, 120); }
if (renderer) {
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.NeutralToneMapping;
  const ctx = { renderer, store, ndc: new THREE.Vector2(), mouse: new THREE.Vector2(), p: 0, at: 'hero', get still() { return reduced.matches; } };
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 })), pass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera()), bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.6, 0.95); composer.addPass(pass); composer.addPass(bloom); composer.addPass(new OutputPass());
  const LOAD = { headless: () => import('./headless.js'), crowd: () => import('./crowd.js'), apart: () => import('./apart.js') }, made = {}, want = {}, parts = $$('[data-scene]');
  const make = (n) => (want[n] ||= LOAD[n]().then(async (mod) => { const s = mod.init(ctx); s.resize(W, H); await renderer.compileAsync(s.scene, s.camera).catch(() => {}); made[n] = s; return s; }));
  let W = 1, H = 1, pr = shot ? +(Q.get('shot') || 1) : Math.min(devicePixelRatio || 1, 2), cur = null, T = 0, last = 0, slow = 0, fast = 0;
  const size = (force) => { const w = root.clientWidth, h = stage.clientHeight || innerHeight; if (!force && w === W && Math.abs(h - H) < 130) return; W = w; H = h; renderer.setPixelRatio(pr); renderer.setSize(W, H, false); composer.setPixelRatio(pr); composer.setSize(W, H); for (const k in made) made[k].resize(W, H); };
  // elements that fade in and out with their section: data-show="in,full,fade,gone"
  const shows = $$('[data-show]').map((el) => ({ el, sec: el.closest('[data-scene]'), k: el.dataset.show.split(',').map(Number) }));
  const progress = (el) => { const r = el.getBoundingClientRect(), span = r.height - H; return [r, span > 4 ? clamp(-r.top / span) : 0]; };
  const frame = (dt) => {
    T += dt; ctx.mouse.lerp(ctx.ndc, 1 - Math.exp(-7 * dt)); tally(); let best = null, most = 0;
    for (const s of parts) { const [r, p] = progress(s), see = Math.min(r.bottom, H) - Math.max(r.top, 0); s.P = p; if (see > most) { most = see; best = s; } }
    if (!reduced.matches) for (const { el, sec, k } of shows) { if (sec !== best) continue; const o = ss(k[0] - 1e-4, k[1], sec.P) * (1 - ss(k[2], k[3] + 1e-4, sec.P)); el.style.opacity = o; el.inert = o < 0.4; }
    if (!best) { cur = null; return; } const name = best.dataset.scene, sc = made[name]; ctx.p = best.P; ctx.at = best.id; if (!sc) { make(name); return; }
    if (sc !== cur) { cur = sc; sc.enter?.(); pass.scene = sc.scene; pass.camera = sc.camera; } sc.update(dt, T); [bloom.strength, bloom.radius, bloom.threshold] = sc.bloom; composer.render(dt); if (!root.classList.contains('live')) root.classList.add('live');
  };
  const loop = (ms) => { requestAnimationFrame(loop); const raw = (ms - last) / 1000; last = ms; if (document.hidden || window.HOLD) return; frame(Math.min(raw, 0.05)); if (!shot && cur) { raw > 0.026 ? slow++ : fast++; if (slow + fast > 50) { if (slow > 32 && pr > 0.6) { pr = Math.max(0.6, pr * 0.8); size(true); } slow = fast = 0; } } };
  const at = (e) => ctx.ndc.set((e.clientX / W) * 2 - 1, 1 - (e.clientY / H) * 2);
  addEventListener('pointermove', (e) => { at(e); if (e.target === stage) stage.style.cursor = cur?.hover ? (cur.hover() ? 'grab' : '') : cur?.cursor || ''; cur?.move?.(e); });
  let held = false; stage.addEventListener('pointerdown', (e) => { at(e); held = !!cur?.down?.(e); if (held) { stage.setPointerCapture(e.pointerId); stage.style.cursor = 'grabbing'; } });
  stage.addEventListener('touchstart', (e) => { const t = e.touches[0]; at(t); if (cur?.hover?.()) e.preventDefault(); }, { passive: false });
  for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { if (held) cur?.up?.(); held = false; stage.style.cursor = ''; });
  addEventListener('resize', () => size()); size(true);
  const face = Promise.race([document.fonts.load('900 100px Archivo', 'MAR'), new Promise((r) => setTimeout(r, 1500))]);
  await make('headless'); requestAnimationFrame((ms) => { last = ms; loop(ms); }); face.then(() => new Promise((r) => (window.requestIdleCallback || setTimeout)(r, { timeout: 1200 }))).then(() => make('crowd')).then(() => make('apart'));
  window.M = { ctx, made, make, get cur() { return cur; }, step(sec, fps = 30) { window.HOLD = true; const n = Math.max(1, Math.round(sec * fps)); for (let i = 0; i < n; i++) { if (i === n - 1) { frame(1 / fps); break; } T += 1 / fps; const b = parts.find((s) => made[s.dataset.scene] === cur && s.id === ctx.at); if (b) ctx.p = progress(b)[1]; ctx.mouse.lerp(ctx.ndc, 1 - Math.exp(-7 / fps)); cur ? cur.update(1 / fps, T) : frame(1 / fps); } } };
}

// ---- the run: three commands and what comes back
const RUN = [
  ['open p1 https://shovels.example -i', `{"url":"https://shovels.example/","title":"Shovels","status":200,\n "interactive":true,"nodes":[\n  [[e1|{"ref":"@e1","role":"link","name":"Cart (0)","href":"/cart"}]],\n  [[e2|{"ref":"@e2","role":"textbox","name":"How many","value":"1"}]],\n  [[e3|{"ref":"@e3","role":"button","name":"Add to cart"}]],\n  [[e4|{"ref":"@e4","role":"button","name":"Reject all"}]]\n ],"tier":2}`, 'The photos, the banner and the prose are gone. Four things it can use are left.'],
  ['act p1 type @e2 "3" --no-snapshot', `{"ok":true,"url":"https://shovels.example/",\n "changed":true,"events":[]}`, 'It just types. No need to read the page again.'],
  ['act p1 click @e3 -i --diff', `{"url":"https://shovels.example/","title":"Shovels","status":200,\n "diff":true,"interactive":true,"changed":true,\n "delta":{"added":[],"removed":[],"changed":[\n  [[e1|{"ref":"@e1","role":"link","name":"Cart (3)","href":"/cart"}]]\n ]},"tier":2}`, 'Only what changed comes back, so your agent spends its tokens on thinking.'],
];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), shop = $('#shop');
const run = (i) => { const [c, o, why] = RUN[i]; $('#run-cmd').textContent = '$ marrow ' + c; $('#run-out').innerHTML = esc(o).replace(/\[\[(e\d)\|(.*?)\]\]/g, '<span data-ref="$1">$2</span>'); $('#run-why').textContent = why; shop.dataset.step = i; $('#qty').textContent = i ? '3' : '1'; $('#cart').textContent = i === 2 ? 'Cart (3)' : 'Cart (0)'; $$('#run-tabs button').forEach((b, k) => b.setAttribute('aria-pressed', k === i)); };
$$('#run-tabs button').forEach((b, i) => (b.onclick = () => run(i))); run(0);
for (const n of ['pointerover', 'pointerout']) $('#agents').addEventListener(n, (e) => { const r = e.target.closest?.('[data-ref]'); $$('#agents .hot').forEach((x) => x.classList.remove('hot')); if (r && n === 'pointerover') $$(`#agents [data-ref="${r.dataset.ref}"]`).forEach((x) => x.classList.add('hot')); });

// ---- copy buttons, the robot test, and the skull that watches you take it
for (const b of $$('[data-copy]')) b.onclick = async () => { const t = b.closest('.code').querySelector('pre').textContent; try { await navigator.clipboard.writeText(t); b.textContent = 'Copied'; } catch { b.textContent = 'Press Ctrl+C'; const r = document.createRange(); r.selectNodeContents(b.closest('.code').querySelector('pre')); getSelection().removeAllRanges(); getSelection().addRange(r); } setTimeout(() => (b.textContent = 'Copy'), 1600); };
$('#robot-box').onchange = (e) => { $('#robot-say').textContent = e.target.checked ? 'Thank you for your honesty.' : 'Go on, tick it.'; $('#honest').classList.toggle('ticked', e.target.checked); };
const eye = $('#watcher'); addEventListener('pointermove', (e) => { const r = eye.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) return; const k = clamp((e.clientX - (r.left + r.width / 2)) / (innerWidth * 0.45), -1, 1); eye.style.backgroundPositionX = Math.round((k + 1) * 5) * 10 + '%'; });
// page tilt and bars follow the scroll
const tilt = () => { const r = shop.parentNode.getBoundingClientRect(); shop.style.setProperty('--x', reduced.matches ? 1 : ss(0.95, 0.35, r.top / innerHeight)); }; addEventListener('scroll', tilt, { passive: true }); tilt();
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.15 }); $$('.bones').forEach((b) => io.observe(b));
window.ok = 1;
