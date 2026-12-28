// explain.js - fills the "Click a gauge" card: the gauge's plain-words explanation and its live values.

import { GAUGES } from '../src/index.js';

const deg = (v) => (v === null || v === undefined ? 'none' : `${String(Math.round(v) % 360 || 360).padStart(3, '0')}\u00b0`);
const onOff = (v) => (v ? 'on' : 'off');
const num = (digits, unit = '') => (v) => (v === null || v === undefined ? 'none' : `${v.toFixed(digits)}${unit}`);

// How each state field is shown to people.
const FIELDS = {
  airspeed: ['Airspeed', (v) => `${v.toFixed(0)} kt`],
  pitch: ['Pitch', (v) => `${v.toFixed(1)}\u00b0 ${v >= 0 ? 'nose up' : 'nose down'}`],
  bank: ['Bank', (v) => `${Math.abs(v).toFixed(1)}\u00b0 ${v > 0.05 ? 'right' : v < -0.05 ? 'left' : ''}`],
  altitude: ['Altitude', (v) => `${Math.round(v).toLocaleString('en-US')} ft`],
  baro: ['Altimeter setting', (v) => `${v.toFixed(2)} inHg`],
  turnRate: ['Turn rate', (v) => `${v.toFixed(1)}\u00b0/s`],
  slip: ['Ball', (v) => (Math.abs(v) < 0.1 ? 'centered' : `${v > 0 ? 'right' : 'left'} ${Math.abs(v).toFixed(2)}`)],
  heading: ['Heading (real)', deg],
  headingBug: ['Heading bug', deg],
  dgError: ['Gyro card off by', (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}\u00b0`],
  compassHeading: ['Compass shows', deg],
  attitudeAdjust: ['Little airplane', (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}\u00b0`],
  verticalSpeed: ['Vertical speed', (v) => `${Math.round(v)} ft/min`],
  rpm: ['Engine', (v) => `${Math.round(v)} RPM`],
  fuelLeft: ['Fuel left', (v) => `${v.toFixed(1)} gal`],
  fuelRight: ['Fuel right', (v) => `${v.toFixed(1)} gal`],
  oilTemp: ['Oil temperature', (v) => `${Math.round(v)} \u00b0F`],
  oilPressure: ['Oil pressure', (v) => `${Math.round(v)} psi`],
  flaps: ['Flaps', (v) => `${Math.round(v)}\u00b0`],
  time: ['Time', (v) => new Date(Math.round(v) * 1000).toISOString().slice(11, 19)],
  navCourse: ['Course (OBS)', deg],
  navBearing: ['Bearing to VOR', deg],
  glideslope: ['Glide path', (v) => (v === null ? 'none' : Math.abs(v) < 0.1 ? 'on it' : v > 0 ? 'above you' : 'below you')],
  adfBearing: ['Beacon from the nose', deg],
  adfCard: ['ADF card', deg],
  manifold: ['Manifold pressure', num(1, ' inHg')],
  fuelFlow: ['Fuel flow', num(1, ' gal/h')],
  egt: ['EGT', num(0, ' \u00b0F')],
  cht: ['CHT', num(0, ' \u00b0F')],
  volts: ['Volts', num(1, ' V')],
  amps: ['Amps', num(0, ' A')],
  suction: ['Suction', num(1, ' inHg')],
  elevatorTrim: ['Elevator trim', num(2)],
  rudderTrim: ['Rudder trim', num(2)],
  aileronTrim: ['Aileron trim', num(2)],
  magnetos: ['Key', (v) => ['OFF', 'R', 'L', 'BOTH', 'START'][Math.round(v)] || v],
  altitudeBug: ['Selected altitude', (v) => `${Math.round(v)} ft`],
  vsBug: ['Selected vertical speed', (v) => `${Math.round(v)} ft/min`],
  posX: ['East of Home Field', num(2, ' NM')],
  posY: ['North of Home Field', num(2, ' NM')],
  mapRange: ['Map range', num(0, ' NM')],
  mapTrackUp: ['Map', (v) => (v ? 'track up' : 'north up')],
  timerRunning: ['Stopwatch', (v) => (v ? 'running' : 'stopped')],
};
for (const k of ['master', 'avionics1', 'avionics2', 'beacon', 'navLights', 'strobe', 'taxiLight', 'landingLight', 'fuelPump', 'pitotHeat', 'annunciatorTest',
  'apOn', 'apHdg', 'apNav', 'apApr', 'apAlt', 'apVs']) FIELDS[k] ??= [k, onOff];
const HIDE = new Set(['timerStart', 'timerHold', 'track', 'fdPitch', 'fdBank', 'airspeedTrend']);

export function showAbout(type) {
  const g = GAUGES[type];
  document.getElementById('aboutTitle').textContent = g ? g.title : 'Click a gauge';
  document.getElementById('aboutText').textContent = g ? g.about
    : 'Each gauge explains itself here: what it shows, why a pilot cares, and how to read it. Knobs and buttons work like the real ones.';
  document.getElementById('aboutValues').dataset.type = type || '';
}

// Called every frame: refresh the value table of the selected gauge.
export function showValues(state) {
  const table = document.getElementById('aboutValues');
  const g = GAUGES[table.dataset.type];
  const rows = (g?.reads || []).filter((k) => !HIDE.has(k)).slice(0, 14).map((key) => {
    const [label, fmt] = FIELDS[key] || [key, String];
    return `<tr><td>${label}</td><td>${fmt(state[key])}</td></tr>`;
  });
  const html = rows.join('');
  if (table.dataset.html !== html) { table.innerHTML = html; table.dataset.html = html; }   // skip if unchanged
}
