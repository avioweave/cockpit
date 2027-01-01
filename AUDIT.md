# Cross-repo audit (2027-01-01)

Scope: verify this repo's tests and live demo for real, and check real consumption across
avioweave/cockpit, avioweave/cockpit-designer, avioweave/power-levers, avioweave/instrument-panel
and avioweave/materials. No bugs found in this repo during this pass — see below for what was
checked and one real cross-repo gap that needs a decision, not a code fix.

## Verified (fresh clone, head 462f315)
- `npm test`: 74 tests, 73 pass, 1 skipped, 0 fail.
- Live Pages (`https://avioweave.github.io/cockpit/`) `test/browser-demo.mjs`: 64/64 checks pass,
  0 console errors, across every preset at 1440x760 and 1280x700.
- Live Pages `test/browser-yoke.mjs?view=yoke`: 26/26 checks pass, 0 console errors.
- Live Pages `test/browser-console.mjs` (3D cockpit parts console): 40/40 checks pass, 0 console
  errors.

## Cross-repo consumption: cockpit-designer does NOT produce a config this library can load

cockpit-designer's own saved/exported layout (`format: 'avioweave-cockpit-layout'`, see its
`app/model.js`) stores **absolute mm positions** per item (`x, y, w, h, rot, profile, device, ...`)
for laser-cutting a physical panel. This library's `mount(el, config)` takes a completely different,
**grid-based** config (`src/config.js`: `columns`/`rows`/`size`/`gauges: [...]`, auto-flow layout,
no absolute coordinates). There is no converter either direction:
- Searched `~/dev/avioweave-cockpit-designer/app/*.js` for anything building a `{gauges: [...],
  columns, ...}` object from a layout: none exists. The designer's only export that targets another
  repo is `app/cockpit-config.js` (`format: avioweave-vehicle-cockpit`), which is for
  `avioweave/controls`/`avioweave/sim` (eye point + control-action mapping), not for this library.
- This library's own "Apply JSON" demo feature only ever round-trips its *own* grid config format
  (confirmed live: pasting a `{gauges:[...]}` object works; it has no code path that understands
  `avioweave-cockpit-layout`'s `items`/`panel`/`profile` shape).
- The designer *does* render gauges correctly in its own preview by calling this library's
  `drawGauge()` directly at absolute positions (vendored copy) — so visually the designer's preview
  already matches this library's gauge art. The gap is specifically: there's no one-click way to take
  a panel designed in cockpit-designer and load it into this library's own responsive web dashboard
  demo (`index.html` here), because the two formats solve different problems (laser-cut hardware vs.
  auto-flowing browser grid).

**Needs Lewis's decision**: is a designer→dashboard-config converter wanted at all? The designer's
job (mm-precise laser panels) and this library's job (auto-flowing browser dashboard) may legitimately
never need to interop — in which case this is not a gap, it's two tools for two different outputs.
If Lewis *does* want "design a panel visually, then show it as a live web dashboard", that needs a new
function (probably in cockpit-designer, converting `items` with `kind:'gauge'` into this library's
`gauges: [{type, span, options}]` shape, dropping absolute position in favor of the grid it most
resembles) — not started in this audit since it's a design decision, not a bug.

## Cross-repo consumption: avioweave/materials
Not adopted here. `docs/ADOPTION.md` in avioweave/materials names concrete swaps for this repo (C1-C6:
`valueNoise`/`normalMapFromHeight`, part finishes, `asphalt`/`marking-white`/`waterMaterial`,
`cockpit-panel`/`dark-trim`/`glass-tinted`) but this repo's `src/three/part-kit.js` and
`demo/scene3d.js` still carry their own local copies; no `@avioweave/materials` dependency in
`package.json`. This is intentional per materials' own docs ("Adoption itself is a later task per
repo") — flagging so it isn't mistaken for forgotten work if Lewis asks. Not touched in this audit
(cross-repo material migration is visually risky and wasn't asked for as a bug fix).
