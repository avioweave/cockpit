// yoke3d.js - the demo's 3D cockpit controls view: a small modular console built from the library's parts (the yoke,
// the engine plungers, the flap switch or floor lever, the trim wheel, the rudder pedals; all in src/three), moved by
// sliders, keys, a gamepad or an Animate loop per part, with a small view of the Hangar's Needle whose elevator,
// ailerons, rudder, flaps, trim tab and propeller follow. Loaded only when the 3D view opens (dynamic import).
//
// Signs (the ones a pilot feels; see each part's *-state.js): pitch + = pulled back = elevator trailing edge UP;
// roll - = left = LEFT aileron UP; yaw + = right pedal forward = rudder trailing edge RIGHT; trim + = nose up = the
// trim tab's trailing edge DOWN; flaps 0 .. 30 degrees down; throttle in = more rpm. Needle's update() uses the same
// signs, so the parts' outputs go straight in.
import * as THREE from 'three';
import { buildYoke, yokeSequenceAt, explainControls, surfaceDirections, YOKE } from '../src/three/yoke.js';
import { buildEngineControls } from '../src/three/engine-controls.js';
import { plungerSequenceAt, explainPlunger } from '../src/three/plunger.js';
import { buildFlapControl, flapSequenceTarget, explainFlaps } from '../src/three/flap-control.js';
import { buildTrimWheel, trimSequenceAt, explainTrim } from '../src/three/trim-wheel.js';
import { buildRudderPedals, pedalSequenceAt, explainPedals } from '../src/three/rudder-pedals.js';
import { buildNeedle, LIVERY_PRESETS } from './vendor/avioweave-hangar/src/index.js';

export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

// a soft studio environment for reflections (made here, so there is no image file to license)
function environment(renderer) {
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshBasicMaterial({ color: 0x3a3f46, side: THREE.BackSide })));
  const lamp = (w, h, x, y, z, c) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m); };
  lamp(5, 2, 0, 2.9, 0, 0xffffff);
  lamp(2, 3, -4.9, 1, 1, 0xbfd4ee);
  lamp(2, 2, 4.9, 0.5, -1, 0xffe6c4);
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(room, 0.04).texture;
  pm.dispose();
  return env;
}

// Where the parts mount (world meters; x = right, y = up, z = toward the pilot; the panel face is z = 0, the yoke's
// column at the origin = the left seat). The floor is FLOOR_Y, the firewall FIREWALL_Z.
export const CONSOLE = Object.freeze({
  floorY: -0.62, firewallZ: -0.24, panelBottom: -0.15,
  engine: [0.3, -0.075, 0],          // the throttle's shaft (carb heat to its left, prop and mixture to its right)
  flapSwitch: [0.56, -0.02, 0],
  flapLever: [0.36, -0.62, 0.3],     // on the floor between the seats
  pedestal: { x0: 0.29, x1: 0.43, slopeTop: [0, -0.15], slopeBottom: [0.26, -0.46] },
  pedals: [0, -0.62, -0.24],
});

