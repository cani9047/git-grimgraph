'use strict';
// Pure functions that turn the state S into HTML. Nothing here talks to Git.
const THEMES = { ink: 'Ink', metro: 'Metro', pcb: 'Circuit', cartridge: 'Cartridge', sashiko: 'Sashiko', riso: 'Riso', fuji: 'Fuji', amethyst: 'Amethyst' };
const S = { set: {}, page: 'start', root: '', snap: null, graph: null, sel: 'wip', file: '', view: null, msg: '', desc: '', busy: '', sync: null, just: '', recent: [], limit: 400, hits: null, act: null, lost: null, reb: null, tab: 0, off: new Set(), part: new Set(), picked: new Set(), hold: '', last: {}, fill: '', rows: {} };
const btn = (label, act, cls = '', v = '', off) => `<button class="btn ${cls}" data-act="${act}" data-v="${esc(v)}" data-key="b-${act}-${esc(v)}" ${off ? 'disabled' : ''}>${t(label)}</button>`;
const work = () => (S.snap ? S.snap.status.files : []);
const staged = () => work().filter(f => f.staged);
// Simple ticks every change by itself and remembers only what you left out. Detailed shows Git's own staging area.
const ticked = f => (full() ? f.staged : !S.off.has(f.path));
const partial = f => f.staged && f.unstaged && (full() || (ticked(f) && S.part.has(f.path)));
const chosen = () => work().filter(ticked);
const autoMsg = () => { const c = chosen(), f = c[0]; return c.length === 1 ? plain({ A: 'Create {f}', D: 'Delete {f}', R: 'Rename {f}' }[f.s] || 'Update {f}', { f: f.path.slice(f.path.lastIndexOf('/') + 1) }) : ''; };
// The filter above the changed files. It only changes what is listed, never what is ticked.
const shown = () => { const q = (S.fileFind || '').trim().toLowerCase().split(/\s+/); return work().filter(f => q.every(w => f.path.toLowerCase().includes(w))); };
function fileFilter() {
  const w = work(), on = !!(S.fileFind || '').trim(); if (w.length < 6 && !on) return ''; const seen = new Set(shown().map(f => f.path)), hid = on ? chosen().filter(f => !seen.has(f.path)).length : 0;
  return `<div class="ffind"><input class="find" data-ff data-key="ff" value="${esc(S.fileFind || '')}" placeholder="${t('Filter files')}" aria-label="${t('Filter files')}">${hid ? `<small>${t(hid === 1 ? '1 hidden file will also be committed' : '{n} hidden files will also be committed', { n: hid })}</small>` : ''}</div>`;
}
// While something loads, the previous content stays in place instead of flashing empty.
const rows = (k, list, fn) => { S.rows[k] = list.slice(0, CAP).map(fn); return ''; };
const held = (k, on, fn) => (on && S.last[k] !== undefined ? S.last[k] : (S.last[k] = fn()));
const branch = () => (S.snap && (S.snap.status.branch || (S.snap.op && S.snap.op.branch))) || plain('no branch');
const headId = () => S.snap && S.snap.status.oid;
const commitOf = id => S.snap.commits.find(c => c.id === id);
const canCommit = () => chosen().length > 0 && !S.busy && !S.snap.op;
const base = p => { const i = p.lastIndexOf('/') + 1; return `<i>${esc(p.slice(0, i))}</i><b>${esc(p.slice(i))}</b>`; };
const STAT = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', U: 'Conflict' };
const badge = s => `<span class="st ${s}" title="${t(STAT[s] || s)}">${s}</span>`;
const CAP = 800;
const more = n => (n > CAP ? `<div class="empty">${t('{n} more files are not listed', { n: n - CAP })}</div>` : '');
const fileList = (list, cur, act) => `<ul class="files">${list.slice(0, CAP).map(f => `<li data-key="li-${esc(f.path)}" class="${f.path === cur ? 'on' : ''}"><button class="name" data-act="${act}" data-v="${esc(f.path)}" data-key="f-${esc(f.path)}" title="${esc(f.orig ? f.orig + ' → ' + f.path : f.path)}">${base(f.path)}</button>${badge(f.s)}</li>`).join('')}</ul>${more(list.length)}`;

// ---------- graph ----------
function refsOf(c) {
  const st = S.snap.status, out = [];
  if (c.id === st.oid) out.push(['head', st.branch || 'HEAD']);
  for (const r of S.snap.byId.get(c.id) || []) if (!(r.type === 'branch' && r.name === st.branch)) out.push([r.type, r.name]);
  return out;
}
// Labels never push the message away: a narrow row shows one or two, then a count.
const chips = (list, hue, wide) => { const n = wide ? 3 : list.length > 1 && (list[0][1] + list[1][1]).length <= 20 ? 2 : 1; return list.slice(0, n).map(([k, x]) => `<span class="ref ${k}" data-kind="${k}" data-ref="${esc(x)}" style="--c:var(--g${hue % 6})" title="${esc(k === 'branch' || k === 'remote' ? plain('{b}: double-click to switch', { b: x }) : x)}">${esc(x)}</span>`).join('') + (list.length > n ? `<span class="ref more" style="--c:var(--g${hue % 6})" title="${esc(list.slice(n).map(x => x[1]).join(', '))}">+${list.length - n}</span>` : ''); };
const full = () => S.set.layout === 'full';
const rowH = () => (full() ? 30 : 46);
function glist() {
  const g = S.graph, H = rowH(); if (!g || !g.list.length) return `<div class="glist"><div class="empty">${t('Your commits will appear here')}</div></div>`;
  return `<div class="glist" data-keep="graph" id="glist">${full() ? `<div class="row head-row" id="ghead"><span style="padding-left:12px">${t('Graph')}</span><span>${t('Message')}</span>${[['Author', 'authorWidth'], ['Date', 'dateWidth'], ['Commit', 'hashWidth']].map(([l, k]) => `<span class="hc"><i class="grab" data-grab="${k}"></i>${t(l)}</span>`).join('')}</div>` : ''}<div class="gwrap" id="gwrap" style="height:${g.list.length * H}px"></div></div>`;
}
// Only the rows near the viewport exist, which keeps big repositories quick.
function paintGraph() {
  const box = document.getElementById('glist'), wrap = document.getElementById('gwrap'); if (!wrap) return;
  const g = S.graph, H = rowH(), F = full(), first = Math.max(0, Math.floor(box.scrollTop / H) - 6), last = Math.min(g.list.length - 1, Math.ceil((box.scrollTop + box.clientHeight) / H) + 6);
  const e = drawEdges(g, H, first, last, headId(), F ? 12 : 6), cols = F ? `${Math.max(e.w, 58)}px minmax(0,1fr) ${S.set.authorWidth}px ${S.set.dateWidth}px ${S.set.hashWidth}px` : `${e.w}px minmax(0,1fr)`; let s = e.svg;
  for (let i = first; i <= last; i++) {
    const c = g.list[i], wip = c.id === 'wip', chip = wip ? '' : chips(refsOf(c), c.hue, F), at = wip ? plain('Now') : when(c.time), dim = S.hits && !S.hits.has(c.id) ? ';opacity:.35' : '';
    s += `<button class="row ${c.id === S.sel ? 'on' : ''}" data-act="sel" data-v="${c.id}" data-key="c-${c.id}" style="top:${i * H}px;height:${H}px;grid-template-columns:${cols}${dim}"><span></span>${F
      ? `<span class="d">${chip}<span class="clip">${esc(c.msg)}</span></span><span class="m clip">${esc(c.who)}</span><span class="m clip">${esc(at)}</span><span class="h">${wip ? '' : c.id.slice(0, 7)}</span>`
      : `<span style="min-width:0"><span class="d">${chip}<span class="clip">${esc(c.msg)}</span></span><span class="m clip">${esc(c.who)}, ${esc(at)}</span></span>`}</button>`;
  }
  const h = document.getElementById('ghead'); if (h) h.style.gridTemplateColumns = cols;
  if (wrap._html !== s) { wrap._html = s; morph(wrap, s); }
}
// A small fixed graph for the Now, After and Result previews.
function miniGraph(list, refs, H = 38, head = '') {
  const L = list.map(c => ({ ...c })), g = layoutGraph(L), e = drawEdges(g, H, 0, L.length - 1, head, 6);
  return `<div class="gv"><div class="gwrap">${e.svg}${L.map(c => `<div class="row ${c.fresh ? 'fresh' : ''}" style="grid-template-columns:${e.w}px minmax(0,1fr);height:${H}px"><span></span><span class="d">${chips(refs(c), c.hue)}<span class="clip">${esc(c.msg)}</span>${c.fresh ? `<em>${t(c.fresh)}</em>` : ''}</span></div>`).join('')}</div></div>`;
}
const nowAfter = (a, b) => `<div class="ba"><div><h3>${t('Now')}</h3>${a}</div><div><h3>${t('After')}</h3>${b}</div></div>`;
function preview(p, label, bare) {
  const st = S.snap.status, name = st.branch || 'HEAD', keep = c => refsOf(c).filter(r => r[0] !== 'head').slice(0, 2), isHead = c => c.id === p.head;
  const now = miniGraph(p.commits, refsOf, 38, p.head);
  if (p.kind === 'none') return `<p class="note">${t('{a} already has everything from {b}.', { a: name, b: label })}</p>`;
  let list, tip;
  if (p.kind === 'ff') { tip = p.other; list = p.commits; }
  else {
    const c = { id: 'new', parents: p.other ? [p.head, p.other] : [p.head], fresh: p.kind === 'cherry-pick' ? 'copy' : 'new', msg: p.kind === 'merge' ? plain('Merge {b}', { b: label }) : p.kind === 'revert' ? `Revert "${p.commit.msg}"` : p.commit.msg };
    tip = 'new'; list = [c, ...p.commits];
  }
  const after = miniGraph(list, c => [...(c.id === tip ? [['head', name]] : []), ...(c.id === 'new' ? [] : isHead(c) ? keep(c) : keep(c))], 38, tip);
  const n = work().length, dirty = n ? ' ' + plain(n === 1 ? 'Your 1 uncommitted file won’t be touched.' : 'Your {n} uncommitted files won’t be touched.', { n }) : '', k = p.conflicts;
  const say = !k ? plain('Conflicts can’t be predicted with this version of Git.') : k.length ? plain(k.length === 1 ? '1 file conflicts: {f}. You’ll choose which version to keep next.' : '{n} files conflict: {f}. You’ll choose which versions to keep next.', { n: k.length, f: k.slice(0, 4).join(', ') + (k.length > 4 ? '…' : '') }) : plain('No conflicts.') + dirty;
  return nowAfter(now, after) + (bare ? '' : `<p class="note">${esc(say)}</p>`);
}

