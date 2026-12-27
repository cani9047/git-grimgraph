'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeTheme, clipboard, screen, net } = require('electron');
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const { Repo, webOf } = require('./git'), { Host } = require('./hosts');
const mac = process.platform === 'darwin', win = process.platform === 'win32';

const DEFAULTS = { layout: '', theme: 'amethyst', text: 1, graph: true, graphWidth: 400, cloneDir: '', pullPreview: false, sideWidth: 300, treeWidth: 216, fileWidth: 340, topShare: 54, authorWidth: 110, dateWidth: 124, hashWidth: 66, lines: 'round', split: false, hideWs: false, folds: {}, autoFetch: true, editor: 'vscode', terminal: mac ? 'terminal' : 'powershell', git: '', recent: [], repos: [], tabs: [], accounts: [], bounds: null, maximized: false };
let settings = { ...DEFAULTS }, window = null, repo = null, watcher = null, cloning = null, timer = null, version = '';
const file = () => path.join(app.getPath('userData'), 'settings.json');
const load = () => { try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) }; } catch { /* first run */ } };
const save = () => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file() + '.tmp', JSON.stringify(settings, null, 2)); fs.renameSync(file() + '.tmp', file()); };
const git = () => settings.git || 'git';
const send = (name, data) => { if (window && !window.isDestroyed()) window.webContents.send('event', name, data); };
const progress = p => send('progress', p);

