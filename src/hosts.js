'use strict';
// Signing in to GitHub and GitLab, listing repositories there, and creating new ones.
// The sign-in itself belongs to Git: its credential helper opens the browser and keeps the token in the
// system's own safe place. This file asks Git for the token, uses it, and never writes it anywhere else.
const { run, GitError } = require('./git');
const fail = (kind, msg) => { throw new GitError(msg, kind); };
const HOSTS = { github: { name: 'GitHub', host: 'github.com' }, gitlab: { name: 'GitLab', host: 'gitlab.com' } };
const seconds = s => Math.floor(Date.parse(s || 0) / 1000) || 0;

function cleanHost(kind, host) {
  const h = String(host || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') || HOSTS[kind].host;
  if (!/^[a-z0-9.-]+(:\d+)?$/.test(h)) fail('input', 'Enter the address of the server'); return h;
}

class Host {
  constructor(kind, host, o) { if (!Object.hasOwn(HOSTS, kind)) fail('input', 'Unknown service'); this.kind = kind; this.host = cleanHost(kind, kind === 'github' ? '' : host); this.o = o; }
  get base() { return this.o.base ? `${this.o.base}/${this.kind}` : this.kind === 'github' ? 'https://api.github.com' : `https://${this.host}/api/v4`; }
  get tokenPage() { return this.kind === 'github' ? 'https://github.com/settings/tokens/new?description=Grimgraph&scopes=repo,workflow' : `https://${this.host}/-/user_settings/personal_access_tokens?name=Grimgraph&scopes=api`; }
  async credential(action, extra = {}, ask = false) {
    const input = Object.entries({ protocol: 'https', host: this.host, ...extra }).filter(([, v]) => v).map(([k, v]) => { if (/[\r\n\0]/.test(v)) fail('input', 'That token is not valid'); return `${k}=${v}\n`; }).join('') + '\n';
    const env = { GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: ask ? 'auto' : 'never' }, { out } = await run(this.o.git, this.o.cwd, ['-c', 'core.askPass=', 'credential', action], { input, env, onSpawn: ask ? this.o.onSpawn : undefined });
    return Object.fromEntries(out.split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  }
  // What Git already remembers for this server, without opening anything.
  async saved(login) { try { const c = await this.credential('fill', { username: login }); return c.password ? c : null; } catch { return null; }
  }
  async call(token, path, body) {
    let r; try { r = await this.o.fetch(this.base + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000), headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'User-Agent': 'Grimgraph', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
    catch { fail('network', `Can’t reach ${this.host}. Check your internet connection.`); }
    const text = await r.text(); let data = null; try { data = JSON.parse(text); } catch { /* not an answer from the API */ }
    if (r.status === 401) fail('auth', 'Your sign-in expired. Sign in again.');
    if (r.status === 403 || r.status === 429) fail('denied', r.headers.get('x-ratelimit-remaining') === '0' || r.status === 429 ? 'Too many requests. Try again in a while.' : 'This sign-in isn’t allowed to do that.');
    if (!r.ok) { const e = new GitError(`${HOSTS[this.kind].name} answered with an error (${r.status})`, 'host', text.slice(0, 2000)); e.status = r.status; throw e; }
    if (data === null) fail('host', `${this.host} didn’t answer like ${HOSTS[this.kind].name}`); return data;
  }
  async me(token) {
    const u = await this.call(token, '/user'), gh = this.kind === 'github', login = gh ? u.login : u.username; if (!login) fail('host', `${this.host} didn’t answer like ${HOSTS[this.kind].name}`);
    return { kind: this.kind, host: this.host, login, name: u.name || login, noreply: gh ? `${u.id}+${login}@users.noreply.github.com` : `${u.id}-${login}@users.noreply.${this.host}` };
  }
  // With a token: checks it and hands it to Git to keep. Without: Git opens the sign-in page in the browser.
  async signIn(token) {
    if (token) { const t = String(token).trim(), a = await this.me(t).catch(e => { if (e.kind === 'auth') fail('input', 'That token doesn’t work. Check that you copied all of it.'); throw e; }); await this.credential('approve', { username: a.login, password: t }).catch(() => {}); if (!await this.saved(a.login)) fail('input', 'Git has nowhere to keep this sign-in. Install Git Credential Manager first.'); return a; }
    for (let i = 0; ; i++) {
      let c; try { c = await this.credential('fill', {}, true); } catch (e) { if (['canceled', 'nogit'].includes(e.kind)) throw e; fail('signin', 'Sign-in didn’t finish. Try again, or use a token instead.'); }
      if (!c.password) fail('signin', 'Sign-in didn’t finish. Try again, or use a token instead.');
      try { const a = await this.me(c.password); await this.credential('approve', { username: c.username, password: c.password }).catch(() => {}); return { ...a, user: c.username }; }
      catch (e) { if (e.kind !== 'auth' || i) throw e; await this.credential('reject', { username: c.username, password: c.password }).catch(() => {}); }
    }
  }
  async signOut(user) { const c = await this.saved(user); if (c) await this.credential('reject', { username: c.username, password: c.password }); }
  async repos(token) {
    const gh = this.kind === 'github', out = [];
    for (let page = 1; page <= 30; page++) {
      const l = await this.call(token, gh ? `/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member` : `/projects?membership=true&per_page=100&page=${page}&order_by=last_activity_at`); if (!Array.isArray(l)) break;
      for (const r of l) out.push(gh ? { full: r.full_name, name: r.name, owner: r.owner.login, url: r.clone_url, hidden: !!r.private, fork: !!r.fork, time: seconds(r.pushed_at), about: r.description || '' } : { full: r.path_with_namespace, name: r.path, owner: r.path_with_namespace.slice(0, r.path_with_namespace.lastIndexOf('/')), url: r.http_url_to_repo, hidden: r.visibility !== 'public', fork: !!r.forked_from_project, time: seconds(r.last_activity_at), about: r.description || '' });
      if (l.length < 100) break;
    }
    return out;
  }
  async create(token, { name, about, hidden }) {
    const gh = this.kind === 'github'; name = String(name).trim().replace(/[^\w.-]+/g, '-'); if (!/[A-Za-z0-9]/.test(name)) fail('input', 'Use letters and numbers in the name');
    try { const r = await this.call(token, gh ? '/user/repos' : '/projects', gh ? { name, description: about, private: !!hidden } : { name, path: name, description: about, visibility: hidden ? 'private' : 'public' }); return { url: gh ? r.clone_url : r.http_url_to_repo, name }; }
    catch (e) { if (e.status === 422 || e.status === 400) fail('input', /already|taken/i.test(e.detail) ? `You already have a repository named ${name}` : `${HOSTS[this.kind].name} didn’t accept this name`); throw e; }
  }
}
module.exports = { Host, HOSTS };
