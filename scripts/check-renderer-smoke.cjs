// Optional real-browser check. Requires a local Chromium executable and Node 22+;
// no new npm dependencies. Uses only bundled assets and fabricated fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { renderEditorialView } = require('../out/editorial-view');
const { renderStatementView } = require('../out/statement-view');
const { readProblemPackage } = require('../out/problem-package');
const editorial = require('../tests/fixtures/editorial.json');

const root = path.resolve(__dirname, '..');
const browser = process.argv[2];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const types = { '.js': 'application/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };

async function connectCDP(port) {
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
  const target = targets.find(t => t.type === 'page');
  assert.ok(target, 'Chromium page target is available');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('CDP connection timed out')), 10000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(Error('CDP connection failed')); }, { once: true });
  });
  const pending = new Map();
  const requests = [], exceptions = [], logs = [];
  let id = 0;
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (request) {
      pending.delete(message.id); clearTimeout(request.timer);
      if (message.error) request.reject(Error('CDP operation failed')); else request.resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params);
    else if (message.method === 'Runtime.consoleAPICalled') logs.push(JSON.stringify(message.params.args));
    else if (message.method === 'Network.requestWillBeSent') requests.push(message.params.request.url);
  });
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => { pending.delete(n); reject(Error('CDP operation timed out: ' + method)); }, 10000);
      pending.set(n, { resolve, reject, timer });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  }
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  return { call, requests, exceptions, logs, close: () => ws.close(),
    evaluate: async expression => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value };
}

async function run() {
  if (!browser) throw Error('Pass a local Chromium executable: node scripts/check-renderer-smoke.cjs /path/to/chromium');
  const media = await fs.realpath(path.join(root, 'media'));
  const pages = new Map();
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    try {
      if (pages.has(pathname)) { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(pages.get(pathname)); return; }
      if (!pathname.startsWith('/assets/')) throw Error('missing');
      const file = await fs.realpath(path.resolve(media, pathname.slice('/assets/'.length)));
      if (!file.startsWith(media + path.sep)) throw Error('outside renderer assets');
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(await fs.readFile(file));
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let chrome, userData, cdp;
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const assets = { cspSource: origin, nonce: 'smoke-nonce', uri: name => origin + '/assets/' + name };
    pages.set('/editorial', renderEditorialView(editorial, assets));
    const archive = await fs.readFile(path.join(root, 'tests/fixtures/package-standard.zip'));
    pages.set('/statement', renderStatementView(await readProblemPackage(archive, 1234), assets, true, true, true));
    userData = await fs.mkdtemp(path.join(os.tmpdir(), 'noca-renderer-smoke-'));
    // Actual browser sandbox stays enabled; block DNS for any accidental remote request.
    chrome = spawn(browser, ['--headless', '--disable-background-networking', '--disable-gpu', '--disable-dev-shm-usage',
      '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
      '--user-data-dir=' + userData, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '', port, launchError;
    chrome.on('error', error => { launchError = error; });
    chrome.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-16384);
      port ??= stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
    });
    for (let i = 0; i < 200 && !port && chrome.exitCode === null && !launchError; i++) await delay(50);
    assert.ok(port, 'Chromium debug port is available; check the executable and browser sandbox');
    cdp = await connectCDP(port);
    for (const route of pages.keys()) {
      await cdp.call('Page.navigate', { url: origin + route });
      let state;
      for (let i = 0; i < 300; i++) {
        await delay(100);
        state = await cdp.evaluate(`(() => ({
          body: document.querySelector('#${route === '/editorial' ? 'editorial' : 'statement'}')?.innerHTML || '',
          math: !!document.querySelector('.katex'), mermaid: !!document.querySelector('img[alt="Mermaid diagram"]'),
          graphviz: !!document.querySelector('img[alt="Graphviz diagram"]'), fallback: !!document.querySelector('.diagram-fallback'),
          directive: !!document.querySelector('table.noca-markdown-table-align-center'),
          note: document.querySelector('#render-note')?.textContent, active: !!window.editorialActive,
          button: !!document.querySelector('#open-editorial')
        }))()`);
        if (state?.body && (route === '/editorial' ? state.mermaid && state.graphviz && state.fallback : state.graphviz)) break;
      }
      assert.ok(state?.body, 'Markdown rendered');
      assert.equal(state.active, false, 'fixture HTML did not execute');
      assert.equal(state.note, '', 'no renderer-level failure');
      assert.ok(state.math, 'KaTeX rendered');
      assert.ok(state.graphviz, 'Graphviz rendered');
      if (route === '/editorial') {
        assert.ok(state.mermaid && state.fallback && state.directive, 'Mermaid, diagram fallback and presentation directive rendered');
        assert.ok(state.body.includes('dynamic programming') && state.body.includes('language-cpp') && state.body.includes('<table'));
        assert.ok(state.body.includes('[Image not loaded: external illustration]') && state.body.includes('[Link not opened]'));
        assert.doesNotMatch(state.body, /<script\b|onerror=|<a\b|src="https?:\/\/|href=/i);
      } else { assert.ok(state.button, 'statement editorial action retained'); }
      console.log(route + ': Markdown, math and diagrams verified');
    }
    assert.ok(cdp.requests.every(url => url.startsWith(origin + '/') || url.startsWith('data:') || url.startsWith('blob:') || url === 'about:blank'),
      'no external resource requests');
    assert.equal(cdp.exceptions.length, 0, 'no uncaught JavaScript exceptions');
    assert.ok(!cdp.logs.some(line => line.includes('NOCA_PRIVATE_DIAGRAM_MARKER')), 'private fixture diagram not logged');
    console.log('Renderer browser smoke passed (local fixtures, no remote requests).');
  } finally {
    cdp?.close();
    if (chrome && chrome.exitCode === null) {
      chrome.kill();
      await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), delay(1000)]);
    }
    server.close();
    if (userData) await fs.rm(userData, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
