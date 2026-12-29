// The modular 3D cockpit parts (0.4.0): plungers, engine controls, flap switch and lever, trim wheel, rudder pedals.
// Pure state math (signs, ranges, detents, captions, Animate loops) and numeric checks on the real meshes (sizes,
// travel, nothing crossing its panel / floor / firewall over the full travel, levels, labels), built with the demo's
// vendored three.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from '../demo/vendor/three.module.min.js';
import { rasterLabel, textUnits, GLYPHS } from '../src/three/label-font.js';
import { PLUNGER, PLUNGER_KINDS, PLUNGER_KIND_NAMES, ENGINE_ORDER, ENGINE, plungerState, plungerOut, engineRpm, explainPlunger, plungerSequenceAt, PLUNGER_SEQUENCE_LENGTH } from '../src/three/plunger-state.js';
import { buildPlunger, PLUNGER_LEVELS } from '../src/three/plunger.js';
import { buildEngineControls } from '../src/three/engine-controls.js';
import { FLAP, flapState, stepFlaps, nearestDetent, nextDetent, switchTiltFor, leverAngleFor, indicatorOffsetFor, explainFlaps, flapSequenceTarget, FLAP_SEQUENCE_LENGTH } from '../src/three/flap-state.js';
import { buildFlapControl } from '../src/three/flap-control.js';
import { TRIM, trimState, trimTabDirection, explainTrim, trimSequenceAt, TRIM_SEQUENCE_LENGTH } from '../src/three/trim-state.js';
import { buildTrimWheel, TRIM_AXLE_Y } from '../src/three/trim-wheel.js';
import { PEDALS, pedalState, rudderControls, explainPedals, pedalSequenceAt, PEDAL_SEQUENCE_LENGTH } from '../src/three/pedal-state.js';
import { buildRudderPedals } from '../src/three/rudder-pedals.js';
import { surfaceControls } from '../src/three/yoke-state.js';

const V = () => new THREE.Vector3();
const wp = (o) => o.getWorldPosition(V());
const worldVerts = (obj, out = []) => {
  obj.updateWorldMatrix(true, true);
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position, v = V();
    for (let i = 0; i < p.count; i++) out.push(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).clone());
  });
  return out;
};
const meshesOf = (root, pred = () => true) => { const out = []; root.traverse((o) => { if (o.isMesh && pred(o.name)) out.push(o); }); return out; };
const boxOf = (list) => { const b = new THREE.Box3(); for (const m of list) { m.updateWorldMatrix(true, false); b.expandByObject(m); } return b; };
const range = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * (i / n));

// ------------------------------------------------------------------ labels
test('labels: every glyph rasterizes, ink only inside the strokes, legible capital height on each placard', () => {
  for (const ch of Object.keys(GLYPHS)) { const r = rasterLabel(ch === ' ' ? 'A A' : ch, { px: 24 }); assert.ok(r.alpha.some((a) => a > 0.9), ch); }
  const L = rasterLabel('MIXTURE', { px: 48 });
  let ink = 0; for (const a of L.alpha) ink += a;
  const frac = ink / L.alpha.length;
  assert.ok(frac > 0.05 && frac < 0.3, `ink ${frac.toFixed(3)}`);
  assert.ok(textUnits('THROTTLE') > textUnits('PROP'));
  assert.throws(() => rasterLabel('m'), /no glyph/);         // capitals only, as engraved placards are
  // the placards on the parts: real text, capitals 3-5 mm, each wider than tall
  const parts = [buildPlunger(THREE, { kind: 'throttle' }), buildPlunger(THREE, { kind: 'mixture' }), buildFlapControl(THREE), buildTrimWheel(THREE)];
  const texts = [];
  for (const p of parts) p.group.traverse((o) => { if (o.userData.label) { texts.push(o.userData.label); const b = new THREE.Box3().setFromObject(o); assert.ok(b.max.y - b.min.y >= 0.0035 || b.max.z - b.min.z >= 0.0035, o.userData.label); } });
  for (const t of ['THROTTLE', 'MIXTURE', 'FLAPS', 'UP', 'DN', '0', '10', '20', '30', 'TRIM', 'NOSE DN', 'NOSE UP']) assert.ok(texts.includes(t), `placard ${t}`);
  for (const p of parts) p.dispose();
});

