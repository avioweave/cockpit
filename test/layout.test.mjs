// Unit tests for configs and layout:  node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeConfig, swapGauges, parseAspect, ConfigError, computeLayout, placeGauges, PRESETS, GAUGES, VERSION } from '../src/index.js';

test('every preset is a valid config and lays out without overlaps', () => {
  for (const [name, preset] of Object.entries(PRESETS)) {
    const layout = computeLayout(normalizeConfig(preset), { width: 1000 });
    assert.equal(layout.items.length, preset.gauges.length, name);
    for (const a of layout.items) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= layout.width && a.y + a.h <= layout.height, `${name}: ${a.type} inside`);
      for (const b of layout.items) {
        if (a === b) continue;
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        assert.ok(apart, `${name}: ${a.type} and ${b.type} overlap`);
      }
    }
  }
});

test('six pack: classic order, 3 x 2, fixed aspect with maxWidth', () => {
  const layout = computeLayout(normalizeConfig(PRESETS['six-pack']), { width: 1500 });
  assert.deepEqual(layout.items.map((i) => [i.type, i.col, i.row]), [
    ['airspeed', 0, 0], ['attitude', 1, 0], ['altimeter', 2, 0],
    ['turn-coordinator', 0, 1], ['heading', 1, 1], ['vertical-speed', 2, 1],
  ]);
  assert.equal(layout.width, 960);              // 1500 offered, maxWidth 960
  assert.equal(layout.height, 640);             // 3:2
});

test('fixed pixel size, gap and padding give exact cell boxes', () => {
  const cfg = normalizeConfig({ size: { width: 320, height: 110 }, columns: 3, gap: 10, padding: 5, gauges: ['airspeed', 'altimeter', 'clock'] });
  const layout = computeLayout(cfg, { width: 9999 });
  assert.equal(layout.width, 320);
  assert.equal(layout.height, 110);
  assert.deepEqual(layout.items.map((i) => [i.x, i.y, i.w, i.h]), [[5, 5, 97, 100], [112, 5, 97, 100], [218, 5, 97, 100]]);
});

test('aspect only fills the offered width; no size makes square cells', () => {
  let layout = computeLayout(normalizeConfig({ size: { aspect: '16:9' }, gauges: ['clock'] }), { width: 1600 });
  assert.deepEqual([layout.width, layout.height], [1600, 900]);
  layout = computeLayout(normalizeConfig({ columns: 2, gap: 0, padding: 0, gauges: ['clock', 'clock', 'clock'] }), { width: 400 });
  assert.deepEqual([layout.width, layout.height, layout.rows], [400, 400, 2]);
  assert.equal(layout.items[2].w, layout.items[2].h);
});

test('spans and fixed cells: fixed ones first, the rest fill the gaps in reading order', () => {
  const cfg = normalizeConfig({
    columns: 3, rows: 2,
    gauges: [{ type: 'attitude', cell: [2, 1], span: [2, 2] }, 'airspeed', 'altimeter'],
  });
  const { places } = placeGauges(cfg);
  assert.deepEqual(places, [
    { col: 1, row: 0, colSpan: 2, rowSpan: 2 },
    { col: 0, row: 0, colSpan: 1, rowSpan: 1 },
    { col: 0, row: 1, colSpan: 1, rowSpan: 1 },
  ]);
});

test('rows grow when not given; too many gauges for fixed rows is a clear error', () => {
  assert.equal(placeGauges(normalizeConfig({ columns: 2, gauges: ['clock', 'clock', 'clock', 'clock', 'clock'] })).rows, 3);
  assert.throws(() => placeGauges(normalizeConfig({ columns: 2, rows: 1, gauges: ['clock', 'clock', 'clock'] })), /no room for gauges\[2\]/);
  assert.throws(() => placeGauges(normalizeConfig({ columns: 2, gauges: [{ type: 'clock', cell: [1, 1] }, { type: 'fuel', cell: [1, 1] }] })), /overlaps/);
});

test('helpful config errors', () => {
  const bad = (cfg, re) => assert.throws(() => normalizeConfig(cfg), (e) => e instanceof ConfigError && re.test(e.message));
  bad('{ nope', /not valid JSON/);
  bad({}, /"gauges" must be a list/);
  bad({ gauges: ['airspd'] }, /unknown gauge type "airspd". Known types: airspeed/);
  bad({ gauges: [{ type: 'clock', span: [0, 1] }] }, /span must be two whole numbers/);
  bad({ columns: 1.5, gauges: [] }, /columns/);
  bad({ size: { width: -3 }, gauges: [] }, /size.width/);
  bad({ size: { aspect: 'wide' }, gauges: [] }, /not a ratio/);
  assert.equal(normalizeConfig('{"gauges":["clock"]}').gauges[0].type, 'clock');   // JSON text works too
});

test('parseAspect understands the usual ways to write a ratio', () => {
  assert.equal(parseAspect('16:9'), 16 / 9);
  assert.equal(parseAspect('4/3'), 4 / 3);
  assert.equal(parseAspect('1.5'), 1.5);
  assert.equal(parseAspect(2), 2);
});

test('swapGauges trades what is drawn, keeps the places', () => {
  const cfg = normalizeConfig(PRESETS.compact);
  const swapped = swapGauges(cfg, 0, 1);       // big attitude <-> small airspeed
  assert.equal(swapped.gauges[0].type, 'airspeed');
  assert.deepEqual(swapped.gauges[0].span, [2, 2]);
  assert.deepEqual(swapped.gauges[0].cell, [2, 1]);
  assert.equal(swapped.gauges[1].type, 'attitude');
  assert.deepEqual(swapped.gauges[1].span, [1, 1]);
  assert.equal(cfg.gauges[0].type, 'attitude', 'original untouched');
  const a = computeLayout(cfg, { width: 800 }).items.map((i) => [i.x, i.y, i.w, i.h]);
  const b = computeLayout(swapped, { width: 800 }).items.map((i) => [i.x, i.y, i.w, i.h]);
  assert.deepEqual(a, b);
});

test('the 0.1.0 gauges are still registered under the same names', () => {
  for (const t of ['airspeed', 'altimeter', 'attitude', 'clock', 'flaps', 'fuel', 'heading', 'oil', 'tachometer', 'turn-coordinator', 'vertical-speed']) assert.ok(GAUGES[t], t);
  assert.equal(Object.keys(GAUGES).length, 29);
});

test('contain mode: a room height shrinks an aspect layout but never an exact size', () => {
  const a = computeLayout(normalizeConfig({ size: { aspect: '2:1' }, gauges: ['clock'] }), { width: 1000, height: 300 });
  assert.deepEqual([a.width, a.height], [600, 300]);
  const b = computeLayout(normalizeConfig({ size: { width: 500, height: 400 }, gauges: ['clock'] }), { width: 1000, height: 300 });
  assert.deepEqual([b.width, b.height], [500, 400]);
});

test('package.json version matches VERSION in src/index.js', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, VERSION);
  assert.equal(pkg.name, '@lewismoten/avioweave-cockpit');
});
