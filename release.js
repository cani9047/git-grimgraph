'use strict';
// Puts the current code into live/, the copy that the desktop shortcut opens.
// Usage: npm run release          tests first, then raises the last version number
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const run = file => new Promise(done => { const p = spawn(process.execPath, file, { cwd: __dirname, windowsHide: true }); let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('close', code => done({ code, out })); });
(async () => {
  const shards = [0, 1, 2, 3].map(i => `test/shard-${i}.test.js`), results = await Promise.all([run(['--test', ...shards]), run(['test/ui-all.js'])]);
  const bad = results.filter(r => r.code); if (bad.length) { console.log(bad.map(r => r.out).join('\n').slice(-6000)); console.log('Tests failed, so nothing was released.'); process.exit(1); }
  const live = path.join(__dirname, 'live'), pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')), v = pkg.version.split('.'); v[2] = +v[2] + 1; pkg.version = v.join('.');
  for (const f of ['src', 'renderer', 'build/icon.png']) fs.cpSync(path.join(__dirname, f), path.join(live, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(__dirname, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  // Written last: a running app looks at this file to know that an update is complete.
  const file = path.join(live, 'package.json'), { name, productName, version, main } = pkg; fs.writeFileSync(file + '.tmp', JSON.stringify({ name, productName, version, main }, null, 2)); fs.renameSync(file + '.tmp', file);
  console.log('Released ' + pkg.version);
})();