// ------------------------------------------------------------------ plungers
test('plunger state: 1 = in (full / high / rich / cold), 0 = out, clamped; out distance in meters', () => {
  assert.deepEqual(ENGINE_ORDER, ['throttle', 'prop', 'mixture']);           // 14 CFR 23.777(d)
  assert.equal(plungerOut('throttle', 1), 0);
  assert.equal(plungerOut('throttle', 0), PLUNGER_KINDS.throttle.travel);
  assert.equal(plungerOut('mixture', 2), 0);
  assert.equal(plungerState('prop', -1).value, 0);
  assert.equal(plungerState('mixture', Number.NaN).value, 0);
  assert.equal(plungerState('throttle').value, 0);          // default: idle
  assert.equal(plungerState('mixture').value, 1);           // default: full rich
  assert.equal(plungerState('carbHeat').value, 1);          // default: cold
  assert.equal(plungerState('throttle', 1).word, 'full throttle');
  assert.equal(plungerState('mixture', 0).word, 'idle cutoff');
  assert.throws(() => plungerState('choke', 1), /unknown plunger kind/);
  // each kind is told apart by shape AND color
  const shapes = new Set(PLUNGER_KIND_NAMES.map((k) => PLUNGER_KINDS[k].shape)), colors = new Set(PLUNGER_KIND_NAMES.map((k) => PLUNGER_KINDS[k].color));
  assert.equal(shapes.size, 4); assert.equal(colors.size, 4);
  assert.deepEqual(['throttle', 'prop', 'mixture'].map((k) => PLUNGER_KINDS[k].colorName), ['black', 'blue', 'red']);
  // the throttle is the most prominent knob (23.777(d): power levers easily told apart); carb heat is the smallest
  assert.ok(PLUNGER_KINDS.throttle.diameter > PLUNGER_KINDS.prop.diameter && PLUNGER_KINDS.carbHeat.diameter < PLUNGER_KINDS.mixture.diameter);
});

test('engine rpm and captions: throttle in = more rpm, mixture out = cutoff, carb heat drops rpm, prop governor caps it', () => {
  assert.ok(engineRpm({ throttle: 1 }) > engineRpm({ throttle: 0.5 }) && engineRpm({ throttle: 0.5 }) > engineRpm({ throttle: 0 }));
  assert.equal(engineRpm({ throttle: 0 }), ENGINE.idleRpm);
  assert.equal(engineRpm({ throttle: 1, mixture: 0 }), 0);
  assert.ok(engineRpm({ throttle: 1, carbHeat: 0 }) < engineRpm({ throttle: 1, carbHeat: 1 }));
  assert.ok(engineRpm({ throttle: 1, prop: 0 }) <= ENGINE.governorLow);
  assert.equal(engineRpm({ throttle: 1, prop: 1 }), ENGINE.governorHigh);
  assert.equal(engineRpm({ throttle: 1, hasProp: false }), ENGINE.fullStaticRpm);
  assert.match(explainPlunger('throttle', 1), /^Throttle in: full power/);
  assert.match(explainPlunger('throttle', 0), /^Throttle out: idle/);
  assert.match(explainPlunger('prop', 1), /high rpm/);
  assert.match(explainPlunger('prop', 0), /low rpm/);
  assert.match(explainPlunger('mixture', 1), /full rich/);
  assert.match(explainPlunger('mixture', 0), /idle cutoff.*engine stops/);
  assert.match(explainPlunger('mixture', 0.5), /leaned/);
  assert.match(explainPlunger('carbHeat', 1), /cold/);
  assert.match(explainPlunger('carbHeat', 0), /hot air.*rpm drops/);
  for (const k of PLUNGER_KIND_NAMES) for (const v of [0, 0.4, 1]) assert.ok(!explainPlunger(k, v).includes('\n') && explainPlunger(k, v).length < 110, `${k} ${v}: one line`);
  // Animate: from the usual setting to the other end and back, looping
  for (const k of PLUNGER_KIND_NAMES) {
    const vals = range(0, PLUNGER_SEQUENCE_LENGTH, 120).map((t) => plungerSequenceAt(k, t).value);
    assert.ok(Math.max(...vals) > 0.999 && Math.min(...vals) < 0.001, k);
    assert.equal(plungerSequenceAt(k, PLUNGER_SEQUENCE_LENGTH + 0.1).loop, 1);
  }
});

