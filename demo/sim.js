// sim.js - a pretend flight that drives the demo's gauges. Not a real flight model: just believable numbers.
//
// The flight goes round and round: start the engine, take off, climb to 3,000 feet, cruise with a few turns,
// descend, land, stop, and start again. Each phase sets TARGETS (speed, climb rate, engine RPM, flaps...);
// the values glide toward their targets so the needles move smoothly, the way a real airplane changes speed.
//
//   const flight = createFlight({ startTime: 10 * 3600 });
//   flight.step(1 / 60);         // advance 1/60 of a second
//   cockpit.update(flight.state);

const DEG = Math.PI / 180;
const FPM_PER_KNOT = 101.27;          // 1 knot = 101.27 feet per minute
const CRUISE_ALT = 3000;
const HEADINGS = [90, 180, 135, 270, 360];   // cruise turns to these, one after another

// Each phase: what the airplane aims for, and when the phase is over (returns true to go to the next one).
const PHASES = [
  { name: 'engine start', rpm: 1000, airspeed: 0, vs: 0, flaps: 0, done: (s, t) => t > 8 },
  { name: 'takeoff roll', rpm: 2500, airspeed: 75, vs: 0, flaps: 10, done: (s) => s.airspeed > 60 },
  { name: 'climb', rpm: 2500, airspeed: 75, vs: 700, flaps: 10, done: (s) => s.altitude >= CRUISE_ALT - 20 },
  { name: 'cruise', rpm: 2400, airspeed: 110, vs: 0, flaps: 0, turns: true, done: (s, t, f) => f.turnIndex >= HEADINGS.length },
  { name: 'descent', rpm: 1900, airspeed: 100, vs: -600, flaps: 0, done: (s) => s.altitude <= 1000 },
  { name: 'approach', rpm: 1600, airspeed: 65, vs: -450, flaps: 30, done: (s) => s.altitude <= 0 },
  { name: 'landing roll', rpm: 800, airspeed: 0, vs: 0, flaps: 0, done: (s) => s.airspeed < 1 },
  { name: 'taxi back', rpm: 1000, airspeed: 0, vs: 0, flaps: 0, done: (s, t) => t > 6 },
];

// Move `value` toward `target`; `seconds` is roughly how long it takes to get most of the way there.
const glide = (value, target, dt, seconds) => value + (target - value) * Math.min(1, dt / seconds);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap = (deg) => ((deg % 360) + 360) % 360;
const headingError = (target, current) => ((target - current + 540) % 360) - 180;   // -180..180, + = turn right

export function createFlight({ startTime = 10 * 3600 } = {}) {
  const state = {
    airspeed: 0, pitch: 0, bank: 0, altitude: 0, baro: 29.92, turnRate: 0, slip: 0, heading: 0, headingBug: 0,
    verticalSpeed: 0, rpm: 0, fuelLeft: 24, fuelRight: 24, oilTemp: 60, oilPressure: 0, flaps: 0, time: startTime,
  };
  const flight = { state, phase: 0, phaseTime: 0, elapsed: 0, turnIndex: 0, laps: 0 };

  flight.step = (dt) => {
    dt = clamp(dt, 0, 0.5);                       // a background tab can hand us huge steps; keep them sane
    const p = PHASES[flight.phase];
    flight.elapsed += dt;
    flight.phaseTime += dt;
    state.time = startTime + flight.elapsed;
    const airborne = flight.phase >= 2 && flight.phase <= 5;

    // engine and oil: pressure follows RPM within seconds, temperature creeps up over minutes
    state.rpm = glide(state.rpm, p.rpm, dt, 2);
    state.oilPressure = glide(state.oilPressure, state.rpm > 500 ? 55 + state.rpm / 100 : 0, dt, 1.5);
    state.oilTemp = glide(state.oilTemp, state.rpm > 500 ? 120 + state.rpm / 40 : 60, dt, 60);
    const burn = (state.rpm / 2500) * (8 / 3600) * dt;     // about 8 gallons an hour at full power
    state.fuelLeft = Math.max(0, state.fuelLeft - burn / 2);
    state.fuelRight = Math.max(0, state.fuelRight - burn / 2);
    state.flaps = glide(state.flaps, p.flaps, dt, 3);

    // speed and climb
    state.airspeed = glide(state.airspeed, p.airspeed, dt, airborne ? 8 : 6);
    // close to the runway the pilot raises the nose a little (the flare) so the wheels touch down gently
    const vsTarget = p.name === 'approach' && state.altitude < 120 ? -120 : p.vs;
    state.verticalSpeed = glide(state.verticalSpeed, airborne ? vsTarget : 0, dt, airborne ? 3 : 0.5);
    state.altitude = airborne ? Math.max(0, state.altitude + (state.verticalSpeed / 60) * dt) : 0;

    // turning: in cruise, bank toward the next heading (at most 20 degrees), roll level when close
    let targetBank = 0;
    if (p.turns) {
      const target = HEADINGS[flight.turnIndex] ?? state.heading;
      state.headingBug = wrap(target);
      const err = headingError(target, state.heading);
      targetBank = clamp(err * 1.2, -20, 20);
      if (Math.abs(err) < 1 && Math.abs(state.bank) < 2 && flight.phaseTime > 8) { flight.turnIndex++; flight.phaseTime = 0; }
    }
    const oldBank = state.bank;
    state.bank = glide(state.bank, airborne ? targetBank : 0, dt, 1.5);
    const rollRate = (state.bank - oldBank) / Math.max(dt, 1e-6);
    // physics of a coordinated turn: turn rate = g * tan(bank) / speed
    const speedFps = Math.max(state.airspeed, 30) * 1.6878;    // knots -> feet per second
    state.turnRate = airborne ? (32.17 * Math.tan(state.bank * DEG) / speedFps) / DEG : 0;
    state.heading = wrap(state.heading + state.turnRate * dt);
    // the ball wanders a little while rolling into or out of a turn (pretend the pilot is late on the rudder)
    state.slip = glide(state.slip, clamp(-rollRate * 0.08, -0.8, 0.8), dt, 0.6);

    // pitch: the climb angle plus a little extra the wing needs, more when slow
    const climbAngle = Math.asin(clamp(state.verticalSpeed / (Math.max(state.airspeed, 40) * FPM_PER_KNOT), -1, 1)) / DEG;
    const wingAngle = clamp(2 + (110 - state.airspeed) * 0.08, 0, 6);
    state.pitch = glide(state.pitch, airborne ? climbAngle + wingAngle : 0, dt, 1.2);

    if (p.done(state, flight.phaseTime, flight)) {
      flight.phase = (flight.phase + 1) % PHASES.length;
      flight.phaseTime = 0;
      if (flight.phase === 0) { flight.laps++; flight.turnIndex = 0; state.fuelLeft = state.fuelRight = 24; }
    }
    return state;
  };

  Object.defineProperty(flight, 'phaseName', { get: () => PHASES[flight.phase].name });
  return flight;
}
