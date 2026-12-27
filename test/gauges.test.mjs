// Unit tests for the gauges, the dial math, the state and the demo's pretend flight:  node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { GAUGES, drawGauge, mergeOptions, mergeState, DEFAULT_STATE, dial } from '../src/index.js';
import { altimeterHands } from '../src/gauges/altimeter.js';
import { TWIN } from '../src/draw/twin.js';
import { createFlight } from '../demo/sim.js';
import { fakeContext, textsOf } from './fake-canvas.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('angleFor maps a value onto the dial and stops at the pins', () => {
  const scale = { min: 0, max: 200, start: 15, end: 345 };
  close(dial.angleFor(0, scale), 15);
  close(dial.angleFor(100, scale), 180);
  close(dial.angleFor(200, scale), 345);
  close(dial.angleFor(999, scale), 345);
  close(dial.angleFor(-5, scale), 15);
  close(dial.angleFor(NaN, scale), 15);
});

test('polar: 0 degrees is straight up, 90 is right (clock angles)', () => {
  const [x0, y0] = dial.polar(10, 0);
  close(x0, 0); close(y0, -10);
  const [x1, y1] = dial.polar(10, 90);
  close(x1, 10); close(y1, 0);
});

test('altimeter hands: 3,500 ft = long hand on 5, short hand halfway between 3 and 4', () => {
  const h = altimeterHands(3500);
  close(h.hundreds, 180);         // 500 of 1,000 ft
  close(h.thousands, 126);        // 3.5 of 10 -> 3.5 * 36 degrees
  close(h.tenThousands, 12.6);
  close(altimeterHands(12000).thousands, 72);   // 2 on the dial, the thin hand tells it is 12,000 not 2,000
  close(altimeterHands(12000).tenThousands, 43.2);
});

