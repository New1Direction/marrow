// 10,000 profiles. The camera starts on one and scrolling pulls it back. Their eyes are the pixels.
import * as THREE from 'three';
import { crowdGeometry, HEAD_PIVOT, EYES, SOCKET_GLSL } from './mascot.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, mix, ss, damp } from './kit.js';

const C = 125, R = 80, N = C * R, DX = 2.15, DZ = 2.0, DY = 1.42, HX = 62, HY = 1; // HX, HY: the one the camera starts on
const SHOW = ['10,000', 'MARROW', 'HIRE US', 'WRITTEN\nIN BLOOD', 'BOO'];
// a very small mascot for the far rows
function tiny() {
  const paint = (g, col, head, eye = 0) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); const n = g.attributes.position.count, c = new THREE.Color(col), a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.setAttribute('isHead', new THREE.BufferAttribute(new Float32Array(n).fill(head), 1)); g.setAttribute('isEye', new THREE.BufferAttribute(new Float32Array(n).fill(eye), 1)); return g; };
  const [hx, hy, hz] = HEAD_PIVOT, cap = new THREE.LatheGeometry([[0.86, 0], [0.84, 1.55], [0.6, 2.12], [0, 2.38]].map(([x, y]) => new THREE.Vector2(x, y)), 8);
  const skull = new THREE.SphereGeometry(1, 9, 6).scale(0.8, 0.68, 0.74).translate(hx, hy + 0.16, hz), jaw = new THREE.BoxGeometry(0.72, 0.42, 0.5).translate(hx, hy - 0.5, hz + 0.34);
  const disc = (i, r, z, col, eye) => paint(new THREE.CircleGeometry(1, 7).scale(r, r * 1.1, 1).translate(hx + EYES[i][0], hy + EYES[i][1], hz + z), col, 1, eye);
  return mergeGeometries([paint(cap, '#3d3b43', 0), paint(skull, '#f2e8d4', 1), paint(jaw, '#d9c8a6', 1), disc(0, 0.27, 0.74, '#120e13', 0), disc(1, 0.27, 0.74, '#120e13', 0), disc(0, 0.17, 0.78, '#2a0507', 1), disc(1, 0.17, 0.78, '#2a0507', 1)]);
}
function near() {
  const b = crowdGeometry('_mid').toNonIndexed(); b.setAttribute('isEye', new THREE.BufferAttribute(new Float32Array(b.attributes.position.count), 1));
  const e = EYES.map((p) => { const g = new THREE.SphereGeometry(1, 14, 10).scale(0.115, 0.142, 0.085).translate(...p).translate(...HEAD_PIVOT).toNonIndexed(), n = g.attributes.position.count; g.deleteAttribute('uv'); const c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set([0.02, 0.002, 0.003], i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('isHead', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1)); g.setAttribute('isEye', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1)); return g; });
  return mergeGeometries([b, ...e]);
}
const VS = `
attribute vec3 off; attribute vec2 cell; attribute float rnd; attribute float isHead; attribute float isEye;
uniform sampler2D lit; uniform float time; uniform vec3 look; uniform vec4 waves[4];
varying vec3 vC, vN, vP; varying float vL, vE, vD, vH; varying vec3 vO;
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
void main(){
  float L = texture2D(lit, cell).r; vec3 p = position, n = normal; vec3 piv = vec3(${HEAD_PIVOT.map((v) => v.toFixed(3)).join(',')});
  if(isHead > .5){ p -= piv; float a = mix(.42, -.04, L) + .03*sin(time*1.3 + rnd*40.); p.yz = rot(-a)*p.yz; n.yz = rot(-a)*n.yz; float d = L*.16*sin(time*(1.+rnd)+rnd*50.); p.xz = rot(d)*p.xz; n.xz = rot(d)*n.xz; p += piv; }
  float sq = 1. + .02*sin(time*1.6 + rnd*30.); float hop = 0.;
  for(int i=0;i<4;i++){ float q = distance(off.xz, waves[i].xy) - waves[i].z; hop += waves[i].w*exp(-q*q*.02); }
  sq += hop*.12; p.y *= sq; p.xz /= sqrt(sq);
  float yaw = clamp(atan(look.x-off.x, look.z-off.z), -1.1, 1.1)*mix(.25,1.,L) + (rnd-.5)*.18; p.xz = rot(-yaw)*p.xz; n.xz = rot(-yaw)*n.xz;
  p.y += hop*1.9 - (1.-L)*.42; vec4 w = vec4(p+off, 1.); vP = w.xyz; vN = n; vC = color; vL = L; vE = isEye; vH = isHead*(1.-isEye); vO = position - piv; vec4 mv = viewMatrix*w; vD = -mv.z; gl_Position = projectionMatrix*mv;
}`;
const FS = `
uniform vec3 fogC, moon; uniform float fogA, far; varying vec3 vC, vN, vP, vO; varying float vL, vE, vD, vH; ${SOCKET_GLSL}
void main(){
  vec3 alb = vD < 60. && vH > .5 ? mix(vC, vec3(.008,.006,.01), sockets(vO)) : vC; vec3 n = normalize(vN), v = normalize(cameraPosition - vP); float d = max(dot(n, moon), 0.), rim = pow(1.-max(dot(n,v),0.), 3.);
  vec3 c = alb*(vec3(.06,.055,.075) + vec3(.62,.6,.68)*d*.72)*mix(1.,.36,far*(1.-vL)) + rim*vec3(.26,.22,.28)*mix(.55,.25,far);
  c += alb*vL*mix(vec3(.62,.36,.3), vec3(3.4,.05,.05), far)*(.18 + .5*max(n.z,0.));
  if(vE > .5) c = mix(vC, (1.-far)*.8*smoothstep(.955,.975,dot(n,normalize(cross(vec3(0.,1.,0.),v)*-.32+v+vec3(0.,.42,0.)))) + mix(.45+.6*max(dot(n,v),0.),1.,far)* vec3(mix(1.5,7.5,far), mix(.012,.22,far), mix(.03,.28,far)), vL);
  c = mix(c, fogC, 1.-exp(-vD*fogA)); gl_FragColor = vec4(c, 1.);
}`;

