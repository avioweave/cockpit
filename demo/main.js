// main.js - wires the demo page together: presets, size, JSON editor, drag-to-swap, knobs, the pretend flight and
// the optional 3D view.
//
// Address options: ?preset=glass-trainer (any preset key), ?flat=1 (no 3D view).

import { mount, PRESETS, swapGauges, GAUGES } from '../src/index.js';
import { headingIndicatorReading, angleDiff } from '../src/nav.js';
import { createFlight } from './sim.js';
import { enableDragSwap } from './drag.js';
import { showAbout, showValues } from './explain.js';

const $ = (id) => document.getElementById(id);
const now = new Date();
const flight = createFlight({ startTime: now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() });

// Start from ?preset=glass-trainer if given, else the classic trainer.
const params = new URLSearchParams(location.search);
const firstPreset = PRESETS[params.get('preset')] ? params.get('preset') : 'classic-trainer';
const cockpit = mount($('panel'), PRESETS[firstPreset], { state: flight.state, fit: 'contain' });
let selected = -1;          // index of the clicked gauge in cockpit.config.gauges, -1 = none
let view3d = null;

// A shorter, friendlier JSON for the editor: leave out values that are just the defaults.
function tidy(config) {
  const out = { ...config };
  if (!out.name) delete out.name;
  if (out.rows === undefined) delete out.rows;
  out.gauges = config.gauges.map((g) => {
    const plain = g.span[0] === 1 && g.span[1] === 1 && !g.cell && Object.keys(g.options).length === 0;
    if (plain) return g.type;
    const t = { type: g.type };
    if (g.cell) t.cell = g.cell;
    if (g.span[0] !== 1 || g.span[1] !== 1) t.span = g.span;
    if (Object.keys(g.options).length) t.options = g.options;
    return t;
  });
  return out;
}

// Keep the editor and size boxes in step with whatever the dashboard shows now.
function refreshControls() {
  $('json').value = JSON.stringify(tidy(cockpit.config), null, 2)
    .replace(/\[\s+(\d+),\s+(\d+)\s+\]/g, '[$1, $2]');        // [2, 1] on one line
  $('width').value = cockpit.layout.width;
  $('height').value = cockpit.layout.height;
  $('columns').value = cockpit.config.columns;
  $('rows').value = cockpit.config.rows ?? '';
  showError('');
}

// A config mistake shows in two places: in the JSON dialog and next to the layout buttons.
function showError(message) {
  $('jsonError').textContent = message;
  $('layoutError').textContent = message;
}

// keepTrim: swapping two gauges or resizing is not a new layout, so a person keeps the elevator trim
function apply(config, { keepTrim = false } = {}) {
  try {
    cockpit.setConfig(config);
    if (!keepTrim) { flight.setTrimByPerson(false); flight.setGearByPerson(false); syncTrim(); }
    if (selected >= cockpit.config.gauges.length) selected = -1;
    cockpit.canvases.forEach((c, j) => c.classList.toggle('selected', j === selected));   // new canvases
    refreshControls();
    return true;
  } catch (e) {
    showError(e.message);                       // the old dashboard stays as it was
    return false;
  }
}

// ---- layout presets
for (const [key, p] of Object.entries(PRESETS)) $('preset').add(new Option(p.name, key, false, key === firstPreset));
$('preset').onchange = () => { apply(PRESETS[$('preset').value]); select(-1); };

// ---- grid: columns and rows. Fixed cells are dropped so the gauges re-flow.
const reflow = (config) => ({ ...config, gauges: config.gauges.map(({ cell, ...g }) => g) });
$('columns').onchange = () => apply({ ...reflow(cockpit.config), columns: Number($('columns').value) || 1, rows: undefined });
$('rows').onchange = () => apply({ ...reflow(cockpit.config), rows: Number($('rows').value) || undefined });

// ---- add a gauge at the first free cell, or remove the selected one
for (const [type, g] of Object.entries(GAUGES)) $('addType').add(new Option(g.title, type));
$('addGauge').onclick = () => apply({ ...cockpit.config, rows: undefined, gauges: [...cockpit.config.gauges, { type: $('addType').value }] });
$('removeGauge').onclick = () => {
  if (selected < 0) { showError('Click a gauge first, then press Remove selected.'); return; }
  const gauges = cockpit.config.gauges.filter((g, i) => i !== selected);
  if (apply({ ...cockpit.config, gauges })) select(-1);
};

// ---- size: an exact width x height, or "fit": keep the shape, fit the space
$('applySize').onclick = () => {
  if (apply({ ...cockpit.config, size: { width: Number($('width').value), height: Number($('height').value) } }, { keepTrim: true })) $('jsonDialog').close();
};
$('fitSize').onclick = () => {
  if (apply({ ...cockpit.config, size: { aspect: cockpit.layout.width / cockpit.layout.height } }, { keepTrim: true })) $('jsonDialog').close();
};
new ResizeObserver(() => {
  if (document.activeElement === $('width') || document.activeElement === $('height')) return;
  $('width').value = cockpit.layout.width;
  $('height').value = cockpit.layout.height;
}).observe($('panel'));

