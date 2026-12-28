// Shared helpers: extruded letters, easing, and mini web pages drawn on canvas.
import * as THREE from 'three';
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (a, b, k, dt) => mix(a, b, 1 - Math.exp(-k * dt));
export function letter(font, ch, size, depth, bevel = 0.03) {
  const p = new THREE.ShapePath();
  for (const [t, ...v] of font[ch].d) { if (t === 'M') p.moveTo(...v); else if (t === 'L') p.lineTo(...v); else if (t === 'Q') p.quadraticCurveTo(...v); else if (t === 'C') p.bezierCurveTo(...v); }
  const g = new THREE.ExtrudeGeometry(p.toShapes(false), { depth: depth / size, bevelEnabled: true, bevelThickness: bevel / size, bevelSize: (bevel / size) * 0.7, bevelSegments: 4, curveSegments: 8 });
  g.scale(size, size, size); g.computeBoundingBox(); return g;
}
export function word(font, text, size, depth, mat, { gap = 0, bevel = 0.03 } = {}) {
  const w = new THREE.Group(); let x = 0; w.letters = [];
  for (const ch of text) { if (ch === ' ') { x += size * 0.28; continue; } const m = new THREE.Mesh(letter(font, ch, size, depth, bevel), mat); m.position.x = x; m.castShadow = m.receiveShadow = true; w.add(m); w.letters.push(m); x += font[ch].w * size + gap; }
  w.width = x - gap; return w;
}
export function canvasTexture(w, h, draw, renderer) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 4; return t;
}
// a 4x4 sheet of little made-up web pages
export function pageAtlas(renderer) {
  const pal = [['#ffffff', '#1b1b22', '#e4122a'], ['#fff1e0', '#4a1b10', '#ff7a2f'], ['#e6f0ff', '#10254a', '#2f6bff'], ['#15151b', '#f4efe4', '#ffcf3d'], ['#f3ffe9', '#17391d', '#33a852'], ['#ffe6ee', '#4a1029', '#ff4d8d'], ['#fffbe0', '#3a3105', '#ffc400'], ['#eceaf6', '#251c4d', '#7a5cff']];
  return canvasTexture(1024, 1280, (g, W, H) => {
    const w = W / 4, h = H / 4; let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 16; i++) {
      const [bg, ink, hot] = pal[i % 8]; g.save(); g.translate((i % 4) * w, Math.floor(i / 4) * h); g.beginPath(); g.rect(0, 0, w, h); g.clip();
      g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = ink; g.globalAlpha = 0.12; g.fillRect(0, 0, w, 26); g.globalAlpha = 1; for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(15 + k * 15, 13, 4.5, 0, 7); g.fillStyle = k ? ink : hot; g.fill(); }
      g.fillStyle = ink; const kind = i % 4;
      if (kind === 0) { g.fillStyle = hot; g.fillRect(16, 42, w - 32, 96); g.fillStyle = ink; g.fillRect(16, 154, 170, 18); g.fillRect(16, 180, 120, 18); for (let k = 0; k < 5; k++) g.fillRect(16, 214 + k * 14, 110 + r() * 110, 5); }
      if (kind === 1) { for (let k = 0; k < 6; k++) { const x = 16 + (k % 2) * 118, y = 44 + Math.floor(k / 2) * 90; g.globalAlpha = 0.16; g.fillRect(x, y, 104, 58); g.globalAlpha = 1; g.fillStyle = k === 2 ? hot : ink; g.fillRect(x, y + 65, 60, 6); g.fillStyle = ink; g.fillRect(x, y + 75, 36, 5); } }
      if (kind === 2) { g.fillRect(16, 48, 200, 24); g.fillRect(16, 80, 140, 24); for (let k = 0; k < 11; k++) g.fillRect(16, 124 + k * 14, 130 + r() * 95, 5); g.fillStyle = hot; g.beginPath(); g.roundRect(16, 284, 90, 24, 12); g.fill(); }
      if (kind === 3) { g.beginPath(); g.arc(w / 2, 104, 46, 0, 7); g.fillStyle = hot; g.fill(); g.fillStyle = ink; g.fillRect(48, 170, 160, 18); for (let k = 0; k < 4; k++) { g.globalAlpha = 0.14; g.fillRect(24, 204 + k * 25, w - 48, 18); g.globalAlpha = 1; g.fillRect(32, 211 + k * 25, 60 + r() * 90, 5); } }
      g.restore();
    }
  }, renderer);
}
