'use strict';
// Changes only what is different on screen, so clicks, focus, scrolling and motion survive every redraw.
const keyOf = n => (n.nodeType === 1 && n.dataset ? n.dataset.key || '' : ''), kindOf = n => (n.getAttribute ? (n.getAttribute('class') || '').split(' ')[0] : '');
function morph(el, html) { const box = document.createElement('div'); box.innerHTML = html; morphKids(el, box); }
function morphKids(a, b) {
  const old = new Map(), want = [...b.childNodes], keys = new Set(want.map(keyOf)); for (const c of a.children) if (keyOf(c)) old.set(keyOf(c), c);
  let cur = a.firstChild; const drop = () => { while (cur && keyOf(cur) && !keys.has(keyOf(cur))) { const x = cur.nextSibling; cur.remove(); cur = x; } };
  for (const n of want) {
    drop(); const k = keyOf(n); let m = null;
    if (k) { m = old.get(k) || null; old.delete(k); if (m && m.nodeName !== n.nodeName) m = null; }
    else { let c = cur; while (c && keyOf(c)) c = c.nextSibling; if (c && c.nodeName === n.nodeName && kindOf(c) === kindOf(n)) m = c; }
    if (!m) a.insertBefore(n, cur); else { if (m === cur) cur = cur.nextSibling; else a.insertBefore(m, cur); morphOne(m, n); }
  }
  while (cur) { const x = cur.nextSibling; cur.remove(); cur = x; }
}
// Long lists: only the rows whose text changed are touched.
function morphRows(ul, rows) {
  const old = ul._rows, id = s => s.slice(0, s.indexOf('class=')); ul._rows = rows; if (!old || !ul.children.length) { ul.innerHTML = rows.join(''); return; }
  if (old.length !== rows.length || old.some((r, i) => id(r) !== id(rows[i]))) return morph(ul, rows.join(''));
  rows.forEach((r, i) => { if (r !== old[i]) { const box = document.createElement('ul'); box.innerHTML = r; morphOne(ul.children[i], box.firstChild); } });
}
function morphOne(a, n) {
  if (a.nodeType !== 1) { if (a.data !== n.data) a.data = n.data; return; }
  const was = a.getAttribute('value');
  for (const { name, value } of n.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  for (const { name } of [...a.attributes]) if (!n.hasAttribute(name)) a.removeAttribute(name);
  if (a.id === 'gwrap' || a.hasAttribute('data-fill') || a.hasAttribute('data-rows')) return;
  const tag = a.nodeName, d = a.dataset || {}, bound = d.in || d.f || d.word || d.tree !== undefined;
  if (tag === 'INPUT') { if (a.type === 'checkbox') a.checked = n.hasAttribute('checked'); else { const v = n.getAttribute('value') || ''; if ((bound || was !== v) && a.value !== v) a.value = v; } return; }
  if (tag === 'TEXTAREA') { if (a.value !== n.value) a.value = n.value; return; }
  morphKids(a, n); if (tag === 'SELECT') { const o = [...n.options].find(x => x.hasAttribute('selected')); if (o) a.value = o.value; }
}
