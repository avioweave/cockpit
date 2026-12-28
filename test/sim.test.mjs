// The demo's pretend flight (demo/sim.js): a full lap, smooth needles, left-turning tendency and rudder trim, gyro
// drift and the compass:  node --test test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlight, PHASE_NAMES, FIELD_ELEVATION } from '../demo/sim.js';
import { headingIndicatorReading, angleDiff } from '../src/nav.js';
import { applyControl } from '../src/index.js';
import { modelStateFor } from '../demo/model-state.js';

const run = (f, seconds, each = () => {}) => { for (let i = 0; i < seconds * 60; i++) { f.step(1 / 60); each(f.state, f); } };

test('pretend flight: one full lap, every phase in order, sensible values, lands on the runway', () => {
  const f = createFlight({ startTime: 0 });
  const seen = [];
  let maxAlt = 0, maxBank = 0, minFuel = 99, touchdown = null, wasAir = false;
  for (let i = 0; i < 60 * 60 * 30 && f.laps < 1; i++) {
    const s = f.step(1 / 60);
    if (seen[seen.length - 1] !== f.phaseName) seen.push(f.phaseName);
    maxAlt = Math.max(maxAlt, s.altitude); maxBank = Math.max(maxBank, Math.abs(s.bank)); minFuel = Math.min(minFuel, s.fuelLeft);
    for (const [k, v] of Object.entries(s)) assert.ok(v === null || Number.isFinite(v), `${k} = ${v}`);
    assert.ok(s.heading >= 0 && s.heading < 360);
    assert.ok(s.airspeed >= 0 && s.airspeed < 130 && Math.abs(s.pitch) < 20 && Math.abs(s.slip) <= 1);
    const air = f.agl > 0;
    if (wasAir && !air && !touchdown) touchdown = { vs: s.verticalSpeed, x: s.posX, y: s.posY };
    wasAir = air;
  }
  assert.equal(f.laps, 1, 'one full lap');
  assert.deepEqual(seen, [...PHASE_NAMES, 'preflight']);
  assert.ok(maxAlt > 2950 && maxAlt < 3100, `max indicated altitude ${maxAlt}`);
  assert.ok(maxBank > 15 && maxBank <= 20.5, `max bank ${maxBank}`);
  assert.ok(minFuel < 24, 'fuel was used');
  assert.ok(touchdown && touchdown.vs > -200, `gentle touchdown ${touchdown?.vs}`);
  assert.ok(Math.abs(touchdown.x) < 0.05 && touchdown.y > 0 && touchdown.y < 0.45, `touchdown on the runway at ${touchdown.x}, ${touchdown.y}`);
});

test('pretend flight is smooth: no needle jumps between frames', () => {
  const f = createFlight({ startTime: 0 });
  let prev = { ...f.state };
  const limits = { airspeed: 1, verticalSpeed: 60, altitude: 5, rpm: 60, pitch: 0.5, bank: 0.5, flaps: 0.5, manifold: 1, egt: 30 };
  for (let i = 0; i < 60 * 60 * 30 && f.laps < 1; i++) {
    const s = { ...f.step(1 / 60) };
    for (const [k, max] of Object.entries(limits)) assert.ok(Math.abs(s[k] - prev[k]) <= max, `${k} jumped ${prev[k]} -> ${s[k]} in ${f.phaseName}`);
    prev = s;
  }
});

test('engine start: master, key to START and back to BOTH, avionics, the gyro card starts off', () => {
  const f = createFlight({ startTime: 0 });
  run(f, 3.5);
  assert.equal(f.state.master, 0, 'parked: master off');
  run(f, 3.5);
  assert.equal(f.state.master, 1);
  assert.equal(f.state.magnetos, 3, 'key sprang back from START to BOTH');
  assert.ok(f.engineRunning);
  run(f, 6);
  assert.equal(f.state.avionics1, 1);
  assert.ok(Math.abs(f.state.dgError) > 15, `the gyro card spun up off the real heading: ${f.state.dgError}`);
  assert.ok(f.state.volts > 27 && f.state.suction > 3.5 && f.state.oilPressure > 30);
});

test('left-turning tendency: the ball goes right in the climb, rudder trim centers it', () => {
  const climbSlip = (trim) => {
    const f = createFlight({ startTime: 0 });
    f.apply({ rudderTrim: trim });
    const slips = [];
    run(f, 200, (s, fl) => { if (fl.phaseName === 'climb' && fl.phaseTime > 20) slips.push(s.slip); });
    return slips.reduce((a, b) => a + b, 0) / slips.length;
  };
  const untrimmed = climbSlip(0), trimmed = climbSlip(0.5);
  assert.ok(untrimmed > 0.3, `ball right without trim: ${untrimmed}`);
  assert.ok(Math.abs(trimmed) < 0.12, `ball near center with right rudder trim: ${trimmed}`);
});

