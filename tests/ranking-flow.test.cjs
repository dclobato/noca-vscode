const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { TOKEN, ranking } = require('./mock-arena.cjs');

test('ranking panel refresh, rate limits, profile navigation and credential lifecycle', async () => {
  const server = 'https://arena.example/training';
  const credential = { token: TOKEN, server, expiresAt: null };
  let current = credential, configured = server, now = Date.parse('2026-12-07T10:00:00Z');
  let panel, panels = 0, opened = [], calls = [], warnings = [];
  const fake = {
    ViewColumn: { Active: 1 }, Uri: { parse: value => value },
    env: { openExternal: async url => { opened.push(url); } },
    window: {
      showWarningMessage: async message => { warnings.push(message); },
      createWebviewPanel(type, title, column, options) {
        assert.equal(type, 'nocaArena.ranking');
        assert.equal(title, 'NOCA Arena: My Ranking');
        assert.equal(column, 1);
        assert.equal(options.enableScripts, true);
        assert.deepEqual(options.localResourceRoots, []);
        panels++;
        let onDispose, onMessage;
        panel = { webview: { onDidReceiveMessage(fn) { onMessage = fn; return { dispose() {} }; } },
          reveal() {}, onDidDispose(fn) { onDispose = fn; }, disposed: false,
          dispose() { this.disposed = true; onDispose(); },
          send(message) { onMessage(message); } };
        return panel;
      }
    }
  };
  let Rankings;
  const load = Module._load;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ Rankings } = require('../out/ranking-flow'));
  } finally { Module._load = load; }
  const original = global.fetch;
  let response = async () => Response.json(ranking);
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    assert.equal(url, server + '/api/v1/ranking/me');
    assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
    assert.equal(options.cache, 'no-store');
    return response(options);
  };
  const flow = new Rankings(() => configured, async () => current, () => now);
  const viewId = () => panel.webview.html.match(/const viewId = "([^"]+)"/)[1];
  const send = async message => {
    panel.send({ viewId: viewId(), ...message });
    await new Promise(resolve => setImmediate(resolve));
  };
  try {
    await flow.open();
    assert.equal(panels, 1);
    assert.equal(calls.length, 1);
    assert.match(panel.webview.html, /Example Student/);
    assert.ok(!panel.webview.html.includes(TOKEN));
    const firstView = viewId();
    await send({ type: 'openProfile', index: 0 });
    assert.deepEqual(opened, [ranking.above[0].profile_url]);
    await send({ type: 'openProfile', index: 9000 });
    await send({ type: 'openProfile', index: -1 });
    await send({ type: 'openProfile', url: 'https://attacker.example' });
    assert.equal(opened.length, 1);
    await send({ type: 'refresh' });
    assert.equal(calls.length, 2);
    assert.equal(panels, 1);
    await send({ type: 'openProfile', index: 0, viewId: firstView });
    assert.equal(opened.length, 1, 'stale webview message cannot navigate');

    response = async () => new Response('private internal error', { status: 429, headers: { 'Retry-After': '20' } });
    await send({ type: 'refresh' });
    assert.equal(calls.length, 3);
    assert.match(panel.webview.html, /rate limit/);
    assert.match(panel.webview.html, /20 seconds/);
    assert.doesNotMatch(panel.webview.html, /private internal error|Example Student/);
    await send({ type: 'refresh' });
    assert.equal(calls.length, 3);
    panel.dispose();
    now += 19000;
    await flow.open();
    assert.equal(calls.length, 3, 'closing panel must not bypass Retry-After');
    assert.match(panel.webview.html, /1 second/);
    now += 1000;
    response = async () => new Response('', { status: 503, headers: { 'Retry-After': new Date(now + 30000).toUTCString() } });
    await send({ type: 'refresh' });
    assert.equal(calls.length, 4);
    assert.match(panel.webview.html, /temporarily unavailable/);
    assert.match(panel.webview.html, /30 seconds/);
    now += 29000;
    await flow.open();
    assert.equal(calls.length, 4);
    now += 1000;
    response = async () => new Response('', { status: 403 });
    await flow.open();
    assert.equal(calls.length, 5);
    assert.match(panel.webview.html, /ranking:read/);
    assert.match(panel.webview.html, /profile:read is not required/);
    response = async () => new Response('', { status: 401 });
    await flow.open();
    assert.match(panel.webview.html, /Token rejected/);
    response = async () => Response.json({});
    await flow.open();
    assert.match(panel.webview.html, /Your ranking is not available/);

    // Replacing or removing credentials while the request is running cancels it.
    let stalePanel;
    response = async options => {
      stalePanel = panel;
      current = undefined;
      flow.dispose();
      assert.equal(options.signal.aborted, true);
      return Response.json(ranking);
    };
    await flow.open();
    assert.equal(stalePanel.disposed, true);
    assert.doesNotMatch(stalePanel.webview.html, /Example Student/);
    await flow.open();
    assert.match(warnings.at(-1), /Configure a valid local Arena token/);

    current = credential;
    response = async () => { current = { ...credential, token: 'noca_at_' + 'b'.repeat(43) }; return Response.json(ranking); };
    await flow.open();
    assert.equal(panel.disposed, true, 'a changed credential prevents rendering even without an event');
    assert.doesNotMatch(panel.webview.html, /Example Student/);
    current = credential;
    configured = 'https://other.example';
    const callsBefore = calls.length;
    await flow.open();
    assert.equal(calls.length, callsBefore);
    configured = server;
    current = { ...credential, expiresAt: now - 1 };
    await flow.open();
    assert.equal(calls.length, callsBefore);
  } finally { flow.dispose(); global.fetch = original; }
});
