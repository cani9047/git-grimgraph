'use strict';
// The Git engine. It only ever runs the git program that is installed on this computer,
// never through a shell. A force push only happens when the user asks for one after a rebase,
// and only while the remote still holds exactly the commits that were rebased.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

class GitError extends Error {
  constructor(message, kind, detail) { super(message); this.kind = kind; this.detail = detail || ''; }
}
const fail = (kind, message, detail) => { throw new GitError(message, kind, detail); };

function classify(err) {
  if (/\[rejected\]|non-fast-forward|fetch first/i.test(err)) return 'rejected';
  if (/authentication failed|could not read (username|password)|permission (to .* )?denied|returned error: 40[13]|terminal prompts disabled|repository not found/i.test(err)) return 'auth';
  if (/could not resolve host|unable to connect|connection (timed out|refused|reset)|network is unreachable/i.test(err)) return 'network';
  if (/would be overwritten|please commit your changes or stash|not uptodate|cannot rebase: you have|contains uncommitted/i.test(err)) return 'dirty';
  if (/CONFLICT|unmerged|could not apply|needs merge/i.test(err)) return 'conflict';
  return 'git';
}

function run(git, cwd, args, o = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(git, ['--literal-pathspecs', '-c', 'core.quotepath=false', '-c', 'color.ui=false', '-c', 'core.fsmonitor=false', ...args], {
      cwd, windowsHide: true,
      env: { ...process.env, LC_ALL: 'C', LANGUAGE: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', ...o.env },
    });
    const out = [], err = [];
    p.stdout.on('data', d => out.push(d));
    p.stderr.on('data', d => {
      err.push(d);
      if (o.onProgress) {
        const m = [...d.toString().matchAll(/([A-Za-z][\w ]+):\s+(\d+)% \((\d+)\/(\d+)\)/g)].pop();
        if (m) o.onProgress({ phase: m[1].trim(), percent: +m[2], done: +m[3], total: +m[4] });
      }
    });
    if (o.onSpawn) o.onSpawn(p);
    p.on('error', e => reject(new GitError(e.code === 'ENOENT' ? 'Git was not found' : e.message, e.code === 'ENOENT' ? 'nogit' : 'git')));
    p.on('close', (code, signal) => {
      const r = { code, out: Buffer.concat(out).toString(o.encoding || 'utf8'), err: Buffer.concat(err).toString('utf8') };
      if (signal || p.killed) return reject(new GitError('Canceled', 'canceled'));
      if ((o.ok || [0]).includes(code)) return resolve(r);
      const text = (r.err + '\n' + (o.encoding ? '' : r.out)).trim().replace(/^hint:.*\n?/gm, '');
      const line = text.split(/\r?\n/).find(l => /^(fatal|error|CONFLICT)/.test(l)) || text.split(/\r?\n/)[0] || `git ${args[0]} failed`;
      reject(new GitError(line.replace(/^(fatal|error): /, ''), classify(text), text.slice(0, 4000)));
    });
    p.stdin.on('error', () => {});
    p.stdin.end(o.input === undefined ? '' : o.input);
  });
}

const nul = s => { const a = s.split('\0'); if (a[a.length - 1] === '') a.pop(); return a; };
const chunk = (a, n) => { const r = []; for (let i = 0; i + n <= a.length; i += n) r.push(a.slice(i, i + n)); return r; };
const LOG = '--format=tformat:%H%x00%P%x00%an%x00%ae%x00%at%x00%s';
const toCommits = s => chunk(s.split('\0'), 6).map(([id, p, who, mail, t, msg]) => ({ id, parents: p ? p.split(' ') : [], who, mail, time: +t, msg }));