test('plunger meshes: knob sizes, travel measured at the knob, nothing but the shaft reaches the bushing, over full travel', () => {
  for (const kind of PLUNGER_KIND_NAMES) {
    const p = buildPlunger(THREE, { kind }), K = PLUNGER_KINDS[kind];
    for (const lv of PLUNGER_LEVELS) {
      p.setLevel(lv);
      const L = p.levels[lv], knob = boxOf(meshesOf(L.slide, (n) => n === 'knob'));
      const across = knob.max.x - knob.min.x;
      assert.ok(Math.abs(across - K.diameter) < 0.0015, `${kind} ${lv}: knob ${(across * 100).toFixed(2)} cm vs ${K.diameter * 100}`);
      let minFront = Infinity, maxShaftR = 0, shaftEnd = -Infinity;
      for (const v of range(0, 1, 20)) {
        p.set(v);
        const parts = meshesOf(L.slide, (n) => n !== 'shaft');
        for (const m of parts) for (const w of worldVerts(m)) minFront = Math.min(minFront, w.z);
        const sh = worldVerts(meshesOf(L.slide, (n) => n === 'shaft')[0]);
        for (const w of sh) if (w.z < PLUNGER.bushingDepth + 0.001) maxShaftR = Math.max(maxShaftR, Math.hypot(w.x, w.y));
        shaftEnd = Math.max(shaftEnd, Math.min(...sh.map((w) => w.z)));
      }
      assert.ok(minFront >= PLUNGER.bushingDepth + 0.003, `${kind} ${lv}: knob/collar ${((minFront - PLUNGER.bushingDepth) * 1000).toFixed(1)} mm off the bushing`);
      assert.ok(maxShaftR < PLUNGER.holeRadius - 0.0005, `${kind} ${lv}: shaft clear of the bore`);
      assert.ok(shaftEnd <= -0.02, `${kind} ${lv}: the shaft stays at least 2 cm into the panel at full out`);
    }
    // travel at the knob face: in -> out = the kind's stroke, toward the pilot
    p.set(1); const zin = wp(p.anchors.knob).z; p.set(0); const zout = wp(p.anchors.knob).z;
    assert.ok(Math.abs(zout - zin - K.travel) < 1e-9, `${kind}: travel ${(zout - zin) * 100} cm`);
    // the placard sits above the knob, clear of it
    const lb = new THREE.Box3().setFromObject(p.label.mesh);
    assert.ok(lb.min.y > K.diameter / 2, `${kind}: placard above the knob`);
    p.dispose();
  }
});

test('engine controls: throttle, prop, mixture left to right, carb heat left of the throttle, spacing clears the knobs', () => {
  const e = buildEngineControls(THREE, { carbHeat: true });
  assert.deepEqual(e.order, ['carbHeat', 'throttle', 'prop', 'mixture']);
  const xs = e.order.map((k) => wp(e.parts[k].anchors.knob).x);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1], 'left to right');
  assert.equal(xs[1], 0);                                    // the throttle's shaft is the group's origin
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] - (PLUNGER_KINDS[e.order[i]].diameter + PLUNGER_KINDS[e.order[i - 1]].diameter) / 2 > 0.025, 'room for fingers between knobs');
  e.set({ throttle: 1, mixture: 0 }); assert.equal(e.rpm(), 0);
  e.set({ mixture: 1 }); assert.equal(e.rpm(), ENGINE.governorHigh);
  const noProp = buildEngineControls(THREE, { prop: false });
  assert.deepEqual(noProp.order, ['throttle', 'mixture']); noProp.set({ throttle: 1 }); assert.equal(noProp.rpm(), ENGINE.fullStaticRpm);
  e.dispose(); noProp.dispose();
});

