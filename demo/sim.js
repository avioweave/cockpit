// sim.js - a pretend flight that drives the demo's gauges and its 3D airplane. Not a real flight model: just
// believable numbers that follow the FAA handbooks' descriptions of how the instruments behave.
//
// One lap: preflight (everything off), engine start (master, beacon, key to START, avionics), before takeoff
// (lights, pitot heat), takeoff from Home Field heading north, climb to 3,000 ft along the fictional flight plan
// (TWILL, BRAID), cruise, descend after BRAID, turn final at WARPS and fly the glide path down to the runway, land,
// taxi back, shut down, and start again. The same map is drawn by the MFD gauge (MAP_DATA in src/gauges/mfd.js).
//
// What it shows on purpose:
//   - the heading indicator's gyro starts wherever its card happens to be and drifts (state.dgError): line it up
//     with the magnetic compass using the heading indicator's align knob;
//   - the magnetic compass reads a few degrees different once the engine and radios are on (deviation), swings in
//     turns and when the speed changes (src/nav.js compassReading);
//   - the left-turning tendency: at full power and climb speed the ball slides right unless rudder trim is set;
//   - the autopilot follows its modes (NAV follows the plan, HDG follows the bug, ALT/VS) and the flight director
//     bars show what it asks for; the altimeter shows the pressure-knob error (1 inch = 1,000 ft).
//
//   const flight = createFlight({ startTime: 10 * 3600 });
//   flight.step(1 / 60);                 // advance 1/60 of a second
//   cockpit.update(flight.state);
//   cockpit.on('control', (e) => flight.apply(e.changes));   // knobs and switches change the flight too

import { MAP_DATA } from '../src/gauges/mfd.js';
import { compassReading, bearingTo, angleDiff, wrap360 } from '../src/nav.js';
import { pressKey } from '../src/gauges/autopilot.js';

const DEG = Math.PI / 180;
const FPM_PER_KNOT = 101.27;          // 1 knot = 101.27 feet per minute
export const FIELD_ELEVATION = 400;   // feet above sea level (made up)
export const CRUISE_ALT = 3000;
export const LOCAL_BARO = 30.02;      // today's altimeter setting at Home Field (made up)
const FAF_ALT = 1500;
const GLIDE_FT_PER_NM = 318;          // a 3 degree glide path
const TOUCHDOWN = { x: 0, y: 0.1 };

const wp = (id) => MAP_DATA.waypoints.find((p) => p.id === id);
// the route as points; leg i goes from ROUTE[i - 1] to ROUTE[i]; the last leg runs on up the runway
export const ROUTE = [{ id: 'RWY', x: 0, y: 0 }, wp('TWILL'), wp('BRAID'), wp('KNOTT'), wp('WARPS'), { id: 'RWY', x: 0, y: 0 }];
const VOR = MAP_DATA.navaids.find((n) => n.type === 'VOR');
const NDB = MAP_DATA.navaids.find((n) => n.type === 'NDB');

// phases: what the airplane aims for, and when the phase is over
const PHASES = [
  { name: 'preflight', rpm: 0, airspeed: 0, flaps: 0, trim: 0, done: (f) => f.phaseTime > 3 },
  { name: 'engine start', rpm: 1000, airspeed: 0, flaps: 0, trim: 0, done: (f) => f.phaseTime > 12 },
  { name: 'before takeoff', rpm: 1000, airspeed: 0, flaps: 10, trim: 0.2, done: (f) => f.phaseTime > 6 },
  { name: 'takeoff roll', rpm: 2500, airspeed: 75, flaps: 10, trim: 0.2, done: (f, s) => s.airspeed > 55 },
  { name: 'climb', rpm: 2500, airspeed: 75, vs: 700, flaps: 0, trim: 0.25, done: (f) => f.trueAltitude >= CRUISE_ALT - 20 },
  { name: 'cruise', rpm: 2400, airspeed: 110, vs: 0, flaps: 0, trim: 0, done: (f) => f.leg > 2 },
  { name: 'descent', rpm: 2000, airspeed: 100, vs: -500, flaps: 0, trim: 0.05, done: (f) => f.leg > 4 },
  { name: 'approach', rpm: 1700, airspeed: 70, vs: -400, flaps: 30, trim: 0.3, done: (f) => f.agl <= 0 },
  { name: 'landing roll', rpm: 800, airspeed: 0, flaps: 0, trim: 0, done: (f, s) => s.airspeed < 1 },
  { name: 'taxi back', rpm: 1000, airspeed: 0, flaps: 0, trim: 0, done: (f) => f.phaseTime > 10 },
];
export const PHASE_NAMES = PHASES.map((p) => p.name);

