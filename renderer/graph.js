'use strict';
// Gives every commit a lane. A lane remembers which commit it is waiting for.
function layoutGraph(list) {
  const lanes = [], rowOf = new Map(list.map((c, i) => [c.id, i])), edges = []; let hue = 0, max = 1;
  const free = () => { const i = lanes.findIndex(x => !x); return i < 0 ? lanes.length : i; };
  list.forEach((c, i) => {
    let l = lanes.findIndex(x => x && x.id === c.id);
    if (l < 0) { l = free(); lanes[l] = { id: c.id, hue: hue++ }; }
    c.lane = l; c.hue = lanes[l].hue;
    lanes.forEach((x, k) => { if (x && x.id === c.id) lanes[k] = null; });
    c.parents.forEach((p, k) => {
      let e = k ? lanes.findIndex(x => x && x.id === p) : l;
      if (k === 0) lanes[l] = { id: p, hue: c.hue }; else if (e < 0) { e = free(); lanes[e] = { id: p, hue: hue++ }; }
      edges.push({ from: i, a: l, e, p, to: rowOf.has(p) ? rowOf.get(p) : list.length, hue: lanes[e].hue, wip: c.id === 'wip' });
    });
    max = Math.max(max, lanes.length); while (lanes.length && !lanes[lanes.length - 1]) lanes.pop();
  });
  return { list, edges, lanes: max };
}
const theme = () => document.documentElement.dataset.theme;
// Rounded lines everywhere, unless the shape that belongs to each theme is preferred.
const lineOf = k => (S.set.lines === 'theme' ? (G[k] || G.amethyst).e : 'curve');
// Draws rows first..last only, so long histories stay fast.
function drawEdges(g, H, first, last, head, cap = 14) {
  const g0 = G[theme()] || G.amethyst, W = theme() === 'ink' ? 17 : 22, x = l => 18 + Math.min(l, cap) * W, y = r => r * H + H / 2; const shape = lineOf(theme()); let s = '';
  for (let i = g.edges.length - 1; i >= 0; i--) {
    const e = g.edges[i]; if (e.from > last || e.to < first) continue;
    const end = g.list[e.to], x0 = x(e.a), xe = x(e.e), x1 = end ? x(end.lane) : xe, y0 = y(e.from), y1 = y(e.to), h = H / 2; let d = `M${x0} ${y0}`, cy = y0;
    if (shape === 'curve' && y1 - y0 <= H) d += x0 === x1 ? `V${y1}` : `C${x0} ${y0 + h} ${x1} ${y1 - h} ${x1} ${y1}`;
    else if (shape === 'curve') {
      if (xe !== x0) { d += `C${x0} ${y0 + h} ${xe} ${y0 + h} ${xe} ${y0 + H}`; cy = y0 + H; }
      if (x1 !== xe) { if (y1 - H > cy) d += `V${y1 - H}`; const s0 = Math.max(cy, y1 - H); d += `C${xe} ${s0 + h} ${x1} ${y1 - h} ${x1} ${y1}`; } else d += `V${y1}`;
    } else if (shape === 'diag') {
      if (xe !== x0) d += `L${xe} ${y0 + Math.min(H, Math.abs(xe - x0))}`;
      if (x1 !== xe) d += `V${y1 - Math.min(H, Math.abs(x1 - xe))}L${x1} ${y1}`; else d += `V${y1}`;
    } else d += (xe !== x0 ? `H${xe}` : '') + `V${y1}` + (x1 !== xe ? `H${x1}` : '');
    s += `<path d="${d}" fill="none" stroke-linejoin="${shape === 'step' ? 'miter' : 'round'}" stroke-linecap="${g0.dash ? 'round' : 'butt'}" stroke="${e.wip ? 'var(--dim)' : `var(--g${e.hue % 6})`}" stroke-width="${e.wip ? 2 : g0.w}" ${e.wip ? 'stroke-dasharray="3 3"' : g0.dash ? `stroke-dasharray="${g0.dash}"` : ''}/>`;
  }
  for (let i = first; i <= last && i < g.list.length; i++) {
    const c = g.list[i], X = x(c.lane), Y = y(i);
    s += c.id === 'wip' ? `<circle class="wip" cx="${X}" cy="${Y}" r="5"/>` : `<g style="--c:var(--g${c.hue % 6})">${node(theme(), c.id === head ? 'head' : c.parents.length > 1 ? 'merge' : 'dot', X, Y)}</g>`;
  }
  const w = x(Math.min(g.lanes - 1, cap)) + 18;
  return { w, svg: `<svg width="${w}" height="${g.list.length * H}" aria-hidden="true">${s}</svg>` };
}