// ---------- diff ----------
const lineKey = l => (l.t === '+' ? 'a' + l.new : 'd' + l.old);
// Marks the words that changed between an old line and the new one below it.
const MARK = /\p{M}/u;
function words(a, b) {
  let i = 0, x = a.length, y = b.length; while (i < x && i < y && a[i] === b[i]) i++; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
  while (i > 0 && (MARK.test(a[i] || '') || MARK.test(b[i] || '') || /[\uDC00-\uDFFF]/.test(a[i] || b[i] || ''))) i--; while ((x < a.length && (MARK.test(a[x]) || /[\uDC00-\uDFFF]/.test(a[x])))) { x++; y++; }
  const same = (a.slice(0, i) + a.slice(x)).trim().length; if (same < 3 || same * 3 < Math.max(a.length, b.length)) return null;
  const cut = (s, e) => esc(s.slice(0, i)) + (e > i ? `<mark>${esc(s.slice(i, e))}</mark>` : '') + esc(s.slice(e)); return [cut(a, x), cut(b, y)];
}
function marked(lines) {
  const out = new Map();
  for (let i = 0; i < lines.length;) { if (lines[i].t !== '-') { i++; continue; } let j = i; while (j < lines.length && lines[j].t === '-') j++; let k = j; while (k < lines.length && lines[k].t === '+') k++; if (j - i === k - j) for (let n = 0; n < j - i; n++) { const a = lines[i + n], b = lines[j + n]; if (a.s.length < 2000 && b.s.length < 2000) { const w = words(a.s, b.s); if (w) { out.set(a, w[0]); out.set(b, w[1]); } } } i = k; }
  return out;
}
// The lines that will be committed: null means all of them.
const lineSet = d => { const f = work().find(x => x.path === S.file); return full() || !f || partial(f) ? new Set(d.on || []) : ticked(f) ? null : new Set(); };
// Side by side: old lines on the left, new ones on the right, matched from the top of each change.
function pairs(lines) {
  const out = []; for (let i = 0; i < lines.length;) { if (lines[i].t === ' ') { out.push([lines[i], lines[i]]); i++; continue; } const a = [], b = []; while (i < lines.length && lines[i].t !== ' ') { (lines[i].t === '-' ? a : b).push(lines[i]); i++; } for (let k = 0; k < Math.max(a.length, b.length); k++) out.push([a[k], b[k]]); } return out;
}
let drawn = {};
function diffHtml(path, d, pick) {
  if (!path) return `<div class="empty">${t('Select a file to see what changed')}</div>`;
  if (!d) return `<div class="sub"><b class="clip">${esc(path)}</b></div>`;
  const bar = r => `<div class="sub"><b class="clip">${esc(path)}</b><span style="flex:none;display:flex;align-items:center;gap:8px">${r}<button class="link dopt" data-act="diffmenu" data-key="dopt">${t('View')}${ic('below')}</button></span></div>`, split = S.set.split;
  if (d.binary) return bar('') + `<div class="empty">${t('This is not a text file, so its changes can’t be shown here')}</div>`;
  if (d.large) return bar('') + `<div class="empty">${t('This file is too large to show here')}</div>`;
  if (!d.hunks.length) return bar('') + `<div class="empty">${t(d.gone ? 'This file has no changes anymore' : S.set.hideWs ? 'Only spaces changed here. Turn off “Hide whitespace changes” to see them.' : 'No lines changed')}</div>`;
  const on = (pick && lineSet(d)) || new Set(), part = pick && d.pick && on.size > 0 && on.size < d.count, sig = `${path}|${pick && d.pick}|${part ? [...on].join() : ''}|${split}`, cell = (l, side, M) => { if (!l) return '<div class="h no"></div>'; const k = l.t === ' ' ? '' : lineKey(l), c = l.t === ' ' ? '' : (l.t === '+' ? 'a' : 'r') + (pick && d.pick ? ' pk' : '') + (part ? ' ln ' + (on.has(k) ? 'yes' : 'no') : ''); return `<div class="h ${c}" ${k && pick && d.pick ? `data-line="${k}"` : ''}><span>${(side ? l.new : l.old) || ''}</span><span>${l.t === ' ' ? '' : l.t}</span><span>${M.get(l) || esc(l.s)}</span></div>`; };
  const body = drawn.d === d && drawn.sig === sig ? drawn.body : d.hunks.map(h => { const M = marked(h.lines); return `<div class="k"><span></span><span></span><span></span><span>${esc(h.title || (h.newStart ? plain('Line {n}', { n: h.newStart }) : plain('Deleted')))}</span></div>` + (split ? pairs(h.lines).map(([a, b]) => `<div class="sp">${cell(a, 0, M)}${cell(b, 1, M)}</div>`).join('') : h.lines.map(l => {
    if (l.t === ' ') return `<div><span>${l.old}</span><span>${l.new}</span><span></span><span>${esc(l.s)}</span></div>`;
    const k = lineKey(l), c = (l.t === '+' ? 'a' : 'r') + (pick && d.pick ? ' pk' : '') + (part ? ' ln ' + (on.has(k) ? 'yes' : 'no') : '');
    return `<div class="${c}" ${pick && d.pick ? `data-line="${k}"` : ''}><span>${l.old || ''}</span><span>${l.new || ''}</span><span>${l.t}</span><span>${M.get(l) || esc(l.s)}</span></div>`;
  }).join('')); }).join('');
  drawn = { d, sig, body }; S.fill = body + (d.truncated ? `<div class="k"><span></span><span></span><span></span><span>${t('The rest of this file is too long to show')}</span></div>` : '');
  return bar(part ? `<b>${on.size}</b> ${t('of {n} lines selected', { n: d.count })}` : t(d.ws ? 'Whitespace changes are hidden' : pick && d.pick ? 'Click a line number to leave that line out' : 'Red is old, green is new')) + `<div class="diff ${split ? 'split' : ''}" tabindex="0" data-key="diff-${esc(S.sel + '|' + path)}" data-fill></div>`
    + (part ? `<div class="cline"><span style="flex:1;color:var(--dim);align-self:center">${t('Only the marked lines will be committed.')}</span>${btn('Select all lines', 'alllines')}</div>` : '');
}
const info = (c, body) => `<div class="info"><h2>${esc(c.msg)}</h2><p>${esc(c.who)}, ${esc(when(c.time))} <code>${c.id.slice(0, 7)}</code>${c.parents.length > 1 ? ' ' + t('merges {n} branches', { n: c.parents.length }) : ''}</p>${body ? `<p class="body">${esc(body)}</p>` : ''}</div>`;