// the panel section: the panel face with a glareshield, a few instrument faces for scale, the panel's underside,
// the firewall below it, the floor and the center pedestal the trim wheel sits in
function consoleShell() {
  const g = new THREE.Group(); g.name = 'console';
  const face = new THREE.MeshStandardMaterial({ color: 0x585c63, roughness: 0.85, metalness: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.6, metalness: 0.1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.15, metalness: 0.2 });
  const firewall = new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.9, metalness: 0 });
  const carpet = new THREE.MeshStandardMaterial({ color: 0x2b2f35, roughness: 1 });
  const C = CONSOLE;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.56, 0.06), face); slab.position.set(0, 0.13, -0.03); g.add(slab);
  const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.34, 24, 1), dark); lip.rotation.z = Math.PI / 2; lip.position.set(0, 0.41, -0.005); g.add(lip);
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.02, 0.2), dark); top.position.set(0, 0.435, -0.09); g.add(top);
  for (const [x, y] of [[-0.3, 0.3], [-0.2, 0.3], [-0.1, 0.3], [-0.3, 0.2], [-0.2, 0.2], [-0.1, 0.2], [0.16, 0.25], [0.3, 0.25]]) {
    const bez = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.043, 0.006, 32), dark); bez.rotation.x = Math.PI / 2; bez.position.set(x, y, 0.003); g.add(bez);
    const gl = new THREE.Mesh(new THREE.CircleGeometry(0.037, 32), glass); gl.position.set(x, y, 0.0065); g.add(gl);
  }
  // the panel's underside back to the firewall, and the firewall down to the floor
  const under = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.02, -C.firewallZ), dark); under.position.set(0, C.panelBottom - 0.01, C.firewallZ / 2); g.add(under);
  const fw = new THREE.Mesh(new THREE.PlaneGeometry(1.3, C.panelBottom - C.floorY), firewall); fw.position.set(0, (C.panelBottom + C.floorY) / 2, C.firewallZ); g.add(fw);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.4), carpet); floor.rotation.x = -Math.PI / 2; floor.position.set(0.1, C.floorY, 0.45); g.add(floor);
  // center pedestal: a wedge from the panel's bottom edge sloping down and aft, then straight down to the floor
  const P = C.pedestal, s = new THREE.Shape();
  s.moveTo(C.firewallZ, C.floorY); s.lineTo(P.slopeBottom[0], C.floorY); s.lineTo(P.slopeBottom[0], P.slopeBottom[1]); s.lineTo(P.slopeTop[0], P.slopeTop[1]); s.lineTo(C.firewallZ, C.panelBottom); s.lineTo(C.firewallZ, C.floorY);
  const pg = new THREE.ExtrudeGeometry(s, { depth: P.x1 - P.x0, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 });
  // shape (x, y) = (z, y): rotateY(-90) maps shape x -> +z, extrusion z -> -x
  pg.rotateY(-Math.PI / 2); pg.translate(P.x1, 0, 0);
  const ped = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ color: 0x2f3237, roughness: 0.8, metalness: 0.05 })); ped.name = 'pedestal'; g.add(ped);
  return g;
}

