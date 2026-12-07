const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { readProblemPackage } = require('../out/problem-package');
const { prepareProblemWorkspace, solutionChoices, WORKSPACE_METADATA } = require('../out/problem-workspace');
const { TOKEN, editorial, mockArena } = require('./mock-arena.cjs');

const server = 'https://arena.example/training';
const credential = { server, token: TOKEN, expiresAt: null };
const page = { total: 1, limit: 25, offset: 0, items: [{ arena_number: 1234, title: 'Shortest Path', author: null,
  source: null, statement_language: 'en', judge_type: 'standard', collection: null, categories: [], difficulty: { state: 'unknown', value: null },
  attempted_users: null, solved_users: null, ac_rate: null, favorite_users: null, is_solved: true, is_favorite: false }] };

async function until(predicate) {
  for (let tries = 0; tries < 100; tries++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Timed out waiting for integration action');
}

test('catalogue and live/imported statement editorial actions use only their context and reauthorize despite hints', async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'noca-editorial-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const archive = await fs.readFile(path.join(__dirname, 'fixtures', 'package-standard.zip'));
  const { context } = await readProblemPackage(archive, 1234);
  const prepared = await prepareProblemWorkspace(archive, { ...context, editorial_available: false }, server, parent, solutionChoices(context)[0]);
  const initialFiles = (await fs.readdir(prepared.directory)).sort();
  const panels = new Map(), warnings = [], posted = [];
  let configured = server, current = credential;
  const uri = file => ({ scheme: 'file', fsPath: file });
  const fake = {
    ViewColumn: { Active: 1, Beside: 2 }, Uri: { file: uri, joinPath: (_root, ...parts) => parts.join('/') },
    workspace: { isTrusted: true, workspaceFolders: [{ uri: uri(prepared.directory) }] },
    window: {
      activeTextEditor: undefined, showWarningMessage: async message => { warnings.push(message); },
      showQuickPick: async () => assert.fail('Single workspace should not prompt'),
      createWebviewPanel(type, title) {
        let onDispose, onMessage;
        const panel = { title, webview: { cspSource: 'https://assets.example', asWebviewUri: name => 'https://assets.example/' + name,
          onDidReceiveMessage(fn) { onMessage = fn; return { dispose() {} }; }, async postMessage(message) { posted.push(message); return true; } },
          reveal() {}, onDidDispose(fn) { onDispose = fn; }, disposed: false,
          dispose() { this.disposed = true; onDispose(); }, send(message) { onMessage(message); } };
        panels.set(type, panel);
        return panel;
      }
    }
  };
  let Editorials, ProblemBrowser, ProblemStatements, LocalStatements;
  const load = Module._load;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ Editorials } = require('../out/editorial-flow'));
    ({ ProblemBrowser } = require('../out/problem-browser'));
    ({ ProblemStatements } = require('../out/problem-statement'));
    ({ LocalStatements } = require('../out/local-statement'));
  } finally { Module._load = load; }
  const editorials = new Editorials('extension', () => configured, async () => current);
  const browser = new ProblemBrowser(() => configured, async () => current, new ProblemStatements('extension'),
    (n, c) => editorials.openReference(n, c.server, c));
  const local = new LocalStatements('extension', () => configured, async () => current, async () => assert.fail('no submission'),
    (n, associatedServer) => editorials.openReference(n, associatedServer));
  const mock = mockArena({ prefix: '/training', capabilities: ['problems:package', 'editorials:read'] });
  const original = global.fetch;
  const calls = [];
  let released = false;
  global.fetch = async (url, options) => {
    calls.push(url);
    assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
    if (new URL(url).pathname === '/training/api/v1/problems') return Response.json(page);
    if (url.endsWith('/editorial')) {
      assert.equal(url, server + '/api/v1/problems/1234/editorial');
      return released ? Response.json(editorial) : new Response('server private reason', { status: 404 });
    }
    return mock.transport(url, options);
  };
  const editorPanel = () => panels.get('nocaArena.editorial');
  const editorialRequests = () => calls.filter(url => url.endsWith('/editorial')).length;
  try {
    await browser.open();
    const catalogue = panels.get('nocaArena.problems');
    assert.match(catalogue.webview.html, /openEditorial/);
    catalogue.send({ type: 'openEditorial', arena_number: 1234 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(editorialRequests(), 0, 'no reference before a page is loaded');
    catalogue.send({ type: 'search', requestId: 1, query: {} });
    await until(() => posted.some(m => m.type === 'page'));
    catalogue.send({ type: 'openEditorial', arena_number: 9999 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(editorialRequests(), 0, 'reject a number not in the returned page');
    catalogue.send({ type: 'openEditorial', arena_number: 1234 });
    await until(() => editorPanel()?.webview.html.includes('Editorial not available'));
    assert.equal(editorialRequests(), 1);
    assert.doesNotMatch(editorPanel().webview.html, /server private reason|editorial-data/);
    // A catalogue AC indicator never grants access: only the endpoint decides.
    assert.equal(page.items[0].is_solved, true);
    catalogue.send({ type: 'openProblem', arena_number: 1234 });
    await until(() => panels.get('nocaArena.statement')?.webview.html.includes('id="open-editorial"'));
    const statement = panels.get('nocaArena.statement');
    assert.match(statement.webview.html, /Arena checks access again/);
    released = true;
    statement.send({ type: 'openEditorial', arena_number: 9999 });
    await until(() => editorPanel().webview.html.includes('id="editorial-data"'));
    assert.equal(editorialRequests(), 2, 'live statement uses its bound number, not webview-supplied data');
    await local.openCurrent();
    const localPanel = panels.get('nocaArena.localStatement');
    assert.match(localPanel.webview.html, /editorial was not available/);
    assert.match(localPanel.webview.html, /id="open-editorial"/);
    released = false;
    localPanel.send({ type: 'openEditorial', arena_number: 9999 });
    await until(() => editorPanel().webview.html.includes('Editorial not available'));
    assert.equal(editorialRequests(), 3);
    released = true;
    localPanel.send({ type: 'openEditorial' });
    await until(() => editorPanel().webview.html.includes('id="editorial-data"'));
    assert.equal(editorialRequests(), 4, 'false package hint never blocks a fresh authorization');
    assert.deepEqual((await fs.readdir(prepared.directory)).sort(), initialFiles, 'editorial was never written to workspace');
    // A workspace cannot change the deployment or number underneath an open panel.
    const metadataFile = path.join(prepared.directory, WORKSPACE_METADATA);
    const metadata = JSON.parse(await fs.readFile(metadataFile, 'utf8'));
    await fs.writeFile(metadataFile, JSON.stringify({ ...metadata, arena_number: 4321 }));
    localPanel.send({ type: 'openEditorial' });
    await until(() => warnings.some(m => /association changed/.test(m)));
    assert.equal(editorialRequests(), 4);
    await fs.writeFile(metadataFile, JSON.stringify(metadata));
    configured = 'https://other.example';
    current = { ...credential, server: configured };
    localPanel.send({ type: 'openEditorial' });
    await until(() => warnings.some(m => /valid local Arena token/.test(m)));
    assert.equal(editorialRequests(), 4, 'never send a token to the workspace-associated server if it does not match the configured credential');
  } finally { local.dispose(); browser.dispose(); editorials.dispose(); global.fetch = original; }
});