// ---------- conflicts ----------
const OP = { merge: ['Merging', 'Commit merge', 'Cancel merge'], rebase: ['Rebasing', 'Continue rebase', 'Cancel rebase'], 'cherry-pick': ['Cherry-picking', 'Commit cherry-pick', 'Cancel cherry-pick'], revert: ['Reverting', 'Commit revert', 'Cancel revert'] };
function sides() { const o = S.snap.op; return o.type === 'rebase' ? [o.ontoName || plain('Base'), plain('this commit')] : o.type === 'revert' ? [branch(), plain('the revert')] : [branch(), o.type === 'merge' ? o.name : plain('the copied commit')]; }
function opSide() {
  const o = S.snap.op, bad = work().filter(f => f.conflict), good = work().filter(f => !f.conflict), [a, b] = sides(), w = OP[o.type];
  const title = o.type === 'rebase' ? plain('Rebase paused at “{m}”', { m: o.subject || '' }) : o.type === 'merge' ? plain('{b} conflicts with {a}', { a, b }) : plain('“{m}” conflicts with {a}', { m: o.subject || '', a });
  return `<div class="warn"><b>${bad.length ? esc(title) : t('Everything is resolved')}</b><span>${bad.length ? t('Both sides changed the same lines. Choose which to keep.') : t('Finish when you’re ready.')}</span></div>
   <div class="sub"><span>${bad.length ? t(bad.length === 1 ? '1 file left to resolve' : '{n} files left to resolve', { n: bad.length }) : t('No conflicts left')}</span></div>
   <div class="scroll" data-keep="files"><ul class="files">${[...bad, ...good].slice(0, CAP).map(f => `<li class="${f.path === S.file ? 'on' : ''}"><button class="name" data-act="file" data-v="${esc(f.path)}" data-key="f-${esc(f.path)}" title="${esc(f.path)}">${base(f.path)}</button><em class="${f.conflict ? 'bad' : 'ok'}">${t(f.conflict ? 'Conflict' : 'Resolved')}</em></li>`).join('')}</ul></div>
   <div class="cbox"><button class="go" data-act="finish" data-key="go" ${bad.length || S.busy ? 'disabled' : ''}>${t(w[1])}</button>${o.type === 'rebase' ? `<button class="btn" style="text-align:center" data-act="skip">${t('Skip this commit')}</button>` : ''}<button class="btn" style="text-align:center" data-act="abort">${t(w[2])}</button><p>${o.type === 'rebase' ? t('Canceling puts {b} back as it was.', { b: o.branch }) : t('You can cancel anytime. Nothing on {b} is lost.', { b: branch() })}</p></div>`;
}
function conflictHtml(c) {
  const [a, b] = sides(), none = plain('This side deleted the file'), whole = c.noOurs || c.noTheirs || !c.hunks.length;
  const col = (name, who, cls, key, gone) => {
    let body = '';
    if (whole) body = `<div class="empty">${esc(gone ? none : plain(c.binary ? 'This is not a text file. Keep one whole version.' : 'This side kept the file'))}</div>`;
    else body = `<div class="diff" tabindex="0">${c.hunks.map(h => `<div class="k"><span></span><span></span><span></span><span>${t('Line {n}', { n: h.line })}</span></div>` + h.before.map(x => `<div><span></span><span></span><span></span><span>${esc(x)}</span></div>`).join('') + (h[key].length ? h[key].map(x => `<div class="${cls}"><span></span><span></span><span></span><span>${esc(x)}</span></div>`).join('') : `<div class="${cls}"><span></span><span></span><span></span><span>${t('Nothing here')}</span></div>`) + h.after.map(x => `<div><span></span><span></span><span></span><span>${esc(x)}</span></div>`).join('')).join('')}</div>`;
    return `<div><div class="sub"><b class="clip">${esc(name)}</b><span>${who}</span></div>${body}<button class="btn" data-act="use" data-v="${key}">${t('Use {n}', { n: name })}</button></div>`;
  };
  return `<div class="info"><h2>${esc(c.path)}</h2><p>${whole ? t('Keep one version of this file') : t(c.hunks.length === 1 ? '1 conflict' : '{n} conflicts', { n: c.hunks.length })}</p></div><div class="cmp">${col(a, '', 'ca', 'ours', c.noOurs)}${col(b, '', 'cb', 'theirs', c.noTheirs)}</div>
   <div class="cline"><span style="flex:1;color:var(--dim);align-self:center">${t('Want to keep both? Edit the file, then mark it resolved.')}</span>${btn(editorLabel(), 'editfile')}${btn('Mark resolved', 'mark')}</div>`;
}
const editorLabel = () => ({ vscode: 'Open in VS Code', cursor: 'Open in Cursor' }[S.set.editor] || 'Show in folder');

// ---------- the middle of the window ----------
const dif = (...a) => held('diff', S.hold === 'diff', () => diffHtml(...a));
const mainPane = () => held('main', S.hold === 'all', paneNow);
function paneNow() {
  const v = S.view;
  if (S.sel === 'wip') {
    if (S.snap.op && v && v.conflict) return conflictHtml(v.conflict);
    if (!work().length) {
      if (S.snap.op) return `<div class="center"><h1>${t('Everything is resolved')}</h1><p>${t('Finish when you’re ready.')}</p></div>`;
      const st = S.snap.status, y = syncState(), n = y.act === 'push' && st.tracked ? st.ahead : 0, next = headId() && !S.sync && (y.hot || y.act === 'addremote');
      return `<div class="center"><h1>${t(headId() ? 'All caught up' : 'Ready for your first commit')}</h1><p>${headId() ? (n ? t(n === 1 ? 'You have 1 commit ready to push.' : 'You have {n} commits ready to push.', { n }) : y.act === 'forcepush' ? t('Your rebase is done here. Force push to update the remote.') : y.act === 'pull' ? t(y.n === 1 ? 'There is 1 new commit to pull.' : 'There are {n} new commits to pull.', { n: y.n }) : next ? esc(y.sub) : t('There is nothing to commit right now.')) : t('Add some files to this folder and they will show up here.')}</p><div class="btns">${next ? btn(y.title, y.act, 'pri') : ''}${btn('Open folder', 'reveal')}${btn(editorLabel(), 'editor')}</div></div>`;
    }
    return v ? dif(S.file, v.diff, true) : '';
  }
  if (S.sel.startsWith('stash:')) {
    const s = S.snap.stashes.find(x => 'stash:' + x.id === S.sel); if (!s) return `<div class="empty">${t('Select a stash to see what is in it')}</div>`;
    return `<div class="info"><h2>${esc(s.name)}</h2><p>${t('Stashed from {b}, {w}', { b: s.branch, w: when(s.time) })}</p></div><div class="files top" style="padding:0">${v && v.files ? fileList(v.files, S.file, 'file') : ''}</div>${dif(S.file, v && v.diff)}
     <div class="cline">${btn('Restore', 'restore', 'pri', s.id)}${btn('Restore and keep stash', 'apply', '', s.id)}<span style="flex:1"></span>${btn('Delete', 'dropstash', '', s.id)}</div>`;
  }
  const c = (v && v.details) || commitOf(S.sel); if (!c) return `<div class="empty">${t('Select a commit to see what changed')}</div>`;
  if (full()) return v ? dif(S.file, v.diff) : '';
  return `${info(c, c.body)}${c.files ? `<div class="files top">${fileList(c.files, S.file, 'file')}</div>` : ''}${c.files && !c.files.length ? `<div class="empty">${t('This commit changes no files')}</div>` : v ? dif(S.file, v.diff) : ''}`;
}