// Move `value` toward `target`; `seconds` is roughly how long it takes to get most of the way there.
const glide = (value, target, dt, seconds) => value + (target - value) * Math.min(1, dt / seconds);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const toward = (value, target, rate, dt) => value + clamp(target - value, -rate * dt, rate * dt);

// The parked airplane: everything off.
function parked(startTime) {
  return {
    airspeed: 0, pitch: 0, bank: 0, altitude: FIELD_ELEVATION + (29.92 - LOCAL_BARO) * 1000, baro: 29.92, turnRate: 0, slip: 0,
    heading: 0, headingBug: 0, verticalSpeed: 0, rpm: 0, fuelLeft: 24, fuelRight: 24, oilTemp: 60, oilPressure: 0, flaps: 0,
    time: startTime, dgError: 0, compassHeading: 0, attitudeAdjust: 0,
    navCourse: 0, navBearing: null, navDistance: null, glideslope: null, adfBearing: null, adfCard: 0,
    manifold: 29.5, fuelFlow: 0, egt: 0, cht: 60, volts: 0, amps: 0, suction: 0,
    elevatorTrim: 0, rudderTrim: 0, aileronTrim: 0,
    master: 0, avionics1: 0, avionics2: 0, beacon: 0, navLights: 0, strobe: 0, taxiLight: 0, landingLight: 0, fuelPump: 0, pitotHeat: 0,
    magnetos: 0, annunciatorTest: 0, gearHandle: 1, gearNose: 1, gearLeft: 1, gearRight: 1,
    apOn: 0, apHdg: 0, apNav: 0, apApr: 0, apAlt: 0, apVs: 0, altitudeBug: CRUISE_ALT, vsBug: 700, fdPitch: 0, fdBank: 0,
    airspeedTrend: 0, posX: 0, posY: 0, track: 0, mapRange: 5, mapTrackUp: 0,
    timerRunning: 0, timerStart: 0, timerHold: 0,
  };
}