test('every gauge draws in any box with an empty, a default and a busy state, and balances save/restore', () => {
  const busy = { ...DEFAULT_STATE, airspeed: 250, pitch: 70, bank: -120, altitude: 45678, verticalSpeed: -3000, rpm: 2700, flaps: 30, slip: 2, turnRate: 9, time: 12345, headingBug: 45 };
  for (const type of Object.keys(GAUGES)) {
    for (const state of [{}, DEFAULT_STATE, busy]) {
      for (const [w, h] of [[300, 300], [120, 60], [40, 400]]) {
        const ctx = fakeContext();
        drawGauge(ctx, w, h, type, state);
        assert.equal(ctx.depth, 0, `${type} save/restore balanced`);
        assert.ok(ctx.calls.length > 10, `${type} drew something`);
        for (const c of ctx.calls) for (const a of c.args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${type}.${c.fn} got ${a}`);
      }
    }
  }
});

test('unknown gauge type draws a labeled box instead of throwing', () => {
  const ctx = fakeContext();
  drawGauge(ctx, 100, 100, 'warp-drive', {});
  assert.deepEqual(textsOf(ctx), ['unknown gauge "warp-drive"']);
});

test('gauges explain themselves: title, about text, state fields that exist', () => {
  for (const g of Object.values(GAUGES)) {
    assert.ok(g.title && g.about.length > 80, g.type);
    for (const key of g.reads) assert.ok(key in DEFAULT_STATE, `${g.type} reads ${key}`);
  }
});

test('airspeed arcs and red line come from options, not from a built-in airplane', () => {
  const ctx = fakeContext();
  drawGauge(ctx, 200, 200, 'airspeed', { airspeed: 90 }, {
    max: 300, major: 50, arcs: [{ from: 100, to: 250, color: '#123456' }], lines: [{ at: 280, color: '#abcdef' }],
  });
  assert.ok(ctx.calls.some((c) => c.strokeStyle === '#123456'), 'custom arc color used');
  assert.ok(ctx.calls.some((c) => c.strokeStyle === '#abcdef'), 'custom line color used');
  const labels = textsOf(ctx);
  for (const s of ['50', '100', '250', '300']) assert.ok(labels.includes(s), `label ${s}`);
  assert.ok(!ctx.calls.some((c) => c.strokeStyle === dial.COLORS.yellow), 'no default yellow arc left over');
});

test('heading card labels: N, E, S, W and tens of degrees', () => {
  const ctx = fakeContext();
  drawGauge(ctx, 200, 200, 'heading', { heading: 123 });
  const labels = textsOf(ctx);
  for (const s of ['N', 'E', 'S', 'W', '3', '6', '12', '33']) assert.ok(labels.includes(s), s);
});

test('mergeOptions: nested objects merge, arrays are replaced whole', () => {
  const merged = mergeOptions({ a: 1, arcs: [1, 2], temp: { min: 0, max: 9 } }, { arcs: [3], temp: { max: 5 } });
  assert.deepEqual(merged, { a: 1, arcs: [3], temp: { min: 0, max: 5 } });
});

test('mergeState keeps good numbers, ignores junk and wraps headings', () => {
  const s = mergeState(DEFAULT_STATE, { airspeed: 90, altitude: NaN, pitch: '5', heading: -90, headingBug: 725 });
  assert.equal(s.airspeed, 90);
  assert.equal(s.altitude, 0);
  assert.equal(s.pitch, 0);
  assert.equal(s.heading, 270);
  assert.equal(s.headingBug, 5);
  assert.equal(mergeState(s, { headingBug: null }).headingBug, null);
});

test('pretend flight: takes off, reaches 3,000 ft, turns, lands and starts over, values stay sensible', () => {
  const flight = createFlight({ startTime: 0 });
  const seen = new Set();
  let maxAlt = 0, maxBank = 0, minFuel = 99;
  for (let i = 0; i < 60 * 60 * 20 && flight.laps < 1; i++) {      // up to 20 simulated minutes at 60 steps/s
    const s = flight.step(1 / 60);
    seen.add(flight.phaseName);
    maxAlt = Math.max(maxAlt, s.altitude);
    maxBank = Math.max(maxBank, Math.abs(s.bank));
    minFuel = Math.min(minFuel, s.fuelLeft);
    for (const [k, v] of Object.entries(s)) assert.ok(Number.isFinite(v), `${k} = ${v}`);
    assert.ok(s.heading >= 0 && s.heading < 360);
    assert.ok(s.airspeed >= 0 && s.airspeed < 130 && Math.abs(s.pitch) < 20 && Math.abs(s.slip) <= 1);
  }
  assert.equal(flight.laps, 1, 'one full lap');
  assert.deepEqual([...seen], ['engine start', 'takeoff roll', 'climb', 'cruise', 'descent', 'approach', 'landing roll', 'taxi back']);
  assert.ok(maxAlt > 2950 && maxAlt < 3100, `max altitude ${maxAlt}`);
  assert.ok(maxBank > 15 && maxBank <= 20.5, `max bank ${maxBank}`);
  assert.ok(minFuel < 24, 'fuel was used');
});

test('twin meters (oil, fuel): the bottom needle never reaches the top label, and needles have no tail', () => {
  const [top, bottom] = TWIN.pivots;
  const labelBottom = top + (TWIN.labelY + TWIN.labelSize / 2) * TWIN.scale;     // lowest edge of "TEMP \u00b0F"
  const highestTip = bottom - TWIN.needle * TWIN.scale;                           // bottom needle straight up
  assert.ok(highestTip - labelBottom >= 6, `needle tip ${highestTip} vs label bottom ${labelBottom}`);
  const ctx = fakeContext();
  drawGauge(ctx, 200, 200, 'oil', { oilTemp: 150, oilPressure: 60 });           // both needles straight up
  for (const label of ['TEMP \u00b0F', 'PRESS PSI', '50', '250', '0', '120']) assert.ok(textsOf(ctx).includes(label), label);
});

test('fine print shows on big gauges and is left out on small ones', () => {
  const big = fakeContext(), small = fakeContext();
  drawGauge(big, 400, 400, 'turn-coordinator', {});
  drawGauge(small, 90, 90, 'turn-coordinator', {});
  assert.ok(textsOf(big).includes('NO PITCH INFORMATION'));
  assert.ok(!textsOf(small).includes('NO PITCH INFORMATION'));
  assert.ok(textsOf(small).includes('2 MIN') && textsOf(small).includes('L'), 'the big words stay');
});

test('pretend flight is smooth: no needle jumps between frames, gentle touchdown', () => {
  const flight = createFlight({ startTime: 0 });
  let prev = { ...flight.state }, touchdown = null, wasAirborne = false;
  const limits = { airspeed: 1, verticalSpeed: 60, altitude: 5, rpm: 60, pitch: 0.5, bank: 0.5, flaps: 0.5 };   // per 1/60 s
  for (let i = 0; i < 60 * 60 * 20 && flight.laps < 1; i++) {
    const s = { ...flight.step(1 / 60) };
    for (const [k, max] of Object.entries(limits)) assert.ok(Math.abs(s[k] - prev[k]) <= max, `${k} jumped ${prev[k]} -> ${s[k]} in ${flight.phaseName}`);
    const airborne = s.altitude > 0;
    if (wasAirborne && !airborne && touchdown === null) touchdown = prev.verticalSpeed;
    wasAirborne = airborne;
    prev = s;
  }
  assert.ok(touchdown !== null && touchdown > -200, `touchdown at ${touchdown} ft/min`);
});