// ---------- Simple ----------
function syncState() {
  const st = S.snap.status, r = (st.upstream && S.snap.remotes.find(x => st.upstream.startsWith(x + '/'))) || S.snap.remotes[0] || 'origin', last = ago(S.snap.fetched), o = S.snap.op;
  if (S.sync) { const p = S.sync.p, W = { fetch: 'Fetching', push: 'Pushing', pull: 'Pulling' }[S.sync.kind]; return { icon: S.sync.kind === 'push' ? 'up' : S.sync.kind === 'pull' ? 'down' : 'sync', title: plain(W), sub: p ? plain('{d} of {n} objects', { d: p.done, n: p.total }) : plain('Connecting'), act: 'cancelsync', bar: p ? p.percent : 4, hot: 1 }; }
  if (o) return { icon: 'merge', title: plain(OP[o.type][0]), sub: o.type === 'rebase' ? plain('Commit {a} of {b}', { a: o.step, b: o.total }) : work().some(f => f.conflict) ? plain('Resolve conflicts to finish') : plain('Ready to finish'), act: 'sel', v: 'wip', hot: 1, bar: o.type === 'rebase' ? Math.round((o.step / o.total) * 100) : 0 };
  if (!S.snap.remotes.length) return { icon: 'up', title: plain('Publish repository'), sub: plain('This project is only on this computer'), act: 'addremote' };
  if (!st.branch) return { icon: 'sync', title: plain('Fetch {r}', { r }), sub: plain('Not on a branch'), act: 'fetch' };
  if (!st.oid) return { icon: 'sync', title: plain('Fetch {r}', { r }), sub: last, act: 'fetch' };
  if (!st.tracked) return { icon: 'up', title: plain('Publish branch'), sub: plain('{b} is not on {r} yet', { b: st.branch, r }), act: 'push', hot: 1 };
  if (S.snap.rewritten) return { icon: 'up', title: plain('Force push {r}', { r }), sub: plain('Finish your rebase'), act: 'forcepush', n: st.ahead, hot: 1 };
  if (st.behind) return { icon: 'down', title: plain('Pull {r}', { r }), sub: last, act: 'pull', n: st.behind, hot: 1 };
  if (st.ahead) return { icon: 'up', title: plain('Push {r}', { r }), sub: last, act: 'push', n: st.ahead, hot: 1 };
  return { icon: 'sync', title: plain('Fetch {r}', { r }), sub: last, act: 'fetch' };
}
function strip() {
  const h = commitOf(headId());
  if (S.amend) return `<div class="undo"><span>${t('Amending the last commit')}<b class="clip">${esc(h ? h.msg : '')}</b></span>${btn('Cancel', 'amendoff')}</div>`;
  if (S.just && h && h.id === S.just && S.snap.unpushed.includes(h.id)) return `<div class="undo"><span>${t('Just committed')}<b class="clip">${esc(h.msg)}</b></span>${btn('Undo', 'undocommit', '', h.id)}</div>`;
  const s = S.snap.stashes.filter(x => x.branch === S.snap.status.branch);
  return s.length && !work().length ? `<div class="undo"><span>${t(s.length === 1 ? '1 stash on {b}' : '{n} stashes on {b}', { n: s.length, b: branch() })}<b class="clip">${esc(s[0].name)}</b></span>${btn('View', 'sel', '', 'stash:' + s[0].id)}</div>` : '';
}
const commitLabel = () => { const n = chosen().length; return S.amend && S.busy !== 'commit' ? plain('Amend last commit') : S.busy === 'commit' ? plain('Committing') : !n ? (full() ? plain('Commit') : plain('Commit to {b}', { b: branch() })) : full() ? plain(n === 1 ? 'Commit 1 file' : 'Commit {n} files', { n }) : plain(n === 1 ? 'Commit 1 file to {b}' : 'Commit {n} files to {b}', { n, b: branch() }); };
function simple() {
  const w = work(), vis = shown(), n = chosen().length, kind = S.sel === 'wip' ? 0 : S.sel.startsWith('stash:') ? 2 : 1, y = syncState(), g = S.set.graph, tab = (i, label, v, c) => `<button role="tab" aria-selected="${kind === i}" data-act="tab" data-v="${v}" data-key="t${i}">${t(label)}${c ? ' ' + c : ''}</button>`;
  const tabs = `<div class="tabs" role="tablist">${tab(0, 'Changes', 'changes', w.length)}${tab(1, 'History', 'history')}${tab(2, 'Stashes', 'stashes', S.snap.stashes.length)}</div>`; let side;
  if (kind === 1) side = `<div class="scroll plain" data-keep="history">${S.snap.commits.slice(0, 400).map(x => `<button class="${x.id === S.sel ? 'on' : ''}" data-act="sel" data-v="${x.id}" data-key="h-${x.id}"><span class="clip" style="display:block">${esc(x.msg)}</span><small class="clip">${esc(x.who)}, ${esc(when(x.time))}</small></button>`).join('') || `<div class="empty">${t('No commits yet')}</div>`}</div>`;
  else if (kind === 2) side = `<div class="scroll plain">${S.snap.stashes.map(x => `<button class="${'stash:' + x.id === S.sel ? 'on' : ''}" data-act="sel" data-v="stash:${x.id}" data-key="s-${x.id}"><span class="clip" style="display:block">${esc(x.name)}</span><small class="clip">${esc(x.branch)}, ${esc(when(x.time))}</small></button>`).join('') || `<div class="empty">${t('No stashes. Use Stash to set work aside without committing it.')}</div>`}</div>`;
  else if (S.snap.op) side = opSide();
  else side = `<div class="sub"><span>${w.length ? `<b>${n}</b> ${t('of {n} selected', { n: w.length })}` : t('Nothing to commit')}</span>${w.length ? `<button class="link" style="margin-left:auto" data-act="stash" data-key="stash">${t('Stash')}</button><button class="link" data-act="all" data-key="all">${t(vis.every(f => ticked(f) && !partial(f)) ? 'Select none' : 'Select all')}</button>` : ''}</div>
    ${fileFilter()}<div class="scroll" data-keep="files">${w.length ? `<ul class="files" data-rows="all">${rows('all', vis, f => `<li data-key="li-${esc(f.path)}" class="${S.file === f.path || S.picked.has(f.path) ? 'on' : ''} ${ticked(f) ? '' : 'skip'}"><input type="checkbox" data-act="stage" data-v="${esc(f.path)}" data-key="k-${esc(f.path)}" ${ticked(f) && !partial(f) ? 'checked' : ''} ${partial(f) ? 'data-part="1"' : ''} aria-label="${t('Include {f} in the commit', { f: f.path })}"><button class="name" data-act="file" data-v="${esc(f.path)}" data-key="f-${esc(f.path)}" title="${esc(f.orig ? f.orig + ' → ' + f.path : f.path)}">${base(f.path)}</button><button class="act" data-act="discard" data-v="${esc(f.path)}">${t('Discard')}</button>${badge(f.s)}</li>`)}</ul>${vis.length ? more(vis.length) : `<div class="empty">${t('No file matches')}</div>`}` : `<div class="empty">${t('No changes. Everything is committed.')}</div>`}</div>${strip()}
    <div class="cbox"><input type="text" data-in="msg" data-key="msg" placeholder="${esc(autoMsg() || plain('What did you change?'))}" aria-label="${t('Commit message')}" value="${esc(S.msg)}"><textarea rows="2" data-in="desc" data-key="desc" placeholder="${t('Description (optional)')}" aria-label="${t('Description (optional)')}">${esc(S.desc)}</textarea><button class="go clip" data-act="commit" data-key="go" ${canCommit() ? '' : 'disabled'}>${esc(commitLabel())}</button></div>`;
  return `<div class="big"><button data-act="repos" data-key="repo">${ic('repo')}<span style="min-width:0"><small>${t('Repository')}</small><b class="clip">${esc(S.snap.name)}</b></span>${ic('below')}</button><button data-act="branches" data-key="br">${ic('branch')}<span style="min-width:0"><small>${t('Current branch')}</small><b class="clip">${esc(branch())}</b></span>${ic('below')}</button>
   <button data-act="${y.act}" data-v="${y.v || ''}" data-key="sync" class="${y.hot ? 'hot' : ''}">${ic(y.icon)}<span style="min-width:0"><b class="clip">${esc(y.title)}</b><small class="clip">${esc(y.sub)}</small></span>${y.n ? `<span class="num">${y.n}</span>` : ''}${S.sync ? `<span class="m" style="margin-left:auto;font-size:12.5px">${t('Cancel')}</span>` : ''}${y.bar ? `<i class="pbar" style="width:${y.bar}%"></i>` : ''}</button>
   <button class="gt" data-act="gtoggle" data-key="gt" role="switch" aria-checked="${!!g}" style="grid-column:4">${ic('branch')}<span><b>${t('Graph')}</b><small>${t(g ? 'Always visible' : 'Hidden, click to show')}</small></span><span class="sw ${g ? 'on' : ''}"></span></button></div>
  <div class="simple ${g ? 'g' : ''}"><div class="side">${tabs}${side}</div><div class="diffpane">${mainPane()}</div><div class="grab" data-grab="sideWidth"></div>${g ? `<aside class="gpanel" aria-label="${t('Graph')}"><div class="grab" data-grab="graphWidth"></div>${glist()}</aside>` : ''}</div>`;
}

