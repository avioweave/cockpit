// Browser test for the demo's 3D cockpit controls console (headless Chromium via Playwright).
//   node test/browser-console.mjs URL [out-dir] [--swiftshader]
// Opens the 3D view, drives every part with its real slider keys, the keyboard and a faked gamepad, plays each
// part's Animate loop, and measures both the part's mesh and the matching AvioWeave Hangar Needle surface (world
// positions against the rest pose) for the right sign: throttle/prop/mixture/carb heat -> propeller rpm, flaps ->
// flap trailing edges down, trim -> trim tab trailing edge down for nose up, pedals -> rudder trailing edge left for
// left pedal, toe brakes tip only their own pedal. Saves the screenshots listed at the end.
// Uses the real GPU (Vulkan) by default; pass --swiftshader on machines without one (much slower).
// require() honors NODE_PATH (ESM imports don't), so a shared Playwright install works: NODE_PATH=... node ...
import { createRequire } from 'node:module';

if (process.argv[1]?.endsWith('browser-console.mjs') && process.argv[2]) await run(process.argv[2], process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '.');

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

  await page.goto(base);
  await page.waitForFunction(() => window.demo?.cockpit);
  const partsLoaded = () => page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('/src/three/plunger.js')));
  const before = await partsLoaded();
  await page.click('#viewYoke');
  await page.waitForFunction(() => window.demo?.yoke && demo.yoke.frames > 0, null, { timeout: 60000 });
  await page.evaluate(() => demo.yoke.stop());
  check('3D view: shown, nothing to scroll at 1280x720', await page.evaluate(() => !document.getElementById('yoke').hidden) && await noScroll());
  check('the 3D parts load only when the view opens (the dashboard never fetches them)', !before && await partsLoaded());

  // ---- measuring helpers (run in the page)
  await page.evaluate(() => {
    const W = window;
    W.frame = (n = 1, dt = 0.05) => { let r; for (let i = 0; i < n; i++) r = demo.yoke.render(dt); return r; };
    // mean world position of a Needle part's meshes (by hinge name; meshes whose name starts with the mesh prefix)
    W.needlePart = (hinge, prefix) => {
      const p = demo.yoke.plane, g = p.levels[p.level].group; g.updateWorldMatrix(true, true);
      const h = g.getObjectByName(hinge); if (!h) return null;
      const v = new p.group.position.constructor(); let x = 0, y = 0, z = 0, c = 0;
      h.traverse((o) => { if (!o.isMesh || !o.name.startsWith(prefix)) return; const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i += 3) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); x += v.x; y += v.y; z += v.z; c++; } });
      return { x: x / c, y: y / c, z: z / c };
    };
    // the same, in another hinge's frame (the trim tab rides on the left elevator: its deflection is relative to it)
    W.needlePartIn = (hinge, prefix, frameHinge) => {
      const p = demo.yoke.plane, g = p.levels[p.level].group; g.updateWorldMatrix(true, true);
      const h = g.getObjectByName(hinge), f = g.getObjectByName(frameHinge); if (!h || !f) return null;
      const inv = f.matrixWorld.clone().invert(), v = new p.group.position.constructor(); let y = 0, c = 0;
      h.traverse((o) => { if (!o.isMesh || !o.name.startsWith(prefix)) return; const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i += 3) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv); y += v.y; c++; } });
      return y / c;
    };
    W.tabRel = () => needlePartIn('trim-tab-hinge', 'trim-tab', 'elevator-left-hinge');
    W.anchor = (obj) => { const v = new demo.yoke.plane.group.position.constructor(); obj.updateWorldMatrix(true, false); obj.getWorldPosition(v); return { x: v.x, y: v.y, z: v.z }; };
  });
  const evalp = (f, a) => page.evaluate(f, a);

  // ---- 1. engine plungers via their sliders (real keys): the knob slides, the propeller rpm follows
  const knobZ = (k) => evalp((k) => { frame(); return anchor(demo.yoke.engine.parts[k].anchors.knob).z; }, k);
  const rpm = () => evalp(() => frame(2).needle.rpm);
  const z0 = await knobZ('throttle'), r0 = await rpm();
  await page.focus('#partThrottle'); await page.keyboard.press('End');
  const z1 = await knobZ('throttle'), r1 = await rpm();
  check('throttle slider End: knob pushed in 8 cm, Needle prop rpm up', Math.abs(z0 - z1 - 0.08) < 1e-6 && r1 > r0 + 1500, `knob ${((z0 - z1) * 100).toFixed(1)} cm in, rpm ${r0} -> ${r1}`);
  check('throttle: Needle prop blurs into a disc at full rpm', await evalp(() => demo.yoke.plane.view.propDisc > 0.9));
  check('throttle: caption', (await evalp(() => frame().captions.throttle)).startsWith('Throttle in: full power') && (await page.textContent('#yokeCaption')).startsWith('Throttle in'));
  const zpIn = await knobZ('prop');
  await page.focus('#partProp'); await page.keyboard.press('Home');
  const zp = await knobZ('prop'), rp = await rpm();
  check('prop slider Home: blue knob pulled out 7.5 cm, governor drops rpm to 2100', Math.abs(zp - zpIn - 0.075) < 1e-6 && rp === 2100, `${((zp - zpIn) * 100).toFixed(2)} cm, rpm ${rp}`);
  await page.keyboard.press('End');
  await page.focus('#partMixture'); await page.keyboard.press('Home');
  const rm = await rpm();
  check('mixture slider Home: idle cutoff, the propeller stops', rm === 0 && (await evalp(() => frame().captions.mixture)).includes('idle cutoff'), `rpm ${rm}`);
  await page.keyboard.press('End');
  const rFull = await rpm();
  await page.focus('#partCarbHeat'); await page.keyboard.press('Home');
  const rHeat = await rpm(), zc = await knobZ('carbHeat');
  check('carb heat slider Home: pulled out 6 cm, rpm drops about 100', rFull - rHeat >= 80 && rFull - rHeat <= 120 && zc > 0.06, `rpm ${rFull} -> ${rHeat}`);
  await page.keyboard.press('End');

  // ---- 2. flaps: the switch's preselect drives the motor; tab DOWN while running; Needle flaps go down
  const flapY = () => evalp(() => { const l = needlePart('flap-left-hinge', 'flap-left'), r = needlePart('flap-right-hinge', 'flap-right'); return l && r ? { l: l.y, r: r.y } : null; });
  const f0 = await flapY();
  await page.focus('#partFlaps'); await page.keyboard.press('End');
  const running = await evalp(() => { const i = frame(4); return { cmd: i.flaps.command, tabY: anchor(demo.yoke.flapSwitch.anchors.tab).y - demo.yoke.flapSwitch.group.position.y }; });
  check('flap slider End (30): the switch goes DOWN while the motor runs', running.cmd === 1 && running.tabY < -0.004, JSON.stringify(running));
  const flapsDone = await evalp(() => frame(200));
  const f30 = await flapY();
  check('flaps reach 30 and the switch centers (hold)', flapsDone.flaps.deg === 30 && flapsDone.flaps.command === 0 && Math.abs(flapsDone.needle.flapDeg - 30) < 1e-6, `${flapsDone.flaps.deg} deg, Needle ${flapsDone.needle.flapDeg}`);
  check('Needle: both flap trailing edges went DOWN', f0 && f30 && f30.l < f0.l - 0.02 && f30.r < f0.r - 0.02, `${((f30.l - f0.l) * 1000).toFixed(0)} / ${((f30.r - f0.r) * 1000).toFixed(0)} mm`);
  check('flap indicator pointer at the bottom mark (30)', await evalp(() => Math.abs(demo.yoke.flapSwitch.state.indicator + 0.024) < 1e-9));
  check('flaps caption', flapsDone.captions.flaps.startsWith('Flaps 30\u00b0 (full)'));
  // hold buttons: UP held runs the flaps up
  await evalp(() => demo.yoke.flapSwitchHold(-1));
  const upHeld = await evalp(() => frame(20));
  await evalp(() => demo.yoke.flapSwitchHold(0));
  check('flap switch held UP: flaps run up, caption says so', upHeld.flaps.command === -1 && upHeld.flaps.deg < 30 && upHeld.captions.flaps.startsWith('Flap switch UP'), `${upHeld.flaps.deg.toFixed(1)} deg`);
  // lever style
  await page.selectOption('#flapStyle', 'lever');
  await evalp(() => { const e = document.getElementById('partFlaps'); e.value = 0; e.dispatchEvent(new Event('input')); frame(60); });
  const g0 = await evalp(() => anchor(demo.yoke.flapLever.anchors.grip).y);
  await page.focus('#partFlaps'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  const lev = await evalp(() => frame(60));
  const g20 = await evalp(() => anchor(demo.yoke.flapLever.anchors.grip).y);
  check('flap lever: two notches = 20, the handle comes up, Needle flaps 20', lev.flapStyle === 'lever' && lev.flaps.deg === 20 && g20 > g0 + 0.05 && Math.abs(lev.needle.flapDeg - 20) < 1e-6, `grip +${((g20 - g0) * 100).toFixed(1)} cm, ${lev.flapStyle} ${lev.flaps.deg} deg, Needle ${lev.needle.flapDeg}, slider ${await page.inputValue('#partFlaps')}`);
  check('flap lever shown, switch hidden', await evalp(() => demo.yoke.flapLever.group.visible && !demo.yoke.flapSwitch.group.visible));
  await page.selectOption('#flapStyle', 'switch');
  await evalp(() => { demo.yoke.setPart('flaps', 0); frame(200); });

  // ---- 3. trim: End = full nose up: the wheel's top rolls aft, the tab's trailing edge goes DOWN
  const tab0 = await evalp(() => { frame(2); return tabRel(); }), elev0 = await evalp(() => needlePart('elevator-left-hinge', 'elevator').y);
  const top0 = await evalp(() => anchor(demo.yoke.trim.anchors.wheelTop));
  await page.focus('#partTrim'); await page.keyboard.press('End');
  const trimInfo = await evalp(() => frame(2));
  const tab1 = await evalp(() => tabRel()), elev1 = await evalp(() => needlePart('elevator-left-hinge', 'elevator').y);
  await page.focus('#partTrim');
  await evalp(() => { const e = document.getElementById('partTrim'); e.value = 15; e.dispatchEvent(new Event('input')); frame(2); });
  const topSmall = await evalp(() => anchor(demo.yoke.trim.anchors.wheelTop));
  check('trim slider End: nose up, Needle trim tab trailing edge DOWN (against its elevator)', trimInfo.trim === 1 && tab1 < tab0 - 0.005 && trimInfo.needle.tabDeg > 19, `tab ${((tab1 - tab0) * 1000).toFixed(1)} mm, ${trimInfo.needle.tabDeg.toFixed(1)} deg`);
  check('trim: the tab holds the elevator trailing edge UP (nose up) with the wheel centered', elev1 > elev0 + 0.002, `${((elev1 - elev0) * 1000).toFixed(1)} mm`);
  check('trim wheel: nose-up trim rolls the top of the wheel aft (toward the pilot and down the slope)', topSmall.z > top0.z, `${((topSmall.z - top0.z) * 1000).toFixed(1)} mm`);
  check('trim caption', trimInfo.captions.trim.startsWith('Nose-up trim 100 %'));
  await evalp(() => { const e = document.getElementById('partTrim'); e.value = 0; e.dispatchEvent(new Event('input')); frame(2); });

  // ---- 4. pedals: left rudder = left pedal forward, rudder trailing edge LEFT (-x); toe brakes on their own
  const rud0 = await evalp(() => { frame(2); return needlePart('rudder-hinge', 'rudder').x; });
  const ped0 = await evalp(() => ({ l: anchor(demo.yoke.pedals.anchors.pedalLeft).z, r: anchor(demo.yoke.pedals.anchors.pedalRight).z }));
  await page.focus('#partYaw'); await page.keyboard.press('Home');
  const yawInfo = await evalp(() => frame(2));
  const rudL = await evalp(() => needlePart('rudder-hinge', 'rudder').x);
  const ped1 = await evalp(() => ({ l: anchor(demo.yoke.pedals.anchors.pedalLeft).z, r: anchor(demo.yoke.pedals.anchors.pedalRight).z }));
  check('rudder slider Home: left pedal 8 cm forward, right pedal 8 cm back', Math.abs(ped0.l - ped1.l - 0.08) < 1e-6 && Math.abs(ped1.r - ped0.r - 0.08) < 1e-6);
  check('Needle: rudder trailing edge swings LEFT for left pedal', yawInfo.controls.rudder === -1 && rudL < rud0 - 0.02 && yawInfo.needle.rudderDeg < -24, `${((rudL - rud0) * 1000).toFixed(0)} mm, ${yawInfo.needle.rudderDeg.toFixed(1)} deg`);
  await page.keyboard.press('End');
  const rudR = await evalp(() => { frame(2); return needlePart('rudder-hinge', 'rudder').x; });
  check('Needle: rudder trailing edge swings RIGHT for right pedal', rudR > rud0 + 0.02);
  check('yoke and pedals share one controls record', await evalp(() => { demo.yoke.set({ pitch: 0.5, roll: -0.5 }); const c = frame().controls; demo.yoke.set({ pitch: 0, roll: 0 }); return c.elevator === 0.5 && c.aileron === -0.5 && c.rudder === 1; }));
  await evalp(() => { const e = document.getElementById('partYaw'); e.value = 0; e.dispatchEvent(new Event('input')); frame(2); });
  const toe0 = await evalp(() => ({ l: anchor(demo.yoke.pedals.anchors.toeLeft), r: anchor(demo.yoke.pedals.anchors.toeRight) }));
  await page.focus('#partBrakeLeft'); await page.keyboard.press('End');
  const brakeInfo = await evalp(() => frame(2));
  const toe1 = await evalp(() => ({ l: anchor(demo.yoke.pedals.anchors.toeLeft), r: anchor(demo.yoke.pedals.anchors.toeRight) }));
  check('left toe brake: the left pedal top tips forward, the right one stays', toe0.l.z - toe1.l.z > 0.02 && Math.abs(toe1.r.z - toe0.r.z) < 1e-9 && brakeInfo.pedals.brakeLeft === 1, `${((toe0.l.z - toe1.l.z) * 100).toFixed(1)} cm`);
  check('brake caption', brakeInfo.captions.pedals.includes('Left toe brake 100 %'));
  await page.keyboard.press('Home');

  // ---- 5. keyboard (focus off the sliders) and a faked gamepad
  await page.evaluate(() => document.activeElement?.blur());
  await evalp(() => { for (const [id, v] of [['partThrottle', 0]]) { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input')); } frame(); });
  await page.keyboard.press('PageUp'); await page.keyboard.press('PageUp');
  await page.keyboard.press(']');
  await page.keyboard.press('x'); await page.keyboard.press('x'); await page.keyboard.press('x');
  await page.keyboard.press('End');
  await page.keyboard.down(',');
  const keys = await evalp(() => frame(2));
  check('keys: PgUp x2 = throttle 20 % in, ] = flaps to 10, X x3 = right rudder 0.3, End = nose-up trim, , = left brake', Math.abs(keys.engine.throttle - 0.2) < 1e-9 && keys.flaps.target === 10 && Math.abs(keys.pedals.yaw - 0.3) < 1e-9 && keys.trim > 0 && keys.pedals.brakeLeft === 1, JSON.stringify({ t: keys.engine.throttle, f: keys.flaps.target, y: keys.pedals.yaw, trim: keys.trim, b: keys.pedals.brakeLeft }));
  await page.keyboard.up(',');
  check('keys: letting go of , releases the brake; the sliders follow keys', (await evalp(() => frame().pedals.brakeLeft)) === 0 && (await page.inputValue('#partThrottle')) === '20' && (await page.inputValue('#partYaw')) === '30');
  const pad = await evalp(() => {
    const real = navigator.getGamepads.bind(navigator);
    navigator.getGamepads = () => [{ id: 'test pad', axes: [0, 0, -0.6, -1], buttons: Array.from({ length: 16 }, (_, i) => ({ value: i === 6 ? 0.7 : 0, pressed: i === 6 })) }];
    const before = demo.yoke.partInput.throttle, r = frame(10, 0.05);
    navigator.getGamepads = real; frame();
    return { yaw: r.pedals.yaw, bl: r.pedals.brakeLeft, thr: r.engine.throttle, before, src: r.partSource.pedals };
  });
  check('gamepad: right stick left = left rudder, stick up = throttle in, left trigger = left brake', Math.abs(pad.yaw + 0.6) < 1e-9 && Math.abs(pad.bl - 0.7) < 1e-9 && pad.thr > pad.before + 0.2 && pad.src === 'gamepad', JSON.stringify(pad));

  // ---- 6. Animate per part: each loops through its range and the Needle follows with the right sign
  await evalp(() => { const y = demo.yoke; y.setPart('throttle', 0); y.setPart('trim', 0); y.setPart('pedals', { yaw: 0, brakeLeft: 0, brakeRight: 0 }); y.setPart('flaps', 0); frame(200); });
  for (const part of ['throttle', 'prop', 'mixture', 'carbHeat']) {
    await evalp((part) => { demo.yoke.setPart('throttle', part === 'throttle' ? 0 : 1); frame(); }, part);   // full throttle shows the prop and carb heat
    await page.click(`button.anim[data-anim="${part}"]`);
    const r = await evalp((part) => { let lo = 9, hi = -9, rpmLo = 1e9, rpmHi = -1; for (let i = 0; i < 130; i++) { const f = frame(1, 0.05); const v = f.engine[part]; lo = Math.min(lo, v); hi = Math.max(hi, v); rpmLo = Math.min(rpmLo, f.needle.rpm); rpmHi = Math.max(rpmHi, f.needle.rpm); } return { lo, hi, rpmLo, rpmHi, label: document.querySelector(`button.anim[data-anim="${part}"]`).textContent, on: demo.yoke.partAnimating(part) }; }, part);
    check(`Animate ${part}: full stroke both ways, rpm changes, button reads Stop`, r.lo < 0.001 && r.hi > 0.999 && r.rpmHi - r.rpmLo > 50 && r.label === 'Stop' && r.on, JSON.stringify(r));
    await page.click(`button.anim[data-anim="${part}"]`);
  }
  await evalp(() => { const y = demo.yoke; for (const k of ['throttle', 'prop', 'mixture', 'carbHeat']) y.setPart(k, k === 'throttle' ? 0 : 1); frame(); });
  await page.click('button.anim[data-anim="flaps"]');
  const fa = await evalp(() => { const seen = []; let wrong = 0; const base = needlePart('flap-left-hinge', 'flap-left').y; for (let i = 0; i < 440; i++) { const f = frame(1, 0.05); if (f.flaps.atNotch && f.flaps.command === 0 && seen[seen.length - 1] !== f.flaps.deg) seen.push(f.flaps.deg); if (f.flaps.deg > 3 && !(needlePart('flap-left-hinge', 'flap-left').y < base)) wrong++; if (Math.abs(f.needle.flapDeg - f.flaps.deg) > 1e-6) wrong++; } return { seen, wrong }; });
  check('Animate flaps: 0, 10, 20, 30, back to 0; the Needle flaps follow down the whole way', fa.seen.join() === '0,10,20,30,0' && fa.wrong === 0, JSON.stringify(fa));
  await page.click('button.anim[data-anim="flaps"]');
  await page.click('button.anim[data-anim="trim"]');
  const ta = await evalp(() => { let wrong = 0, n = 0, lo = 9, hi = -9; const base = tabRel(); for (let i = 0; i < 220; i++) { const f = frame(1, 0.05); lo = Math.min(lo, f.trim); hi = Math.max(hi, f.trim); if (Math.abs(f.trim) > 0.3) { n++; if (Math.sign(tabRel() - base) !== -Math.sign(f.trim)) wrong++; } } return { lo, hi, n, wrong }; });
  check('Animate trim: full nose up and down; tab opposite to the trim every sample', ta.lo < -0.999 && ta.hi > 0.999 && ta.n > 50 && ta.wrong === 0, JSON.stringify(ta));
  await page.click('button.anim[data-anim="trim"]');
  await page.click('button.anim[data-anim="pedals"]');
  const pa = await evalp(() => { let wrong = 0, n = 0, bl = 0, br = 0; const base = needlePart('rudder-hinge', 'rudder').x; for (let i = 0; i < 350; i++) { const f = frame(1, 0.05); bl = Math.max(bl, f.pedals.brakeLeft); br = Math.max(br, f.pedals.brakeRight); if (Math.abs(f.pedals.yaw) > 0.3) { n++; if (Math.sign(needlePart('rudder-hinge', 'rudder').x - base) !== Math.sign(f.pedals.yaw)) wrong++; } } return { n, wrong, bl, br, loops: Math.floor(demo.yoke.partTime('pedals') / 16.6) }; });
  check('Animate pedals: both ways and both brakes; the rudder follows the pedals every sample; loops', pa.n > 50 && pa.wrong === 0 && pa.bl > 0.99 && pa.br > 0.99 && pa.loops >= 1, JSON.stringify(pa));
  await page.click('button.anim[data-anim="pedals"]');
  check('Animate buttons read Animate again after stopping', await evalp(() => frame() && [...document.querySelectorAll('button.anim')].every((b) => b.textContent === 'Animate')));
  check('one caption per part on the page', await evalp(() => document.querySelectorAll('#partCaptions li').length === 8));

  // ---- 7. screenshots
  const reset = () => evalp(() => { const y = demo.yoke; y.setFlapStyle('switch'); y.set({ pitch: 0, roll: 0 }); for (const k of ['prop', 'mixture', 'carbHeat']) y.setPart(k, 1, 'app'); y.setPart('throttle', 0, 'app'); y.setPart('trim', 0, 'app'); y.setPart('pedals', { yaw: 0, brakeLeft: 0, brakeRight: 0 }, 'app'); y.flap.set({ deg: 0, target: null, command: 0 }); y.setPart('flaps', 0, 'app'); frame(3); });
  const shot = async (name, js, view) => {
    await evalp(([js, view]) => { const y = demo.yoke; (0, eval)(`(y) => { ${js} }`)(y); y.setView(view); frame(3); }, [js, view]);
    await page.waitForTimeout(120);
    await page.screenshot({ path: `${out}/${name}.png` });
  };
  await reset();
  await shot('console-overview', 'y.set({ pitch: 0.3, roll: -0.25 }); y.setPart("throttle", 0.7, "app"); y.setPart("trim", 0.3, "app"); y.setPart("pedals", { yaw: -0.4 }, "app"); y.flap.set({ deg: 10 })', 'console');
  for (const k of ['throttle', 'prop', 'mixture', 'carbHeat']) {
    await reset();
    await shot(`plunger-${k}-in`, `y.setPart("${k}", 1, "app")`, 'engine');
    await shot(`plunger-${k}-out`, `y.setPart("${k}", 0, "app")`, 'engine');
  }
  await reset();
  for (const d of [0, 10, 20, 30]) await shot(`flap-switch-${d}`, `y.flap.set({ deg: ${d}, target: null, command: 0 })`, 'flaps');
  await shot('flap-switch-down-held', 'y.flap.set({ deg: 14, target: null, command: 1 })', 'flaps');
  await reset();
  await shot('flap-lever-20', 'y.setFlapStyle("lever"); y.flap.set({ deg: 20, target: null })', 'flaps');
  await reset();
  await shot('pedals-left-rudder-left-brake', 'y.setPart("pedals", { yaw: -1, brakeLeft: 1, brakeRight: 0 }, "app")', 'pedals');
  await page.locator('#yokeInset').screenshot({ path: `${out}/inset-left-rudder.png` });
  await reset();
  await shot('trim-wheel-nose-up', 'y.setPart("trim", 0.6, "app")', 'trim');
  await page.locator('#yokeInset').screenshot({ path: `${out}/inset-trim-nose-up.png` });
  await reset();
  await shot('inset-flaps-30-view', 'y.flap.set({ deg: 30 }); y.setPart("throttle", 1, "app")', 'console');
  await page.locator('#yokeInset').screenshot({ path: `${out}/inset-flaps-30.png` });

  // ---- 8. back to the dashboard
  await page.click('#viewDash');
  await page.waitForTimeout(300);
  check('back to the dashboard: shown, 3D view hidden and stopped, nothing to scroll', await page.evaluate(() => !document.querySelector('main').hidden && document.getElementById('yoke').hidden && !demo.yoke.running) && await noScroll());
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
