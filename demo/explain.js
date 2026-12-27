// explain.js - fills the "Click a gauge" card: the gauge's plain-words explanation and its live values.

import { GAUGES } from '../src/index.js';

// How each state field is shown to people.
const FIELDS = {
  airspeed: ['Airspeed', (v) => `${v.toFixed(0)} kt`],
  pitch: ['Pitch', (v) => `${v.toFixed(1)}\u00b0 ${v >= 0 ? 'nose up' : 'nose down'}`],
  bank: ['Bank', (v) => `${Math.abs(v).toFixed(1)}\u00b0 ${v > 0.05 ? 'right' : v < -0.05 ? 'left' : ''}`],
  altitude: ['Altitude', (v) => `${Math.round(v).toLocaleString('en-US')} ft`],
  baro: ['Altimeter setting', (v) => `${v.toFixed(2)} inHg`],
  turnRate: ['Turn rate', (v) => `${v.toFixed(1)}\u00b0/s`],
  slip: ['Ball', (v) => (Math.abs(v) < 0.1 ? 'centered' : `${v > 0 ? 'right' : 'left'} ${Math.abs(v).toFixed(2)}`)],
  heading: ['Heading', (v) => `${Math.round(v).toString().padStart(3, '0')}\u00b0`],
  headingBug: ['Heading bug', (v) => (v === null ? 'off' : `${Math.round(v).toString().padStart(3, '0')}\u00b0`)],
  verticalSpeed: ['Vertical speed', (v) => `${Math.round(v)} ft/min`],
  rpm: ['Engine', (v) => `${Math.round(v)} RPM`],
  fuelLeft: ['Fuel left', (v) => `${v.toFixed(1)} gal`],
  fuelRight: ['Fuel right', (v) => `${v.toFixed(1)} gal`],
  oilTemp: ['Oil temperature', (v) => `${Math.round(v)} \u00b0F`],
  oilPressure: ['Oil pressure', (v) => `${Math.round(v)} psi`],
  flaps: ['Flaps', (v) => `${Math.round(v)}\u00b0`],
  time: ['Time', (v) => new Date(Math.round(v) * 1000).toISOString().slice(11, 19)],
};

export function showAbout(type) {
  const g = GAUGES[type];
  document.getElementById('aboutTitle').textContent = g ? g.title : 'Click a gauge';
  document.getElementById('aboutText').textContent = g ? g.about : '';
  document.getElementById('aboutValues').dataset.type = type || '';
}

// Called every frame: refresh the value table of the selected gauge.
export function showValues(state) {
  const table = document.getElementById('aboutValues');
  const g = GAUGES[table.dataset.type];
  const rows = (g?.reads || []).map((key) => {
    const [label, fmt] = FIELDS[key] || [key, String];
    return `<tr><td>${label}</td><td>${fmt(state[key])}</td></tr>`;
  });
  const html = rows.join('');
  if (table.dataset.html !== html) { table.innerHTML = html; table.dataset.html = html; }   // skip if unchanged
}