// ---------- Detailed ----------
const leaf = p => p.split(/[\\/]/).filter(Boolean).slice(-1)[0] || p;
const onBlank = () => full() && (S.page === 'tab' || S.page === 'start');
// Repositories by owner, with the ones used lately first. Shared by the menu and the new tab page.
function repoGroups(r, skip) {
  const by = new Map(); for (const x of [...r].sort((a, b) => a.name.localeCompare(b.name))) { const k = x.owner || plain('Other'); by.set(k, [...(by.get(k) || []), x]); }
  const last = r.length > 6 ? r.filter(x => x.used >= 0 && x.path !== skip).sort((a, b) => a.used - b.used).slice(0, 3) : [], groups = [...by].sort((a, b) => !a[1][0].owner - !b[1][0].owner || a[0].localeCompare(b[0])); if (last.length) groups.unshift([plain('Recent'), last]); return groups;
}
// What a new tab shows, like in a browser: a page for choosing what to open.
function newTabPage() {
  const q = (S.tabFind || '').toLowerCase().split(/\s+/), all = S.repos || [], open = S.set.tabs || [], hit = x => q.every(w => (x.owner + '/' + x.name + ' ' + x.path).toLowerCase().includes(w));
  const groups = repoGroups(all, '').map(([k, l]) => [k, l.filter(hit)]).filter(g => g[1].length);
  return `<main class="newtab">${repoTabs()}<div class="ntscroll" data-keep="newtab"><div class="nt"><h1>${t('Open a repository')}</h1>
   <div class="ntacts">${[['down', 'Clone a repository', 'clone'], ['repo', 'Open a local folder', 'open'], ['commit', 'Start a new project', 'create'], ['plus', 'Add every repository in a folder', 'addall']].map(x => `<button data-act="${x[2]}" data-key="nt-${x[2]}">${ic(x[0])}<span>${t(x[1])}</span></button>`).join('')}</div>
   ${all.length ? `<input class="find" data-ntfind data-key="ntfind" value="${esc(S.tabFind || '')}" placeholder="${t('Find a repository')}" aria-label="${t('Find a repository')}">` : ''}
   <div class="blist">${groups.map(([k, l]) => `<section data-key="ng-${esc(k)}"><h4>${esc(k)}</h4>${l.map(x => `<button class="br" data-act="openpath" data-v="${esc(x.path)}" title="${esc(x.path)}">${ic('repo')}<span class="bn clip">${esc(x.name)}</span><small class="clip">${esc(x.path)}</small><span class="r">${x.missing ? t('Not found') : open.includes(x.path) ? t('Open now') : ''}</span></button>`).join('')}</section>`).join('') || `<div class="empty">${all.length ? t('No repository matches') : t('Your repositories will be listed here')}</div>`}</div></div></div></main>`;
}
// One tab per open repository. Two with the same name also show their folder.
function repoTabs() {
  const l = S.set.tabs || [], blank = onBlank(), now = S.going || (blank ? '' : S.root), extra = S.blank || blank;
  return `<div class="rtabs" role="tablist" aria-label="${t('Open repositories')}">${l.map(p => { const n = leaf(p), twin = l.some(x => x !== p && leaf(x) === n); return `<div class="rtab ${p === now ? 'on' : ''}" data-key="rt-${esc(p)}" data-tab="${esc(p)}"><button role="tab" aria-selected="${p === now}" data-act="gotab" data-v="${esc(p)}" data-key="rn-${esc(p)}" title="${esc(p)}">${ic('repo')}<span class="clip">${esc(n)}</span>${twin ? `<small class="clip">${esc(leaf(p.slice(0, -n.length)))}</small>` : ''}</button><button class="rx" data-act="closetab" data-v="${esc(p)}" data-key="rx-${esc(p)}" title="${t('Close tab')}" aria-label="${t('Close {r}', { r: n })}">${ic('close')}</button></div>`; }).join('')}${extra ? `<div class="rtab ${blank && !S.going ? 'on' : ''}" data-key="rt-new" data-tab=""><button role="tab" aria-selected="${blank && !S.going}" data-act="newtab" data-key="rn-new">${ic('plus')}<span class="clip">${t('New tab')}</span></button>${l.length ? `<button class="rx" data-act="closetab" data-v="" data-key="rx-new" title="${t('Close tab')}" aria-label="${t('Close tab')}">${ic('close')}</button>` : ''}</div>` : ''}<button class="radd" data-act="newtab" data-key="repo" title="${t('New tab')} (Ctrl+T)" aria-label="${t('New tab')}">${ic('plus')}</button></div>`;
}
function detailed() {
  const st = S.snap.status, w = work(), busy = !!S.sync, T = (icon, label, act, n, v = '') => `<button data-act="${act}" data-v="${v}" data-key="tb-${label}">${ic(icon)}${t(label)}${n ? `<span class="num">${n}</span>` : ''}</button>`;
  const hue = id => { const c = S.graph.list.find(x => x.id === id); return c ? c.hue % 6 : 0; }, refs = k => S.snap.refs.filter(r => r.type === k);
  const R = (r, k) => `<button class="${k === 'branch' && r.name === st.branch ? 'cur' : ''}" data-act="sel" data-v="${r.id}" data-ref="${esc(r.name)}" data-kind="${k}" data-key="r-${k}-${esc(r.name)}" title="${esc(r.name)}" style="--c:var(--g${hue(r.id)})"><span class="pip ${k === 'tag' ? 't' : ''}"></span><span class="clip">${esc(k === 'remote' && one ? r.name.slice(r.name.indexOf('/') + 1) : r.name)}</span>${k === 'branch' && r.name === st.branch && (st.ahead || st.behind) ? `<span class="r">${st.behind ? '↓' + st.behind + ' ' : ''}${st.ahead ? '↑' + st.ahead : ''}</span>` : ''}</button>`;
  const q = S.treeFind || '', found = n => q.toLowerCase().split(/\s+/).every(x => n.toLowerCase().includes(x)); let any = false;
  // Long groups start folded. A search looks inside folded groups too.
  const group = (title, list, draw) => {
    const hit = list.filter(x => found(x.name)); if (!hit.length) return ''; any = true;
    const saved = (S.set.folds || {})[title], shut = !q && (saved === undefined ? title !== 'Branches' && list.length > 12 : saved);
    return `<h3><button class="fold" data-act="fold" data-v="${title}" data-key="fold-${title}" aria-expanded="${!shut}">${ic(shut ? 'right' : 'below')}${t(title)}<span class="r">${hit.length}</span></button></h3>${shut ? '' : hit.map(draw).join('')}`;
  };
  const newest = k => refs(k).sort((a, b) => b.time - a.time), one = S.snap.remotes.length === 1;
  const bottom = held('bottom', S.hold === 'all', () => { let bottom;
  if (S.sel === 'wip' && S.snap.op) bottom = `<div class="side">${opSide()}</div><div class="diffpane">${mainPane()}</div>`;
  else if (S.sel === 'wip' && w.length) {
    const li = (f, on) => `<li data-key="li-${esc(f.path)}" data-side="${on ? 1 : 0}" class="${S.file === f.path || S.picked.has(f.path) ? 'on' : ''}"><button class="name" data-act="file" data-v="${esc(f.path)}" data-key="${on ? 'x' : 'f'}-${esc(f.path)}" title="${esc(f.path)}">${base(f.path)}</button>${on ? '' : `<button class="act" data-act="discard" data-v="${esc(f.path)}">${t('Discard')}</button>`}<button class="act" style="opacity:1" data-act="${on ? 'unstage' : 'stage1'}" data-v="${esc(f.path)}">${t(on ? 'Unstage' : 'Stage')}</button>${badge(f.s)}</li>`;
    const vis = shown(), on = vis.filter(f => f.staged), off = vis.filter(f => f.unstaged), ff = fileFilter();
    bottom = `<div class="side ${ff ? 'ff3' : ''}">${ff}<div class="half"><div class="sub"><b>${t('Staged {n}', { n: on.length })}</b><button class="link" data-act="unstageall" ${on.length ? '' : 'disabled'}>${t('Unstage all')}</button></div><div class="scroll" data-keep="on"><ul class="files" data-rows="on">${rows('on', on, f => li(f, 1))}</ul></div></div><div class="half" style="border-top:1px solid var(--line)"><div class="sub"><b>${t('Unstaged {n}', { n: off.length })}</b><button class="link" data-act="stageall" ${off.length ? '' : 'disabled'}>${t('Stage all')}</button></div><div class="scroll" data-keep="off"><ul class="files" data-rows="off">${rows('off', off, f => li(f))}</ul></div></div></div>
     <div class="diffpane">${mainPane()}${S.amend ? strip() : ''}<div class="cline"><input data-in="msg" data-key="msg" placeholder="${esc(autoMsg() || plain('Commit message'))}" aria-label="${t('Commit message')}" value="${esc(S.msg)}"><button class="go" data-act="commit" data-key="go" ${canCommit() ? '' : 'disabled'}>${esc(commitLabel())}</button></div></div>`;
  } else if (S.sel === 'wip' || S.sel.startsWith('stash:')) bottom = `<div class="diffpane" style="grid-column:1/3">${mainPane()}</div>`;
  else { const c = (S.view && S.view.details) || commitOf(S.sel); bottom = c ? `<div class="side">${info(c, c.body)}<div class="scroll">${c.files ? fileList(c.files, S.file, 'file') : ''}</div></div><div class="diffpane">${mainPane()}</div>` : ''; }
  return bottom; });
  return `<div class="top">${repoTabs()}<div class="tools">${T('commit', 'Commit', 'sel', w.length, 'wip')}<i></i>${busy ? `<button data-act="cancelsync">${ic('sync')}${t('Cancel')}<i class="pbar" style="width:${S.sync.p ? S.sync.p.percent : 4}%;margin:0"></i></button>` : T('down', 'Pull', 'pull', S.snap.rewritten ? 0 : st.behind) + T('up', 'Push', 'push', st.ahead) + T('sync', 'Fetch', 'fetch')}<i></i>${T('branch', 'Branch', 'newbranch')}${T('merge', 'Merge', 'merge')}${T('rebase', 'Rebase', 'rebase')}${T('stash', 'Stash', 'stash')}<button class="where" data-act="branches" data-key="br">${ic('branch')}<span><small>${t('Current branch')}</small><b class="clip">${esc(branch())}</b></span>${ic('below')}</button></div></div>
  <div class="full"><nav class="tree" data-keep="tree"><div class="tfind"><input class="find" data-tree data-key="tree" value="${esc(q)}" placeholder="${t('Find a branch or tag')}" aria-label="${t('Find a branch or tag')}"></div>${group('Branches', newest('branch').sort((x, y) => (y.name === st.branch) - (x.name === st.branch)), r => R(r, 'branch'))}${group('Remotes', newest('remote'), r => R(r, 'remote'))}${group('Tags', newest('tag'), r => R(r, 'tag'))}${group('Stashes', S.snap.stashes, x => `<button class="${S.sel === 'stash:' + x.id ? 'cur' : ''}" data-act="sel" data-v="stash:${x.id}" data-key="s-${x.id}">${ic('stash')}<span class="clip">${esc(x.name)}</span></button>`)}${q && !any ? `<div class="empty">${t('Nothing matches')}</div>` : ''}</nav><div class="grab" data-grab="treeWidth"></div><div class="stack">${glist()}<div class="bottom">${bottom}<div class="grab" data-grab="fileWidth"></div></div><div class="grab row-grab" data-grab="topShare"></div></div></div>`;
}

