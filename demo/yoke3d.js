// yoke3d.js - the demo's 3D control wheel section: the library's yoke (src/three/yoke.js) in front of a panel edge,
// moved by sliders, the arrow keys, a gamepad or the Animate loop, with a small view of the Hangar's Needle whose
// elevator and ailerons follow it. Loaded only when the Control wheel view opens (dynamic import from main.js).
//
// Signs (the same ones a pilot feels; yoke-state.js): pitch + = pulled back = elevator trailing edge UP = nose up;
// roll - = turned left = LEFT aileron UP, RIGHT aileron DOWN = roll left. Needle's controls use the same signs, so
// the wheel's controls() go straight into plane.update({ controls }).
import * as THREE from 'three';
import { buildYoke, yokeSequenceAt, explainControls, surfaceDirections, YOKE } from '../src/three/yoke.js';
import { buildNeedle, LIVERY_PRESETS } from './vendor/avioweave-hangar/src/index.js';

export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

// a soft studio environment for reflections (made here, so there is no image file to license)
function environment(renderer) {
  const room = new THREE.Scene();
  const box = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshBasicMaterial({ color: 0x3a3f46, side: THREE.BackSide }));
  room.add(box);
  const lamp = (w, h, x, y, z, c) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m); };
  lamp(5, 2, 0, 2.9, 0, 0xffffff);          // ceiling softbox
  lamp(2, 3, -4.9, 1, 1, 0xbfd4ee);         // cool window on the left
  lamp(2, 2, 4.9, 0.5, -1, 0xffe6c4);       // warm fill on the right
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(room, 0.04).texture;
  pm.dispose();
  return env;
}

// the panel edge: a matte panel face (the column comes out of it at the origin) under a glareshield lip
function panelEdge() {
  const g = new THREE.Group(); g.name = 'panel';
  const face = new THREE.MeshStandardMaterial({ color: 0x585c63, roughness: 0.85, metalness: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.6, metalness: 0.1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.15, metalness: 0.2 });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.56, 0.06), face);
  slab.position.set(0, 0.13, -0.03); g.add(slab);
  // glareshield: a rounded lip along the top edge
  const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.34, 24, 1), dark);
  lip.rotation.z = Math.PI / 2; lip.position.set(0, 0.41, -0.005); g.add(lip);
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.02, 0.2), dark); top.position.set(0, 0.435, -0.09); g.add(top);
  // two rows of dark instrument faces, for scale (instrument holes are about 8 cm across)
  for (const [x, y] of [[-0.3, 0.3], [-0.2, 0.3], [-0.1, 0.3], [-0.3, 0.2], [-0.2, 0.2], [-0.1, 0.2], [0.16, 0.25], [0.3, 0.25]]) {
    const bez = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.043, 0.006, 32), dark); bez.rotation.x = Math.PI / 2; bez.position.set(x, y, 0.003); g.add(bez);
    const gl = new THREE.Mesh(new THREE.CircleGeometry(0.037, 32), glass); gl.position.set(x, y, 0.0065); g.add(gl);
  }
  // the floor line under the panel, so the wheel doesn't float in space
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.2), new THREE.MeshStandardMaterial({ color: 0x2e3238, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, -0.15, 0.55); g.add(floor);
  return g;
}

const VIEWS = {
  quarter: { pos: [-0.6, 0.42, 0.98], look: [0.1, 0.04, 0.18] },     // 3/4 from the pilot's left shoulder
  pilot: { pos: [-0.2, 0.3, 1.0], look: [0.05, 0.1, 0.2] },       // from the left seat
  side: { pos: [-1.0, 0.05, 0.22], look: [0, 0.07, 0.22] },         // from the left: shows the travel best
};