test('the heading indicator drifts, and its align knob brings it back to the compass', () => {
  const f = createFlight({ startTime: 0, driftPerMinute: 1.5 });
  run(f, 20);                                         // engine running, parked: gyro off by its start error
  const before = f.state.dgError;
  run(f, 4);
  assert.ok(f.state.dgError > before, 'drifts while running');
  assert.ok(Math.abs(f.state.dgError - before - 0.1) < 0.01, 'about 1.5 degrees per minute');
  // the pilot turns the align knob until the card matches the compass (sitting still, so no compass errors)
  f.apply({ dgError: f.state.dgError });
  for (let i = 0; i < 200; i++) {
    const off = angleDiff(headingIndicatorReading(f.state), f.state.compassHeading);
    if (Math.abs(off) < 1) break;
    f.apply(applyControl('heading', 'align', f.state, { delta: off > 0 ? -1 : 1, big: Math.abs(off) > 10 }));
  }
  assert.ok(Math.abs(angleDiff(headingIndicatorReading(f.state), f.state.compassHeading)) < 1, 'aligned');
});

test('the compass reads differently with the engine and radios on (deviation card conditions)', () => {
  const f = createFlight({ startTime: 0 });
  run(f, 2.5);
  const off = f.state.compassHeading;                 // engine off, radios off
  run(f, 18);
  const on = f.state.compassHeading;                  // engine running, radios on
  assert.ok(Math.abs(angleDiff(on, off)) > 0.8, `reading moved after start: ${off} -> ${on}`);
  assert.equal(FIELD_ELEVATION, 400);
});

test('elevator trim: the pretend pilot trims until a person takes it, then leaves it alone (also across laps)', () => {
  const f = createFlight({ startTime: 0 });
  assert.equal(f.trimOwner, 'autopilot');
  run(f, 60);                                        // climbing: the pilot trimmed nose up
  assert.ok(f.state.elevatorTrim > 0.15, `pilot trims: ${f.state.elevatorTrim}`);
  f.apply(applyControl('trim', 'elevator', f.state, { delta: -1, big: true }));
  const mine = f.state.elevatorTrim;
  f.setTrimByPerson(true);
  assert.equal(f.trimOwner, 'you');
  run(f, 120);
  assert.equal(f.state.elevatorTrim, mine, 'nobody moved it');
  for (let i = 0; i < 60 * 60 * 30 && f.laps < 1; i++) f.step(1 / 60);
  assert.equal(f.state.elevatorTrim, mine, 'kept through the shutdown and the next lap');
  f.setTrimByPerson(false);
  run(f, 60);
  assert.notEqual(f.state.elevatorTrim, mine, 'given back: the pretend pilot trims again');
});

test('3D model state: each avionics bus and each light follows its own switch, all need the master switch', () => {
  const base = { master: 1, avionics1: 0, avionics2: 0, beacon: 0, navLights: 0, strobe: 0, taxiLight: 0, landingLight: 0, pitotHeat: 0,
    gearNose: 1, gearLeft: 1, gearRight: 1, rpm: 0, flaps: 0, elevatorTrim: 0, fdPitch: 0, pitch: 0, rudderTrim: 0 };
  const m = (o) => modelStateFor({ ...base, ...o });
  assert.deepEqual([m({ avionics1: 1 }).avionicsBus1, m({ avionics1: 1 }).avionicsBus2], [true, false]);
  assert.deepEqual([m({ avionics2: 1 }).avionicsBus1, m({ avionics2: 1 }).avionicsBus2], [false, true]);
  const lights = { beacon: 'beacon', navLights: 'nav', strobe: 'strobe', taxiLight: 'taxi', landingLight: 'landing' };
  for (const [field, light] of Object.entries(lights)) {
    const l = m({ [field]: 1 }).lights;
    assert.deepEqual(Object.keys(l).filter((k) => l[k]), [light], `${field} lights only ${light}`);
  }
  const dark = m({ master: 0, avionics1: 1, avionics2: 1, beacon: 1, navLights: 1, strobe: 1, taxiLight: 1, landingLight: 1, pitotHeat: 1 });
  assert.ok(!dark.avionicsBus1 && !dark.avionicsBus2 && !dark.pitotHeat && !Object.values(dark.lights).some(Boolean), 'master off: nothing powered');
  assert.equal(m({ flaps: 30 }).flaps, 1);
});

test('gear: the pretend pilot raises it in the climb and lowers it on approach, but never fights a person', () => {
  const f = createFlight({ startTime: 0 });
  let sawUp = false;
  for (let i = 0; i < 60 * 60 * 30 && f.phaseName !== 'approach'; i++) { f.step(1 / 60); if (f.state.gearNose === 0) sawUp = true; }
  assert.ok(sawUp, 'retracted in the climb');
  run(f, 10);
  assert.equal(f.state.gearHandle, 1, 'lowered on approach');
  // a person raises it on approach: it stays up (no instant override every frame)
  f.apply(applyControl('gear-lights', 'handle', f.state));
  f.setGearByPerson(true);
  assert.equal(f.gearOwner, 'you');
  run(f, 10);
  assert.equal(f.state.gearHandle, 0);
  assert.ok(f.state.gearNose < 0.01 && f.state.gearLeft < 0.01, 'legs up');
  // on the ground the squat switch keeps the wheels down even with the handle up
  const g = createFlight({ startTime: 0 });
  run(g, 20);
  g.apply({ gearHandle: 0 }); g.setGearByPerson(true);
  run(g, 5);
  assert.equal(g.state.gearNose, 1, 'parked: wheels stay down');
});
