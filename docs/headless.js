// The hero and the finale. Pull the head off and the browser goes headless.
import * as THREE from 'three';
import { buildMascot, studioEnv, pose, rest, applyPose, CLIPS, HEAD_PIVOT } from './mascot.js';
import { ANTON } from './glyphs.js';
import { word, pageAtlas, clamp, mix, ss, damp } from './kit.js';

const N = 420, RED = new THREE.Color('#c70f20'), PIV = new THREE.Vector3(...HEAD_PIVOT);
export function init(ctx) {
  const { renderer, store } = ctx;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, 0.1, 120), env = studioEnv(renderer, { floor: '#5a1218' });
  scene.background = RED.clone(); scene.environment = env;
  const m = buildMascot(); scene.add(m.root);
  // seamless red studio: floor sweeping up into a wall
  const prof = []; for (let i = 0; i <= 40; i++) { const u = i / 40; if (u < 0.45) prof.push([mix(16, -4, u / 0.45), 0]); else if (u < 0.75) { const a = ((u - 0.45) / 0.3) * Math.PI * 0.5; prof.push([-4 - Math.sin(a) * 4.5, 4.5 - Math.cos(a) * 4.5]); } else prof.push([-8.5, mix(4.5, 26, (u - 0.75) / 0.25)]); }
  const cg = new THREE.PlaneGeometry(90, 1, 1, 40), cp = cg.attributes.position; for (let j = 0; j <= 40; j++) for (let i = 0; i < 2; i++) { const k = j * 2 + i; cp.setXYZ(k, i ? 45 : -45, prof[j][1], prof[j][0]); } cg.computeVertexNormals();
  const wall = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.85, side: THREE.DoubleSide }), cyc = new THREE.Mesh(cg, wall); cyc.receiveShadow = true; scene.add(cyc);
  const key = new THREE.DirectionalLight('#fff3e2', 3); key.position.set(-4.5, 7.5, 10); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -8, right: 8, top: 7, bottom: -5, near: 1, far: 30 }); key.shadow.radius = 7; key.shadow.bias = -0.0005; key.shadow.normalBias = 0.03; scene.add(key);
  const lamp = new THREE.PointLight('#ffe9cf', 0, 7, 1.4); scene.add(lamp);
  const rimL = new THREE.DirectionalLight('#ff4a55', 0), rimR = new THREE.DirectionalLight('#ffcfae', 0); rimL.position.set(-7, 4, -5); rimR.position.set(7, 5, -5); scene.add(rimL, rimR);
  const furnace = new THREE.PointLight('#ff1a2c', 0, 14, 1.6); furnace.position.set(0, 1.35, 0.9); scene.add(furnace);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.44, 24, 16), new THREE.MeshBasicMaterial({ color: '#ff2036' })); core.position.set(0, 1.36, 0.28); core.scale.set(1, 1, 0.3); m.body.add(core);
  // HEAD stands on the floor. LESS drops in when the head comes off.
  const cream = new THREE.MeshPhysicalMaterial({ color: '#fffaf0', roughness: 0.4, clearcoat: 0.4 }), hot = new THREE.MeshPhysicalMaterial({ color: '#f7eedb', roughness: 0.4, clearcoat: 0.4, emissive: '#ff1a30', emissiveIntensity: 0 });
  const A = word(ANTON, 'HEAD', 2.75, 0.5, cream, { gap: 0.07 }), B = word(ANTON, 'LESS', 2.75, 0.5, hot, { gap: 0.07 }); scene.add(A, B);
  B.letters.forEach((l, i) => { l.userData = { y: 9 + i * 1.3, v: 0, r: 0 }; });
  // pages
  const pg = new THREE.PlaneGeometry(1, 1.25), cell = new Float32Array(N * 2), seed = []; for (let i = 0; i < N; i++) { cell[i * 2] = i % 4; cell[i * 2 + 1] = Math.floor((i * 7) / 4) % 4; seed.push([Math.random(), Math.random(), Math.random(), Math.random()]); }
  pg.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 2));
  const pm = new THREE.MeshStandardMaterial({ map: pageAtlas(renderer), roughness: 0.5, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0 }); pm.emissiveMap = pm.map;
  pm.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 cell;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = (vMapUv + cell) / 4.; vEmissiveMapUv = vMapUv;'); };
  const pages = new THREE.InstancedMesh(pg, pm, N); pages.castShadow = true; pages.frustumCulled = false; scene.add(pages);

  // ---- state
  const head = m.head, H = { mode: 'on', p: PIV.clone(), v: new THREE.Vector3(), r: new THREE.Vector3(), w: new THREE.Vector3(), target: new THREE.Vector3() };
  let byScroll = false, lastP = 0, dive = 0, off = 0, kick = 0, time = 0, since = 0, flow = 0, tall = false, auto = 0;
  const rig = new THREE.Vector3(), ray = new THREE.Raycaster(), plane = new THREE.Plane(), v = new THREE.Vector3(), q = new THREE.Quaternion(), M4 = new THREE.Matrix4(), O = new THREE.Object3D(), mouth = new THREE.Vector3(0, 1.36, 0.55);
  const say = (on) => { store.headless = !on; if (!on && !store.since) store.since = performance.now(); store.change(); };
  const pop = () => { H.mode = H.mode === 'tug' ? 'held' : 'loose'; kick = 1; since = time; flow = 0; scene.attach(head); H.p.copy(head.position); say(false); B.letters.forEach((l, i) => Object.assign(l.userData, { y: 6.5 + i * 1.5, v: 0, r: (Math.random() - 0.5) * 0.5 })); };
  const home = () => { H.mode = 'return'; };
  const snap = () => { m.body.attach(head); H.mode = 'on'; H.v.set(0, 0, 0); H.r.set(0, 0, 0); H.w.set(0, 0, 0); kick = 1; say(true); B.letters.forEach((l) => { l.userData.v = 9; l.userData.up = true; }); };
  const throwIt = () => { pop(); H.v.set(tall ? 0.5 : -1.75, 6.4, 3.3); H.w.set(3, -5, 2); };
  store.toggle = () => { if (H.mode === 'on') throwIt(); else if (H.mode === 'loose') home(); byScroll = false; };
  const hit = () => { ray.setFromCamera(ctx.ndc, cam); return ray.intersectObject(m.skull, false).length > 0; };
  const toPlane = (z) => { ray.setFromCamera(ctx.ndc, cam); plane.set(new THREE.Vector3(0, 0, 1), -z); ray.ray.intersectPlane(plane, H.target); return H.target; };

  return {
    scene, camera: cam, bloom: [0.12, 0.6, 1],
    down() { if (dive > 0.05 || H.mode === 'return' || !hit()) return false; byScroll = false; H.mode = H.mode === 'on' ? 'tug' : 'held'; return true; },
    up() { if (H.mode === 'tug') H.mode = 'on'; if (H.mode === 'held') { if (H.p.distanceTo(PIV) < 0.95) home(); else { H.mode = 'loose'; H.v.clampLength(0, 11); } } },
    hover: () => dive < 0.05 && H.mode !== 'return' && hit(),
    resize(w, h) {
      const a = w / h; tall = a < 0.95; cam.aspect = a;
      if (tall) { A.scale.setScalar(0.86); B.scale.setScalar(0.74); A.position.set(-A.width * 0.43, 2.7, -2.6); B.position.set(-B.width * 0.37, 0, 2.5); cam.position.set(0, 3.6, 19.5 * Math.max(1, 0.5 / a)); cam.lookAt(0, 1.1, 0); }
      else { const k = clamp((Math.tan(0.2269) * 18.3 * Math.max(1, 1.5 / a) * a - 1.55 - 0.45) / A.width, 0.5, 1); A.scale.setScalar(k); B.scale.setScalar(k); A.position.set(-1.55 - A.width * k, 0, -0.75); B.position.set(1.55, 0, -0.75); cam.position.set(0, 2.5, 17.6 * Math.max(1, 1.5 / a)); cam.lookAt(0, 0.75, 0); }
      rig.copy(cam.position); cam.updateProjectionMatrix();
    },
    update(dt, t) {
      time = t; dt = Math.min(dt, 0.033);
      if (ctx.at === 'hero') { const s = ctx.p; if (s > 0.15 && lastP <= 0.15 && H.mode === 'on') { throwIt(); byScroll = true; } if (s < 0.05 && lastP >= 0.05 && byScroll && H.mode === 'loose') { home(); byScroll = false; } lastP = s; dive = ctx.still ? 0 : ss(0.52, 1, s); } else dive = 0; const on = H.mode === 'on' || H.mode === 'tug', isOff = !on && H.mode !== 'return'; off = damp(off, isOff ? 1 : 0, isOff ? 9 : 5, dt); kick = damp(kick, 0, 3.2, dt);
      // body
      const p = rest(); CLIPS.Idle[1](t % 4, p); m.root.rotation.y = damp(m.root.rotation.y, on ? -0.28 + ctx.mouse.x * 0.25 : 0, 5, dt);
      if (on) { p.lx = ctx.mouse.x * 0.07; p.ly = ctx.mouse.y * 0.05; p.hy += ctx.mouse.x * 0.28; p.hx -= ctx.mouse.y * 0.14; }
      p.sq += kick * 0.22 * Math.sin(kick * 14) + off * 0.012 * Math.sin(t * 47); p.y = off * 0.03 * Math.abs(Math.sin(t * 19)); p.tilt = off * 0.018 * Math.sin(t * 31);
      if (H.mode === 'tug') { // stretch toward the pointer until it gives
        const g = toPlane(1.1); m.root.worldToLocal(v.copy(g)).sub(PIV); const L = v.length(), s = Math.min(L, 1.5) * 0.42; v.normalize().multiplyScalar(s); p.px = v.x; p.py = v.y; p.pz = 0.12 + v.z * 0.4; p.sq += clamp(v.y, -0.1, 0.5) * 0.5; p.tilt -= v.x * 0.25; p.hz = -v.x * 0.5 + Math.sin(t * 40) * 0.02 * L; p.open = 1.25;
        applyPose(m, p); if (L > 1.35) pop();
      } else if (on) applyPose(m, p);
      else { const e = p.open; m.body.position.y = p.y; m.body.rotation.set(0, 0, p.tilt); m.body.scale.set(1 / Math.sqrt(p.sq), p.sq, 1 / Math.sqrt(p.sq)); m.eyes.forEach((y, i) => { y.scale.y = H.mode === 'held' ? 1.22 : e; }); }
      // the loose head
      if (H.mode === 'held') { const g = toPlane(1.9); v.copy(g).sub(H.p); H.v.addScaledVector(v, 90 * dt).multiplyScalar(Math.exp(-13 * dt)); H.p.addScaledVector(H.v, dt); H.p.y = Math.max(0.7, H.p.y); H.r.set(damp(H.r.x, clamp(-H.v.y * 0.05, -0.5, 0.5), 8, dt), damp(H.r.y, ctx.mouse.x * 0.3, 8, dt), damp(H.r.z, clamp(-H.v.x * 0.09, -0.9, 0.9), 8, dt)); }
      if (H.mode === 'loose') {
        H.v.y -= 17 * dt; H.p.addScaledVector(H.v, dt); H.r.addScaledVector(H.w, dt);
        if (H.p.y < 0.72) { H.p.y = 0.72; if (H.v.y < -1.2) { H.v.y *= -0.46; H.w.multiplyScalar(0.6); } else H.v.y = 0; H.v.x *= Math.exp(-3.2 * dt); H.v.z *= Math.exp(-3.2 * dt); }
        const lim = tall ? 1.7 : 4.2; if (Math.abs(H.p.x) > lim) { H.p.x = Math.sign(H.p.x) * lim; H.v.x *= -0.5; } H.p.z = clamp(H.p.z, 1.2, tall ? 3.3 : 4.6); const d = Math.hypot(H.p.x, H.p.z); if (d < 2) { H.p.x *= 2 / d; H.p.z = Math.max(1.6, H.p.z * (2 / d)); }
        if (H.p.y < 0.8 && Math.abs(H.v.y) < 0.5) { const aim = Math.atan2(cam.position.x - H.p.x, cam.position.z - H.p.z); H.w.multiplyScalar(Math.exp(-6 * dt)); H.r.x = damp(H.r.x, 0.04, 4, dt); H.r.z = damp(H.r.z, 0.16, 4, dt); H.r.y = damp(((H.r.y - aim + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI + aim, aim + ctx.mouse.x * 0.25, 4, dt); }
      }
      if (H.mode === 'return') { v.copy(PIV); m.body.localToWorld(v); H.p.lerp(v, 1 - Math.exp(-7 * dt)); H.r.multiplyScalar(Math.exp(-6 * dt)); H.p.y += Math.sin(clamp(H.p.distanceTo(v) / 4) * Math.PI) * dt * 5; if (H.p.distanceTo(v) < 0.12) snap(); }
      if (!on && H.mode !== 'on') { head.position.copy(H.p); head.rotation.set(H.r.x, H.r.y, H.r.z); head.scale.setScalar(1); }
      // LESS drops, bounces, then stands
      B.letters.forEach((l, i) => { const s = l.userData; if (isOff) { s.up = false; if (t - since > 0.12 + i * 0.09) { s.v -= 34 * dt; s.y += s.v * dt; if (s.y < 0) { s.y = 0; if (s.v < -2) { s.v *= -0.3; s.r *= -0.4; } else s.v = 0; } } if (s.y === 0) s.r = damp(s.r, 0, 9, dt); } else if (s.up || H.mode === 'return') { s.v += 26 * dt; s.y = Math.min(12, s.y + Math.abs(s.v) * dt); } l.position.y = s.y / B.scale.x; l.rotation.z = s.r; l.visible = s.y < 11; });
      // light: photo studio -> furnace
      const k = off; key.intensity = mix(2.5, 0.14, k); scene.environmentIntensity = mix(0.85, 0.06, k); wall.color.copy(RED).multiplyScalar(mix(1, 0.32, k)); scene.background.copy(wall.color); lamp.intensity = 9 * k; lamp.position.set(H.p.x + 1.1, H.p.y + 1.7, H.p.z + 2.2); this.bloom[0] = mix(0.1, 0.42, k); rimL.intensity = 3.4 * k; rimR.intensity = 2.4 * k;
      furnace.intensity = k * (15 + 3 * Math.sin(t * 23) + 2 * Math.sin(t * 37)); core.visible = k > 0.02; core.material.color.setRGB(1.9 * k, 0.05 * k, 0.09 * k); hot.emissiveIntensity = 0.85 * k + kick * 0.8 * k; pm.emissiveIntensity = 0.5 * k; m.mats.eye.emissiveIntensity = mix(0.75, 2.4, k);
      // pages: a slow, colourful orbit, or a torrent into the hood
      flow += dt * mix(0.02, 0.62, k);
      for (let i = 0; i < N; i++) {
        const [a, b, c, d] = seed[i];
        if (i < 13) { const an = (i / 13) * Math.PI * 2 + t * 0.09, R = tall ? 3.4 : 5.6; O.position.set(Math.sin(an) * R, 3.6 + Math.sin(i * 2.3 + t * 0.5) * 0.7 + (tall ? 1.6 : 0.5) * Math.cos(an * 2), Math.cos(an) * 2.6 - 2.2); O.rotation.set(0.08 * Math.sin(t * 0.7 + i), Math.sin(an) * 0.5, 0.12 * Math.sin(t * 0.6 + i * 2)); O.scale.setScalar(0.92 * (1 - k)); }
        else O.scale.setScalar(0);
        const u = (a + flow * (0.7 + b * 0.6)) % 1;
        if (k > 0.02) {
          const e = 1 - u, R = 0.06 + Math.pow(e, 1.55) * (tall ? 6.5 : 10.5), an = c * Math.PI * 2 + 7.2 * Math.pow(u, 1.6), sn = Math.sin(an), x = Math.cos(an) * R, y = sn * R * (tall ? 0.95 : 0.46) + x * 0.13;
          const far = ss(0.7, 2.7, R), low = Math.max(0, -sn); v.set(x, mouth.y + y + (d - 0.5) * 0.5 * far, mix(mouth.z + 0.22, -2.1 + low * 3.6, far));
          const s = k * mix(0.05, 0.44, clamp(e * 1.7)) * (0.7 + b * 0.6) * ss(0, 0.1, u) * ss(0.25, 0.8, v.y) * mix(0.32, 1, ss(0.85, 1.7, R)); if (i >= 13 || k > 0.5) { O.position.copy(v); O.rotation.set(-0.35 + 0.5 * (b - 0.5), 0.6 * Math.cos(an), an + Math.PI + 0.3 * (a - 0.5)); O.scale.set(s, s * (1 + 1.5 * u * u), s); }
        }
        O.updateMatrix(); pages.setMatrixAt(i, O.matrix);
      }
      pages.instanceMatrix.needsUpdate = true;
      const D = Math.pow(dive, 1.7), sh = kick * off * 0.09; cam.position.set(ctx.mouse.x * 0.5 * (1 - D) + Math.sin(t * 91) * sh, mix(rig.y, 1.38, D), mix(rig.z, 0.95, D)); cam.lookAt(0, mix(tall ? 0.7 : 0.75, 1.36, ss(0, 0.6, dive)), 0); const fv = mix(26, 64, D * D); if (Math.abs(fv - cam.fov) > 0.01) { cam.fov = fv; cam.updateProjectionMatrix(); }
      flow += dt * 1.1 * D * k; core.scale.set(1 + D * 1.3, 1 + D * 1.3, 0.3); this.bloom[0] += D * 0.35; head.visible = on || dive < 0.62;
    },
  };
}
