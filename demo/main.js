// main.js - wires the demo page together: presets, size, JSON editor, drag-to-swap and the pretend flight.

import { mount, PRESETS, swapGauges, GAUGES } from '../src/index.js';
import { createFlight } from './sim.js';
import { enableDragSwap } from './drag.js';
import { showAbout, showValues } from './explain.js';

const $ = (id) => document.getElementById(id);
const now = new Date();
const flight = createFlight({ startTime: now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() });

// Start from ?preset=compact if given, else the six pack.
const params = new URLSearchParams(location.search);
const firstPreset = PRESETS[params.get('preset')] ? params.get('preset') : 'six-pack';
const cockpit = mount($('panel'), PRESETS[firstPreset], { state: flight.state });
let selected = -1;          // index of the clicked gauge in cockpit.config.gauges, -1 = none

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

// A config mistake shows in two places: under the JSON editor and under the layout buttons.
function showError(message) {
  $('jsonError').textContent = message;
  $('layoutError').textContent = message;
}

function apply(config) {
  try {
    cockpit.setConfig(config);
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

// ---- grid: columns and rows. Fixed cells (like the compact preset's) are dropped so the gauges re-flow;
// otherwise a narrower grid would leave some of them off the edge. New columns set rows back to "auto"
// (as many as needed); typing a row count too small for the gauges shows the library's error message.
const reflow = (config) => ({ ...config, gauges: config.gauges.map(({ cell, ...g }) => g) });
$('columns').onchange = () => apply({ ...reflow(cockpit.config), columns: Number($('columns').value) || 1, rows: undefined });
$('rows').onchange = () => apply({ ...reflow(cockpit.config), rows: Number($('rows').value) || undefined });

// ---- add a gauge at the first free cell, or remove the selected one
for (const [type, g] of Object.entries(GAUGES)) $('addType').add(new Option(g.title, type));
$('addGauge').onclick = () => apply({ ...cockpit.config, gauges: [...cockpit.config.gauges, { type: $('addType').value }] });
$('removeGauge').onclick = () => {
  if (selected < 0) { showError('Click a gauge first, then press Remove selected.'); return; }
  const gauges = cockpit.config.gauges.filter((g, i) => i !== selected);
  if (apply({ ...cockpit.config, gauges })) select(-1);
};

// ---- size: an exact width x height, or "fit": keep the shape, follow the page width
$('applySize').onclick = () => {
  apply({ ...cockpit.config, size: { width: Number($('width').value), height: Number($('height').value) } });
};
$('fitSize').onclick = () => {
  apply({ ...cockpit.config, size: { aspect: cockpit.layout.width / cockpit.layout.height } });
};
// dragging the box's corner changes the container's width; the cockpit follows by itself (autoResize),
// we only refresh the numbers
// (but never while someone is typing in them)
new ResizeObserver(() => {
  if (document.activeElement === $('width') || document.activeElement === $('height')) return;
  $('width').value = cockpit.layout.width;
  $('height').value = cockpit.layout.height;
}).observe($('panel'));

// ---- JSON editor
$('applyJson').onclick = () => apply($('json').value);

// ---- drag to swap, click to explain
function select(i) {
  selected = i;
  cockpit.canvases.forEach((c, j) => c.classList.toggle('selected', j === i));
  showAbout(cockpit.config.gauges[i]?.type);
}
enableDragSwap(() => cockpit, {
  onSelect: select,
  onSwap: (a, b) => { apply(swapGauges(cockpit.config, a, b)); select(b); },
});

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
  $('phase').textContent = `Flight: ${flight.phaseName}`;
  showValues(cockpit.state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

refreshControls();
showAbout(null);
// for the browser test and for poking around in the console
window.demo = { cockpit, flight, PRESETS, apply, select, get paused() { return paused; }, set paused(v) { paused = v; } };
