const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { TOKEN, SUBMISSION_ID, mockArena } = require('./mock-arena.cjs');

// Real classes wired just as activate() wires them, with simulated NOCA and VS Code.
test('badge actions independently surface missing capabilities without closing the badge panel', async () => {
  const server = 'https://arena.example/training';
  const credential = { server, token: TOKEN, expiresAt: null };
  let badgePanel, problemPanel;
  const warnings = [], notices = [];
  const fake = {
    ViewColumn: { Active: 1 }, ProgressLocation: { Notification: 1 },
    Uri: { joinPath: (_base, name) => name },
    workspace: { isTrusted: false },
    window: {
      showWarningMessage: async message => { warnings.push(message); },
      showInformationMessage: async message => { notices.push(message); },
      showQuickPick: async choices => { assert.ok(choices.includes('Open as unsaved document')); return 'Open as unsaved document'; },
      showInputBox: async () => assert.fail('badge action already has a submission reference'),
      showSaveDialog: async () => assert.fail('must not reach file saving on 403'),
      withProgress: async (_opts, operation) => operation({ report() {} }, {
        isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} })
      }),
      createWebviewPanel(type) {
        assert.ok(type === 'nocaArena.badges' || type === 'nocaArena.statement');
        let onDispose, onMessage;
        const panel = { webview: { onDidReceiveMessage(fn) { onMessage = fn; return { dispose() {} }; } },
          reveal() {}, onDidDispose(fn) { onDispose = fn; }, disposed: false,
          dispose() { this.disposed = true; onDispose(); }, send(message) { onMessage(message); } };
        if (type === 'nocaArena.badges') badgePanel = panel; else problemPanel = panel;
        return panel;
      }
    }
  };
  const load = Module._load;
  let Badges, Verdicts, SubmissionSources, ProblemBrowser, ProblemStatements;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ Badges } = require('../out/badge-flow'));
    ({ Verdicts } = require('../out/verdict-flow'));
    ({ SubmissionSources } = require('../out/submission-source'));
    ({ ProblemBrowser } = require('../out/problem-browser'));
    ({ ProblemStatements } = require('../out/problem-statement'));
  } finally { Module._load = load; }
  const configured = () => server, read = async () => credential;
  const sources = new SubmissionSources(configured, read);
  const verdicts = new Verdicts(configured, read);
  const problems = new ProblemBrowser(configured, read, new ProblemStatements('extension'));
  const flow = new Badges(configured, read, {
    openProblem: (n, bound) => problems.openProblem(n, bound),
    openVerdict: (id, bound) => verdicts.lookupReference(id, bound),
    retrieveSource: (id, bound) => sources.retrieve(id, bound)
  });
  const original = global.fetch;
  const mock = mockArena({ prefix: '/training', capabilities: ['badges:read'] });
  global.fetch = mock.transport;
  const send = async type => {
    const viewId = badgePanel.webview.html.match(/const viewId = "([^"]+)"/)[1];
    badgePanel.send({ viewId, type, index: 1 });
    await new Promise(resolve => setImmediate(resolve));
  };
  try {
    await flow.open();
    assert.match(badgePanel.webview.html, /Hello, World!/);
    await send('openProblem');
    assert.match(problemPanel.webview.html, /Access denied/);
    assert.match(problemPanel.webview.html, /problems:package/);
    await send('openVerdict');
    assert.match(notices.at(-1), /submissions:verdict/);
    await send('retrieveSource');
    assert.match(warnings.at(-1), /submissions:source/);
    assert.equal(badgePanel.disposed, false);
    assert.match(badgePanel.webview.html, /Hello, World!/);
    assert.deepEqual(mock.calls.filter(c => c.options.headers.Authorization).map(c => c.url), [
      server + '/api/v1/users/me/badges', server + '/api/v1/problems/1234/package',
      server + '/api/v1/submissions/' + SUBMISSION_ID, server + '/api/v1/submissions/' + SUBMISSION_ID + '/source']);
  } finally { flow.dispose(); problems.dispose(); verdicts.dispose(); sources.dispose(); global.fetch = original; }
});
