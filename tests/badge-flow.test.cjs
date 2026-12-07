const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { TOKEN, badges, PNG, SUBMISSION_ID, mockArena } = require('./mock-arena.cjs');

const server = 'https://arena.example/training';
const credential = { token: TOKEN, server, expiresAt: null };
const endpoint = server + '/api/v1/users/me/badges';
const otherServer = 'https://other.example/training';
const empty = { computed_at: null, total: 0, items: [] };

test('badges panel refresh, revocation, independent actions, image fallback, cooldown and credential lifecycle', async () => {
  let current = credential, configured = server, now = Date.parse('2026-12-07T10:00:00Z');
  let panel, panels = 0, calls = [], actions = [], warnings = [], sourceWait;
  const fake = {
    ViewColumn: { Active: 1 },
    window: {
      showWarningMessage: async message => { warnings.push(message); },
      createWebviewPanel(type, title, column, options) {
        assert.equal(type, 'nocaArena.badges');
        assert.equal(title, 'NOCA Arena: My Badges');
        assert.equal(column, 1);
        assert.equal(options.enableScripts, true);
        assert.equal(options.retainContextWhenHidden, undefined);
        assert.deepEqual(options.localResourceRoots, []);
        panels++;
        let onDispose, onMessage;
        panel = { webview: { onDidReceiveMessage(fn) { onMessage = fn; return { dispose() {} }; } },
          reveal() {}, onDidDispose(fn) { onDispose = fn; }, disposed: false,
          dispose() { this.disposed = true; onDispose(); }, send(message) { onMessage(message); } };
        return panel;
      }
    }
  };
  let Badges;
  const load = Module._load;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ Badges } = require('../out/badge-flow'));
  } finally { Module._load = load; }
  const original = global.fetch;
  let response = async () => Response.json(badges);
  let imageResponse = async url => url === badges.items[1].image_url
    ? new Response('', { status: 404 }) : new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (url === endpoint || url === otherServer + '/api/v1/users/me/badges') {
      assert.equal(options.headers.Authorization, 'Bearer ' + current.token);
      return response(options);
    }
    assert.ok(badges.items.some(b => b.image_url === url));
    assert.deepEqual(options.headers, { Accept: 'image/png' });
    return imageResponse(url, options);
  };
  const flow = new Badges(() => configured, async () => current, {
    openProblem: async (n, bound) => actions.push(['problem', n, bound]),
    openVerdict: async (id, bound) => actions.push(['verdict', id, bound]),
    retrieveSource: async (id, bound) => { actions.push(['source', id, bound]); await sourceWait; }
  }, () => now);
  const viewId = () => panel.webview.html.match(/const viewId = "([^"]+)"/)[1];
  const send = async message => { panel.send({ viewId: viewId(), ...message }); await new Promise(resolve => setImmediate(resolve)); };
  const requests = () => calls.filter(c => c.url === endpoint).length;
  try {
    await flow.open();
    assert.equal(panels, 1);
    assert.equal(requests(), 1);
    assert.equal(calls.length, 4);
    assert.match(panel.webview.html, /My Badges/);
    assert.match(panel.webview.html, /One Shot/);
    assert.match(panel.webview.html, /Hello, World!/);
    assert.equal((panel.webview.html.match(/<img alt="" data-image="/g) || []).length, 2);
    assert.match(panel.webview.html, /Image unavailable/);
    assert.ok(!panel.webview.html.includes(TOKEN));
    const firstView = viewId();
    await send({ type: 'openProblem', index: 0, arena_number: 9999 });
    await send({ type: 'openVerdict', index: 1, submission_id: 'invalid' });
    await send({ type: 'retrieveSource', index: 2 });
    assert.deepEqual(actions, [['problem', 1250, credential], ['verdict', SUBMISSION_ID, credential], ['source', SUBMISSION_ID, credential]]);
    await send({ type: 'retrieveSource', index: 9000 });
    await send({ type: 'openProblem', index: -1 });
    await send({ type: 'openVerdict', index: 0.5 });
    await send({ type: 'openExternal', index: 0 });
    await send({ type: 'openVerdict', submission_id: SUBMISSION_ID });
    assert.equal(actions.length, 3);
    // Revocation and reference changes are based only on the latest response.
    response = async () => Response.json({ ...badges, total: 1, items: [{ ...badges.items[1], submission_id: badges.items[0].submission_id }] });
    await send({ type: 'refresh' });
    assert.equal(requests(), 2);
    assert.doesNotMatch(panel.webview.html, /One Shot|Marathon/);
    assert.match(panel.webview.html, /<strong>1<\/strong>/);
    await send({ type: 'retrieveSource', index: 0, viewId: firstView });
    assert.equal(actions.length, 3);
    await send({ type: 'retrieveSource', index: 0 });
    assert.deepEqual(actions.at(-1), ['source', badges.items[0].submission_id, credential]);
    response = async () => Response.json(empty);
    await send({ type: 'refresh' });
    assert.match(panel.webview.html, /No achievements yet/);
    assert.doesNotMatch(panel.webview.html, /Hello, World!/);
    await send({ type: 'openProblem', index: 0 });
    assert.equal(actions.length, 4);

    response = async () => new Response('private error body', { status: 429, headers: { 'Retry-After': '20' } });
    await send({ type: 'refresh' });
    assert.equal(requests(), 4);
    assert.match(panel.webview.html, /rate limit/);
    assert.match(panel.webview.html, /20 seconds/);
    assert.doesNotMatch(panel.webview.html, /private error body|Hello, World!/);
    await send({ type: 'refresh' });
    assert.equal(requests(), 4);
    // Same deployment retains the shared-user cooldown across token changes.
    current = { ...credential, token: 'noca_at_' + 'b'.repeat(43) };
    await flow.open();
    assert.equal(requests(), 4);
    assert.match(panel.webview.html, /20 seconds/);
    // Different deployments do not inherit that cooldown.
    current = { ...credential, server: otherServer };
    configured = otherServer;
    response = async () => Response.json(empty);
    await flow.open();
    assert.ok(calls.some(c => c.url === otherServer + '/api/v1/users/me/badges'));
    assert.match(panel.webview.html, /No achievements yet/);
    panel.dispose();
    current = credential;
    configured = server;
    now += 19000;
    await flow.open();
    assert.equal(requests(), 4);
    assert.match(panel.webview.html, /1 second/);
    now += 1000;
    response = async () => new Response('', { status: 503, headers: { 'Retry-After': new Date(now + 30000).toUTCString() } });
    await send({ type: 'refresh' });
    assert.match(panel.webview.html, /temporarily unavailable/);
    assert.match(panel.webview.html, /30 seconds/);
    now += 30000;
    response = async () => new Response('', { status: 403 });
    await flow.open();
    assert.match(panel.webview.html, /badges:read/);
    assert.match(panel.webview.html, /profile:read and ranking:read are not required/);
    response = async () => new Response('', { status: 401 });
    await flow.open();
    assert.match(panel.webview.html, /Token rejected/);
    response = async () => Response.json({});
    await flow.open();
    assert.match(panel.webview.html, /unexpected badges response/);

    // A second open/refresh coalesces while the authenticated list is pending.
    let release, started;
    const ready = new Promise(resolve => { started = resolve; });
    response = () => new Promise(resolve => { release = resolve; started(); });
    const pending = flow.open();
    await ready;
    const count = requests();
    await flow.open();
    await send({ type: 'refresh' });
    await send({ type: 'retrieveSource', index: 0 });
    assert.equal(requests(), count);
    assert.equal(actions.length, 4);
    release(Response.json(badges));
    await pending;
    assert.match(panel.webview.html, /One Shot/);
    // Reopening an already loaded panel explicitly refreshes and binds new actions.
    const beforeReopen = viewId();
    response = async () => Response.json(badges);
    await flow.open();
    assert.notEqual(viewId(), beforeReopen);
    await send({ type: 'retrieveSource', index: 1, viewId: beforeReopen });
    assert.equal(actions.length, 4);
    let releaseAction;
    sourceWait = new Promise(resolve => { releaseAction = resolve; });
    await send({ type: 'retrieveSource', index: 1 });
    // Two badges reference the same submission; neither index can start a duplicate.
    await send({ type: 'retrieveSource', index: 2 });
    assert.equal(actions.length, 5);
    assert.match(warnings.at(-1), /already in progress/);
    await flow.open();
    await send({ type: 'retrieveSource', index: 1 });
    assert.equal(actions.length, 5, 'lock survives a refresh of the same session');
    releaseAction();
    sourceWait = undefined;
    await new Promise(resolve => setImmediate(resolve));
    await send({ type: 'retrieveSource', index: 1 });
    assert.equal(actions.length, 6, 'completed action is available again');

    // Credential changes in the list request prevent any images/render.
    let stalePanel;
    response = async options => {
      stalePanel = panel; current = undefined; flow.dispose();
      assert.equal(options.signal.aborted, true);
      return Response.json(badges);
    };
    const beforeDispose = calls.length;
    await flow.open();
    assert.equal(calls.length, beforeDispose + 1);
    assert.equal(stalePanel.disposed, true);
    assert.doesNotMatch(stalePanel.webview.html, /One Shot/);
    await flow.open();
    assert.match(warnings.at(-1), /Configure a valid local Arena token/);
    current = credential;
    response = async () => Response.json(badges);
    imageResponse = async (_url, options) => {
      current = undefined; flow.dispose(); assert.equal(options.signal.aborted, true);
      return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
    };
    await flow.open();
    assert.equal(panel.disposed, true);
    assert.doesNotMatch(panel.webview.html, /One Shot/);
    current = credential;
    response = async () => { current = { ...credential, token: 'noca_at_' + 'b'.repeat(43) }; return Response.json(badges); };
    await flow.open();
    assert.equal(panel.disposed, true);
    assert.doesNotMatch(panel.webview.html, /One Shot/);
    current = credential;
    configured = 'https://other.example';
    const beforeInvalid = calls.length;
    await flow.open();
    assert.equal(calls.length, beforeInvalid);
    configured = server;
    current = { ...credential, expiresAt: now - 1 };
    await flow.open();
    assert.equal(calls.length, beforeInvalid);
  } finally { flow.dispose(); global.fetch = original; }
});

test('direct problem reference uses the package capability without a catalogue or profile request', async () => {
  let ProblemBrowser;
  const load = Module._load;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? {} : load.call(this, name, ...args); };
    ({ ProblemBrowser } = require('../out/problem-browser'));
  } finally { Module._load = load; }
  let current = credential;
  let opened = 0;
  const statements = { async open(n, host, client, valid) {
    assert.equal(n, 1234);
    assert.equal(host, server);
    assert.equal(await valid(), true);
    await client.getProblemPackage(n);
    opened++;
  }, dispose() {} };
  const flow = new ProblemBrowser(() => server, async () => current, statements);
  const original = global.fetch;
  const mock = mockArena({ prefix: '/training', capabilities: ['problems:package'] });
  global.fetch = mock.transport;
  try {
    await flow.openProblem(1234, credential);
    assert.equal(opened, 1);
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].url, server + '/api/v1/problems/1234/package');
    await flow.openProblem(-1, credential);
    current = undefined;
    await flow.openProblem(1234, credential);
    assert.equal(mock.calls.length, 1);
  } finally { flow.dispose(); global.fetch = original; }
});
