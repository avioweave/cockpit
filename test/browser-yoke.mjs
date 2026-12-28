// Browser test for the demo's 3D control wheel view (headless Chromium via Playwright).
//   node test/browser-yoke.mjs URL [out-dir] [--swiftshader]
// Opens the Control wheel view from the dashboard, checks the wheel renders, moves it with the real slider keys and
// the arrow keys, fakes a gamepad stick, plays the Animate loop, and measures the AvioWeave Hangar Needle's elevator
// and aileron meshes (world positions, against the centered pose) for the right signs. Saves screenshots.
// Uses the real GPU (Vulkan) by default; pass --swiftshader on machines without one (much slower).
// require() honors NODE_PATH (ESM imports don't), so a shared Playwright install works: NODE_PATH=... node ...
import { createRequire } from 'node:module';

if (process.argv[1]?.endsWith('browser-yoke.mjs') && process.argv[2]) await run(process.argv[2], process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '.');

async function run(base, out) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  let pass = 0, fail = 0;
  const check = (name, ok, info = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? '  ' + info : ''}`); };
  const soft = process.argv.includes('--swiftshader');
  const browser = await chromium.launch({ args: soft ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const noScroll = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);

  // ---- 1. the dashboard still fits; the view switch sits on the header line
  await page.goto(base);
  await page.waitForFunction(() => window.demo?.cockpit);
  check('dashboard: nothing to scroll at 1280x720', await noScroll());
  const hdr = await page.evaluate(() => { const a = document.querySelector('h1').getBoundingClientRect(), b = document.getElementById('viewYoke').getBoundingClientRect(); return [a.top, b.top, a.bottom, b.bottom]; });
  check('header: the view buttons share the title line', hdr[1] < hdr[2] && hdr[3] > hdr[0], JSON.stringify(hdr.map(Math.round)));

  // ---- 2. open the control wheel view
  await page.click('#viewYoke');
  await page.waitForFunction(() => window.demo?.yoke && demo.yoke.frames > 0, null, { timeout: 60000 });
  await page.evaluate(() => demo.yoke.stop());
  check('wheel view: shown, dashboard hidden', await page.evaluate(() => !document.getElementById('yoke').hidden && document.querySelector('main').hidden && document.querySelector('.controls').hidden));
  check('wheel view: nothing to scroll', await noScroll());
  // how much of the middle of the wheel canvas differs from the background (the wheel is drawn)
  const drawn = () => page.evaluate(() => {
    const y = demo.yoke; y.render(0);
    const c = document.createElement('canvas'); c.width = y.canvas.width; c.height = y.canvas.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(y.canvas, 0, 0);
    const d = g.getImageData(c.width * 0.3, c.height * 0.35, c.width * 0.4, c.height * 0.45).data, bg = [0x58, 0x5c, 0x63];
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 50 && d[i + 1] < 50 && d[i + 2] < 55) n++;     // dark grips/hub over the gray panel
    return { dark: n / (d.length / 4), sig: Array.from({ length: 64 }, (_, k) => d[Math.floor((k / 64) * d.length / 4) * 4]) };
  });
  const rest = await drawn();
  check('the wheel renders (dark grips and hub over the gray panel)', rest.dark > 0.04, `${(rest.dark * 100).toFixed(1)}% dark pixels`);

  // Needle's moving surfaces: mean world height of each surface's meshes, minus the centered pose
  const surfaces = () => page.evaluate(() => {
    const p = demo.yoke.plane, grp = p.levels[p.level].group, out = {};
    grp.updateWorldMatrix(true, true);
    for (const n of ['elevator-left-hinge', 'elevator-right-hinge', 'aileron-left-hinge', 'aileron-right-hinge']) {
      const h = grp.getObjectByName(n); if (!h) { out[n] = null; continue; }
      let y = 0, x = 0, c = 0; const v = new p.group.position.constructor();
      h.traverse((o) => { if (!o.isMesh || !o.name.startsWith(n.split('-')[0])) return; const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i += 3) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); y += v.y; x += v.x; c++; } });
      out[n] = { y: y / c, x: x / c };
    }
    return out;
  });
  const setPose = (s) => page.evaluate((s) => { demo.yoke.set(s); return demo.yoke.render(0.05); }, s);
  await setPose({ pitch: 0, roll: 0 });
  const s0 = await surfaces();
  check('Needle: the four surfaces found, left aileron on the pilot\'s left (-x)', Object.values(s0).every(Boolean) && s0['aileron-left-hinge'].x < 0 && s0['aileron-right-hinge'].x > 0);
  const dy = (s, n) => (s[n].y - s0[n].y) * 1000;      // mm

  // ---- 3. sliders (real keys on the focused slider), then measure
  await page.focus('#yokePitch'); await page.keyboard.press('End');
  let info = await page.evaluate(() => demo.yoke.render(0.05));
  const slideZ = await page.evaluate(() => demo.yoke.yoke.group.getObjectByName('yoke-slide').position.z);
  check('pitch slider End: pulled fully back, column 9 cm toward the pilot', info.pitch === 1 && Math.abs(slideZ - 0.09) < 1e-9, `pitch ${info.pitch}, slide ${slideZ}`);
  const back = await drawn();
  check('pulling back changes the picture', back.sig.some((v, i) => Math.abs(v - rest.sig[i]) > 12));
  let s = await surfaces();
  check('pull back: elevator trailing edge UP (both halves)', dy(s, 'elevator-left-hinge') > 5 && dy(s, 'elevator-right-hinge') > 5, `${dy(s, 'elevator-left-hinge').toFixed(1)} / ${dy(s, 'elevator-right-hinge').toFixed(1)} mm, ${info.surfaceDeg.elevator.toFixed(1)} deg`);
  check('pull back: caption', info.caption.startsWith('Pulling back raises the elevator: the nose pitches up'), info.caption);
  check('pull back: caption on the page', (await page.textContent('#yokeCaption')).startsWith('Pulling back raises the elevator'));
  await page.keyboard.press('Home');
  info = await page.evaluate(() => demo.yoke.render(0.05)); s = await surfaces();
  check('push forward: elevator trailing edge DOWN', info.pitch === -1 && dy(s, 'elevator-left-hinge') < -5 && dy(s, 'elevator-right-hinge') < -5, `${dy(s, 'elevator-left-hinge').toFixed(1)} mm`);
  await page.evaluate(() => { const e = document.getElementById('yokePitch'); e.value = 0; e.dispatchEvent(new Event('input')); });
  await page.focus('#yokeRoll'); await page.keyboard.press('Home');
  info = await page.evaluate(() => demo.yoke.render(0.05)); s = await surfaces();
  check('roll slider Home: turned fully left (90 deg)', info.roll === -1 && info.rollDeg === -90);
  check('roll left: LEFT aileron UP, RIGHT aileron DOWN', dy(s, 'aileron-left-hinge') > 5 && dy(s, 'aileron-right-hinge') < -5, `left ${dy(s, 'aileron-left-hinge').toFixed(1)} mm, right ${dy(s, 'aileron-right-hinge').toFixed(1)} mm`);
  check('roll left: caption and readout', info.caption.includes('raises the left aileron') && /Left aileron\s*18\.0° up/.test(await page.textContent('#yokeValues')), info.caption);
  await page.keyboard.press('End');
  info = await page.evaluate(() => demo.yoke.render(0.05)); s = await surfaces();
  check('roll right: RIGHT aileron UP, LEFT aileron DOWN', info.roll === 1 && dy(s, 'aileron-right-hinge') > 5 && dy(s, 'aileron-left-hinge') < -5);

  // ---- 4. arrow keys (focus off the sliders)
  await page.click('#yokeCenter');
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft');
  info = await page.evaluate(() => demo.yoke.render(0.05));
  check('keys: Down x3 pulls back 0.3, Left x2 turns left 0.2', Math.abs(info.pitch - 0.3) < 1e-9 && Math.abs(info.roll + 0.2) < 1e-9 && info.source === 'keys', `${info.pitch}, ${info.roll}, ${info.source}`);
  check('keys: the sliders follow', (await page.inputValue('#yokePitch')) === '30' && (await page.inputValue('#yokeRoll')) === '-20');
  await page.keyboard.press('c');

  // ---- 5. a gamepad stick (faked Gamepad API): stick back = pull back
  info = await page.evaluate(() => {
    const real = navigator.getGamepads.bind(navigator);
    navigator.getGamepads = () => [{ id: 'test pad', axes: [-0.5, 1, 0, 0], buttons: [] }];
    const r = demo.yoke.render(0.05);
    navigator.getGamepads = real; demo.yoke.render(0.05);
    return r;
  });
  check('gamepad: stick back + left moves the wheel', info.source === 'gamepad' && info.pitch === 1 && info.roll === -0.5, `${info.source} ${info.pitch} ${info.roll}`);

  // ---- 6. Animate: the loop really loops, and the Needle follows with the right sign the whole way
  await page.click('#yokeAnimate');
  const anim = await page.evaluate(() => {
    const y = demo.yoke, p = y.plane, grp = p.levels[p.level].group, out = { animating: y.animating, maxP: -9, minP: 9, maxR: -9, minR: 9, loops: 0, wrong: 0, samples: 0 };
    y.animTime = 0;
    const hy = (n) => { const h = grp.getObjectByName(n); let s = 0, c = 0; h.updateWorldMatrix(true, true); h.traverse((o) => { if (o.isMesh) { const a = o.geometry.attributes.position, v = o.position.clone(); for (let i = 0; i < a.count; i += 7) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); s += v.y; c++; } } }); return s / c; };
    y.animate(false); y.set({ pitch: 0, roll: 0 }); y.render(0); y.animate(true); y.animTime = 0;
    const base = { el: hy('elevator-left-hinge'), al: hy('aileron-left-hinge'), ar: hy('aileron-right-hinge') };
    for (let i = 0; i < 400; i++) {
      const r = y.render(0.05);
      out.maxP = Math.max(out.maxP, r.pitch); out.minP = Math.min(out.minP, r.pitch); out.maxR = Math.max(out.maxR, r.roll); out.minR = Math.min(out.minR, r.roll);
      if (Math.abs(r.pitch) > 0.3) { out.samples++; if (Math.sign(hy('elevator-left-hinge') - base.el) !== Math.sign(r.pitch)) out.wrong++; }
      if (Math.abs(r.roll) > 0.3) { out.samples++; if (Math.sign(hy('aileron-left-hinge') - base.al) !== -Math.sign(r.roll) || Math.sign(hy('aileron-right-hinge') - base.ar) !== Math.sign(r.roll)) out.wrong++; }
    }
    out.loops = Math.floor(y.animTime / 17.6); out.stillAnimating = y.animating;
    return out;
  });
  check('Animate: pulls fully back, pushes fully forward, rolls fully left and right', anim.animating && anim.maxP > 0.99 && anim.minP < -0.99 && anim.maxR > 0.99 && anim.minR < -0.99, JSON.stringify(anim));
  check('Animate: loops (20 s played = more than one 17.6 s loop) and keeps going', anim.loops >= 1 && anim.stillAnimating);
  check('Animate: Needle surfaces follow with the right sign at every sample', anim.samples > 100 && anim.wrong === 0, `${anim.samples} samples, ${anim.wrong} wrong`);
  check('Animate button reads Stop while playing', (await page.textContent('#yokeAnimate')) === 'Stop');
  await page.click('#yokeAnimate');
  check('Animate stops', !(await page.evaluate(() => demo.yoke.animating)));

  // ---- 7. screenshots: 3/4, full back and full forward from the side, rolled, the Needle inset
  const shot = async (name, pose, view) => {
    await page.evaluate(([p, v]) => { demo.yoke.setView(v); demo.yoke.set(p, 'app'); demo.yoke.render(0.05); }, [pose, view]);
    await page.waitForTimeout(100);
    await page.screenshot({ path: `${out}/${name}.png` });
  };
  await shot('yoke-quarter', { pitch: 0, roll: 0 }, 'quarter');
  await shot('yoke-pulled-back', { pitch: 1, roll: 0 }, 'side');
  await shot('yoke-pushed-forward', { pitch: -1, roll: 0 }, 'side');
  await shot('yoke-rolled-left', { pitch: 0, roll: -1 }, 'quarter');
  await page.locator('#yokeInset').screenshot({ path: `${out}/yoke-inset-rolled-left.png` });
  await shot('yoke-pilot-back-right', { pitch: 1, roll: 0.6 }, 'pilot');
  await page.locator('#yokeInset').screenshot({ path: `${out}/yoke-inset-back-right.png` });
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.waitForTimeout(300);
  await shot('yoke-demo-1440', { pitch: 0.6, roll: -0.5 }, 'quarter');

  // ---- 8. back to the dashboard
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.click('#viewDash');
  await page.waitForTimeout(300);
  check('back to the dashboard: shown, wheel view hidden and stopped, nothing to scroll', await page.evaluate(() => !document.querySelector('main').hidden && document.getElementById('yoke').hidden && !demo.yoke.running) && await noScroll());

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