// ------------------------------------------------------------------ flaps
test('flap state: detents 0/10/20/30, switch UP = tab up, indicator top = 0, preselect runs the motor and centers', () => {
  assert.deepEqual([...FLAP.positions], [0, 10, 20, 30]);
  assert.equal(nearestDetent(14), 10); assert.equal(nearestDetent(16), 20); assert.equal(nearestDetent(99), 30);
  assert.equal(nextDetent(0, 1), 10); assert.equal(nextDetent(20, -1), 10); assert.equal(nextDetent(30, 1), 30); assert.equal(nextDetent(0, -1), 0); assert.equal(nextDetent(12, -1), 10);
  assert.ok(switchTiltFor(-1) > 0 && switchTiltFor(1) < 0 && switchTiltFor(0) === 0);   // 23.779: up for flaps up
  assert.equal(leverAngleFor(30), 40); assert.equal(leverAngleFor(-5), 0);
  assert.ok(indicatorOffsetFor(0) > 0 && indicatorOffsetFor(30) < 0 && Math.abs(indicatorOffsetFor(0) - indicatorOffsetFor(30) - FLAP.indicatorLength) < 1e-12);
  // preselect 20: the switch goes DOWN, the motor takes 20 / 3.75 s, then the switch centers (hold)
  let s = flapState({ target: 20 }), t = 0, sawDown = false;
  while (s.target != null && t < 30) { s = stepFlaps(s, 0.05); t += 0.05; if (s.command > 0) sawDown = true; }
  assert.ok(sawDown && s.deg === 20 && s.command === 0 && s.atNotch, JSON.stringify(s));
  assert.ok(Math.abs(t - 20 / FLAP.motorDegPerSec) < 0.06, `took ${t.toFixed(2)} s`);
  // held UP with no target: runs until the stop, then stays at 0
  s = flapState({ deg: 10, command: -1 }); for (let i = 0; i < 100; i++) s = stepFlaps(s, 0.05);
  assert.equal(s.deg, 0);
  // released between marks: holds there
  s = flapState({ deg: 0, command: 1 }); for (let i = 0; i < 20; i++) s = stepFlaps(s, 0.05); s = flapState({ ...s, command: 0 }); const held = s.deg; s = stepFlaps(s, 1);
  assert.equal(s.deg, held); assert.match(explainFlaps(s), /hold between the marks/);
  // lever: always ends in a detent
  s = flapState({ style: 'lever', deg: 0, target: 17 }); for (let i = 0; i < 40; i++) s = stepFlaps(s, 0.05);
  assert.equal(s.deg, 20); assert.equal(s.command, 0);
  // captions
  assert.match(explainFlaps({ deg: 0 }), /^Flaps up \(0°\)/);
  assert.match(explainFlaps({ deg: 30 }), /^Flaps 30° \(full\)/);
  assert.match(explainFlaps({ deg: 5, command: 1 }), /^Flap switch DOWN/);
  assert.match(explainFlaps({ deg: 5, command: -1 }), /^Flap switch UP/);
  assert.match(explainFlaps({ style: 'lever', deg: 5, target: 10 }), /^Flap lever moving to 10°/);
  // Animate: down a notch at a time, then up; each notch reached before the next is asked for
  const seen = []; let st = flapState({}); for (let tt = 0; tt < FLAP_SEQUENCE_LENGTH; tt += 0.05) { const want = flapSequenceTarget(tt).target; if (want !== (st.target ?? st.deg)) { assert.ok(st.target == null, `notch ${want} asked before ${st.target} reached`); st = flapState({ ...st, target: want, command: 0 }); } st = stepFlaps(st, 0.05); if (st.atNotch && st.target == null && seen[seen.length - 1] !== st.deg) seen.push(st.deg); }
  assert.deepEqual(seen, [0, 10, 20, 30, 0]);
});

