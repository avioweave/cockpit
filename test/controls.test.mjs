// Knobs, buttons and switches: hit testing in gauge units, what each control changes, and the navigation math.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GAUGES, controlsOf, controlAt, applyControl, toGaugeUnits, frameOf, DEFAULT_STATE, mergeState, nav } from '../src/index.js';
import { pressKey } from '../src/gauges/autopilot.js';
import { elapsedOf } from '../src/gauges/clock.js';
import { lightOn } from '../src/gauges/annunciator.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
// pixel of a dial unit point in a w x h box (inverse of toGaugeUnits for round gauges)
const dialPx = (w, h, x, y) => { const s = Math.min(w, h) / 2 / 108; return [w / 2 + x * s, h / 2 + y * s]; };

test('every control has an id, a kind, a hit area inside its gauge, and does something', () => {
  for (const g of Object.values(GAUGES)) {
    for (const c of controlsOf(g.type)) {
      assert.ok(c.id && ['knob', 'button', 'switch'].includes(c.kind), `${g.type}.${c.id}`);
      assert.ok(c.label, `${g.type}.${c.id} has a label`);
      assert.ok(c.r > 0 || (c.w > 0 && c.h > 0), `${g.type}.${c.id} hit area`);
      const f = frameOf(g.type);
      if (f) assert.ok(c.x >= 0 && c.x <= f.width && c.y >= 0 && c.y <= f.height, `${g.type}.${c.id} inside its frame`);
      else assert.ok(Math.hypot(c.x, c.y) + (c.r || 0) <= 108 * Math.SQRT2 && Math.abs(c.x) + (c.r || 0) <= 108 && Math.abs(c.y) + (c.r || 0) <= 108, `${g.type}.${c.id} inside the box`);
      const changes = applyControl(g.type, c.id, { ...DEFAULT_STATE, master: 1, avionics1: 1 }, { delta: 1 });
      assert.ok(Object.keys(changes).length > 0, `${g.type}.${c.id} changes something`);
      for (const k of Object.keys(changes)) assert.ok(k in DEFAULT_STATE, `${g.type}.${c.id} writes a known field ${k}`);
    }
  }
});

test('controlAt: the altimeter knob is found at its spot, left half turns down, right half up; elsewhere null', () => {
  const [kx, ky] = dialPx(300, 300, -84, 84);
  const right = controlAt('altimeter', 300, 300, kx + 4, ky);
  const left = controlAt('altimeter', 300, 300, kx - 4, ky);
  assert.equal(right.control.id, 'baro'); assert.equal(right.delta, 1);
  assert.equal(left.delta, -1);
  assert.equal(controlAt('altimeter', 300, 300, 150, 150), null, 'the middle of the dial is not a knob');
  // a wide box: the dial is centered, so the knob moves with it
  const [wx, wy] = dialPx(600, 300, -84, 84);
  assert.equal(controlAt('altimeter', 600, 300, wx, wy).control.id, 'baro');
  const [u, v] = toGaugeUnits('altimeter', 600, 300, wx, wy);
  close(u, -84); close(v, 84);
});

test('rectangular gauges: hit testing in frame units (switch row, autopilot keys)', () => {
  const f = frameOf('switches');
  assert.equal(f.height, 110);
  const sw = controlsOf('switches')[0];
  const s = Math.min(800 / f.width, 160 / f.height);
  const px = 400 + (sw.x - f.width / 2) * s, py = 80 + (sw.y - f.height / 2) * s;
  assert.equal(controlAt('switches', 800, 160, px, py).control.id, 'master');
  // fewer switches -> a narrower frame (frame may depend on options)
  assert.ok(frameOf('switches', { switches: [{ field: 'master', label: 'MASTER' }] }).width < f.width);
  const fa = frameOf('autopilot');
  const ap = controlsOf('autopilot').find((c) => c.id === 'hdg');
  const k = Math.min(420 / fa.width, 120 / fa.height);
  assert.equal(controlAt('autopilot', 420, 120, 210 + (ap.x - fa.width / 2) * k, 60 + (ap.y - fa.height / 2) * k).control.id, 'hdg');
});

test('applyControl: steps, coarse steps, limits and wrapping', () => {
  close(applyControl('altimeter', 'baro', { baro: 29.92 }, { delta: 1 }).baro, 29.93);
  close(applyControl('altimeter', 'baro', { baro: 29.92 }, { delta: -1, big: true }).baro, 29.82);
  close(applyControl('altimeter', 'baro', { baro: 31 }, { delta: 1 }).baro, 31);           // stops at the end
  assert.equal(applyControl('vor', 'obs', { navCourse: 359 }, { delta: 1 }).navCourse, 0);  // wraps
  assert.equal(applyControl('vor', 'obs', { navCourse: 0 }, { delta: -1, big: true }).navCourse, 350);
  assert.equal(applyControl('heading', 'bug', { headingBug: null, heading: 90, dgError: 5 }, { delta: 1 }).headingBug, 96);
  assert.equal(applyControl('heading', 'align', { dgError: 12 }, { delta: -1, big: true }).dgError, 2);
  assert.equal(applyControl('attitude', 'adjust', { attitudeAdjust: 10 }, { delta: 1 }).attitudeAdjust, 10);
  assert.deepEqual(applyControl('switches', 'master', { master: 0 }), { master: 1 });
  assert.deepEqual(applyControl('switches', 'pitotHeat', { pitotHeat: 1 }), { pitotHeat: 0 });
  assert.deepEqual(applyControl('magnetos', 'key', { magnetos: 3 }, { delta: 1 }), { magnetos: 4 });
  assert.deepEqual(applyControl('magnetos', 'key', { magnetos: 0 }, { delta: -1 }), { magnetos: 0 });
  assert.deepEqual(applyControl('mfd', 'rangeOut', { mapRange: 5 }), { mapRange: 10 });
  assert.deepEqual(applyControl('mfd', 'rangeIn', { mapRange: 5 }), { mapRange: 2 });
  assert.deepEqual(applyControl('mfd', 'orient', { mapTrackUp: 0 }), { mapTrackUp: 1 });
  close(applyControl('trim', 'rudder', { rudderTrim: 0.5 }, { delta: 1, big: true }).rudderTrim, 0.75);
  assert.deepEqual(applyControl('altimeter', 'nope', {}), {}, 'unknown control: no change');
});

