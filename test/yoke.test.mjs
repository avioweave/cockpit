// The 3D control wheel: sign conventions and state math (yoke-state.js), and numeric geometry checks on the real
// meshes (yoke.js built with the demo's vendored three.js): size, travel, clearances over the full travel, levels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../demo/vendor/three.module.min.js';
import {
  YOKE, yokeState, travelFor, wheelAngleFor, surfaceControls, surfaceDirections, explainControls, yokeSequenceAt, YOKE_SEQUENCE_LENGTH,
} from '../src/three/yoke-state.js';
import { buildYoke, YOKE_LEVELS } from '../src/three/yoke.js';

test('signs: pull back = elevator up (nose up); roll left = left aileron up, right aileron down', () => {
  assert.deepEqual(surfaceDirections({ pitch: 1 }), { elevator: 'up', aileronLeft: 'neutral', aileronRight: 'neutral' });
  assert.deepEqual(surfaceDirections({ pitch: -1 }).elevator, 'down');
  assert.deepEqual(surfaceDirections({ roll: -1 }), { elevator: 'neutral', aileronLeft: 'up', aileronRight: 'down' });
  assert.deepEqual(surfaceDirections({ roll: 1 }), { elevator: 'neutral', aileronLeft: 'down', aileronRight: 'up' });
  // the Hangar's controls: elevator + = nose up, aileron + = roll right
  assert.deepEqual(surfaceControls({ pitch: 0.5, roll: -0.25 }), { elevator: 0.5, aileron: -0.25, rudder: 0 });
  assert.equal(surfaceControls({ yaw: 2 }).rudder, 1);           // pedals later: same shape, clamped
  assert.match(explainControls({ pitch: 1 }), /^Pulling back raises the elevator: the nose pitches up/);
  assert.match(explainControls({ pitch: -1 }), /^Pushing forward lowers the elevator: the nose pitches down/);
  assert.match(explainControls({ roll: -1 }), /raises the left aileron and lowers the right: the airplane rolls left/);
  assert.match(explainControls({ roll: 1 }), /raises the right aileron and lowers the left: the airplane rolls right/);
  assert.match(explainControls({}), /^Centered/);
});

test('state math: clamping, travel in meters, wheel angle sense', () => {
  assert.equal(travelFor(1), YOKE.travelAft);
  assert.equal(travelFor(-1), -YOKE.travelForward);
  assert.equal(travelFor(0), 0);
  assert.equal(travelFor(5), YOKE.travelAft);                      // clamped
  assert.equal(travelFor(Number.NaN), 0);
  // roll right = clockwise for the pilot (looking toward -z) = negative about +z
  assert.ok(wheelAngleFor(1) < 0);
  assert.ok(Math.abs(wheelAngleFor(-1) - Math.PI / 2) < 1e-12);
  const s = yokeState(0.5, -2);
  assert.equal(s.pitch, 0.5); assert.equal(s.roll, -1); assert.equal(s.rollDeg, -90);
  assert.ok(Math.abs(s.travel - 0.045) < 1e-12);
});

test('Animate loop: pull back, center, push forward, center, roll left, center, roll right, center, then repeats', () => {
  const seen = [];
  const mark = (s) => {
    const k = s.pitch > 0.99 ? 'back' : s.pitch < -0.99 ? 'forward' : s.roll < -0.99 ? 'left' : s.roll > 0.99 ? 'right' : Math.abs(s.pitch) + Math.abs(s.roll) < 1e-6 ? 'center' : null;
    if (k && seen[seen.length - 1] !== k) seen.push(k);
  };
  for (let t = 0; t <= YOKE_SEQUENCE_LENGTH; t += 0.05) mark(yokeSequenceAt(t));
  assert.deepEqual(seen, ['center', 'back', 'center', 'forward', 'center', 'left', 'center', 'right', 'center']);
  assert.deepEqual(yokeSequenceAt(2).pitch, yokeSequenceAt(2 + YOKE_SEQUENCE_LENGTH).pitch);
  assert.equal(yokeSequenceAt(YOKE_SEQUENCE_LENGTH + 1).loop, 1);
  // never both axes at once, and always within -1 .. 1
  for (let t = 0; t < YOKE_SEQUENCE_LENGTH; t += 0.1) { const s = yokeSequenceAt(t); assert.ok(Math.abs(s.pitch) <= 1 && Math.abs(s.roll) <= 1); assert.ok(s.pitch === 0 || s.roll === 0); }
});