test('flap switch meshes: the stem stays in its slot, the tab clears the bezel, UP tips the tab up, the pointer reads', () => {
  const f = buildFlapControl(THREE, { style: 'switch' });
  for (const lv of ['high', 'medium', 'low']) {
    f.setLevel(lv);
    const L = f.levels[lv];
    for (const c of [-1, 0, 1]) {
      f.command(c);
      for (const w of worldVerts(L.tab)) {
        if (w.z < FLAP.bezelDepth + 0.0005) {
          assert.ok(Math.abs(w.x) < FLAP.slotWidth / 2 - 0.0006 - 0.0003 && Math.abs(w.y) < FLAP.slotLength / 2 - 0.0006 - 0.0003, `${lv} command ${c}: stem at (${w.x.toFixed(4)}, ${w.y.toFixed(4)}, ${w.z.toFixed(4)}) outside the slot`);
        }
      }
      const tab = worldVerts(meshesOf(L.tab, (n) => n === 'tab')[0]);
      assert.ok(Math.min(...tab.map((w) => w.z)) > FLAP.bezelDepth + 0.003, `${lv} ${c}: the tab clears the bezel`);
    }
  }
  const tabBox = boxOf(meshesOf(f.levels.high.tab, (n) => n === 'tab'));
  assert.ok(Math.abs(tabBox.max.x - tabBox.min.x - FLAP.tabSpan) < 0.002, 'tab span');
  f.command(-1); const up = wp(f.anchors.tab).y; f.command(1); const down = wp(f.anchors.tab).y; f.command(0); const mid = wp(f.anchors.tab).y;
  assert.ok(up > mid + 0.005 && down < mid - 0.005, `UP ${up.toFixed(4)}, center ${mid.toFixed(4)}, DOWN ${down.toFixed(4)}`);
  f.set({ deg: 0 }); const p0 = wp(f.anchors.indicator).y; f.set({ deg: 30 }); const p30 = wp(f.anchors.indicator).y;
  assert.ok(Math.abs(p0 - p30 - FLAP.indicatorLength) < 1e-9 && p0 > p30, 'pointer: 0 at the top, 30 at the bottom');
  // the pointer lines up with the engraved numbers
  for (const d of FLAP.positions) { f.set({ deg: d }); assert.ok(Math.abs(wp(f.anchors.indicator).y - f.labels[`deg${d}`].mesh.position.y) < 1e-9, `${d}`); }
  f.setTarget(10); for (let i = 0; i < 200; i++) f.step(0.05); assert.equal(f.deg, 10); assert.equal(f.flaps(), 1 / 3);
  f.dispose();
});

test('flap lever meshes: 40 degrees of swing, pulled up for flaps, never touches the floor cover', () => {
  const f = buildFlapControl(THREE, { style: 'lever' });
  let minY = Infinity;
  for (const lv of ['high', 'medium', 'low']) {
    f.setLevel(lv);
    for (const d of range(0, 30, 30)) { f.set({ deg: d }); for (const w of worldVerts(f.levels[lv].lever)) minY = Math.min(minY, w.y); }
  }
  assert.ok(minY > FLAP.coverThickness + 0.003, `lowest lever point ${(minY * 1000).toFixed(1)} mm above the floor`);
  f.set({ deg: 0 }); const g0 = wp(f.anchors.grip); f.set({ deg: 30 }); const g30 = wp(f.anchors.grip);
  const pivot = new THREE.Vector3(0, FLAP.coverThickness + FLAP.pivotHeight, 0);
  const ang = (g) => Math.atan2(g.y - pivot.y, g.z - pivot.z) * 180 / Math.PI;
  assert.ok(Math.abs(ang(g30) - ang(g0) - 40) < 1e-6 && g30.y > g0.y, `swing ${(ang(g30) - ang(g0)).toFixed(2)} deg`);
  const len = Math.hypot(wp(f.anchors.button).z - pivot.z, wp(f.anchors.button).y - pivot.y);
  assert.ok(len > 0.28 && len < 0.4, `lever ${len.toFixed(3)} m`);
  f.dispose();
});

