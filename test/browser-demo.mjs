// Browser smoke test for the demo page (headless Chromium via Playwright).
//   python3 -m http.server 8765 &   then   node test/browser-demo.mjs http://127.0.0.1:8765/ [out-dir]
// Loads the demo, checks real pixels on the gauges and in the 3D view, turns knobs and flips switches with the real
// mouse, switches presets at two window sizes (no page scrolling), resizes, drags one gauge onto another, edits the
// JSON, and saves screenshots plus gauge sheets. Prints a pass/fail count; exits 1 on failure.
// require() honors NODE_PATH (ESM imports don't), so a shared Playwright install works: NODE_PATH=... node ...
import { createRequire } from 'node:module';

// Not a unit test: `node --test` may load every file in test/, so do nothing unless run directly with a URL.
if (process.argv[1]?.endsWith('browser-demo.mjs') && process.argv[2]) await run(process.argv[2], process.argv[3] || '.');

async function run(base, out) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  let pass = 0, fail = 0;
  const check = (name, ok, info = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? '  ' + info : ''}`); };
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 760 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const wait = (ms = 300) => page.waitForTimeout(ms);

  const types = () => page.evaluate(() => demo.cockpit.canvases.map((c) => c.dataset.type));
  const indexOf = async (type) => (await types()).indexOf(type);
  // color of one CSS pixel inside gauge i, (fx, fy) = fraction of the gauge box (0.5, 0.5 = middle)
  const pixel = (i, fx, fy) => page.evaluate(([i, fx, fy]) => {
    const c = demo.cockpit.canvases[i];
    return [...c.getContext('2d').getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data];
  }, [i, fx, fy]);
  // page point of a point in gauge units (dial units for round gauges, frame units for rectangular ones)
  const pointOf = (type, x, y) => page.evaluate(async ([type, x, y]) => {
    const { frameOf } = await import('./src/index.js');
    const i = demo.cockpit.canvases.findIndex((c) => c.dataset.type === type);
    const r = demo.cockpit.canvases[i].getBoundingClientRect(), f = frameOf(type);
    const s = f ? Math.min(r.width / f.width, r.height / f.height) : Math.min(r.width, r.height) / 2 / 108;
    return f ? [r.left + r.width / 2 + (x - f.width / 2) * s, r.top + r.height / 2 + (y - f.height / 2) * s]
      : [r.left + r.width / 2 + x * s, r.top + r.height / 2 + y * s];
  }, [type, x, y]);
  const center = async (i) => page.evaluate((i) => { const r = demo.cockpit.canvases[i].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, i);
  const noScroll = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);
  const fastForward = (until) => page.evaluate((until) => {
    demo.paused = true;
    const test = new Function('s', 'f', `return ${until};`);
    for (let i = 0; i < 60 * 60 * 30 && !test(demo.flight.state, demo.flight); i++) demo.flight.step(1 / 60);
    demo.cockpit.update(demo.flight.state);
    return { phase: demo.flight.phaseName, ...demo.flight.state };
  }, until);
  // fraction of bright white pixels (the airplane's paint) in the middle of the 3D view
  const planePixels = () => page.evaluate(() => {
    const v = demo.view3d; if (!v) return -1;
    v.render(0.05);
    const c = document.createElement('canvas'); c.width = v.canvas.width; c.height = v.canvas.height;
    const g = c.getContext('2d'); g.drawImage(v.canvas, 0, 0);
    const d = g.getImageData(c.width * 0.25, c.height * 0.2, c.width * 0.5, c.height * 0.6).data;
    let white = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) white++;
    return white / (d.length / 4);
  });

  // ---- 1. loads with the classic trainer, everything drawn, nothing to scroll
  await page.goto(base);
  await page.waitForFunction(() => window.demo && window.demo.view3d, null, { timeout: 60000 });
  await wait(800);
  const t0types = await types();
  check('classic trainer: 16 gauges, six pack in the standard T', t0types.length === 16 && t0types.slice(1, 4).join() === 'airspeed,attitude,altimeter' && t0types[7] === 'heading', JSON.stringify(t0types));
  const blank = await page.evaluate(() => demo.cockpit.canvases.filter((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const seen = new Set();
    for (let i = 0; i < d.length; i += 4 * 97) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
    return seen.size < 5;
  }).length);
  check('no blank gauges', blank === 0, `${blank} blank`);
  check('1440 x 760: no page scrolling', await noScroll());

  // ---- 2. the pretend flight moves the needles
  const e0 = await page.evaluate(() => demo.flight.elapsed);
  await wait(1500);
  const e1 = await page.evaluate(() => ({ e: demo.flight.elapsed, frames: demo.view3d.state.frames }));
  check('flight runs, 3D view draws frames', e1.e > e0 + 1 && e1.frames > 0, JSON.stringify(e1));

  // ---- 3. knobs, buttons and switches with the real mouse; the cockpit emits 'control'
  await page.evaluate(() => { demo.paused = true; window.controlEvents = []; demo.cockpit.on('control', (e) => window.controlEvents.push({ c: e.control, t: e.type, ch: e.changes })); });
  const baro0 = await page.evaluate(() => demo.cockpit.state.baro);
  let [kx, ky] = await pointOf('altimeter', -84, 84);
  await page.mouse.click(kx + 5, ky);
  await page.mouse.click(kx + 5, ky);
  await page.keyboard.down('Shift'); await page.mouse.click(kx - 5, ky); await page.keyboard.up('Shift');
  await wait();
  const baro1 = await page.evaluate(() => ({ s: demo.cockpit.state.baro, f: demo.flight.state.baro, ev: window.controlEvents.length }));
  check('altimeter knob: two clicks up, one Shift click down = -0.08 inHg; flight follows; events fired', Math.abs(baro1.s - (baro0 - 0.08)) < 1e-6 && baro1.f === baro1.s && baro1.ev === 3, JSON.stringify({ baro0, ...baro1 }));
  const dg0 = await page.evaluate(() => demo.cockpit.state.dgError);
  [kx, ky] = await pointOf('heading', -84, 84);
  await page.mouse.move(kx, ky);
  await page.mouse.wheel(0, -100); await wait(100); await page.mouse.wheel(0, -100);
  await wait();
  const dg1 = await page.evaluate(() => demo.cockpit.state.dgError);
  check('heading indicator align knob: mouse wheel turns the card (dgError +2)', Math.abs(dg1 - dg0 - 2) < 1e-6, `${dg0} -> ${dg1}`);
  check('the page did not scroll from the wheel on a knob', await page.evaluate(() => scrollY === 0));
  const sw = await page.evaluate(() => demo.flight.state.master);
  const msw = await page.evaluate(async () => { const { controlsOf } = await import('./src/index.js'); const c = controlsOf('switches')[0]; return [c.x, c.y]; });
  [kx, ky] = await pointOf('switches', ...msw);
  await page.mouse.click(kx, ky);
  await wait();
  check('master switch click toggles state.master', (await page.evaluate(() => demo.flight.state.master)) === (sw ? 0 : 1));
  await page.mouse.click(kx, ky);
  [kx, ky] = await pointOf('clock', 84, -84);
  await page.mouse.click(kx, ky);
  await wait();
  check('clock ET button starts the stopwatch', (await page.evaluate(() => demo.cockpit.state.timerRunning)) === 1);
  [kx, ky] = await pointOf('vor', -84, 84);
  const obs0 = await page.evaluate(() => demo.cockpit.state.navCourse);
  await page.keyboard.down('Shift'); await page.mouse.click(kx + 5, ky); await page.keyboard.up('Shift');
  await wait();
  check('VOR OBS knob: Shift click turns the course 10 degrees', (await page.evaluate(() => demo.cockpit.state.navCourse)) === (obs0 + 10) % 360);
  const about = await page.evaluate(() => document.getElementById('aboutTitle').textContent);
  check('turning a knob explains its gauge', about === 'VOR / CDI', about);

  // ---- 4. left-turning tendency: ball right in the climb, rudder trim centers it
  await page.evaluate(() => { demo.flight.apply({ rudderTrim: 0 }); });
  let st = await fastForward("f.phaseName === 'climb' && f.phaseTime > 25");
  const slipNoTrim = st.slip;
  await page.fill('#rudderTrim', '50'); await page.dispatchEvent('#rudderTrim', 'input');
  st = await fastForward("f.phaseName === 'climb' && f.phaseTime > 45");
  check('climb: ball right without trim, near center with 50% right rudder trim', slipNoTrim > 0.3 && Math.abs(st.slip) < 0.12, JSON.stringify({ slipNoTrim, trimmed: st.slip, trim: st.rudderTrim }));
  await page.waitForFunction(() => document.getElementById('rudderTrimOut').textContent === '50% R');
  check('rudder trim readout', true);
  await page.evaluate(() => { demo.flight.apply({ rudderTrim: 0 }); document.getElementById('rudderTrim').value = 0; });

  // ---- 5. pixels: attitude sky/ground, airspeed needle; the 3D airplane is in view
  st = await fastForward("Math.abs(s.bank) > 12 && s.altitude > 1500");
  await wait(400);
  check('fast-forward reaches a climbing turn at TWILL', st.phase === 'climb' && st.bank > 12, JSON.stringify({ phase: st.phase, bank: st.bank }));
  const white = await planePixels();
  check('3D view: the airplane is in the middle of the picture', white > 0.004, `white fraction ${white.toFixed(4)}`);
  await page.screenshot({ path: `${out}/demo-classic-trainer-1440.png` });
  await page.locator('.avw-cockpit').screenshot({ path: `${out}/cockpit-classic-trainer.png` });
  await page.locator('#view3d').screenshot({ path: `${out}/view3d-cruise.png` });
  await page.evaluate(() => { window.inFlight = { ...demo.flight.state }; });
  const ai = await indexOf('attitude');
  await page.evaluate(() => demo.cockpit.update({ pitch: 20, bank: 0, attitudeAdjust: 0 }));
  await wait();
  const up = await pixel(ai, 0.5, 0.4);
  await page.evaluate(() => demo.cockpit.update({ pitch: -20 }));
  await wait();
  const down = await pixel(ai, 0.5, 0.6);
  check('pitch +20: sky (blue) under the little airplane', up[2] > 150 && up[0] < 90, JSON.stringify(up));
  check('pitch -20: ground (brown) under the little airplane', down[0] > 110 && down[2] < 80, JSON.stringify(down));
  const asi = await indexOf('airspeed');
  await page.evaluate(() => demo.cockpit.update({ airspeed: 100 }));
  await wait();
  const needle = await pixel(asi, 0.5, 0.75);
  check('airspeed 100 kt: needle straight down', needle[0] > 200 && needle[1] > 200 && needle[2] > 200, JSON.stringify(needle));

  // ---- 6. click a gauge (not on a knob) -> explanation
  let [x, y] = await center(await indexOf('altimeter'));
  await page.mouse.click(x, y - 20);
  await wait();
  const ab = await page.evaluate(() => ({ t: document.getElementById('aboutTitle').textContent, rows: document.querySelectorAll('#aboutValues tr').length }));
  check('clicking the altimeter explains it, with live values', ab.t === 'Altimeter' && ab.rows === 2, JSON.stringify(ab));

  // ---- 7. drag airspeed onto altimeter with the real mouse -> they swap
  [x, y] = await center(asi);
  const [x2, y2] = await center(await indexOf('altimeter'));
  await page.mouse.move(x, y - 20); await page.mouse.down();
  await page.mouse.move((x + x2) / 2, y, { steps: 5 }); await page.mouse.move(x2, y2 - 20, { steps: 5 });
  await page.mouse.up();
  await wait();
  const swapped = await types();
  check('drag swaps airspeed and altimeter', swapped[asi] === 'altimeter' && swapped[asi + 2] === 'airspeed', JSON.stringify(swapped.slice(0, 5)));

  // ---- 8. presets at two window sizes: no page scrolling, screenshots
  const counts = { 'glass-trainer': 10, 'classic-trainer': 16, 'six-pack': 6, trainer: 11, compact: 9, single: 1, wide: 9 };
  for (const [w, h] of [[1440, 760], [1280, 700]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [key, n] of Object.entries(counts)) {
      await page.selectOption('#preset', key);
      await page.evaluate(() => demo.cockpit.update(window.inFlight));
      await wait(350);
      const t = await types();
      const ok = await noScroll();
      check(`${w}x${h} preset ${key}: ${n} gauges, no page scrolling`, t.length === n && ok, `${t.length} gauges, scroll ok ${ok}`);
      if (key === 'glass-trainer' || key === 'classic-trainer') {
        await page.screenshot({ path: `${out}/demo-${key}-${w}.png` });
        if (w === 1440) await page.locator('.avw-cockpit').screenshot({ path: `${out}/cockpit-${key}.png` });
      } else if (w === 1440) await page.locator('.avw-cockpit').screenshot({ path: `${out}/cockpit-${key}.png` });
    }
  }
  await page.setViewportSize({ width: 1440, height: 760 });
  // glass panel: the PFD's knobs work too, the MFD's range key changes the map
  await page.selectOption('#preset', 'glass-trainer');
  await wait(300);
  const range0 = await page.evaluate(() => demo.cockpit.state.mapRange);
  const rk = await page.evaluate(async () => { const { controlsOf } = await import('./src/index.js'); const c = controlsOf('mfd').find((k) => k.id === 'rangeOut'); return [c.x, c.y]; });
  [x, y] = await pointOf('mfd', ...rk);
  await page.mouse.click(x, y);
  await wait();
  check('MFD RNG + zooms the map out', (await page.evaluate(() => demo.cockpit.state.mapRange)) > range0);
  const hk = await page.evaluate(async () => { const { controlsOf } = await import('./src/index.js'); const c = controlsOf('autopilot').find((k) => k.id === 'hdg'); return [c.x, c.y]; });
  [x, y] = await pointOf('autopilot', ...hk);
  await page.mouse.click(x, y);
  await wait();
  const ap = await page.evaluate(() => ({ on: demo.flight.state.apOn, hdg: demo.flight.state.apHdg, nav: demo.flight.state.apNav }));
  check('autopilot HDG key: engages HDG mode in the pretend flight', ap.on === 1 && ap.hdg === 1 && ap.nav === 0, JSON.stringify(ap));
  await page.evaluate(() => demo.flight.apply({ apHdg: 0, apNav: 1 }));
  // glass trainer fills the panel area at 1440 x 760: little empty space below the dashboard
  const fill = await page.evaluate(() => { const p = document.getElementById('panel').getBoundingClientRect(), r = demo.cockpit.root.getBoundingClientRect(); return { gap: Math.round(p.bottom - r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; });
  check('glass trainer at 1440x760: under 60 px empty below the panel', fill.gap < 60, JSON.stringify(fill));

  // elevator trim: the pretend pilot trims until a person turns the knob; then it is theirs until the layout changes
  check('trim owner starts as the autopilot', (await page.textContent('#trimOwner')) === 'trim: autopilot');
  const ek = await page.evaluate(async () => { const { controlsOf } = await import('./src/index.js'); const c = controlsOf('trim').find((k) => k.id === 'elevator'); return [c.x, c.y]; });
  [x, y] = await pointOf('trim', ...ek);
  await page.keyboard.down('Shift'); await page.mouse.click(x - 4, y); await page.keyboard.up('Shift');
  await wait();
  const mine = await page.evaluate(() => demo.flight.state.elevatorTrim);
  await page.evaluate(() => { for (let i = 0; i < 60 * 90; i++) demo.flight.step(1 / 60); demo.cockpit.update(demo.flight.state); });
  await wait();
  const trimNow = await page.evaluate(() => ({ t: demo.flight.state.elevatorTrim, owner: document.getElementById('trimOwner').textContent }));
  check('turning the elevator trim knob hands trim to the person ("trim: you"); 90 s later it is unchanged', trimNow.owner === 'trim: you' && trimNow.t === mine, JSON.stringify({ mine, ...trimNow }));
  await page.selectOption('#preset', 'classic-trainer');
  await page.selectOption('#preset', 'glass-trainer');
  await wait();
  check('a new preset gives trim back ("trim: autopilot")', (await page.textContent('#trimOwner')) === 'trim: autopilot');

  // ---- landing gear lights (Lewis: "landing lights are green when wheels are up"): classic trainer + gear lights,
  // in cruise with the gear up; the handle is a person's from the first click
  await page.selectOption('#preset', 'classic-trainer');
  await page.selectOption('#addType', 'gear-lights');
  await page.click('#addGauge');
  await wait();
  await fastForward("f.phaseName === 'cruise' && f.phaseTime > 5");
  await wait();
  const lamp = (name) => page.evaluate(async (name) => {
    const { LAMPS } = await import('./src/gauges/gear-lights.js');
    const { frameOf } = await import('./src/index.js');
    const c = demo.cockpit.canvases.find((k) => k.dataset.type === 'gear-lights');
    const f = frameOf('gear-lights'), [ux, uy] = LAMPS[name];
    const s = Math.min(c.width / f.width, c.height / f.height);
    const d = c.getContext('2d').getImageData(Math.round(c.width / 2 + (ux - f.width / 2) * s), Math.round(c.height / 2 + (uy - f.height / 2) * s), 1, 1).data;
    return [d[0], d[1], d[2]];
  }, name);
  const isGreen = (p) => p[1] > 180 && p[0] < 120;
  const isRed = (p) => p[0] > 200 && p[1] < 100;
  const isDark = (p) => Math.max(...p) < 60 && Math.max(...p) - Math.min(...p) < 15;     // dark and gray, not dim green
  const lamps = async () => ({ nose: await lamp('nose'), left: await lamp('left'), right: await lamp('right'), transit: await lamp('transit') });
  const stepGear = (s) => page.evaluate((s) => { for (let i = 0; i < s * 60; i++) demo.flight.step(1 / 60); demo.cockpit.update(demo.flight.state); demo.cockpit.render(); return [demo.flight.state.gearNose, demo.flight.state.gearLeft, demo.flight.state.gearHandle]; }, s);
  await page.evaluate(() => demo.cockpit.render());
  let L = await lamps();
  check('cruise, gear up: three greens dark (gray), red dark', ['nose', 'left', 'right', 'transit'].every((k) => isDark(L[k])), JSON.stringify(L));
  const handle = await page.evaluate(async () => { const { controlsOf } = await import('./src/index.js'); const c = controlsOf('gear-lights')[0]; return [c.x, c.y]; });
  [x, y] = await pointOf('gear-lights', ...handle);
  await page.mouse.click(x, y);                                 // handle DOWN
  check('clicking the gear handle puts it down', (await page.evaluate(() => demo.flight.state.gearHandle)) === 1);
  await stepGear(2); await wait();
  L = await lamps();
  check('handle down, 2 s: red IN TRANSIT lit, no green yet', isRed(L.transit) && !isGreen(L.nose) && !isGreen(L.left) && !isGreen(L.right), JSON.stringify(L));
  await page.screenshot({ path: `${out}/gear-transit.png`, clip: await page.evaluate(() => { const r = demo.cockpit.canvases.find((k) => k.dataset.type === 'gear-lights').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }) });
  let legs = await stepGear(7); await wait();
  L = await lamps();
  check('handle down, 9 s: three green, red off', isGreen(L.nose) && isGreen(L.left) && isGreen(L.right) && isDark(L.transit), JSON.stringify({ L, legs }));
  await page.screenshot({ path: `${out}/gear-down.png`, clip: await page.evaluate(() => { const r = demo.cockpit.canvases.find((k) => k.dataset.type === 'gear-lights').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }) });
  check('gear owner after a click: "gear: you"', (await page.textContent('#gearOwner')) === 'gear: you');
  await page.mouse.click(x, y);                                 // handle UP
  check('clicking the gear handle again puts it up', (await page.evaluate(() => demo.flight.state.gearHandle)) === 0);
  await stepGear(2); await wait();
  L = await lamps();
  check('handle up, 2 s: red lit, greens dark', isRed(L.transit) && ['nose', 'left', 'right'].every((k) => isDark(L[k])), JSON.stringify(L));
  legs = await stepGear(7); await wait();
  L = await lamps();
  check('handle up, 9 s: all three greens and the red dark', ['nose', 'left', 'right', 'transit'].every((k) => isDark(L[k])) && legs[0] === 0 && legs[1] === 0, JSON.stringify({ L, legs }));
  await page.screenshot({ path: `${out}/gear-up.png`, clip: await page.evaluate(() => { const r = demo.cockpit.canvases.find((k) => k.dataset.type === 'gear-lights').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }) });
  const appr = await fastForward("f.phaseName === 'approach' && f.phaseTime > 20");
  check('on approach the pretend pilot does not override the person\'s handle (stays up)', appr.gearHandle === 0 && appr.gearNose === 0, JSON.stringify({ phase: appr.phase, h: appr.gearHandle, n: appr.gearNose }));
  const gm = await page.evaluate(() => { demo.view3d.set(demo.flight); demo.view3d.render(0.02); return demo.view3d.state.model.gear; });
  check('3D Needle (retractable) gets the same gear state: up', gm.nose === 0 && gm.left === 0 && gm.right === 0, JSON.stringify(gm));
  await page.selectOption('#preset', 'glass-trainer');
  await wait();
  check('a new preset gives the gear back ("gear: autopilot")', (await page.textContent('#gearOwner')) === 'gear: autopilot');

  // the 3D airplane: each avionics bus and light follows its own switch
  const buses = await page.evaluate(() => {
    const out = [];
    for (const [a1, a2] of [[1, 0], [0, 1], [1, 1]]) {
      demo.flight.apply({ master: 1, avionics1: a1, avionics2: a2, beacon: a1, strobe: a2 });
      demo.view3d.set(demo.flight); demo.view3d.render(0.02);
      const m = demo.view3d.state.model;
      out.push([m.avionicsBus1, m.avionicsBus2, m.lights.beacon, m.lights.strobe]);
    }
    return out;
  });
  check('3D model: AVIONICS 1 -> bus 1 only, AVIONICS 2 -> bus 2 only, beacon and strobe each their own', JSON.stringify(buses) === JSON.stringify([[true, false, true, false], [false, true, false, true], [true, true, true, true]]), JSON.stringify(buses));

  // ---- 9. size (in the dialog), then fit and follow the container
  await page.selectOption('#preset', 'compact');
  await wait(300);
  await page.click('#openJson');
  await page.fill('#width', '500'); await page.fill('#height', '300');
  await page.click('#applySize');
  await wait();
  const sized = await page.evaluate(() => { const r = demo.cockpit.root.getBoundingClientRect(); return [r.width, r.height]; });
  check('Set size: dashboard is 500 x 300 px', sized[0] === 500 && sized[1] === 300, JSON.stringify(sized));
  await page.click('#openJson');
  await page.click('#fitSize');
  await wait();
  const wide = await page.evaluate(() => demo.cockpit.layout.width);
  await page.evaluate(() => { document.getElementById('panelBox').style.width = '420px'; });
  await page.waitForFunction(() => demo.cockpit.layout.width === 420, null, { timeout: 8000 }).catch(() => {});
  const narrow = await page.evaluate(() => [demo.cockpit.layout.width, demo.cockpit.layout.height]);
  check('fit follows the container (wide -> 420 px, same shape)', wide > 600 && narrow[0] === 420 && Math.abs(narrow[1] - 420 * 300 / 500) <= 1, JSON.stringify({ wide, narrow }));
  await page.evaluate(() => { document.getElementById('panelBox').style.width = ''; });

  // ---- 10. JSON editor: a custom config, then a broken one (error shown, dashboard kept)
  await page.click('#openJson');
  await page.fill('#json', JSON.stringify({ size: { width: 600, height: 200 }, columns: 3, gauges: ['clock', 'tachometer', { type: 'flaps', options: { detents: [0, 15, 40] } }] }));
  await page.click('#applyJson');
  await wait();
  check('Apply JSON: custom three-gauge panel, dialog closes', JSON.stringify(await types()) === '["clock","tachometer","flaps"]' && !(await page.evaluate(() => document.getElementById('jsonDialog').open)), JSON.stringify(await types()));
  await page.click('#openJson');
  await page.fill('#json', '{ "gauges": ["clock", "warp-drive"] }');
  await page.click('#applyJson');
  await wait();
  const err = await page.textContent('#jsonError');
  check('bad JSON: plain error, old dashboard kept', /unknown gauge type "warp-drive"/.test(err) && (await types()).length === 3, err);
  await page.click('#closeJson');

  // ---- 11. layout controls: columns, rows, add and remove a gauge
  await page.selectOption('#preset', 'six-pack');
  await wait(300);
  await page.fill('#columns', '2'); await page.dispatchEvent('#columns', 'change');
  await wait();
  let g = await page.evaluate(() => ({ c: demo.cockpit.layout.columns, r: demo.cockpit.layout.rows, n: demo.cockpit.canvases.length, rows: document.getElementById('rows').value }));
  check('Columns 2: six gauges re-flow into 2 x 3, rows box says auto', g.c === 2 && g.r === 3 && g.n === 6 && g.rows === '', JSON.stringify(g));
  await page.fill('#rows', '2'); await page.dispatchEvent('#rows', 'change');
  await wait();
  const roomErr = await page.textContent('#layoutError');
  check('Rows 2 with six gauges in 2 columns: plain error, layout kept', /no room/.test(roomErr) && (await page.evaluate(() => demo.cockpit.layout.rows)) === 3, roomErr);
  await page.fill('#columns', '4'); await page.dispatchEvent('#columns', 'change');
  await page.selectOption('#addType', 'hsi');
  await page.click('#addGauge');
  await page.selectOption('#addType', 'adf');
  await page.click('#addGauge');
  await wait();
  g = await page.evaluate(() => ({ t: demo.cockpit.canvases.map((c) => c.dataset.type), r: demo.cockpit.layout.rows, err: document.getElementById('layoutError').textContent }));
  check('Add gauge: HSI and ADF fill the 4 x 2 grid', g.t.length === 8 && g.t[6] === 'hsi' && g.t[7] === 'adf' && g.r === 2 && g.err === '', JSON.stringify(g));
  [x, y] = await center(0);
  await page.mouse.click(x, y - 20);
  await page.click('#removeGauge');
  await wait();
  g = await page.evaluate(() => demo.cockpit.canvases.map((c) => c.dataset.type));
  check('Remove selected: the clicked gauge (airspeed) is gone', g.length === 7 && !g.includes('airspeed'), JSON.stringify(g));

  // the README's page picture: classic trainer in a climbing turn, the heading indicator clicked and explained
  await page.selectOption('#preset', 'classic-trainer');
  await page.evaluate(() => demo.cockpit.update(window.inFlight));
  [x, y] = await center(await indexOf('heading'));
  await page.mouse.click(x, y);
  await page.evaluate(() => { demo.view3d.render(0.05); });
  await wait();
  await page.screenshot({ path: `${out}/demo.png` });

  // ---- 12. gauge sheets: every gauge big, at three readings, six gauges per sheet, for looking by eye
  const nSheets = await page.evaluate(async () => {
    const { drawGauge, GAUGES, frameOf } = await import('./src/index.js');
    const base = { master: 1, avionics1: 1, avionics2: 1 };
    const readings = [
      { ...base, airspeed: 0, verticalSpeed: 500, oilTemp: 150, oilPressure: 60, fuelLeft: 13, fuelRight: 13, rpm: 0, altitude: 750, turnRate: 3, slip: 0.4, heading: 45, dgError: 8, compassHeading: 47, headingBug: 60, time: 36000, flaps: 0, pitch: 5, bank: 15, navCourse: 30, navBearing: 36, glideslope: 0.4, adfBearing: 30, adfCard: 45, amps: 25, volts: 24.2, suction: 4.9, egt: 1300, cht: 300, manifold: 22, fuelFlow: 8, elevatorTrim: 0.2, rudderTrim: 0.5, magnetos: 3, apOn: 1, apNav: 1, apVs: 1, vsBug: 700, altitudeBug: 3000, fdPitch: 8, fdBank: 20, posX: 0.5, posY: 2, timerRunning: 1, timerStart: 35900, airspeedTrend: 6 },
      { ...base, airspeed: 110, verticalSpeed: -800, oilTemp: 245, oilPressure: 115, fuelLeft: 26, fuelRight: 2, rpm: 2400, altitude: 3500, turnRate: -3, slip: -1, heading: 270, dgError: -20, compassHeading: 265, headingBug: 250, time: 50000, flaps: 30, pitch: -10, bank: -30, navCourse: 90, navBearing: 280, adfBearing: 200, adfCard: 270, amps: -40, volts: 28, suction: 3, egt: 1650, cht: 470, manifold: 30, fuelFlow: 16, elevatorTrim: -1, rudderTrim: -1, aileronTrim: 1, magnetos: 0, apOn: 1, apHdg: 1, apAlt: 1, altitudeBug: 3500, gearHandle: 0, gearNose: 0.5, gearLeft: 0.4, gearRight: 0.6, posX: 3, posY: -3, mapRange: 10, mapTrackUp: 1, fdBank: -10, fdPitch: -5, airspeedTrend: -8 },
      { ...base, master: 0, airspeed: 65, verticalSpeed: 1000, oilTemp: 50, oilPressure: 0, fuelLeft: 0, fuelRight: 26, rpm: 3500, altitude: 12500, turnRate: 0, slip: 0, heading: 0, time: 0, flaps: 10, pitch: 0, bank: 0, magnetos: 4, annunciatorTest: 1, gearHandle: 0, gearNose: 0, gearLeft: 0, gearRight: 0, manifold: 29.9 },
    ];
    const size = 260, all = Object.keys(GAUGES), per = 6;
    for (let k = 0; k * per < all.length; k++) {
      const types = all.slice(k * per, k * per + per);
      const widths = types.map((t) => { const f = frameOf(t); return f ? Math.round(size * Math.max(1, f.width / f.height)) : size; });
      const sheet = document.createElement('canvas');
      sheet.id = `sheet${k}`; sheet.className = 'sheet';
      sheet.width = widths.reduce((a, b) => a + b, 0); sheet.height = readings.length * size;
      Object.assign(sheet.style, { position: 'absolute', left: '0', top: '0', zIndex: 99 });
      const ctx = sheet.getContext('2d');
      ctx.fillStyle = '#16191d'; ctx.fillRect(0, 0, sheet.width, sheet.height);
      readings.forEach((r, row) => { let x = 0; types.forEach((t, col) => { ctx.save(); ctx.translate(x, row * size); drawGauge(ctx, widths[col], size, t, r); ctx.restore(); x += widths[col]; }); });
      document.body.appendChild(sheet);
    }
    return Math.ceil(all.length / per);
  });
  await page.setViewportSize({ width: 3000, height: 900 });
  for (let k = 0; k < nSheets; k++) {
    await page.evaluate((k) => document.querySelectorAll('.sheet').forEach((s) => { s.style.display = s.id === `sheet${k}` ? 'block' : 'none'; }), k);
    await page.locator(`#sheet${k}`).screenshot({ path: `${out}/gauge-sheet-${k + 1}.png` });
    await page.evaluate((k) => document.getElementById(`sheet${k}`).remove(), k);
  }
  await page.setViewportSize({ width: 1440, height: 760 });
  check(`gauge sheets saved (${nSheets})`, nSheets === 5);

  // ---- 13. embedding: the full entry point, and the core with only the gauges you pass (tree-shaken use)
  const embedded = await page.evaluate(async () => {
    const { mount } = await import('./src/index.js');
    const div = document.createElement('div'); div.style.width = '300px'; document.body.appendChild(div);
    const c = mount(div, { size: { width: 300, height: 150 }, columns: 2, gauges: ['airspeed', 'altimeter'] }, { state: { airspeed: 80 } });
    const seen = [];
    c.on('control', (e) => seen.push(e.changes));
    c.update({ altitude: 1200 }); c.render();
    const changes = c.operate(1, 'baro', { delta: 1 });
    const ok = c.canvases.length === 2 && c.state.airspeed === 80 && c.state.altitude === 1200 && Math.abs(c.state.baro - 29.93) < 1e-9 && seen.length === 1 && changes.baro;
    c.destroy();
    return Boolean(ok) && !div.querySelector('.avw-cockpit');
  });
  check('mount / update / operate a knob / control event / destroy on a second element', embedded);
  const core = await page.evaluate(async () => {
    const core = await import('./src/core.js');
    const vsi = (await import('./src/gauges/vertical-speed.js')).default;
    const div = document.createElement('div'); document.body.appendChild(div);
    const c = core.mount(div, { size: { width: 200, height: 200 }, columns: 1, gauges: ['vertical-speed'] }, { gauges: [vsi] });
    const ok = c.canvases.length === 1 && core.GAUGES['vertical-speed'] === vsi;
    c.destroy(); div.remove();
    return ok;
  });
  check('core entry point + one gauge passed in options.gauges', core);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