// ---- geometry, measured on the meshes
const worldVerts = (obj, out = []) => {
  obj.updateWorldMatrix(true, true);
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) out.push(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).clone());
  });
  return out;
};
const meshes = (level, pred) => { const out = []; level.traverse((o) => { if (o.isMesh && pred(o.name)) out.push(o); }); return out; };

test('size: 35-40 cm across the grips, 3 cm column, grips taller than the hub', () => {
  const y = buildYoke(THREE, {});
  for (const k of YOKE_LEVELS) {
    const box = new THREE.Box3();
    for (const m of meshes(y.levels[k].wheel, (n) => n.startsWith('grip-'))) box.expandByObject(m);
    const width = box.max.x - box.min.x;
    assert.ok(width >= 0.35 && width <= 0.40, `${k}: ${width.toFixed(3)} m across the grips`);
    assert.ok(Math.abs(width - YOKE.wheelWidth) < 0.005, `${k}: width ${width.toFixed(4)} vs YOKE.wheelWidth`);
    assert.ok(box.max.y - YOKE.hubHeight / 2 > 0.07, `${k}: grips rise above the hub`);
    const col = new THREE.Box3().setFromObject(y.levels[k].wheel.getObjectByName('column'));
    assert.ok(Math.abs(col.max.x - col.min.x - 0.032) < 0.0005, `${k}: column ${((col.max.x - col.min.x) * 100).toFixed(2)} cm`);
  }
  y.dispose();
});

test('travel: 16 cm fore and aft, a quarter turn each way, measured from the hub and the grips', () => {
  const y = buildYoke(THREE, {});
  const hubZ = () => y.anchors.hub.getWorldPosition(new THREE.Vector3()).z;
  y.set({ pitch: 0, roll: 0 }); const z0 = hubZ();
  y.setPitch(1); const back = hubZ() - z0;
  y.setPitch(-1); const fwd = z0 - hubZ();
  assert.ok(Math.abs(back - 0.09) < 1e-9 && Math.abs(fwd - 0.07) < 1e-9, `back ${back}, forward ${fwd}`);
  assert.ok(back + fwd >= 0.15 && back + fwd <= 0.18);
  y.set({ pitch: 0, roll: -1 });            // turned left: the left grip goes down, the right grip up
  const L = y.anchors.gripLeft.getWorldPosition(new THREE.Vector3()), R = y.anchors.gripRight.getWorldPosition(new THREE.Vector3());
  assert.ok(L.y < -0.15 && R.y > 0.15, `left grip ${L.y.toFixed(3)}, right grip ${R.y.toFixed(3)}`);
  const ang = Math.atan2(R.y - L.y, R.x - L.x) * 180 / Math.PI;
  assert.ok(Math.abs(ang - 90) < 0.01, `turned ${ang.toFixed(2)} deg`);
  y.set({ roll: 1 }); assert.ok(y.anchors.gripRight.getWorldPosition(new THREE.Vector3()).y < -0.15);
  assert.equal(y.state.rollDeg, 90);
  y.dispose();
});