// ---------- pages ----------
const KEYS = [['Every day', [['Ctrl+Enter', 'Commit'], ['Ctrl+P', 'Push'], ['Ctrl+Shift+P', 'Pull'], ['Ctrl+Shift+T', 'Fetch'], ['Ctrl+Shift+S', 'Stash changes'], ['F5', 'Refresh']]],
  ['Branches', [['Ctrl+B', 'Switch branch'], ['Ctrl+Shift+N', 'New branch'], ['Ctrl+Shift+R', 'Rename branch'], ['Ctrl+Shift+D', 'Delete branch'], ['Ctrl+Shift+M', 'Merge'], ['Ctrl+Shift+E', 'Rebase'], ['Ctrl+R', 'Create pull request']]],
  ['Moving around', [['Ctrl+F', 'Find commits'], ['Ctrl+1 to Ctrl+4', 'Changes, History, Stashes, Activity'], ['Ctrl+L', 'Switch layout'], ['Ctrl+G', 'Show or hide the graph'], ['Ctrl+= and Ctrl+-', 'Larger or smaller text'], ['Up, Down, Page Up, Page Down, Home, End', 'Move through lists']]],
  ['Tabs in Detailed', [['Ctrl+T', 'New tab'], ['Ctrl+W', 'Close tab'], ['Ctrl+Tab', 'Next tab']]],
  ['Files', [['Space', 'Include or leave out'], ['Ctrl+A', 'Select all files'], ['Delete', 'Discard changes']]],
  ['Open elsewhere', [['Ctrl+Shift+G', 'View on the web'], ['Ctrl+Shift+A', 'Open in the editor'], ['Ctrl+`', 'Open in the terminal'], ['Ctrl+Shift+F', 'Show the folder']]]];
