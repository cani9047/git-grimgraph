'use strict';
const { describe, it: test, after } = require('node:test');
const A = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const H = require('./helper'), { root, sh, write, read, has, commit, make, remote, cleanup } = H;
const { Repo, webOf } = require('../src/git');
after(cleanup);
const open = d => Repo.open(d);
const kind = k => e => { A.equal(e.kind, k, e.message + '\n' + e.detail); return true; };
const names = s => s.files.map(f => f.path).sort();

// The cases are spread over four processes (shard-*.test.js) so a full run stays short.
let index = 0; const shard = +process.env.SHARD, it = (name, fn) => { if (index++ % 4 === shard) test(name, fn); };
describe('grimgraph ' + shard, { concurrency: 3 }, () => {
  it('opens repositories and explains folders that are not', async () => {
    const d = make(); commit(d, 'one', { 'sub/a.txt': 'a' });
    A.equal((await open(path.join(d, 'sub'))).root, d);
    fs.mkdirSync(path.join(root, 'plain')); await A.rejects(open(path.join(root, 'plain')), kind('notrepo'));
    await A.rejects(open(path.join(root, 'nothing')), kind('missing'));
    await A.rejects(Repo.version('no-such-git'), kind('nogit'));
  });
  it('works in a repository with no commits yet', async () => {
    const d = make(), r = await open(d); write(d, 'a.txt', 'hello\n');
    let s = await r.snapshot(); A.equal(s.commits.length, 0); A.equal(s.status.oid, null); A.equal(s.status.branch, 'main');
    A.equal((await r.workDiff('a.txt')).hunks[0].lines[0].s, 'hello');
    await r.stage(['a.txt']); A.ok((await r.status()).files[0].staged);
    await r.unstage(['a.txt']); A.ok((await r.status()).files[0].untracked);
    await r.stage(['a.txt']); await r.commit('First', 'More'); A.equal(sh(d, 'log', '-1', '--format=%B'), 'First\n\nMore');
    const [e] = await r.activity(); A.ok(e.can); await r.undo(e.id);
    s = await r.snapshot(); A.equal(s.commits.length, 0); A.ok(s.status.files[0].staged);
  });
  it('commits exactly the files that were ticked', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n', b: '1\n', c: '1\n2\n3\n', gone: 'g\n', 'old.txt': 'x\ny\nz\n' });
    write(d, 'a', '2\n'); write(d, 'b', '2\n'); write(d, 'c', '1a\n2\n3a\n'); write(d, 'new', 'n\n'); fs.rmSync(path.join(d, 'gone')); sh(d, 'rm', '-q', '--cached', 'gone'); sh(d, 'mv', 'old.txt', 'name.txt'); sh(d, 'add', 'b');
    const w = await r.workDiff('c'); await r.pickLines('c', w.hunks[0].lines.filter(l => l.s.startsWith('1')).map(l => (l.t === '+' ? 'a' + l.new : 'd' + l.old)), true);
    await r.commitFiles('two', 'why', ['a', 'new', 'gone', 'name.txt'], ['c']);
    A.deepEqual(sh(d, 'show', '--name-only', '--no-renames', '--format=%s', 'HEAD').split('\n').filter(Boolean).sort(), ['a', 'c', 'gone', 'name.txt', 'new', 'old.txt', 'two']);
    A.equal(sh(d, 'show', 'HEAD:c'), '1a\n2\n3'); const s = await r.status(); A.deepEqual(names(s), ['b', 'c']); A.ok(!s.files.some(f => f.staged)); A.equal(read(d, 'b'), '2\n');
    await A.rejects(r.commitFiles('none', '', []), kind('input'));
  });
  it('puts the staging area back when a hook refuses the commit', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); write(d, 'a', '2\n'); write(d, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n'); fs.chmodSync(path.join(d, '.git/hooks/pre-commit'), 0o755);
    await A.rejects(r.commitFiles('two', '', ['a'])); const s = await r.status(); A.equal(s.files.length, 1); A.ok(!s.files[0].staged); A.equal(sh(d, 'log', '-1', '--format=%s'), 'one');
  });
  it('reads odd file names, renames and deletions', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { 'old name.txt': 'x\ny\nz\n', 'gone.txt': 'g', '[a].txt': '1\n', 'a.txt': '1\n' });
    sh(d, 'mv', 'old name.txt', 'ชื่อใหม่.txt'); fs.rmSync(path.join(d, 'gone.txt')); write(d, '[a].txt', '2\n'); write(d, 'a.txt', '2\n');
    const s = await r.status(); A.deepEqual(names(s), ['[a].txt', 'a.txt', 'gone.txt', 'ชื่อใหม่.txt'].sort());
    A.equal(s.files.find(f => f.s === 'R').orig, 'old name.txt');
    await r.stage(['[a].txt']); const t = await r.status(); A.ok(t.files.find(f => f.path === '[a].txt').staged); A.ok(!t.files.find(f => f.path === 'a.txt').staged);
    await r.unstage(['ชื่อใหม่.txt']); A.ok(!(await r.status()).files.some(f => f.s === 'R'));
  });
  it('lists commits, details, merges and refs', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); sh(d, 'tag', '-a', 'v1', '-m', 'v1'); sh(d, 'switch', '-qc', 'side'); commit(d, 'side', { b: '1\n' }); sh(d, 'switch', '-q', 'main'); commit(d, 'two', { a: '2\n' }); sh(d, 'merge', '-q', '--no-edit', 'side');
    const s = await r.snapshot(); A.equal(s.commits.length, 4); A.equal(s.commits[0].parents.length, 2); A.equal(s.unpushed.length, 4);
    A.equal(s.refs.find(x => x.name === 'v1').id, s.commits[3].id);
    A.deepEqual((await r.details(s.commits[0].id)).files.map(f => f.path), ['b']);
    A.deepEqual((await r.details(s.commits[3].id)).files.map(f => f.path), ['a']);
    A.equal((await r.commitDiff(s.commits[3].id, { path: 'a' })).hunks[0].lines[0].s, '1');
  });
  it('stages single lines and keeps the rest', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n2\n3\n4\n5\n6\n7\n8\n9\n' }); write(d, 'a', '1\nTWO\n3\n4\n5\n6\n7\n8\n9\nTEN');
    let w = await r.workDiff('a'); A.equal(w.count, 3); A.deepEqual(w.on, []);
    await r.pickLines('a', ['d2', 'a2'], true); A.equal(sh(d, 'show', ':a'), '1\nTWO\n3\n4\n5\n6\n7\n8\n9'); A.deepEqual((await r.workDiff('a')).on, ['d2', 'a2']);
    await r.pickLines('a', ['a10'], true); A.ok(!(await r.status()).files[0].unstaged);
    await r.pickLines('a', ['d2', 'a2', 'a10'], false); A.ok(!(await r.status()).files[0].staged);
    await r.pickLines('a', ['a10'], true); await r.commit('ten'); A.equal(sh(d, 'show', 'HEAD:a'), '1\n2\n3\n4\n5\n6\n7\n8\n9\nTEN'); A.equal(read(d, 'a'), '1\nTWO\n3\n4\n5\n6\n7\n8\n9\nTEN');
  });
  it('line picking matches the chosen lines in random files', async () => {
    let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n, d = make(), r = await open(d); let wrong = 0;
    for (let i = 0; i < 12; i++) {
      const src = Array.from({ length: 30 }, (_, k) => 'line ' + k), dst = src.flatMap(l => { const x = rnd(8); return x === 0 ? [] : x === 1 ? [l + ' new ' + i] : x === 2 ? [l, 'extra ' + rnd(1000)] : [l]; });
      commit(d, 'base ' + i, { f: src.join('\n') + (i % 2 ? '\n' : '') }); write(d, 'f', dst.join('\n') + (i % 3 ? '\n' : ''));
      const w = await r.workDiff('f'); if (!w.count) continue; const keys = w.hunks.flatMap(h => h.lines).filter(l => l.t !== ' ').map(l => (l.t === '+' ? 'a' + l.new : 'd' + l.old)), pick = keys.filter(() => rnd(2));
      await r.pickLines('f', pick, true); const got = (await r.workDiff('f')).on; if (got.sort().join() !== pick.sort().join()) wrong++;
      A.equal(read(d, 'f'), dst.join('\n') + (i % 3 ? '\n' : ''));
    }
    A.equal(wrong, 0);
  });
  it('line picking works with Windows line endings', async () => {
    const d = make(), r = await open(d); sh(d, 'config', 'core.autocrlf', 'true'); write(d, 'a', '1\r\n2\r\n3\r\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'one'); write(d, 'a', 'ONE\r\n2\r\nTHREE\r\n');
    await r.pickLines('a', ['d1', 'a1'], true); A.equal(sh(d, 'show', ':a'), 'ONE\n2\n3'); A.deepEqual((await r.workDiff('a')).on, ['d1', 'a1']);
  });
  it('discards with a copy that can be restored', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n', b: '1\n', c: '1\n' }); write(d, 'a', '2\n'); fs.rmSync(path.join(d, 'b')); write(d, 'dir/new.txt', 'new\n'); write(d, 'c', '2\n');
    await r.discard(['a', 'b', 'dir/new.txt']); A.equal(read(d, 'a'), '1\n'); A.ok(has(d, 'b')); A.ok(!has(d, 'dir')); A.equal(read(d, 'c'), '2\n');
    sh(d, 'gc', '-q', '--prune=now');
    const [e] = await r.activity(); await r.undo(e.id); A.equal(read(d, 'a'), '2\n'); A.ok(!has(d, 'b')); A.equal(read(d, 'dir/new.txt'), 'new\n');
    await r.discard(['a']); write(d, 'a', 'newer\n'); await A.rejects(r.undo((await r.activity())[0].id), kind('dirty')); A.equal(read(d, 'a'), 'newer\n');
  });
  it('will not restore over an ignored file', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); write(d, 'n', 'mine\n'); await r.discard(['n']); write(d, 'n', 'secret\n'); fs.appendFileSync(path.join(d, '.git/info/exclude'), 'n\n');
    await A.rejects(r.undo((await r.activity())[0].id), kind('dirty')); A.equal(read(d, 'n'), 'secret\n');
  });
  it('stashes only the chosen files and brings them back', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n', b: '1\n' }); write(d, 'a', '2\n'); write(d, 'b', '2\n'); write(d, 'n', 'n\n'); sh(d, 'add', 'b');
    await r.stash(['a', 'n'], 'my work'); let s = await r.snapshot(); A.deepEqual(names(s.status), ['b']); A.ok(s.status.files[0].staged);
    A.equal(s.stashes[0].name, 'my work'); A.equal(s.stashes[0].branch, 'main'); A.deepEqual((await r.stashDetails(s.stashes[0].id)).map(f => f.path), ['a', 'n']);
    A.ok(!s.commits.some(c => /index on/.test(c.msg)));
    await r.restoreStash(s.stashes[0].id); s = await r.snapshot(); A.deepEqual(names(s.status), ['a', 'b', 'n']); A.equal(read(d, 'a'), '2\n'); A.equal(s.stashes.length, 0);
    await r.stash(['a'], 'two'); const id = (await r.stashes())[0].id; await r.dropStash(id); A.equal((await r.stashes()).length, 0); await r.undo((await r.activity())[0].id); A.equal((await r.stashes())[0].id, id);
  });
  it('shows stashes made by git itself, including untracked files', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); write(d, 'a', '2\n'); write(d, 'u', 'u\n'); sh(d, 'stash', 'push', '-u', '-q');
    const [s] = await r.stashes(), f = await r.stashDetails(s.id); A.deepEqual(f.map(x => x.path), ['a', 'u']); A.equal((await r.stashDiff(s.id, f[1])).hunks[0].lines[0].s, 'u');
  });
  it('undoes the latest commit only while it is not pushed', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); remote(d); write(d, 'a', '2\n'); await r.stage(['a']); await r.commit('two');
    const id = sh(d, 'rev-parse', 'HEAD'); A.equal((await r.undoCommit(id)).msg, 'two'); A.equal(read(d, 'a'), '2\n'); A.ok((await r.status()).files[0].staged); A.equal((await r.activity())[0].why, 'Undone');
    await r.commit('two'); await r.push(); await A.rejects(r.undoCommit(sh(d, 'rev-parse', 'HEAD')), kind('pushed')); A.match((await r.activity())[1].why, /pushed/);
  });
  it('creates, switches, deletes and restores branches', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); await r.createBranch('feature/x'); A.equal((await r.status()).branch, 'feature/x'); commit(d, 'x', { a: 'x\n' });
    await r.switchTo('main'); write(d, 'a', 'local\n'); await A.rejects(r.switchTo('feature/x'), kind('dirty')); A.equal(read(d, 'a'), 'local\n'); sh(d, 'checkout', '-q', '--', 'a');
    for (const bad of ['', '-x', 'a b', 'a..b']) await A.rejects(r.createBranch(bad), kind('input')); await A.rejects(r.createBranch('main'), kind('input'));
    await r.deleteBranch('feature/x'); A.equal((await r.lost())[0].msg, 'x'); await r.undo((await r.activity())[0].id); A.ok((await r.refs()).some(x => x.name === 'feature/x')); A.equal((await r.lost()).length, 0);
  });
  it('predicts merges, merges, and undoes them', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n', b: '1\n' }); sh(d, 'switch', '-qc', 'side'); commit(d, 's', { b: '2\n' }); sh(d, 'switch', '-q', 'main');
    A.equal((await r.previewMerge('side')).kind, 'ff'); const before = commit(d, 'm', { a: '2\n' }); const p = await r.previewMerge('side'); A.equal(p.kind, 'merge'); A.deepEqual(p.conflicts, []);
    write(d, 'c', 'keep me\n'); await r.merge('side'); A.equal(read(d, 'b'), '2\n'); await r.undo((await r.activity())[0].id); A.equal(sh(d, 'rev-parse', 'HEAD'), before); A.equal(read(d, 'c'), 'keep me\n');
  });
  it('resolves merge conflicts and can cancel', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: 'x\n1\ny\n', b: 'b\n', c: 'c\n' }); sh(d, 'switch', '-qc', 'side'); fs.rmSync(path.join(d, 'c')); commit(d, 's', { a: 'x\nside\ny\n', b: 'side\n' }); sh(d, 'switch', '-q', 'main'); const before = commit(d, 'm', { a: 'x\nmain\ny\n', b: 'main\n', c: 'main\n' });
    A.deepEqual((await r.previewMerge('side')).conflicts.sort(), ['a', 'b', 'c']);
    await A.rejects(r.merge('side'), kind('conflict')); A.equal((await r.snapshot()).op.name, 'side'); await r.finish('abort'); A.equal(sh(d, 'rev-parse', 'HEAD'), before); A.equal(r.op(), null);
    await A.rejects(r.merge('side'), kind('conflict')); const c = await r.conflict('a'); A.deepEqual([c.hunks[0].ours, c.hunks[0].theirs, c.hunks[0].before, c.hunks[0].after[0]], [['main'], ['side'], ['x'], 'y']);
    await A.rejects(r.resolve('a', 'mark'), kind('markers')); await A.rejects(r.finish(), kind('conflict'));
    await r.resolve('a', 'theirs'); write(d, 'b', 'both\n'); await r.resolve('b', 'mark'); A.ok((await r.conflict('c')).noTheirs); await r.resolve('c', 'theirs');
    await r.finish(); A.equal(read(d, 'a'), 'x\nside\ny\n'); A.ok(!has(d, 'c')); A.equal(sh(d, 'log', '-1', '--format=%P').split(' ').length, 2); const [e] = await r.activity(); A.match(e.title, /Merged side/); await r.undo(e.id); A.equal(sh(d, 'rev-parse', 'HEAD'), before);
  });
  it('predicts and runs cherry-pick and revert', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); sh(d, 'switch', '-qc', 'side'); const good = commit(d, 'good', { b: 'b\n' }), bad = commit(d, 'bad', { a: 'side\n' }); sh(d, 'switch', '-q', 'main'); commit(d, 'm', { a: 'main\n' });
    A.deepEqual((await r.previewPick(good)).conflicts, []); A.deepEqual((await r.previewPick(bad)).conflicts, ['a']); await r.cherryPick(good); A.ok(has(d, 'b'));
    await A.rejects(r.cherryPick(bad), kind('conflict')); A.equal(r.op().type, 'cherry-pick'); await r.resolve('a', 'theirs'); await r.finish(); A.equal(read(d, 'a'), 'side\n');
    const top = sh(d, 'rev-parse', 'HEAD'); A.deepEqual((await r.previewPick(top, true)).conflicts, []); await r.revert(top); A.equal(read(d, 'a'), 'main\n');
  });
  it('rebases with reorder, squash, reword and drop', async () => {
    const d = make("it's a repo"), r = await open(d); commit(d, 'one', { base: '1\n' }); sh(d, 'switch', '-qc', 'coupon'); for (const [m, f] of [['field', 'f1'], ['debug', 'f2'], ['check', 'f3'], ['typo', 'f4'], ['receipt', 'f5']]) commit(d, m, { [f]: m + '\n' }); const before = sh(d, 'rev-parse', 'HEAD'); sh(d, 'switch', '-q', 'main'); commit(d, 'main work', { other: 'o\n' }); sh(d, 'switch', '-q', 'coupon');
    const plan = await r.rebasePlan('main'); A.deepEqual(plan.commits.map(c => c.msg), ['receipt', 'typo', 'check', 'debug', 'field']);
    const act = ['keep', 'squash', 'reword', 'drop', 'keep'], steps = plan.commits.map((c, i) => ({ id: c.id, action: act[i], msg: i === 2 ? 'Reject "old" coupons\n\nIt’s ภาษาไทย' : '' })); [steps[0], steps[4]] = [steps[4], steps[0]];
    A.deepEqual((await r.previewRebase(plan.base, steps)).conflicts, []); await r.rebase('main', null, steps);
    A.deepEqual(sh(d, 'log', '--format=%s', 'main..').split('\n'), ['field', 'Reject "old" coupons', 'receipt']); A.match(sh(d, 'log', '-1', '--format=%b', 'HEAD~1'), /ภาษาไทย/); A.ok(has(d, 'f4') && !has(d, 'f2') && has(d, 'other'));
    A.ok((await r.lost()).some(c => c.msg === 'debug')); await r.undo((await r.activity())[0].id); A.equal(sh(d, 'rev-parse', 'HEAD'), before); A.ok(has(d, 'f2'));
  });
  it('pauses a rebase on conflicts, continues, skips and cancels', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); sh(d, 'switch', '-qc', 'x'); commit(d, 'x1', { a: 'x1\n' }); const before = commit(d, 'x2', { b: 'b\n' }); sh(d, 'switch', '-q', 'main'); commit(d, 'm', { a: 'm\n' }); sh(d, 'switch', '-q', 'x');
    const plan = await r.rebasePlan('main'), steps = plan.commits.map(c => ({ id: c.id, action: 'keep' })), p = await r.previewRebase(plan.base, steps); A.deepEqual(p, { conflicts: ['a'], at: 'x1' });
    const go = () => A.rejects(r.rebase('main', null, steps), kind('conflict')); await go(); let s = await r.snapshot(); A.equal(s.op.type, 'rebase'); A.equal(s.op.branch, 'x'); A.equal(s.op.total, 2); A.equal(s.op.subject, 'x1'); await r.finish('abort'); A.equal(sh(d, 'rev-parse', 'x'), before);
    await go(); await r.resolve('a', 'theirs'); await r.finish(); A.equal(read(d, 'a'), 'x1\n'); A.equal((await r.status()).branch, 'x'); await r.undo((await r.activity())[0].id); A.equal(sh(d, 'rev-parse', 'x'), before);
    await go(); await r.finish('skip'); A.equal(read(d, 'a'), 'm\n'); A.ok(has(d, 'b'));
  });
  it('edits pushed and root history, and keeps uncommitted work', async () => {
    const d = make(), r = await open(d); const first = commit(d, 'one', { a: '1\n' }); remote(d); const mine = commit(d, 'two', { a: '2\n' });
    A.equal((await r.rebasePlan(null, first)).pushed, 1); const p = await r.rebasePlan(null, mine); write(d, 'a', 'dirty\n'); await r.rebase(null, mine, p.commits.map(c => ({ id: c.id, action: 'reword', msg: 'Two' }))); A.equal(read(d, 'a'), 'dirty\n'); A.equal((await r.stashes()).length, 0); A.equal(sh(d, 'log', '-1', '--format=%s'), 'Two');
    A.throws(() => r.groups([{ action: 'keep' }, { action: 'squash' }]), kind('input'));
    const e = make(), q = await open(e), f1 = commit(e, 'root', { a: '1\n' }); commit(e, 'next', { b: '1\n' }); const rp = await q.rebasePlan(null, f1); A.ok(rp.root); await q.rebase(null, f1, rp.commits.map((c, i) => ({ id: c.id, action: i ? 'reword' : 'keep', msg: 'New root' }))); A.deepEqual(sh(e, 'log', '--format=%s').split('\n'), ['next', 'New root']);
  });
  it('rebases onto a branch, whatever state the work is in', async () => {
    const mk = async (name, push) => { const d = make(); commit(d, 'base', { a: '1\n' }); const url = remote(d); sh(d, 'switch', '-qc', 'feat/media'); commit(d, 'm1', { m: '1\n' }); if (push) sh(d, 'push', '-q', '-u', 'origin', 'feat/media'); sh(d, 'switch', '-q', 'main'); commit(d, 'main2', { z: '1\n', a: '2\n' }); sh(d, 'switch', '-q', 'feat/media'); return { d, url, r: await open(d) }; };
    let { d, url, r } = await mk('pushed', true); const old = sh(d, 'rev-parse', 'HEAD'); let p = await r.previewOnto('refs/heads/main'); A.deepEqual([p.kind, p.count, p.pushed], ['rebase', 1, 1]); A.deepEqual((await r.previewRebase(p.base, p.ids.map(id => ({ id, action: 'keep' })))).conflicts, []);
    write(d, 'm', 'mine\n'); write(d, 'loose', 'x\n'); await r.rebaseOnto('refs/heads/main', 'main'); A.equal(sh(d, 'log', '--format=%s', '-3'), 'm1\nmain2\nbase'); A.equal(read(d, 'm'), 'mine\n'); A.equal((await r.stashes()).length, 0); A.equal((await r.activity())[0].title, 'Rebased feat/media onto main');
    A.equal((await r.snapshot()).rewritten, true); await A.rejects(r.push(), kind('rejected')); await r.forcePush(); A.equal(sh(url, 'rev-parse', 'feat/media'), sh(d, 'rev-parse', 'HEAD')); A.equal((await r.snapshot()).rewritten, false); A.notEqual(old, sh(d, 'rev-parse', 'HEAD')); A.equal((await r.previewOnto('refs/heads/main')).kind, 'none');
    // someone else pushes in between: the old remote state no longer matches, so nothing is lost
    ({ d, url, r } = await mk('race', true)); const other = path.join(root, 'race-clone'); sh(root, 'clone', '-q', '-b', 'feat/media', url, other); commit(other, 'theirs', { t: '1\n' }, 'Fern'); await r.rebaseOnto('main'); sh(other, 'push', '-q'); await A.rejects(r.forcePush(), kind('rejected')); A.equal(sh(url, 'log', '-1', '--format=%s', 'feat/media'), 'theirs'); await r.fetch(); A.equal((await r.snapshot()).rewritten, false); await A.rejects(r.forcePush(), kind('input'));
    // merges flatten, and a branch without its own commits moves forward
    ({ d, r } = await mk('merge')); sh(d, 'merge', '-q', '--no-edit', 'main'); commit(d, 'm2', { m: '2\n' }); sh(d, 'switch', '-q', 'main'); commit(d, 'main3', { y: '1\n' }); sh(d, 'switch', '-q', 'feat/media'); p = await r.previewOnto('main'); A.deepEqual([p.count, p.merges], [2, 1]); await r.rebaseOnto('main'); A.equal(sh(d, 'log', '--format=%s', 'main..'), 'm2\nm1');
    sh(d, 'switch', '-qc', 'late', 'main~1'); p = await r.previewOnto('main'); A.deepEqual([p.kind, p.count], ['ff', 1]); await r.rebaseOnto('main'); A.equal(sh(d, 'rev-parse', 'late'), sh(d, 'rev-parse', 'main'));
    // work that clashes with the new base stays in Stashes, and a canceled rebase puts everything back
    ({ d, r } = await mk('clash')); write(d, 'a', 'mine\n'); await r.rebaseOnto('main'); A.equal(read(d, 'a'), '2\n'); A.equal((await r.stashes()).length, 1);
    ({ d, r } = await mk('cancel')); commit(d, 'clash', { a: 'x\n' }); write(d, 'm', 'mine\n'); await A.rejects(r.rebaseOnto('main'), kind('conflict')); A.equal((await r.stashes()).length, 1); await r.finish('abort'); A.equal(read(d, 'm'), 'mine\n'); A.equal((await r.stashes()).length, 0);
    await A.rejects(r.rebaseOnto('main'), kind('conflict')); await r.resolve('a', 'theirs'); await r.finish(); A.equal(read(d, 'm'), 'mine\n'); A.equal(read(d, 'a'), 'x\n'); A.equal((await r.stashes()).length, 0);
  });
  it('clones, publishes, pushes, and never forces a rejected push', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); const url = remote(d), seen = [], other = path.join(root, 'other-clone'), o = await Repo.clone(url, other, { onProgress: p => seen.push(p) });
    commit(other, 'theirs', { b: 'b\n' }, 'Fern'); await o.push(); const mine = commit(d, 'mine', { c: 'c\n' }); await A.rejects(r.push(), kind('rejected')); A.equal(sh(url, 'log', '-1', '--format=%s', 'main'), 'theirs');
    await r.fetch(); const s = await r.status(); A.deepEqual([s.ahead, s.behind], [1, 1]); A.equal((await r.previewMerge(s.upstream)).incoming[0].who, 'Fern'); await r.pull(); const [e] = await r.activity(); A.ok(e.can); await r.undo(e.id); A.equal(sh(d, 'rev-parse', 'HEAD'), mine); await r.pull(); await r.push(); A.equal((await r.status()).ahead, 0);
    await r.createBranch('new/one'); commit(d, 'n', { n: 'n' }); A.ok(!(await r.status()).tracked); await r.push(); A.equal((await r.status()).upstream, 'origin/new/one'); await o.fetch(); await o.switchTo('origin/new/one', true); A.equal((await o.status()).branch, 'new/one');
    await A.rejects(Repo.clone('--upload-pack=x', path.join(root, 'zz')), kind('input')); await A.rejects(Repo.clone(path.join(root, 'no.git'), path.join(root, 'zz')));
  });
  it('changes the name and email for one repository only', async () => {
    const d = make(), r = await open(d); await r.setIdentity('Mali', 'mali@example.com', true); A.deepEqual(await r.identity(), { name: 'Mali', email: 'mali@example.com', local: true }); A.equal(sh(d, 'config', '--global', 'user.name'), 'Ton');
  });
  it('taking one side keeps the lines git combined, and rewording keeps staged work', async () => {
    const d = make(), r = await open(d), L = (a, z) => [a, '2', '3', '4', '5', '6', '7', z, ''].join('\r\n'); commit(d, 'one', { a: L('1', '8') }); sh(d, 'switch', '-qc', 's'); commit(d, 's', { a: L('s', 'S') }); sh(d, 'switch', '-q', 'main'); commit(d, 'm', { a: L('m', '8') });
    await A.rejects(r.merge('s'), kind('conflict')); await r.resolve('a', 'ours'); A.equal(read(d, 'a'), L('m', 'S')); await r.finish();
    const id = commit(d, 'typo', { b: '1' }); write(d, 'b', '2'); await r.stage(['b']); await r.reword(id, 'Fixed'); A.equal(sh(d, 'log', '-1', '--format=%s'), 'Fixed'); A.equal(sh(d, 'show', 'HEAD:b'), '1'); A.ok((await r.status()).files[0].staged); await r.undo((await r.activity())[0].id); A.equal(sh(d, 'rev-parse', 'HEAD'), id); A.equal(read(d, 'b'), '2');
  });
  it('forgets undo copies after 30 days', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); write(d, 'a', '2\n'); await r.discard(['a']); const j = r.journal(); j[0].time -= 31 * 86400; r.save('activity.json', j); A.ok(sh(d, 'for-each-ref', 'refs/grimgraph')); await open(d); A.equal(sh(d, 'for-each-ref', 'refs/grimgraph'), ''); A.equal(r.journal().length, 0);
  });
  it('amends, moves back to an older commit, and undoes both', async () => {
    const d = make(); commit(d, 'one', { a: '1\n' }); const b = remote(d), r = await open(d); commit(d, 'two', { a: '2\n' }); write(d, 'a', '3\n'); write(d, 'new', 'n\n');
    await r.commitFiles('two, better', 'Why', ['a'], [], true); A.equal(sh(d, 'log', '-1', '--format=%B'), 'two, better\n\nWhy'); A.equal(sh(d, 'show', 'HEAD:a'), '3'); A.equal(sh(d, 'rev-list', '--count', 'HEAD'), String(+sh(d, 'rev-list', '--count', '@{u}') + 1)); A.deepEqual(names(await r.status()), ['new']);
    await r.undo((await r.activity())[0].id); A.equal(sh(d, 'log', '-1', '--format=%s'), 'two'); A.deepEqual(names(await r.status()), ['a', 'new']); A.equal(read(d, 'a'), '3\n');
    await r.stage(['a']); await r.commit('three', ''); const top = sh(d, 'rev-parse', 'HEAD'), old = sh(d, 'rev-parse', '@{u}'); write(d, 'a', '4\n');
    await r.resetTo(old, true); A.equal(sh(d, 'rev-parse', 'HEAD'), old); A.equal(read(d, 'a'), '4\n'); await r.undo((await r.activity())[0].id); A.equal(sh(d, 'rev-parse', 'HEAD'), top); A.equal(read(d, 'a'), '4\n'); A.equal(sh(d, 'diff', '--cached', '--name-only'), '');
    await r.resetTo(old, false); A.equal(sh(d, 'rev-parse', 'HEAD'), old); A.equal(sh(d, 'status', '--porcelain'), '?? new'); let l = await r.activity(); A.equal(l[0].type, 'reset'); await r.undo(l[0].id); await r.undo(l[1].id); A.equal(sh(d, 'rev-parse', 'HEAD'), top); A.equal(read(d, 'a'), '4\n');
    await r.push(); await A.rejects(r.commitFiles('x', '', ['a'], [], true), kind('pushed')); A.ok(b);
  });
  it('tags, renames, deletes on the remote and ignores files', async () => {
    const d = make(); commit(d, 'one', { a: '1\n' }); const b = remote(d), r = await open(d), id = sh(d, 'rev-parse', 'HEAD');
    await r.createTag('v1', id); await r.createTag('v2', id, 'Second\n\nNotes'); A.equal(sh(d, 'cat-file', '-t', 'v2'), 'tag'); await A.rejects(r.createTag('v1', id), kind('input')); await A.rejects(r.createTag('-x', id), kind('input')); await A.rejects(r.createTag('a b', id), kind('input'));
    await r.pushTag('v2'); A.ok(sh(b, 'tag').includes('v2')); await r.deleteTag('v2'); A.ok(!sh(d, 'tag').includes('v2')); const e = (await r.activity())[0]; A.equal(e.action, 'Restore tag'); await r.undo(e.id); A.equal(sh(d, 'cat-file', '-t', 'v2'), 'tag');
    await r.createBranch('old'); commit(d, 'on old', { z: '1' }); await r.push(); await r.renameBranch('old', 'better'); A.equal((await r.status()).branch, 'better'); await A.rejects(r.renameBranch('better', 'main'), kind('input')); await r.renameBranch('better', 'Better'); A.equal((await r.status()).branch, 'Better');
    const tip = sh(d, 'rev-parse', 'HEAD'); await r.deleteRemote('origin/old'); A.ok(!sh(b, 'branch').includes('old')); await r.undo((await r.activity())[0].id); A.equal(sh(d, 'rev-parse', 'refs/heads/old'), tip);
    write(d, 'x/a[1].log', '1'); write(d, 'b.log', '1'); write(d, '.gitignore', 'q\r\nz2'); await r.ignore(['x/a[1].log']); A.equal(read(d, '.gitignore'), 'q\r\nz2\r\n/x/a\\[1\\].log\r\n'); A.deepEqual(names(await r.status()), ['.gitignore', 'b.log']); await r.ignore(['b.log'], true); await r.ignore(['b.log'], true); A.deepEqual(names(await r.status()), ['.gitignore']);
    commit(d, 'edit z', { z: '2' }); A.deepEqual((await r.fileLog('z')).map(c => c.msg), ['edit z', 'on old']);
    const W = u => (webOf([{ name: 'origin', url: u }]) || {}).url; A.equal(W('https://name:secret@github.com/a/b.git'), 'https://github.com/a/b'); A.equal(W('git@github.com:a/b.git'), 'https://github.com/a/b'); A.equal(W('ssh://git@gitlab.com:22/a/c/b'), 'https://gitlab.com/a/c/b'); for (const u of ['C:\\code\\b.git', 'C:/code/b.git', '/srv/b.git', 'file:///srv/b', '']) A.equal(W(u), undefined, u);
  });
  it('discards single lines, keeps the rest byte for byte, and brings them back', async () => {
    for (const eol of ['\n', '\r\n']) {
      const d = make(), L = a => a.join(eol) + eol, r = await open(d); sh(d, 'config', 'core.autocrlf', eol === '\n' ? 'false' : 'true'); commit(d, 'one', { a: L(['1', '2', '3', '4', '5', '6']), b: '1\n2' });
      const mine = L(['1', 'two', 'three', '4', 'new', '5', '6', 'end ไทย']); write(d, 'a', mine); write(d, 'b', '1\n3'); const raw = () => fs.readFileSync(path.join(d, 'a'), 'utf8');
      await r.pickLines('a', ['a2', 'a5'], true); await r.discardLines('a', ['a5']); A.equal(raw(), L(['1', 'two', 'three', '4', '5', '6', 'end ไทย'])); A.deepEqual((await r.workDiff('a')).on, ['a2'], 'other staged lines stay staged');
      await r.undo((await r.activity())[0].id); A.equal(raw(), mine); await r.discardLines('a', ['d2', 'a2']); A.equal(raw(), L(['1', '2', 'three', '4', 'new', '5', '6', 'end ไทย'])); await r.discardLines('a', ['d3']); A.equal(raw(), L(['1', '2', '3', 'three', '4', 'new', '5', '6', 'end ไทย']));
      const e = (await r.activity())[0]; fs.appendFileSync(path.join(d, 'a'), 'more'); await A.rejects(r.undo(e.id), kind('dirty')); await A.rejects(r.discardLines('a', ['a99']), kind('input')); await r.discardLines('b', ['d2', 'a2']); A.equal(read(d, 'b'), '1\n2'); A.ok(!(await r.status()).files.some(f => f.path === 'b'));
    }
  });
  it('shows who changed each line and can ignore spaces', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n2\n3\n' }); const one = sh(d, 'rev-parse', 'HEAD'); commit(d, 'two', { a: '1\n  2\n3\n4\n' }, 'Mali'); const two = sh(d, 'rev-parse', 'HEAD'); write(d, 'a', '1\n  2\n3 \n4\n5\n');
    const b = await r.blame('a'); A.deepEqual(b.lines.map(l => (b.commits[l.id].none ? '-' : b.commits[l.id].msg)), ['one', 'two', '-', 'two', '-']); A.equal(b.commits[two].who, 'Mali'); A.deepEqual((await r.blame('a', one)).lines.map(l => l.s), ['1', '2', '3']); await A.rejects(r.blame('../x'), kind('input'));
    const n = x => x.hunks.flatMap(h => h.lines).filter(l => l.t !== ' ').length; A.equal(n(await r.commitDiff(two, { path: 'a' })), 3); A.equal(n(await r.commitDiff(two, { path: 'a' }, true)), 1); A.equal(n(await r.workDiff('a')), 3); const w = await r.workDiff('a', true); A.equal(n(w), 1); A.equal(w.pick, false);
  });
  it('never shows a repository in the middle of a change', async () => {
    const d = make(), r = await open(d); commit(d, 'one', { a: '1\n' }); sh(d, 'switch', '-qc', 'topic'); for (let i = 0; i < 6; i++) commit(d, 'topic ' + i, { ['t' + i]: '1\n' }); sh(d, 'switch', '-q', 'main'); commit(d, 'two', { b: '1\n' }); sh(d, 'switch', '-q', 'topic');
    let busy = true; const seen = [], poll = (async () => { while (busy) { const s = await r.snapshot(100); seen.push(s.status.branch); await new Promise(f => setTimeout(f, 5)); } })(); await r.rebaseOnto('refs/heads/main', 'main'); busy = false; await poll; A.ok(seen.length); A.ok(seen.every(b => b === 'topic'), seen.join()); A.equal((await r.snapshot(100)).commits[0].msg, 'topic 5');
  });
  it('signs in to GitHub and GitLab through Git, lists repositories and creates one', async () => {
    const h = await H.hub(), { Host } = require('../src/hosts'), o = { git: 'git', cwd: H.root, fetch, base: h.base }, hubs = new Host('github', '', o), lab = new Host('gitlab', 'https://GitLab.com/some/page', o);
    try {
      A.equal(await hubs.saved(), null); await A.rejects(hubs.signIn(), kind('signin')); await A.rejects(hubs.signIn('bad'), kind('input')); await A.rejects(hubs.signIn('a\nhost=evil.example'), e => !!e);
      h.signin('github.com', 'ton', 'old'); await A.rejects(hubs.signIn()); A.equal(await hubs.saved(), null, 'a sign-in that expired is forgotten'); h.signin('github.com', 'ton', 'good-hub'); const me = await hubs.signIn(); A.equal(me.login, 'ton'); A.equal(me.noreply, '42+ton@users.noreply.github.com');
      const l = await hubs.repos('good-hub'); A.equal(l.length, 101); A.deepEqual([l[0].name, l[0].owner, l[0].hidden, l[2].fork], ['moonlit-cafe', 'ton', true, true]);
      A.equal(lab.host, 'gitlab.com'); A.equal((await lab.signIn('good-lab')).login, 'ton-lab'); A.equal((await lab.saved('ton-lab')).password, 'good-lab'); A.equal((await lab.repos('good-lab')).length, 101); await lab.signOut('ton-lab'); A.equal(await lab.saved('ton-lab'), null); A.ok(await hubs.saved(), 'the other account stays');
      const made = await hubs.create('good-hub', { name: 'My new app', about: '', hidden: true }); A.equal(made.name, 'My-new-app'); A.equal(h.made[0].private, true); await A.rejects(hubs.create('good-hub', { name: 'dotfiles' }), /already have/); await A.rejects(hubs.create('good-hub', { name: 'ไทย' }), kind('input')); await A.rejects(hubs.repos('gone'), kind('auth'));
      A.throws(() => new Host('gitlab', 'bad host/..', o), kind('input')); A.throws(() => new Host('other', '', o)); await A.rejects(new Host('github', '', { ...o, base: 'http://127.0.0.1:1' }).me('x'), kind('network'));
    } finally { h.close(); }
  });
});
