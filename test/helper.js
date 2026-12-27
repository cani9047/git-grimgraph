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
const cleanup = () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
module.exports = { root, sh, write, read, has, commit, make, remote, cleanup };
