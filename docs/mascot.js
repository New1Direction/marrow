// The Marrow mascot: geometry, materials, rig and animation clips.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PARTS, HEAD_PIVOT } from './mascot-data.js';

const bytes = (s) => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer; };
const cache = {};
export function geo(name) {
  if (cache[name]) return cache[name];
  const d = PARTS[name], g = new THREE.BufferGeometry(), q = new Int16Array(bytes(d.p)), p = new Float32Array(q.length), k = d.s / 32767;
  for (let i = 0; i < q.length; i++) p[i] = q[i] * k;
  const nn = new Int8Array(bytes(d.nn)), n = new Float32Array(nn.length); for (let i = 0; i < nn.length; i++) n[i] = nn[i] / 127;
  const cc = new Uint8Array(bytes(d.c)), c = new Float32Array(cc.length), col = new THREE.Color();
  for (let i = 0; i < cc.length; i += 3) { col.setRGB(cc[i] / 255, cc[i + 1] / 255, cc[i + 2] / 255, THREE.SRGBColorSpace); c[i] = col.r; c[i + 1] = col.g; c[i + 2] = col.b; }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setIndex(new THREE.BufferAttribute(d.big ? new Uint32Array(bytes(d.i)) : new Uint16Array(bytes(d.i)), 1));
  return (cache[name] = g);
}
export const EYES = [[-0.34, -0.065, 0.53], [0.34, -0.065, 0.53]];
export { HEAD_PIVOT };

// Eye sockets and nose are shaded per pixel from their own shapes, so their edges stay sharp at any distance.
export const SOCKET_GLSL = `
float eL(vec3 p, vec3 r){ float a=length(p/r), b=length(p/(r*r)); return a*(a-1.)/max(b,1e-5); }
float sockets(vec3 p){ float X=abs(p.x)-.34, Y=p.y+.05, Z=p.z-.7; float s=eL(vec3(X*.9928-Y*.1197, X*.1197+Y*.9928, Z), vec3(.262,.285,.36));
  float n=min(eL(vec3(abs(p.x)-.045,p.y+.375,p.z-.8), vec3(.055,.088,.2)), eL(vec3(p.x,p.y+.315,p.z-.8), vec3(.04,.065,.2))); float d=min(s,n), w=max(fwidth(d),.004); return 1.-smoothstep(.014-w,.014+w,d); }`;
const eLj = (x, y, z, a, b, c) => { const p = Math.hypot(x / a, y / b, z / c), q = Math.hypot(x / (a * a), y / (b * b), z / (c * c)); return (p * (p - 1)) / Math.max(q, 1e-5); };
export function bakeSockets(g, oy = 0, oz = 0) { // for exports and tiny versions
  const p = g.attributes.position, c = g.attributes.color, k = new THREE.Color('#17131a');
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i) - oy, z = p.getZ(i) - oz, X = Math.abs(x) - 0.34, Y = y + 0.05, s = eLj(X * 0.9928 - Y * 0.1197, X * 0.1197 + Y * 0.9928, z - 0.7, 0.262, 0.285, 0.36), n = Math.min(eLj(Math.abs(x) - 0.045, y + 0.375, z - 0.8, 0.055, 0.088, 0.2), eLj(x, y + 0.315, z - 0.8, 0.04, 0.065, 0.2)); const q = Math.max(0, Math.min(1, (0.026 - Math.min(s, n)) / 0.018)), u = q * q * (3 - 2 * q); if (u > 0) c.setXYZ(i, c.getX(i) + (k.r - c.getX(i)) * u, c.getY(i) + (k.g - c.getY(i)) * u, c.getZ(i) + (k.b - c.getZ(i)) * u); }
  return g;
}
function skullMaterial() {
  const m = new THREE.MeshPhysicalMaterial({ name: 'Skull', vertexColors: true, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.35 });
  m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLoc;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLoc = position;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLoc;' + SOCKET_GLSL).replace('#include <color_fragment>', '#include <color_fragment>\nfloat sk = sockets(vLoc); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.0085,.0065,.0105), sk);').replace('#include <clearcoat_physical_fragment>', '').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .8, sk);'); };
  return m;
}
export function materials() {
  return {
    skull: skullMaterial(),
    bone: new THREE.MeshPhysicalMaterial({ name: 'Bone', vertexColors: true, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.35 }),
    cloth: new THREE.MeshPhysicalMaterial({ name: 'Hood', vertexColors: true, roughness: 0.62, clearcoat: 0.18, clearcoatRoughness: 0.5, side: THREE.DoubleSide }),
    dirt: new THREE.MeshStandardMaterial({ name: 'Dirt', vertexColors: true, roughness: 1 }),
    eye: new THREE.MeshStandardMaterial({ name: 'Eye', color: '#c80a22', emissive: '#e00018', emissiveIntensity: 0.75, roughness: 0.2 }),
    glint: new THREE.MeshBasicMaterial({ name: 'Glint', color: '#ffffff' }),
    ink: new THREE.MeshBasicMaterial({ name: 'Crack', color: '#17131a', side: THREE.DoubleSide }),
  };
}
const add = (parent, g, m, name) => { const o = new THREE.Mesh(g, m); o.name = name; o.castShadow = o.receiveShadow = true; parent.add(o); return o; };