// ------------------------------------------------------------------ trim
test('trim state: + = nose up, wheel top rolls aft, pointer aft, tab trailing edge DOWN', () => {
  const s = trimState(0.5);
  assert.ok(s.wheelAngle > 0 && s.indicator > 0 && s.tab === 'down' && s.tabDownDeg > 0);
  assert.equal(trimTabDirection(-1), 'up'); assert.equal(trimTabDirection(0), 'neutral');
  assert.equal(trimState(3).trim, 1); assert.equal(trimState(Number.NaN).trim, 0);
  assert.match(explainTrim(0.4), /^Nose-up trim 40 %: the tab goes down/);
  assert.match(explainTrim(-1), /^Nose-down trim 100 %: the tab goes up/);
  assert.match(explainTrim(0), /^Trim neutral/);
  const vals = range(0, TRIM_SEQUENCE_LENGTH, 200).map((t) => trimSequenceAt(t).trim);
  assert.ok(Math.max(...vals) > 0.999 && Math.min(...vals) < -0.999);
  assert.equal(trimSequenceAt(TRIM_SEQUENCE_LENGTH + 1).loop, 1);
});

test('trim wheel meshes: 22 cm wheel, exposure, stays inside its slot over the full travel, signs measured', () => {
  const t = buildTrimWheel(THREE);
  const wheelBox = boxOf(meshesOf(t.levels.high.wheel, (n) => n === 'wheel'));
  assert.ok(Math.abs(wheelBox.max.z - wheelBox.min.z - TRIM.wheelDiameter - 2 * TRIM.ridgeHeight) < 0.002, `wheel ${(wheelBox.max.z - wheelBox.min.z).toFixed(4)} m`);
  assert.ok(Math.abs(wheelBox.max.x - wheelBox.min.x - TRIM.wheelWidth) < 0.0005, 'wheel width');
  assert.ok(Math.abs(wheelBox.max.y - TRIM.exposure) < 0.001, `stands ${(wheelBox.max.y * 1000).toFixed(1)} mm above the cover`);
  for (const lv of ['high', 'medium', 'low']) {
    t.setLevel(lv);
    let worst = Infinity;
    for (const v of range(-1, 1, 24)) {
      t.set(v);
      for (const w of worldVerts(t.levels[lv].wheel)) if (w.y > -TRIM.coverThickness - 0.0005) worst = Math.min(worst, TRIM.slotWidth / 2 - 0.001 - Math.abs(w.x), TRIM.slotLength / 2 - 0.001 - Math.abs(w.z));
    }
    assert.ok(worst > 0.0005, `${lv}: the wheel clears the slot edges by ${(worst * 1000).toFixed(2)} mm`);
  }
  assert.ok(TRIM_AXLE_Y < 0);
  t.set(0); const z0 = wp(t.anchors.wheelTop).z, i0 = wp(t.anchors.indicator).z;
  t.set(0.1); assert.ok(wp(t.anchors.wheelTop).z > z0, 'nose-up trim rolls the top aft');
  t.set(1); assert.ok(Math.abs(wp(t.anchors.indicator).z - i0 - TRIM.indicatorTravel) < 1e-9, 'pointer aft for nose up');
  t.set(-1); assert.ok(wp(t.anchors.indicator).z < i0, 'pointer forward for nose down');
  // NOSE DN is at the forward end, NOSE UP aft; the pointer never runs past them
  assert.ok(t.labels.noseDown.mesh.position.z < -TRIM.indicatorTravel && t.labels.noseUp.mesh.position.z > TRIM.indicatorTravel);
  t.dispose();
});

