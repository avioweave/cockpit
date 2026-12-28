// The demo's pretend flight (demo/sim.js): a full lap, smooth needles, left-turning tendency and rudder trim, gyro
// drift and the compass:  node --test test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlight, PHASE_NAMES, FIELD_ELEVATION } from '../demo/sim.js';
import { headingIndicatorReading, angleDiff } from '../src/nav.js';
import { applyControl } from '../src/index.js';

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
