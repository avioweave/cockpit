// drag.js - drag one gauge onto another to swap them; a click without moving selects a gauge.
//
// Uses pointer events, so it works with a mouse, a pen or a finger. The library itself knows nothing about
// dragging: this file only asks the cockpit which gauge is under the pointer (cockpit.indexAt) and then
// hands a new config to cockpit.setConfig(). A press on a knob or button is left to the cockpit (no drag).

export function enableDragSwap(getCockpit, { onSwap, onSelect }) {
  let from = -1;
  const canvasAt = (i) => getCockpit().canvases[i];
  const clearMarks = () => getCockpit().canvases.forEach((c) => c.classList.remove('dragging', 'drop'));

  document.addEventListener('pointerdown', (e) => {
    const cockpit = getCockpit();
    if (!e.target.classList?.contains('avw-gauge') || !cockpit.root.contains(e.target)) return;
    if (cockpit.controlAt(e.clientX, e.clientY)) return;          // a knob: the cockpit turns it on click
    from = Number(e.target.dataset.index);
    canvasAt(from).classList.add('dragging');
    e.preventDefault();
  });

  document.addEventListener('pointermove', (e) => {
    if (from < 0) return;
    const over = getCockpit().indexAt(e.clientX, e.clientY);
    getCockpit().canvases.forEach((c, i) => c.classList.toggle('drop', i === over && over !== from));
  });

  const finish = (e) => {
    if (from < 0) return;
    const to = getCockpit().indexAt(e.clientX, e.clientY);
    const start = from;
    from = -1;
    clearMarks();
    if (to === start) onSelect(start);
    else if (to >= 0) onSwap(start, to);
  };
  document.addEventListener('pointerup', finish);
  document.addEventListener('pointercancel', () => { from = -1; clearMarks(); });
}
