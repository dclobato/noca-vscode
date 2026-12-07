const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { TOKEN, mockArena } = require('./mock-arena.cjs');
const { CREDENTIAL_KEY } = require('../out/credentials');

test('configuration UI preselects two hours, permits forever, and removes token', async () => {
  const commands = new Map();
  const secrets = new Map();
  let server;
  let selected = 2;
  let picker;
  let passwordMasked = false;
  let panel;
  let rankingPanel;
  let badgesPanel;
  let editorialPanel;
  let panelDisposed = false;
  const status = { show() {}, dispose() {} };
  const fake = {
    StatusBarAlignment: { Right: 1 },
    ViewColumn: { Active: 1 },
    ConfigurationTarget: { Global: 1 },
    Uri: { joinPath: (_root, ...parts) => parts.join('/') },
    window: {
      createStatusBarItem: () => status,
      registerTreeDataProvider: () => ({ dispose() {} }),
      createWebviewPanel(id, _title, _column, options) {
        assert.equal(options.enableScripts, id === 'nocaArena.ranking' || id === 'nocaArena.badges' || id === 'nocaArena.editorial');
        assert.deepEqual(options.localResourceRoots, id === 'nocaArena.editorial' ? ['media'] : []);
        let onDispose;
        if (id === 'nocaArena.ranking') {
          rankingPanel = { webview: { onDidReceiveMessage: () => ({ dispose() {} }) }, disposed: false,
            reveal() {}, onDidDispose(fn) { onDispose = fn; }, dispose() { this.disposed = true; onDispose?.(); } };
          return rankingPanel;
        }
        if (id === 'nocaArena.badges') {
          badgesPanel = { webview: { onDidReceiveMessage: () => ({ dispose() {} }) }, disposed: false,
            reveal() {}, onDidDispose(fn) { onDispose = fn; }, dispose() { this.disposed = true; onDispose?.(); } };
          return badgesPanel;
        }
        if (id === 'nocaArena.editorial') {
          editorialPanel = { webview: { cspSource: 'https://assets.example', asWebviewUri: path => 'https://assets.example/' + path }, disposed: false,
            reveal() {}, onDidDispose(fn) { onDispose = fn; }, dispose() { this.disposed = true; onDispose?.(); } };
          return editorialPanel;
        }
        panelDisposed = false;
        panel = { webview: {}, reveal() {}, onDidDispose(fn) { onDispose = fn; },
          dispose() { panelDisposed = true; onDispose?.(); } };
        return panel;
      },
      createQuickPick() {
        let onAccept, onHide;
        picker = {
          selectedItems: [],
          onDidAccept(fn) { onAccept = fn; },
          onDidHide(fn) { onHide = fn; },
          show() {
            assert.equal(this.activeItems[0].hours, 2);
            this.selectedItems = this.items.filter(item => item.hours === selected);
            onAccept();
          },
          hide() { onHide(); },
          dispose() {}
        };
        return picker;
      },
      async showInputBox(options) {
        if (options.password) { passwordMasked = true; return TOKEN; }
        if (options.title === 'NOCA Arena: Open Editorial') return '1234';
        return 'https://arena.example';
      },
      async showInformationMessage() {},
      async showErrorMessage() { assert.fail('Unexpected UI error'); },
      async showWarningMessage(message) { assert.fail(message); }
    },
    workspace: {
      onDidGrantWorkspaceTrust: () => ({ dispose() {} }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      getConfiguration: () => ({
        inspect: () => ({ globalValue: server, workspaceValue: 'https://wrong.example' }),
        update: async (_, value, target) => { assert.equal(target, 1); server = value; }
      })
    },
    commands: {
      registerCommand(name, callback) {
        commands.set(name, callback);
        return { dispose() {} };
      }
    }
  };
  const load = Module._load;
  let extension;
  try {
    Module._load = function(name, ...args) {
      return name === 'vscode' ? fake : load.call(this, name, ...args);
    };
    extension = require('../out/extension');
  } finally { Module._load = load; }
  const context = {
    subscriptions: [],
    secrets: {
      get: async key => secrets.get(key),
      store: async (key, value) => { secrets.set(key, value); },
      delete: async key => { secrets.delete(key); },
      onDidChange: () => ({ dispose() {} })
    }
  };
  extension.activate(context);
  assert.ok(commands.has('nocaArena.ranking'));
  assert.ok(commands.has('nocaArena.badges'));
  assert.ok(commands.has('nocaArena.openEditorial'));
  assert.ok(commands.has('nocaArena.retrieveSubmissionSource'));
  assert.ok(commands.has('nocaArena.retrieveSourceFromVerdict'));
  const originalFetch = global.fetch;
  global.fetch = mockArena().transport;
  try {
    const before = Date.now();
    await commands.get('nocaArena.configureToken')();
    const record = JSON.parse(secrets.get(CREDENTIAL_KEY));
    assert.equal(record.server, 'https://arena.example');
    assert.equal(record.token, TOKEN);
    assert.ok(record.expiresAt >= before + 2 * 3600000);
    assert.ok(record.expiresAt <= Date.now() + 2 * 3600000);
    assert.equal(passwordMasked, true);
    assert.ok(status.tooltip.includes('retention'));
    await commands.get('nocaArena.validateToken')();
    assert.match(panel.webview.html, /Example Student/);
    assert.ok(!panel.webview.html.includes(TOKEN));
    await commands.get('nocaArena.ranking')();
    assert.match(rankingPanel.webview.html, /My Ranking/);
    assert.match(rankingPanel.webview.html, /Example Student/);
    await commands.get('nocaArena.badges')();
    assert.match(badgesPanel.webview.html, /My Badges/);
    assert.match(badgesPanel.webview.html, /Hello, World!/);
    assert.match(badgesPanel.webview.html, /data:image\/png;base64,/);
    await commands.get('nocaArena.openEditorial')();
    assert.match(editorialPanel.webview.html, /Shortest Path/);
    assert.match(editorialPanel.webview.html, /id="editorial-data"/);
    selected = '10min';
    const shortBefore = Date.now();
    await commands.get('nocaArena.configureToken')();
    const shortDeadline = JSON.parse(secrets.get(CREDENTIAL_KEY)).expiresAt;
    assert.ok(shortDeadline >= shortBefore + 600000);
    assert.ok(shortDeadline <= Date.now() + 600000);
    assert.equal(rankingPanel.disposed, true);
    assert.equal(badgesPanel.disposed, true);
    assert.equal(editorialPanel.disposed, true);
    selected = 'forever';
    await commands.get('nocaArena.configureToken')();
    assert.equal(panelDisposed, true);
    assert.equal(JSON.parse(secrets.get(CREDENTIAL_KEY)).expiresAt, null);
    assert.match(status.tooltip, /no local expiration/);
    await commands.get('nocaArena.validateToken')();
    assert.equal(panelDisposed, false);
    await commands.get('nocaArena.ranking')();
    assert.equal(rankingPanel.disposed, false);
    await commands.get('nocaArena.badges')();
    assert.equal(badgesPanel.disposed, false);
    await commands.get('nocaArena.openEditorial')();
    assert.equal(editorialPanel.disposed, false);
    await commands.get('nocaArena.removeToken')();
    assert.equal(panelDisposed, true);
    assert.equal(rankingPanel.disposed, true);
    assert.equal(badgesPanel.disposed, true);
    assert.equal(editorialPanel.disposed, true);
    assert.equal(secrets.size, 0);
    assert.match(status.tooltip, /No local Arena token/);
  } finally {
    global.fetch = originalFetch;
    context.subscriptions.forEach(item => item.dispose());
  }
});
