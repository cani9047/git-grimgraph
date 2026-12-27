'use strict';
// Builds throwaway repositories with their own Git settings, so tests never touch real ones.
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'grimgraph-test-')));
const cfg = path.join(root, 'gitconfig');
fs.writeFileSync(cfg, '[user]\n\tname = Ton\n\temail = ton@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[protocol "file"]\n\tallow = always\n');
process.env.GIT_CONFIG_GLOBAL = cfg; process.env.GIT_CONFIG_NOSYSTEM = '1';
let n = 0, clock = Math.floor(Date.now() / 1000) - 5 * 86400;
const sh = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_DATE: `${clock} +0700`, GIT_COMMITTER_DATE: `${clock} +0700` } }).trim();
const write = (dir, f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const has = (dir, f) => fs.existsSync(path.join(dir, f));
const commit = (dir, msg, files = {}, who) => { clock += 5400; for (const f in files) write(dir, f, files[f]); sh(dir, 'add', '-A'); sh(dir, ...(who ? ['-c', 'user.name=' + who, '-c', `user.email=${who.toLowerCase()}@example.com`] : []), 'commit', '-q', '--allow-empty', '-m', msg); return sh(dir, 'rev-parse', 'HEAD'); };
const make = (name = 'repo') => { const d = path.join(root, `${++n}`, name); fs.mkdirSync(d, { recursive: true }); sh(d, 'init', '-q', '-b', 'main'); return d; };
const remote = d => { const r = path.join(root, `${++n}-remote.git`); sh(root, 'init', '-q', '--bare', '-b', 'main', r); sh(d, 'remote', 'add', 'origin', r); sh(d, 'push', '-q', '-u', 'origin', 'main'); return r; };
// A pretend GitHub and GitLab on this computer. Tokens "good-hub" and "good-lab" work, anything else is refused.
const hub = () => new Promise(done => {
  const made = [], calls = [], list = [], bare = name => { const d = make(name.split('/').pop()); commit(d, 'First release', { 'readme.txt': name + '\n' }); const to = path.join(path.dirname(remote(d)), 'hub', name + '.git'); sh(root, 'clone', '-q', '--bare', d, to); return to; };
  const add = (full, o = {}) => list.push({ full, private: false, fork: false, days: 1, url: bare(full), ...o });
  add('ton/moonlit-cafe', { private: true }); add('ton/dotfiles', { days: 40 }); add('ton/forked-lib', { fork: true, days: 90 }); add('cafe-team/menu-board', { private: true, days: 3 });
  const at = d => new Date(Date.now() - d * 864e5).toISOString();
  const server = require('http').createServer((q, r) => { let body = ''; q.on('data', x => { body += x; }); q.on('end', () => {
    const lab = q.url.startsWith('/gitlab'), u = new URL(q.url, 'http://x'), p = u.pathname.replace(/^\/\w+/, ''), say = (code, x) => { r.writeHead(code, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(x)); }; calls.push(q.method + ' ' + q.url);
    if (q.headers.authorization !== 'Bearer ' + (lab ? 'good-lab' : 'good-hub')) return say(401, { message: 'Bad credentials' });
    if (p === '/user') return say(200, lab ? { id: 7, username: 'ton-lab', name: 'Ton' } : { id: 42, login: 'ton', name: 'Ton' });
    if (q.method === 'POST') { const b = JSON.parse(body); if (b.name === 'dotfiles') return say(lab ? 400 : 422, { message: 'name already exists on this account' }); const url = path.join(root, `${++n}-${b.name}.git`); sh(root, 'init', '-q', '--bare', '-b', 'main', url); made.push({ ...b, url }); return say(201, lab ? { http_url_to_repo: url } : { clone_url: url }); }
    // the first page is full, so a second one must be asked for
    const page = +u.searchParams.get('page'), all = page === 1 ? list.concat(Array.from({ length: 100 - list.length }, (_x, i) => ({ full: 'cafe-team/old-' + i, days: 200 + i, url: 'none' }))) : page === 2 ? [{ full: 'ton/last-page', days: 900, url: 'none' }] : [];
    say(200, all.map(x => (lab ? { path_with_namespace: x.full, path: x.full.split('/').pop(), http_url_to_repo: x.url, visibility: x.private ? 'private' : 'public', last_activity_at: at(x.days) } : { full_name: x.full, name: x.full.split('/')[1], owner: { login: x.full.split('/')[0] }, clone_url: x.url, private: !!x.private, fork: !!x.fork, pushed_at: at(x.days) })));
  }); });
  const file = path.join(root, 'signins'); fs.appendFileSync(cfg, `[credential]\n\thelper = store --file='${file.replace(/\\/g, '/')}'\n`);
  server.listen(0, '127.0.0.1', () => done({ base: 'http://127.0.0.1:' + server.address().port, made, calls, file, signin: (host, user, token) => fs.appendFileSync(file, `https://${user}:${token}@${host}\n`), close: () => server.close() }));
});
const cleanup = () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
module.exports = { root, sh, write, read, has, commit, make, remote, hub, cleanup };