export function buildMascot({ lod = '', dirt = true, mats = materials() } = {}) {
  const root = new THREE.Group(); root.name = 'Marrow';
  const body = new THREE.Group(); body.name = 'Body'; root.add(body);
  const hood = add(body, geo('body' + lod), mats.cloth, 'Hood');
  const head = new THREE.Group(); head.name = 'Head'; head.position.set(...HEAD_PIVOT); body.add(head);
  const skull = add(head, geo('head' + lod), mats.skull, 'Skull');
  if (!lod) add(head, geo('crack'), mats.ink, 'Crack').castShadow = false;
  const ball = new THREE.SphereGeometry(1, 28, 20), eyes = EYES.map((p, i) => {
    const e = new THREE.Group(); e.name = i ? 'EyeR' : 'EyeL'; e.position.set(...p); head.add(e);
    const b = add(e, ball, mats.eye, e.name + 'Ball'); b.scale.set(0.115, 0.142, 0.085); b.castShadow = false;
    const s = add(e, ball, mats.glint, e.name + 'Glint'); s.scale.setScalar(0.026); s.position.set(-0.032, 0.05, 0.078); s.castShadow = false;
    return e;
  });
  let ground = null;
  if (dirt) {
    ground = new THREE.Group(); ground.name = 'Ground'; root.add(ground); add(ground, geo('dirt'), mats.dirt, 'Dirt');
    for (const [x, y, z, r, t] of [[-0.98, 0.2, 1.02, 0.35, 0.25], [0.95, 0.17, 1.12, -0.5, -0.2]]) { const b = add(ground, geo('bone'), mats.bone, 'Bone'); b.position.set(x, y, z); b.rotation.set(0.3, r, t); }
    for (const [x, y, z, s] of [[-1.32, 0.15, 0.55, 1.15], [1.38, 0.14, 0.45, 1], [0.05, 0.16, 1.42, 0.62], [1.5, 0.08, -0.55, 0.8], [-0.35, 0.18, 1.36, 0.4]]) { const b = add(ground, geo('stone'), mats.bone, 'Pebble'); b.position.set(x, y, z); b.scale.setScalar(s); b.rotation.y = x * 5; }
  }
  return { root, body, hood, head, skull, eyes, ground, mats };
}

// One merged low-detail mesh for crowds; the eyes are drawn separately.
export function crowdGeometry(lod = '_low') {
  const h = geo('head' + lod).clone().translate(...HEAD_PIVOT), b = geo('body' + lod).clone();
  const mark = (g, v) => g.setAttribute('isHead', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1));
  mark(h, 1); mark(b, 0); return mergeGeometries([b, h]);
}

