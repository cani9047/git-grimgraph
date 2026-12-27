'use strict';
// Runs every scenario in its own copy of the app, a few at a time so that the computer keeps up.
// Usage: node test/ui-all.js [folder for screenshots] [scenario,scenario]
const { spawn } = require('child_process'), path = require('path'), electron = require('electron');
const names = ['branches', 'accounts', 'menubar', 'menus', 'simple', 'history', 'tabs', 'rebase', 'onto', 'easy', 'review', 'labels', 'detailed', 'speed', 'lists', 'keys', 'start', 'lines', 'big'];
const queue = process.argv[3] ? process.argv[3].split(',') : names, limit = Math.max(2, Math.min(8, Math.floor(require('os').cpus().length / 2))); let bad = 0;
const one = n => new Promise(done => {
  const p = spawn(electron, [path.join(__dirname, 'ui.js'), n, process.argv[2] || ''], { windowsHide: true }), t0 = Date.now(); let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { if (!/DevTools|ERROR:|WARNING:/.test(d)) out += d; });
  const t = setTimeout(() => { out += `FAIL ${n}: took longer than 90 seconds\n`; p.kill(); }, 90000);
  // Only the scenario's own "ok" counts. A window that closes early also ends with code 0.
  p.on('close', c => { clearTimeout(t); const good = !c && out.split(/\r?\n/).includes('ok ' + n); if (!good) { bad++; if (!out.includes('FAIL ' + n)) out += `FAIL ${n}: closed before it finished\n`; } console.log(out.trim() + (good ? `  ${Math.round((Date.now() - t0) / 1000)}s` : '')); done(); });
});
(async () => { await Promise.all(Array.from({ length: limit }, async () => { while (queue.length) await one(queue.shift()); })); process.exit(bad ? 1 : 0); })();
