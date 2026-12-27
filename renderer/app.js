'use strict';
// Reacts to clicks, keys and changes on disk, and asks the main process to run Git.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const call = async (area, name, args) => { const r = await window.grim[area](name, ...args); if (r.error) throw Object.assign(new Error(r.error.message), r.error); return r.ok; };
const app = (name, ...a) => call('app', name, a), git = (name, ...a) => call('repo', name, a);
let toastTimer; const toast = (s, act) => { const e = $('#toast'); e.textContent = s; if (act) e.insertAdjacentHTML('beforeend', `<button data-act="${act[1]}" data-v="${esc(act[2])}">${t(act[0])}</button>`); e.classList.toggle('act', !!act); e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), act ? 8000 : 2600); };

// ---------- drawing ----------
let tabDrag = null, typing = false, waiting = false; const spots = new Map();
function render() {
  if (typing || (tabDrag && tabDrag.on)) { waiting = true; return; }
  const box = $('#app'); if (S.fresh && S.snap) { S.fresh = false; box.innerHTML = ''; } const a = document.activeElement, key = a && box.contains(a) && a.dataset.key;
  $$('#app [data-keep]').forEach(e => spots.set(e.dataset.keep, [e.scrollTop, e.scrollLeft]));
  box.className = S.page === 'repo' && S.snap ? 'repo' : ''; morph(box, screen()); panes();
  const f = $('#app [data-fill]'); if (f && f._html !== S.fill) { f._html = S.fill; f.innerHTML = S.fill; }
  $$('#app [data-rows]').forEach(e => morphRows(e, S.rows[e.dataset.rows] || []));
  $$('#app [data-part]').forEach(e => { e.indeterminate = true; }); $$('#app input:not([data-part])').forEach(e => { e.indeterminate = false; });
  // A list that was away for a while comes back where you left it.
  $$('#app [data-keep]').forEach(e => { if (e._kept) return; e._kept = true; const k = spots.get(e.dataset.keep); if (k) { e.scrollTop = k[0]; e.scrollLeft = k[1]; } });
  paintGraph(); const g = $('#glist'); if (g) g.onscroll = () => { paintGraph(); if (S.snap.more && !S.growing && g.scrollTop + g.clientHeight > g.scrollHeight - 600) { S.growing = true; S.limit *= 2; refresh().finally(() => { S.growing = false; }); } };
  if (key && document.activeElement !== a) { const e = document.querySelector(`#app [data-key="${CSS.escape(key)}"]`); if (e) e.focus({ preventScroll: true }); }
}
// Every divider can be dragged. A double click puts it back.
const PANES = { graphWidth: ['--gp', 'px', 400, () => [260, innerWidth - 640]], sideWidth: ['--sw', 'px', 300, () => [230, 520]], treeWidth: ['--tw', 'px', 216, () => [160, 420]], fileWidth: ['--fw', 'px', 340, () => [240, innerWidth - S.set.treeWidth - 320]], authorWidth: ['--ca', 'px', 110, () => [60, 320]], dateWidth: ['--cd', 'px', 124, () => [60, 260]], hashWidth: ['--ch', 'px', 66, () => [60, 200]], topShare: ['--ts', '%', 54, () => [20, 80]] };
function panes() { for (const k in PANES) document.documentElement.style.setProperty(PANES[k][0], S.set[k] + PANES[k][1]); }
document.addEventListener('compositionstart', () => { typing = true; });
document.addEventListener('compositionend', () => { typing = false; if (waiting) { waiting = false; setTimeout(render); } });
window.addEventListener('resize', () => { closeMenu(); paintGraph(); });

// ---------- loading ----------
let seen = '', turn = 0;
function digest(s) {
  s.byId = new Map(); for (const r of s.refs) s.byId.set(r.id, [...(s.byId.get(r.id) || []), r]);
  const list = s.commits.map(c => ({ ...c })), n = s.status.files.length;
  if (n || s.op) list.unshift({ id: 'wip', msg: s.op ? `${plain(OP[s.op.type][0])} ${s.op.type === 'rebase' ? s.op.branch : s.op.name || ''}` : plain('Uncommitted: {f}', { f: files(n) }), who: plain('You'), time: 0, parents: [s.status.oid, s.op && s.op.type === 'merge' && s.op.commit].filter(Boolean) });
  if (S.amend && S.amend !== s.status.oid) S.amend = ''; S.snap = s; S.graph = layoutGraph(list); if (S.find) lookup(); if (S.seed) { S.seed = false; S.part = new Set(s.status.files.filter(f => f.staged && f.unstaged).map(f => f.path)); } if (!s.op) { const here = new Set(s.status.files.map(f => f.path)); for (const k of [S.off, S.part, S.picked]) for (const p of k) if (!here.has(p)) k.delete(p); keepTicks(); }
  if (S.sel.startsWith('stash:') ? !s.stashes.some(x => 'stash:' + x.id === S.sel) : S.sel !== 'wip' && !commitOf(S.sel)) S.sel = s.stashes.length && S.sel.startsWith('stash:') ? 'stash:' + s.stashes[0].id : 'wip';
}
const keepTicks = () => { if (S.root) localStorage.setItem('ticks:' + S.root, JSON.stringify({ off: [...S.off], part: [...S.part] })); };
let running = null, again = false, pending = 0, epoch = 0, chain = Promise.resolve();
// Shows the result of a small step at once and lets Git catch up. Quick clicks queue up, none are lost.
function quick(change, fn) {
  change(); epoch++; pending++; render();
  chain = chain.then(fn).catch(explain).finally(() => { pending--; seen = ''; if (!pending) return refresh(); }); return chain;
}
// Reads the repository. Several requests at once collapse into one more read.
function refresh() {
  if (!S.root) return Promise.resolve();
  if (pending) return Promise.resolve(); if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false; const root = S.root, mark = epoch;
      try { const s = await git('snapshot', S.limit); if (s.root !== root) continue; if (root !== S.root) { again = !!S.root; continue; } if (mark !== epoch) { again = !pending; continue; } const now = JSON.stringify(s); if (now !== seen) { seen = now; digest(s); if (S.page === 'repo') render(); } await load(); }
      catch (e) { if (root !== S.root) again = !!S.root; else { if (!S.snap || e.kind === 'missing' || e.kind === 'nogit') { S.root = ''; S.page = e.kind === 'nogit' ? 'nogit' : 'start'; render(); } toast(plain(e.message)); } }
    } while (again);
  })().finally(() => { running = null; });
  return running;
}
// Commits and stashes never change, so what was read once is shown again without waiting.
const memory = new Map();
function recall(key, fn) {
  key = S.root + '|' + key; let p = memory.get(key); if (p) { memory.delete(key); memory.set(key, p); return p; }
  p = fn(); memory.set(key, p); p.catch(() => memory.delete(key)); if (memory.size > 300) memory.delete(memory.keys().next().value); return p;
}
const pickFile = (list, path) => list.find(x => x.path === path) || list[0];
const readFiles = sel => recall('files|' + sel, () => (sel.startsWith('stash:') ? git('stashDetails', sel.slice(6)) : git('details', sel)));
const readDiff = (sel, f) => recall('diff|' + sel + '|' + f.path + (S.set.hideWs ? '|w' : ''), () => (sel.startsWith('stash:') ? git('stashDiff', sel.slice(6), f, !!S.set.hideWs) : git('commitDiff', sel, f, !!S.set.hideWs)));
// Fetches whatever the middle of the window needs for the current selection.
async function load() {
  if (!S.root || !S.snap) return; const me = ++turn, sel = S.sel; let v = {}, file = S.want || S.file, f;
  try {
    if (sel === 'wip') { const op = S.snap.op; f = pickFile(op ? [...work()].sort((a, b) => !!b.conflict - !!a.conflict) : work(), file); if (f) { if (op && f.conflict) v.conflict = await git('conflict', f.path); else v.diff = await git('workDiff', f.path, !!S.set.hideWs); } }
    else if (sel !== 'stash:' && sel !== 'none') { const got = await readFiles(sel); if (sel.startsWith('stash:')) v.files = got; else v.details = got; f = pickFile(v.files || got.files, file); if (f) v.diff = await readDiff(sel, f); }
  } catch (e) { if (me === turn) { S.hold = ''; render(); toast(plain(e.message)); } return; }
  if (me !== turn) return; file = f ? f.path : ''; v.sel = sel; const same = !S.hold && file === S.file && JSON.stringify(v) === JSON.stringify(S.view); S.hold = ''; S.file = file; S.want = ''; if (!same) { S.view = v; if (S.page === 'repo') render(); }
}
// The highlight moves at once. The old content stays until the new one is ready, or for a quarter of a second.
let holdTimer; function show(hold) { S.hold = hold; clearTimeout(holdTimer); holdTimer = setTimeout(() => { if (S.hold) { S.hold = ''; render(); } }, 250); render(); return load(); }
// Counts what the user opened, so a slow command never pulls them away from something they opened meanwhile.
let picks = 0; const stay = () => { const n = picks; return id => { if (n === picks) return select(id); }; };
function select(id) { picks++; if (S.sel === id) { render(); return load(); } S.sel = id; S.file = S.want = ''; S.view = null; S.picked.clear(); return show('all'); }
function openFile(p) { if (S.file === p && S.view && (S.view.diff || S.view.conflict)) return render(); S.file = S.want = p; if (S.view) S.view = { ...S.view, diff: undefined, conflict: undefined }; return show(S.snap.op && S.sel === 'wip' ? 'all' : 'diff'); }
let peekTimer; document.addEventListener('pointerover', e => { clearTimeout(peekTimer); const r = e.target.closest('.row[data-act=sel], .plain [data-act=sel]'); if (!r || r.dataset.v === 'wip' || r.dataset.v === S.sel) return; const id = r.dataset.v; peekTimer = setTimeout(() => { readFiles(id).then(d => { const f = (d.files || d)[0]; if (f) return readDiff(id, f); }).catch(() => {}); }, 70); });

// Runs one Git action, refreshes, and explains anything that went wrong.
async function run(fn, done, busy = 'git') {
  if (S.busy) return false; S.busy = busy; if (pending) await chain; if (busy === 'commit') render();
  let err = null; try { await fn(); } catch (e) { err = e; }
  S.busy = ''; await refresh(); if (err) return explain(err); if (S.page === 'repo') render(); if (done) toast(done); return true;
}
// After something is removed, the message itself offers to bring it back.
async function undoToast(text, type) { const [e] = await git('activity').catch(() => []); toast(text, e && e.can && e.type === type ? [e.action === 'Undo' ? 'Undo' : 'Restore', 'undo', e.id] : null); }
function explain(e) {
  const code = e.detail && e.detail !== e.message ? `<details><summary>${t('Message from Git')}</summary><code>${esc(e.detail)}</code></details>` : '';
  if (e.kind === 'canceled') { toast(plain('Canceled')); return false; }
  if (e.kind === 'conflict' && S.snap && S.snap.op) { S.page = 'repo'; closeDlg(); select('wip'); toast(plain('Some files conflict. Choose which version to keep.')); return false; }
  if (/tell me who you are|empty ident|auto-detect email/i.test(e.detail || '')) { dialog({ title: plain('Tell Git who you are'), body: () => `<p>${t('Every commit carries a name and an email. Set yours once and it is used from then on.')}</p>`, buttons: [['Not now'], ['Set name and email', 'pri', () => { S.tab = 1; openPage('settings', 1); }]] }); return false; }
  if (e.kind === 'dirty') dialog({ title: plain('Your uncommitted work is in the way'), body: () => `<p>${esc(plain(e.message))}</p><p>${t('Nothing was changed. Commit or stash your files, then try again.')}</p>${code}`, buttons: [['Close'], ...(work().length && !(S.snap && S.snap.op) ? [['Stash', 'pri', () => { setTimeout(() => A.stash()); }]] : [])] });
  else if (e.kind === 'network') dialog({ title: plain('Can’t reach the server'), body: () => `<p>${t('Check your internet connection and try again. Your work here is safe.')}</p>${code}`, buttons: [['Close', 'pri']] });
  else if (e.kind === 'input' || e.kind === 'busy' || e.kind === 'pushed' || e.kind === 'markers') toast(plain(e.message));
  else dialog({ title: plain('That didn’t work'), body: () => `<p>${esc(plain(e.message))}</p>${code}`, buttons: [['Close', 'pri']] });
  return false;
}