// where the trim wheel sits on the pedestal's slope: the slope's middle, its cover face 6 mm proud of the slope
function trimMount(group) {
  const P = CONSOLE.pedestal, [z0, y0] = P.slopeTop, [z1, y1] = P.slopeBottom;
  const ang = Math.atan2(y0 - y1, z1 - z0);           // the slope below horizontal
  // local +z (aft) -> down the slope, local +y -> the slope's outward normal: a rotation about x by +ang
  group.rotation.x = ang;
  const n = new THREE.Vector3(0, Math.cos(ang), Math.sin(ang));
  group.position.set((P.x0 + P.x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).addScaledVector(n, 0.006 + 0.004);
  return ang;
}

const VIEWS = {
  console: { pos: [-0.42, 0.3, 1.42], look: [0.46, -0.1, 0.0] },     // the whole console from behind the left seat
  quarter: { pos: [-0.6, 0.42, 0.98], look: [0.1, 0.04, 0.18] },     // the wheel, 3/4 from the pilot's left shoulder
  pilot: { pos: [-0.2, 0.3, 1.0], look: [0.05, 0.1, 0.2] },
  side: { pos: [-1.0, 0.05, 0.22], look: [0, 0.07, 0.22] },
  engine: { pos: [0.2, 0.08, 0.42], look: [0.41, -0.045, 0.02] },
  flaps: { pos: [0.48, 0.03, 0.24], look: [0.575, -0.02, 0.01] },
  lever: { pos: [-0.2, -0.36, 0.5], look: [0.5, -0.46, 0.5] },     // from the left seat, across the floor lever
  trim: { pos: [0.15, 0.02, 0.52], look: [0.42, -0.26, 0.12] },
  pedals: { pos: [-0.35, -0.03, 0.75], look: [0.14, -0.3, -0.03] },
};
export const PARTS = ['yoke', 'throttle', 'prop', 'mixture', 'carbHeat', 'flaps', 'trim', 'pedals'];
const PLUNGERS = ['carbHeat', 'throttle', 'prop', 'mixture'];

export function createYokeView({ canvas, inset }) {
  if (!webglAvailable()) return null;
  let renderer, insetRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    insetRenderer = new THREE.WebGLRenderer({ canvas: inset, antialias: true, preserveDrawingBuffer: true });
  } catch { return null; }
  for (const r of [renderer, insetRenderer]) { r.outputColorSpace = THREE.SRGBColorSpace; r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05; }

  // ---- the console scene
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x262b33);
  scene.environment = environment(renderer);
  scene.environmentIntensity = 0.55;
  scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x222018, 0.6));
  const key = new THREE.DirectionalLight(0xfff2e0, 2.4); key.position.set(-0.8, 1.4, 1.2); scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.8); fill.position.set(0.6, 0.3, 1.5); scene.add(fill);
  const rim = new THREE.DirectionalLight(0xbcd2ff, 0.7); rim.position.set(1, 0.6, -0.4); scene.add(rim);
  const low = new THREE.PointLight(0xfff0dc, 0.6, 2.5); low.position.set(-0.1, -0.25, 0.7); scene.add(low);   // under the panel
  scene.add(consoleShell());
  const yoke = buildYoke(THREE, { level: 'high' });
  scene.add(yoke.group);
  const engine = buildEngineControls(THREE, { carbHeat: true, level: 'high' });
  engine.group.position.set(...CONSOLE.engine); scene.add(engine.group);
  const flapSwitch = buildFlapControl(THREE, { style: 'switch', level: 'high' });
  flapSwitch.group.position.set(...CONSOLE.flapSwitch); scene.add(flapSwitch.group);
  const flapLever = buildFlapControl(THREE, { style: 'lever', level: 'high' });
  flapLever.group.position.set(...CONSOLE.flapLever); flapLever.group.visible = false; scene.add(flapLever.group);
  const trim = buildTrimWheel(THREE, { level: 'high' });
  trimMount(trim.group); scene.add(trim.group);
  const pedals = buildRudderPedals(THREE, { level: 'high' });
  pedals.group.position.set(...CONSOLE.pedals); scene.add(pedals.group);
  const camera = new THREE.PerspectiveCamera(35, 1.6, 0.02, 20);

  // camera: drag to orbit, wheel to zoom, Shift-drag or right-drag to pan, double-click to reset
  let viewName = 'console';
  const target = new THREE.Vector3(), orbit = { r: 1, yaw: 0, pitch: 0 };
  function setView(v, custom) {
    viewName = VIEWS[v] ? v : custom ? 'custom' : 'console';
    const V = custom || VIEWS[viewName], p = new THREE.Vector3(...V.pos);
    target.set(...V.look);
    const d = p.clone().sub(target);
    orbit.r = d.length(); orbit.yaw = Math.atan2(d.x, d.z); orbit.pitch = Math.asin(d.y / orbit.r);
  }
  function placeCamera() {
    const { r, yaw, pitch } = orbit;
    camera.position.set(target.x + r * Math.cos(pitch) * Math.sin(yaw), target.y + r * Math.sin(pitch), target.z + r * Math.cos(pitch) * Math.cos(yaw));
    camera.lookAt(target);
  }
  setView('console');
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
      orbit.yaw -= dx * 0.008; orbit.pitch = Math.max(-0.5, Math.min(1.3, orbit.pitch + dy * 0.006));
    }
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); orbit.r = Math.max(0.15, Math.min(3, orbit.r * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });
  canvas.addEventListener('dblclick', () => setView(viewName));

  // ---- the airplane inset: Needle from behind and above the left wing (elevator, trim tab, ailerons, flaps, rudder)
  const insetScene = new THREE.Scene();
  insetScene.background = new THREE.Color(0xa9c8e8);
  insetScene.add(new THREE.HemisphereLight(0xe8f1fb, 0x55603f, 1.4));
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.2); sun.position.set(-0.5, 1, 0.6); insetScene.add(sun);
  const plane = buildNeedle({ ...LIVERY_PRESETS[1], level: 'high', mode: 'demo', jacks: false });
  plane.update({ gear: { nose: 1, left: 1, right: 1 }, instant: true }, 0);
  insetScene.add(plane.group);
  const insetCamera = new THREE.PerspectiveCamera(30, 1.5, 0.1, 200);
  insetCamera.position.set(-1.45, 3.7, 11); insetCamera.lookAt(0, 0.75, 0.9);

  function resize() {
    const w = canvas.clientWidth || 800, h = canvas.clientHeight || 500;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    const iw = inset.clientWidth || 240, ih = inset.clientHeight || 160;
    insetRenderer.setSize(iw, ih, false); insetCamera.aspect = iw / ih; insetCamera.updateProjectionMatrix();
    placeCamera(); renderer.render(scene, camera); insetRenderer.render(insetScene, insetCamera);
  }
  new ResizeObserver(resize).observe(canvas);
  new ResizeObserver(resize).observe(inset);

  // ---- inputs: sliders/keys set `manual`; Animate plays a part's loop; a gamepad takes over what it moves
  let manual = { pitch: 0, roll: 0 }, animating = false, animT = 0, source = 'sliders', raf = 0, last = performance.now();
  const parts = { throttle: 0, prop: 1, mixture: 1, carbHeat: 1, flaps: 0, trim: 0, yaw: 0, brakeLeft: 0, brakeRight: 0 };
  const partAnim = Object.fromEntries(PARTS.filter((p) => p !== 'yoke').map((p) => [p, { on: false, t: 0 }]));
  const partSource = Object.fromEntries(PARTS.map((p) => [p, 'sliders']));
  let flapStyle = 'switch', flap = flapSwitch, flapHold = 0, lastPart = 'yoke', padPrev = [];
  const listeners = new Set();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function readGamepad(dt) {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    for (const p of pads) {
      const ax = p.axes || [], b = p.buttons || [], dz = (v) => (Math.abs(v) < 0.08 ? 0 : v), val = (i) => (b[i] ? (typeof b[i] === 'object' ? b[i].value ?? (b[i].pressed ? 1 : 0) : +b[i]) : 0);
      const out = { id: p.id, yoke: null };
      const roll = dz(ax[0] ?? 0), pitch = dz(ax[1] ?? 0);   // stick back (toward you) reads + on axis 1 = pull back
      if (roll || pitch) out.yoke = { pitch, roll };
      const yaw = dz(ax[2] ?? 0); if (yaw) out.yaw = yaw;                                   // right stick sideways: rudder
      const thr = dz(ax[3] ?? 0); if (thr) out.throttle = clamp(parts.throttle - thr * 0.6 * dt, 0, 1);   // right stick up: throttle in
      const bl = val(6), br = val(7); if (bl > 0.02 || br > 0.02) out.brakes = { brakeLeft: bl, brakeRight: br };   // triggers: toe brakes
      const edge = (i) => val(i) > 0.5 && !(padPrev[i] > 0.5);
      if (edge(4)) out.flapNotch = -1; if (edge(5)) out.flapNotch = 1;                      // bumpers: flaps up / down a notch
      if (val(12) > 0.5) out.trim = clamp(parts.trim - 0.5 * dt, -1, 1);                    // d-pad up: nose down
      if (val(13) > 0.5) out.trim = clamp(parts.trim + 0.5 * dt, -1, 1);                    // d-pad down: nose up
      padPrev = b.map((_, i) => val(i));
      if (out.yoke || out.yaw != null || out.throttle != null || out.brakes || out.flapNotch || out.trim != null) return out;
    }
    return null;
  }
  function step(dt) {
    const pad = readGamepad(dt);
    // the yoke (as in 0.3.0)
    let s;
    if (pad?.yoke) { animating = false; manual = { ...pad.yoke }; s = manual; source = 'gamepad'; lastPart = 'yoke'; }
    else if (animating) { animT += dt; s = yokeSequenceAt(animT); source = 'animate'; }
    else { s = manual; if (source === 'gamepad' || source === 'animate') source = 'sliders'; }
    yoke.set(s);
    // the other parts' gamepad input
    if (pad) {
      const take = (part, fn) => { partAnim[part].on = false; partSource[part] = 'gamepad'; lastPart = part; fn(); };
      if (pad.yaw != null || pad.brakes) take('pedals', () => { if (pad.yaw != null) parts.yaw = clamp(pad.yaw, -1, 1); if (pad.brakes) Object.assign(parts, pad.brakes); });
      if (pad.throttle != null) take('throttle', () => { parts.throttle = pad.throttle; });
      if (pad.trim != null) take('trim', () => { parts.trim = pad.trim; });
      if (pad.flapNotch) take('flaps', () => { flap.notch(pad.flapNotch); parts.flaps = flap.state.target ?? flap.deg; });
    }
    // plungers
    const vals = {};
    for (const k of PLUNGERS) {
      const a = partAnim[k];
      if (a.on) { a.t += dt; vals[k] = plungerSequenceAt(k, a.t).value; } else vals[k] = parts[k];
    }
    engine.set(vals);
    // flaps: the Animate loop asks for targets; the switch's motor (or the hand on the lever) does the moving
    if (partAnim.flaps.on) {
      partAnim.flaps.t += dt;
      const want = flapSequenceTarget(partAnim.flaps.t).target;
      if (want !== (flap.state.target ?? flap.deg)) flap.setTarget(want);
    }
    if (flapHold && flapStyle === 'switch') flap.command(flapHold);
    flap.step(dt);
    // trim and pedals
    let tv = parts.trim;
    if (partAnim.trim.on) { partAnim.trim.t += dt; tv = trimSequenceAt(partAnim.trim.t).trim; }
    trim.set(tv);
    let pv = { yaw: parts.yaw, brakeLeft: parts.brakeLeft, brakeRight: parts.brakeRight };
    if (partAnim.pedals.on) { partAnim.pedals.t += dt; pv = pedalSequenceAt(partAnim.pedals.t); }
    pedals.set(pv);
    // the airplane follows everything that has a part on it
    plane.update({ gear: { nose: 1, left: 1, right: 1 }, controls: pedals.controls(yoke.controls()), flaps: flap.flaps(), trim: trim.value, rpm: engine.rpm(), instant: true }, dt);
  }
  function render(dt = 0) {
    step(dt);
    for (const p of [yoke, engine, flapSwitch, flapLever, trim, pedals]) p.update(camera);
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
  function setFlapStyle(style) {
    const next = style === 'lever' ? flapLever : flapSwitch;
    if (next === flap) return flapStyle;
    const deg = flap.deg; flapHold = 0;
    next.set({ deg, target: null, command: 0 }); flap.set({ command: 0, target: null });
    flap = next; flapStyle = next.style;
    flapSwitch.group.visible = flapStyle === 'switch'; flapLever.group.visible = flapStyle === 'lever';
    if (viewName === 'flaps' || viewName === 'lever') setView(flapStyle === 'lever' ? 'lever' : 'flaps');
    return flapStyle;
  }

  const api = {
    yoke, engine, flapSwitch, flapLever, trim, pedals, plane, scene, camera, renderer, insetRenderer, canvas, inset, insetScene, insetCamera, frames: 0,
    /** Set the wheel from the sliders or keys (stops its animation). */
    set(s, from = 'sliders') { animating = false; manual = { pitch: s.pitch ?? manual.pitch, roll: s.roll ?? manual.roll }; source = from; lastPart = 'yoke'; },
    /** Where the sliders/keys want the wheel (the shown state follows on the next frame). */
    get input() { return { ...manual }; },
    /** The other parts' wanted values: { throttle, prop, mixture, carbHeat, flaps, trim, yaw, brakeLeft, brakeRight }. */
    get partInput() { return { ...parts }; },
    animate(on = !animating) {
      if (animating && !on) { const st = yoke.state; manual = { pitch: st.pitch, roll: st.roll }; source = 'app'; }   // stop where it is
      animating = !!on; if (animating) { animT = 0; lastPart = 'yoke'; } return animating;
    },
    /**
     * Set a part from the sliders or keys (stops its animation). part: 'throttle' | 'prop' | 'mixture' | 'carbHeat'
     * (0 .. 1, 1 = in), 'flaps' (target degrees), 'trim' (-1 .. 1), 'pedals' ({ yaw, brakeLeft, brakeRight }).
     */
    setPart(part, v, from = 'sliders') {
      if (part === 'yoke') return api.set(v, from);
      if (!partAnim[part]) throw new Error(`unknown part ${part}`);
      partAnim[part].on = false; partSource[part] = from; lastPart = part;
      if (part === 'pedals') { for (const k of ['yaw', 'brakeLeft', 'brakeRight']) if (v[k] != null) parts[k] = v[k]; }
      else if (part === 'flaps') { parts.flaps = v; flapHold = 0; flap.setTarget(v); }
      else parts[part] = v;
    },
    /** Hold the flap switch: -1 = UP, +1 = DOWN, 0 = let go (it springs to center, hold). */
    flapSwitchHold(c) { flapHold = flapStyle === 'switch' ? Math.sign(c || 0) : 0; partAnim.flaps.on = false; lastPart = 'flaps'; partSource.flaps = 'hold'; if (!flapHold) flap.command(0); },
    animatePart(part, on) {
      if (part === 'yoke') return api.animate(on);
      const a = partAnim[part]; if (!a) throw new Error(`unknown part ${part}`);
      const want = on ?? !a.on;
      if (a.on && !want) {   // stop where it is
        if (PLUNGERS.includes(part)) parts[part] = engine.parts[part].value;
        else if (part === 'trim') parts.trim = trim.value;
        else if (part === 'pedals') Object.assign(parts, { yaw: pedals.state.yaw, brakeLeft: pedals.state.brakeLeft, brakeRight: pedals.state.brakeRight });
        else if (part === 'flaps') { parts.flaps = flap.state.target ?? flap.deg; }
        partSource[part] = 'app';
      }
      a.on = want; if (want) { a.t = 0; lastPart = part; partSource[part] = 'animate'; }
      return a.on;
    },
    partAnimating(part) { return part === 'yoke' ? animating : !!partAnim[part]?.on; },
    setPartTime(part, t) { if (part === 'yoke') animT = t; else partAnim[part].t = t; },
    partTime(part) { return part === 'yoke' ? animT : partAnim[part].t; },
    get animating() { return animating; }, get animTime() { return animT; }, set animTime(t) { animT = t; },
    get source() { return source; },
    setFlapStyle, get flapStyle() { return flapStyle; }, get flap() { return flap; },
    setView(v) { setView(v === 'flaps' && flapStyle === 'lever' ? 'lever' : v); }, get view() { return viewName; },
    /** Put the camera at pos looking at look (world meters). */
    setCamera(pos, look) { setView(null, { pos, look }); },
    views: VIEWS,
    /** What is shown now: wheel state, the parts, the airplane (degrees, rpm), the captions. */
    info() {
      const st = yoke.state, v = plane.view, eng = engine.state, fs = flap.state, ps = pedals.state;
      const captions = {
        yoke: explainControls(st),
        throttle: explainPlunger('throttle', eng.throttle), prop: explainPlunger('prop', eng.prop),
        mixture: explainPlunger('mixture', eng.mixture), carbHeat: explainPlunger('carbHeat', eng.carbHeat),
        flaps: explainFlaps(fs), trim: explainTrim(trim.value), pedals: explainPedals(ps),
      };
      return {
        ...st, source, animating, controls: pedals.controls(yoke.controls()), surfaceDeg: { ...v.surfaceDeg }, directions: surfaceDirections(st),
        caption: captions[lastPart] ?? captions.yoke, captions, lastPart, travelCm: st.travel * 100,
        engine: { ...eng, rpm: engine.rpm() }, flaps: { ...fs }, flapStyle, trim: trim.value, pedals: { ...ps },
        needle: { flapDeg: v.flapDeg, tabDeg: v.tabDeg, rudderDeg: v.surfaceDeg.rudder, rpm: v.rpm, propDisc: v.propDisc },
        partAnimating: Object.fromEntries(PARTS.map((p) => [p, api.partAnimating(p)])), partSource: { ...partSource, yoke: source },
      };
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
export const createConsoleView = createYokeView;