export function init(ctx) {
  const $ = (s) => document.querySelector(s), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 0.3, 1500);
  const state = new Float32Array(N), goal = new Float32Array(N), delay = new Float32Array(N), tex = new THREE.DataTexture(state, C, R, THREE.RedFormat, THREE.FloatType); tex.needsUpdate = true;
  const U = { lit: { value: tex }, time: { value: 0 }, look: { value: new THREE.Vector3(0, 0, 200) }, waves: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, -99, 0)) }, fogC: { value: new THREE.Color('#0b090d') }, fogA: { value: 0.0011 }, moon: { value: new THREE.Vector3(-0.45, 0.62, 0.64).normalize() }, far: { value: 0 } };
  const mat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: VS, fragmentShader: FS, vertexColors: true });
  const pos = (i, j) => { const h = Math.sin(i * 0.071) * 1.6 + Math.sin(i * 0.031 + j * 0.05) * 2.2; return [(i - HX) * DX + (j % 2 ? 0 : 0) , j * DY + h * ss(4, 30, j), -j * DZ + Math.sin(i * 0.9 + j) * 0.12]; };
  const field = (geo, pick) => { const ids = []; for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) if (pick(i, j)) ids.push([i, j]); const g = new THREE.InstancedBufferGeometry(); g.index = geo.index; for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); g.instanceCount = ids.length; const o = [], c = [], r = []; let s = 9; for (const [i, j] of ids) { o.push(...pos(i, j)); c.push((i + 0.5) / C, (j + 0.5) / R); s = (s * 16807 + i * 7 + j) % 2147483647; r.push(s / 2147483647); } g.setAttribute('off', new THREE.InstancedBufferAttribute(new Float32Array(o), 3)); g.setAttribute('cell', new THREE.InstancedBufferAttribute(new Float32Array(c), 2)); g.setAttribute('rnd', new THREE.InstancedBufferAttribute(new Float32Array(r), 1)); const m = new THREE.Mesh(g, mat); m.frustumCulled = false; scene.add(m); return m; };
  const isNear = (i, j) => Math.abs(i - HX) < 5 && j < 7; field(near(), isNear); field(tiny(), (i, j) => !isNear(i, j));
  // hill, sky, moon
  const hg = new THREE.PlaneGeometry(900, 520, 120, 70), hp = hg.attributes.position; for (let k = 0; k < hp.count; k++) { const x = hp.getX(k), z = -hp.getY(k) - 120, j = -z / DZ, jj = Math.max(-40, Math.min(j, R + 6)), i = x / DX + HX; hp.setXYZ(k, x, (j < 0 ? 0 : jj * DY) + (Math.sin(i * 0.071) * 1.6 + Math.sin(i * 0.031 + j * 0.05) * 2.2) * ss(4, 30, j) - 0.15 - Math.max(0, j - R - 2) * 0.7, z); } hg.computeVertexNormals();
  const hill = new THREE.Mesh(hg, new THREE.ShaderMaterial({ uniforms: U, vertexShader: 'varying vec3 vP, vN; varying float vD; void main(){ vP=position; vN=normal; vec4 m=viewMatrix*vec4(position,1.); vD=-m.z; gl_Position=projectionMatrix*m; }', fragmentShader: 'uniform vec3 fogC, moon; uniform float fogA; varying vec3 vP, vN; varying float vD; float h(vec2 p){ return fract(sin(dot(floor(p),vec2(12.98,78.2)))*43758.5); } void main(){ float d=max(dot(normalize(vN),moon),0.); vec3 c=mix(vec3(.018,.014,.013),vec3(.045,.036,.032),h(vP.xz*22.)*.6+.4*h(vP.xz*7.))*(.5+d*1.3); c=mix(c,fogC,1.-exp(-vD*fogA)); gl_FragColor=vec4(c,1.); }' })); scene.add(hill);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 20), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { t: U.time }, vertexShader: 'varying vec3 d; void main(){ d=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: `varying vec3 d; uniform float t; float h(vec3 p){ return fract(sin(dot(p,vec3(12.9,78.2,37.7)))*43758.5); } void main(){ vec3 n=normalize(d); vec3 c=mix(vec3(.075,.03,.036),vec3(.01,.007,.011),smoothstep(-.02,.42,n.y)); vec3 q=floor(n*420.), f=fract(n*420.)-.5; float s=step(.9986,h(q))*smoothstep(.45,.1,length(f)); c+=s*vec3(.55,.62,.8)*(.6+.4*sin(t*2.+h(q+3.)*40.))*smoothstep(.02,.12,n.y); vec3 m=normalize(vec3(-.31,.2,-1.)); float a=dot(n,m); c+=vec3(1.,.9,.74)*smoothstep(.9992,.99928,a)*.62; c+=vec3(.6,.3,.24)*pow(max(a,0.),420.)*.4; gl_FragColor=vec4(c,1.); }` })); scene.add(sky);

  // ---- messages
  let cols = 108, rows = 60, msg = '', t0 = -1, show = 0, nextAt = 0, user = false, wave = 0, still = false, dist = 300, cx = 0, lookY = 60;
  const cv = document.createElement('canvas'); cv.width = C; cv.height = R; const g2 = cv.getContext('2d', { willReadFrequently: true });
  const say = (text, now) => {
    msg = text; const L = text.toUpperCase().split('\n').flatMap((l) => (l.length > 11 && l.includes(' ') ? (() => { const w = l.split(' '); let a = '', b = ''; for (const x of w) (a.length + x.length <= l.length / 2 + 1 && !b ? (a += (a && ' ') + x) : (b += (b && ' ') + x)); return [a, b].filter(Boolean); })() : [l])).slice(0, 3);
    g2.clearRect(0, 0, C, R); g2.fillStyle = '#fff'; g2.textAlign = 'center'; g2.textBaseline = 'alphabetic'; const lh = Math.min(rows / L.length, 40); const y0 = 5 + (rows - lh * L.length) / 2;
    L.forEach((l, k) => { g2.font = `900 100px Archivo, Impact, sans-serif`; g2.fontStretch = 'semi-condensed'; const w = g2.measureText(l).width, cap = 70, sy = (lh * 0.8) / cap, sx = Math.min((cols * 0.98) / w, sy * 1.5); g2.save(); g2.translate(HX + 0.5, y0 + lh * (k + 0.9)); g2.scale(sx, Math.min(sy, sx * 1.7)); g2.fillText(l, 0, 0); g2.restore(); });
    const d = g2.getImageData(0, 0, C, R).data; let n = 0; for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) { const k = j * C + i, on = d[((R - 1 - j) * C + i) * 4 + 3] > 118 ? 1 : 0; goal[k] = on; n += on; delay[k] = now + Math.hypot(i - HX, (j - 38) * 0.8) * 0.011 + Math.random() * 0.22; }
    $('#crowd-out').textContent = n.toLocaleString('en-US') + ' awake, ' + (N - n).toLocaleString('en-US') + ' asleep';
  };
  const sleep = (now) => { for (let k = 0; k < N; k++) { goal[k] = 0; delay[k] = now + Math.random() * 0.5; } goal[HY * C + HX] = 1; };
  const ripple = (x, z, a = 1) => { U.waves.value[wave++ % 4].set(x, z, 0, a); };
  $('#crowd-form').onsubmit = (e) => { e.preventDefault(); const v = $('#crowd-in').value.trim(); if (!v) return; user = true; say(v, U.time.value); ripple(0, 0); };
  const ray = new THREE.Raycaster();
  return {
    scene, camera: cam, bloom: [0.62, 0.55, 0.9], cursor: 'pointer',
    enter() { if (t0 < 0) { state.fill(0); sleep(0); } },
    down() { ray.setFromCamera(ctx.ndc, cam); const h = ray.intersectObject(hill)[0]; if (h) ripple(h.point.x, h.point.z, 1.25); return false; },
    resize(w, h) { const a = w / h; cam.aspect = a; cam.fov = a < 0.9 ? 38 : 30; cols = a < 0.9 ? 46 : a < 1.3 ? 88 : 116; rows = a < 0.9 ? 36 : 45; const half = Math.tan((cam.fov * Math.PI) / 360) * a; dist = ((cols + 8) * DX * 0.5) / half; lookY = a < 0.9 ? 52 : 57; cam.updateProjectionMatrix(); if (msg) say(msg, U.time.value); },
    update(dt, t) {
      if (t0 < 0) t0 = t; U.time.value = t;
      // the camera starts on one face, then pulls back to show the rest
      const k = ctx.still ? 1 : ss(0.1, 0.62, ctx.p), e = Math.pow(k, 2.2); const [px, py, pz] = pos(HX, HY);
      const far = new THREE.Vector3(ctx.mouse.x * 10, 66 + dist * 0.035 + ctx.mouse.y * 6, -70 + dist), close = new THREE.Vector3(px - 1.7, py + 1.75, pz + 6.4);
      cam.position.lerpVectors(close, far, e); const look = new THREE.Vector3(px, py + 0.72, pz).lerp(new THREE.Vector3(0, lookY, -78), ss(0, 1, Math.pow(k, 1.3))); cam.lookAt(look); U.far.value = e;
      
      if (k < 0.35 && show) { sleep(t); show = 0; user = false; msg = ''; } if (!user && k > 0.62 && t > nextAt) { say(SHOW[show++ % SHOW.length], t); if (show > 1) ripple((Math.random() - 0.5) * 160, -60, 0.8); nextAt = t + (show === 1 ? 6.5 : 5); }
      for (let i = 0; i < N; i++) if (t > delay[i]) state[i] += (goal[i] - state[i]) * Math.min(1, dt * (goal[i] ? 11 : 5)); tex.needsUpdate = true;
      for (const w of U.waves.value) { w.z += dt * 62; w.w *= Math.exp(-dt * 0.5); }
      ray.setFromCamera(ctx.mouse, cam); U.look.value.lerp(cam.position.clone().addScaledVector(ray.ray.direction, dist * 0.55 * e), 0.3);
    },
  };
}