// options: startTime (seconds since midnight), driftPerMinute (gyro drift, degrees per simulated minute; real free
// gyros may drift a few degrees in 15 minutes: the demo exaggerates so you can see it), latitude (compass errors).
export function createFlight({ startTime = 10 * 3600, driftPerMinute = 1.5, latitude = 40 } = {}) {
  const state = parked(startTime);
  const flight = {
    state, phase: 0, phaseTime: 0, elapsed: 0, laps: 0, leg: 1, trueAltitude: FIELD_ELEVATION, agl: 0,
    engineRunning: false, starterTime: 0, done: new Set(), driftPerMinute, latitude,
    tendency: 0,               // how hard the left-turning tendency pushes the ball right just now (0..1)
    manualTrim: false,         // true = a person has the elevator trim; the pretend pilot stops trimming
    manualGear: false,         // true = a person moved the gear handle; the pretend pilot leaves it alone
  };
  let lastAirspeed = 0, trend = 0;

  const once = (key, fn) => { if (!flight.done.has(key)) { flight.done.add(key); fn(); } };
  const set = (changes) => Object.assign(state, changes);

  // Who trims the elevator: 'autopilot' (the pretend pilot, default) or 'you' (after a person turns the trim knob).
  flight.setTrimByPerson = (yes) => { flight.manualTrim = !!yes; return flight.trimOwner; };
  Object.defineProperty(flight, 'trimOwner', { get: () => (flight.manualTrim ? 'you' : 'autopilot') });
  // The same for the landing gear handle.
  flight.setGearByPerson = (yes) => { flight.manualGear = !!yes; return flight.gearOwner; };
  Object.defineProperty(flight, 'gearOwner', { get: () => (flight.manualGear ? 'you' : 'autopilot') });

  // Knobs and switches from the panel: merge them in. The pretend flight reads them from then on.
  flight.apply = (changes = {}) => {
    for (const [k, v] of Object.entries(changes)) if (k in state && (typeof v === 'number' || v === null)) state[k] = v;
    return state;
  };

  flight.step = (dt) => {
    dt = clamp(dt, 0, 0.5);                       // a background tab can hand us huge steps; keep them sane
    const p = PHASES[flight.phase];
    flight.elapsed += dt;
    flight.phaseTime += dt;
    state.time = startTime + flight.elapsed;
    const t = flight.phaseTime;

    // ---- the checklist: one-shot switch events (so a switch you flip yourself stays where you put it)
    if (p.name === 'engine start') {
      if (t > 1) once('master', () => set({ master: 1, beacon: 1 }));
      if (t > 2.5) once('crank', () => set({ magnetos: 4 }));                 // key to START (springs back to BOTH)
      if (t > 6) once('avionics', () => set({ avionics1: 1, avionics2: 1, navLights: 1 }));
      if (t > 8) once('radios', () => set({ navCourse: 360, headingBug: 360, altitudeBug: CRUISE_ALT, vsBug: 700 }));
    }
    if (p.name === 'before takeoff' && t > 1) once('lights', () => set({ strobe: 1, landingLight: 1, taxiLight: 1, pitotHeat: 1, fuelPump: 1 }));
    if (p.name === 'landing roll') once('cleanup', () => set({ strobe: 0, landingLight: 0, fuelPump: 0, pitotHeat: 0, taxiLight: 1 }));
    if (p.name === 'taxi back') {
      if (t > 3) once('avionicsOff', () => set({ avionics1: 0, avionics2: 0 }));
      if (t > 4) once('mixture', () => { flight.engineRunning = false; });             // mixture to idle cutoff
      if (t > 8) once('shutdown', () => set({ magnetos: 0, master: 0, beacon: 0, navLights: 0, taxiLight: 0 }));
    }

    // ---- engine: the key's START springs back after a second and starts the engine if there is power
    if (state.magnetos >= 4) {
      flight.starterTime += dt;
      if (flight.starterTime > 1) {
        state.magnetos = 3; flight.starterTime = 0;
        if (state.master && !flight.engineRunning) {
          flight.engineRunning = true;
          // a vacuum-driven gyro spins up with its card wherever it happens to be (changes every lap)
          state.dgError = [-33, 41, -27, 22][flight.laps % 4];
        }
      }
    } else flight.starterTime = 0;
    if (state.magnetos <= 0) flight.engineRunning = false;
    const cranking = state.magnetos >= 4 && state.master > 0;
    const singleMag = state.magnetos === 1 || state.magnetos === 2;
    const rpmTarget = flight.engineRunning ? Math.max(600, p.rpm) - (singleMag ? 75 : 0) : cranking ? 250 : 0;
    state.rpm = glide(state.rpm, rpmTarget, dt, flight.engineRunning ? 2 : 1);
    const throttle = clamp((state.rpm - 700) / 1800, 0, 1);
    const running = flight.engineRunning && state.rpm > 400;

    // ---- engine instruments
    state.oilPressure = glide(state.oilPressure, running ? 55 + state.rpm / 100 : 0, dt, 1.5);
    state.oilTemp = glide(state.oilTemp, running ? 120 + state.rpm / 40 : 60, dt, 60);
    const ambient = 29.92 - flight.trueAltitude / 1000;
    state.manifold = glide(state.manifold, running ? 11 + throttle * (ambient - 1 - 11) : ambient, dt, 0.8);
    state.fuelFlow = glide(state.fuelFlow, running ? 1.5 + throttle * 8.5 : 0, dt, 1);
    state.egt = glide(state.egt, running ? 1150 + throttle * 300 : 0, dt, 5);
    state.cht = glide(state.cht, running ? 200 + throttle * 180 : 60, dt, 90);
    const burn = (state.fuelFlow / 3600) * dt;
    state.fuelLeft = Math.max(0, state.fuelLeft - burn / 2);
    state.fuelRight = Math.max(0, state.fuelRight - burn / 2);
    state.suction = glide(state.suction, running ? clamp(2.5 + state.rpm / 700, 0, 5.2) : 0, dt, 1);
    // electrical: battery alone ~24 V and draining; the alternator holds 28 V and recharges after the start
    const charging = running && state.rpm > 900;
    const vTarget = !state.master ? 0 : cranking ? 20 : charging ? 28 : 24.2;
    state.volts = glide(state.volts, vTarget, dt, 0.6);
    flight.charge = charging ? glide(flight.charge ?? 25, 2, dt, 30) : 25;
    const aTarget = !state.master ? 0 : cranking ? -60 : charging ? flight.charge : -8;
    state.amps = glide(state.amps, aTarget, dt, 0.5);

    // ---- flaps, trim, gear, lights
    const airborne = flight.phase >= 4 && flight.phase <= 7;
    state.flaps = glide(state.flaps, p.name === 'approach' ? (flight.agl > 900 ? 10 : flight.agl > 600 ? 20 : 30) : p.flaps, dt, 3);
    if (!flight.manualTrim) state.elevatorTrim = glide(state.elevatorTrim, p.trim, dt, 2);   // a person took the trim: leave it
    // the pretend pilot raises the gear once in the climb and lowers it once on approach; a person who moves the
    // handle owns it from then on (like the trim). On the ground a squat switch keeps the wheels down.
    if (!flight.manualGear && p.name === 'climb' && flight.agl > 300) once('gearUp', () => { state.gearHandle = 0; });
    if (!flight.manualGear && p.name === 'approach') once('gearDown', () => { state.gearHandle = 1; });
    const legsWant = airborne || flight.agl > 0 ? state.gearHandle : 1;
    state.gearNose = toward(state.gearNose, legsWant, 1 / 7, dt);
    state.gearLeft = toward(state.gearLeft, legsWant, 1 / 6, dt);
    state.gearRight = toward(state.gearRight, legsWant, 1 / 6, dt);
    if (p.name === 'climb' && flight.agl > 1000) once('lightsOff', () => set({ landingLight: 0, taxiLight: 0, fuelPump: 0 }));
    if (p.name === 'approach' && flight.agl < 1000) once('lightsOn', () => set({ landingLight: 1, fuelPump: 1 }));

    // ---- autopilot: engages in the climb, follows the plan; ALT captures the selected altitude
    if (p.name === 'climb' && flight.agl > 800) once('ap', () => set({ apOn: 1, apNav: 1, apHdg: 0, apApr: 0, apVs: 1, apAlt: 0, vsBug: 700 }));
    if (p.name === 'descent') once('descend', () => set(state.apOn ? { altitudeBug: FAF_ALT, apAlt: 0, apVs: 1, vsBug: -500 } : { altitudeBug: FAF_ALT }));
    if (p.name === 'approach') once('apr', () => set(state.apOn ? { ...pressKey('apr', state), navCourse: 360 } : { navCourse: 360 }));
    if (p.name === 'approach' && flight.agl < 200 && state.apOn) set({ apOn: 0, apHdg: 0, apNav: 0, apApr: 0, apAlt: 0, apVs: 0 });  // the pilot lands by hand
    const ap = state.apOn > 0;
    if (ap && state.apVs && Math.abs(state.altitude - state.altitudeBug) < 60) set({ apVs: 0, apAlt: 1 });   // altitude capture

    // ---- lateral: follow the plan's legs (cross-track steering), or the heading bug in HDG mode
    const pos = { x: state.posX, y: state.posY };
    const from = ROUTE[flight.leg - 1], to = ROUTE[flight.leg];
    const legCourse = bearingTo(from, to).bearing;
    const toGo = bearingTo(pos, to);
    const along = toGo.distance * Math.cos(angleDiff(toGo.bearing, legCourse) * DEG);       // miles left on the leg
    const xte = toGo.distance * Math.sin(angleDiff(toGo.bearing, legCourse) * DEG);         // + = course is to the right
    const next = ROUTE[flight.leg + 1];
    if (next && airborne) {
      const turn = Math.abs(angleDiff(bearingTo(to, next).bearing, legCourse));
      const fps = Math.max(state.airspeed, 50) * 1.6878;
      const radiusNm = (fps ** 2 / (32.17 * Math.tan(20 * DEG))) / 6076;
      if (along < 0.05 + radiusNm * Math.tan((Math.min(turn, 120) / 2) * DEG)) {
        flight.leg++;
        state.headingBug = wrap360(bearingTo(to, next).bearing);   // the pilot bugs the next course
      }
    }
    const planHeading = wrap360(legCourse + clamp(xte * 90, -35, 35));
    let target = flight.agl < 400 ? 360 : planHeading;                // climb straight out first
    if (ap && state.apHdg && Number.isFinite(state.headingBug)) target = state.headingBug - state.dgError;  // HDG flies the gyro's card
    let targetBank = 0;
    if (airborne && flight.agl > 50) targetBank = clamp(angleDiff(target, state.heading) * 1.4, -20, 20);
    const oldBank = state.bank;
    state.bank = glide(state.bank, targetBank, dt, 1.5);
    const rollRate = (state.bank - oldBank) / Math.max(dt, 1e-6);
    const speedFps = Math.max(state.airspeed, 30) * 1.6878;
    state.turnRate = airborne ? (32.17 * Math.tan(state.bank * DEG) / speedFps) / DEG : 0;

    // ---- left-turning tendency (torque, P-factor, spiral slipstream, gyroscopic precession): strongest at high
    // power and low speed; the ball slides right unless right rudder trim is set. Rudder trim works better faster.
    flight.tendency = airborne ? 0.7 * throttle * clamp((95 - state.airspeed) / 35, 0, 1) : 0;
    const trimEffect = airborne ? state.rudderTrim * 0.8 * clamp(state.airspeed / 75, 0, 1.25) : 0;
    const yawBall = flight.tendency - trimEffect;                     // + = ball right (nose yawed left)
    flight.yawBall = yawBall;
    state.heading = wrap360(state.heading + state.turnRate * dt - yawBall * 0.6 * dt);
    // on the runway the pilot steers the nose wheel to keep the airplane on the centerline (heading 360)
    if (!airborne && state.airspeed > 1) state.heading = wrap360(state.heading + angleDiff(0, state.heading) * Math.min(1, dt / 2));
    state.slip = clamp(glide(state.slip, clamp(yawBall - rollRate * 0.06, -1, 1), dt, 0.6), -1, 1);

    // ---- speed and vertical path
    state.airspeed = glide(state.airspeed, p.airspeed, dt, airborne ? 8 : 6);
    const dist = bearingTo(pos, TOUCHDOWN).distance;
    let vsTarget = p.vs ?? 0;
    if (ap && state.apAlt) vsTarget = clamp((state.altitudeBug - state.altitude) * 2, -700, 700);
    else if (ap && state.apVs) vsTarget = state.vsBug;
    else if (p.name === 'climb') vsTarget = 700;
    if (p.name === 'approach') {
      const pathAlt = FIELD_ELEVATION + dist * GLIDE_FT_PER_NM;
      const nominal = -state.airspeed * FPM_PER_KNOT * Math.tan(3 * DEG);
      vsTarget = clamp(nominal + (pathAlt - flight.trueAltitude) * 1.5, -900, 0);
      if (flight.agl < 30) vsTarget = -120;                           // the flare
      state.glideslope = state.master && state.avionics1 ? clamp((pathAlt - flight.trueAltitude) / Math.max(40, dist * 74), -1, 1) : null;
    } else state.glideslope = null;
    state.verticalSpeed = glide(state.verticalSpeed, airborne ? vsTarget : 0, dt, airborne ? 3 : 0.5);
    flight.trueAltitude = airborne ? Math.max(FIELD_ELEVATION, flight.trueAltitude + (state.verticalSpeed / 60) * dt) : FIELD_ELEVATION;
    flight.agl = flight.trueAltitude - FIELD_ELEVATION;
    // the altimeter shows the error of a wrong pressure setting: 1 inch = about 1,000 ft
    state.altitude = flight.trueAltitude + (state.baro - LOCAL_BARO) * 1000;

    // pitch: the climb angle plus a little extra the wing needs, more when slow
    const climbAngle = Math.asin(clamp(state.verticalSpeed / (Math.max(state.airspeed, 40) * FPM_PER_KNOT), -1, 1)) / DEG;
    const wingAngle = clamp(2 + (110 - state.airspeed) * 0.08, 0, 6);
    state.pitch = glide(state.pitch, airborne ? climbAngle + wingAngle : 0, dt, 1.2);
    // flight director: the attitude the autopilot is asking for
    state.fdBank = targetBank;
    state.fdPitch = Math.asin(clamp((ap ? vsTarget : state.verticalSpeed) / (Math.max(state.airspeed, 40) * FPM_PER_KNOT), -1, 1)) / DEG + wingAngle;

    // trend vector: speed change in the next 6 seconds
    trend = glide(trend, ((state.airspeed - lastAirspeed) / Math.max(dt, 1e-6)) * 6, dt, 1);
    lastAirspeed = state.airspeed;
    state.airspeedTrend = trend;

    // ---- position (no wind: ground track = heading)
    state.track = state.heading;
    state.posX += (state.airspeed / 3600) * Math.sin(state.heading * DEG) * dt;
    state.posY += (state.airspeed / 3600) * Math.cos(state.heading * DEG) * dt;

    // ---- radios (VOR and glide path on avionics bus 1, ADF on bus 2)
    const here = { x: state.posX, y: state.posY };
    const v = bearingTo(here, VOR);
    const nav1 = state.master > 0 && state.avionics1 > 0;
    state.navBearing = nav1 && v.distance > 0.05 ? v.bearing : null;
    state.navDistance = nav1 ? v.distance : null;
    const n = bearingTo(here, NDB);
    state.adfBearing = state.master > 0 && state.avionics2 > 0 ? wrap360(n.bearing - state.heading) : null;

    // ---- the compass and the gyro
    const accel = (state.airspeed - (flight.lastSpeed ?? state.airspeed)) / Math.max(dt, 1e-6);
    flight.lastSpeed = state.airspeed;
    flight.accel = glide(flight.accel ?? 0, accel, dt, 0.5);
    const electrical = 0.35 + (running ? 0.35 : 0) + (state.master && (state.avionics1 || state.avionics2) ? 0.3 : 0);
    const reading = compassReading({ heading: state.heading, bank: state.bank, acceleration: flight.accel, electrical, latitude });
    state.compassHeading = wrap360(state.compassHeading + angleDiff(reading, state.compassHeading) * Math.min(1, dt / 1.2));
    if (running) state.dgError += (driftPerMinute * dt) / 60;      // the free gyro drifts while it spins

    // ---- next phase
    if (p.done(flight, state)) {
      flight.phase = (flight.phase + 1) % PHASES.length;
      flight.phaseTime = 0;
      if (PHASES[flight.phase].name === 'preflight') {
        // taxied back to the start of the runway and shut down: everything off, tanks filled, next lap
        const keep = {};
        // switches go back to the parked positions; needles that are still settling keep their values
        if (flight.manualTrim) keep.elevatorTrim = state.elevatorTrim;
        if (flight.manualGear) keep.gearHandle = state.gearHandle;
        for (const k of ['time', 'baro', 'rudderTrim', 'aileronTrim', 'mapRange', 'mapTrackUp', 'adfCard', 'timerRunning', 'timerStart', 'timerHold', 'compassHeading', 'attitudeAdjust',
          'rpm', 'oilPressure', 'oilTemp', 'manifold', 'fuelFlow', 'egt', 'cht', 'volts', 'amps', 'suction', 'dgError']) keep[k] = state[k];
        Object.assign(state, parked(startTime), keep);
        flight.laps++; flight.leg = 1; flight.engineRunning = false; flight.done.clear(); flight.trueAltitude = FIELD_ELEVATION; flight.agl = 0;
        state.altitude = FIELD_ELEVATION + (state.baro - LOCAL_BARO) * 1000;
      }
    }
    return state;
  };

  Object.defineProperty(flight, 'phaseName', { get: () => PHASES[flight.phase].name });
  return flight;
}
