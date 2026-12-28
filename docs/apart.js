// The mascot taken to pieces, so you can see what's inside. Labels are HTML, tied to the parts by lines.
import * as THREE from 'three';
import { buildMascot, studioEnv, applyPose, rest, EYES } from './mascot.js';
import { clamp, mix, ss, damp } from './kit.js';

export function init(ctx) {
  const { renderer } = ctx, box = document.querySelector('#inside'), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, 0.1, 80);
  scene.background = new THREE.Color('#2b1d22'); scene.environment = studioEnv(renderer, { floor: '#2a2028' }); scene.environmentIntensity = 0.5;
  const m = buildMascot(), spin = new THREE.Group(); spin.add(m.root); scene.add(spin);
  const key = new THREE.DirectionalLight('#fff1de', 2.5); key.position.set(-5, 8, 7); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -6, right: 6, top: 7, bottom: -5 }); key.shadow.radius = 6; key.shadow.bias = -0.0005; key.shadow.normalBias = 0.03; scene.add(key);
  const rim = new THREE.DirectionalLight('#ff4b52', 2.6); rim.position.set(6, 3, -6); const rim2 = new THREE.DirectionalLight('#ffe2c8', 1.6); rim2.position.set(-6, 4, -6); scene.add(rim, rim2);
  // the marrow: a slow red drop that was hiding in the hood
  const U = { t: { value: 0 } }, mat = new THREE.MeshPhysicalMaterial({ color: '#d30b22', roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.1, emissive: '#8a0010', emissiveIntensity: 1.1 });
  mat.onBeforeCompile = (s) => { s.uniforms.t = U.t; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float t; float wob(vec3 p){ return .1*sin(p.x*4.+t*1.7)*sin(p.y*3.6-t*1.2)*sin(p.z*4.2+t)+.05*sin(p.y*8.+t*2.3); }').replace('#include <beginnormal_vertex>', 'vec3 n0=normalize(position); vec3 tx=normalize(cross(n0,vec3(.3,1.,.2))), ty=cross(n0,tx); float e=.02; vec3 a0=n0*(1.+wob(n0)), a1=normalize(n0+tx*e), a2=normalize(n0+ty*e); a1*=1.+wob(a1); a2*=1.+wob(a2); vec3 objectNormal=normalize(cross(a1-a0,a2-a0)); if(dot(objectNormal,n0)<0.) objectNormal=-objectNormal;').replace('#include <begin_vertex>', 'vec3 transformed=a0;'); };
  const drop = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 40), mat); drop.castShadow = true; m.root.add(drop); const glow = new THREE.PointLight('#ff1a30', 0, 9, 1.7); m.root.add(glow);
  // where each part goes, and which label points at it
  const bits = m.ground.children.slice(1).map((o, i) => ({ o, p: o.position.clone(), r: o.rotation.clone(), v: new THREE.Vector3(o.position.x * 0.4, 0.9 + (i % 3) * 0.55, o.position.z * 0.7) }));
  const eyeAt = new THREE.Object3D(), skullAt = new THREE.Object3D(), hoodAt = new THREE.Object3D(), dirtAt = new THREE.Object3D(); m.eyes[0].add(eyeAt); m.head.add(skullAt); skullAt.position.set(-0.56, -0.33, 0.5); m.hood.add(hoodAt); hoodAt.position.set(0.62, 1.75, 0.3); m.ground.add(dirtAt); dirtAt.position.set(1.25, 0.1, 0.8);
  const tie = { eyes: eyeAt, skull: skullAt, marrow: drop, hood: hoodAt, dirt: dirtAt }, labels = [...box.querySelectorAll('[data-part]')], svg = box.querySelector('svg'), lines = labels.map(() => { const l = document.createElementNS('http://www.w3.org/2000/svg', 'path'); svg.append(l); return l; });
  let yaw = 0, want = 0, drag = null, tall = false, W = 1, H = 1; const v = new THREE.Vector3();
  return {
    scene, camera: cam, bloom: [0.24, 0.6, 0.95], cursor: 'grab',
    down(e) { drag = e.clientX; return true; }, move(e) { if (drag !== null) { want += (e.clientX - drag) * 0.007; drag = e.clientX; } }, up() { drag = null; },
    resize(w, h) { W = w; H = h; const a = w / h; tall = a < 0.95; cam.aspect = a; const d = tall ? 23.5 * Math.max(1, 0.5 / a) : 14.2 * Math.max(1, 1.72 / a); cam.position.set(0, 2.6, d); cam.lookAt(0, tall ? -0.4 : 1.25, 0); spin.position.x = tall ? 0 : 0.42; cam.updateProjectionMatrix(); svg.setAttribute('viewBox', `0 0 ${w} ${h}`); },
    update(dt, t) {
      const s = ctx.still ? 1 : ctx.p, e = ss(0.1, 0.5, s), o = 1 + 1.4 * Math.pow(e - 1, 3) + 0.4 * Math.pow(e - 1, 2), f = (k, a) => Math.sin(t * k + a) * 0.05 * o; U.t.value = t;
      if (drag === null) want = damp(want, 0, 0.5, dt); yaw = damp(yaw, want, 8, dt); spin.rotation.y = -0.22 + yaw + (ctx.still ? 0 : 0.2 * Math.sin(t * 0.22) * o) + ctx.mouse.x * 0.12;
      const p = rest(); p.open = Math.sin(t * 1.4) > 0.99 ? 0.06 : 1; p.px = -0.72 * o; p.py = 0.34 * o + f(1.1, 0); p.pz = 1.15 * o; p.hy = -0.16 * o + ctx.mouse.x * 0.15; p.hz = 0.07 * o; applyPose(m, p);
      m.eyes.forEach((y, i) => { y.position.set(EYES[i][0] * (1 + 0.32 * o), EYES[i][1] + f(1.4, i * 2), EYES[i][2] + 1.0 * o); y.scale.setScalar(1 + 0.35 * o); y.scale.y *= p.open; });
      m.hood.position.set(1.42 * o, 0.5 * o + f(0.9, 2), -0.75 * o); m.hood.rotation.set(0, 0.34 * o, -0.1 * o); drop.position.set(0.52 * o, mix(1.36, 1.42, o) + f(1.3, 4), 0.25 + 0.05 * o); drop.scale.setScalar(mix(0.3, 0.52, o)); drop.visible = o > 0.02; glow.position.copy(drop.position); glow.intensity = 14 * o;
      m.ground.position.y = -0.95 * o + f(0.7, 1); bits.forEach((b, i) => { b.o.position.copy(b.p).addScaledVector(b.v, o * 0.8); b.o.position.y += f(1 + i * 0.13, i); b.o.rotation.set(b.r.x + o * (0.6 + i * 0.3), b.r.y + t * 0.1 * o, b.r.z + o * 0.5); });
      scene.updateMatrixWorld(); cam.updateMatrixWorld();
      labels.forEach((el, i) => {
        const k = ctx.still ? 1 : ss(0.36 + i * 0.05, 0.46 + i * 0.05, s); el.style.opacity = k; if (tall) { lines[i].setAttribute('d', ''); return; }
        tie[el.dataset.part].getWorldPosition(v).project(cam); const x = (v.x * 0.5 + 0.5) * W, y = (0.5 - v.y * 0.5) * H, r = el.getBoundingClientRect(), left = r.left < W / 2, X = left ? r.right + 10 : r.left - 12, Y = r.top + 16, mx = mix(X, X + (left ? 34 : -34), k);
        lines[i].setAttribute('d', k > 0.01 ? `M${X} ${Y}H${mx}L${mix(mx, x, k)} ${mix(Y, y, k)}` : ''); lines[i].style.opacity = k;
      });
    },
  };
}
