// Tree shaking, the package exports map, every gauge at its extremes, options merging, and the presets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve, relative, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAUGES, ALL_GAUGES, PRESETS, drawGauge, mergeOptions, normalizeConfig, computeLayout, DEFAULT_STATE } from '../src/index.js';
import { fakeContext } from './fake-canvas.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gaugeDir = join(root, 'src', 'gauges');
const gaugeFiles = readdirSync(gaugeDir).filter((f) => f.endsWith('.js') && !['all.js', 'index.js', 'registry.js'].includes(f));

// Every file a module pulls in through static imports/re-exports (what a bundler would include).
function walk(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) {
    const spec = m[1] || m[2];
    if (spec.startsWith('.')) walk(resolve(dirname(file), spec), seen);
  }
  return seen;
}
const gaugesIn = (files) => [...files].filter((f) => f.startsWith(gaugeDir + '/') && !f.endsWith('registry.js')).map((f) => relative(gaugeDir, f));

test('tree shaking: importing one gauge pulls in no other gauge file', () => {
  for (const f of gaugeFiles) {
    const pulled = gaugesIn(walk(join(gaugeDir, f)));
    assert.deepEqual(pulled, [f], `${f} pulls in ${pulled.join(', ')}`);
  }
});

test('tree shaking: the core pulls in no gauge; core + airspeed pulls in only airspeed', () => {
  assert.deepEqual(gaugesIn(walk(join(root, 'src', 'core.js'))), []);
  const both = walk(join(root, 'src', 'core.js'));
  walk(join(gaugeDir, 'airspeed.js'), both);
  assert.deepEqual(gaugesIn(both), ['airspeed.js']);
  // and the opt-in list really is everything
  assert.equal(gaugesIn(walk(join(gaugeDir, 'all.js'))).length, gaugeFiles.length + 1);   // + all.js itself
});

test('package.json: sideEffects false, one export per gauge, every export path exists', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.sideEffects, false);
  for (const f of gaugeFiles) {
    const name = f.replace(/\.js$/, '');
    assert.equal(pkg.exports[`./gauges/${name}`], `./src/gauges/${f}`, `exports ./gauges/${name}`);
  }
  for (const [key, target] of Object.entries(pkg.exports)) assert.ok(existsSync(join(root, target)), `${key} -> ${target}`);
  assert.equal(pkg.exports['./core'], './src/core.js');
  assert.equal(pkg.exports['./gauges/all'], './src/gauges/all.js');
});

test('every gauge file is in the opt-in list and registered by the full entry point', () => {
  assert.equal(ALL_GAUGES.length, gaugeFiles.length);
  assert.deepEqual(Object.keys(GAUGES).sort(), gaugeFiles.map((f) => f.replace(/\.js$/, '')).sort());
});

test('every gauge draws at the minimum, middle and maximum of everything it reads, in odd boxes', () => {
  for (const g of Object.values(GAUGES)) {
    const at = (v) => Object.fromEntries(g.reads.map((k) => [k, v]));
    const states = [at(-1e5), at(0), at(1e5), { ...DEFAULT_STATE, ...at(0.5), master: 1, avionics1: 1 }, { ...DEFAULT_STATE, ...at(null) }];
    for (const state of states) {
      for (const [w, h] of [[260, 260], [400, 120], [90, 300], [12, 12]]) {
        const ctx = fakeContext();
        drawGauge(ctx, w, h, g.type, state);
        assert.equal(ctx.depth, 0, `${g.type} save/restore`);
        for (const c of ctx.calls) for (const a of c.args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${g.type}.${c.fn} got ${a}`);
      }
    }
  }
});

test('options merge: config options win, nested objects merge, arrays replace, defaults untouched', () => {
  for (const g of Object.values(GAUGES)) {
    const merged = mergeOptions(g.options, {});
    assert.deepEqual(merged, g.options, `${g.type} defaults pass through`);
    assert.notEqual(merged, g.options, 'a copy');
  }
  const egt = mergeOptions(GAUGES['egt-cht'].options, { cht: { max: 600 } });
  assert.equal(egt.cht.max, 600); assert.equal(egt.cht.min, 100);
  assert.deepEqual(mergeOptions(GAUGES.annunciator.options, { lights: [{ label: 'X', field: 'volts', below: 1 }] }).lights.length, 1);
  assert.equal(GAUGES.annunciator.options.lights.length, 8, 'defaults untouched');
  const ctx = fakeContext();
  drawGauge(ctx, 300, 300, 'suction', { suction: 5 }, { arcs: [{ from: 1, to: 2, color: '#123456' }] });
  assert.ok(ctx.calls.some((c) => c.strokeStyle === '#123456'));
});

test('presets: classic and glass trainers have the instruments they should, all presets lay out', () => {
  const types = (k) => PRESETS[k].gauges.map((g) => (typeof g === 'string' ? g : g.type));
  for (const t of ['airspeed', 'attitude', 'altimeter', 'turn-coordinator', 'heading', 'vertical-speed', 'compass', 'tachometer', 'oil', 'fuel', 'suction', 'ammeter', 'vor', 'clock', 'switches']) {
    assert.ok(types('classic-trainer').includes(t), `classic trainer has ${t}`);
  }
  // the standard T: attitude top middle, airspeed left of it, altimeter right, heading below the attitude
  const cell = (k, t) => PRESETS[k].gauges.find((g) => g.type === t).cell;
  const att = cell('classic-trainer', 'attitude');
  assert.deepEqual(cell('classic-trainer', 'airspeed'), [att[0] - 1, att[1]]);
  assert.deepEqual(cell('classic-trainer', 'altimeter'), [att[0] + 1, att[1]]);
  assert.deepEqual(cell('classic-trainer', 'heading'), [att[0], att[1] + 1]);
  for (const t of ['pfd', 'mfd', 'attitude', 'airspeed', 'altimeter', 'compass', 'trim', 'switches']) assert.ok(types('glass-trainer').includes(t), `glass trainer has ${t}`);
  for (const k of ['six-pack', 'trainer', 'compact', 'single', 'wide']) assert.ok(PRESETS[k], `kept ${k}`);
  for (const [k, p] of Object.entries(PRESETS)) {
    const layout = computeLayout(normalizeConfig(p), { width: 1000, height: 600 });
    assert.ok(layout.height <= 600, `${k} fits the room's height in contain mode`);
  }
});