const PAGES = {
  start: () => `<div class="start"><div><div class="brand">${BIG}<span>Grimgraph</span></div><h1>${t('Get started')}</h1>${[['down', 'Clone a repository', 'From GitHub, GitLab or any address', 'clone'], ['repo', 'Open a local folder', 'Any folder that already uses Git', 'open'], ['commit', 'Start a new project', 'Begin tracking a folder with Git', 'create']].map(x => `<button class="act" data-act="${x[3]}">${ic(x[0])}<span><b>${t(x[1])}</b><small>${t(x[2])}</small></span></button>`).join('')}</div>
   <div class="recent"><h3>${t('Recent')}</h3>${S.recent.slice(0, 6).map(r => `<button data-act="openpath" data-v="${esc(r.path)}"><b>${esc(r.name)}</b><small class="clip">${esc(r.path)}</small><em>${esc(recentNote(r) || plain('Up to date'))}</em></button>`).join('')}<p>${t('Or drop a folder here')}</p></div></div>`,
  nogit: () => `<div class="center">${BIG}<h1>${t('Git isn’t installed')}</h1><p>${t('Grimgraph needs Git to work. Install it once, then come back and check again.')}</p><div class="btns">${btn('Get Git', 'getgit', 'pri')}${btn('Check again', 'checkgit')}${btn('Locate Git', 'locategit')}</div></div>`,
  settings() {
    const s = S.set, nav = ['Appearance', 'Name and account', 'External tools', 'Shortcuts', 'About'], sel = (k, o) => `<select class="pick2" data-set="${k}" data-key="set-${k}">${Object.entries(o).map(([v, l]) => `<option value="${v}" ${String(s[k]) === v ? 'selected' : ''}>${t(l)}</option>`).join('')}</select>`, sw = (k, l) => `<div class="rowset"><span>${t(l)}</span><button class="sw ${s[k] ? 'on' : ''}" role="switch" aria-checked="${!!s[k]}" aria-label="${t(l)}" data-act="flip" data-v="${k}" data-key="flip-${k}"></button></div>`, row = (l, h) => `<div class="rowset"><span>${t(l)}</span>${h}</div>`, id = S.id || { name: '', email: '' };
    const mg = k => `<svg viewBox="0 0 150 74" aria-hidden="true"><rect width="150" height="74" fill="var(--bg)"/><rect width="150" height="13" fill="var(--panel)"/><g fill="none" stroke-width="${Math.min(G[k].w, 4)}" ${G[k].dash ? 'stroke-dasharray="6 4"' : ''}><path d="M26 28V74" stroke="var(--g0)"/><path d="${lineOf(k) === 'step' ? 'M26 28H52V74' : lineOf(k) === 'diag' ? 'M26 28L52 50V74' : 'M26 28C26 42 52 40 52 56V74'}" stroke="var(--g1)"/></g><g style="--c:var(--g0)">${node(k, 'head', 26, 28)}</g><g style="--c:var(--g1)">${node(k, 'dot', 52, 56)}</g><g style="--c:var(--g0)">${node(k, 'dot', 26, 58)}</g><rect x="74" y="25" width="58" height="5" rx="2" fill="var(--text)"/><rect x="74" y="54" width="42" height="5" rx="2" fill="var(--dim)"/></svg>`;
    const body = [
      () => `<h1>${t('Appearance')}</h1><h3>${t('Layout')}</h3><div class="lay">${[['simple', 'Simple'], ['full', 'Detailed']].map(([k, l]) => `<button class="${s.layout === k ? 'on' : ''}" data-act="layout" data-v="${k}">${mini(k)}<b>${t(l)}</b></button>`).join('')}</div><h3>${t('Theme')}</h3><div class="thg">${Object.entries(THEMES).map(([k, l]) => `<button data-theme="${k}" class="${s.theme === k ? 'on' : ''}" aria-pressed="${s.theme === k}" data-act="theme" data-v="${k}" data-key="th-${k}">${mg(k)}<b>${t(l)}</b></button>`).join('')}</div><h3>${t('Other')}</h3>${row('Text size', sel('text', { 0.9: 'Small', 1: 'Normal', 1.15: 'Large', 1.3: 'Extra large' }))}${row('Graph lines', sel('lines', { round: 'Rounded', theme: 'Match the theme' }))}${sw('graph', 'Keep the graph visible in the Simple layout')}${sw('pullPreview', 'Show Now and After before pulling')}`,
      () => `<h1>${t('Name and account')}</h1><p class="lead">${t('Attached to every commit, and visible to anyone if the repository is public.')}</p><div class="form"><label class="fld"><span>${t('Name')}</span><input data-id="name" data-key="id-name" value="${esc(id.name)}"></label><label class="fld"><span>${t('Email')}</span><input data-id="email" data-key="id-email" value="${esc(id.email)}"></label><div class="tip"><div><b>${t('Keep your email private')}</b><small>${t('Use the noreply address from GitHub. Commits still show your name.')}</small></div>${(s.accounts || []).some(a => a.kind === 'github') ? btn('Use mine', 'usenoreply', '', s.accounts.find(a => a.kind === 'github').noreply) : btn('Find my address', 'noreply')}</div><label class="fld"><span>${t('Applies to')}</span><select class="pick2" style="width:100%;padding:8px" data-id="local" data-key="id-local"><option value="">${t('All repositories on this computer')}</option>${S.root ? `<option value="1" ${id.local ? 'selected' : ''}>${t('Only {r}', { r: S.name })}</option>` : ''}</select></label>${btn('Save', 'saveid', 'pri')}</div><h3>${t('Accounts')}</h3>${['github', 'gitlab'].map(k => { const a = (s.accounts || []).find(x => x.kind === k); return row(HOST[k], a ? `<span class="acc">${t('Signed in as {n}', { n: a.login })}${a.host !== 'gitlab.com' && k === 'gitlab' ? ', ' + esc(a.host) : ''} ${btn('Sign out', 'signout', '', k)}</span>` : btn('Sign in', 'signin', '', k)); }).join('')}<p class="lead" style="margin-top:10px">${t('Git keeps the sign-in on this computer. Grimgraph never sees your password.')}</p>`,
      () => `<h1>${t('External tools')}</h1><p class="lead">${t('Used when you open files or folders from Grimgraph.')}</p>${row('Code editor', sel('editor', { vscode: 'VS Code', cursor: 'Cursor', folder: 'None, show the folder' }))}${row('Terminal', sel('terminal', S.platform === 'darwin' ? { terminal: 'Terminal', iterm: 'iTerm' } : { powershell: 'PowerShell', wt: 'Windows Terminal', cmd: 'Command Prompt' }))}${row('Git location', `<span>${esc(s.git || plain('Found automatically'))} ${btn('Change', 'locategit')}</span>`)}${sw('autoFetch', 'Check for new work every 10 minutes')}`,
      () => `<h1>${t('Shortcuts')}</h1>${KEYS.map(([h, l]) => `<h3>${t(h)}</h3>${l.map(([k, v]) => row(v, `<kbd>${esc(S.platform === 'darwin' ? k.replace(/Ctrl/g, '⌘') : k)}</kbd>`)).join('')}`).join('')}`,
      () => `<div class="brand" style="margin-top:14px">${BIG}<span>Grimgraph</span></div><p class="lead">${t('Version {v}. Free and open source under the MIT License.', { v: S.version })}</p>${row('Installed Git', `<span>${esc(S.git)}</span>`)}${row('Usage data', `<span>${t('Never collected or sent')}</span>`)}${row('Details for bug reports', btn('Copy system info', 'sysinfo'))}`,
    ][S.tab]();
    return `<div class="set"><nav>${nav.map((x, i) => `<button class="${i === S.tab ? 'on' : ''}" data-act="settab" data-v="${i}" data-key="nav${i}">${t(x)}</button>`).join('')}</nav><section data-keep="set">${body}</section></div>`;
  },
  activity() {
    const A = S.act || [], ICON = { discard: 'trash', trash: 'trash', stash: 'stash', commit: 'commit', branch: 'branch', push: 'up', pull: 'down', merge: 'merge', rebase: 'rebase', reset: 'undo', tag: 'branch', revert: 'undo', 'commit-pick': 'pick' };
    const list = `<h1>${t('Undo')}</h1><p class="lead">${t('Everything you did in {r} with Grimgraph, newest first.', { r: S.name })}</p>${A.map(e => `<div class="ur">${ic(ICON[e.type] || 'commit')}<span><b>${esc(e.title)}</b><small>${esc(when(e.time))}${e.why ? '. ' + esc(plain(e.why)) + '.' : e.type === 'push' ? '. ' + t('Others may have it, so it can’t be undone.') : e.type === 'discard' ? '. ' + t('Grimgraph kept a copy for 30 days.') : ''}</small></span>${e.can ? btn(e.action, 'undo', '', e.id) : ''}</div>`).join('') || `<div class="empty">${t('Nothing yet. What you commit, stash, merge or discard will be listed here.')}</div>`}`;
    const L = S.lost || [], c = S.lostView, lost = () => `<h1>${t('Lost commits')}</h1><p class="lead">${t('Commits that no branch points to anymore. Git usually keeps them for about 30 days.')}</p>${L.length ? `<div class="lost"><div class="plain" data-keep="lost">${L.map(x => `<button class="${c && c.details.id === x.id ? 'on' : ''}" data-act="lostsel" data-v="${x.id}" data-key="l-${x.id}"><b class="clip" style="display:block">${esc(x.msg)}</b><small>${esc(x.who)}, ${esc(when(x.time))}</small></button>`).join('')}</div><div class="diffpane">${c ? `${info(c.details, c.details.body)}<div class="files top">${fileList(c.details.files, c.file, 'lostfile')}</div>${diffHtml(c.file, c.diff)}<div class="cline">${btn('Restore as branch', 'lostbranch', 'pri', c.details.id)}${btn('Cherry-pick into current branch', 'pick', '', c.details.id)}</div>` : ''}</div></div>` : `<div class="empty">${t('No lost commits. Every commit belongs to a branch.')}</div>`}`;
    return `<div class="set"><nav>${['Undo', 'Lost commits'].map((x, i) => `<button class="${i === S.tab ? 'on' : ''}" data-act="settab" data-v="${i}" data-key="nav${i}">${t(x)}</button>`).join('')}</nav><section style="max-width:none" data-keep="set">${S.tab ? lost() : list}</section></div>`;
  },
  rebase() {
    const r = S.reb, n = r.steps.length, grip = '<svg class="grip" viewBox="0 0 10 16"><path d="M2 3h.01M8 3h.01M2 8h.01M8 8h.01M2 13h.01M8 13h.01" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>', NAMES = { keep: 'Keep', squash: 'Squash', reword: 'Reword', drop: 'Drop' };
    const plan = r.steps.map((s, i) => `<div class="rl ${NAMES[s.action]}" draggable="true" data-row="${i}">${grip}<select data-step="${i}" data-key="st-${s.id}" aria-label="${t('What to do with {m}', { m: s.old })}">${Object.entries(NAMES).map(([k, l]) => `<option value="${k}" ${s.action === k ? 'selected' : ''}>${t(l)}</option>`).join('')}</select><span class="rm">${s.action === 'reword' ? `<textarea rows="1" data-word="${i}" data-key="w-${s.id}" aria-label="${t('New message')}">${esc(s.msg)}</textarea><small>${t('was “{m}”', { m: s.old })}</small>` : `<b>${esc(s.old)}</b>${s.action === 'squash' ? `<small>${t('joins the commit below')}</small>` : s.action === 'drop' ? `<small>${t('will be removed')}</small>` : ''}`}</span><code>${s.id.slice(0, 7)}</code></div>`).join('');
    return `<div class="reb"><header><h1>${r.onto ? t('Rebase {a} onto {b}', { a: r.branch, b: r.onto }) : t('Rebase {a}', { a: r.branch })}</h1><p>${t(n === 1 ? '1 commit.' : '{n} commits. Drag to reorder, or press Alt with an arrow key.', { n })}${r.pushed ? ' ' + t('Some are already pushed, so you will need to force push afterwards.') : ''}</p></header><div class="rb2"><div data-keep="plan"><h3>${t('Your plan')}</h3>${plan}</div><div data-keep="result"><h3>${t('Result')}</h3><div id="result">${resultHtml()}</div></div></div><footer>${btn('Cancel', 'back')}${btn('Start rebase', 'startrebase', 'pri', '', !!S.busy)}</footer></div>`;
  },
};
const recentNote = r => (r.missing ? plain('Not found') : r.files ? files(r.files) : r.behind ? plain('{n} to pull', { n: r.behind }) : r.ahead ? plain('{n} to push', { n: r.ahead }) : '');
function resultHtml() {
  const r = S.reb, list = []; let err = '';
  for (const s of r.steps.slice().reverse()) { if (s.action === 'drop') continue; if (s.action === 'squash') { if (!list.length) { err = plain('The oldest commit has nothing below it to join. Choose Keep for it.'); continue; } list[0].n++; } else list.unshift({ id: s.id + '*', msg: (s.action === 'reword' ? s.msg : s.old).split('\n')[0], n: 1 }); }
  list.forEach((c, i) => { c.parents = [list[i + 1] ? list[i + 1].id : r.under[0] ? r.under[0].id : null].filter(Boolean); c.fresh = c.n > 1 ? plain('{n} into 1', { n: c.n }) : ''; });
  const all = [...list, ...r.under.slice(0, 3)], top = all[0], refs = c => [...(c === top || c.id === (top && top.id) ? [['head', r.branch]] : []), ...(c.id.endsWith('*') ? [] : refsOf(c).filter(x => x[1] !== r.branch && x[0] !== 'head').slice(0, 2))];
  const p = r.check, say = err || (!p ? plain('Checking for conflicts') : !p.conflicts ? plain('Conflicts can’t be predicted for this plan. You can undo this from Activity.') : p.conflicts.length ? plain('“{m}” will conflict in {f}. You’ll choose which version to keep.', { m: p.at, f: p.conflicts.slice(0, 3).join(', ') }) : plain('No conflicts found. You can undo this from Activity.')) + (r.dirty && !err ? ' ' + plain('Your uncommitted files are set aside and put back.') : '');
  r.bad = !!err; return (all.length ? miniGraph(all, refs, 46, top.id) : `<div class="empty">${t('Every commit will be removed')}</div>`) + `<p class="lead" style="margin-top:16px">${esc(say)}</p>`;
}
const welcome = () => `<div class="veil solid"><div class="pick"><div class="logo" style="font-size:34px;gap:18px"><span class="bigl">${BIG}</span>Grimgraph</div><h1>${t('Choose your layout')}</h1><p>${t('Same repository, two ways to see it. Switch anytime from the top right.')}</p><div class="cards"><button class="card" data-act="layout" data-v="simple">${mini('simple')}<div><b>${t('Simple')}</b><span>${t('Tick files and commit, with the graph always beside you. Feels like GitHub Desktop.')}</span></div></button><button class="card" data-act="layout" data-v="full">${mini('full')}<div><b>${t('Detailed')}</b><span>${t('Graph, branches and staging on one screen. Feels like Sourcetree.')}</span></div></button></div></div></div>`;
// Pages that open on top of a repository. The arrow, Esc, Alt+Left and the mouse's back button all leave them.
const away = () => ['settings', 'activity', 'rebase'].includes(S.page);
const findBar = () => (S.find && S.page === 'repo' && S.snap ? `<div class="findbar" role="search"><input class="find" data-findc data-key="findc" value="${esc(S.find.q)}" placeholder="${t('Message, author or commit ID')}" aria-label="${t('Find commits')}"><span class="m">${S.find.q.trim() ? (S.find.list.length ? t('{i} of {n}', { i: S.find.i + 1, n: S.find.list.length }) : t('No matches')) : ''}</span><button data-act="findstep" data-v="-1" data-key="fu" title="${t('Previous')} (Shift+Enter)" aria-label="${t('Previous')}" style="transform:rotate(180deg)">${ic('below')}</button><button data-act="findstep" data-v="1" data-key="fd" title="${t('Next')} (Enter)" aria-label="${t('Next')}">${ic('below')}</button><button data-act="findoff" data-key="fx" title="${t('Close')} (Esc)" aria-label="${t('Close')}">${ic('close')}</button></div>` : '');
function screen() {
  const repo = S.page === 'repo' && S.snap, f = !S.set.layout ? '' : full(), inRepo = !!S.root && !onBlank(), st = S.snap && S.snap.status;
  const top = `<header class="title">${away() ? `<button class="goback" data-act="back" data-key="goback" title="${t('Back')} (Alt+Left)" aria-label="${t('Back')}">${ic('left')}</button>` : ''}<button class="logo" data-act="home" data-key="home" title="${t(S.page === 'repo' ? 'Repositories' : 'Back')}">${LOGO}Grimgraph</button>${S.platform === 'darwin' || !S.set.layout ? '' : `<nav class="mbar" aria-label="${t('Menu')}">${['File', 'Edit', 'View', 'Repository', 'Branch', 'Help'].map(x => `<button data-act="appmenu" data-v="${x}" data-key="mb-${x}" data-bar="${x}" aria-haspopup="menu" aria-expanded="${S.bar === x}">${t(x)}</button>`).join('')}<button class="all" data-act="appmenu" data-v="" data-key="mb-all">${t('Menu')}</button></nav>`}<span class="sp"></span>${inRepo ? `<button class="ghost" data-act="page" data-v="activity" data-key="act" aria-pressed="${S.page === 'activity'}">${t('Activity')}</button>` : ''}<button class="ghost themebtn" data-act="themes" data-key="theme" title="${t('Theme: {n}', { n: THEMES[S.set.theme] })}" aria-label="${t('Theme: {n}', { n: THEMES[S.set.theme] })}"><span class="swat">${[0, 1, 2, 3].map(i => `<i style="--c:var(--g${i})"></i>`).join('')}</span></button>${S.root ? `<div class="seg" role="group" aria-label="${t('Layout')}"><button data-act="layout" data-v="simple" data-key="l1" aria-pressed="${!f}">${t('Simple')}</button><button data-act="layout" data-v="full" data-key="l2" aria-pressed="${!!f}">${t('Detailed')}</button></div>` : ''}${S.page === 'nogit' ? '' : `<button class="btn" style="padding:4px 11px" data-act="page" data-v="settings" data-key="settings" aria-pressed="${S.page === 'settings'}">${t('Settings')}</button>`}</header>`;
  const foot = `<footer class="status">${inRepo && st ? `<span>${esc(branch())}</span><span>${st.ahead ? t('{n} to push', { n: st.ahead }) : st.behind ? '' : t(!S.snap.remotes.length ? 'Not connected to a remote' : !st.branch ? '' : st.tracked ? 'Up to date' : 'Not published yet')}</span>${st.behind && !S.snap.rewritten ? `<span>${t('{n} to pull', { n: st.behind })}</span>` : ''}` : ''}<span class="sp"></span>${S.update ? `<button class="upd" data-act="restart" data-key="upd">${t('Update to {v}', { v: S.update })}</button>` : ''}<span>${inRepo && S.snap && S.snap.remotes.length ? esc(ago(S.snap.fetched)) : ''}</span></footer>`;
  return top + findBar() + (onBlank() ? newTabPage() : repo ? (f ? detailed() : simple()) : `<main class="page">${(PAGES[S.page] || (() => ''))()}</main>`) + foot;
}