function parseDiff(text) {
  const hunks = []; let h = null, a = 0, b = 0;
  const binary = /^(Binary files .* differ|GIT binary patch)$/m.test(text.slice(0, 4000)) && !/^@@ /m.test(text);
  const rows = text.split('\n'); if (rows[rows.length - 1] === '') rows.pop();
  for (const l of rows) {
    const m = !h || !h.left ? /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(l) : null;
    if (m) {
      a = +m[1]; b = +m[3];
      h = { oldStart: a, oldCount: m[2] === undefined ? 1 : +m[2], newStart: b, title: m[5], lines: [] };
      h.left = h.oldCount + (m[4] === undefined ? 1 : +m[4]);
      hunks.push(h);
    } else if (h) {
      const t = l[0];
      if (t === '\\') { h.lines[h.lines.length - 1].nonl = true; continue; }
      if (!h.left) continue;
      if (t === '+') { h.lines.push({ t, new: b++, s: l.slice(1) }); h.left--; }
      else if (t === '-') { h.lines.push({ t, old: a++, s: l.slice(1) }); h.left--; }
      else { h.lines.push({ t: ' ', old: a++, new: b++, s: l.slice(1) }); h.left -= 2; }
    }
  }
  hunks.forEach(x => delete x.left);
  return { hunks, binary };
}
const keyOf = l => (l.t === '+' ? 'a' + l.new : 'd' + l.old);
const changed = d => d.hunks.flatMap(h => h.lines).filter(l => l.t !== ' ');
const MAX_LINES = 4000;
function trim(d) {
  let n = 0; const hunks = [];
  for (const h of d.hunks) { if (n >= MAX_LINES) break; const lines = h.lines.slice(0, MAX_LINES - n).map(l => (l.s.length > 2000 ? { ...l, s: l.s.slice(0, 2000) + '…' } : l)); n += lines.length; hunks.push({ ...h, lines }); }
  return { ...d, hunks, truncated: d.hunks.reduce((s, h) => s + h.lines.length, 0) > n };
}
const digest = b => require('crypto').createHash('sha256').update(b).digest('hex');
const DAY = 86400;
const shq = s => "'" + s.replace(/\\/g, '/').replace(/'/g, `'\\''`) + "'";

class Repo {
  constructor(root, git = 'git') { this.root = root; this.git = git; this.queue = Promise.resolve(); this.net = null; }
  static async version(git = 'git') { return (await run(git, undefined, ['--version'])).out.trim().replace(/^git version /, ''); }
  static async open(dir, git = 'git') {
    if (!fs.existsSync(dir)) fail('missing', 'That folder no longer exists');
    let r;
    try { r = await run(git, dir, ['rev-parse', '--show-toplevel', '--absolute-git-dir']); }
    catch (e) { if (/not a git repository|must be run in a work tree/i.test(e.detail)) fail('notrepo', 'That folder is not a Git repository'); throw e; }
    const [top, gitDir] = r.out.trim().split(/\r?\n/);
    const repo = new Repo(path.normalize(top), git); repo.gitDir = path.normalize(gitDir); repo.dir = path.join(repo.gitDir, 'grimgraph');
    await repo.expireBackups();
    return repo;
  }
  static async init(dir, git = 'git') { await run(git, dir, ['init', '-b', 'main']); return Repo.open(dir, git); }
  static async clone(url, dest, o = {}, git = 'git') {
    if (!url || url.startsWith('-')) fail('input', 'Enter a repository URL');
    if (fs.existsSync(dest) && fs.readdirSync(dest).length) fail('input', 'That folder already exists and is not empty');
    await run(git, path.dirname(dest), ['clone', '--progress', '--', url, dest], o);
    return Repo.open(dest, git);
  }

  g(args, o) { return run(this.git, this.root, args, o); }
  async out(args, o) { return (await this.g(args, o)).out.trim(); }
  async ref(name) { return (await this.g(['rev-parse', '--verify', '--quiet', '--end-of-options', name + '^{commit}'], { ok: [0, 1, 128] })).out.trim() || null; }
  // One change at a time, so two quick clicks can never overlap.
  lock(fn) { this.writes = (this.writes || 0) + 1; const p = this.queue.then(fn, fn); this.queue = p.catch(() => {}); return p; }
  async empty() { return this._empty || (this._empty = await this.out(['hash-object', '-t', 'tree', '-w', '--stdin'], { input: '' })); }
  async base() { return (await this.ref('HEAD')) || this.empty(); }
  has(p) { return fs.existsSync(path.join(this.gitDir, p)); }
  read(p) { try { return fs.readFileSync(path.join(this.gitDir, p), 'utf8').trim(); } catch { return ''; } }

  // ---------- reading ----------
  async status() {
    const t = nul((await this.g(['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'])).out);
    const s = { branch: null, oid: null, upstream: null, ahead: 0, behind: 0, tracked: false, files: [] };
    for (let i = 0; i < t.length; i++) {
      const l = t[i];
      if (l.startsWith('# branch.oid ')) s.oid = l.slice(13) === '(initial)' ? null : l.slice(13);
      else if (l.startsWith('# branch.head ')) s.branch = l.slice(14) === '(detached)' ? null : l.slice(14);
      else if (l.startsWith('# branch.upstream ')) s.upstream = l.slice(18);
      else if (l.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(l); s.ahead = +m[1]; s.behind = +m[2]; s.tracked = true; }
      else if (l[0] === '?') s.files.push({ path: l.slice(2), s: 'A', untracked: true, staged: false, unstaged: true });
      else if (l[0] === '1' || l[0] === '2' || l[0] === 'u') {
        const n = l[0] === '1' ? 8 : l[0] === '2' ? 9 : 10, f = l.split(' '), xy = f[1], p = f.slice(n).join(' ');
        const e = { path: p, staged: xy[0] !== '.', unstaged: xy[1] !== '.' };
        if (l[0] === '2') e.orig = t[++i];
        if (l[0] === 'u') { e.conflict = xy; e.staged = false; }
        e.s = e.conflict ? 'U' : e.orig ? 'R' : xy[0] === 'A' ? 'A' : xy.includes('D') ? 'D' : 'M';
        s.files.push(e);
      }
    }
    return s;
  }
  async log(limit = 400) {
    const head = await this.ref('HEAD');
    return toCommits((await this.g(['log', '-z', '--date-order', '-n', String(limit), LOG, '--branches', '--remotes', '--tags', ...(head ? ['HEAD'] : []), '--'])).out);
  }
  async refs() {
    const r = await this.g(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(*objectname)%00%(committerdate:unix)%00%(symref)', 'refs/heads', 'refs/remotes', 'refs/tags']);
    return r.out.split('\n').filter(Boolean).map(l => l.split('\0')).filter(x => !x[4]).map(([full, id, peeled, t]) => {
      const m = /^refs\/(heads|remotes|tags)\/(.+)$/.exec(full);
      return { type: { heads: 'branch', remotes: 'remote', tags: 'tag' }[m[1]], name: m[2], id: peeled || id, time: +t || 0 };
    });
  }
  // The branch everyone builds on, and the ones used lately on this computer (newest first).
  async usual() {
    const [d, log] = await Promise.all([this.g(['for-each-ref', '--format=%(symref)', 'refs/remotes'], {}), this.g(['log', '-g', '-n', '400', '--format=%gs', 'HEAD', '--'], { ok: [0, 128] })]);
    const recent = []; for (const l of log.out.split('\n')) { const m = /^checkout: moving from (\S+) to (\S+)$/.exec(l); if (m) for (const b of [m[2], m[1]]) if (!recent.includes(b)) recent.push(b); }
    return { main: (/^refs\/remotes\/[^/]+\/(.+)$/m.exec(d.out) || [])[1] || '', recent };
  }
  async stashes() {
    if (!(await this.ref('refs/stash'))) return [];
    const r = await this.g(['stash', 'list', '-z', '--format=tformat:%H%x00%at%x00%gs']);
    return chunk(r.out.split('\0'), 3).map(([id, t, s]) => {
      const m = /^(?:WIP on|On) (.+?): (.*)$/.exec(s) || [0, '', s];
      return { id, time: +t, branch: m[1], name: s.startsWith('WIP') ? 'Work in progress' : m[2], raw: s };
    });
  }
  op() {
    if (this.has('rebase-merge') || this.has('rebase-apply')) {
      const m = this.has('rebase-merge');
      return { type: 'rebase', step: +this.read(m ? 'rebase-merge/msgnum' : 'rebase-apply/next') || 1, total: +this.read(m ? 'rebase-merge/end' : 'rebase-apply/last') || 1, branch: this.read(m ? 'rebase-merge/head-name' : 'rebase-apply/head-name').replace('refs/heads/', ''), commit: this.read('rebase-merge/stopped-sha'), onto: this.read(m ? 'rebase-merge/onto' : 'rebase-apply/onto') };
    }
    if (this.has('MERGE_HEAD')) return { type: 'merge', commit: this.read('MERGE_HEAD').split('\n')[0] };
    if (this.has('CHERRY_PICK_HEAD')) return { type: 'cherry-pick', commit: this.read('CHERRY_PICK_HEAD') };
    if (this.has('REVERT_HEAD')) return { type: 'revert', commit: this.read('REVERT_HEAD') };
    return null;
  }
  // Never shows a repository halfway through a change: it waits for the change, and reads again if a new one started meanwhile.
  async snapshot(limit) {
    for (let i = 0; ; i++) { let q; do { q = this.queue; await q; } while (q !== this.queue); const n = this.writes, s = await this.look(limit); if (n === this.writes || i > 4) return s; }
  }
  async look(limit) {
    const [status, commits, refs, stashes, remotes, unpushed, usual] = await Promise.all([
      this.status(), this.log(limit), this.refs(), this.stashes(), this.remotes(),
      this.g(['rev-list', '-n', '5000', '--branches', '--not', '--remotes']).then(r => r.out.split('\n').filter(Boolean)), this.usual(),
    ]);
    const op = this.op(), rewritten = !op && status.branch && status.ahead && status.behind ? !!(await this.rewritten(status).catch(() => null)) : false;
    if (op && op.commit) { const c = await this.commits([op.commit]).catch(() => []); op.subject = c[0] ? c[0].msg : ''; const r = refs.find(x => x.id === op.commit && x.type !== 'tag'); op.name = r ? r.name : op.commit.slice(0, 7); }
    if (op && op.onto) { const r = refs.find(x => x.id === op.onto && x.type !== 'tag'); op.ontoName = r ? r.name : op.onto.slice(0, 7); }
    let fetched = 0; try { fetched = fs.statSync(path.join(this.gitDir, 'FETCH_HEAD')).mtimeMs; } catch { /* never fetched */ }
    return { root: this.root, name: path.basename(this.root), status, commits, refs, stashes, remotes: remotes.map(r => r.name), web: webOf(remotes), unpushed, usual, rewritten, op, fetched, more: commits.length >= limit };
  }
  async commits(ids) { return ids.length ? toCommits((await this.g(['log', '-z', '--no-walk=unsorted', LOG, ...ids, '--'])).out) : []; }
  nameStatus(out) {
    const t = nul(out), files = [];
    for (let i = 0; i < t.length;) { const s = t[i++][0]; if (s === 'R' || s === 'C') { files.push({ s: 'R', orig: t[i], path: t[i + 1] }); i += 2; } else files.push({ s: s === 'T' ? 'M' : s, path: t[i++] }); }
    return files;
  }
  async details(id) {
    const names = from => this.g(['diff', '--no-ext-diff', '--name-status', '-M', '-z', from, id, '--'], { ok: [0, 128] });
    const [[c], body, r] = await Promise.all([this.commits([id]), this.out(['log', '-1', '--format=%b', id, '--']), names(id + '^1')]);
    if (c.parents[0] && r.code) fail('git', 'Git could not read this commit');
    return { ...c, body, files: this.nameStatus((c.parents[0] ? r : await names(await this.empty())).out) };
  }
  async diffRange(from, to, f, ws) {
    return trim(parseDiff((await this.g(['diff', '--no-ext-diff', '--no-textconv', '-M', ...(ws ? ['-w'] : []), from, to, '--', ...(f.orig ? [f.orig] : []), f.path])).out));
  }
  async commitDiff(id, f, ws) { const parent = (await this.ref(id + '^1')) || (await this.empty()); return this.diffRange(parent, id, f, ws); }
  async stashDetails(id) {
    const [c] = await this.commits([id]);
    const files = this.nameStatus((await this.g(['diff', '--no-ext-diff', '--name-status', '-z', c.parents[0], id, '--'])).out);
    if (c.parents[2]) files.push(...this.nameStatus((await this.g(['diff', '--no-ext-diff', '--name-status', '-z', await this.empty(), c.parents[2], '--'])).out).map(f => ({ ...f, extra: true })));
    return files;
  }
  async stashDiff(id, f, ws) { const [c] = await this.commits([id]); return f.extra ? this.diffRange(await this.empty(), c.parents[2], f, ws) : this.diffRange(c.parents[0], id, f, ws); }

  // ---------- working files ----------
  async rawDiff(args, f, enc) { return parseDiff((await this.g(['diff', '--no-ext-diff', '--no-textconv', '-M', ...args, '--', ...(f.orig ? [f.orig] : []), f.path], { encoding: enc })).out); }
  async file(p) { return (await this.status()).files.find(f => f.path === p) || null; }
  inside(p) { const full = path.resolve(this.root, p); if (full !== this.root && !full.startsWith(this.root + path.sep)) fail('input', 'That file is outside the repository'); return full; }
  // The diff from the last commit to the file on disk. `on` lists the lines that are staged.
  async workDiff(p, ws) {
    const f = await this.file(p); if (!f) return { gone: true, hunks: [] };
    if (f.untracked) {
      const full = this.inside(p), st = fs.lstatSync(full);
      if (!st.isFile()) return { hunks: [], binary: true };
      if (st.size > 5e6) return { hunks: [], large: true };
      const buf = fs.readFileSync(full);
      if (buf.includes(0)) return { hunks: [], binary: true };
      const rows = buf.toString('utf8').split(/\r?\n/); if (rows[rows.length - 1] === '') rows.pop();
      return trim({ hunks: rows.length ? [{ oldStart: 0, newStart: 1, title: 'New file', lines: rows.map((s, i) => ({ t: '+', new: i + 1, s })) }] : [], on: [], pick: false });
    }
    const base = await this.base();
    if (ws && !f.conflict) { const d = await this.rawDiff([base, '-w'], f); return trim({ ...d, on: [], pick: false, ws: true }); }
    const [all, sel] = await Promise.all([this.rawDiff([base], f), this.selection(base, f)]);
    return trim({ ...all, on: sel.on, count: sel.total, pick: !f.orig && !f.conflict && f.s !== 'D' && !all.binary });
  }
  async selection(base, f) {
    const [all, idx, rest] = await Promise.all([this.rawDiff([base, '-U0'], f, 'latin1'), this.rawDiff(['--cached', base, '-U0'], f, 'latin1'), this.rawDiff(['-U0'], f, 'latin1')]);
    const gone = new Set(changed(idx).filter(l => l.t === '-').map(l => l.old)), pending = new Set(changed(rest).filter(l => l.t === '+').map(l => l.new));
    const rows = changed(all);
    return { all, total: rows.length, on: rows.filter(l => (l.t === '-' ? gone.has(l.old) : !pending.has(l.new))).map(keyOf) };
  }
  stagePaths(files) { return files.flatMap(f => (f.orig ? [f.orig, f.path] : [f.path])); }
  async pickFiles(paths) { const all = (await this.status()).files, want = new Set(paths); return all.filter(f => want.has(f.path)); }
  stage(paths) { return this.lock(async () => { const f = await this.pickFiles(paths); await this.addAll(f); }); }
  // Only what still differs from the index: Git refuses paths that are already staged as deleted.
  addAll(files) { return this.paths(['add', '-A'], files.filter(f => f.unstaged || f.conflict).flatMap(f => (f.orig && !f.staged ? [f.orig, f.path] : [f.path]))); }
  unstage(paths) { return this.lock(async () => { const f = await this.pickFiles(paths); if (f.length) await this.unstageRaw(this.stagePaths(f)); }); }
  async unstageRaw(paths, env) {
    if (await this.ref('HEAD')) await this.paths(['reset', '-q', 'HEAD'], paths, env);
    else await this.paths(['rm', '--cached', '-r', '-q', '--ignore-unmatch'], paths, env);
  }
  // Long file lists go in batches so Windows never hits its command line limit.
  async paths(args, list, env) {
    let batch = [], n = 0;
    const flush = async () => { if (batch.length) await this.g([...args, '--', ...batch], { env }); batch = []; n = 0; };
    for (const p of list) { if (n + p.length > 6000) await flush(); batch.push(p); n += p.length + 3; }
    await flush();
  }
  pickLines(p, keys, on) { return this.lock(() => this.pickNow(p, keys, on)); }
  async pickNow(p, keys, on) {
      const f = await this.file(p); if (!f || f.untracked || f.orig || f.s === 'D' || f.conflict) fail('input', 'Lines can’t be picked in this file');
      const base = await this.base(), { all, on: cur } = await this.selection(base, f);
      const sel = new Set(cur); keys.forEach(k => (on ? sel.add(k) : sel.delete(k)));
      const rows = changed(all), count = rows.filter(l => sel.has(keyOf(l))).length;
      if (!count) return this.unstageRaw([p]);
      if (count === rows.length) return this.paths(['add', '-A'], [p]);
      const old = await this.g(['ls-tree', '-z', base, '--', p]);
      const src = old.out ? (await this.g(['cat-file', 'blob', old.out.split(/[ \t]/)[2]], { encoding: 'latin1' })).out : '';
      const head = src.match(/[^\n]*\n|[^\n]+$/g) || [], out = []; let at = 0;
      for (const h of all.hunks) {
        const start = h.oldCount ? h.oldStart - 1 : h.oldStart;
        while (at < start) out.push(head[at++]);
        for (const l of h.lines) if (l.t === '-') { if (!sel.has(keyOf(l))) out.push(head[at]); at++; }
        for (const l of h.lines) if (l.t === '+' && sel.has(keyOf(l))) out.push(l.s + (l.nonl ? '' : '\n'));
      }
      while (at < head.length) out.push(head[at++]);
      const text = out.map((l, i) => (i < out.length - 1 && !l.endsWith('\n') ? l + '\n' : l)).join('');
      const id = await this.out(['hash-object', '-w', '--stdin'], { input: Buffer.from(text, 'latin1') });
      const mode = (await this.out(['ls-files', '-s', '--', p])).split(' ')[0] || old.out.split(' ')[0] || '100644';
      await this.g(['update-index', '--add', '--cacheinfo', `${mode},${id},${p}`]);
  }
  // Puts chosen lines of a file on disk back to the last commit. Everything else in the file stays byte for byte.
  discardLines(p, keys) {
    return this.lock(async () => {
      const f = await this.file(p); if (!f || f.untracked || f.orig || f.s === 'D' || f.conflict) fail('input', 'Lines can’t be discarded in this file');
      const full = this.inside(p), raw = fs.readFileSync(full), { all, on } = await this.selection(await this.base(), f), want = new Set(keys), n = changed(all).filter(l => want.has(keyOf(l))).length; if (!n) fail('input', 'Those lines have changed. Try again.');
      const now = raw.toString('latin1').match(/[^\n]*\n|[^\n]+$/g) || [], crlf = now.some(l => l.endsWith('\r\n')), bare = l => l.replace(/\r?\n?$/, ''), out = []; let at = 0;
      for (const h of all.hunks) {
        const plus = h.lines.filter(l => l.t === '+'), start = plus.length ? plus[0].new - 1 : h.newStart; while (at < start) out.push(now[at++]);
        for (const l of h.lines) if (l.t === '-' && want.has(keyOf(l))) out.push(bare(l.s) + (l.nonl ? '' : crlf || l.s.endsWith('\r') ? '\r\n' : '\n'));
        for (const l of plus) { if (now[at] === undefined || bare(now[at]) !== bare(l.s)) fail('input', 'Lines can’t be discarded in this file'); if (!want.has(keyOf(l))) out.push(now[at]); at++; }
      }
      while (at < now.length) out.push(now[at++]); const eol = crlf ? '\r\n' : '\n', next = Buffer.from(out.map((l, i) => (i < out.length - 1 && !l.endsWith('\n') ? l + eol : l)).join(''), 'latin1');
      const copy = await this.copyOf([f], 'Discarded lines'); await this.keep(copy); const staged = keys.filter(k => on.includes(k)); if (staged.length) await this.pickNow(p, staged, false);
      if (!fs.readFileSync(full).equals(raw)) fail('input', 'Those lines have changed. Try again.'); fs.writeFileSync(full, next);
      this.note({ type: 'discard', title: `Discarded ${n === 1 ? '1 line' : n + ' lines'} in ${p}`, undo: { kind: 'lines', copy, path: p, after: digest(next) } });
    });
  }
  // Who last changed each line. Without a commit, the file as it is on disk.
  async blame(p, id) {
    this.inside(p); const { out } = await this.g(['blame', '--porcelain', ...(id ? [id] : []), '--', p]), commits = {}, lines = []; if (out.includes('\0')) return { binary: true, lines, commits }; let c = null;
    for (const l of out.split('\n')) {
      const m = /^([0-9a-f]{40,64}) \d+ \d+/.exec(l); if (l[0] === '\t') { if (lines.length < 6000) lines.push({ id: c.id, s: l.slice(1, 2001) }); else { return { lines, commits, truncated: true }; } } else if (m) c = commits[m[1]] || (commits[m[1]] = { id: m[1], none: /^0+$/.test(m[1]) });
      else if (l.startsWith('author ')) c.who = l.slice(7); else if (l.startsWith('author-time ')) c.time = +l.slice(12); else if (l.startsWith('summary ')) c.msg = l.slice(8);
    }
    return { lines, commits };
  }

  // ---------- activity and undo ----------
  journal() { try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'activity.json'), 'utf8')); } catch { return []; } }
  save(name, data) { fs.mkdirSync(this.dir, { recursive: true }); const f = path.join(this.dir, name); fs.writeFileSync(f + '.tmp', JSON.stringify(data)); fs.renameSync(f + '.tmp', f); }
  note(e) { const j = this.journal(); j.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), time: Math.floor(Date.now() / 1000), ...e }); this.save('activity.json', j.slice(0, 200)); }
  // A copy of some files as they are now, stored as a commit on top of HEAD.
  async copyOf(files, message) {
    const env = { GIT_INDEX_FILE: path.join(this.dir, 'copy.index') }; fs.mkdirSync(this.dir, { recursive: true }); fs.rmSync(env.GIT_INDEX_FILE, { force: true });
    const head = await this.ref('HEAD'); if (!head) fail('input', 'Make a first commit before you do this');
    try {
      await this.g(['read-tree', head], { env });
      const inHead = new Set(nul((await this.g(['ls-tree', '-r', '-z', '--name-only', head])).out));
      const list = this.stagePaths(files).filter(p => inHead.has(p) || fs.existsSync(this.inside(p)));
      await this.paths(['add', '-A', '-f'], list, env);
      const tree = await this.out(['write-tree'], { env });
      const idx = await this.out(['commit-tree', head + '^{tree}', '-p', head], { input: 'index on ' + message });
      return await this.out(['commit-tree', tree, '-p', head, '-p', idx], { input: message });
    } finally { fs.rmSync(env.GIT_INDEX_FILE, { force: true }); }
  }
  async clean(files) {
    const paths = this.stagePaths(files), inHead = new Set(nul((await this.g(['ls-tree', '-r', '-z', '--name-only', 'HEAD'])).out));
    const tracked = paths.filter(p => inHead.has(p)), added = paths.filter(p => !inHead.has(p));
    const staged = files.some(f => !f.untracked) ? added.filter(p => files.some(f => !f.untracked && f.path === p)) : [];
    if (staged.length) await this.unstageRaw(staged);
    if (tracked.length) await this.paths(['checkout', 'HEAD'], tracked);
    for (const p of added) {
      fs.rmSync(this.inside(p), { force: true });
      for (let d = path.dirname(this.inside(p)); d.length > this.root.length; d = path.dirname(d)) { try { fs.rmdirSync(d); } catch { break; } }
    }
  }
  keep(id) { return this.g(['update-ref', 'refs/grimgraph/keep/' + id, id]); }
  async expireBackups() {
    const old = Date.now() / 1000 - 30 * DAY, j = this.journal(), stay = j.filter(e => e.time > old);
    if (stay.length === j.length) return;
    const used = new Set(stay.map(e => e.undo && (e.undo.copy || e.undo.id)));
    for (const e of j) { const id = e.undo && (e.undo.copy || e.undo.id); if (id && !used.has(id)) await this.g(['update-ref', '-d', 'refs/grimgraph/keep/' + id], { ok: [0, 1, 128] }); }
    this.save('activity.json', stay);
  }
  discard(paths) {
    return this.lock(async () => {
      const files = await this.pickFiles(paths); if (!files.length) return;
      const copy = await this.copyOf(files, 'Discarded changes'); await this.keep(copy);
      this.note({ type: 'discard', title: files.length > 1 ? `Discarded changes in ${files.length} files` : `Discarded changes in ${files[0].path}`, undo: { kind: 'files', copy, paths: this.stagePaths(files) } });
      await this.clean(files);
    });
  }
  stash(paths, name) { return this.lock(() => this.stashNow(paths, name)); }
  async stashNow(paths, name, quiet) {
      const files = await this.pickFiles(paths); if (!files.length) fail('input', 'Choose at least one file');
      if (files.some(f => f.conflict)) fail('conflict', 'Resolve the conflicts first');
      const branch = (await this.status()).branch || 'detached', title = (name || 'Work in progress').replace(/\s+/g, ' ').trim(), msg = `On ${branch}: ${title}`;
      const id = await this.copyOf(files, msg);
      await this.g(['stash', 'store', '-m', msg, id]);
      await this.clean(files); await this.keep(id);
      if (!quiet) this.note({ type: 'stash', title: `Stashed ${files.length} ${files.length > 1 ? 'files' : 'file'} as “${title}”`, undo: { kind: 'stash', id } });
      return id;
  }
  // Sets uncommitted work aside during a rebase, and puts it back unless it would conflict.
  async park() { const f = (await this.status()).files.filter(x => !x.untracked); return f.length ? this.stashNow(f.map(x => x.path), 'Uncommitted work before the rebase', true) : null; }
  async unpark(id) {
    if (!id || !(await this.stashes()).some(s => s.id === id)) return;
    const [c] = await this.commits([id]), r = await this.mergeTree(['--merge-base=' + c.parents[0], await this.ref('HEAD'), id]).catch(() => null);
    if (r && !r.conflicts.length) await this.g(['stash', 'pop', await this.stashAt(id)]).catch(() => {});
  }
  async stashAt(id) { const i = (await this.stashes()).findIndex(s => s.id === id); if (i < 0) fail('missing', 'That stash no longer exists'); return `stash@{${i}}`; }
  restoreStash(id, keep) { return this.lock(async () => { const at = await this.stashAt(id); await this.g(['stash', keep ? 'apply' : 'pop', at]); }); }
  dropStash(id) {
    return this.lock(async () => {
      const at = await this.stashAt(id), s = (await this.stashes()).find(x => x.id === id); await this.keep(id);
      await this.g(['stash', 'drop', at]); this.note({ type: 'trash', title: `Deleted stash “${s.name}”`, undo: { kind: 'restash', id, message: s.raw } });
    });
  }
  async pushed(id) { return !!(await this.out(['for-each-ref', '--count=1', '--contains', id, 'refs/remotes'])); }
  async activity() {
    const [head, stashes, refs, branch] = await Promise.all([this.ref('HEAD'), this.stashes(), this.refs(), this.status().then(s => s.branch)]), out = [];
    for (const e of this.journal()) {
      const u = e.undo; let can = !!u && !e.undone, why = e.undone ? 'Undone' : '';
      if (can && u.kind === 'move') {
        if (!u.pull && await this.pushed(u.after).catch(() => false)) { can = false; why = 'Already pushed, so revert it instead'; }
        else if (branch !== u.branch) { can = false; why = `Switch to ${u.branch} to undo this`; }
        else if (head !== u.after) { can = false; why = 'Newer work sits on top of this'; }
      } else if (can && u.kind === 'stash' && !stashes.some(s => s.id === u.id)) { can = false; why = 'Already restored'; }
      else if (can && u.kind === 'branch' && refs.some(r => r.type === 'branch' && r.name === u.name)) { can = false; why = 'That branch exists again'; }
      else if (can && u.kind === 'tag' && refs.some(r => r.type === 'tag' && r.name === u.name)) { can = false; why = 'That tag exists again'; }
      out.push({ id: e.id, time: e.time, type: e.type, title: e.title, can, why, action: u && { files: 'Restore', lines: 'Restore', branch: 'Restore branch', tag: 'Restore tag', restash: 'Restore stash' }[u.kind] || 'Undo' });
    }
    return out;
  }
  undo(id) {
    return this.lock(async () => {
      const j = this.journal(), e = j.find(x => x.id === id), state = (await this.activity()).find(x => x.id === id);
      if (!e || !state.can) fail('input', state ? state.why : 'That can’t be undone');
      if (this.op()) fail('busy', 'Finish or cancel what is in progress first');
      const u = e.undo;
      if (u.kind === 'move') {
        if (e.type === 'commit' || u.soft) { if (u.before) await this.g(['reset', '--soft', u.before]); else await this.g(['update-ref', '-d', 'HEAD']); }
        else await this.g(['reset', '--keep', u.before]);
      } else if (u.kind === 'files') {
        const now = new Set((await this.status()).files.flatMap(f => this.stagePaths([f]))), busy = u.paths.find(p => now.has(p));
        if (busy) fail('dirty', `${busy} has newer changes. Commit or stash it first.`);
        const kept = new Set(nul((await this.g(['ls-tree', '-r', '-z', '--name-only', u.copy])).out));
        const back = u.paths.filter(p => kept.has(p)), gone = u.paths.filter(p => !kept.has(p));
        // Never write over a file Git does not know about, such as an ignored one.
        for (const p of back) if (fs.existsSync(this.inside(p)) && !(await this.out(['ls-files', '--', p]))) fail('dirty', `${p} already exists. Move it away first.`);
        await this.paths(['restore', '--source=' + u.copy, '--worktree'], back);
        gone.forEach(p => fs.rmSync(this.inside(p), { force: true }));
      } else if (u.kind === 'lines') {
        let now; try { now = digest(fs.readFileSync(this.inside(u.path))); } catch { /* deleted since */ } if (now !== u.after) fail('dirty', `${u.path} has newer changes. Commit or stash it first.`);
        await this.paths(['restore', '--source=' + u.copy, '--worktree'], [u.path]);
      } else if (u.kind === 'stash') await this.g(['stash', 'pop', await this.stashAt(u.id)]);
      else if (u.kind === 'restash') await this.g(['stash', 'store', '-m', u.message, u.id]);
      else if (u.kind === 'branch') await this.g(['branch', '--', u.name, u.tip]);
      else if (u.kind === 'tag') await this.g(['update-ref', 'refs/tags/' + u.name, u.id, '0'.repeat(u.id.length)]);
      e.undone = true; this.save('activity.json', j);
    });
  }
  async lost() {
    const tips = [], st = (await this.stashes()).map(s => s.id);
    for (const e of this.journal()) if (e.undo && e.undo.kind === 'branch' && await this.ref(e.undo.tip)) tips.push(e.undo.tip);
    const head = await this.ref('HEAD');
    const r = await this.g(['log', '-z', '-n', '200', LOG, '--reflog', ...tips, '--not', '--branches', '--remotes', '--tags', ...(head ? ['HEAD'] : []), ...st, '--']);
    return toCommits(r.out).filter(c => !/^(index on|untracked files on|WIP on|On \S+:) ?/.test(c.msg));
  }

  // ---------- commits ----------
  // Runs something that moves the branch, and remembers where it was.
  async move(type, title, fn, extra = {}) {
    const before = await this.ref('HEAD'), { branch } = await this.status();
    this.save('pending.json', { type, title, branch, before, ...extra });
    try { await fn(); } catch (e) { if (this.op()) fail('conflict', e.message, e.detail); fs.rmSync(path.join(this.dir, 'pending.json'), { force: true }); await this.unpark(extra.stash); throw e; }
    await this.settle();
  }
  async settle() {
    let p; try { p = JSON.parse(fs.readFileSync(path.join(this.dir, 'pending.json'), 'utf8')); } catch { return; }
    if (this.op()) return;
    fs.rmSync(path.join(this.dir, 'pending.json'), { force: true });
    const after = await this.ref('HEAD'); if (after === p.before) return this.unpark(p.stash);
    if (p.before) await this.keep(p.before);
    this.note({ type: p.type, title: p.title, undo: p.branch ? { kind: 'move', soft: p.soft, branch: p.branch, before: p.before, after, pull: p.pull, id: p.before } : null });
    await this.unpark(p.stash);
  }
  // Amending is only offered for a latest commit that nobody else can have yet.
  async mayAmend() {
    const id = await this.ref('HEAD'); if (!id) fail('input', 'There is no commit to amend'); if (this.op()) fail('busy', 'Finish or cancel what is in progress first'); if (await this.pushed(id)) fail('pushed', 'That commit is already pushed');
  }
  commit(subject, body, amend) {
    return this.lock(async () => {
      const msg = subject.trim(); if (!msg) fail('input', 'Write a commit message'); if (amend) await this.mayAmend();
      await this.move('commit', `${amend ? 'Amended' : 'Committed'} “${msg}”`, () => this.g(['commit', ...(amend ? ['--amend'] : []), '-F', '-'], { input: msg + (body && body.trim() ? '\n\n' + body.trim() : '') + '\n' }));
    });
  }
  // Commits exactly these files: `whole` as they are on disk, `part` as their lines were picked.
  commitFiles(subject, body, whole, part = [], amend = false) {
    return this.lock(async () => {
      const msg = subject.trim(); if (!msg) fail('input', 'Write a commit message'); if (amend) await this.mayAmend();
      const all = (await this.status()).files, w = new Set(whole), p = new Set(part), take = all.filter(f => w.has(f.path)), rest = all.filter(f => f.staged && !w.has(f.path) && !p.has(f.path));
      if (!take.length && !all.some(f => p.has(f.path))) fail('input', 'Choose at least one file');
      if (all.some(f => f.conflict)) fail('conflict', 'Resolve the conflicts first');
      if (rest.length) await this.unstageRaw(this.stagePaths(rest));
      await this.addAll(take);
      try { await this.move('commit', `${amend ? 'Amended' : 'Committed'} “${msg}”`, () => this.g(['commit', ...(amend ? ['--amend'] : []), '-F', '-'], { input: msg + (body && body.trim() ? '\n\n' + body.trim() : '') + '\n' })); }
      catch (e) { const mine = take.filter(f => !f.staged); if (mine.length) await this.unstageRaw(this.stagePaths(mine)); throw e; }
    });
  }
  undoCommit(id) {
    return this.lock(async () => {
      if (await this.ref('HEAD') !== id) fail('input', 'Only the latest commit can be undone. Use Rebase for older ones.');
      if (this.op()) fail('busy', 'Finish or cancel what is in progress first');
      if (await this.pushed(id)) fail('pushed', 'That commit is already pushed. Revert it instead.');
      const [c] = await this.commits([id]); if (c.parents.length > 1) { await this.g(['reset', '--keep', c.parents[0]]); return null; }
      await this.keep(id);
      const body = await this.out(['log', '-1', '--format=%b', id, '--']);
      if (c.parents[0]) await this.g(['reset', '--soft', c.parents[0]]); else await this.g(['update-ref', '-d', 'HEAD']);
      const j = this.journal(), e = j.find(x => x.undo && x.undo.after === id && !x.undone); if (e) { e.undone = true; this.save('activity.json', j); }
      return { msg: c.msg, body };
    });
  }

  // Changes only the message. Files and staged work stay as they are.
  reword(id, msg) {
    return this.lock(async () => {
      if (!msg.trim()) fail('input', 'Write a commit message');
      if (await this.ref('HEAD') !== id) fail('input', 'Use Rebase to edit an older message');
      if (await this.pushed(id)) fail('pushed', 'That commit is already pushed');
      if (this.op()) fail('busy', 'Finish or cancel what is in progress first');
      await this.move('commit-pick', `Edited the message of “${msg.trim().split('\n')[0]}”`, () => this.g(['commit', '--amend', '--only', '--allow-empty', '-F', '-'], { input: msg.trim() + '\n' }));
    });
  }

  // Moves the branch back to an older commit. Newer work stays as uncommitted files, or is put aside where Activity can restore it.
  resetTo(id, keep) {
    return this.lock(async () => {
      if (this.op()) fail('busy', 'Finish or cancel what is in progress first'); const s = await this.status(); if (!s.branch) fail('input', 'Switch to a branch first');
      const [c] = await this.commits([id]), title = `Moved ${s.branch} back to “${c.msg}”`;
      if (keep) return this.move('reset', title, () => this.g(['reset', '--soft', id]), { pull: true, soft: true });
      const files = s.files.filter(f => !f.untracked);
      if (files.length) { const copy = await this.copyOf(files, 'Discarded changes'); await this.keep(copy); this.note({ type: 'discard', title: `Discarded changes in ${files.length === 1 ? files[0].path : files.length + ' files'}`, undo: { kind: 'files', copy, paths: this.stagePaths(files) } }); await this.clean(files); }
      await this.move('reset', title, () => this.g(['reset', '--keep', id]), { pull: true });
    });
  }
  // Newest first, following the file when it was renamed.
  async fileLog(p) { this.inside(p); return toCommits((await this.g(['--literal-pathspecs', 'log', '-z', '-n', '300', LOG, '--follow', '--', p])).out); }
  // Adds patterns to .gitignore: exactly this file, or everything with the same ending.
  ignore(paths, byEnding) {
    return this.lock(async () => {
      const safe = p => p.replace(/[\\*?[\]]/g, '\\$&').replace(/ $/, '\\ '), list = [...new Set(paths.map(p => (byEnding ? '*' + safe(path.extname(p)) : '/' + safe(p))))].filter(x => x.length > 1), file = path.join(this.root, '.gitignore');
      let old = ''; try { old = fs.readFileSync(file, 'utf8'); } catch { /* there is none yet */ } const nl = old.includes('\r\n') ? '\r\n' : '\n', have = new Set(old.split(/\r?\n/)), add = list.filter(x => !have.has(x));
      if (add.length) fs.writeFileSync(file, old + (old && !old.endsWith('\n') ? nl : '') + add.join(nl) + nl);
    });
  }

  // ---------- tags ----------
  createTag(name, id, message) {
    return this.lock(async () => {
      if (!name || name.startsWith('-') || (await this.g(['check-ref-format', 'refs/tags/' + name], { ok: [0, 1, 128] })).code) fail('input', 'That tag name can’t be used'); if (await this.ref('refs/tags/' + name)) fail('input', `A tag named ${name} already exists`);
      await this.g(message && message.trim() ? ['tag', '-a', '-F', '-', '--', name, id] : ['tag', '--no-sign', '--', name, id], message && message.trim() ? { input: message.trim() + '\n' } : {});
    });
  }
  deleteTag(name) {
    return this.lock(async () => {
      const id = await this.out(['for-each-ref', '--format=%(objectname)', 'refs/tags/' + name]); if (!id || id.includes('\n')) fail('missing', 'That tag no longer exists');
      await this.keep(id); await this.g(['tag', '-d', '--', name]); this.note({ type: 'tag', title: `Deleted tag ${name}`, undo: { kind: 'tag', name, id } });
    });
  }
  async pushTag(name, o) { const r = await this.remoteName(); if (!r) fail('noremote', 'This repository has no remote'); await this.online(['push', '--progress', r, `refs/tags/${name}:refs/tags/${name}`], o); this.note({ type: 'push', title: `Pushed tag ${name} to ${r}`, undo: null }); }

  // ---------- branches ----------
  renameBranch(name, to) {
    return this.lock(async () => {
      await this.checkName(to); if (name === to) return; if (name.toLowerCase() !== to.toLowerCase() && await this.ref('refs/heads/' + to)) fail('input', `A branch named ${to} already exists`);
      await this.g(['branch', name.toLowerCase() === to.toLowerCase() ? '-M' : '-m', '--', name, to]); this.note({ type: 'branch', title: `Renamed ${name} to ${to}`, undo: null });
    });
  }
  // Removes the branch from the server. The commits stay on this computer for 30 days.
  async deleteRemote(full, o) {
    const r = (await this.remotes()).map(x => x.name).filter(x => full.startsWith(x + '/')).sort((a, b) => b.length - a.length)[0], tip = await this.ref('refs/remotes/' + full); if (!r || !tip) fail('missing', 'That branch no longer exists');
    const name = full.slice(r.length + 1); await this.keep(tip); await this.online(['push', '--progress', r, '--delete', 'refs/heads/' + name], o);
    this.note({ type: 'branch', title: `Deleted ${full} from the remote`, undo: { kind: 'branch', name, tip, id: tip } });
  }
  async checkName(name) { if (!name || (await this.g(['check-ref-format', '--branch', name], { ok: [0, 1, 128] })).code) fail('input', 'That branch name can’t be used'); }
  createBranch(name, from, go = true) {
    return this.lock(async () => {
      await this.checkName(name);
      if (await this.ref('refs/heads/' + name)) fail('input', `A branch named ${name} already exists`);
      if (!(await this.ref('HEAD'))) return this.g(['symbolic-ref', 'HEAD', 'refs/heads/' + name]);
      await this.g(go ? ['switch', '--no-track', '-c', name, from || 'HEAD'] : ['branch', '--no-track', '--', name, from || 'HEAD']);
    });
  }
  switchTo(name, remote) {
    return this.lock(async () => {
      if (this.op()) fail('busy', 'Finish or cancel what is in progress first');
      if (!remote) return this.g(['switch', '--no-guess', name]);
      const local = name.slice(name.indexOf('/') + 1);
      if (await this.ref('refs/heads/' + local)) return this.g(['switch', '--no-guess', local]);
      await this.g(['switch', '-c', local, '--track', 'refs/remotes/' + name]);
    });
  }
  checkout(id) { return this.lock(() => this.g(['switch', '--detach', id])); }
  deleteBranch(name) {
    return this.lock(async () => {
      const tip = await this.ref('refs/heads/' + name); if (!tip) fail('missing', 'That branch no longer exists');
      await this.keep(tip); await this.g(['branch', '-D', '--', name]);
      this.note({ type: 'branch', title: `Deleted branch ${name}`, undo: { kind: 'branch', name, tip, id: tip } });
    });
  }

  // ---------- previews ----------
  async mergeTree(args) {
    const r = await this.g(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', ...args], { ok: [0, 1] });
    const t = nul(r.out); return { tree: t[0], conflicts: r.code ? [...new Set(t.slice(1).filter(Boolean))] : [] };
  }
  async around(...ids) { return toCommits((await this.g(['log', '-z', '--date-order', '-n', '7', LOG, ...ids, '--'])).out); }
  async previewMerge(other) {
    const head = await this.ref('HEAD'), o = await this.ref(other); if (!head || !o) fail('missing', 'Nothing to merge yet');
    const [ahead, behind] = (await this.out(['rev-list', '--left-right', '--count', `${head}...${o}`])).split(/\s+/).map(Number);
    const commits = await this.around(head, o), incoming = toCommits((await this.g(['log', '-z', '-n', '20', LOG, `${head}..${o}`, '--'])).out);
    if (!behind) return { kind: 'none', head, other: o, commits, incoming, count: 0, conflicts: [] };
    if (!ahead) return { kind: 'ff', head, other: o, commits, incoming, count: behind, conflicts: [] };
    let conflicts = null; try { conflicts = (await this.mergeTree([head, o])).conflicts; } catch { /* needs Git 2.38 */ }
    return { kind: 'merge', head, other: o, commits, incoming, count: behind, conflicts };
  }
  async previewPick(id, revert) {
    const head = await this.ref('HEAD'), [c] = await this.commits([id]), parent = c.parents[0] || (await this.empty());
    let conflicts = null; try { conflicts = (await this.mergeTree(revert ? ['--merge-base=' + c.id, head, parent] : ['--merge-base=' + parent, head, c.id])).conflicts; } catch { /* needs Git 2.40 */ }
    return { kind: revert ? 'revert' : 'cherry-pick', head, commit: c, commits: await this.around(head, c.id), conflicts };
  }

  // ---------- merge, cherry-pick, revert ----------
  merge(other, label) { return this.lock(async () => { const { branch } = await this.status(); await this.move('merge', `Merged ${label || other} into ${branch || 'HEAD'}`, () => this.g(['merge', '--no-edit', '-m', `Merge ${other.startsWith('refs/remotes/') ? 'remote-tracking ' : ''}branch '${label || other}'`, other])); }); }
  async one(id) { const [c] = await this.commits([id]); return { c, m: c.parents.length > 1 ? ['-m', '1'] : [] }; }
  cherryPick(id) { return this.lock(async () => { const { c, m } = await this.one(id); await this.move('commit-pick', `Cherry-picked “${c.msg}”`, () => this.g(['cherry-pick', ...m, id])); }); }
  revert(id) { return this.lock(async () => { const { c, m } = await this.one(id); await this.move('revert', `Reverted “${c.msg}”`, () => this.g(['revert', '--no-edit', ...m, id])); }); }

  // ---------- conflicts ----------
  async conflict(p) {
    const full = this.inside(p), st = nul((await this.g(['ls-files', '-u', '-z', '--', p])).out).map(l => l.split(/[ \t]/)[2]);
    const r = { path: p, noOurs: !st.includes('2'), noTheirs: !st.includes('3'), hunks: [], markers: false };
    if (r.noOurs || r.noTheirs || !fs.existsSync(full)) return r;
    const buf = fs.readFileSync(full); if (buf.includes(0)) return { ...r, binary: true };
    const rows = buf.toString('utf8').split(/\r?\n/); let h = null, side = '';
    rows.forEach((l, i) => {
      if (/^<{7}( |$)/.test(l)) { h = { line: i + 1, before: rows.slice(Math.max(0, i - 3), i), ours: [], theirs: [], after: [] }; side = 'ours'; r.markers = true; }
      else if (h && /^\|{7}( |$)/.test(l)) side = 'base';
      else if (h && side !== 'theirs' && /^={7}$/.test(l)) side = 'theirs';
      else if (h && /^>{7}( |$)/.test(l)) { h.after = rows.slice(i + 1, i + 4); r.hunks.push(h); h = null; }
      else if (h && side !== 'base') h[side].push(l);
    });
    return r;
  }
  resolve(p, side) {
    return this.lock(async () => {
      const c = await this.conflict(p);
      if (side === 'mark') { if (c.markers) fail('markers', 'This file still has conflict markers'); return this.paths(['add', '-A'], [p]); }
      if (side === 'ours' ? c.noOurs : c.noTheirs) return this.g(['rm', '-q', '-f', '--ignore-unmatch', '--', p]);
      if (c.hunks.length) {
        // Only the clashing lines change. Everything Git already combined stays.
        const full = this.inside(p), out = []; let at = '';
        for (const l of fs.readFileSync(full, 'latin1').match(/[^\n]*\n|[^\n]+$/g) || []) {
          if (/^<{7}[ \r\n]/.test(l)) at = 'ours';
          else if (at && /^\|{7}[ \r\n]/.test(l)) at = 'base';
          else if (at && at !== 'theirs' && /^={7}\r?\n/.test(l)) at = 'theirs';
          else if (at && /^>{7}([ \r\n]|$)/.test(l)) at = '';
          else if (!at || at === side) out.push(l);
        }
        fs.writeFileSync(full, out.join(''), 'latin1'); return this.paths(['add', '-A'], [p]);
      }
      await this.g(['checkout', side === 'ours' ? '--ours' : '--theirs', '--', p]); await this.paths(['add', '-A'], [p]);
    });
  }
  finish(action) {
    return this.lock(async () => {
      const op = this.op(); if (!op) return;
      if (action === 'abort') { let p = {}; try { p = JSON.parse(fs.readFileSync(path.join(this.dir, 'pending.json'), 'utf8')); } catch { /* started elsewhere */ } await this.g([op.type, '--abort']); fs.rmSync(path.join(this.dir, 'pending.json'), { force: true }); return this.unpark(p.stash); }
      if ((await this.status()).files.some(f => f.conflict)) if (action !== 'skip') fail('conflict', 'Some files still conflict');
      try {
        if (action === 'skip') await this.g([op.type, '--skip']);
        else if (op.type === 'merge') await this.g(['commit', '--no-edit', '--cleanup=strip']);
        else await this.g([op.type, '--continue']);
      } catch (e) { if (this.op() && (await this.status()).files.some(f => f.conflict)) fail('conflict', e.message, e.detail); throw e; }
      await this.settle();
    });
  }

  // ---------- rebase ----------
  // What a rebase onto another branch would do: nothing, a fast-forward, or replaying commits.
  async previewOnto(onto) {
    const s = await this.status(), head = s.oid, o = await this.ref(onto); if (!s.branch) fail('input', 'Switch to a branch first'); if (!head || !o) fail('missing', 'That branch no longer exists');
    const [behind, ahead] = (await this.out(['rev-list', '--left-right', '--count', `${o}...${head}`])).split(/\s+/).map(Number), dirty = s.files.filter(f => !f.untracked).length;
    if (!behind) return { kind: 'none', dirty }; if (!ahead) return { kind: 'ff', count: behind, dirty };
    const list = (await this.out(['rev-list', '--topo-order', '--no-merges', `${o}..${head}`])).split(/\r?\n/).filter(Boolean), free = +(await this.out(['rev-list', '--count', '--no-merges', `${o}..${head}`, '--not', '--remotes']));
    return { kind: 'rebase', base: o, count: list.length, merges: ahead - list.length, pushed: list.length - free, dirty, ids: list.length <= 60 ? list : null };
  }
  rebaseOnto(onto, label) {
    return this.lock(async () => {
      if (this.op()) fail('busy', 'Finish or cancel what is in progress first');
      const { branch } = await this.status(), o = await this.ref(onto); if (!branch) fail('input', 'Switch to a branch first'); if (!o) fail('missing', 'That branch no longer exists');
      const stash = await this.park();
      await this.move('rebase', `Rebased ${branch} onto ${label || onto}`, () => this.g(['-c', 'rebase.autoSquash=false', '-c', 'rebase.updateRefs=false', 'rebase', '--no-autostash', '--no-rebase-merges', o]), { stash });
    });
  }
  // True when the remote only holds commits that this branch had before it was rewritten here.
  async rewritten(s) {
    const u = await this.ref('refs/remotes/' + s.upstream), inside = async (a, b) => !(await this.g(['merge-base', '--is-ancestor', a, b], { ok: [0, 1] })).code; if (!u) return null;
    for (const e of this.journal()) { const m = e.undo; if (m && m.kind === 'move' && !e.undone && !m.pull && m.branch === s.branch && m.before && ['rebase', 'commit-pick'].includes(e.type) && await inside(u, m.before).catch(() => false) && await inside(m.after, s.oid).catch(() => false)) return u; }
    return null;
  }
  async rebasePlan(onto, from) {
    const status = await this.status(); if (!status.branch) fail('input', 'Switch to a branch first');
    let base, root = false;
    if (from) { const [c] = await this.commits([from]); base = c.parents[0] || null; root = !base; } else { base = await this.ref(onto); if (!base) fail('missing', 'That branch no longer exists'); }
    const range = [...(from ? [] : ['--no-merges']), root ? 'HEAD' : `${base}..HEAD`];
    const commits = toCommits((await this.g(['log', '-z', '--topo-order', '-n', '201', LOG, ...range, '--'])).out);
    if (!commits.length) fail('input', `${status.branch} has no commits of its own to move`);
    if (commits.length > 200) fail('input', 'That is more than 200 commits. Pick a closer starting point.');
    if (commits.some(c => c.parents.length > 1)) fail('input', 'This range contains a merge commit, which Grimgraph can’t rebase yet');
    if (from && !commits.some(c => c.id === from)) fail('input', 'That commit is not on this branch');
    const free = new Set((await this.out(['rev-list', ...range, '--not', '--remotes'])).split(/\r?\n/));
    return { branch: status.branch, onto: onto || '', base, root, commits, pushed: commits.filter(c => !free.has(c.id)).length, dirty: status.files.some(f => !f.untracked), under: base ? await this.around(base) : [] };
  }
  // steps are newest first: { id, action: keep | reword | squash | drop, msg }
  groups(steps) {
    const out = [];
    for (const s of steps.slice().reverse()) {
      if (s.action === 'drop') continue;
      if (s.action === 'squash') { if (!out.length) fail('input', 'The oldest commit has nothing to join'); out[out.length - 1].extra.push(s); } else out.push({ ...s, extra: [] });
    }
    return out;
  }
  // Replays the plan without touching any file, to find conflicts in advance.
  async previewRebase(base, steps) {
    const groups = this.groups(steps); let tip = base;
    try {
      for (const s of groups.flatMap(x => [x, ...x.extra])) {
        const [c] = await this.commits([s.id]), parent = c.parents[0] || (await this.empty());
        if (!tip) { if (c.parents.length) return { conflicts: null }; tip = c.id; continue; }
        const r = await this.mergeTree(['--merge-base=' + parent, tip, c.id]);
        if (r.conflicts.length) return { conflicts: r.conflicts, at: c.msg };
        tip = await this.out(['commit-tree', r.tree, '-p', tip], { input: 'preview' });
      }
      return { conflicts: [] };
    } catch { return { conflicts: null }; }
  }
  rebase(onto, from, steps) {
    return this.lock(async () => {
      const plan = await this.rebasePlan(onto, from);
      if ([...plan.commits.map(c => c.id)].sort().join() !== steps.map(s => s.id).sort().join()) fail('input', 'The branch changed. Open Rebase again.');
      const groups = this.groups(steps), todo = []; fs.mkdirSync(this.dir, { recursive: true });
      groups.forEach((s, i) => {
        todo.push('pick ' + s.id); s.extra.forEach(x => todo.push('fixup ' + x.id));
        if (s.action === 'reword') { if (!(s.msg || '').trim()) fail('input', 'Write a commit message'); const f = path.join(this.dir, `reword-${i}.txt`); fs.writeFileSync(f, s.msg.trim() + '\n'); todo.push(`exec git commit --amend --allow-empty -q -F ${shq(f)}`); }
      });
      steps.filter(s => s.action === 'drop').forEach(s => todo.push('drop ' + s.id));
      const file = path.join(this.dir, 'todo.txt'); fs.writeFileSync(file, todo.join('\n') + '\n'); const stash = await this.park();
      await this.move('rebase', onto ? `Rebased ${plan.branch} onto ${onto}` : `Rebased ${plan.branch}`, () =>
        this.g(['-c', 'rebase.autoSquash=false', '-c', 'rebase.updateRefs=false', '-c', 'rebase.missingCommitsCheck=ignore', '-c', 'rebase.abbreviateCommands=false', 'rebase', '-i', '--no-autostash', '--no-rebase-merges', '--empty=drop', ...(plan.root ? ['--root'] : [plan.base])],
          { env: { GIT_SEQUENCE_EDITOR: 'cp ' + shq(file) } }), { stash });
    });
  }

  // ---------- remotes ----------
  online(args, o = {}) {
    if (this.net) fail('busy', 'Another sync is still running');
    return run(this.git, this.root, args, { ...o, onSpawn: p => { this.net = p; } }).finally(() => { this.net = null; });
  }
  async remotes() { const r = []; for (const l of (await this.out(['remote', '-v'])).split(/\r?\n/)) { const m = /^(\S+)\t(\S+)?.*\(fetch\)/.exec(l); if (m) r.push({ name: m[1], url: m[2] || '' }); } return r; }
  cancel() { if (this.net) this.net.kill(); }
  async remoteName() { const s = await this.status(), all = (await this.out(['remote'])).split(/\r?\n/).filter(Boolean); return (s.upstream && all.find(r => s.upstream.startsWith(r + '/'))) || (all.includes('origin') ? 'origin' : all[0]); }
  addRemote(url) { return this.lock(async () => { if (!url || url.startsWith('-')) fail('input', 'Enter a repository URL'); await this.g(['remote', 'add', '--', 'origin', url]); }); }
  async fetch(o) { const r = await this.remoteName(); if (!r) fail('noremote', 'This repository has no remote'); await this.online(['fetch', '--progress', '--prune', r], o); }
  async push(o) {
    const s = await this.status(), r = await this.remoteName(); if (!r) fail('noremote', 'This repository has no remote'); if (!s.branch) fail('input', 'Switch to a branch first');
    const to = s.tracked && s.upstream.startsWith(r + '/') ? s.upstream.slice(r.length + 1) : s.branch;
    await this.online(['push', '--progress', ...(s.tracked ? [] : ['-u']), r, `refs/heads/${s.branch}:refs/heads/${to}`], o);
    this.note({ type: 'push', title: `Pushed ${s.branch} to ${r}`, undo: null });
  }
  // Replaces the old copies of commits that were rebased here. Git refuses if anyone pushed in between.
  async forcePush(o) {
    const s = await this.status(), u = s.branch && s.tracked && await this.rewritten(s); if (!u) fail('input', 'There is newer work on the remote. Pull it first.');
    const r = (await this.out(['remote'])).split(/\r?\n/).filter(x => s.upstream.startsWith(x + '/')).sort((a, b) => b.length - a.length)[0], to = 'refs/heads/' + s.upstream.slice(r.length + 1);
    await this.online(['push', '--progress', `--force-with-lease=${to}:${u}`, r, `refs/heads/${s.branch}:${to}`], o);
    this.note({ type: 'push', title: `Force pushed ${s.branch} to ${r}`, undo: null });
  }
  pull() { return this.lock(async () => { const s = await this.status(); if (!s.tracked) fail('input', 'This branch has nothing to pull from'); await this.move('pull', `Pulled ${s.upstream} into ${s.branch}`, () => this.g(['merge', '--no-edit', '-m', `Merge remote-tracking branch '${s.upstream}'`, 'refs/remotes/' + s.upstream]), { pull: true }); }); }

  // ---------- name and email ----------
  async identity() { const get = async k => (await this.g(['config', '--get', k], { ok: [0, 1] })).out.trim(); return { name: await get('user.name'), email: await get('user.email'), local: !!(await this.g(['config', '--local', '--get', 'user.email'], { ok: [0, 1] })).out.trim() }; }
  async setIdentity(name, email, local) { const s = local ? '--local' : '--global'; if (!name.trim() || !email.trim()) fail('input', 'Enter a name and an email'); await this.g(['config', s, 'user.name', name.trim()]); await this.g(['config', s, 'user.email', email.trim()]); }
}
// The web page of the main remote, when its address looks like a hosted service. Names and passwords in the address are dropped.
function webOf(remotes) {
  const u = (remotes.find(r => r.name === 'origin') || remotes[0] || {}).url || '', m = /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+)$/.exec(u) || /^(?:[^/@\\]+@)([^/:\\]+):(?!\\)(.+)$/.exec(u);
  const p = m && m[2].replace(/\/+$/, '').replace(/\.git$/, ''); return p && /^[\w.-]+\.[a-z]+$/i.test(m[1]) && /^[^?#\s]+\/[^?#\s]+$/.test(p) ? { host: m[1].toLowerCase(), url: `https://${m[1].toLowerCase()}/${p}` } : null;
}
module.exports = { webOf, Repo, GitError, run, parseDiff };