// ---- JSON editor (a dialog, so the page itself never needs scrolling)
$('openJson').onclick = () => { refreshControls(); $('jsonDialog').showModal(); };
$('closeJson').onclick = () => $('jsonDialog').close();
$('applyJson').onclick = () => { if (apply($('json').value)) $('jsonDialog').close(); };

// ---- drag to swap, click to explain
function select(i) {
  selected = i;
  cockpit.canvases.forEach((c, j) => c.classList.toggle('selected', j === i));
  showAbout(cockpit.config.gauges[i]?.type);
}
enableDragSwap(() => cockpit, {
  onSelect: select,
  onSwap: (a, b) => { apply(swapGauges(cockpit.config, a, b), { keepTrim: true }); select(b); },
});

// ---- knobs, buttons and switches on the gauges change the pretend flight too
cockpit.on('control', (e) => {
  flight.apply(e.changes);
  // a person turned the elevator trim: it is theirs until the preset or layout changes
  if ('elevatorTrim' in e.changes) flight.setTrimByPerson(true);
  if ('gearHandle' in e.changes) flight.setGearByPerson(true);
  if (selected !== e.index) select(e.index);
  syncTrim();
});

// ---- rudder trim (also on the trim gauge's knob)
function syncTrim() {
  const v = Math.round(flight.state.rudderTrim * 100);
  if (document.activeElement !== $('rudderTrim')) $('rudderTrim').value = v;
  $('rudderTrimOut').textContent = v === 0 ? '0' : `${Math.abs(v)}% ${v > 0 ? 'R' : 'L'}`;
  const owner = `trim: ${flight.trimOwner}`;
  if ($('trimOwner').textContent !== owner) $('trimOwner').textContent = owner;
  $('trimOwner').classList.toggle('you', flight.manualTrim);
  const gear = `gear: ${flight.gearOwner}`;
  if ($('gearOwner').textContent !== gear) $('gearOwner').textContent = gear;
  $('gearOwner').classList.toggle('you', flight.manualGear);
}
$('rudderTrim').oninput = () => { flight.apply({ rudderTrim: Number($('rudderTrim').value) / 100 }); syncTrim(); cockpit.update(flight.state); };

// ---- teaching hints (beside the 3D view, never over it)
function hints(s) {
  const out = [];
  const shown = new Set(cockpit.config.gauges.map((g) => g.type));
  if (flight.engineRunning && shown.has('heading')) {
    const dg = headingIndicatorReading(s), off = Math.round(angleDiff(dg, s.compassHeading));
    if (Math.abs(off) >= 3 && Math.abs(s.bank) < 3) out.push(`Heading indicator ${String(Math.round(dg) || 360).padStart(3, '0')}\u00b0, compass ${String(Math.round(s.compassHeading) || 360).padStart(3, '0')}\u00b0: turn its align knob (lower left).`);
  }
  if (s.slip > 0.25 && flight.tendency > 0.1) out.push('Ball right: the left-turning tendency at climb power. Add right rudder trim.');
  else if (s.slip < -0.25 && Math.abs(s.bank) < 5) out.push('Ball left: too much right rudder trim for this speed. Take some out.');
  return out.join(' ');
}

// ---- 3D view: loaded only when switched on, so the page works without WebGL (and the library never needs it)
async function start3d() {
  if (view3d || params.has('flat')) return;
  try {
    const { createFlightView } = await import('./scene3d.js');
    view3d = createFlightView($('plane3d'));
  } catch (err) { console.warn('3D view failed to load:', err.message); }
  if (!view3d) { $('show3d').checked = false; show3d(false); return; }
  view3d.setView($('camera').value);
  view3d.set(flight);
  view3d.start();
  window.demo.view3d = view3d;
}
function show3d(on) {
  $('plane3d').hidden = !on;
  $('view3d').querySelector('.nogl').hidden = on;
  if (on) { if (view3d) view3d.start(); else start3d(); } else view3d?.stop();
}
$('show3d').onchange = () => show3d($('show3d').checked);
$('camera').onchange = () => view3d?.setView($('camera').value);
if (params.has('flat')) { $('show3d').checked = false; show3d(false); }

// ---- the pretend flight
let paused = false;
let last = performance.now();
$('pause').onclick = () => { paused = !paused; $('pause').textContent = paused ? 'Play' : 'Pause'; };
function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  if (!paused) {
    const speed = Number($('speed').value);
    for (let i = 0; i < speed; i++) flight.step(dt);    // several small steps keep 10x smooth and stable
    cockpit.update(flight.state);
  }
  view3d?.set(flight);
  $('phase').textContent = flight.phaseName;
  const h = hints(flight.state);
  if ($('hint').textContent !== h) $('hint').textContent = h;
  showValues(cockpit.state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

refreshControls();
syncTrim();
showAbout(null);
// for the browser test and for poking around in the console
window.demo = { cockpit, flight, PRESETS, apply, select, view3d, start3d, get paused() { return paused; }, set paused(v) { paused = v; } };
if (!params.has('flat')) start3d();