// ---- poses. Every clip is a function of time, so live playback and export share one source.
const S = Math.sin, PI = Math.PI, cl = (v) => Math.max(0, Math.min(1, v)), ss = (a, b, x) => { const t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const back = (x) => { const c = 1.9, t = cl(x) - 1; return 1 + (c + 1) * t * t * t + c * t * t; };
const blink = (t, at) => 1 - Math.max(0, 1 - Math.abs(t - at) / 0.09);
export const rest = () => ({ y: 0, sq: 1, lean: 0, tilt: 0, yaw: 0, hx: 0, hy: 0, hz: 0, px: 0, py: 0, pz: 0, open: 1, lx: 0, ly: 0 });
export const CLIPS = {
  Idle: [4, (t, p) => { const w = (t * PI) / 2; p.sq = 1 + 0.014 * S(w * 2); p.hx = 0.03 * S(w * 2 - 0.6); p.hy = 0.12 * S(w); p.lx = 0.03 * S(w); p.open = blink(t, 1.3) * blink(t, 1.55) * blink(t, 3.4); }],
  Hop: [0.8, (t, p) => { const u = t / 0.8, a = cl((u - 0.18) / 0.62), up = 4 * a * (1 - a); p.y = 0.95 * up; p.sq = 1 - 0.24 * ss(0, 0.12, u) * (1 - ss(0.12, 0.22, u)) + 0.16 * S(a * PI) * (1 - a) - 0.2 * ss(0.78, 0.86, u) * (1 - ss(0.88, 1, u)); p.lean = 0.12 * S(a * PI * 2); p.hx = -0.16 * S(a * PI * 2); p.py = 0.05 * S(a * PI); }],
  Look: [3.2, (t, p) => { const a = ss(0.1, 0.45, t) - 2 * ss(1.1, 1.5, t) + ss(2.5, 2.9, t); p.hy = 0.62 * a; p.lx = 0.05 * a; p.yaw = 0.16 * a; p.hz = -0.06 * a; p.open = blink(t, 1.3) * blink(t, 2.7); }],
  Nod: [1.4, (t, p) => { p.hx = 0.3 * S((t / 1.4) * PI * 4) * S((t / 1.4) * PI); p.sq = 1 + 0.02 * S((t / 1.4) * PI * 4); }],
  Shake: [1.2, (t, p) => { p.hy = 0.5 * S((t / 1.2) * PI * 6) * S((t / 1.2) * PI); p.lx = -0.03 * S((t / 1.2) * PI * 6); }],
  Wake: [2.2, (t, p) => { const u = back(ss(0.1, 0.9, t)); p.y = -2.35 * (1 - u); p.sq = 1 + 0.16 * S(cl((t - 0.3) / 0.9) * PI * 2) * (1 - cl((t - 0.3) / 0.9)); p.hy = 0.2 * S(t * 26) * ss(0.7, 0.8, t) * (1 - ss(0.95, 1.3, t)); p.open = ss(1.25, 1.36, t) * blink(t, 1.6); }],
  Sleep: [2.2, (t, p) => { const u = ss(0.9, 2.1, t); p.open = 1 - ss(0.3, 0.75, t); p.hx = 0.24 * ss(0.3, 0.9, t); p.y = -2.35 * u * u; p.yaw = 0.08 * S(t * 18) * ss(0.9, 1.1, t); }],
  HeadPop: [2.6, (t, p) => { const a = cl((t - 0.35) / 1.15), up = 4 * a * (1 - a); p.sq = 1 - 0.2 * ss(0.1, 0.3, t) * (1 - ss(0.32, 0.42, t)) - 0.12 * ss(1.46, 1.54, t) * (1 - ss(1.56, 1.9, t)); p.py = 1.35 * up; p.pz = 0.5 * up; p.hy = PI * 2 * ss(0.4, 1.45, t); p.hx = -0.3 * up; p.open = blink(t, 1.8) * blink(t, 2.05); }],
  Spin: [1.1, (t, p) => { const u = ss(0.12, 0.95, t); p.yaw = PI * 2 * u; p.y = 0.45 * S(cl((t - 0.12) / 0.8) * PI); p.sq = 1 - 0.16 * ss(0, 0.1, t) * (1 - ss(0.12, 0.2, t)) - 0.14 * ss(0.92, 0.97, t) * (1 - ss(0.98, 1.1, t)); }],
};
export function applyPose(m, p) {
  const w = 1 / Math.sqrt(p.sq); m.body.position.set(0, p.y, 0); m.body.scale.set(w, p.sq, w); m.body.rotation.set(p.lean, p.yaw, p.tilt);
  m.head.position.set(HEAD_PIVOT[0] + p.px, HEAD_PIVOT[1] + p.py, HEAD_PIVOT[2] + p.pz); m.head.rotation.set(p.hx, p.hy, p.hz);
  m.eyes.forEach((e, i) => { e.position.set(EYES[i][0] + p.lx, EYES[i][1] + p.ly, EYES[i][2]); e.scale.set(1, Math.max(0.02, p.open), 1); });
}
export function pose(m, clip, t) { const [d, f] = CLIPS[clip], p = rest(); f(((t % d) + d) % d, p); applyPose(m, p); return p; }
export function animationClips(m) {
  return Object.keys(CLIPS).map((name) => {
    const d = CLIPS[name][0], n = Math.round(d * 30), T = [], tr = {}, nodes = { Body: m.body, Head: m.head, EyeL: m.eyes[0], EyeR: m.eyes[1] };
    for (const k in nodes) tr[k] = { position: [], quaternion: [], scale: [] };
    for (let i = 0; i <= n; i++) { T.push((i / n) * d); pose(m, name, Math.min((i / n) * d, d - 1e-4)); for (const k in nodes) for (const q of ['position', 'quaternion', 'scale']) tr[k][q].push(...nodes[k][q].toArray().slice(0, q === 'quaternion' ? 4 : 3)); }
    pose(m, 'Idle', 0);
    return new THREE.AnimationClip(name, d, Object.keys(tr).flatMap((k) => [new THREE.VectorKeyframeTrack(k + '.position', T, tr[k].position), new THREE.QuaternionKeyframeTrack(k + '.quaternion', T, tr[k].quaternion), new THREE.VectorKeyframeTrack(k + '.scale', T, tr[k].scale)]));
  });
}

// Softbox lighting for glossy toy reflections
export function studioEnv(renderer, { key = '#fff4e2', fill = '#ffffff', rim = '#ffffff', floor = '#33333a', power = 1 } = {}) {
  const s = new THREE.Scene(), pm = new THREE.PMREMGenerator(renderer), box = (c, i, w, h, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i * power), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  s.background = new THREE.Color(floor).multiplyScalar(0.35 * power);
  box(key, 9, 5, 3, -3, 6, 4); box(fill, 2.2, 3, 6, 7, 1.5, 3); box(rim, 7, 1.4, 7, -6, 3, -5); box(rim, 5, 1.2, 6, 6, 3, -6); box(floor, 0.8, 14, 14, 0, -5, 0);
  const t = pm.fromScene(s, 0.03).texture; pm.dispose(); return t;
}
