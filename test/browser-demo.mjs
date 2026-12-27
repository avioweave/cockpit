// Browser smoke test for the demo page (headless Chromium via Playwright).
//   python3 -m http.server 8765 &   then   node test/browser-demo.mjs http://127.0.0.1:8765/ [out-dir]
// Loads the demo, checks real pixels on the gauges, switches presets, resizes, drags one gauge onto another
// with the real mouse, edits the JSON, and saves screenshots. Prints a pass/fail count; exits 1 on failure.
// require() honors NODE_PATH (ESM imports don't), so a shared Playwright install works: NODE_PATH=... node ...
import { createRequire } from 'node:module';

// Not a unit test: `node --test test/` loads every file in test/, so do nothing unless run directly with a URL.
if (process.argv[1]?.endsWith('browser-demo.mjs') && process.argv[2]) await run(process.argv[2], process.argv[3] || '.');

async function run(base, out) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  let pass = 0, fail = 0;
  const check = (name, ok, info = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? '  ' + info : ''}`); };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const wait = (ms = 300) => page.waitForTimeout(ms);

  // color of one CSS pixel inside gauge i, (fx, fy) = fraction of the gauge box (0.5, 0.5 = middle)
  const pixel = (i, fx, fy) => page.evaluate(([i, fx, fy]) => {
    const c = demo.cockpit.canvases[i];
    return [...c.getContext('2d').getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data];
  }, [i, fx, fy]);
  const types = () => page.evaluate(() => demo.cockpit.canvases.map((c) => c.dataset.type));

  // ---- 1. loads with the six pack, everything drawn
  await page.goto(base);
  await page.waitForFunction(() => window.demo, null, { timeout: 30000 });
  await wait(800);
  check('six pack: six gauges in the classic order', JSON.stringify(await types()) === JSON.stringify(['airspeed', 'attitude', 'altimeter', 'turn-coordinator', 'heading', 'vertical-speed']), JSON.stringify(await types()));
  const blank = await page.evaluate(() => demo.cockpit.canvases.filter((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const seen = new Set();
    for (let i = 0; i < d.length; i += 4 * 97) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
    return seen.size < 5;
  }).length);
  check('no blank gauges', blank === 0, `${blank} blank`);
  const l = await page.evaluate(() => demo.cockpit.layout);
  check('six pack is 3:2 and at most 960 px wide', l.width === 960 && l.height === 640, `${l.width}x${l.height}`);

  // ---- 2. the pretend flight moves the needles
  const t0 = await page.evaluate(() => demo.flight.elapsed);
  await wait(1500);
  const t1 = await page.evaluate(() => ({ e: demo.flight.elapsed, rpm: demo.cockpit.state.rpm }));
  check('flight runs and feeds the cockpit', t1.e > t0 + 1 && t1.rpm > 100, JSON.stringify({ t0, ...t1 }));

  // fast-forward the pretend flight into a climbing right turn for a realistic picture
  const turning = await page.evaluate(() => {
    demo.paused = true;
    for (let i = 0; i < 60 * 60 * 15 && !(demo.flight.phaseName === 'cruise' && demo.cockpit.state.bank > 12); i++) {
      demo.flight.step(1 / 60); demo.cockpit.state = { ...demo.flight.state };
    }
    demo.cockpit.update(demo.flight.state);
    return { phase: demo.flight.phaseName, bank: demo.cockpit.state.bank };
  });
  await wait();
  check('fast-forward reaches a cruise turn', turning.phase === 'cruise' && turning.bank > 12, JSON.stringify(turning));
  await page.screenshot({ path: `${out}/demo-in-flight.png`, fullPage: true });
  await page.locator('.avw-cockpit').screenshot({ path: `${out}/cockpit-six-pack.png` });   // just the dashboard, for the README

  // ---- 3. attitude: nose up shows sky in the middle of the dial, nose down shows ground
  await page.evaluate(() => { demo.paused = true; demo.cockpit.update({ pitch: 20, bank: 0 }); });
  await wait();
  const up = await pixel(1, 0.5, 0.4);
  await page.evaluate(() => demo.cockpit.update({ pitch: -20 }));
  await wait();
  const down = await pixel(1, 0.5, 0.6);
  check('pitch +20: sky (blue) under the little airplane', up[2] > 150 && up[0] < 90, JSON.stringify(up));
  check('pitch -20: ground (brown) under the little airplane', down[0] > 110 && down[2] < 80, JSON.stringify(down));

  // ---- 4. airspeed needle: at 100 kt it points at 6 o'clock (bottom), white pixels there
  await page.evaluate(() => demo.cockpit.update({ airspeed: 100 }));
  await wait();
  const needle = await pixel(0, 0.5, 0.75);
  check('airspeed 100 kt: needle straight down', needle[0] > 200 && needle[1] > 200 && needle[2] > 200, JSON.stringify(needle));
  await page.screenshot({ path: `${out}/demo-six-pack.png`, fullPage: true });

  // ---- 5. click a gauge -> explanation
  const box = async (i) => page.evaluate((i) => { const r = demo.cockpit.canvases[i].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, i);
  let [x, y] = await box(2);
  await page.mouse.click(x, y);
  await wait();
  const about = await page.evaluate(() => ({ t: document.getElementById('aboutTitle').textContent, rows: document.querySelectorAll('#aboutValues tr').length }));
  check('clicking the altimeter explains it, with live values', about.t === 'Altimeter' && about.rows === 2, JSON.stringify(about));

  // ---- 6. drag airspeed onto altimeter with the real mouse -> they swap
  [x, y] = await box(0);
  const [x2, y2] = await box(2);
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move((x + x2) / 2, y, { steps: 5 }); await page.mouse.move(x2, y2, { steps: 5 });
  await page.mouse.up();
  await wait();
  const swapped = await types();
  check('drag swaps airspeed and altimeter', swapped[0] === 'altimeter' && swapped[2] === 'airspeed', JSON.stringify(swapped));
  check('JSON editor shows the swapped order', (await page.inputValue('#json')).indexOf('"altimeter"') < (await page.inputValue('#json')).indexOf('"airspeed"'));

  // ---- 7. presets
  const shots = { compact: 9, single: 1, wide: 9, trainer: 11 };
  for (const [key, n] of Object.entries(shots)) {
    await page.selectOption('#preset', key);
    await wait(400);
    const t = await types();
    check(`preset ${key}: ${n} gauges`, t.length === n, JSON.stringify(t));
    await page.screenshot({ path: `${out}/demo-${key}.png`, fullPage: true });
    await page.locator('.avw-cockpit').screenshot({ path: `${out}/cockpit-${key}.png` });
  }
  const compactBig = await page.evaluate(() => { demo.apply(demo.PRESETS.compact); return demo.cockpit.layout.items[0]; });
  check('compact: attitude spans 2 x 2 cells', compactBig.type === 'attitude' && compactBig.colSpan === 2 && compactBig.rowSpan === 2);

  // ---- 8. size boxes
  await page.fill('#width', '500'); await page.fill('#height', '300');
  await page.click('#applySize');
  await wait();
  const sized = await page.evaluate(() => { const r = demo.cockpit.root.getBoundingClientRect(); return [r.width, r.height]; });
  check('Set size: dashboard is 500 x 300 px', sized[0] === 500 && sized[1] === 300, JSON.stringify(sized));

  // ---- 9. fit page width, then the container shrinks -> the dashboard follows (ResizeObserver)
  await page.click('#fitSize');
  await wait();
  const wide = await page.evaluate(() => demo.cockpit.layout.width);
  await page.evaluate(() => { document.getElementById('panelBox').style.width = '420px'; });
  await wait(500);
  const narrow = await page.evaluate(() => [demo.cockpit.layout.width, demo.cockpit.layout.height]);
  check('fit width follows the container (wide -> 420 px, same shape)', wide > 600 && narrow[0] === 420 && Math.abs(narrow[1] - 420 * 300 / 500) <= 1, JSON.stringify({ wide, narrow }));
  await page.evaluate(() => { document.getElementById('panelBox').style.width = ''; });

  // ---- 10. JSON editor: a custom config, then a broken one (error shown, dashboard kept)
  await page.fill('#json', JSON.stringify({ size: { width: 600, height: 200 }, columns: 3, gauges: ['clock', 'tachometer', { type: 'flaps', options: { detents: [0, 15, 40] } }] }));
  await page.click('#applyJson');
  await wait();
  check('Apply JSON: custom three-gauge panel', JSON.stringify(await types()) === '["clock","tachometer","flaps"]', JSON.stringify(await types()));
  await page.evaluate(() => demo.cockpit.update({ flaps: 40, rpm: 2400, time: 3 * 3600 }));
  await wait();
  await page.screenshot({ path: `${out}/demo-custom-json.png`, fullPage: true });
  await page.fill('#json', '{ "gauges": ["clock", "warp-drive"] }');
  await page.click('#applyJson');
  await wait();
  const err = await page.textContent('#jsonError');
  check('bad JSON: plain error, old dashboard kept', /unknown gauge type "warp-drive"/.test(err) && (await types()).length === 3, err);

  // ---- 11. a second, embedded cockpit works next to the demo one (the API an embedding app uses)
  const embedded = await page.evaluate(async () => {
    const { mount } = await import('./src/index.js');
    const div = document.createElement('div'); div.style.width = '300px'; document.body.appendChild(div);
    const c = mount(div, { size: { width: 300, height: 150 }, columns: 2, gauges: ['airspeed', 'altimeter'] }, { state: { airspeed: 80 } });
    c.update({ altitude: 1200 }); c.render();
    const ok = c.canvases.length === 2 && c.state.airspeed === 80 && c.state.altitude === 1200 && div.querySelector('.avw-cockpit');
    c.destroy();
    return Boolean(ok) && !div.querySelector('.avw-cockpit');
  });
  check('mount / update / destroy on a second element', embedded);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