// ------------------------------------------------------------------ pedals
test('pedal state: right pedal forward = nose right; linked pedals; brakes 0..1; controls add the rudder to the yoke shape', () => {
  const s = pedalState(1, 0, 0);
  assert.ok(s.rightForward > 0 && s.leftForward < 0 && s.rudder === 'right');
  assert.equal(s.rightForward, -s.leftForward);
  assert.equal(pedalState(-2).yaw, -1); assert.equal(pedalState(0, 5, -1).brakeLeft, 1); assert.equal(pedalState(0, 5, -1).brakeRight, 0);
  assert.deepEqual(rudderControls(-0.5, surfaceControls({ pitch: 0.3, roll: 0.2 })), { elevator: 0.3, aileron: 0.2, rudder: -0.5 });
  assert.deepEqual(rudderControls(0.25), { elevator: 0, aileron: 0, rudder: 0.25 });
  assert.match(explainPedals({ yaw: -1 }), /^Left pedal forward: the rudder swings left and the nose yaws left/);
  assert.match(explainPedals({ yaw: 1 }), /^Right pedal forward: the rudder swings right/);
  assert.match(explainPedals({ brakeLeft: 0.6 }), /^Left toe brake 60 %: the left main wheel brakes/);
  assert.match(explainPedals({ brakeLeft: 1, brakeRight: 1 }), /^Both toe brakes/);
  assert.match(explainPedals({}), /^Pedals even/);
  const seen = new Set();
  for (const t of range(0, PEDAL_SEQUENCE_LENGTH, 400)) { const q = pedalSequenceAt(t); if (q.yaw < -0.99) seen.add('left'); if (q.yaw > 0.99) seen.add('right'); if (q.brakeLeft > 0.99 && q.brakeRight < 0.01) seen.add('brakeL'); if (q.brakeRight > 0.99 && q.brakeLeft < 0.01) seen.add('brakeR'); if (q.brakeLeft > 0.99 && q.brakeRight > 0.99) seen.add('both'); }
  assert.deepEqual([...seen].sort(), ['both', 'brakeL', 'brakeR', 'left', 'right']);
});

test('pedal meshes: size, spacing, 8 cm travel each way at the face, toe brakes tip the top forward, clear of floor and firewall', () => {
  const p = buildRudderPedals(THREE);
  const pl = boxOf(meshesOf(p.levels.high.leftFace, (n) => n === 'pedal-left'));
  p.set({ yaw: 0 });
  assert.ok(Math.abs(pl.max.x - pl.min.x - PEDALS.pedalWidth) < 0.001, `pedal width ${(pl.max.x - pl.min.x).toFixed(4)}`);
  const L0 = wp(p.anchors.pedalLeft), R0 = wp(p.anchors.pedalRight);
  assert.ok(Math.abs(R0.x - L0.x - PEDALS.spacing) < 1e-9);
  p.set({ yaw: -1 }); let L = wp(p.anchors.pedalLeft), R = wp(p.anchors.pedalRight);
  assert.ok(Math.abs(L0.z - L.z - PEDALS.travel) < 1e-6 && Math.abs(R.z - R0.z - PEDALS.travel) < 1e-6, `left rudder: left ${((L0.z - L.z) * 100).toFixed(2)} cm forward, right ${((R.z - R0.z) * 100).toFixed(2)} cm aft`);
  p.set({ yaw: 1 }); L = wp(p.anchors.pedalLeft); R = wp(p.anchors.pedalRight);
  assert.ok(R.z < R0.z - 0.079 && L.z > L0.z + 0.079, 'right rudder: right pedal forward');
  p.set({ yaw: 0, brakeLeft: 0 }); const t0 = wp(p.anchors.toeLeft), tr0 = wp(p.anchors.toeRight);
  p.set({ brakeLeft: 1 }); const t1 = wp(p.anchors.toeLeft);
  assert.ok(t0.z - t1.z > 0.02, `left toe ${((t0.z - t1.z) * 100).toFixed(1)} cm forward`);
  assert.ok(wp(p.anchors.toeRight).distanceTo(tr0) < 1e-9, 'the right pedal does not move with the left brake');
  let minY = Infinity, minZ = Infinity;
  for (const lv of ['high', 'medium', 'low']) {
    p.setLevel(lv);
    for (const y of range(-1, 1, 10)) for (const [bl, br] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      p.set({ yaw: y, brakeLeft: bl, brakeRight: br });
      for (const g of p.levels[lv].groups) for (const w of worldVerts(g)) { minY = Math.min(minY, w.y); minZ = Math.min(minZ, w.z); }
    }
  }
  assert.ok(minY > 0.05, `lowest point ${(minY * 100).toFixed(1)} cm above the floor`);
  assert.ok(minZ >= -1e-6, `nothing behind the firewall (${(minZ * 1000).toFixed(4)} mm)`);
  // moving parts stay off the firewall by 1 cm
  let movingZ = Infinity;
  for (const y of [-1, 1]) for (const b of [0, 1]) { p.set({ yaw: y, brakeLeft: b, brakeRight: b }); for (const k of ['leftArm', 'rightArm']) for (const w of worldVerts(p.levels.low[k])) movingZ = Math.min(movingZ, w.z); }
  assert.ok(movingZ > 0.01, `pedals stay ${(movingZ * 100).toFixed(1)} cm off the firewall`);
  assert.deepEqual(p.controls({ elevator: 1, aileron: -1, rudder: 0 }), { elevator: 1, aileron: -1, rudder: p.state.yaw });
  p.dispose();
});