// Tell the page when something in the repository changes on disk.
function watch() {
  if (watcher) watcher.close(); watcher = null; if (!repo) return;
  let t = null;
  try {
    watcher = fs.watch(repo.root, { recursive: true }, (_e, f) => {
      const p = String(f || '').replace(/\\/g, '/');
      if (/^\.git\/(objects|grimgraph|lfs)(\/|$)/.test(p) || /\.lock$/.test(p) || /(^|\/)node_modules\//.test(p)) return;
      clearTimeout(t); t = setTimeout(() => send('changed'), 250);
    });
    watcher.on('error', () => {});
  } catch { /* the page also refreshes when its window gets focus */ }
}
const known = list => { settings.repos = [...new Set([...settings.repos, ...settings.recent, ...list])].slice(0, 500); };
// The account in a GitHub-style address, read straight from the config file so a long list opens at once.
function owner(p) {
  try { const m = /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(fs.readFileSync(path.join(p, '.git/config'), 'utf8')), u = m ? m[1] : ''; if (!/^(https?|ssh|git):\/\/|^[^/\\:]+@[^:]+:/.test(u)) return ''; return u.replace(/\/+$/, '').split(/[/:]/).filter(Boolean).slice(-2)[0] || ''; } catch { return ''; }
}
function findRepos(dir, depth = 3, out = []) {
  let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  if (list.some(e => e.name === '.git')) { out.push(dir); return out; }
  if (depth) for (const e of list) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules' && out.length < 300) findRepos(path.join(dir, e.name), depth - 1, out);
  return out;
}
function use(r) {
  repo = r; settings.recent = [r.root, ...settings.recent.filter(p => p !== r.root)].slice(0, 12); known([r.root]); save(); watch();
  return { root: r.root, name: path.basename(r.root) };
}
const folder = async title => { const r = await dialog.showOpenDialog(window, { title, properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; };
const recents = () => Promise.all(settings.recent.map(async p => {
  const r = { path: p, name: path.basename(p) };
  try { const s = await new Repo(p, git()).status(); return { ...r, files: s.files.length, ahead: s.ahead, behind: s.behind }; } catch { return { ...r, missing: true }; }
}));

// ---------- accounts ----------
// Only the name of the account is kept in the settings. The token stays with Git.
let signing = null;
const hostOf = (kind, host) => new Host(kind, host, { git: git(), cwd: app.getPath('home'), fetch: (...a) => net.fetch(...a), base: process.env.GRIMGRAPH_TEST ? process.env.GRIMGRAPH_API : '', onSpawn: p => { signing = p; } });
const accountOf = kind => settings.accounts.find(a => a.kind === kind), remember = a => { settings.accounts = [...settings.accounts.filter(x => x.kind !== a.kind), a]; save(); return a; };
async function tokenOf(kind) { const a = accountOf(kind), h = hostOf(kind, a && a.host), c = await h.saved(a && a.user !== undefined ? a.user : a && a.login); return { a, h, token: c && c.password, user: c && c.username }; }

const COLORS = { ink: ['#12151f', '#e9e5da'], metro: ['#0b2f73', '#ffffff'], pcb: ['#0a3327', '#f3f7ec'], cartridge: ['#d3dbb5', '#1b2413'], sashiko: ['#1b2c52', '#f6f2e6'], riso: ['#ffe3ee', '#241d5c'], fuji: ['#faf7fe', '#2b1a47'], amethyst: ['#1d1233', '#f5effd'] };
const overlay = () => { const c = COLORS[settings.theme] || COLORS.amethyst; return { color: c[0], symbolColor: c[1], height: Math.round(41 * settings.text) }; };
function look() {
  if (!window) return;
  const area = screen.getDisplayMatching(window.getBounds()).workAreaSize, w = Math.min(Math.round(960 * settings.text), area.width), h = Math.min(Math.round(600 * settings.text), area.height), [cw, ch] = window.getSize();
  window.setMinimumSize(w, h); if (cw < w || ch < h) window.setSize(Math.max(cw, w), Math.max(ch, h));
  window.webContents.setZoomFactor(settings.text); window.setBackgroundColor(overlay().color); if (win) window.setTitleBarOverlay(overlay()); }

const EDITORS = { vscode: 'vscode', cursor: 'cursor' };
const appApi = {
  async init() {
    try { version = await Repo.version(git()); } catch { version = ''; }
    return { settings, git: version, platform: process.platform, version: app.getVersion() };
  },
  set(key, value) {
    if (!(key in DEFAULTS) || ['recent', 'repos', 'accounts', 'bounds', 'maximized', 'git'].includes(key)) return;
    settings[key] = value; save(); if (key === 'theme' || key === 'text') look(); if (key === 'autoFetch') schedule();
  },
  recents,
  repos() { known([]); return settings.repos.map(p => ({ path: p, name: path.basename(p), owner: owner(p), used: settings.recent.indexOf(p), missing: !fs.existsSync(p) })); },
  async addAll(title) { const d = await folder(title); if (!d) return null; const had = new Set([...settings.repos, ...settings.recent]), list = findRepos(d).filter(p => !had.has(p)); known(list); save(); return list.length; },
  revealRepo(p) { if (settings.repos.includes(p)) return shell.openPath(p); },
  forget(p) { settings.recent = settings.recent.filter(x => x !== p); settings.repos = settings.repos.filter(x => x !== p); save(); },
  async open(p) { return use(await Repo.open(p, git())); },
  pickFolder: title => folder(title),
  async create(p) { return use(await Repo.init(p, git())); },
  async clone(url, parent) {
    const name = path.basename(String(url).trim().replace(/[\\/]+$/, '').split(/[/:\\]/).pop() || '', '.git');
    if (!name || name === '.' || name === '..') throw Object.assign(new Error('Enter a repository URL'), { kind: 'input' });
    if (!parent || !fs.existsSync(parent)) throw Object.assign(new Error('Choose a folder to save to'), { kind: 'input' });
    try { settings.cloneDir = parent; return use(await Repo.clone(String(url).trim(), path.join(parent, name), { onProgress: progress, onSpawn: p => { cloning = p; } }, git())); } finally { cloning = null; }
  },
  accounts: () => settings.accounts,
  // The repositories of an account. Someone who already signed in through Git is recognised by itself.
  async hostRepos(kind) {
    const { a, h, token, user } = await tokenOf(kind); if (!token || (a && a.out)) return { account: null };
    try { const me = a || remember({ ...await h.me(token), user }); return { account: me, repos: await h.repos(token) }; } catch (e) { if (e.kind === 'auth') return { account: null, expired: true }; throw e; }
  },
  async signIn(kind, host, token) { if (signing) signing.kill(); try { return remember(await hostOf(kind, host).signIn(token)); } finally { signing = null; } },
  cancelSignIn() { if (signing) signing.kill(); },
  async signOut(kind) { const { a, h, user } = await tokenOf(kind); await h.signOut(user); settings.accounts = settings.accounts.filter(x => x !== a); save(); return settings.accounts; },
  tokenPage: (kind, host) => shell.openExternal(hostOf(kind, host).tokenPage),
  async publish(kind, o) { if (!repo) return; const r = repo; if ((await r.remotes()).length) throw Object.assign(new Error('This repository already has a remote'), { kind: 'input' }); const { h, token } = await tokenOf(kind); if (!token) throw Object.assign(new Error('Your sign-in expired. Sign in again.'), { kind: 'auth' }); const made = await h.create(token, o); await r.addRemote(made.url); return made; },
  cancelClone() { if (cloning) cloning.kill(); },
  close() { repo = null; watch(); },
  restart() { app.relaunch(); app.quit(); },
  update: () => update,
  async pickGit() {
    const r = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: win ? [{ name: 'git.exe', extensions: ['exe'] }] : [] });
    if (r.canceled) return null; version = await Repo.version(r.filePaths[0]); settings.git = r.filePaths[0]; save(); return version;
  },
  getGit: () => shell.openExternal(mac ? 'https://git-scm.com/download/mac' : 'https://git-scm.com/download/win'),
  noreply: () => shell.openExternal('https://github.com/settings/emails'),
  // Opens the hosted page of this repository. The address always comes from its own remote.
  async web(kind, v = '') {
    const w = repo && webOf(await repo.remotes()); if (!w) throw Object.assign(new Error('This repository has no web page'), { kind: 'input' }); const x = String(v).split('/').map(encodeURIComponent).join('/'), lab = /gitlab/.test(w.host), bit = /bitbucket/.test(w.host);
    return shell.openExternal(w.url + ({ commit: lab ? '/-/commit/' + x : bit ? '/commits/' + x : '/commit/' + x, branch: lab ? '/-/tree/' + x : bit ? '/branch/' + x : '/tree/' + x, pr: lab ? '/-/merge_requests/new?merge_request%5Bsource_branch%5D=' + encodeURIComponent(v) : bit ? '/pull-requests/new?source=' + encodeURIComponent(v) : '/compare/' + x + '?expand=1' }[kind] || ''));
  },
  // The title bar shows these menus on Windows, where a hidden title bar has none of its own.
  // The page draws them itself, because a system menu keeps the mouse to itself and could not follow it to the next name.
  menus: () => Menu.getApplicationMenu().items.map(m => ({ label: m.label, items: m.submenu.items.map(i => (i.type === 'separator' ? null : { label: i.label, role: i.role || '', key: (i.accelerator || ROLE_KEYS[i.role] || '').replace('CmdOrCtrl', mac ? 'Cmd' : 'Ctrl') })) })),
  pickMenu(name, n) { const m = Menu.getApplicationMenu().items.find(k => k.label === name), i = m && m.submenu.items[n]; if (i && i.type !== 'separator') i.click({}, window, window.webContents); },
  popMenu(name, x, y) { const m = Menu.getApplicationMenu(), i = m.items.find(k => k.label === name), z = settings.text; (i ? i.submenu : m).popup({ window, x: Math.round(x * z), y: Math.round(y * z) }); },
  copy: text => clipboard.writeText(String(text)),
  info: () => clipboard.writeText(`Grimgraph ${app.getVersion()}\nGit ${version}\nElectron ${process.versions.electron}\n${process.platform} ${process.getSystemVersion()} ${process.arch}`),
  // Files are only ever handed to a code editor or shown in their folder, never run.
  edit(rel) {
    if (!repo) return; const full = rel ? repo.inside(rel) : repo.root, scheme = EDITORS[settings.editor];
    if (scheme) return shell.openExternal(`${scheme}://file/${encodeURI(full.replace(/\\/g, '/').replace(/^\//, '')).replace(/[#?]/g, encodeURIComponent)}`);
    if (rel) shell.showItemInFolder(full); else return shell.openPath(full);
  },
  reveal(rel) { if (!repo) return; if (rel) shell.showItemInFolder(repo.inside(rel)); else return shell.openPath(repo.root); },
  terminal() {
    if (!repo) return; const o = { cwd: repo.root, detached: true, stdio: 'ignore' };
    const p = mac ? spawn('open', ['-a', settings.terminal === 'iterm' ? 'iTerm' : 'Terminal', repo.root], o)
      : win ? (settings.terminal === 'wt' ? spawn('wt.exe', ['-d', repo.root], o) : spawn('cmd.exe', ['/c', 'start', '', settings.terminal === 'cmd' ? 'cmd.exe' : 'powershell.exe'], { ...o, windowsHide: true }))
        : spawn('x-terminal-emulator', [], o);
    p.on('error', () => send('toast', 'That terminal could not be opened')); p.unref();
  },
};
const REPO = new Set(['snapshot', 'workDiff', 'commitDiff', 'stashDiff', 'details', 'stashDetails', 'stage', 'unstage', 'pickLines', 'commit', 'commitFiles', 'undoCommit', 'reword', 'discard', 'stash', 'restoreStash', 'dropStash', 'activity', 'undo', 'lost', 'createBranch', 'switchTo', 'checkout', 'deleteBranch', 'previewMerge', 'previewPick', 'merge', 'cherryPick', 'revert', 'conflict', 'resolve', 'finish', 'rebasePlan', 'previewRebase', 'rebase', 'previewOnto', 'rebaseOnto', 'fetch', 'push', 'forcePush', 'pull', 'cancel', 'addRemote', 'resetTo', 'discardLines', 'blame', 'fileLog', 'ignore', 'createTag', 'deleteTag', 'pushTag', 'renameBranch', 'deleteRemote', 'identity', 'setIdentity']);
const answer = fn => async (e, name, args) => {
  if (e.senderFrame !== window.webContents.mainFrame) return { error: { message: 'Not allowed', kind: 'input' } };
  try { return { ok: await fn(name, args) }; } catch (x) { return { error: { message: x.message, kind: x.kind || 'app', detail: x.detail || '' } }; }
};
ipcMain.handle('app', answer((name, args) => { if (!Object.hasOwn(appApi, name)) throw new Error('Unknown action'); return appApi[name](...args); }));
ipcMain.handle('repo', answer((name, args) => {
  if (!REPO.has(name)) throw new Error('Unknown action');
  if (!repo) { if (name === 'identity') return new Repo(app.getPath('home'), git()).identity(); throw new Error('Open a repository first'); }
  if (['pushTag', 'deleteRemote'].includes(name)) return repo[name](args[0], { onProgress: progress });
  return ['fetch', 'push', 'forcePush'].includes(name) ? repo[name]({ onProgress: progress }) : repo[name](...args);
}));

// Run from a folder instead of an installer, the app notices when that folder gets a newer version.
let update = '';
function watchVersion() {
  if (app.isPackaged) return; const f = path.join(__dirname, '../package.json');
  fs.watchFile(f, { interval: 2000 }, () => { try { const v = JSON.parse(fs.readFileSync(f, 'utf8')).version; update = v && v !== app.getVersion() ? v : ''; send('update', update); } catch { /* being written, the next check sees it */ } });
}
function schedule() {
  clearInterval(timer); if (!settings.autoFetch) return;
  // Quiet: a background check never opens a sign-in window.
  timer = setInterval(() => { if (repo && !repo.net) repo.fetch({ env: { GCM_INTERACTIVE: 'never', GIT_ASKPASS: 'echo', SSH_ASKPASS: 'echo' } }).then(() => send('changed'), () => {}); }, 10 * 60000);
}
const ROLE_KEYS = { undo: 'Ctrl+Z', redo: 'Ctrl+Y', cut: 'Ctrl+X', copy: 'Ctrl+C', paste: 'Ctrl+V', selectall: 'Ctrl+A', togglefullscreen: 'F11', quit: 'Alt+F4', toggledevtools: 'Ctrl+Shift+I' };
function menu() {
  const go = (label, name, accelerator) => ({ label, accelerator, click: () => send('menu', name) }), line = { type: 'separator' };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [go('New Tab', 'newtab', 'CmdOrCtrl+T'), go('New Repository…', 'create', 'CmdOrCtrl+N'), go('Open Folder…', 'open', 'CmdOrCtrl+O'), go('Clone…', 'clone', 'CmdOrCtrl+Shift+O'), line, go('Settings', 'settings', 'CmdOrCtrl+,'), line, { role: mac ? 'close' : 'quit', label: mac ? undefined : 'Exit' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, line, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, line, go('Find Commits', 'find', 'CmdOrCtrl+F')] },
    { label: 'View', submenu: [go('Changes', 'changes', 'CmdOrCtrl+1'), go('History', 'history', 'CmdOrCtrl+2'), go('Stashes', 'stashes', 'CmdOrCtrl+3'), go('Activity', 'activity', 'CmdOrCtrl+4'), line, go('Switch Layout', 'layout', 'CmdOrCtrl+L'), go('Show or Hide Graph', 'graph', 'CmdOrCtrl+G'), line, go('Refresh', 'refresh', 'F5'), go('Larger Text', 'larger', 'CmdOrCtrl+='), go('Smaller Text', 'smaller', 'CmdOrCtrl+-'), go('Normal Text Size', 'normaltext', 'CmdOrCtrl+0'), line, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
    { label: 'Repository', submenu: [go('Fetch', 'fetch', 'CmdOrCtrl+Shift+T'), go('Pull', 'pull', 'CmdOrCtrl+Shift+P'), go('Push', 'push', 'CmdOrCtrl+P'), line, go('View on the Web', 'web', 'CmdOrCtrl+Shift+G'), go('Open in Editor', 'editor', 'CmdOrCtrl+Shift+A'), go('Open in Terminal', 'terminal', 'CmdOrCtrl+`'), go('Show Folder', 'reveal', 'CmdOrCtrl+Shift+F'), line, go('Stash Changes…', 'stash', 'CmdOrCtrl+Shift+S'), go('Discard All Changes…', 'discardall', 'CmdOrCtrl+Shift+Backspace')] },
    { label: 'Branch', submenu: [go('New Branch…', 'newbranch', 'CmdOrCtrl+Shift+N'), go('Switch Branch…', 'branchmenu', 'CmdOrCtrl+B'), go('Rename Branch…', 'renamebranch', 'CmdOrCtrl+Shift+R'), go('Delete Branch…', 'deletemenu', 'CmdOrCtrl+Shift+D'), line, go('Merge…', 'merge', 'CmdOrCtrl+Shift+M'), go('Rebase…', 'rebase', 'CmdOrCtrl+Shift+E'), line, go('Create Pull Request', 'pullrequest', 'CmdOrCtrl+R')] },
    ...(mac ? [{ role: 'windowMenu' }] : []),
    { label: 'Help', submenu: [go('Keyboard Shortcuts', 'shortcuts', 'CmdOrCtrl+/'), go('About Grimgraph', 'about')] },
  ]));
}
function create() {
  let b = settings.bounds || { width: 1360, height: 820 };
  // A saved position may belong to a monitor that is no longer connected.
  if (b.x !== undefined && !screen.getAllDisplays().some(d => b.x + 100 < d.workArea.x + d.workArea.width && b.x + b.width - 100 > d.workArea.x && b.y >= d.workArea.y - 10 && b.y + 40 < d.workArea.y + d.workArea.height)) b = { width: b.width, height: b.height };
  window = new BrowserWindow({
    ...b, minWidth: 960, minHeight: 600, show: false, title: 'Grimgraph', backgroundColor: overlay().color, icon: win ? path.join(__dirname, '../build/icon.png') : undefined,
    titleBarStyle: mac ? 'hiddenInset' : 'hidden', ...(win ? { titleBarOverlay: overlay() } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', e => e.preventDefault());
  window.webContents.on('did-finish-load', look);
  window.once('ready-to-show', () => { if (settings.maximized) window.maximize(); if (!process.env.GRIMGRAPH_HIDDEN) window.show(); });
  // Text boxes and selected text get the usual Cut, Copy and Paste. Everything else has a menu of its own.
  window.webContents.on('context-menu', (_e, p) => {
    const f = p.editFlags, sep = { type: 'separator' }; if (!p.isEditable && !p.selectionText.trim()) return;
    Menu.buildFromTemplate(p.isEditable ? [{ role: 'undo', enabled: f.canUndo }, { role: 'redo', enabled: f.canRedo }, sep, { role: 'cut', enabled: f.canCut }, { role: 'copy', enabled: f.canCopy }, { role: 'paste', enabled: f.canPaste }, sep, { role: 'selectAll' }] : [{ role: 'copy' }]).popup({ window });
  });
  window.on('focus', () => send('changed'));
  window.on('close', () => { settings.maximized = window.isMaximized(); save(); if (!window.isMaximized() && !window.isFullScreen()) { settings.bounds = window.getNormalBounds(); save(); } });
  window.on('closed', () => { window = null; });
  window.loadFile(path.join(__dirname, '../renderer/index.html'));
  return window;
}
if (!process.env.GRIMGRAPH_TEST && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(() => {
    if (win) app.setAppUserModelId('app.grimgraph.desktop');
    app.on('web-contents-created', (_e, c) => c.session.setPermissionRequestHandler((_w, _p, cb) => cb(false)));
    load(); nativeTheme.themeSource = 'system'; menu(); create(); schedule(); watchVersion();
    app.on('activate', () => { if (!window) create(); });
  });
  app.on('window-all-closed', () => { if (watcher) watcher.close(); if (!mac) app.quit(); });
}