// ---------- dialogs ----------
// buttons: [label, class, action(values)]. An action that returns false keeps the dialog open.
let D = null, before = null, dlgNo = 0;
function dialog(o) { if (!D) before = document.activeElement; D = o; D.no = ++dlgNo; D.v = D.v || {}; D.busy = false; D.error = ''; closeMenu(); drawDlg(); const f = $('.dlg input:not([type=checkbox])') || $('.dlg .btn.pri') || $('.dlg .btn'); if (f) { f.focus(); if (f.select) f.select(); } }
function drawDlg() {
  if (!D) return; const btns = typeof D.buttons === 'function' ? D.buttons(D.v) : D.buttons;
  morph($('#float'), `<div class="veil"><div class="dlg ${D.slim ? 'slim' : ''}" data-key="dlg${D.no}" role="dialog" aria-modal="true" aria-labelledby="dt" style="width:min(${D.width || 480}px,100%)"><h2 id="dt">${esc(D.title)}</h2>${D.slim ? `<button class="x" data-d="0" aria-label="${t('Cancel')}">${ic('close')}</button>` : ''}${D.body(D.v)}${D.error ? `<p class="warn" role="alert" style="border-radius:8px;margin:12px 0 0">${esc(D.error)}</p>` : ''}<div class="btns">${btns.map((b, i) => D.slim && !i ? '' : `<button class="btn ${b[1] || ''}" data-d="${i}" data-key="d${i}" ${D.busy || b[3] ? 'disabled' : ''}>${t(b[0])}</button>`).join('')}</div></div></div>`);
  filterDlg();
}
function closeDlg() { if (!D) return; const d = D; D = null; $('#float').innerHTML = ''; if (d.closed) d.closed(); if (before && before.isConnected) before.focus(); }
async function press(i) {
  if (!D || D.busy) return; const me = D, b = (typeof D.buttons === 'function' ? D.buttons(D.v) : D.buttons)[i]; if (!b || b[3]) return; if (!b[2]) return closeDlg();
  me.busy = true; me.error = ''; let keep; try { keep = await b[2](me.v); } catch (e) { if (D !== me) return explain(e); me.busy = false; if (['input', 'missing', 'notrepo'].includes(e.kind)) { me.error = plain(e.message); return drawDlg(); } closeDlg(); return explain(e); }
  me.busy = false; if (D === me) { if (keep === false) drawDlg(); else closeDlg(); }
}
const field = (label, name, v, hint) => `<label class="fld"><span>${t(label)}</span><input data-f="${name}" data-key="f-${name}" value="${esc(v || '')}" spellcheck="false">${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const option = (name, value, cur, title, sub) => `<button type="button" class="opt ${cur === value ? 'on' : ''}" role="radio" aria-checked="${cur === value}" data-o="${name}" data-ov="${esc(value)}" data-key="o-${esc(value)}"><i></i><span style="min-width:0"><b class="clip" style="display:block">${esc(title)}</b><small>${esc(sub)}</small></span></button>`;
const sure = (title, text, label, fn, bad = true) => dialog({ title, body: () => `<p>${esc(text)}</p>`, buttons: [['Cancel'], [label, bad ? 'bad' : 'pri', fn]] });

// ---------- menus ----------
// The same three groups everywhere: the default branch, the ones you used lately, and the rest by name.
const short = n => n.slice(n.indexOf('/') + 1);
function branchGroups(kind) {
  const st = S.snap.status, u = S.snap.usual, local = S.snap.refs.filter(r => r.type === 'branch'), own = new Map(local.map(r => [r.name, r])), m = u.main || ['main', 'master'].find(n => own.has(n)) || 'main';
  // A remote copy is listed when there is no local branch, or, for merge and rebase, when it is newer.
  const far = kind === 'delete' ? [] : S.snap.refs.filter(r => r.type === 'remote' && (!own.has(short(r.name)) || (kind === 'pick' && own.get(short(r.name)).time < r.time))), all = [...(kind === 'delete' ? local.filter(r => r.name !== st.branch) : local), ...far];
  const top = all.filter(r => (r.type === 'branch' ? r.name : short(r.name)) === m).sort((a, b) => b.time - a.time), recent = [...new Set([st.branch, ...u.recent])].map(n => all.find(r => r.type === 'branch' && r.name === n)).filter(r => r && !top.includes(r)).slice(0, 5);
  const rest = all.filter(r => !top.includes(r) && !recent.includes(r)).sort((a, b) => a.name.localeCompare(b.name)); return [['Default branch', top], ['Recent branches', recent], ['Other branches', rest]].filter(g => g[1].length);
}
const isHere = r => r.type === 'branch' && r.name === S.snap.status.branch;
const branchRow = (r, attrs, cls = '', icon) => `<button class="br ${isHere(r) ? 'cur' : ''} ${cls}" ${attrs} title="${esc(r.name)}">${ic(icon || (isHere(r) ? 'check' : 'branch'))}<span class="bn clip">${esc(r.name)}</span><span class="r">${esc(since(r.time))}</span></button>`;
const sections = (groups, row) => groups.map(([title, list]) => `<section><h4>${esc(plain(title))}</h4>${list.map(row).join('')}</section>`).join('');
function branchList(kind) {
  const del = kind === 'delete';
  return `<div class="bhead"><input class="find" data-find placeholder="${t('Filter')}" aria-label="${t('Find a branch')}">${del ? '' : `<button class="btn" data-act="newbranch">${t('New branch')}</button>`}</div>
   <div class="blist">${sections(branchGroups(kind), r => branchRow(r, `role="menuitem" data-act="${del ? 'deletebranch' : r.type === 'remote' ? 'switchremote' : 'switch'}" data-v="${esc(r.name)}"`, '', del && 'trash'))}<div class="empty" hidden data-none>${t('No branch matches')}</div>${del ? '' : `<button class="br" hidden data-act="newnamed" data-make>${ic('branch')}<span class="bn clip"></span></button>`}</div>
   ${del ? '' : `<div class="bfoot"><button class="btn" data-act="merge">${ic('merge')}<span class="clip">${t('Choose a branch to merge into {b}', { b: branch() })}</span></button><button class="btn" data-act="rebase">${t('Rebase')}</button></div>`}`;
}
// Merge and Rebase share one short window: filter, pick, read one line, press one button.
const pickList = (groups, v) => `<input class="find" data-f="q" data-key="f-q" value="${esc(v.q || '')}" placeholder="${t('Filter')}" aria-label="${t('Find a branch')}"><div class="list blist" role="radiogroup">${sections(groups, r => branchRow(r, `role="radio" aria-checked="${v.b === fullRef(r)}" data-o="b" data-ov="${esc(fullRef(r))}" data-key="o-${esc(fullRef(r))}" ${isHere(r) ? 'disabled' : ''}`, 'pickb ' + (v.b === fullRef(r) ? 'on' : '')))}<div class="empty" hidden data-nobranch>${t('No branch matches')}</div></div>`;
const firstPick = (groups, name) => { const l = groups.flatMap(g => g[1]).filter(r => !isHere(r)); return l.find(r => r.name === name) || l[0]; };
const verdict = (icon, cls, lines) => `<div class="verdict ${cls}">${icon ? ic(icon) : ''}${lines.filter(Boolean).map(x => `<p>${x}</p>`).join('')}</div>`;
const bold = (text, v) => t(text, Object.fromEntries(Object.keys(v).map(k => [k, '\u0001' + v[k] + '\u0002']))).replace(/\u0001/g, '<b>').replace(/\u0002/g, '</b>');
const hits = (text, q) => q.toLowerCase().split(/\s+/).every(w => text.toLowerCase().includes(w));
function findIn(q) {
  $$('.menu [data-act^=switch], .menu [data-act=openpath], .menu [data-act=deletebranch]').forEach(b => { b.style.display = hits(b.dataset.v, q) ? '' : 'none'; });
  let any = false; $$('.blist section').forEach(x => { x.hidden = ![...x.querySelectorAll('button')].some(b => b.style.display !== 'none'); any = any || !x.hidden; });
  const none = $('[data-none]'), make = $('[data-make]'), name = q.trim().replace(/\s+/g, '-'); if (none) none.hidden = any; if (make) { make.hidden = any || !name; make.dataset.v = name; make.querySelector('.bn').textContent = plain('Create branch “{n}”', { n: name }); }
}
// ---------- GitHub and GitLab ----------
const HOST = { github: 'GitHub', gitlab: 'GitLab' };
const hostTabs = v => `<div class="seg htabs" role="tablist">${[['github', 'GitHub'], ['gitlab', 'GitLab'], ['url', 'URL']].map(([k, l]) => `<button role="tab" aria-selected="${v.tab === k}" aria-pressed="${v.tab === k}" data-o="tab" data-ov="${k}" data-key="o-tab-${k}">${t(l)}</button>`).join('')}</div>`;
async function needHost(kind, again) {
  const old = S.hosts[kind]; if (old && !again && (old.load || old.wait || old.account || old.asked)) return; S.hosts[kind] = { ...(again && old && old.account ? old : {}), load: true }; if (D) drawDlg(); let h;
  try { const r = await app('hostRepos', kind); h = { ...r, asked: true, error: r.expired ? plain('Your sign-in expired. Sign in again.') : '' }; } catch (e) { h = { account: null, asked: false, error: plain(e.message), retry: true }; }
  S.hosts[kind] = h; S.set.accounts = await app('accounts'); if (D && D.v.tab === kind) { drawDlg(); const f = $('.dlg [data-f=q]'); if (f && !inText(document.activeElement)) f.focus(); }
}
// The top part of a dialog that needs an account: who is signed in, or how to sign in.
function hostPanel(kind, v, body) {
  const h = S.hosts[kind] || {}, n = HOST[kind], bad = h.error ? `<p class="warn" role="alert">${esc(h.error)}</p>` : '';
  if (h.account) return `<div class="who"><span class="clip">${t('Signed in as {n}', { n: h.account.login })}${h.account.host !== 'gitlab.com' && kind === 'gitlab' ? `, ${esc(h.account.host)}` : ''}</span><button class="link" data-act="hostreload" data-v="${kind}" data-key="hr" ${h.load ? 'disabled' : ''}>${t(h.load ? 'Loading' : 'Refresh')}</button></div>${bad}${h.repos ? body() : ''}`;
  if (h.load) return `<div class="hbox"><div class="spin"></div><p>${t('Loading your repositories')}</p></div>`;
  if (h.wait && !(v.useToken || kind === 'gitlab')) return `<div class="hbox"><div class="spin"></div><p>${t('Finish signing in in your browser')}</p><button class="btn" data-act="hostcancel" data-key="hc">${t('Stop')}</button></div>`;
  if (h.retry) return `<div class="hbox">${bad}<button class="btn" data-act="hostreload" data-v="${kind}" data-key="hr">${t('Try again')}</button></div>`;
  if (v.useToken || kind === 'gitlab') return `${bad}${kind === 'gitlab' ? field('Server', 'host', v.host === undefined ? (v.host = 'gitlab.com') : v.host) : ''}<label class="fld"><span>${t('Access token')}</span><input type="password" data-f="token" data-key="f-token" value="${esc(v.token || '')}" autocomplete="off" spellcheck="false"><small>${t('Create one on {s}, copy it, and paste it here. Git keeps it, not Grimgraph.', { s: n })}</small></label><div class="hrow"><button class="btn" data-act="tokenpage" data-v="${kind}" data-key="tp">${t('Create a token')}</button><button class="btn pri" data-act="hostsignin" data-v="${kind}" data-key="hs" ${h.wait ? 'disabled' : ''}>${t(h.wait ? 'Signing in' : 'Sign in')}</button>${kind === 'github' ? `<button class="link" data-act="hosttoken" data-key="ht">${t('Use the browser instead')}</button>` : ''}</div>`;
  return `<div class="hbox">${bad}<p>${t(v.name !== undefined ? 'Sign in to create the repository from here.' : 'Sign in to see your repositories, private ones too.')} ${t('Your browser opens, and Grimgraph never sees your password.')}</p><button class="btn pri" data-act="hostsignin" data-v="github" data-key="hs">${t('Sign in to GitHub')}</button><button class="link" data-act="hosttoken" data-key="ht">${t('Use a token instead')}</button></div>`;
}
function filterDlg(move) {
  if (!D || D.v.q === undefined || !$('.dlg .blist')) return; const rows = $$('.dlg .pickb'); rows.forEach(o => { o.style.display = hits(o.dataset.ov, D.v.q) ? '' : 'none'; });
  $$('.dlg .blist section').forEach(x => { x.hidden = ![...x.querySelectorAll('.pickb')].some(b => b.style.display !== 'none'); }); const free = rows.filter(o => o.style.display !== 'none' && !o.disabled); $('[data-nobranch]').hidden = free.length > 0;
  if (move && free.length && !free.some(o => o.dataset.ov === D.v.b)) choose(free[0]);
}
function choose(o) { D.v.b = o.dataset.ov; drawDlg(); const x = $('.dlg .pickb.on'); if (x) x.scrollIntoView({ block: 'nearest' }); if (D.change) D.change(); }
function closeMenu() { $('#menu').innerHTML = ''; if (S.bar) { S.bar = ''; markBar(); } }
// ---------- the menu bar ----------
// Once one menu is open, pointing at another name opens that one. Focus stays in the text box, so Cut and Paste still know where to work.
let barFrom = null, barDrag = false, loneAlt = false;
const barNames = () => $$('.mbar [data-bar]').filter(b => b.offsetParent), markBar = () => $$('.mbar [data-bar]').forEach(b => b.setAttribute('aria-expanded', String(b.dataset.bar === S.bar)));
const inText = el => !!el && el.matches('input:not([type=checkbox]),textarea') && !el.disabled;
function barOff(o) { const text = inText(barFrom); if (['undo', 'redo', 'cut', 'paste', 'selectall'].includes(o.role)) return !text; if (o.role === 'copy') return !(text ? barFrom.selectionStart !== barFrom.selectionEnd : String(getSelection()).trim()); return ['Repository', 'Branch'].includes(S.bar) && (!S.root || !S.snap || onBlank()); }
function openBar(name, keys) {
  const m = (S.menus || []).find(x => x.label === name), el = $(`.mbar [data-bar="${name}"]`); if (!m || !el || D) return; if (!S.bar) { const a = document.activeElement; barFrom = a && !a.closest('.mbar,.menu') ? a : null; }
  $('#toast').classList.remove('on'); S.bar = name; markBar(); const r = el.getBoundingClientRect();
  $('#menu').innerHTML = `<div class="menu mdrop" role="menu" aria-label="${t(name)}">${m.items.map((o, i) => (o ? `<button role="menuitem" tabindex="-1" data-act="pickbar" data-v="${i}" ${barOff(o) ? 'disabled' : ''}><span class="cut">${t(o.label)}</span>${o.key ? `<span class="r">${esc(o.key)}</span>` : ''}</button>` : '<hr>')).join('')}</div>`;
  const p = $('.menu'); p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + 'px'; p.style.top = r.bottom + 2 + 'px'; if (keys) { const b = p.querySelector('button:not(:disabled)'); if (b) b.focus(); }
}
function shutBar(back = true) { const f = barFrom; closeMenu(); barFrom = null; const on = document.activeElement; if (on && on.closest('.mbar')) on.blur(); if (back && f && f.isConnected) f.focus({ preventScroll: true }); }
document.addEventListener('mousedown', e => {
  const b = e.target.closest('.mbar [data-bar]'); if (e.target.closest('.menu.mdrop')) e.preventDefault(); if (!b || e.button) return;
  e.preventDefault(); if (S.bar === b.dataset.bar) return shutBar(); closeMenu(); barDrag = true; openBar(b.dataset.bar);
});
document.addEventListener('pointerover', e => { if (!S.bar) return; const b = e.target.closest('.mbar [data-bar]'); if (b && b.dataset.bar !== S.bar) return openBar(b.dataset.bar); const i = e.target.closest('.menu.mdrop button'); if (i && $('.menu.mdrop').contains(document.activeElement) && document.activeElement !== i) { if (barFrom && barFrom.isConnected) barFrom.focus({ preventScroll: true }); else document.activeElement.blur(); } });
// Press on a name, drag to a command and let go also works.
document.addEventListener('mouseup', e => { if (!barDrag) return; barDrag = false; const i = e.target.closest('.menu.mdrop button:not(:disabled)'); if (i) A.pickbar(i.dataset.v); });
window.addEventListener('blur', () => { loneAlt = false; barDrag = false; if (S.bar) shutBar(false); });
// Alt or F10 goes to the menu bar, arrows move around in it, and a letter jumps to a command.
document.addEventListener('keydown', e => {
  loneAlt = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.repeat || (loneAlt && e.key === 'Alt'); const on = document.activeElement && document.activeElement.closest('.mbar [data-bar]'), stop = () => { e.preventDefault(); e.stopImmediatePropagation(); }, names = barNames();
  if (e.key === 'F10' && !e.shiftKey && !D && names.length) { stop(); if (S.bar) return shutBar(); closeMenu(); barFrom = document.activeElement; return names[0].focus(); }
  if (!S.bar && !on) return; const step = d => { const i = names.findIndex(b => b.dataset.bar === (S.bar || on.dataset.bar)); return names[(i + d + names.length) % names.length]; };
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { stop(); const b = step(e.key === 'ArrowLeft' ? -1 : 1); return S.bar ? openBar(b.dataset.bar, true) : b.focus(); }
  if (!S.bar) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { stop(); const f = barFrom; openBar(on.dataset.bar, true); barFrom = f; } else if (e.key === 'Escape') { stop(); shutBar(); } return; }
  if (e.key === 'Escape') { stop(); return shutBar(); } if (e.key === 'Tab') { stop(); return shutBar(); } if (e.ctrlKey || e.metaKey || e.altKey) return;
  const l = [...$('.menu.mdrop').querySelectorAll('button:not(:disabled)')], at = l.indexOf(document.activeElement);
  if (/^(Arrow(Up|Down)|Home|End)$/.test(e.key)) { stop(); const n = e.key === 'Home' || (e.key === 'ArrowDown' && at < 0) ? 0 : e.key === 'End' || (e.key === 'ArrowUp' && at < 0) ? l.length - 1 : (at + (e.key === 'ArrowUp' ? -1 : 1) + l.length) % l.length; if (l[n]) l[n].focus(); return; }
  if (e.key === 'Enter' || e.key === ' ') { stop(); if (at >= 0) A.pickbar(l[at].dataset.v); return; }
  if (/^(Key|Digit)/.test(e.code || '')) { stop(); const c = e.code.slice(-1).toLowerCase(), hit = [...l.slice(at + 1), ...l.slice(0, at + 1)].find(b => b.textContent.trim().toLowerCase().startsWith(c)); if (hit) hit.focus(); }
}, true);
document.addEventListener('keyup', e => { if (e.key !== 'Alt' || !loneAlt) return; loneAlt = false; if (D) return; e.preventDefault(); if (S.bar || (document.activeElement && document.activeElement.closest('.mbar'))) return shutBar(); const n = barNames(); if (n.length) { closeMenu(); barFrom = document.activeElement; n[0].focus(); } }, true);
function menu(x, y, html) { $('#toast').classList.remove('on'); $('#menu').innerHTML = `<div class="menu" role="menu">${html}</div>`; const m = $('.menu'); m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px'; m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px'; const f = m.querySelector('input,button'); if (f) f.focus(); }
const item = (label, act, v = '', o = {}) => `<button role="menuitem" data-act="${act}" data-v="${esc(v)}" ${o.off ? 'disabled' : ''} ${o.hue !== undefined ? `style="--c:var(--g${o.hue})"` : ''}>${o.icon ? ic(o.icon) : o.hue !== undefined ? '<span class="pip"></span>' : ''}<span class="cut">${o.raw ? esc(label) : t(label)}</span>${o.r ? `<span class="r">${esc(plain(o.r))}</span>` : ''}</button>`;
const under = (el, html) => { const r = el.getBoundingClientRect(); menu(r.left, r.bottom + 2, html); };

// ---------- moving around ----------
// Each repository keeps its place, its selection and a half-written message while you look at another one.
const shutTabs = [], places = new Map(), PLACE = ['snap', 'graph', 'sel', 'file', 'view', 'msg', 'desc', 'just', 'limit', 'treeFind', 'fileFind', 'amend'];
function leave() { if (!S.root || !S.snap) return; const g = $('#glist'), o = { scroll: g ? g.scrollTop : (spots.get('graph') || [0])[0] }; for (const k of PLACE) o[k] = S[k]; places.set(S.root, o); }
function addTab() { const l = S.set.tabs || []; if (S.root && full() && !l.includes(S.root)) set('tabs', [...l, S.root]); }
async function openRepo(r) {
  if (!r) return; leave(); if (!S.hop) S.blank = false; S.hop = false; const old = places.get(r.root);
  Object.assign(S, { snap: null, graph: null, view: null, sel: 'wip', file: '', msg: '', desc: '', just: '', limit: 400, treeFind: '', fileFind: '', bar: '', hosts: {}, amend: '', find: null, hits: null, want: '', act: null, lost: null, lostView: null, hold: '', last: {}, picked: new Set(), fresh: true, anchor: '', going: '' }, old || {}, { root: r.root, name: r.name });
  seen = ''; epoch++; spots.clear(); if (old) spots.set('graph', [old.scroll, 0]);
  let k = {}; try { k = JSON.parse(localStorage.getItem('ticks:' + r.root)) || {}; } catch { /* starts fresh */ } S.off = new Set(k.off || []); S.part = new Set(k.part || []); S.seed = !k.off;
  S.page = 'repo'; addTab(); if (old) render(); await refresh(); render(); showTab();
}
// The new tab page. The repository behind it stays open, so going back is instant.
async function newTab() {
  if (S.page === 'nogit') return; const was = onBlank(); if (!was) { S.tabFind = ''; if (S.page !== 'repo' && S.root && S.snap) S.page = 'repo'; }
  S.blank = true; S.repos = await app('repos'); S.page = S.root && S.snap ? 'tab' : 'start'; render(); showTab(); const f = $('[data-ntfind]'); if (f && !was) f.focus();
}
function showTab() { const x = $('.rtab.on'); if (x) { const b = x.parentElement; b.scrollLeft = x.offsetLeft - b.offsetLeft - (b.clientWidth - x.offsetWidth) / 2; } }
// Opening goes one at a time, and only the last of several quick clicks counts.
let nav = Promise.resolve(), navNo = 0;
function go(fn) { const n = ++navNo; nav = nav.catch(() => {}).then(async () => { if (n !== navNo) return; if (pending) await chain; return fn(); }); return nav; }
async function openPage(p, tab = 0) {
  S.from = ['repo', 'start', 'tab'].includes(S.page) ? S.page : S.from || 'start'; S.page = p; S.tab = tab; S.id = null;
  if (p === 'settings') S.id = await git('identity').catch(() => ({ name: '', email: '' })); if (p === 'activity') await loadActivity(); render();
}
async function loadActivity() { [S.act, S.lost] = await Promise.all([git('activity'), git('lost')]).catch(e => { toast(plain(e.message)); return [[], []]; }); if (!S.lost.some(c => S.lostView && S.lostView.details.id === c.id)) { S.lostView = null; if (S.lost[0]) await showLost(S.lost[0].id); } }
async function showLost(id, file) { const details = S.lostView && S.lostView.details.id === id ? S.lostView.details : await git('details', id), f = details.files.find(x => x.path === file) || details.files[0]; S.lostView = { details, file: f ? f.path : '', diff: f ? await git('commitDiff', id, f) : null }; }
async function start() { S.page = 'start'; S.root = ''; S.snap = null; await app('close'); [S.recent, S.repos] = await Promise.all([app('recents'), app('repos')]); S.tabFind = ''; render(); }
const set = (k, v) => { S.set[k] = v; return app('set', k, v); };

async function sync(kind, fn) {
  if (S.sync) return false; S.sync = { kind, p: null }; render(); let err = null;
  try { await fn(); } catch (e) { err = e; } S.sync = null; seen = ''; await refresh(); render(); if (err) throw err; return true;
}
function denied(e, retry) { dialog({ title: plain('The server denied access'), body: () => `<p>${t('This account can’t reach the repository, or your sign-in expired. Try again and Git will ask you to sign in if it needs to.')}</p><details open><summary>${t('Message from Git')}</summary><code>${esc(e.detail)}</code></details>`, buttons: [['Close'], ['Try again', 'pri', () => { setTimeout(retry); }]], width: 500 }); }
async function doPush() {
  try { await sync('push', () => git('push')); toast(plain('Pushed to {r}', { r: S.snap.remotes[0] || 'origin' })); return true; }
  catch (e) {
    if (e.kind === 'auth') { denied(e, doPush); return false; } if (e.kind !== 'rejected') return explain(e);
    try { await sync('fetch', () => git('fetch')); } catch (x) { return explain(x); }
    if (!S.snap.status.behind) return explain(e);
    const p = await git('previewMerge', S.snap.status.upstream);
    dialog({ title: plain('The remote has newer work'), body: () => `<p>${t(p.count === 1 ? '1 commit was pushed before yours. Pull it in first, then push. Your work here is safe.' : '{n} commits were pushed before yours. Pull them in first, then push. Your work here is safe.', { n: p.count })}</p><ul class="mini">${p.incoming.slice(0, 5).map(c => `<li><b class="clip">${esc(c.msg)}</b><span style="flex:none">${esc(c.who)}, ${esc(when(c.time))}</span></li>`).join('')}</ul>`, buttons: [['Not now'], ['Pull, then push', 'pri', () => { setTimeout(async () => { if (await run(() => git('pull'))) doPush(); }); }]] }); return false;
  }
}
async function doFetch() { try { await sync('fetch', () => git('fetch')); const n = S.snap.status.behind; toast(n ? plain('{c} to pull', { c: commitsN(n) }) : plain('No new work')); } catch (e) { if (e.kind === 'auth') denied(e, doFetch); else explain(e); } }
async function doPull() {
  try { if (!S.snap.status.behind) { await sync('fetch', () => git('fetch')); if (!S.snap.status.behind) return toast(plain('No new work')); } } catch (e) { return e.kind === 'auth' ? denied(e, doPull) : explain(e); }
  const up = S.snap.status.upstream, p = await git('previewMerge', up).catch(explain); if (!p) return; const go = () => run(() => git('pull'), plain('Pulled {c}', { c: commitsN(p.count) }));
  if (!S.set.pullPreview && !(p.conflicts || []).length) return go();
  dialog({ title: plain('Pull {c} into {b}', { c: commitsN(p.count), b: branch() }), width: 860, body: () => preview(p, up), buttons: [['Cancel'], ['Pull', 'pri', () => { setTimeout(go); }]] });
}
const others = () => S.snap.refs.filter(r => r.type !== 'tag' && !(r.type === 'branch' && r.name === S.snap.status.branch)).sort((a, b) => b.time - a.time);
const fullRef = r => (r.type === 'branch' ? 'refs/heads/' : 'refs/remotes/') + r.name;
function mergeDialog(first) {
  if (S.snap.op) return toast(plain('Finish or cancel what is in progress first')); const groups = branchGroups('pick'), start = firstPick(groups, first); if (!start) return toast(plain('There is no other branch to merge'));
  const v = { b: fullRef(start), q: '' }, cache = {}, here = branch(), row = () => groups.flatMap(g => g[1]).find(x => fullRef(x) === v.b); let d;
  const look = async () => { const b = v.b; if (!cache[b]) cache[b] = await git('previewMerge', b).catch(e => ({ error: e.message })); if (D === d) drawDlg(); };
  const say = p => {
    const a = row().name; if (!p) return verdict('sync', '', [t('Checking for conflicts')]); if (p.error) return verdict('', 'bad', [esc(p.error)]); if (p.kind === 'none') return verdict('check', 'ok', [bold('{b} is already up to date with {a}', { a, b: here })]);
    const k = p.conflicts || [], n = p.count, sum = bold(n === 1 ? 'This will merge {n} commit from {a} into {b}' : 'This will merge {n} commits from {a} into {b}', { n, a, b: here });
    return k.length ? verdict('merge', 'warned', [sum, t(k.length === 1 ? '1 file conflicts: {f}. You’ll choose which version to keep next.' : '{n} files conflict: {f}. You’ll choose which versions to keep next.', { n: k.length, f: k.slice(0, 3).join(', ') + (k.length > 3 ? '…' : '') })]) : verdict('check', 'ok', [sum, p.conflicts ? t('No conflicts.') : t('Conflicts can’t be predicted with this version of Git.')]);
  };
  d = { slim: true, title: plain('Merge into {b}', { b: here }), get width() { return v.graph ? 860 : 450; }, v, change: look, body: () => { const p = cache[v.b], can = p && !p.error && p.kind !== 'none'; return `${pickList(groups, v)}${say(p)}${can && v.graph ? preview(p, row().name, true) : ''}${can ? `<button class="link mid" data-o="graph" data-ov="${v.graph ? '' : '1'}">${t(v.graph ? 'Hide graph' : 'Show graph')}</button>` : ''}`; },
    buttons: () => { const p = cache[v.b], r = row(), b = v.b; return [['Cancel'], [plain('Merge into {b}', { b: here }), 'pri', () => { setTimeout(() => run(() => git('merge', b, r.name), plain('Merged {a}', { a: r.name }))); }, !p || p.error || p.kind === 'none']]; } };
  dialog(d); look();
}
// Works like GitHub Desktop: choose a branch, read what will happen, press Rebase.
function rebaseDialog(first) {
  const st = S.snap.status, no = text => dialog({ title: plain('Can’t rebase right now'), body: () => `<p>${esc(text)}</p>`, buttons: [['Close', 'pri']] });
  if (S.snap.op) return no(plain('Finish or cancel what is in progress first.')); if (!st.branch) return no(plain('You are not on a branch. Switch to the branch you want to rebase.')); const groups = branchGroups('pick'), start = firstPick(groups, first); if (!start) return no(plain('There is no other branch to rebase onto.'));
  const v = { b: fullRef(start), q: '' }, cache = {}, row = () => groups.flatMap(g => g[1]).find(x => fullRef(x) === v.b), b = st.branch; let d;
  const look = async () => {
    const k = v.b; if (!cache[k]) { cache[k] = await git('previewOnto', k).catch(e => ({ kind: 'error', error: plain(e.message) })); if (D === d) drawDlg(); const p = cache[k]; if (p.ids) { const c = await git('previewRebase', p.base, p.ids.map(id => ({ id, action: 'keep' }))).catch(() => null); p.conflicts = c && c.conflicts; p.at = c && c.at; p.checked = true; } } if (D === d) drawDlg();
  };
  const say = p => {
    const a = row().name; if (!p) return verdict('sync', '', [t('Checking for conflicts')]); if (p.kind === 'error') return verdict('', 'bad', [esc(p.error)]); if (p.kind === 'none') return verdict('check', 'ok', [bold('{b} is already up to date with {a}', { a, b })]);
    const n = p.count, bad = p.conflicts && p.conflicts.length, out = [p.kind === 'ff' ? bold(n === 1 ? 'This will move {b} forward {n} commit to match {a}' : 'This will move {b} forward {n} commits to match {a}', { a, b, n }) : bold(n === 1 ? 'This will update {b} by applying its {n} commit on top of {a}' : 'This will update {b} by applying its {n} commits on top of {a}', { a, b, n })];
    if (p.kind === 'rebase' && p.ids) out.push(!p.checked ? t('Checking for conflicts') : bad ? t('“{m}” will conflict in {f}. You’ll choose which version to keep.', { m: p.at, f: p.conflicts.slice(0, 3).join(', ') }) : p.conflicts ? t('No conflicts.') : '');
    if (p.merges) out.push(t('Merge commits are left out, so the history becomes one line.')); if (p.dirty) out.push(t(p.dirty === 1 ? 'Your 1 uncommitted file is set aside and put back.' : 'Your {n} uncommitted files are set aside and put back.', { n: p.dirty }));
    if (p.pushed) out.push(t('Some of these commits are already pushed, so you will need to force push afterwards.')); return verdict(bad ? 'merge' : 'check', bad ? 'warned' : 'ok', out);
  };
  d = { slim: true, title: plain('Rebase {b}', { b }), width: 450, v, change: look, body: () => pickList(groups, v) + say(cache[v.b]),
    buttons: () => { const p = cache[v.b], ok = p && ['ff', 'rebase'].includes(p.kind); return [['Cancel'], ...(p && p.kind === 'rebase' ? [['Edit commits first', '', () => { const k = row().name; setTimeout(() => openRebase(k)); }]] : []), [plain('Rebase {b}', { b }), 'pri', () => { const k = v.b, a = row().name; setTimeout(() => goRebase(() => git('rebaseOnto', k, a), b)); }, !ok]]; } };
  dialog(d); look();
}
async function goRebase(fn, b) {
  const had = S.snap.stashes.length, go = stay(); if (!await run(fn)) return false; S.page = 'repo'; S.reb = null; render(); go(work().length ? 'wip' : headId());
  toast(plain(S.snap.stashes.length > had ? 'Rebased {b}. Your uncommitted files are in Stashes, because they conflict with it.' : S.snap.rewritten ? 'Rebased {b}. Now press Force push.' : 'Rebased {b}', { b }), S.snap.rewritten ? ['Force push', 'forcepush', ''] : null); return true;
}
async function doForce() {
  try { await sync('push', () => git('forcePush')); toast(plain('Pushed to {r}', { r: S.snap.remotes[0] || 'origin' })); }
  catch (e) { if (e.kind === 'auth') return denied(e, doForce); if (e.kind !== 'rejected') return explain(e); await sync('fetch', () => git('fetch')).catch(() => {}); dialog({ title: plain('The remote didn’t accept it'), body: () => `<p>${t('Someone may have pushed newer work, or this branch is protected from force pushes. Nothing was overwritten.')}</p><details><summary>${t('Message from Git')}</summary><code>${esc(e.detail)}</code></details>`, buttons: [['Close', 'pri']] }); }
}
async function openRebase(onto, from) {
  try { const p = await git('rebasePlan', onto || null, from || null); S.reb = { ...p, from: from || null, steps: p.commits.map(c => ({ id: c.id, action: 'keep', old: c.msg, msg: c.msg })), check: null }; S.page = 'rebase'; S.from = 'repo'; render(); checkPlan(); } catch (e) { if (e.kind === 'input' || e.kind === 'missing') dialog({ title: plain('Can’t rebase from here'), body: () => `<p>${esc(plain(e.message))}</p>`, buttons: [['Close', 'pri']] }); else explain(e); }
}
let planTimer; function checkPlan() { const r = S.reb; r.check = null; const box = $('#result'); if (box) box.innerHTML = resultHtml(); clearTimeout(planTimer); if (r.bad) return; planTimer = setTimeout(async () => { const steps = r.steps.map(s => ({ id: s.id, action: s.action, msg: s.msg })), c = await git('previewRebase', r.base, steps).catch(() => ({ conflicts: null })); if (S.reb === r && JSON.stringify(steps) === JSON.stringify(r.steps.map(s => ({ id: s.id, action: s.action, msg: s.msg })))) { r.check = c; const b = $('#result'); if (b) b.innerHTML = resultHtml(); } }, 250); }
function moveStep(i, j) { const s = S.reb.steps; if (j < 0 || j >= s.length || i === j) return; s.splice(j, 0, s.splice(i, 1)[0]); render(); checkPlan(); }
function switchBranch(name, remote) {
  const go = () => git('switchTo', name, remote), local = remote ? name.slice(name.indexOf('/') + 1) : name; if (S.snap.op) return toast(plain('Finish or cancel what is in progress first'));
  const home = ok => { if (ok) select(full() && !work().length ? headId() : 'wip'); }, finish = () => run(go, plain('Switched to {b}', { b: local })).then(home), n = work().length; if (local === S.snap.status.branch) return toast(plain('You are already on {b}', { b: local })); if (!n || !headId()) return finish(); const here = branch();
  dialog({ title: plain(n === 1 ? 'You have 1 uncommitted file' : 'You have {n} uncommitted files', { n }), width: 500, v: { how: 'leave' }, body: v => `<div role="radiogroup">${option('how', 'leave', v.how, plain('Leave them on {b}', { b: here }), plain('Stash them now and restore them when you come back'))}${option('how', 'bring', v.how, plain('Bring them to {b}', { b: local }), plain('If any files conflict, the switch won’t happen'))}</div>`,
    buttons: v => [['Cancel'], [v.how === 'leave' ? 'Stash and switch' : 'Switch', 'pri', () => { const leave = v.how === 'leave'; setTimeout(() => run(async () => { if (leave) await git('stash', work().map(f => f.path), plain('Work on {b}', { b: here })); await go(); }, plain('Switched to {b}', { b: local })).then(home)); }]] });
}
function newBranch(from, name = '', title) {
  if (from) return dialog({ title: title || plain('New branch'), v: { name }, body: v => field('Branch name', 'name', v.name) + `<p class="note">${t('Starts at commit {c}.', { c: from.slice(0, 7) })}</p>`, buttons: v => [['Cancel'], ['Create branch', 'pri', async () => { await git('createBranch', v.name.trim(), from, false); setTimeout(async () => { await refresh(); if (S.page === 'activity') { await loadActivity(); render(); } toast(plain('Created {b}', { b: v.name.trim() })); }); }, !v.name.trim()]] });
  const n = work().length, st = S.snap.status, up = st.upstream && st.tracked ? st.upstream : '';
  dialog({ title: plain('New branch'), v: { name: '', from: 'HEAD' }, body: v => field('Branch name', 'name', v.name) + (up ? `<p class="lab">${t('Start from')}</p><div role="radiogroup">${option('from', 'HEAD', v.from, branch(), plain('The branch you’re on now'))}${option('from', up, v.from, up, plain('The latest version on the remote'))}</div>` : '') + (n ? `<p class="note">${t(n === 1 ? 'Your 1 uncommitted file will come along to the new branch.' : 'Your {n} uncommitted files will come along to the new branch.', { n })}</p>` : ''),
    buttons: v => [['Cancel'], ['Create and switch', 'pri', async () => { await git('createBranch', v.name.trim(), v.from); setTimeout(refresh); }, !v.name.trim()]] });
}
async function pickDialog(id, revert) {
  if (!headId()) return; if (S.snap.op) return toast(plain('Finish or cancel what is in progress first')); const p = await git('previewPick', id, !!revert).catch(explain); if (!p) return;
  dialog({ title: plain(revert ? 'Revert “{m}”' : 'Cherry-pick “{m}”', { m: p.commit.msg }), width: 860, body: () => preview(p, ''), buttons: [['Cancel'], [revert ? 'Revert' : 'Cherry-pick', 'pri', () => { setTimeout(() => { S.page = 'repo'; run(() => git(revert ? 'revert' : 'cherryPick', id), plain(revert ? 'Reverted' : 'Copied to {b}', { b: branch() })); }); }]] });
}

// ---------- finding commits ----------
function lookup() {
  const f = S.find, q = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean); f.list = q.length ? S.snap.commits.filter(c => { const x = `${c.msg} ${c.who} ${c.id}`.toLowerCase(); return q.every(w => x.includes(w)); }).map(c => c.id) : [];
  S.hits = q.length ? new Set(f.list) : null; f.i = Math.max(0, Math.min(f.i, f.list.length - 1));
}
function reveal(id) {
  const i = S.graph.list.findIndex(c => c.id === id), b = $('#glist'); if (i >= 0 && b) { const y = i * rowH(); if (y < b.scrollTop + 60 || y > b.scrollTop + b.clientHeight - 100) { b.scrollTop = Math.max(0, y - b.clientHeight / 2); paintGraph(); } } const h = $('.plain .on'); if (h) h.scrollIntoView({ block: 'nearest' });
}
function seek(step) { const f = S.find; if (!f || !f.list.length) return render(); f.i = (f.i + step + f.list.length) % f.list.length; const id = f.list[f.i]; select(id); reveal(id); }
// Lists of plain choices, such as the commits that touched one file.
function fileHistory(p, list) {
  dialog({ title: plain('History of {f}', { f: p.slice(p.lastIndexOf('/') + 1) }), width: 560, slim: true, body: () => `<div class="list blist fh">${list.map(c => `<button class="br" data-act="gocommit" data-v="${c.id}" data-f2="${esc(p)}"><span class="bn clip">${esc(c.msg)}</span><span class="r">${esc(c.who)}, ${esc(since(c.time))}</span></button>`).join('') || `<div class="empty">${t('This file has no commits yet')}</div>`}</div>`, buttons: [['Close']] });
}

// ---------- what each button does ----------
const tick = (paths, on) => { for (const p of paths) { S.part.delete(p); S.off[on ? 'delete' : 'add'](p); } keepTicks(); render(); };
const restage = (paths, on) => { const l = work().filter(f => paths.includes(f.path) && (on ? f.unstaged : f.staged)); if (l.length) return quick(() => l.forEach(f => { f.staged = on; f.unstaged = !on; f.untracked = false; }), () => git(on ? 'stage' : 'unstage', l.map(f => f.path))); };
const A = {
  layout: v => { const first = !S.set.layout; S.hold = ''; S.last = {}; S.picked.clear(); if (full() && v !== 'full' && S.snap && staged().length) { S.off = new Set(work().filter(f => !f.staged).map(f => f.path)); S.part = new Set(work().filter(f => f.staged && f.unstaged).map(f => f.path)); keepTicks(); } set('layout', v || (full() ? 'simple' : 'full')); if (first) $('#float').innerHTML = ''; S.blank = false; if (S.page === 'settings') render(); else { if (S.snap && !['start', 'settings', 'nogit'].includes(S.page)) S.page = 'repo'; addTab(); render(); load(); } },
  themes: (_v, el) => under(el, Object.entries(THEMES).map(([k, l]) => `<button data-act="theme" data-v="${k}" data-theme="${k}" style="background:var(--bg);color:var(--text);margin-bottom:3px"><span class="swat">${[0, 1, 2, 3].map(i => `<i style="--c:var(--g${i})"></i>`).join('')}</span>${t(l)}</button>`).join('')),
  theme: v => { set('theme', v); document.documentElement.dataset.theme = v; render(); },
  page: v => { if (v === 'activity' && !S.root) return; if (S.page === v) return A.back(); openPage(v); }, back: () => { S.page = S.root ? (S.from === 'tab' && full() ? 'tab' : 'repo') : 'start'; render(); if (S.root) refresh(); }, settab: v => { S.tab = +v; render(); },
  home: () => (full() && ['repo', 'tab', 'start'].includes(S.page) ? newTab() : S.page === 'repo' || !S.root ? (S.page === 'nogit' ? 0 : start()) : A.back()),
  fold: (v, el) => { set('folds', { ...S.set.folds, [v]: el.getAttribute('aria-expanded') === 'true' }); render(); },
  flip: v => { set(v, !S.set[v]); render(); }, gtoggle: () => { set('graph', !S.set.graph); render(); },
  tab: v => select(v === 'changes' ? 'wip' : v === 'stashes' ? 'stash:' + (S.snap.stashes[0] ? S.snap.stashes[0].id : '') : headId() || (S.snap.commits[0] || {}).id || 'none'),
  sel: v => select(v),
  file(v, el, e) {
    if (S.sel === 'wip' && !S.snap.op && e && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      const side = el.closest('li').dataset.side, list = $$('.files li' + (side ? `[data-side="${side}"]` : '')).map(x => x.querySelector('.name').dataset.v), i = list.indexOf(S.file), j = list.indexOf(v);
      if (e.shiftKey && i >= 0) S.picked = new Set(list.slice(Math.min(i, j), Math.max(i, j) + 1)); else { if (!S.picked.size && S.file) S.picked.add(S.file); if (S.picked.has(v) && S.picked.size > 1) S.picked.delete(v); else S.picked.add(v); }
      return render();
    }
    S.picked = new Set(S.sel === 'wip' ? [v] : []); return openFile(v);
  },
  async repos() {
    if (full()) return newTab(); const groups = repoGroups(await app('repos'), S.root);
    under($('[data-key=repo]'), `<div class="bhead"><input class="find" data-find placeholder="${t('Filter')}" aria-label="${t('Find a repository')}"><button class="btn" data-act="addmenu">${t('Add')}${ic('below')}</button></div><div class="blist">${groups.map(([k, l]) => `<section><h4>${esc(k)}</h4>${l.map(x => `<button role="menuitem" class="br ${x.path === S.root ? 'cur' : ''}" data-act="openpath" data-v="${esc(x.path)}" title="${esc(x.path)}">${ic('repo')}<span class="bn clip">${esc(x.name)}</span>${x.missing ? `<span class="r">${t('Not found')}</span>` : ''}</button>`).join('')}</section>`).join('')}<div class="empty" hidden data-none>${t('No repository matches')}</div></div>`);
  },
  gotab(p) { S.hop = true; return A.openpath(p); }, newtab: () => (full() ? newTab() : A.repos()),
  closetab(p) {
    if (!p) { S.blank = false; if (!onBlank()) return render(); if (S.root && S.snap) return A.gotab(S.root); const l = S.set.tabs || []; return l.length ? A.gotab(l[l.length - 1]) : undefined; }
    const l = S.set.tabs || [], i = l.indexOf(p), rest = l.filter(x => x !== p); if (p === S.root && (S.busy || S.sync)) return toast(plain('Wait until Git has finished'));
    shutTabs.push(p); set('tabs', rest); if (p !== S.root) { places.delete(p); return render(); } if (onBlank()) { places.delete(p); return start(); } if (!rest.length) { places.delete(p); return start(); } return A.gotab(rest[Math.min(i, rest.length - 1)]).then(() => places.delete(p));
  },
  addmenu: () => under($('[data-key=repo]'), item('Clone a repository', 'clone', '', { icon: 'down' }) + item('Open a local folder', 'open', '', { icon: 'repo' }) + item('Start a new project', 'create', '', { icon: 'commit' }) + '<hr>' + item('Add every repository in a folder', 'addall')),
  async addall() { const n = await app('addAll', plain('Choose the folder that holds your repositories')); if (n === null) return; toast(n ? plain(n === 1 ? 'Added 1 repository' : 'Added {n} repositories', { n }) : plain('No new repositories in that folder')); if (n) A.repos(); },
  revealrepo: p => app('revealRepo', p), async forgetrepo(p) { await app('forget', p); A.repos(); },
  branches: (_v, el) => under(el, branchList('switch')),
  deletemenu: () => under($('[data-key=br]') || $('[data-key=tb-Branch]'), branchList('delete')),
  newnamed: v => { newBranch(); if (D) { D.v.name = v; drawDlg(); } },
  switch: v => switchBranch(v), switchremote: v => switchBranch(v, true), newbranch: () => newBranch(), merge: v => mergeDialog(v),
  deletebranch: v => sure(plain('Delete {b}?', { b: v }), plain('Only the branch on this computer is deleted. You can bring it back from Activity for 30 days.'), 'Delete branch', () => { setTimeout(async () => { if (await run(() => git('deleteBranch', v))) undoToast(plain('Deleted {b}', { b: v }), 'branch'); }); }),
  rebase: v => rebaseDialog(v),
  rebasefrom: v => openRebase(null, v),
  async startrebase() { const r = S.reb; if (r.bad) return toast(plain('Fix the plan first')); return goRebase(() => git('rebase', r.onto || null, r.from, r.steps.map(s => ({ id: s.id, action: s.action, msg: s.msg }))), r.branch); },
  // Ticking in Simple is instant: Git hears about it when you commit.
  stage(v, _el, e) {
    const w = shown(), f = work().find(x => x.path === v), on = partial(f) || !ticked(f), i = w.findIndex(x => x.path === S.anchor), j = w.indexOf(f);
    const list = e && e.shiftKey && i >= 0 ? w.slice(Math.min(i, j), Math.max(i, j) + 1).map(x => x.path) : S.picked.size > 1 && S.picked.has(v) ? [...S.picked] : [v]; S.anchor = v; tick(list, on);
  },
  stage1: v => restage(S.picked.has(v) ? [...S.picked] : [v], true), unstage: v => restage(S.picked.has(v) ? [...S.picked] : [v], false),
  all: () => tick(shown().map(f => f.path), !shown().every(f => ticked(f) && !partial(f))), stageall: () => restage(shown().map(f => f.path), true), unstageall: () => restage(shown().filter(f => f.staged).map(f => f.path), false),
  alllines: () => (full() ? restage([S.file], true) : tick([S.file], true)),
  includepicked: () => tick([...S.picked], true), excludepicked: () => tick([...S.picked], false), stagepicked: () => restage([...S.picked], true), unstagepicked: () => restage([...S.picked], false), stashpicked: () => A.stash([...S.picked]),
  discardpicked: () => { const l = [...S.picked]; sure(plain('Discard changes in {n} files?', { n: l.length }), plain('The files return to their last commit. You can restore your changes from Activity for 30 days.'), 'Discard changes', () => { setTimeout(async () => { if (await run(() => git('discard', l))) undoToast(plain('Changes discarded'), 'discard'); }); }); },
  discard: v => sure(plain('Discard changes in {f}?', { f: v }), plain('The file returns to its last commit. You can restore your changes from Activity for 30 days.'), 'Discard changes', () => { setTimeout(async () => { if (await run(() => git('discard', [v]))) undoToast(plain('Changes discarded'), 'discard'); }); }),
  async commit() {
    if (!canCommit()) return; const m = S.msg.trim() || autoMsg(), am = !!S.amend, d = full() && !am ? '' : S.desc, c = chosen();
    if (!m) { const x = $('[data-in=msg]'); if (x) { x.focus(); x.classList.remove('need'); void x.offsetWidth; x.classList.add('need'); } return toast(plain('Write a short message first')); }
    if (await run(() => (full() ? git('commit', m, d, am) : git('commitFiles', m, d, c.filter(f => !partial(f)).map(f => f.path), c.filter(partial).map(f => f.path), am)), plain(am ? 'Commit amended' : 'Committed on this computer'), 'commit')) { c.forEach(f => S.part.delete(f.path)); keepTicks(); S.msg = S.desc = S.amend = S.fileFind = ''; S.just = headId(); if (!work().length && full()) S.sel = headId(); render(); load(); }
  },
  // Adds the current changes to the last commit. With no changes there is only the message to edit.
  async amend() {
    const id = headId(); if (!id) return toast(plain('There is no commit to amend')); if (S.snap.op) return toast(plain('Finish or cancel what is in progress first')); if (!S.snap.unpushed.includes(id)) return toast(plain('That commit is already pushed. Make a new commit instead.')); if (!work().length) return A.reword(id);
    const c = await git('details', id); S.saved = [S.msg, S.desc]; S.amend = id; S.msg = c.msg; S.desc = c.body || ''; select('wip'); const x = $('[data-in=msg]'); if (x) x.focus();
  },
  amendoff: () => { S.amend = ''; [S.msg, S.desc] = S.saved || ['', '']; render(); },
  discardall: () => { const l = work().map(f => f.path); if (!l.length) return toast(plain('There is nothing to discard')); if (S.snap.op) return toast(plain('Finish or cancel what is in progress first')); sure(plain(l.length === 1 ? 'Discard changes in 1 file?' : 'Discard changes in all {n} files?', { n: l.length }), plain('The files return to their last commit. You can restore your changes from Activity for 30 days.'), 'Discard all changes', () => { setTimeout(async () => { if (await run(() => git('discard', l))) undoToast(plain('Changes discarded'), 'discard'); }); }); },
  diffmenu(_v, el) { const wip = S.sel === 'wip', f = wip && work().find(x => x.path === S.file), on = k => (S.set[k] ? { icon: 'check' } : { icon: 'blank' }), r = el.getBoundingClientRect(); menu(r.right - 280, r.bottom + 3, item('Side by side', 'setdiff', 'split', on('split')) + item('Hide whitespace changes', 'setdiff', 'hideWs', on('hideWs')) + '<hr>' + item('Who changed each line', 'blame', S.file, { icon: 'blank', off: !!f && f.untracked }) + item('File history', 'filehistory', S.file, { icon: 'blank' })); },
  setdiff(k) { set(k, !S.set[k]); if (k === 'split') return render(); if (S.view) S.view = { ...S.view, diff: undefined }; return show('diff'); },
  // For a commit this shows the file as it was then, or just before it when the commit deleted it.
  async blame(p) {
    const wip = !/^[0-9a-f]{40,}$/.test(S.sel), f = !wip && S.view && S.view.details && S.view.details.files.find(x => x.path === p), gone = wip ? (work().find(x => x.path === p) || {}).s === 'D' : f && f.s === 'D', at = wip ? (gone ? 'HEAD' : '') : S.sel + (gone ? '^' : '');
    const b = await git('blame', p, at).catch(explain); if (!b) return; if (b.binary) return toast(plain('This is not a text file')); let last = '';
    const body = b.lines.map((l, i) => { const c = b.commits[l.id], first = l.id !== last; last = l.id; return `<button class="bl ${first ? 'first' : ''}" ${c.none ? 'disabled' : `data-act="gocommit" data-v="${c.id}" data-f2="${esc(p)}" title="${esc(c.msg)}"`}><span class="clip">${first ? (c.none ? t('Not committed yet') : esc(c.msg)) : ''}</span><small class="clip">${first && !c.none ? esc(c.who) + ', ' + esc(since(c.time)) : ''}</small><i>${i + 1}</i><code>${esc(l.s)}</code></button>`; }).join('');
    dialog({ title: plain('Who changed {f}', { f: p.slice(p.lastIndexOf('/') + 1) }), width: 1080, slim: true, body: () => `<div class="list blist blame">${body || `<div class="empty">${t('This file is empty')}</div>`}${b.truncated ? `<div class="empty">${t('The rest of this file is too long to show')}</div>` : ''}</div>`, buttons: [['Close']] });
  },
  async discardlines(v) { const keys = v.split(','), p = S.file; if (await run(() => git('discardLines', p, keys))) undoToast(plain(keys.length === 1 ? 'Line discarded' : '{n} lines discarded', { n: keys.length }), 'discard'); },
  ignore: v => A.doIgnore(v, false), ignoreext: v => A.doIgnore(v, true),
  async doIgnore(v, ext) { const l = S.picked.size > 1 && S.picked.has(v) ? [...S.picked] : [v]; await run(() => git('ignore', l, ext), plain('Added to .gitignore')); },
  async filehistory(p) { const l = await git('fileLog', p).catch(explain); if (l) fileHistory(p, l); },
  gocommit: async (id, el) => { const p = el.dataset.f2; closeDlg(); if (!commitOf(id)) { S.limit = 20000; await refresh(); } if (!commitOf(id)) return toast(plain('That commit is not on any branch')); S.page = 'repo'; await select(id); reveal(id); const f = S.view && S.view.details && S.view.details.files.find(x => x.path === p); if (f) openFile(p); },
  resetto(v) {
    const c = commitOf(v), b = branch(), n = work().filter(f => !f.untracked).length; if (S.snap.op) return toast(plain('Finish or cancel what is in progress first')); if (!S.snap.status.branch) return toast(plain('Switch to a branch first'));
    dialog({ title: plain('Move {b} back to here?', { b }), v: { k: 'keep' }, body: x => `<p>${t('Commits after “{m}” leave {b}. You can undo this from Activity.', { m: c.msg, b })}</p><div role="radiogroup">${option('k', 'keep', x.k, plain('Keep my work'), plain('Their changes stay as uncommitted files, ready to commit again'))}${option('k', 'drop', x.k, plain('Discard my work'), plain(n ? 'Files go back to how they were, including your {n} uncommitted files' : 'Files go back to how they were in that commit', { n }))}</div>`,
      buttons: x => [['Cancel'], ['Move branch', x.k === 'keep' ? 'pri' : 'bad', () => { setTimeout(async () => { if (await run(() => git('resetTo', v, x.k === 'keep'))) { undoToast(plain('Moved {b} back', { b }), 'reset'); select(x.k === 'keep' && work().length ? 'wip' : headId()); } }); }]] });
  },
  tagat: v => dialog({ title: plain('New tag'), v: { name: '', note: '' }, body: x => field('Tag name', 'name', x.name, plain('For example v1.2.0')) + field('Description (optional)', 'note', x.note), buttons: x => [['Cancel'], ['Create tag', 'pri', async () => { const n = x.name.trim(); await git('createTag', n, v, x.note); setTimeout(async () => { await refresh(); toast(plain('Created tag {n}', { n }), S.snap.remotes.length ? ['Push tag', 'pushtag', n] : null); }); }, !x.name.trim()]] }),
  deletetag: v => sure(plain('Delete tag {n}?', { n: v }), plain('Only the tag on this computer is deleted. You can bring it back from Activity for 30 days.'), 'Delete tag', () => { setTimeout(async () => { if (await run(() => git('deleteTag', v))) undoToast(plain('Deleted tag {n}', { n: v }), 'tag'); }); }),
  async pushtag(v) { $('#toast').classList.remove('on'); try { if (await sync('push', () => git('pushTag', v))) toast(plain('Pushed tag {n}', { n: v })); } catch (e) { if (e.kind === 'auth') denied(e, () => A.pushtag(v)); else explain(e); } },
  renamebranch(v) { const old = v || S.snap.status.branch; if (!old) return toast(plain('Switch to a branch first')); const r = S.snap.refs.some(x => x.type === 'remote' && short(x.name) === old); dialog({ title: plain('Rename {b}', { b: old }), v: { name: old }, body: x => field('New name', 'name', x.name) + (r ? `<p class="note">${t('Only the branch on this computer is renamed. The one on the remote keeps its name.')}</p>` : ''), buttons: x => [['Cancel'], ['Rename', 'pri', async () => { await git('renameBranch', old, x.name.trim()); setTimeout(refresh); }, !x.name.trim() || x.name.trim() === old]] }); },
  deleteremote: v => sure(plain('Delete {b} for everyone?', { b: v }), plain('This removes the branch from the server, so everyone who uses this repository loses it there. Its commits stay on this computer for 30 days.'), 'Delete from the remote', () => { setTimeout(async () => { try { if (await sync('push', () => git('deleteRemote', v))) undoToast(plain('Deleted {b}', { b: v }), 'branch'); } catch (e) { if (e.kind === 'auth') denied(e, () => A.deleteremote(v)); else explain(e); } }); }),
  web: () => A.goweb('repo'), webcommit: v => A.goweb('commit', v), webbranch: v => A.goweb('branch', v), goweb: (k, v) => (S.snap.web ? app('web', k, v).catch(explain) : toast(plain(S.snap.remotes.length ? 'This repository has no web page' : 'Connect a remote first'))),
  pullrequest(v) { const b = v || S.snap.status.branch; if (!S.snap.web) return A.goweb(); if (!b) return toast(plain('Switch to a branch first')); if (b === (S.snap.usual.main || 'main')) return toast(plain('Switch to the branch you want to propose first')); if (!S.snap.refs.some(r => r.type === 'remote' && short(r.name) === b)) return toast(plain('Push this branch first')); return A.goweb('pr', b); },
  async find() {
    if (!S.find) { S.find = { q: '', i: 0, list: [] }; } render(); const x = $('[data-findc]'); if (x) { x.focus(); x.select(); }
    // Search all of the history, not only the part that has been scrolled to.
    if (S.snap.more && S.limit < 20000) { S.limit = 20000; await refresh(); if (S.find) { lookup(); render(); } }
  },
  findstep: v => seek(+v), findoff: () => { S.find = S.hits = null; render(); },
  refresh: async () => { seen = ''; await refresh(); toast(plain('Up to date with the folder')); }, larger: () => A.zoom(1), smaller: () => A.zoom(-1), normaltext: () => A.zoom(0),
  zoom(d) { const l = [0.9, 1, 1.15, 1.3], i = l.indexOf(+S.set.text); set('text', d ? l[Math.max(0, Math.min(l.length - 1, (i < 0 ? 1 : i) + d))] : 1); render(); },
  pickbar(v) { const name = S.bar; if (!name) return; shutBar(); return app('pickMenu', name, +v); },
  appmenu: (v, el) => { if (v) return S.bar === v ? shutBar() : openBar(v, true); const r = el.getBoundingClientRect(); app('popMenu', v, r.left, r.bottom + 2); }, shortcuts: () => openPage('settings', 3), about: () => openPage('settings', 4), branchmenu: () => A.branches('', $('[data-key=br]')),
  closeothers: p => { S.blank = false; set('tabs', S.set.tabs.filter(x => x === p)); return p === S.root && !onBlank() ? render() : A.gotab(p); }, closeright: async p => { const l = S.set.tabs, keep = l.slice(0, l.indexOf(p) + 1), lost = !keep.includes(S.root); set('tabs', keep); if (lost) return A.gotab(p); render(); }, reopen: () => { const p = shutTabs.pop(); if (p) return A.openpath(p); },
  async undocommit(v) { let r; if (await run(async () => { r = await git('undoCommit', v); }, plain('Commit undone. Your files keep their changes.'))) { if (r) { S.msg = r.msg; S.desc = r.body; } S.just = ''; select('wip'); } },
  async reword(v) { const c = await git('details', v); dialog({ title: plain('Edit message'), v: { m: c.msg, b: c.body }, body: x => field('Message', 'm', x.m) + `<label class="fld"><span>${t('Description (optional)')}</span><textarea data-f="b" data-key="f-b" rows="4" style="width:100%;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:8px 11px">${esc(x.b)}</textarea></label>`, buttons: x => [['Cancel'], ['Save message', 'pri', () => { const msg = x.m.trim() + (x.b.trim() ? '\n\n' + x.b.trim() : ''); setTimeout(async () => { if (await run(() => git('reword', v, msg), plain('Message changed'))) select(headId()); }); }, !x.m.trim()]] }); },
  stash(only) {
    const w = work(); if (S.snap.op) return toast(plain('Finish or cancel what is in progress first')); if (!w.length) return toast(plain('There is nothing to stash')); const some = Array.isArray(only) ? w.filter(f => only.includes(f.path)) : chosen(), v = { name: '', on: new Set((some.length ? some : w).map(f => f.path)) };
    dialog({ title: plain('Stash changes'), v, body: () => field('Name', 'name', v.name) + `<div class="chk"><div class="sub"><span><b>${v.on.size}</b> ${t('of {n} files selected', { n: w.length })}</span><button class="link" data-stall>${t(v.on.size === w.length ? 'Select none' : 'Select all')}</button></div><ul class="files list" style="margin:0">${w.slice(0, CAP).map(f => `<li><input type="checkbox" id="z${esc(f.path)}" data-stf="${esc(f.path)}" data-key="z-${esc(f.path)}" ${v.on.has(f.path) ? 'checked' : ''}><label class="clip" style="flex:1" for="z${esc(f.path)}">${esc(f.path)}</label>${badge(f.s)}</li>`).join('')}</ul></div>${v.on.size < w.length ? `<p class="note">${t(w.length - v.on.size === 1 ? 'The other file stays where it is.' : 'The other {n} files stay where they are.', { n: w.length - v.on.size })}</p>` : ''}`,
      buttons: () => [['Cancel'], [v.on.size === 1 ? 'Stash 1 file' : plain('Stash {n} files', { n: v.on.size }), 'pri', () => { setTimeout(() => run(() => git('stash', [...v.on], v.name), plain('Stashed {f}', { f: files(v.on.size) }))); }, !v.on.size]] });
  },
  restore: async v => { const go = stay(); if (await run(() => git('restoreStash', v), plain('Stash restored'))) go('wip'); }, apply: async v => { const go = stay(); if (await run(() => git('restoreStash', v, true), plain('Restored, and the stash was kept'))) go('wip'); },
  dropstash: v => sure(plain('Delete this stash?'), plain('You can bring it back from Activity for 30 days.'), 'Delete stash', () => { setTimeout(async () => { if (await run(() => git('dropStash', v))) undoToast(plain('Stash deleted'), 'trash'); }); }),
  fetch: () => (S.snap.remotes.length ? doFetch() : A.addremote()), pull: () => (!S.snap.remotes.length ? A.addremote() : !S.snap.status.tracked ? toast(plain('This branch is not on the remote yet')) : S.snap.rewritten ? A.forcepush() : doPull()),
  push: () => { if (!S.snap.remotes.length) return A.addremote(); if (!headId()) return toast(plain('Make a first commit before you push')); const s = S.snap.status; if (S.snap.rewritten) return A.forcepush(); if (s.tracked && !s.ahead) return toast(plain('Nothing to push')); return doPush(); }, cancelsync: () => git('cancel'),
  forcepush: () => { $('#toast').classList.remove('on'); sure(plain('Force push {b}?', { b: branch() }), plain('This replaces the old commits on {u} with your rebased ones. If someone else pushed in the meantime, nothing is overwritten.', { u: S.snap.status.upstream }), 'Force push', () => { setTimeout(doForce); }, false); },
  use: v => run(() => git('resolve', S.file, v)), mark: () => run(() => git('resolve', S.file, 'mark')), finish: async () => { const re = S.snap.op.type === 'rebase'; if (await run(() => git('finish'), plain('Done'))) { if (re && !S.snap.op && S.snap.rewritten) toast(plain('Rebased {b}. Now press Force push.', { b: branch() }), ['Force push', 'forcepush', '']); if (!S.snap.op) select(work().length ? 'wip' : headId()); else load(); } }, skip: () => sure(plain('Skip this commit?'), plain('Its changes will not be part of the result. You can undo the whole rebase from Activity later.'), 'Skip commit', () => { setTimeout(() => run(() => git('finish', 'skip'))); }, false), abort: () => { const o = S.snap.op; sure(plain(OP[o.type][2]) + '?', plain('Everything goes back to how it was before, and choices you made in the conflicting files are lost.'), OP[o.type][2], () => { setTimeout(() => run(() => git('finish', 'abort'), plain('Canceled'))); }); },
  async undo(v) { $('#toast').classList.remove('on'); if (await run(() => git('undo', v), plain('Undone')) && S.page === 'activity') { await loadActivity(); render(); } }, lostsel: async v => { await showLost(v); render(); }, lostfile: async v => { await showLost(S.lostView.details.id, v); render(); }, lostbranch: v => newBranch(v, '', plain('Restore as branch')),
  pick: v => pickDialog(v), revert: v => pickDialog(v, true), branchat: v => newBranch(v), checkout: v => { if (work().length) return explain({ kind: 'dirty', message: 'You have uncommitted files.' }); sure(plain('Check out this commit?'), plain('Your files will match this older commit. You won’t be on any branch, so switch back before you commit.'), 'Check out', () => { setTimeout(() => run(() => git('checkout', v))); }, false); },
  restart: () => { if (S.busy || S.sync) return toast(plain('Wait until Git has finished')); const go = () => app('restart'); return S.msg.trim() || S.desc.trim() ? sure(plain('Update now?'), plain('Grimgraph restarts. The commit message you are writing will be lost, but your files are safe.'), 'Update and restart', go, false) : go(); },
  copyid: v => { app('copy', v); toast(plain('Copied')); }, editor: () => app('edit'), editfile: () => app('edit', S.file), editpath: v => app('edit', v), reveal: () => app('reveal'), revealpath: v => app('reveal', v), terminal: () => app('terminal'), getgit: () => app('getGit'), noreply: () => app('noreply'), sysinfo: () => { app('info'); toast(plain('Copied')); },
  checkgit: async () => { await boot(); if (S.page === 'nogit') toast(plain('Git still can’t be found')); }, locategit: async () => { try { const v = await app('pickGit'); if (v) { S.page === 'nogit' ? await boot() : (Object.assign(S, await app('init').then(i => ({ git: i.git, set: i.settings }))), render()); } } catch { toast(plain('That program is not Git')); } },
  async saveid() { const g = k => $(`[data-id=${k}]`).value; try { await git('setIdentity', g('name'), g('email'), !!g('local')); S.id = await git('identity'); render(); toast(plain('Saved')); } catch (e) { toast(plain(e.message)); } },
  async open() { const p = await app('pickFolder', plain('Open a local folder')); if (p) await A.openpath(p); },
  openpath(p) { if (p === S.root && S.page === 'repo' && !S.going) return; if (p === S.root && S.page === 'tab' && !S.going) { if (!S.hop) S.blank = false; S.hop = false; S.page = 'repo'; render(); showTab(); return refresh(); } if (S.busy || S.sync) return toast(plain('Wait until Git has finished')); if (full() || (S.page === 'repo' && S.snap)) { S.going = p; if (full()) render(); } return go(() => A.enter(p)); },
  async enter(p) { try { await openRepo(await app('open', p)); } catch (e) { S.going = ''; S.hop = false; if (S.page === 'repo' || onBlank()) render(); if (e.kind === 'notrepo') sure(plain('This folder doesn’t use Git yet'), plain('Start tracking {p} with Git? Your files stay exactly as they are.', { p }), 'Start tracking', async () => { const r = await app('create', p); setTimeout(() => openRepo(r)); }, false); else if (e.kind === 'missing') { await app('forget', p); set('tabs', (S.set.tabs || []).filter(x => x !== p)); if (S.page === 'repo') render(); if (S.page === 'start') { S.recent = await app('recents'); } if (onBlank()) S.repos = await app('repos'); render(); toast(plain(e.message)); } else explain(e); } },
  async create() { const p = await app('pickFolder', plain('Start a new project')); if (!p) return; try { await openRepo(await app('open', p)); toast(plain('That folder already uses Git')); } catch (e) { if (e.kind !== 'notrepo') return explain(e); try { await openRepo(await app('create', p)); } catch (x) { explain(x); } } },
  // ---------- accounts, cloning and publishing ----------
  clone(url) {
    const v = { tab: url ? 'url' : 'github', url: url || '', q: '', b: '', dir: S.set.cloneDir || (S.recent && S.recent[0] ? S.recent[0].path.replace(/[\\/][^\\/]+$/, '') : '') }; let going = false, d;
    const pick = () => v.tab !== 'url' && ((S.hosts[v.tab] || {}).repos || []).find(r => r.full === v.b), have = r => r && S.repos.find(x => !x.missing && x.name.toLowerCase() === r.name.toLowerCase() && x.owner.toLowerCase() === r.owner.split('/').pop().toLowerCase());
    const row = r => `<button class="br pickb ${v.b === r.full ? 'on' : ''}" role="radio" aria-checked="${v.b === r.full}" data-o="b" data-ov="${esc(r.full)}" data-key="o-${esc(r.full)}" title="${esc(r.about || r.full)}">${ic(r.hidden ? 'lock' : r.fork ? 'branch' : 'repo')}<span class="bn clip">${esc(r.name)}</span><span class="r">${have(r) ? t('On this computer') : r.time ? esc(since(r.time)) : ''}</span></button>`;
    const groups = h => { const m = new Map([[h.account.login, []]]); for (const r of h.repos) m.set(r.owner, [...(m.get(r.owner) || []), r]); return [...m].filter(x => x[1].length).map(([o, l]) => [o === h.account.login ? plain('Your repositories') : o, l]); };
    d = { title: plain('Clone a repository'), width: 560, v, arrows: true, change: () => { if (v.tab !== 'url') needHost(v.tab); },
      body: () => { if (going) return `<p style="margin-bottom:10px" id="cp">${t('Connecting')}</p><div class="bar"><i id="cb" style="width:3%"></i></div>`; const h = S.hosts[v.tab], r = pick();
        return hostTabs(v) + (v.tab === 'url' ? field('Repository URL', 'url', v.url) : hostPanel(v.tab, v, () => (h.repos.length ? `<input class="find" data-f="q" data-key="f-q" value="${esc(v.q)}" placeholder="${t('Find a repository')}" aria-label="${t('Find a repository')}"><div class="list blist hlist" role="radiogroup">${groups(h).map(([o, l]) => `<section><h4>${esc(o)}</h4>${l.map(row).join('')}</section>`).join('')}<div class="empty" hidden data-nobranch>${t('No repository matches')}</div></div>` : `<div class="empty">${t('This account has no repositories yet')}</div>`)))
          + (v.tab === 'url' || (h && h.account && h.repos.length) ? `<div class="two">${field('Save to', 'dir', v.dir)}<button class="btn" data-browse>${t('Browse')}</button></div>${v.tab === 'url' ? `<p class="note">${t('For a private repository, the sign-in page opens automatically.')}</p>` : r && v.dir ? `<p class="note clip">${have(r) ? t('Already on this computer') : t('Saves to {p}', { p: v.dir.replace(/[\\/]+$/, '') + (S.platform === 'win32' ? '\\' : '/') + r.name })}</p>` : ''}` : ''); },
      buttons: () => { if (going) return [['Cancel', '', () => { app('cancelClone'); return false; }]]; const r = pick(), at = have(r); if (at) return [['Cancel'], ['Open', 'pri', () => { setTimeout(() => A.openpath(at.path)); }]];
        return [['Cancel'], ['Clone', 'pri', () => { going = true; const me = D; drawDlg(); app('clone', r ? r.url : v.url, v.dir).then(async x => { S.set.cloneDir = v.dir; if (D === me) closeDlg(); await openRepo(x); S.repos = await app('repos'); }, e => { going = false; if (D !== me) return; if (e.kind === 'canceled') return closeDlg(); me.error = e.kind === 'auth' ? plain('The server denied access, or the repository doesn’t exist.') : plain(e.message); drawDlg(); }); return false; }, !(v.tab === 'url' ? v.url.trim() : r) || !v.dir.trim()]]; } };
    dialog(d); if (v.tab !== 'url') needHost(v.tab); app('repos').then(l => { S.repos = l; if (D === d) drawDlg(); });
  },
  // Creates the repository on the server and pushes to it, so nobody has to visit the website first.
  addremote() {
    const v = { tab: 'github', name: S.name.replace(/[^\w.-]+/g, '-'), about: '', priv: '1', url: '' }; let mail = ''; git('identity').then(i => { mail = i.email || ''; if (D === d) drawDlg(); }).catch(() => {});
    const ready = () => (S.hosts[v.tab] || {}).account, d = { title: plain('Publish repository'), width: 500, v, change: () => { if (v.tab !== 'url') needHost(v.tab); },
      body: () => hostTabs(v) + (v.tab === 'url' ? `<p>${t('Create an empty repository on the server, then paste its URL here.')}</p>${field('Repository URL', 'url', v.url)}` : hostPanel(v.tab, v, () => field('Name', 'name', v.name) + field('Description (optional)', 'about', v.about) + `<button type="button" class="tickline" role="checkbox" aria-checked="${!!v.priv}" data-o="priv" data-ov="${v.priv ? '' : '1'}" data-key="o-priv"><i></i>${t('Keep this code private')}</button>${!v.priv && mail && !/noreply/.test(mail) ? `<p class="warn">${t('Anyone will be able to see {m} in your commits. To hide it, use a noreply address in Settings before you commit.', { m: mail })}</p>` : `<p class="note">${t(v.priv ? 'Only you, and people you invite, can see it.' : 'Anyone on the internet can see it.')}</p>`}`)),
      buttons: () => (v.tab === 'url' ? [['Cancel'], ['Connect', 'pri', async () => { await git('addRemote', v.url.trim()); await refresh(); toast(plain('Connected')); }, !v.url.trim()]]
        : [['Cancel'], ['Publish', 'pri', async () => { try { await app('publish', v.tab, { name: v.name, about: v.about, hidden: !!v.priv }); } catch (e) { if (e.kind === 'auth') { S.hosts[v.tab] = { account: null, error: e.message }; return false; } if (['host', 'denied', 'network'].includes(e.kind)) e.kind = 'input'; throw e; } delete S.hosts[v.tab]; await refresh(); if (headId() && S.snap.status.branch) setTimeout(doPush); else toast(plain('Connected. Make a first commit, then push.')); }, !ready() || !v.name.trim()]]) };
    dialog(d); needHost(v.tab);
  },
  signin: kind => { const v = { tab: kind }, d = { title: plain('Sign in to {s}', { s: HOST[kind] }), width: 460, v, signin: true, body: () => hostPanel(kind, v, () => ''), buttons: [['Cancel']] }; S.hosts[kind] = { account: null }; dialog(d); },
  hostsignin: async kind => { const v = D && D.v, tok = v && v.useToken || kind === 'gitlab'; S.hosts[kind] = { ...S.hosts[kind], wait: true, error: '' }; drawDlg(); try { const a = await app('signIn', kind, v && v.host, tok ? v && v.token : ''); if (v) v.token = ''; delete S.hosts[kind]; S.set.accounts = await app('accounts'); toast(plain('Signed in as {n}', { n: a.login })); if (D && D.signin) closeDlg(); else await needHost(kind, true); if (S.page === 'settings') render(); } catch (e) { S.hosts[kind] = { account: null, error: e.kind === 'canceled' ? '' : plain(e.message) }; if (D && D.v === v) drawDlg(); } },
  hostcancel: () => app('cancelSignIn'), hosttoken: () => { D.v.useToken = D.v.useToken ? '' : '1'; D.v.token = ''; drawDlg(); const f = $('.dlg [data-f=token]'); if (f) f.focus(); }, tokenpage: kind => app('tokenPage', kind, D && D.v.host).catch(explain), hostreload: kind => needHost(kind, true),
  signout: kind => sure(plain('Sign out of {s}?', { s: HOST[kind] }), plain('Git on this computer forgets this sign-in, so pushing from other apps that use Git asks you to sign in again too.'), 'Sign out', () => { setTimeout(async () => { try { S.set.accounts = await app('signOut', kind); S.hosts[kind] = { account: null }; render(); toast(plain('Signed out')); } catch (e) { explain(e); } }); }, false),
  usenoreply(v) { const x = $('[data-id=email]'); x.value = v; x.focus(); },
};
const webLabel = () => plain('View on {h}', { h: S.snap.web && S.snap.web.host === 'github.com' ? 'GitHub' : S.snap.web ? S.snap.web.host : 'the web' });
function commitMenu(x, y, id) {
  const st = S.snap.status, free = S.snap.unpushed.includes(id), top = id === st.oid, on = !!st.branch, c = commitOf(id), merge = c && c.parents.length > 1, mine = (S.snap.byId.get(id) || []).filter(r => r.type === 'branch' && r.name !== st.branch);
  menu(x, y, (top && on ? item('Undo this commit', 'undocommit', id, { off: !free, r: free ? 'not pushed' : 'pushed' }) + (work().length ? item('Add my changes to this commit', 'amend', '', { off: !free || S.snap.op }) : '') + item('Edit message', 'reword', id, { off: !free }) : '') + mine.map(r => item(plain('Switch to {b}', { b: r.name }), 'switch', r.name, { raw: 1 }) + item(plain('Merge {b} into {a}', { a: branch(), b: r.name }), 'merge', r.name, { raw: 1 })).join('') + item('Rebase from here', 'rebasefrom', id, { off: !on || merge, r: free ? '' : 'pushed' })
   + `<hr>${item('Create branch here', 'branchat', id)}${item('Create tag here', 'tagat', id)}${item('Check out this commit', 'checkout', id, { off: top })}${item(plain('Cherry-pick into {b}', { b: branch() }), 'pick', id, { raw: 1, off: top })}${item('Revert this commit', 'revert', id)}${item(plain('Move {b} back to here', { b: branch() }), 'resetto', id, { raw: 1, off: top || !on })}<hr>${S.snap.web ? item(webLabel(), 'webcommit', id, { raw: 1, off: free }) : ''}${item('Copy commit ID', 'copyid', id, { r: id.slice(0, 7) })}`);
}

function refMenu(x, y, n, k, id) {
  const cur = n === S.snap.status.branch && k === 'branch';
  menu(x, y, (k !== 'tag' ? item(plain('Switch to {b}', { b: n }), k === 'remote' ? 'switchremote' : 'switch', n, { raw: 1, off: cur }) + item(plain('Merge into {b}', { b: branch() }), 'merge', n, { raw: 1, off: cur }) + item(plain('Rebase {b} onto this', { b: branch() }), 'rebase', n, { raw: 1, off: cur }) : '') + item('Create branch here', 'branchat', id) + (k === 'tag' ? item('Push tag', 'pushtag', n, { off: !S.snap.remotes.length }) : '') + '<hr>'
    + (S.snap.web && k !== 'tag' ? item(webLabel(), 'webbranch', k === 'remote' ? short(n) : n, { raw: 1, off: k === 'branch' && !S.snap.refs.some(r => r.type === 'remote' && short(r.name) === n) }) + item('Create pull request', 'pullrequest', k === 'remote' ? short(n) : n) : '') + item(k === 'tag' ? 'Copy tag name' : 'Copy branch name', 'copyid', n) + '<hr>'
    + (k === 'branch' ? item('Rename branch', 'renamebranch', n) + item('Delete branch', 'deletebranch', n, { off: cur }) : k === 'tag' ? item('Delete tag', 'deletetag', n) : item('Delete from the remote', 'deleteremote', n)));
}
// Every branch on one commit, for the +1 label and for a double click on a row.
const switchItems = list => list.map(r => item(plain('Switch to {b}', { b: r.name }), r.type === 'remote' ? 'switchremote' : 'switch', r.name, { raw: 1, icon: 'branch', off: r.name === S.snap.status.branch && r.type === 'branch' })).join('');
function enter(el, e) {
  const row = el.closest('.row[data-act=sel], .plain [data-act=sel]'), chip = el.closest('.ref[data-kind]'), id = row.dataset.v; if (!/^[0-9a-f]{40,}$/.test(id) || el.closest('.ref.more')) return;
  if (chip && chip.dataset.kind !== 'tag' && chip.dataset.ref !== 'HEAD') return switchBranch(chip.dataset.ref, chip.dataset.kind === 'remote');
  const here = S.snap.byId.get(id) || [], mine = here.filter(r => r.type === 'branch'), far = here.filter(r => r.type === 'remote'), list = mine.length ? mine : far;
  if (id === headId() && S.snap.status.branch && list.length < 2) return; if (!list.length) return A.checkout(id); if (list.length === 1) return switchBranch(list[0].name, list[0].type === 'remote'); menu(e.clientX, e.clientY, switchItems(list));
}

// ---------- events ----------
document.addEventListener('click', e => {
  const d = e.target.closest('[data-d]'); if (d) return press(+d.dataset.d);
  const o = e.target.closest('[data-o]'); if (o && D) { D.v[o.dataset.o] = o.dataset.ov; D.error = ''; drawDlg(); if (D.change) D.change(); return; }
  if (e.target.closest('[data-stall]')) { const on = D.v.on; if (on.size === work().length) on.clear(); else work().forEach(f => on.add(f.path)); return drawDlg(); }
  if (e.target.closest('[data-browse]')) return app('pickFolder', plain('Save to')).then(p => { if (p && D) { D.v.dir = p; drawDlg(); } });
  const plus = e.target.closest('.row[data-act=sel] .ref.more'); if (plus) { const id = plus.closest('.row').dataset.v; select(id); const x = plus.getBoundingClientRect(); return menu(x.left, x.bottom + 3, switchItems((S.snap.byId.get(id) || []).filter(r => r.type !== 'tag')) || `<div class="empty">${t('Only tags here')}</div>`); }
  if (e.detail && e.target.closest('.mbar [data-bar]')) return; const pb = e.target.closest('.menu.mdrop'); if (pb) { const x = e.target.closest('button:not(:disabled)'); if (x) A.pickbar(x.dataset.v); return; }
  const b = e.target.closest('[data-act]'), m = $('.menu'); if (m && !e.target.closest('.menu')) closeMenu(); if (!b || b.disabled) return; if (b.closest('.menu')) closeMenu(); 
  const r = A[b.dataset.act](b.dataset.v, b, e); if (r && r.catch) r.catch(explain);
});
document.addEventListener('dblclick', e => { const c = e.target.closest('.row[data-act=sel], .plain [data-act=sel]'); if (c && S.page === 'repo' && !D) return enter(e.target, e); const r = e.target.closest('.tree [data-kind]'); if (r && r.dataset.kind !== 'tag') return switchBranch(r.dataset.ref, r.dataset.kind === 'remote'); const l = e.target.closest('.files li[data-side] .name'); if (l) return restage([l.dataset.v], l.closest('li').dataset.side === '0'); const g = e.target.closest('[data-grab]'); if (g) { set(g.dataset.grab, PANES[g.dataset.grab][2]); panes(); paintGraph(); } });
document.addEventListener('input', e => {
  const x = e.target, k = x.dataset; if (k.tree !== undefined) { S.treeFind = x.value; if (!typing) render(); return; } if (k.in) { S[k.in] = x.value; const g = $('.go'); if (g) g.disabled = !canCommit(); }
  else if (k.f && D) { D.v[k.f] = x.value; if (D.error) { D.error = ''; drawDlg(); } if (k.f === 'q') filterDlg(true); const b = typeof D.buttons === 'function' ? D.buttons(D.v) : D.buttons; b.forEach((q, i) => { const el = document.querySelector(`[data-d="${i}"]`); if (el) el.disabled = !!q[3]; }); }
  else if (k.word) { S.reb.steps[+k.word].msg = x.value; checkPlan(); } else if (k.find !== undefined) findIn(x.value);
});
document.addEventListener('change', e => { const k = e.target.dataset; if (k.set) { set(k.set, k.set === 'text' ? +e.target.value : e.target.value); render(); } else if (k.step) { S.reb.steps[+k.step].action = e.target.value; render(); checkPlan(); } else if (k.stf && D) { D.v.on[e.target.checked ? 'add' : 'delete'](k.stf); drawDlg(); } });
const ignoring = p => { const f = work().find(x => x.path === p) || {}, n = p.slice(p.lastIndexOf('/') + 1), i = n.lastIndexOf('.'), o = { off: !f.untracked, r: f.untracked ? '' : 'already tracked' }; return item('Ignore this file', 'ignore', p, o) + (i > 0 ? item(plain('Ignore all {e} files', { e: n.slice(i) }), 'ignoreext', p, { ...o, raw: 1 }) : ''); };
document.addEventListener('contextmenu', e => {
  if (e.target.closest('input:not([type=checkbox]), textarea') || (e.target.closest('.diff, .info') && String(getSelection()).trim())) return;
  const mb = e.target.closest('.menu .br[data-v], .nt .br[data-v]'); if (mb) { e.preventDefault(); const v = mb.dataset.v, a = mb.dataset.act; if (a === 'openpath') return menu(e.clientX, e.clientY, (v === S.root ? item(editorLabel(), 'editor') + item('Open in terminal', 'terminal') : '') + item('Show in folder', 'revealrepo', v) + item('Copy path', 'copyid', v) + '<hr>' + item('Remove from this list', 'forgetrepo', v, { off: v === S.root })); const r = S.snap.refs.find(x => x.name === v && x.type === (a === 'switchremote' ? 'remote' : 'branch')); if (r) refMenu(e.clientX, e.clientY, r.name, r.type, r.id); return; }
  const row = e.target.closest('.row[data-v], .scroll.plain [data-act=sel]'), f = e.target.closest('.files [data-act=file]'), r = e.target.closest('.tree [data-kind]');
  const chip = e.target.closest('.row[data-act=sel] .ref[data-kind]'); if (chip && chip.dataset.ref !== 'HEAD') { e.preventDefault(); return refMenu(e.clientX, e.clientY, chip.dataset.ref, chip.dataset.kind === 'head' ? 'branch' : chip.dataset.kind, chip.closest('.row').dataset.v); }
  if (r) { e.preventDefault(); return refMenu(e.clientX, e.clientY, r.dataset.ref, r.dataset.kind, r.dataset.v); }
  if (row && /^[0-9a-f]{40,}$/.test(row.dataset.v)) { e.preventDefault(); return commitMenu(e.clientX, e.clientY, row.dataset.v); }
  if (f) { e.preventDefault(); const p = f.dataset.v, wip = S.sel === 'wip' && !S.snap.op, side = f.closest('li').dataset.side; if (wip && !S.picked.has(p)) A.file(p, f); const n = S.picked.size;
    if (wip && n > 1) return menu(e.clientX, e.clientY, (full() ? item(plain(side === '1' ? 'Unstage {n} files' : 'Stage {n} files', { n }), side === '1' ? 'unstagepicked' : 'stagepicked', '', { raw: 1 }) : item(plain('Include {n} files', { n }), 'includepicked', '', { raw: 1 }) + item(plain('Leave out {n} files', { n }), 'excludepicked', '', { raw: 1 })) + item(plain('Stash {n} files', { n }), 'stashpicked', '', { raw: 1 }) + '<hr>' + item('Ignore these files', 'ignore', p, { off: ![...S.picked].every(q => (work().find(x => x.path === q) || {}).untracked), r: 'new files only' }) + item(plain('Discard changes in {n} files', { n }), 'discardpicked', '', { raw: 1 }));
    menu(e.clientX, e.clientY, item(editorLabel(), 'editpath', p) + item('Show in folder', 'revealpath', p) + item('File history', 'filehistory', p) + item('Who changed each line', 'blame', p, { off: wip && !!(work().find(x => x.path === p) || {}).untracked }) + '<hr>' + item('Copy path', 'copyid', p) + item('Copy full path', 'copyid', S.root + (S.root.includes('\\') ? '\\' + p.replace(/\//g, '\\') : '/' + p)) + (wip ? '<hr>' + ignoring(p) + '<hr>' + item('Discard changes', 'discard', p) + item('Discard all changes', 'discardall') : '')); return; }
  const ln = e.target.closest('.diff [data-line]'); if (ln && S.sel === 'wip' && !S.snap.op && S.view && S.view.diff) {
    e.preventDefault(); const k = ln.dataset.line, all = S.view.diff.hunks.map(h => h.lines).find(l => l.some(x => x.t !== ' ' && lineKey(x) === k)); if (!all) return; let i = all.findIndex(x => x.t !== ' ' && lineKey(x) === k), j = i; while (i > 0 && all[i - 1].t !== ' ') i--; while (j < all.length - 1 && all[j + 1].t !== ' ') j++; const block = all.slice(i, j + 1).map(lineKey), hunk = all.filter(x => x.t !== ' ').map(lineKey), me = all.find(x => x.t !== ' ' && lineKey(x) === k);
    return menu(e.clientX, e.clientY, item('Copy line', 'copyid', me.s) + '<hr>' + item('Discard this line', 'discardlines', k) + (block.length > 1 ? item(plain('Discard these {n} lines', { n: block.length }), 'discardlines', block.join(), { raw: 1 }) : '') + (hunk.length > block.length ? item(plain('Discard this whole section, {n} lines', { n: hunk.length }), 'discardlines', hunk.join(), { raw: 1 }) : ''));
  }
  const tb = e.target.closest('.rtab[data-tab]'); if (tb) { e.preventDefault(); const p = tb.dataset.tab, l = S.set.tabs || []; return menu(e.clientX, e.clientY, (p ? item('Close tab', 'closetab', p, { r: 'Ctrl+W' }) + item('Close other tabs', 'closeothers', p, { off: l.length < 2 }) + item('Close tabs to the right', 'closeright', p, { off: l.indexOf(p) === l.length - 1 }) + '<hr>' : '') + item('Reopen closed tab', 'reopen', '', { off: !shutTabs.length }) + (p ? '<hr>' + item('Show in folder', 'revealrepo', p) + item('Copy path', 'copyid', p) : '')); }
  if (e.target.closest('.rtabs')) { e.preventDefault(); return menu(e.clientX, e.clientY, item('New tab', 'newtab', '', { r: 'Ctrl+T' }) + item('Reopen closed tab', 'reopen', '', { off: !shutTabs.length })); }
  const st = e.target.closest('[data-act=sel][data-v^="stash:"]'); if (st) { e.preventDefault(); const id = st.dataset.v.slice(6); return menu(e.clientX, e.clientY, item('Restore', 'restore', id) + item('Restore and keep stash', 'apply', id) + '<hr>' + item('Delete', 'dropstash', id)); }
  if (work().length && !S.snap.op && (e.target.closest('.row[data-v=wip]') || (S.sel === 'wip' && e.target.closest('.side') && !e.target.closest('.cbox, .tabs, .undo')))) { e.preventDefault(); menu(e.clientX, e.clientY, item('Stash changes', 'stash', '', { r: 'Ctrl+Shift+S' }) + '<hr>' + item('Discard all changes', 'discardall')); }
});
document.addEventListener('input', e => { if (e.target.matches('[data-ff]')) { S.fileFind = e.target.value; S.picked.clear(); render(); } });
document.addEventListener('input', e => { if (e.target.matches('[data-findc]')) { S.find.q = e.target.value; S.find.i = 0; lookup(); return seek(0); } });
document.addEventListener('input', e => { if (e.target.matches('[data-ntfind]')) { S.tabFind = e.target.value; render(); } });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-ntfind]')) { const b = $('.nt .br'); if (b) b.click(); } });
// Dragging a tab moves it along the bar. The others step aside, and nothing is saved until you let go.
function moveTab() {
  const d = tabDrag, x = Math.max(d.box[0].left, Math.min(d.x + d.bar.scrollLeft - d.start, d.box[d.box.length - 1].right - d.box[d.at].width)), me = d.box[d.at], mid = x + me.width / 2;
  d.to = d.box.filter((b, i) => i !== d.at && (b.left + b.width / 2) < mid).length;
  // Compare with where each tab would rest, so the swap happens at its middle in both directions.
  d.tabs.forEach((el, i) => { el.style.transform = i === d.at ? `translateX(${x - me.left}px)` : `translateX(${i > d.at && i <= d.to ? -d.step : i < d.at && i >= d.to ? d.step : 0}px)`; });
}
function dropTab(keep) {
  const d = tabDrag; tabDrag = null; if (!d || !d.on) return; clearInterval(d.timer); d.bar.classList.remove('moving'); d.tabs[d.at].classList.remove('drag'); d.tabs.forEach(e => { e.style.transform = ''; });
  if (keep && d.to !== d.at) { const l = [...S.set.tabs], [p] = l.splice(d.at, 1); l.splice(d.to, 0, p); set('tabs', l); } waiting = false; render();
  // The click that ends a drag must not also open the tab.
  const stop = e => { e.stopPropagation(); e.preventDefault(); }; window.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => window.removeEventListener('click', stop, true));
}
document.addEventListener('pointerdown', e => { const el = e.button === 0 && !e.target.closest('.rx') && e.target.closest('.rtab[data-tab]'); if (el && el.dataset.tab && S.set.tabs.length > 1) tabDrag = { el, x: e.clientX, from: e.clientX, on: false }; });
document.addEventListener('pointermove', e => {
  const d = tabDrag; if (!d) return; if (!(e.buttons & 1)) return dropTab(false); d.x = e.clientX;
  if (!d.on) {
    if (Math.abs(d.x - d.from) < 5) return; const bar = $('.rtabs'), tabs = $$('.rtab[data-tab]').filter(t => t.dataset.tab), at = tabs.findIndex(t => t.dataset.tab === d.el.dataset.tab); if (at < 0) { tabDrag = null; return; }
    const box = tabs.map(t => { const r = t.getBoundingClientRect(); return { left: r.left + bar.scrollLeft, right: r.right + bar.scrollLeft, width: r.width }; });
    Object.assign(d, { on: true, bar, tabs, at, to: at, box, start: d.from + bar.scrollLeft - box[at].left, step: box[at].width + 4 }); bar.classList.add('moving'); tabs[at].classList.add('drag'); $('#menu').innerHTML = '';
    d.timer = setInterval(() => { const r = bar.getBoundingClientRect(), n = d.x < r.left + 30 ? -12 : d.x > r.right - 50 ? 12 : 0; if (n) { bar.scrollLeft += n; moveTab(); } }, 16);
  }
  moveTab();
});
document.addEventListener('pointerup', () => dropTab(true)); document.addEventListener('pointercancel', () => dropTab(false)); window.addEventListener('blur', () => dropTab(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && tabDrag && tabDrag.on) { e.stopImmediatePropagation(); dropTab(false); } }, true);
document.addEventListener('wheel', e => { const x = e.target.closest('.rtabs'); if (x) x.scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
document.addEventListener('mouseup', e => { if (e.button === 3 && away() && !D) { e.preventDefault(); closeMenu(); A.back(); } });
document.addEventListener('auxclick', e => { const x = e.button === 1 && e.target.closest('[data-tab]'); if (x) { e.preventDefault(); A.closetab(x.dataset.tab); } });
// Clicking or dragging over line numbers picks lines for the commit.
let drag = null;
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('[data-grab]');
  if (g) {
    const k = g.dataset.grab, [, , , lim] = PANES[k], was = S.set[k], x = e.clientX, y = e.clientY, h = g.parentElement.clientHeight; g.setPointerCapture(e.pointerId); g.classList.add('on');
    g.onpointermove = m => { const [lo, hi] = lim(), v = k === 'topShare' ? was + (m.clientY - y) / h * 100 : was + (['graphWidth', 'authorWidth', 'dateWidth', 'hashWidth'].includes(k) ? x - m.clientX : m.clientX - x); S.set[k] = Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10; panes(); paintGraph(); };
    g.onpointerup = g.onpointercancel = () => { g.onpointermove = g.onpointerup = g.onpointercancel = null; g.classList.remove('on'); if (S.set[k] !== was) set(k, S.set[k]); }; return;
  }
  const l = e.target.closest('[data-line]'); if (!l || e.button || [...l.children].indexOf(e.target) > 1 || e.target === l) return; e.preventDefault(); const now = lineSet(S.view.diff), on = !!now && !now.has(l.dataset.line); drag = { on, keys: new Set([l.dataset.line]), file: S.file }; l.classList.add('ln', on ? 'yes' : 'no'); l.classList.remove(on ? 'no' : 'yes');
});
document.addEventListener('pointerover', e => { if (!drag) return; const l = e.target.closest('[data-line]'); if (!l) return; drag.keys.add(l.dataset.line); l.classList.add('ln', drag.on ? 'yes' : 'no'); l.classList.remove(drag.on ? 'no' : 'yes'); });
document.addEventListener('pointerup', () => {
  if (!drag) return; const d = drag; drag = null; const f = work().find(x => x.path === d.file), v = S.view && S.view.diff; if (!f || !v) return render(); const keys = [...d.keys];
  if (full()) return run(() => git('pickLines', d.file, keys, d.on)).then(ok => { if (!ok) render(); });
  const now = lineSet(v), n = now === null ? v.count - keys.length : d.on ? new Set([...now, ...keys]).size : [...now].filter(k => !d.keys.has(k)).length, half = partial(f), was = ticked(f);
  if (n <= 0 || n >= v.count) return tick([d.file], n > 0);
  run(async () => { if (!half) await git(was ? 'stage' : 'unstage', [d.file]); await git('pickLines', d.file, keys, d.on); S.off.delete(d.file); S.part.add(d.file); keepTicks(); seen = ''; }).then(ok => { if (!ok) render(); });
});
let from = null;
document.addEventListener('dragstart', e => { const r = e.target.closest && e.target.closest('[data-row]'); if (r) { from = +r.dataset.row; e.dataTransfer.effectAllowed = 'move'; } });
document.addEventListener('dragover', e => { e.preventDefault(); if (from === null) return; $$('.rl.over').forEach(x => x.classList.remove('over')); const r = e.target.closest('[data-row]'); if (r) r.classList.add('over'); });
document.addEventListener('dragend', () => { from = null; $$('.rl.over').forEach(x => x.classList.remove('over')); });
document.addEventListener('drop', e => { e.preventDefault(); if (from !== null) { const r = e.target.closest('[data-row]'); if (r) moveStep(from, +r.dataset.row); from = null; return; } const f = e.dataTransfer.files[0]; if (f) A.openpath(window.grim.pathOf(f)); });
document.addEventListener('keydown', e => {
  if (e.isComposing) return; const m = $('.menu'), row = e.target.closest && e.target.closest('[data-row]');
  if (e.key === 'Escape' && !m && !D && e.target.matches('[data-tree]') && S.treeFind) { S.treeFind = ''; render(); return; }
  if (e.target.matches && e.target.matches('[data-findc]') && !m && !D) { if (e.key === 'Enter' || /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); return seek(e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1); } if (e.key === 'Escape') return A.findoff(); }
  if (e.key === 'Escape' && !m && !D && e.target.matches('[data-ff]') && S.fileFind) { S.fileFind = ''; return render(); }
  if (e.key === 'Escape') { if (m) closeMenu(); else if (D && !D.busy) press(0); else if (['settings', 'activity', 'rebase'].includes(S.page)) A.back(); else if (S.find) A.findoff(); return; }
  if (e.altKey && e.key === 'ArrowLeft' && !m && !D && away()) { e.preventDefault(); return A.back(); }
  if (e.key === 'F5' && !D && S.root && S.snap) { e.preventDefault(); return A.refresh(); }
  if (e.altKey && row && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); const i = +row.dataset.row, id = S.reb.steps[i].id; moveStep(i, i + (e.key === 'ArrowUp' ? -1 : 1)); const s = document.querySelector(`[data-key="st-${id}"]`); if (s) s.focus(); return; }
  if (m && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); const b = [...m.querySelectorAll('input,button:not(:disabled)')].filter(x => x.offsetParent), i = b.indexOf(document.activeElement); b[(i + (e.key === 'ArrowUp' ? -1 : 1) + b.length) % b.length].focus(); return; }
  if (m && e.key === 'Enter' && e.target.matches('.find')) { const b = [...m.querySelectorAll('[data-act^=switch],[data-act=openpath],[data-act=deletebranch],[data-make]')].find(x => x.offsetParent); if (b) b.click(); return; }
  if (D && (D.slim || D.arrows) && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); const l = $$('.dlg .pickb').filter(o => o.style.display !== 'none' && !o.disabled), i = l.findIndex(o => o.dataset.ov === D.v.b) + (e.key === 'ArrowUp' ? -1 : 1); if (l[i]) choose(l[i]); return; }
  if (D && e.key === 'Enter' && e.target.matches('.dlg [data-f=token], .dlg [data-f=host]')) { e.preventDefault(); const b = $('.dlg [data-act=hostsignin]'); if (b && !b.disabled) b.click(); return; }
  if (D && e.key === 'Enter' && e.target.matches('.dlg input:not([type=checkbox])')) { e.preventDefault(); const b = $('.dlg .btn.pri'); if (b && !b.disabled) b.click(); return; }
  if (D && e.key === 'Tab') { const f = [...$('.dlg').querySelectorAll('input,textarea,select,button:not(:disabled),summary')], i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); } return; }
  const name = !D && !m && S.page === 'repo' && e.target.matches && e.target.matches('.files .name') ? e.target : null;
  if (name && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); const li = name.closest('li'), to = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling, b = to && to.querySelector('.name'); if (b) { b.focus(); A.file(b.dataset.v, b, e.shiftKey ? null : e); } return; }
  if (name && e.key === 'Delete' && S.sel === 'wip' && !S.snap.op) { e.preventDefault(); return S.picked.size > 1 ? A.discardpicked() : A.discard(name.dataset.v); }
  const twig = !D && !m && e.target.closest && e.target.closest('.tree [data-kind=branch]'); if (twig && e.key === 'F2') { e.preventDefault(); return A.renamebranch(twig.dataset.ref); } if (twig && e.key === 'Delete') { e.preventDefault(); return twig.dataset.ref === S.snap.status.branch ? toast(plain('Switch to another branch before you delete this one')) : A.deletebranch(twig.dataset.ref); }
  if (name && e.key === ' ' && S.sel === 'wip' && !S.snap.op) { e.preventDefault(); const v = name.dataset.v, side = name.closest('li').dataset.side; if (side) restage([v], side === '0'); else A.stage(v); return; }
  if (name && (e.ctrlKey || e.metaKey) && e.key === 'a' && S.sel === 'wip') { e.preventDefault(); S.picked = new Set(shown().map(f => f.path)); return render(); }
  if ((e.ctrlKey || e.metaKey) && !D && full() && (S.page === 'repo' || onBlank())) { const l = [...(S.set.tabs || []), ...(S.blank || onBlank() ? [''] : [])]; if (e.key === 'Tab' && l.length > 1) { e.preventDefault(); const n = l[(l.indexOf(S.going || (onBlank() ? '' : S.root)) + (e.shiftKey ? -1 : 1) + l.length) % l.length]; return n ? A.gotab(n) : newTab(); } if (e.key.toLowerCase() === 'w' && !e.shiftKey) { e.preventDefault(); return A.closetab(onBlank() ? '' : S.root); } }
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && S.page === 'repo' && !D) return A.commit();
  if (e.key === 'Enter' && e.target.matches('.bottom [data-in=msg]')) return A.commit();
  if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(e.key) && !D && !m && e.target.matches && e.target.matches('.row, .plain button')) { e.preventDefault(); const inG = e.target.matches('.row'), list = inG ? S.graph.list : S.sel.startsWith('stash:') ? S.snap.stashes.map(x => ({ id: 'stash:' + x.id })) : S.snap.commits, jump = Math.max(1, Math.floor((inG ? $('#glist') : e.target.parentElement).clientHeight / (inG ? rowH() : 56)) - 1), i = Math.max(0, Math.min(list.length - 1, { Home: 0, End: list.length - 1 }[e.key] ?? list.findIndex(c => c.id === S.sel) + { ArrowUp: -1, ArrowDown: 1, PageUp: -jump, PageDown: jump }[e.key])); if (!list[i]) return; if (inG) { const b = $('#glist'), y = i * rowH(); if (y < b.scrollTop) b.scrollTop = y; else if (y + rowH() * 2 > b.scrollTop + b.clientHeight) b.scrollTop = y + rowH() * 2 - b.clientHeight; } select(list[i].id); const n = document.querySelector(`${inG ? '.row' : '.plain button'}[data-v="${list[i].id}"]`); if (n) n.focus({ preventScroll: inG }); }
});
window.grim.on((name, data) => {
  if (name === 'changed') return refresh(); if (name === 'update') { S.update = data; if (S.set.layout) render(); return; } if (name === 'toast') return toast(plain(data));
  if (name === 'progress') { if (S.sync) { S.sync.p = data; if (S.page === 'repo') { const s = $('[data-key=sync] small'), b = $('.pbar'); if (s) s.textContent = syncState().sub; if (b) b.style.width = data.percent + '%'; if (!b) render(); } } const c = $('#cp'); if (c) { c.textContent = plain('{p}: {d} of {n}', { p: data.phase, d: data.done.toLocaleString('en'), n: data.total.toLocaleString('en') }); $('#cb').style.width = Math.max(3, data.percent) + '%'; } return; }
  if (name === 'menu' && $('.menu')) closeMenu();
  if (name !== 'menu' || D || !S.set.layout || S.page === 'nogit') return;
  if (['clone', 'open', 'create', 'newtab', 'larger', 'smaller', 'normaltext', 'shortcuts', 'about'].includes(data)) return A[data](); if (data === 'settings') return openPage('settings'); if (!S.root || !S.snap || onBlank()) return toast(plain('Open a repository first')); if (data === 'activity') return openPage('activity'); if (S.page !== 'repo') S.page = 'repo';
  if (['changes', 'history', 'stashes'].includes(data)) return A.tab(data); if (data === 'graph') return A.gtoggle(); if (data === 'layout') return A.layout(''); render(); A[data]('');
});
setInterval(() => { if (S.page === 'repo' && !D && !S.sync) { const s = $('[data-key=sync] small'); if (s) s.textContent = syncState().sub; } }, 30000);

async function boot() {
  const i = await app('init'); S.set = i.settings; S.git = i.git; S.platform = i.platform; S.version = i.version; document.documentElement.dataset.theme = i.settings.theme;
  document.documentElement.style.setProperty(i.platform === 'darwin' ? '--left' : '--right', i.platform === 'darwin' ? '84px' : '150px'); if (S.set.layout) $('#float').innerHTML = '';
  if (!i.git) { S.page = 'nogit'; return render(); }
  app('menus').then(m => { S.menus = m; }); S.page = 'start'; [S.recent, S.repos] = await Promise.all([app('recents'), app('repos')]); const last = S.recent.find(r => !r.missing); if (last && S.set.layout) { try { await openRepo(await app('open', last.path)); return; } catch { /* fall back to the start page */ } }
  render(); if (!S.set.layout) $('#float').innerHTML = welcome();
}
boot().catch(e => toast(e.message));