test('clock stopwatch: start, stop, reset', () => {
  let s = { ...DEFAULT_STATE, time: 100 };
  s = mergeState(s, applyControl('clock', 'stopwatch', s));
  assert.equal(s.timerRunning, 1);
  s = mergeState(s, { time: 165 });
  assert.equal(elapsedOf(s), 65);
  s = mergeState(s, applyControl('clock', 'stopwatch', s));
  assert.equal(s.timerRunning, 0); assert.equal(s.timerHold, 65);
  s = mergeState(s, { time: 500 });
  assert.equal(elapsedOf(s), 65, 'stopped: holds');
  s = mergeState(s, applyControl('clock', 'stopwatch', s));
  assert.equal(elapsedOf(s), 0, 'reset');
});

test('autopilot keys: lateral modes replace each other, ALT and VS replace each other, AP off clears all', () => {
  let s = { ...DEFAULT_STATE, heading: 123, altitude: 2468, verticalSpeed: 640 };
  s = mergeState(s, pressKey('ap', s));
  assert.deepEqual([s.apOn, s.apHdg, s.apAlt, s.headingBug, s.altitudeBug], [1, 1, 1, 123, 2500]);
  s = mergeState(s, pressKey('nav', s));
  assert.deepEqual([s.apHdg, s.apNav, s.apApr], [0, 1, 0]);
  s = mergeState(s, pressKey('vs', s));
  assert.deepEqual([s.apAlt, s.apVs, s.vsBug], [0, 1, 600]);
  s = mergeState(s, pressKey('up', s));
  assert.equal(s.vsBug, 700);
  s = mergeState(s, pressKey('alt', s));
  assert.deepEqual([s.apAlt, s.apVs], [1, 0]);
  s = mergeState(s, pressKey('ap', s));
  assert.deepEqual([s.apOn, s.apNav, s.apAlt], [0, 0, 0]);
});

test('annunciator: no power, no lights; TEST lights everything', () => {
  const low = { label: 'LOW VOLTS', field: 'volts', below: 25 };
  assert.equal(lightOn(low, { master: 0, volts: 0 }), false);
  assert.equal(lightOn(low, { master: 1, volts: 24 }), true);
  assert.equal(lightOn(low, { master: 1, volts: 28 }), false);
  assert.equal(lightOn(low, { master: 0, annunciatorTest: 1 }), true);
});

test('CDI: needle side and TO / FROM, the way a VOR receiver shows them', () => {
  assert.deepEqual(nav.cdi(360, 360), { needle: 0, toFrom: 'TO', degrees: 0 });
  assert.ok(nav.cdi(360, 5).needle > 0, 'station a bit right of the course: fly right');
  close(nav.cdi(360, 20).needle, 1);                 // pegged at 10 degrees
  assert.equal(nav.cdi(360, 180).toFrom, 'FROM');
  assert.ok(nav.cdi(360, 175).needle > 0, 'outbound, left of the course: needle right');
  assert.equal(nav.cdi(90, null).toFrom, null, 'no signal: flag');
});

test('compass: deviation card, turning errors (north lags, south leads), ANDS', () => {
  close(nav.compassDeviation(0), 2); close(nav.compassDeviation(15), 2.5);
  close(nav.compassDeviation(345), 2);
  const at = (o) => nav.compassReading({ electrical: 0, ...o });
  close(at({ heading: 90 }), 90);
  assert.ok(nav.angleDiff(at({ heading: 10, bank: 15 }), 10) < -10, 'turning right from north: falls behind');
  assert.ok(nav.angleDiff(at({ heading: 190, bank: 15 }), 190) > 10, 'turning right near south: runs ahead');
  assert.ok(nav.angleDiff(at({ heading: 90, acceleration: 2 }), 90) < -5, 'speeding up heading east: swings north');
  assert.ok(nav.angleDiff(at({ heading: 270, acceleration: 2 }), 270) > 5, 'speeding up heading west: swings north');
  assert.ok(nav.angleDiff(at({ heading: 90, acceleration: -2 }), 90) > 5, 'slowing heading east: swings south');
  close(nav.compassReading({ heading: 30, electrical: 1 }), 33);   // card: for 030 steer 033
  close(nav.headingIndicatorReading({ heading: 350, dgError: 15 }), 5);
  close(nav.driftGyro(2, 15), 5.75);
});

test('mergeState: null only where null means "nothing there"; angles wrap', () => {
  const s = mergeState(DEFAULT_STATE, { navBearing: 370, adfBearing: null, glideslope: null, airspeed: null, navCourse: -10 });
  assert.equal(s.navBearing, 10);
  assert.equal(s.adfBearing, null);
  assert.equal(s.airspeed, 0, 'airspeed can not be null');
  assert.equal(s.navCourse, 350);
});
