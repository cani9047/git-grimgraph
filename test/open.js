'use strict';
// Opens the finished app with an empty profile, checks that its first page appears, and saves a picture of it.
// Usage: node test/open.js <the app's program file> <folder for the picture>
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const [program, shots] = process.argv.slice(2), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grimgraph-open-')), port = 9417, env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const p = spawn(program, ['--user-data-dir=' + dir, '--remote-debugging-port=' + port], { env, stdio: 'ignore' }), wait = ms => new Promise(r => setTimeout(r, ms));
const end = (code, text) => { console.log(text); p.kill(); process.exit(code); }; p.on('error', e => end(1, e.message)); setTimeout(() => end(1, 'The app did not open in time'), 60000);
(async () => {
  let page; while (!page) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch { /* still starting */ } }
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; }); let n = 0;
  const call = (method, params = {}) => new Promise(r => { const id = ++n; ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id === id) r(m.result); }); ws.send(JSON.stringify({ id, method, params })); });
  let seen = []; for (let i = 0; i < 40; i++) { await wait(400); const r = await call('Runtime.evaluate', { expression: 'JSON.stringify([S.version,S.git,S.page,document.body.innerText.length])' }); try { seen = JSON.parse(r.result.value); if (seen[3] > 50) break; } catch { /* not ready */ } }
  await wait(600); const s = await call('Page.captureScreenshot'); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, 'first-page.png'), Buffer.from(s.data, 'base64'));
  end(seen[0] && seen[1] && seen[2] === 'start' ? 0 : 1, 'Version, Git, page: ' + seen.join(', '));
})();
