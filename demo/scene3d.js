// scene3d.js - the demo's optional 3D view: Needle (the AvioWeave Hangar's low-wing trainer, vendored in
// demo/vendor/avioweave-hangar/ by `npm run sync-hangar`) flying the same pretend flight that drives the gauges.
// Loaded only when the 3D view is on (dynamic import from main.js), so the library itself never touches three.js.
//
// World: meters, x = east, y = up, z = south (north = -z), origin = the start of Home Field's runway 36. The
// ground, lake, river and towns come from the MFD's fictional MAP_DATA (nautical miles), so the map and the 3D
// view agree. Realistic by default: no text or teaching marks are drawn over the view.
// Returns null when the browser has no WebGL.
import * as THREE from 'three';
import { buildNeedle, LIVERY_PRESETS } from './vendor/avioweave-hangar/src/index.js';
import { MAP_DATA } from '../src/gauges/mfd.js';

const NM = 1852, FT = 0.3048, DEG = Math.PI / 180;
const RUNWAY = { width: 30, length: 0.5 * NM };

export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

// a small seeded random generator, so trees and houses land in the same places every time
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const toWorld = ([x, y]) => new THREE.Vector2(x * NM, -y * NM);       // map miles -> (x, z) meters

function inside(pt, poly) {                                          // point in polygon (map miles)
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function fieldsTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d'), r = rng(7);
  const greens = ['#5d7a3a', '#6b8743', '#7d9150', '#55703a', '#8a8a4e', '#9b8a5a', '#6f7f3f'];
  for (let y = 0; y < 512; y += 128) for (let x = 0; x < 512; x += 128) {
    // each 128 px block split into two or three strips, like plowed fields
    const vertical = r() > 0.5, n = 2 + Math.floor(r() * 2);
    for (let k = 0; k < n; k++) {
      g.fillStyle = greens[Math.floor(r() * greens.length)];
      if (vertical) g.fillRect(x + (k * 128) / n, y, 128 / n + 1, 128); else g.fillRect(x, y + (k * 128) / n, 128, 128 / n + 1);
    }
  }
  for (let i = 0; i < 6000; i++) { const s = 60 + r() * 60; g.fillStyle = `rgba(${s},${s + 20},${s * 0.6},0.12)`; g.fillRect(r() * 512, r() * 512, 2, 2); }
  g.strokeStyle = 'rgba(60,70,40,0.5)'; g.lineWidth = 2;
  for (let p = 0; p <= 512; p += 128) { g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 512); g.stroke(); g.beginPath(); g.moveTo(0, p); g.lineTo(512, p); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

function runwayTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 2048;
  const g = c.getContext('2d');
  g.fillStyle = '#3d3f42'; g.fillRect(0, 0, 64, 2048);
  const r = rng(3);
  for (let i = 0; i < 3000; i++) { const s = 50 + r() * 30; g.fillStyle = `rgba(${s},${s},${s},0.35)`; g.fillRect(r() * 64, r() * 2048, 1, 1); }
  g.fillStyle = '#e9e9e4';
  for (let y = 140; y < 1900; y += 70) g.fillRect(31, y, 2.5, 38);                    // centerline dashes
  for (const y0 of [8, 2040 - 50]) for (let x = 6; x < 58; x += 7) g.fillRect(x, y0, 4, 42);   // threshold bars
  g.fillRect(1, 0, 2, 2048); g.fillRect(61, 0, 2, 2048);                             // edge lines
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function createFlightView(canvas) {
  if (!webglAvailable()) return null;
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }); } catch { return null; }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  const SKY = 0xa9c8e8;
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 1500, 9000);
  const camera = new THREE.PerspectiveCamera(38, 1.6, 0.5, 20000);
  scene.add(new THREE.HemisphereLight(0xe8f1fb, 0x55603f, 1.4));
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.2); sun.position.set(-0.5, 1, -0.3);
  scene.add(sun);

  // ---- ground, runway and the map's lake, rivers, towns
  const fields = fieldsTexture(); fields.repeat.set(70, 70);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(28000, 28000), new THREE.MeshStandardMaterial({ map: fields, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(RUNWAY.width, RUNWAY.length), new THREE.MeshStandardMaterial({ map: runwayTexture(), roughness: 0.9 }));
  runway.rotation.x = -Math.PI / 2; runway.position.set(0, 0.05, -RUNWAY.length / 2); scene.add(runway);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(120, 60), new THREE.MeshStandardMaterial({ color: 0x8d8c86, roughness: 1 }));
  apron.rotation.x = -Math.PI / 2; apron.position.set(95, 0.03, -RUNWAY.length * 0.45); scene.add(apron);
  const water = new THREE.MeshStandardMaterial({ color: 0x2f5d8c, roughness: 0.25, metalness: 0.1, side: THREE.DoubleSide });
  for (const poly of MAP_DATA.water) {
    const shape = new THREE.Shape(poly.map(toWorld));
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), water);
    m.rotation.x = Math.PI / 2; m.position.y = 0.08; m.scale.y = 1; scene.add(m);
  }
  for (const line of MAP_DATA.rivers) {
    for (let i = 1; i < line.length; i++) {
      const a = toWorld(line[i - 1]), b = toWorld(line[i]), len = a.distanceTo(b);
      const seg = new THREE.Mesh(new THREE.PlaneGeometry(40, len + 40), water);
      seg.rotation.x = -Math.PI / 2; seg.rotation.z = -Math.atan2(b.x - a.x, -(b.y - a.y));
      seg.position.set((a.x + b.x) / 2, 0.07, (a.y + b.y) / 2); scene.add(seg);
    }
  }
  // houses in the towns and next to the airport, trees scattered around (instanced: two draw calls)
  const r = rng(11), houses = [], trees = [];
  for (const poly of MAP_DATA.towns) {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    for (let k = 0; k < 400 && houses.length < 900; k++) {
      const p = [Math.min(...xs) + r() * (Math.max(...xs) - Math.min(...xs)), Math.min(...ys) + r() * (Math.max(...ys) - Math.min(...ys))];
      if (inside(p, poly)) houses.push(p);
    }
  }
  for (let k = 0; k < 2600; k++) {
    const p = [(r() - 0.5) * 14, (r() - 0.5) * 14];
    if (Math.abs(p[0]) < 0.25 && p[1] > -0.4 && p[1] < 0.9) continue;            // keep the runway clear
    if (MAP_DATA.water.some((w) => inside(p, w)) || MAP_DATA.towns.some((t) => inside(p, t))) continue;
    trees.push(p);
  }
  const houseMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(12, 7, 10), new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.9 }), houses.length);
  const treeMesh = new THREE.InstancedMesh(new THREE.ConeGeometry(5, 16, 7), new THREE.MeshStandardMaterial({ color: 0x2f4a26, roughness: 1 }), trees.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  houses.forEach((p, i) => { const w = toWorld(p); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI); sc.set(1, 0.8 + r() * 0.6, 1); m4.compose(new THREE.Vector3(w.x, 3.5 * sc.y, w.y), q, sc); houseMesh.setMatrixAt(i, m4); });
  trees.forEach((p, i) => { const w = toWorld(p), s = 0.7 + r() * 0.8; m4.compose(new THREE.Vector3(w.x, 8 * s, w.y), new THREE.Quaternion(), sc.set(s, s, s)); treeMesh.setMatrixAt(i, m4); });
  scene.add(houseMesh, treeMesh);
  // a few fair-weather clouds well above the circuit
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.92 });
  const cloudGeo = new THREE.IcosahedronGeometry(1, 1);
  for (let k = 0; k < 26; k++) {
    const g = new THREE.Group(), cx = (r() - 0.5) * 16000, cz = (r() - 0.5) * 16000;
    for (let j = 0; j < 5; j++) { const b = new THREE.Mesh(cloudGeo, cloudMat); b.scale.set(160 + r() * 140, 60 + r() * 40, 120 + r() * 100); b.position.set((r() - 0.5) * 300, r() * 40, (r() - 0.5) * 200); g.add(b); }
    g.position.set(cx, 1650 + r() * 300, cz); scene.add(g);
  }

  // ---- the airplane: classic red and navy stripes (LIVERY_PRESETS[1], as in the other device demos); realistic
  const plane = buildNeedle({ ...LIVERY_PRESETS[1], level: 'high', mode: 'sim', jacks: false });
  plane.update({ gear: { nose: 1, left: 1, right: 1 }, instant: true }, 0);
  const body = new THREE.Group();
  body.rotation.order = 'YXZ';
  plane.group.position.y = -plane.groundY;            // body origin = the wheels' ground contact when gear is down
  body.add(plane.group);
  scene.add(body);
  // soft shadow under it, fading with height
  const sh = document.createElement('canvas'); sh.width = sh.height = 128;
  { const g = sh.getContext('2d'), gr = g.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sh), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; scene.add(shadow);

  // ---- cameras
  const VIEWS = {
    chase: { back: 17, up: 4.2, side: -5.5, look: 3 },   // behind and a little left and above
    side: { back: 2, up: 1.5, side: -16, look: 0 },      // off the left wingtip
    high: { back: 30, up: 16, side: -10, look: 6 },      // high behind: shows the turns and the ground
  };
  let view = 'chase', camInit = false, camHdg = 0;
  const camPos = new THREE.Vector3(), lookAt = new THREE.Vector3();
  function resize() {
    const w = canvas.clientWidth || 640, h = canvas.clientHeight || 400;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);

  let input = null, last = performance.now(), raf = 0, lastBank = 0;
  function render(dtIn) {
    const now = performance.now();
    const dt = dtIn ?? Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    if (input) {
      const { state: s, agl = 0, yawBall = 0 } = input;
      const x = s.posX * NM, z = -s.posY * NM, y = Math.max(0, agl) * FT;
      body.position.set(x, y, z);
      const nose = s.heading - 4 * yawBall;            // with the ball out, the nose points a little off the path
      body.rotation.set(s.pitch * DEG, -nose * DEG, -s.bank * DEG);
      const rollRate = (s.bank - lastBank) / Math.max(dt, 1e-3); lastBank = s.bank;
      plane.update({
        gear: { nose: s.gearNose, left: s.gearLeft, right: s.gearRight },
        rpm: s.rpm, flaps: Math.min(1, s.flaps / 30), trim: s.elevatorTrim,
        controls: { aileron: Math.max(-1, Math.min(1, rollRate / 15)), elevator: Math.max(-1, Math.min(1, (s.fdPitch - s.pitch) / 8)), rudder: Math.max(-1, Math.min(1, s.rudderTrim * 0.4)) },
        lights: { nav: !!s.navLights, beacon: !!s.beacon, strobe: !!s.strobe, taxi: !!s.taxiLight, landing: !!s.landingLight, panel: false },
        blink: true, avionics: !!(s.master && (s.avionics1 || s.avionics2)), pitotHeat: !!s.pitotHeat,
      }, dt);
      shadow.position.set(x, 0.12, z);
      const k = Math.max(0, 1 - y / 120);
      shadow.scale.set(plane.bounds.span * 0.9, plane.bounds.length * 0.9, 1);
      shadow.rotation.z = -nose * DEG;
      shadow.material.opacity = k; shadow.visible = k > 0.02;
      // camera rides with the airplane; only its heading is smoothed, so turns and banks read as turns
      const v = VIEWS[view];
      if (!camInit) camHdg = s.heading;
      camHdg += (((s.heading - camHdg + 540) % 360) - 180) * Math.min(1, dt * 1.5);
      camInit = true;
      const h = camHdg * DEG;
      const fwd = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h)), right = new THREE.Vector3(Math.cos(h), 0, Math.sin(h));
      camPos.copy(body.position).addScaledVector(fwd, -v.back).addScaledVector(right, v.side).add(new THREE.Vector3(0, v.up, 0));
      camPos.y = Math.max(camPos.y, 1.5);
      lookAt.copy(body.position).addScaledVector(fwd, v.look).add(new THREE.Vector3(0, 1, 0));
      camera.position.copy(camPos); camera.lookAt(lookAt);
    }
    renderer.render(scene, camera);
    api.state.frames++;
    api.state.position = body.position.toArray().map((n) => Math.round(n * 10) / 10);
    api.state.view = view;
  }
  function loop() { render(); raf = requestAnimationFrame(loop); }

  const api = {
    plane, scene, camera, renderer, canvas, body,
    state: { frames: 0, view },
    /** The pretend flight: { state, agl, yawBall } (demo/sim.js). */
    set(flight) { input = { state: flight.state, agl: flight.agl, yawBall: flight.yawBall || 0 }; },
    setView(v) { view = VIEWS[v] ? v : 'chase'; api.state.view = view; camInit = false; },
    /** Draw one frame now (tests); dt = seconds to advance. */
    render(dt) { render(dt); return api.state; },
    start() { if (!raf) { last = performance.now(); loop(); } },
    stop() { cancelAnimationFrame(raf); raf = 0; },
    dispose() { api.stop(); renderer.dispose(); },
  };
  resize();
  return api;
}