// ------------------------------------------------------------------ all parts
test('levels: three built levels each, fewer triangles each step, anchors, dispose, THREE required', () => {
  const builders = {
    throttle: () => buildPlunger(THREE, { kind: 'throttle' }), prop: () => buildPlunger(THREE, { kind: 'prop' }), mixture: () => buildPlunger(THREE, { kind: 'mixture' }), carbHeat: () => buildPlunger(THREE, { kind: 'carbHeat' }),
    flapSwitch: () => buildFlapControl(THREE, { style: 'switch' }), flapLever: () => buildFlapControl(THREE, { style: 'lever' }), trim: () => buildTrimWheel(THREE), pedals: () => buildRudderPedals(THREE),
  };
  const report = [];
  for (const [name, make] of Object.entries(builders)) {
    const p = make(), s = p.lodStats();
    report.push(`${name} ${s.high.triangles}/${s.medium.triangles}/${s.low.triangles}`);
    assert.ok(s.high.triangles > s.medium.triangles && s.medium.triangles > s.low.triangles, name);
    assert.ok(s.high.triangles < 20000, name);
    p.setLevel('medium'); assert.equal(p.level, 'medium');
    assert.ok(p.levels.medium.groups.every((g) => g.visible) && p.levels.high.groups.every((g) => !g.visible));
    p.setLevel('auto');
    const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 0, 0.5); assert.equal(p.update(cam), 'high');
    cam.position.set(0, 0, 8); assert.equal(p.update(cam), 'low');
    assert.ok(Object.values(p.anchors).every((a) => a.isObject3D));
    const scene = new THREE.Scene(); scene.add(p.group); p.dispose(); assert.equal(p.group.parent, null);
  }
  console.log(`  triangles high/medium/low: ${report.join(', ')}`);
  for (const f of [buildPlunger, buildEngineControls, buildFlapControl, buildTrimWheel, buildRudderPedals]) assert.throws(() => f(null), /pass the three.js module/);
});

test('three.js stays optional: no src/three file imports three; package exports every part', () => {
  const dir = new URL('../src/three/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  for (const f of files) {
    const code = readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/from\s+['"]three['"]/.test(code), `${f} imports three`);
  }
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const f of files) assert.equal(pkg.exports[`./three/${f.replace(/\.js$/, '')}`], `./src/three/${f}`, f);
});
