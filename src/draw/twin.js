// twin.js - two small half-moon meters stacked inside one round gauge (fuel left/right, oil temp/pressure).
//
// Trick: each little meter is drawn with the same helpers as a big dial, just moved down/up and shrunk to
// half size, so it gets ticks, colored arcs and a needle for free.

import { startDial, ticks, markings, needle, text, angleFor, COLORS } from './dial.js';

// meters: two objects { label, value, min, max, every, major, arcs, lines, ends: ['E', 'F'] }
export function drawTwin(ctx, w, h, title, meters) {
  startDial(ctx, w, h);
  text(ctx, title, 0, -84, 10, COLORS.dim);
  meters.slice(0, 2).forEach((m, i) => {
    ctx.save();
    ctx.translate(0, i === 0 ? 2 : 78);     // pivot of the top meter, then of the bottom one
    ctx.scale(0.62, 0.62);
    const scale = { min: m.min, max: m.max, start: -60, end: 60 };
    markings(ctx, scale, m.arcs, m.lines);
    ticks(ctx, scale, { every: m.every, major: m.major, label: () => '' });
    if (m.ends) {
      text(ctx, m.ends[0], -78, -30, 20);
      text(ctx, m.ends[1], 78, -30, 20);
    }
    text(ctx, m.label, 0, 18, 16, COLORS.dim);       // under the pivot, clear of the needle
    needle(ctx, angleFor(m.value, scale), 92, { width: 8, hub: 9 });
    ctx.restore();
  });
}