export function createYokeView({ canvas, inset }) {
  if (!webglAvailable()) return null;
  let renderer, insetRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    insetRenderer = new THREE.WebGLRenderer({ canvas: inset, antialias: true, preserveDrawingBuffer: true });
  } catch { return null; }
  for (const r of [renderer, insetRenderer]) { r.outputColorSpace = THREE.SRGBColorSpace; r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05; }

  // ---- the wheel scene
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x262b33);
  scene.environment = environment(renderer);
  scene.environmentIntensity = 0.55;
  scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x222018, 0.6));
  const key = new THREE.DirectionalLight(0xfff2e0, 2.4); key.position.set(-0.8, 1.4, 1.2); scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.8); fill.position.set(0.6, 0.3, 1.5); scene.add(fill);
  const rim = new THREE.DirectionalLight(0xbcd2ff, 0.7); rim.position.set(1, 0.6, -0.4); scene.add(rim);
  scene.add(panelEdge());
  const yoke = buildYoke(THREE, { level: 'high' });
  scene.add(yoke.group);
  const camera = new THREE.PerspectiveCamera(35, 1.6, 0.02, 20);

  // camera: drag to orbit, wheel to zoom, Shift-drag or right-drag to pan, double-click to reset
  let viewName = 'quarter';
  const target = new THREE.Vector3(), orbit = { r: 1, yaw: 0, pitch: 0 };
  function setView(v) {
    viewName = VIEWS[v] ? v : 'quarter';
    const V = VIEWS[viewName], p = new THREE.Vector3(...V.pos);
    target.set(...V.look);
    const d = p.clone().sub(target);
    orbit.r = d.length(); orbit.yaw = Math.atan2(d.x, d.z); orbit.pitch = Math.asin(d.y / orbit.r);
  }
  function placeCamera() {
    const { r, yaw, pitch } = orbit;
    camera.position.set(target.x + r * Math.cos(pitch) * Math.sin(yaw), target.y + r * Math.sin(pitch), target.z + r * Math.cos(pitch) * Math.cos(yaw));
    camera.lookAt(target);
  }
  setView('quarter');
  let drag = null;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button !== 0 }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) {
      const s = orbit.r * 0.0016, right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
    } else {
      orbit.yaw -= dx * 0.008; orbit.pitch = Math.max(-0.3, Math.min(1.3, orbit.pitch + dy * 0.006));
    }
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); orbit.r = Math.max(0.3, Math.min(3, orbit.r * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });
  canvas.addEventListener('dblclick', () => setView(viewName));

  // ---- the airplane inset: Needle seen from behind and above the left wing, so the elevator and both ailerons show
  const insetScene = new THREE.Scene();
  insetScene.background = new THREE.Color(0xa9c8e8);
  insetScene.add(new THREE.HemisphereLight(0xe8f1fb, 0x55603f, 1.4));
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.2); sun.position.set(-0.5, 1, 0.6); insetScene.add(sun);
  // 'demo' mode: the Hangar's teaching mode swings the surfaces 1.5 times further so their direction is easy to see in
  // a small view (the readout shows the real angles)
  const plane = buildNeedle({ ...LIVERY_PRESETS[1], level: 'high', mode: 'demo', jacks: false });
  plane.update({ gear: { nose: 1, left: 1, right: 1 }, instant: true }, 0);
  insetScene.add(plane.group);
  const insetCamera = new THREE.PerspectiveCamera(30, 1.5, 0.1, 200);
  insetCamera.position.set(-1.6, 4.2, 12.5); insetCamera.lookAt(0, 0.1, 0.9);

  function resize() {
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 500;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    const iw = inset.clientWidth || 240, ih = inset.clientHeight || 160;
    insetRenderer.setSize(iw, ih, false); insetCamera.aspect = iw / ih; insetCamera.updateProjectionMatrix();
    // setSize clears the canvases: draw again at once (the loop may be stopped)
    placeCamera(); renderer.render(scene, camera); insetRenderer.render(insetScene, insetCamera);
  }
  new ResizeObserver(resize).observe(canvas);
  new ResizeObserver(resize).observe(inset);

  // ---- inputs: sliders/keys set `manual`; Animate plays the loop; a gamepad stick takes over while it is moved
  let manual = { pitch: 0, roll: 0 }, animating = false, animT = 0, source = 'sliders', raf = 0, last = performance.now();
  const listeners = new Set();
  function readGamepad() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    for (const p of pads) {
      const ax = p.axes || [], dz = (v) => (Math.abs(v) < 0.08 ? 0 : v);
      const roll = dz(ax[0] ?? 0), pitch = dz(ax[1] ?? 0);   // stick back (toward you) reads + on axis 1 = pull back
      if (roll || pitch) return { pitch, roll, id: p.id };
    }
    return null;
  }
  function step(dt) {
    const pad = readGamepad();
    let s;
    if (pad) { animating = false; manual = { pitch: pad.pitch, roll: pad.roll }; s = manual; source = 'gamepad'; }
    else if (animating) { animT += dt; s = yokeSequenceAt(animT); source = 'animate'; }
    else { s = manual; if (source === 'gamepad' || source === 'animate') source = 'sliders'; }
    yoke.set(s);
    const c = yoke.controls();
    plane.update({ gear: { nose: 1, left: 1, right: 1 }, controls: c, instant: true }, dt);
  }
  function render(dt = 0) {
    step(dt);
    yoke.update(camera);
    placeCamera();
    renderer.render(scene, camera);
    insetRenderer.render(insetScene, insetCamera);
    api.frames++;
    for (const f of listeners) f(api.info());
  }
  function loop() {
    const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    render(dt); raf = requestAnimationFrame(loop);
  }

  const api = {
    yoke, plane, scene, camera, renderer, insetRenderer, canvas, inset, insetScene, insetCamera, frames: 0,
    /** Set the wheel from the sliders or keys (stops the animation). */
    set(s, from = 'sliders') { animating = false; manual = { pitch: s.pitch ?? manual.pitch, roll: s.roll ?? manual.roll }; source = from; },
    /** Where the sliders/keys want the wheel (the shown state follows on the next frame). */
    get input() { return { ...manual }; },
    animate(on = !animating) {
      if (animating && !on) { const st = yoke.state; manual = { pitch: st.pitch, roll: st.roll }; source = 'app'; }   // stop where it is
      animating = !!on; if (animating) animT = 0; return animating;
    },
    get animating() { return animating; }, get animTime() { return animT; }, set animTime(t) { animT = t; },
    get source() { return source; },
    setView(v) { setView(v); }, get view() { return viewName; },
    /** What is shown now: wheel state, the airplane surfaces (degrees), the caption. */
    info() {
      const st = yoke.state, v = plane.view;
      return { ...st, source, animating, controls: yoke.controls(), surfaceDeg: { ...v.surfaceDeg }, directions: surfaceDirections(st), caption: explainControls(st), travelCm: st.travel * 100 };
    },
    onFrame(f) { listeners.add(f); return () => listeners.delete(f); },
    /** Draw one frame now (tests); dt = seconds to advance. */
    render(dt) { render(dt); return api.info(); },
    start() { if (!raf) { last = performance.now(); loop(); } },
    stop() { cancelAnimationFrame(raf); raf = 0; },
    get running() { return !!raf; },
    dims: YOKE,
  };
  resize();
  return api;
}
