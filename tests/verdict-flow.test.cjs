const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { TOKEN, SUBMISSION_ID, verdict, submission } = require('./mock-arena.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

test('lookup uses cancellable background progress and credential reset clears rendered details', async t => {
  const server = 'https://arena.example/training';
  const credential = { server, token: TOKEN, expiresAt: null };
  let current = credential;
  let cancellationRequested = false;
  let cancel, panel, opened, disposed = 0;
  let savedItems;
  const notices = [], reports = [], calls = [];
  const fake = {
    ProgressLocation: { Notification: 15 }, ViewColumn: { Active: 1 },
    Uri: { parse: s => s },
    window: {
      showInputBox: async options => { assert.equal(options.validateInput(SUBMISSION_ID), undefined); return SUBMISSION_ID; },
      withProgress: async (options, operation) => {
        assert.equal(options.location, 15);
        assert.equal(options.cancellable, true);
        return operation({ report: progress => reports.push(progress.message) }, {
          get isCancellationRequested() { return cancellationRequested; },
          onCancellationRequested(fn) { cancel = fn; return { dispose() { cancel = undefined; } }; }
        });
      },
      createWebviewPanel: (type, title, column, opts) => {
        if (type === 'nocaArena.savedVerdict') assert.equal(column, 1);
        else assert.equal(column.preserveFocus, true);
        assert.equal(opts.enableScripts, false);
        assert.deepEqual(opts.localResourceRoots, []);
        let onDispose;
        panel = { title, webview: {}, reveal() {}, onDidDispose(fn) { onDispose = fn; },
          dispose() { disposed++; onDispose(); } };
        return panel;
      },
      showQuickPick: async (records, options) => {
        assert.equal(options.title, 'NOCA Arena: Saved Submissions');
        assert.ok(records.length > 0);
        savedItems = records;
        return records[0];
      },
      showInformationMessage: async (message, ...actions) => {
        notices.push({ message, actions });
        return undefined;
      },
      showWarningMessage: async message => assert.fail(message)
    },
    env: { openExternal: async uri => { opened = uri; } }
  };
  const load = Module._load;
  let Verdicts;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ Verdicts } = require('../out/verdict-flow'));
  } finally { Module._load = load; }
  const original = global.fetch;
  let response = async () => Response.json(verdict);
  global.fetch = async (url, options) => {
    calls.push({ url, method: options.method });
    return response(options);
  };
  const flow = new Verdicts(() => server, async () => current);
  try {
    await flow.lookup();
    assert.equal(panel.title, 'Arena #1234: AC');
    assert.match(panel.webview.html, /Accepted/);
    assert.deepEqual(reports, ['AC — Accepted']);
    assert.deepEqual(calls, [{ url: server + '/api/v1/submissions/' + SUBMISSION_ID, method: 'GET' }]);
    assert.ok(notices[0].actions.includes('Open in Arena'));
    flow.reset();
    assert.equal(disposed, 1);
    await flow.open();
    assert.equal(opened, server + '/submissions/' + SUBMISSION_ID);

    // Interrupt an in-flight GET, and never present a late response.
    response = async options => {
      assert.ok(cancel);
      cancel();
      assert.equal(options.signal.aborted, true);
      return Response.json(verdict);
    };
    await flow.lookup();
    assert.equal(disposed, 1);
    assert.match(notices.at(-1).message, /not cancelled on Arena/);
    assert.equal(calls.length, 2);

    current = credential;
    response = async options => {
      current = undefined;
      flow.reset();
      assert.equal(options.signal.aborted, true);
      return Response.json(verdict);
    };
    const priorNoticeCount = notices.length;
    await flow.lookup();
    assert.equal(notices.length, priorNoticeCount);
    assert.equal(disposed, 1);

    // A notification already cancelled on entry issues no authenticated GET.
    current = credential;
    cancellationRequested = true;
    await flow.lookup();
    assert.equal(calls.length, 3);

    // Capture the receipt and final result in the originating workspace; a
    // manual lookup after reset updates that record, including a rejudgment.
    cancellationRequested = false;
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'noca-verdict-workspace-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    fake.workspace = { isTrusted: true, workspaceFolders: [{ uri: { scheme: 'file', fsPath: root } }] };
    const file = path.join(root, '.noca-arena', 'submissions', SUBMISSION_ID + '.json');
    response = async () => {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      assert.equal(saved.submission.status, 'QUEUED');
      assert.equal(saved.details, null);
      return Response.json(verdict);
    };
    await flow.track(SUBMISSION_ID, credential, true, root, submission);
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).details, verdict);
    assert.ok(notices.at(-1).actions.includes('Open saved result'));
    flow.reset();
    const replacement = { ...verdict, judgment_id: '493edabc-0b20-4c2a-b501-67e2590b39c0', verdict: 'CE', compile_log: 'compiler log' };
    response = async () => Response.json(replacement);
    await flow.lookup();
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).details, replacement);
    const held = { ...verdict, status: 'JUDGING', verdict: null, held: true };
    response = async () => Response.json(held);
    const countBeforeHeld = calls.length;
    await flow.lookup();
    assert.equal(calls.length, countBeforeHeld + 1);
    assert.equal(panel.title, 'Arena #1234: HELD');
    assert.match(panel.webview.html, /administrator repair/);
    assert.match(notices.at(-1).message, /Automatic tracking stopped/);
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).details, held);
    fake.workspace.isTrusted = false;
    response = async () => Response.json(verdict);
    await flow.lookup();
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).details, held);

    // Reopen the saved result with no credential and without issuing a GET.
    fake.workspace.isTrusted = true;
    current = undefined;
    flow.reset();
    const countBeforeOffline = calls.length;
    const fileBeforeOffline = await fs.readFile(file, 'utf8');
    await flow.openSaved();
    assert.equal(panel.title, 'Saved #1234: HELD');
    assert.match(savedItems[0].label, new RegExp('^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2} — ' + SUBMISSION_ID + '$'));
    assert.equal(savedItems[0].description, '#1234 · HELD · gcc-c17');
    assert.match(panel.webview.html, /Saved result/);
    assert.match(panel.webview.html, /Local snapshot, not a live query/);
    assert.match(panel.webview.html, /Recorded status: JUDGING/);
    assert.equal(calls.length, countBeforeOffline);
    const savedPanel = panel;
    flow.reset();
    await flow.openSaved();
    assert.equal(panel, savedPanel, 'reuse saved panel independently of credential lifecycle');
    panel.dispose();
    await flow.openSaved();
    assert.notEqual(panel, savedPanel, 'reopen closed result tab from disk');
    assert.equal(calls.length, countBeforeOffline);
    assert.equal(await fs.readFile(file, 'utf8'), fileBeforeOffline);
    fake.workspace.isTrusted = false;
    await flow.openSaved();
    assert.match(notices.at(-1).message, /No saved submissions/);
  } finally { flow.dispose(); global.fetch = original; }
});
