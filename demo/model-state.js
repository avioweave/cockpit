// model-state.js - the cockpit state -> the AvioWeave Hangar Needle's update() state: what each switch on the panel
// does to the 3D airplane. Pure (no three.js), so it is unit tested.
//
//   AVIONICS 1 -> avionicsBus1 (upper radio stack: COM/NAV 1, transponder)
//   AVIONICS 2 -> avionicsBus2 (lower stack: COM/NAV 2, audio panel, and the autopilot's amber mode strip)
//   BEACON, NAV, STROBE, TAXI, LAND -> lights.beacon / nav / strobe / taxi / landing
//   PITOT HEAT -> pitotHeat (shows nothing in the realistic mode, like a real heated pitot tube)
// Everything electrical needs the MASTER switch: with it off, no bus and no light is powered. The hangar (0.6.5) has
// no separate "autopilot engaged" input: its autopilot strip lights with avionics bus 2.

const on = (v) => Number(v) > 0;

export function modelStateFor(s, { rollRate = 0 } = {}) {
  const power = on(s.master);
  const clamp1 = (v) => Math.max(-1, Math.min(1, v));
  return {
    gear: { nose: s.gearNose, left: s.gearLeft, right: s.gearRight },
    rpm: s.rpm,
    flaps: Math.min(1, Math.max(0, s.flaps / 30)),
    trim: s.elevatorTrim,
    controls: { aileron: clamp1(rollRate / 15), elevator: clamp1((s.fdPitch - s.pitch) / 8), rudder: clamp1(s.rudderTrim * 0.4) },
    lights: {
      nav: power && on(s.navLights), beacon: power && on(s.beacon), strobe: power && on(s.strobe),
      taxi: power && on(s.taxiLight), landing: power && on(s.landingLight), panel: false,
    },
    blink: true,
    avionicsBus1: power && on(s.avionics1),
    avionicsBus2: power && on(s.avionics2),
    pitotHeat: power && on(s.pitotHeat),
  };
}
