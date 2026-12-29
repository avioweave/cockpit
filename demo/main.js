// main.js - wires the demo page together: presets, size, JSON editor, drag-to-swap, knobs, the pretend flight and
// the optional 3D view.
//
// Address options: ?preset=glass-trainer (any preset key), ?flat=1 (no 3D view), ?view=controls or #controls (opens
// the 3D cockpit controls view; the 0.3.0 names ?view=yoke and #yoke still work).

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
  if (viewName === 'dash') view3d.start();          // the control wheel view may have opened meanwhile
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

// ---- the 3D control wheel view (loaded the first time it opens; the flight's 3D view pauses meanwhile)
let yokeView = null, yokeLoading = null, viewName = 'dash';
async function startYoke() {
  if (yokeView || yokeLoading) return yokeLoading;
  yokeLoading = (async () => {
    try {
      const { createYokeView } = await import('./yoke3d.js');
      yokeView = createYokeView({ canvas: $('yoke3d'), inset: $('yokeInset') });
    } catch (err) { console.warn('3D control wheel failed to load:', err.message); }
    if (!yokeView) { $('yoke').querySelector('.nogl').hidden = false; return null; }
    yokeView.onFrame(showYoke);
    window.demo.yoke = yokeView;
    if (viewName === 'yoke') yokeView.start();
    return yokeView;
  })();
  return yokeLoading;
}
const pct = (v) => Math.round(v * 100);
const dirWord = (deg) => (Math.abs(deg) < 0.2 ? 'level' : deg > 0 ? 'up' : 'down');
const PART_LABELS = { yoke: 'Wheel', throttle: 'Throttle', prop: 'Prop', mixture: 'Mixture', carbHeat: 'Carb heat', flaps: 'Flaps', trim: 'Trim', pedals: 'Pedals' };
const plungerWord = (k, v) => ({ throttle: ['idle', 'full'], prop: ['low rpm', 'high rpm'], mixture: ['cutoff', 'full rich'], carbHeat: ['hot', 'cold'] })[k][v > 0.97 ? 1 : v < 0.03 ? 0 : 2] ?? `${pct(v)} % in`;
const setText = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
function showYoke(info) {
  setText('yokeCaption', info.caption);
  if (info.source !== 'sliders' && info.source !== 'keys') { $('yokePitch').value = pct(info.pitch); $('yokeRoll').value = pct(info.roll); }
  setText('yokePitchOut', String(pct(info.pitch)));
  setText('yokeRollOut', String(pct(info.roll)));
  setText('yokeSource', info.source);
  $('yokeAnimate').setAttribute('aria-pressed', String(info.animating));
  setText('yokeAnimate', info.animating ? 'Stop' : 'Animate');
  // the other parts: outputs, sliders that follow when something else moved the part, Animate buttons
  const src = info.partSource, manual = (p) => src[p] === 'sliders';
  for (const k of ['throttle', 'prop', 'mixture', 'carbHeat']) {
    const id = 'part' + k[0].toUpperCase() + k.slice(1), v = info.engine[k];
    if (!manual(k)) $(id).value = pct(v);
    setText(id + 'Out', plungerWord(k, v));
  }
  if (!manual('flaps')) $('partFlaps').value = info.flaps.target ?? info.flaps.notch;
  if ($('flapStyle').value !== info.flapStyle) $('flapStyle').value = info.flapStyle;
  setText('partFlapsOut', `${Math.round(info.flaps.deg)}\u00b0`);
  setText('flapSwitchOut', info.flapStyle === 'lever' ? `lever ${info.flaps.leverDeg.toFixed(0)}\u00b0` : info.flaps.command > 0 ? 'DOWN' : info.flaps.command < 0 ? 'UP' : 'center');
  if (!manual('trim')) $('partTrim').value = pct(info.trim);
  setText('partTrimOut', Math.abs(info.trim) < 0.03 ? 'neutral' : `${info.trim > 0 ? 'up' : 'down'} ${pct(Math.abs(info.trim))}`);
  if (!manual('pedals')) { $('partYaw').value = pct(info.pedals.yaw); $('partBrakeLeft').value = pct(info.pedals.brakeLeft); $('partBrakeRight').value = pct(info.pedals.brakeRight); }
  setText('partYawOut', Math.abs(info.pedals.yaw) < 0.02 ? 'even' : `${info.pedals.yaw < 0 ? 'left' : 'right'} ${pct(Math.abs(info.pedals.yaw))}`);
  setText('partBrakesOut', info.pedals.brakeLeft + info.pedals.brakeRight < 0.02 ? 'off' : `${pct(info.pedals.brakeLeft)} / ${pct(info.pedals.brakeRight)}`);
  for (const b of document.querySelectorAll('button.anim')) { const on = !!info.partAnimating[b.dataset.anim]; b.setAttribute('aria-pressed', String(on)); setText2(b, on ? 'Stop' : 'Animate'); }
  // one caption per part
  const caps = Object.entries(info.captions).map(([k, c]) => `<li${k === info.lastPart ? ' class="now"' : ''}><b>${PART_LABELS[k]}:</b> ${c}</li>`).join('');
  if ($('partCaptions').innerHTML !== caps) $('partCaptions').innerHTML = caps;
  const e = info.surfaceDeg.elevator, a = info.surfaceDeg.aileron, r = info.needle.rudderDeg;   // aileron + = right aileron up, left down
  const rows = [
    ['Column', `${info.travelCm >= 0 ? 'back' : 'forward'} ${Math.abs(info.travelCm).toFixed(1)} cm`],
    ['Wheel', `${Math.abs(info.rollDeg).toFixed(0)}\u00b0 ${info.rollDeg < -0.5 ? 'left' : info.rollDeg > 0.5 ? 'right' : ''}`],
    ['Elevator', `${Math.abs(e).toFixed(1)}\u00b0 ${dirWord(e)}`],
    ['Left aileron', `${Math.abs(a).toFixed(1)}\u00b0 ${dirWord(-a)}`],
    ['Right aileron', `${Math.abs(a).toFixed(1)}\u00b0 ${dirWord(a)}`],
    ['Rudder', `${Math.abs(r).toFixed(1)}\u00b0 ${Math.abs(r) < 0.2 ? 'centered' : r > 0 ? 'right' : 'left'}`],
    ['Flaps', `${info.needle.flapDeg.toFixed(1)}\u00b0 down`],
    ['Trim tab', `${Math.abs(info.needle.tabDeg).toFixed(1)}\u00b0 ${Math.abs(info.needle.tabDeg) < 0.2 ? 'level' : info.needle.tabDeg > 0 ? 'down' : 'up'}`],
    ['Propeller', `${Math.round(info.needle.rpm)} rpm`],
  ];
  const html = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  if ($('yokeValues').innerHTML !== html) $('yokeValues').innerHTML = html;
}
function setText2(el, t) { if (el.textContent !== t) el.textContent = t; }
function showView(name) {
  viewName = name === 'yoke' ? 'yoke' : 'dash';
  const yoke = viewName === 'yoke';
  $('yoke').hidden = !yoke;
  document.querySelector('main').hidden = yoke;
  document.querySelector('.controls').hidden = yoke;
  $('viewDash').setAttribute('aria-pressed', String(!yoke));
  $('viewYoke').setAttribute('aria-pressed', String(yoke));
  if (yoke) { view3d?.stop(); if (yokeView) yokeView.start(); else startYoke(); }
  else { yokeView?.stop(); if ($('show3d').checked) view3d?.start(); }
  window.demo.view = viewName;
}
$('viewDash').onclick = () => { showView('dash'); history.replaceState(null, '', location.pathname + location.search.replace(/[?&]view=(yoke|controls)/, '')); };
$('viewYoke').onclick = () => { showView('yoke'); history.replaceState(null, '', '#controls'); };
const fromSliders = () => yokeView?.set({ pitch: $('yokePitch').value / 100, roll: $('yokeRoll').value / 100 }, 'sliders');
$('yokePitch').oninput = fromSliders;
$('yokeRoll').oninput = fromSliders;
$('yokeAnimate').onclick = () => yokeView?.animate();
$('yokeCenter').onclick = () => { $('yokePitch').value = 0; $('yokeRoll').value = 0; fromSliders(); };
$('yokeCamera').onchange = () => yokeView?.setView($('yokeCamera').value);
// the other parts' sliders, Animate buttons, flap style and the flap switch's hold buttons
function partFromSlider(el, from = 'sliders') {
  const k = el.dataset.part, v = +el.value;
  if (k === 'flaps') yokeView?.setPart('flaps', v, from);
  else if (k === 'trim') yokeView?.setPart('trim', v / 100, from);
  else if (k === 'yaw' || k === 'brakeLeft' || k === 'brakeRight') yokeView?.setPart('pedals', { [k]: v / 100 }, from);
  else yokeView?.setPart(k, v / 100, from);
}
for (const el of document.querySelectorAll('#yoke input[data-part]')) el.oninput = () => partFromSlider(el);
for (const b of document.querySelectorAll('#yoke button.anim')) b.onclick = () => yokeView?.animatePart(b.dataset.anim);
$('flapStyle').onchange = () => yokeView?.setFlapStyle($('flapStyle').value);
for (const [id, c] of [['flapUp', -1], ['flapDown', 1]]) {
  const b = $(id);
  b.onpointerdown = (e) => { b.setPointerCapture?.(e.pointerId); b.setAttribute('aria-pressed', 'true'); yokeView?.flapSwitchHold(c); };
  b.onpointerup = b.onpointercancel = () => { b.setAttribute('aria-pressed', 'false'); yokeView?.flapSwitchHold(0); };
}
// keys while the 3D view is open (not while typing in a box or moving a slider)
const held = new Set();
function brakeKeys() { if (!yokeView) return; yokeView.setPart('pedals', { brakeLeft: held.has(',') || held.has('b') ? 1 : 0, brakeRight: held.has('.') || held.has('b') ? 1 : 0 }, 'keys'); }
document.addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (held.delete(k) && viewName === 'yoke') brakeKeys(); });
document.addEventListener('keydown', (e) => {
  if (viewName !== 'yoke' || !yokeView || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.('input, select, textarea, dialog')) return;
  const s = yokeView.animating ? yokeView.yoke.state : yokeView.input, k = e.shiftKey ? 0.25 : 0.1;
  const P = yokeView.partInput, key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const part = (name, v) => { e.preventDefault(); yokeView.setPart(name, Math.round(Math.max(name === 'trim' ? -1 : 0, Math.min(1, v)) * 100) / 100, 'keys'); };
  const live = (name) => (yokeView.partAnimating(name) ? (name === 'trim' ? yokeView.trim.value : yokeView.engine.parts[name]?.value ?? P[name]) : P[name]);
  switch (key) {
    case 'PageUp': return part('throttle', live('throttle') + k);
    case 'PageDown': return part('throttle', live('throttle') - k);
    case 'p': return part('prop', live('prop') + k);
    case 'o': return part('prop', live('prop') - k);
    case 'r': return part('mixture', live('mixture') + k);
    case 'l': return part('mixture', live('mixture') - k);
    case 'h': return part('carbHeat', live('carbHeat') > 0.5 ? 0 : 1);
    case 'Home': return part('trim', live('trim') - k);
    case 'End': return part('trim', live('trim') + k);
    case '[': case ']': { e.preventDefault(); const f = yokeView.flap; f.notch(key === ']' ? 1 : -1); yokeView.setPart('flaps', f.state.target ?? f.deg, 'keys'); return; }
    case 'z': case 'x': { e.preventDefault(); const y = yokeView.partAnimating('pedals') ? yokeView.pedals.state.yaw : P.yaw; yokeView.setPart('pedals', { yaw: Math.round(Math.max(-1, Math.min(1, y + (key === 'x' ? k : -k))) * 100) / 100 }, 'keys'); return; }
    case ',': case '.': case 'b': e.preventDefault(); if (!e.repeat) { held.add(key); brakeKeys(); } return;
    default: break;
  }
  let pitch = s.pitch, roll = s.roll;
  if (e.key === 'ArrowDown') pitch += k;            // pull back
  else if (e.key === 'ArrowUp') pitch -= k;         // push forward
  else if (e.key === 'ArrowLeft') roll -= k;
  else if (e.key === 'ArrowRight') roll += k;
  else if (key === 'c') { pitch = 0; roll = 0; }
  else if (key === 'a') { yokeView.animate(); return; }
  else return;
  e.preventDefault();
  pitch = Math.max(-1, Math.min(1, Math.round(pitch * 100) / 100)); roll = Math.max(-1, Math.min(1, Math.round(roll * 100) / 100));
  $('yokePitch').value = pct(pitch); $('yokeRoll').value = pct(roll);
  yokeView.set({ pitch, roll }, 'keys');
});
window.demo.showView = showView;
window.demo.startYoke = startYoke;
if (['yoke', 'controls'].includes(params.get('view')) || ['#yoke', '#controls'].includes(location.hash)) showView('yoke');