test('clearance: the column never touches the collar or boot, and nothing on the wheel reaches the panel, over full travel', () => {
  const y = buildYoke(THREE, {});
  const colR = YOKE.columnDiameter / 2;
  let minRadial = Infinity, minAxial = Infinity, maxColRadial = 0, maxColEnd = -Infinity;
  for (const k of YOKE_LEVELS) {
    y.setLevel(k);
    const L = y.levels[k];
    // the boot and collar stay put: their smallest radius around the column axis (within the collar's depth)
    for (const v of worldVerts(L.fixed)) if (v.z < YOKE.collarDepth + 0.002) minRadial = Math.min(minRadial, Math.hypot(v.x, v.y));
    for (let p = -1; p <= 1.0001; p += 0.05) for (const r of [-1, -0.5, 0, 0.5, 1]) {
      y.set({ pitch: p, roll: r });
      const col = []; for (const m of meshes(L.wheel, (n) => n === 'column')) worldVerts(m, col);
      for (const v of col) { maxColRadial = Math.max(maxColRadial, Math.hypot(v.x, v.y)); }
      maxColEnd = Math.max(maxColEnd, Math.min(...col.map((v) => v.z)));
      const rest = []; for (const m of meshes(L.wheel, (n) => n !== 'column')) worldVerts(m, rest);
      minAxial = Math.min(minAxial, Math.min(...rest.map((v) => v.z)) - (YOKE.collarDepth + 0.002));
    }
  }
  const radialMm = (minRadial - maxColRadial) * 1000;
  console.log(`  column clearance in the boot: ${radialMm.toFixed(2)} mm; hub/grips to the collar face at full forward: ${(minAxial * 100).toFixed(1)} cm; column end ${(-maxColEnd * 100).toFixed(1)} cm behind the panel at full back`);
  assert.ok(maxColRadial <= colR + 1e-6, 'the column stays on its axis');
  assert.ok(radialMm >= 0.4, `the column clears the boot lip by ${radialMm.toFixed(2)} mm`);
  assert.ok(minAxial >= 0.10, `the wheel stays ${minAxial.toFixed(3)} m clear of the collar face`);
  assert.ok(maxColEnd <= -0.05, 'the column always reaches at least 5 cm behind the panel face');
  y.dispose();
});

test('levels: three built levels, fewer triangles each, same materials; anchors and dispose', () => {
  const y = buildYoke(THREE, { level: 'medium' });
  const s = y.lodStats();
  console.log(`  triangles: high ${s.high.triangles}, medium ${s.medium.triangles}, low ${s.low.triangles}`);
  assert.ok(s.high.triangles > s.medium.triangles && s.medium.triangles > s.low.triangles);
  assert.ok(s.high.triangles < 40000 && s.low.triangles < 2000);
  const mats = (k) => { const set = new Set(); y.levels[k].wheel.traverse((o) => o.isMesh && set.add(o.material.name || o.material.uuid)); y.levels[k].fixed.traverse((o) => o.isMesh && set.add(o.material.uuid)); return set; };
  const lowMats = mats('low');
  for (const m of lowMats) assert.ok(mats('high').has(m), 'low uses only materials the high level uses');
  assert.equal(y.level, 'medium');
  assert.ok(y.levels.medium.wheel.visible && !y.levels.high.wheel.visible);
  for (const a of ['gripLeft', 'gripRight', 'columnBase', 'hub']) assert.ok(y.anchors[a]?.isObject3D, a);
  y.setLevel('auto');
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 0, 0.9); assert.equal(y.update(cam), 'high');
  cam.position.set(0, 0, 6); assert.equal(y.update(cam), 'low');
  const scene = new THREE.Scene(); scene.add(y.group); y.dispose(); assert.equal(y.group.parent, null);
  assert.throws(() => buildYoke(null), /pass the three.js module/);
});

test('three.js stays optional: the yoke takes THREE as an argument, and the dashboard entry points never load it', () => {
  for (const f of ['../src/three/yoke.js', '../src/three/yoke-state.js']) {
    const code = readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/from\s+['"]three['"]/.test(code), `${f} imports three`);
  }
  for (const f of ['../src/index.js', '../src/core.js']) assert.ok(!/three\//.test(readFileSync(new URL(f, import.meta.url), 'utf8')), `${f} pulls in the 3D code`);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.exports['./three/yoke'], './src/three/yoke.js');
  assert.equal(pkg.exports['./three/yoke-state'], './src/three/yoke-state.js');
});
