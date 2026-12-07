const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { TOKEN, editorial } = require('./mock-arena.cjs');
const server = 'https://arena.example/training';
const credential = { server, token: TOKEN, expiresAt: null };
const url = server + '/api/v1/problems/1234/editorial';

test('editorial opening always revalidates, clears revoked content, respects cooldown and cancels stale responses', async () => {
  let current = credential, configured = server, now = Date.parse('2026-12-07T10:00:00Z'), input = '1234';
  let panel, panels = 0, calls = [], warnings = [];
  const fake = {
    ViewColumn: { Active: 1 }, Uri: { joinPath: (_root, ...parts) => parts.join('/') },
    window: {
      showWarningMessage: async message => { warnings.push(message); },
      showInputBox: async opts => { assert.equal(opts.validateInput('1234'), undefined); assert.ok(opts.validateInput('0')); return input; },
      createWebviewPanel(type, title, column, options) {
        assert.equal(type, 'nocaArena.editorial');
        assert.equal(column, 1);
        assert.equal(options.enableScripts, true);
        assert.deepEqual(options.localResourceRoots, ['media']);
        assert.equal(options.retainContextWhenHidden, undefined);
        panels++;
        let onDispose;
        panel = { title, webview: { cspSource: 'https://assets.example', asWebviewUri: name => 'https://assets.example/' + name },
          reveal() {}, onDidDispose(fn) { onDispose = fn; }, disposed: false, dispose() { this.disposed = true; onDispose(); } };
        return panel;
      }
    }
  };
  const load = Module._load;
  let Editorials;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ Editorials } = require('../out/editorial-flow'));
  } finally { Module._load = load; }
  const original = global.fetch;
  let response = async () => Response.json(editorial);
  global.fetch = async (requested, options) => {
    calls.push({ url: requested, options });
    assert.equal(requested, url);
    assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
    assert.equal(options.cache, 'no-store');
    return response(options);
  };
  const flow = new Editorials('extension', () => configured, async () => current, () => now);
  try {
    await flow.open();
    assert.equal(panels, 1);
    assert.equal(calls.length, 1);
    assert.match(panel.title, /Shortest Path/);
    assert.match(panel.webview.html, /id="editorial-data"/);
    assert.ok(!panel.webview.html.includes(TOKEN));
    response = async () => new Response('policy now never; private reason', { status: 404 });
    await flow.openReference(1234, server, credential);
    assert.equal(panels, 1, 'reveal existing panel but fetch again');
    assert.equal(calls.length, 2);
    assert.match(panel.webview.html, /Editorial not available/);
    assert.doesNotMatch(panel.webview.html, /Shortest Path|editorial-data|private reason/);
    assert.doesNotMatch(panel.title, /Shortest Path/);
    response = async () => Response.json({ ...editorial, title: 'New released title', editorial: 'new content', release_policy: 'after_ac' });
    await flow.openReference(1234, server);
    assert.match(panel.webview.html, /new content/);
    assert.doesNotMatch(panel.webview.html, /Shortest Path/);
    for (const [status, message] of [[401, /Token rejected/], [403, /editorials:read/], [422, /rejected the request/]]) {
      response = async () => new Response('private error', { status });
      await flow.open();
      assert.match(panel.webview.html, message);
      assert.doesNotMatch(panel.webview.html, /private error|editorial-data/);
    }
    response = async () => new Response('private error', { status: 429, headers: { 'Retry-After': '20' } });
    await flow.open();
    assert.match(panel.webview.html, /rate limit/);
    assert.match(panel.webview.html, /20 seconds/);
    const beforeCooldown = calls.length;
    await flow.open();
    assert.equal(calls.length, beforeCooldown);
    panel.dispose();
    now += 19000;
    await flow.open();
    assert.equal(calls.length, beforeCooldown);
    assert.match(panel.webview.html, /1 second/);
    now += 1000;
    response = async () => new Response('', { status: 503, headers: { 'Retry-After': new Date(now + 30000).toUTCString() } });
    await flow.open();
    assert.match(panel.webview.html, /temporarily unavailable/);
    assert.match(panel.webview.html, /30 seconds/);
    now += 30000;
    // A matching active request is coalesced; stale content was already cleared.
    let release, started;
    const ready = new Promise(resolve => { started = resolve; });
    response = () => new Promise(resolve => { release = resolve; started(); });
    const pending = flow.openReference(1234, server, credential);
    await ready;
    const count = calls.length;
    assert.doesNotMatch(panel.webview.html, /editorial-data/);
    await flow.openReference(1234, server, credential);
    assert.equal(calls.length, count);
    release(Response.json(editorial));
    await pending;
    assert.match(panel.webview.html, /editorial-data/);
    // Local workspace or old live reference cannot redirect credentials.
    const beforeWrong = calls.length;
    await flow.openReference(1234, 'https://other.example');
    await flow.openReference(1234, server, { ...credential, token: 'noca_at_' + 'b'.repeat(43) });
    assert.equal(calls.length, beforeWrong);
    assert.match(warnings.at(-1), /valid local Arena token/);
    assert.equal(panel.disposed, false);
    // If a delayed live action arrives after local token replacement, clear
    // panels for the previous credential without sending another request.
    current = { ...credential, token: 'noca_at_' + 'b'.repeat(43) };
    const oldPanel = panel;
    await flow.openReference(1234, server, credential);
    assert.equal(oldPanel.disposed, true);
    assert.equal(calls.length, beforeWrong);
    current = credential;
    const longTitle = '😀'.repeat(130);
    response = async () => Response.json({ ...editorial, title: longTitle });
    await flow.openReference(1234, server);
    assert.match(panel.title, /…$/u);
    assert.ok(!panel.title.includes(longTitle));
    assert.ok(panel.webview.html.includes(longTitle), 'editor keeps the full title');
    // Changing credentials during a request cancels it and prevents a late body from being shown.
    let stale;
    response = async options => {
      stale = panel; current = undefined; flow.dispose(); assert.equal(options.signal.aborted, true);
      return Response.json(editorial);
    };
    await flow.openReference(1234, server);
    assert.equal(stale.disposed, true);
    assert.doesNotMatch(stale.webview.html, /editorial-data/);
    await flow.open();
    assert.match(warnings.at(-1), /valid local Arena token/);
    current = credential;
    response = async () => { current = { ...credential, token: 'noca_at_' + 'b'.repeat(43) }; return Response.json(editorial); };
    await flow.openReference(1234, server);
    assert.equal(panel.disposed, true);
    assert.doesNotMatch(panel.webview.html, /editorial-data/);
    current = credential;
    configured = 'https://other.example';
    const beforeInvalid = calls.length;
    await flow.open();
    configured = server;
    current = { ...credential, expiresAt: now - 1 };
    await flow.open();
    current = credential;
    input = 'bad';
    await flow.open();
    input = undefined;
    await flow.open();
    assert.equal(calls.length, beforeInvalid);
  } finally { flow.dispose(); global.fetch = original; }
});
