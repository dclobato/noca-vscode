const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const vm = require('node:vm');
const { ArenaError } = require('../out/api-client');
const { arenaErrorMessage } = require('../out/retry-notice');
const { renderProblemBrowser } = require('../out/problem-browser-view');
const { PendingSubmissionStore } = require('../out/submission-plan');
const { TOKEN } = require('./mock-arena.cjs');

const server = 'https://arena.example';
const credential = { server, token: TOKEN, expiresAt: null };
const WAIT = /rate limit reached.*Please wait at least 20 seconds before trying again\./;

function withVscode(fake, callback) {
  const load = Module._load;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    return callback();
  } finally { Module._load = load; }
}
async function until(predicate) {
  for (let tries = 0; tries < 100; tries++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Timed out waiting for the notice');
}

test('requested waits are shown only for 429/503 with a usable Retry-After', () => {
  const message = (status, retryAfter) => arenaErrorMessage(new ArenaError('Base.', status, retryAfter), 'Fallback.', 0);
  assert.equal(message(429, '20'), 'Base. Please wait at least 20 seconds before trying again.');
  assert.equal(message(429, '1'), 'Base. Please wait at least 1 second before trying again.');
  assert.equal(message(503, 'Thu, 01 Jan 1970 00:00:25 GMT'), 'Base. Please wait at least 25 seconds before trying again.');
  assert.equal(message(429, '9'.repeat(400)), 'Base. Please wait at least 3600 seconds before trying again.');
  for (const [status, value] of [[429], [429, '0'], [429, 'garbage'], [403, '20'], [undefined, '20']]) {
    assert.equal(message(status, value), 'Base.');
  }
  assert.equal(arenaErrorMessage(new Error('private detail'), 'Fallback.'), 'Fallback.');
});

test('catalogue, statement and submission show the requested wait when rate-limited', async () => {
  const panels = new Map(), posted = [], warnings = [];
  const fake = {
    ProgressLocation: { Window: 10 }, ViewColumn: { Active: 1 }, Uri: { joinPath: (_root, ...parts) => parts.join('/') },
    window: {
      activeTextEditor: { document: { uri: { scheme: 'untitled' }, fileName: 'solution.cpp',
        languageId: 'cpp', isDirty: true, isUntitled: true, getText: () => 'int main() {}' } },
      showInputBox: async () => '1234', withProgress: async (_, callback) => callback(),
      showWarningMessage: async message => { warnings.push(message); },
      createWebviewPanel(type) {
        let onDispose, onMessage;
        const panel = { webview: { cspSource: '', asWebviewUri: name => name,
          onDidReceiveMessage(fn) { onMessage = fn; return { dispose() {} }; },
          async postMessage(message) { posted.push(message); return true; } },
          reveal() {}, onDidDispose(fn) { onDispose = fn; }, dispose() { onDispose?.(); }, send(m) { onMessage(m); } };
        panels.set(type, panel);
        return panel;
      }
    }
  };
  const { ProblemBrowser, ProblemStatements, Submissions } = withVscode(fake, () => ({
    ...require('../out/problem-browser'), ...require('../out/problem-statement'), ...require('../out/submission-flow') }));
  const memory = new Map();
  const store = new PendingSubmissionStore({ get: async k => memory.get(k),
    store: async (k, v) => memory.set(k, v), delete: async k => memory.delete(k) });
  const browser = new ProblemBrowser(() => server, async () => credential, new ProblemStatements('extension'));
  const submissions = new Submissions(() => server, async () => credential, store, () => assert.fail('nothing was registered'));
  const original = global.fetch;
  let status = 429;
  global.fetch = async () => new Response('private body', { status, headers: { 'Retry-After': '20' } });
  try {
    await browser.open();
    const catalogue = panels.get('nocaArena.problems');
    catalogue.send({ type: 'search', requestId: 1, query: {} });
    await until(() => posted.length === 1);
    assert.match(posted[0].message, WAIT);
    assert.equal(posted[0].retryLater, true);
    status = 403;
    catalogue.send({ type: 'search', requestId: 2, query: {} });
    await until(() => posted.length === 2);
    assert.equal(posted[1].retryLater, false);
    status = 429;
    catalogue.send({ type: 'openProblem', arena_number: 1234 });
    await until(() => WAIT.test(panels.get('nocaArena.statement')?.webview.html ?? ''));
    await submissions.submit();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], WAIT);
  } finally {
    global.fetch = original;
    browser.dispose(); submissions.dispose();
  }
});

test('the catalogue only suggests adjusting filters when waiting is not the remedy', () => {
  const script = renderProblemBrowser('n').match(/<script nonce="n">([\s\S]*?)<\/script>/)[1];
  const texts = [];
  const element = () => new Proxy({ set textContent(v) { texts.push(v); } }, {
    get: (target, key) => key in target ? target[key] : key === 'value' ? '' : key === 'classList' || key === 'style' || key === 'dataset'
      ? element() : key === 'elements' || key === 'children' ? [] : () => element(),
    set: (target, key, value) => { if (key === 'textContent') texts.push(value); return true; }
  });
  let receive, requestId;
  const context = { document: { getElementById: element, createElement: element, querySelectorAll: () => [], querySelector: element },
    window: { addEventListener: (_type, fn) => { receive = fn; } },
    acquireVsCodeApi: () => ({ postMessage: m => { requestId = m.requestId; } }) };
  vm.runInNewContext(script, context);
  receive({ data: { type: 'error', requestId, message: 'm', retryLater: true } });
  assert.ok(texts.includes('Wait before searching again.'));
  assert.ok(!texts.includes('Adjust the filters or retry the search.'));
  receive({ data: { type: 'error', requestId, message: 'm', retryLater: false } });
  assert.ok(texts.includes('Adjust the filters or retry the search.'));
});
