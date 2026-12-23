const svg = document.getElementById('s');
const NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs) => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};
window.surgeWires.onWires(({ origin, segs }) => {
  while (svg.firstChild) svg.firstChild.remove();
  for (const s of segs) {
    const x1 = s.x1 - origin.x;
    const y1 = s.y1 - origin.y;
    const x2 = s.x2 - origin.x;
    const y2 = s.y2 - origin.y;
    const dx = Math.max(60, Math.abs(x2 - x1) / 2);
    const d = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
    svg.append(el('path', { d, class: 'glow' }), el('path', { d, class: 'wire' }), el('circle', { cx: x1, cy: y1, r: 5, class: 'end' }), el('circle', { cx: x2, cy: y2, r: 5, class: 'end' }));
  }
});
