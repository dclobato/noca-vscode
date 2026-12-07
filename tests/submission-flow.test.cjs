const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { readProblemPackage } = require('../out/problem-package');
const { prepareProblemWorkspace, solutionChoices } = require('../out/problem-workspace');
const { readLocalAssociation } = require('../out/local-problem');
const { PendingSubmissionStore } = require('../out/submission-plan');
const { TOKEN } = require('./mock-arena.cjs');

test('submission preserves unsaved text and retry keys; prepared workspaces skip redundant prompts', async t => {
  const source = '#include <iostream>\n// unsaved\n';
  let editorSource = source;
  const sent = [];
  const notices = [];
  const archive = await fs.readFile(path.join(__dirname, 'fixtures', 'package-standard.zip'));
  const server = 'https://arena.example';
  const credential = { server, token: TOKEN, expiresAt: null };
  const memory = new Map();
  const secrets = { get: async key => memory.get(key), store: async (key, value) => memory.set(key, value),
    delete: async key => memory.delete(key) };
  const store = new PendingSubmissionStore(secrets);
  const fake = {
    ProgressLocation: { Window: 10 },
    window: {
      activeTextEditor: { document: { uri: { scheme: 'untitled' }, fileName: 'solution.cpp',
        languageId: 'cpp', isDirty: true, isUntitled: true, getText: () => editorSource } },
      showInputBox: async () => '1234',
      showQuickPick: async options => options[0],
      withProgress: async (_, callback) => callback(),
      showInformationMessage: async (message, ...args) => {
        notices.push(message);
        return args.includes('Submit') ? 'Submit' : undefined;
      },
      showWarningMessage: async (message, ...args) => {
        notices.push(message);
        return args.includes('Retry same submission') ? 'Retry same submission' : undefined;
      }
    }
  };
  const load = Module._load;
  let Submissions;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ Submissions } = require('../out/submission-flow'));
  } finally { Module._load = load; }
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    if (url.endsWith('/package')) return new Response(archive, { headers: { 'Content-Type': 'application/zip' } });
    assert.equal(url, server + '/api/v1/problems/1234/submissions');
    sent.push({ key: options.headers['Idempotency-Key'], body: JSON.parse(options.body) });
    if (sent.length === 1) throw Error('connection closed');
    return Response.json({ submission_id: '3fafeb4a-8664-4dd0-812c-0725d90fb063', arena_number: 1234,
      language_id: 'cpp', problem_set_id: null, submitted_at: '2026-12-06T12:30:15Z', status: 'QUEUED', verdict: null },
    { status: 201 });
  };
  const registered = [];
  const submissions = new Submissions(() => server, async () => credential, store,
    (receipt, bound, workspaceDirectory) => registered.push({ id: receipt.submission_id, credential: bound, ...(workspaceDirectory ? { workspaceDirectory } : {}) }));
  try {
    await submissions.submit();
    assert.equal(sent.length, 1);
    assert.equal(registered.length, 0);
    assert.equal(sent[0].body.source_code, source);
    assert.equal(sent[0].body.problem_set_id, null);
    assert.equal((await store.get(credential)).key, sent[0].key);
    assert.ok(notices.some(message => message.includes('may already exist')));
    editorSource = 'changed since failure';
    await submissions.retry();
    assert.equal(sent.length, 2);
    assert.deepEqual(registered, [{ id: "3fafeb4a-8664-4dd0-812c-0725d90fb063", credential }]);
    assert.deepEqual(sent[1], sent[0]);
    assert.equal(await store.get(credential), undefined);
    assert.ok(notices.some(message => message.includes('Arena submission registered')));
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'noca-submit-workspace-'));
    t.after(() => fs.rm(parent, { recursive: true, force: true }));
    const { context } = await readProblemPackage(archive, 1234);
    const workspace = await prepareProblemWorkspace(archive, context, server, parent, solutionChoices(context)[0]);
    const root = await fs.realpath(workspace.directory);
    const folder = { uri: { scheme: 'file', fsPath: root } };
    fake.workspace = { isTrusted: true, workspaceFolders: [folder], getWorkspaceFolder: () => folder };
    fake.window.activeTextEditor.document = { uri: { scheme: 'file', fsPath: workspace.solutionPath },
      fileName: workspace.solutionPath, languageId: 'cpp', isDirty: true, isUntitled: false, getText: () => editorSource };
    fake.window.showInputBox = async () => assert.fail('Prepared workspace must not ask for the problem number');
    fake.window.showQuickPick = async () => assert.fail('Allowed associated language must not prompt');
    editorSource = 'new unsaved workspace solution';
    await submissions.submit();
    assert.equal(sent.length, 3);
    assert.equal(sent[2].body.language_id, 'cpp');
    assert.equal(sent[2].body.source_code, editorSource);
    assert.equal(registered.at(-1).workspaceDirectory, root);
    const metadataPath = path.join(workspace.directory, '.noca-arena.json');
    const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
    metadata.language_id = 'python3';
    await fs.writeFile(metadataPath, JSON.stringify(metadata));
    let languagePrompted = false;
    fake.window.showQuickPick = async options => { languagePrompted = true; return options[0]; };
    await submissions.submit();
    assert.equal(languagePrompted, true);
    assert.equal(sent.length, 4);
    metadata.language_id = 'cpp';
    await fs.writeFile(metadataPath, JSON.stringify(metadata));
    const associatedDocument = fake.window.activeTextEditor.document;
    fake.window.activeTextEditor = undefined; // The statement webview is focused.
    fake.window.showQuickPick = async () => assert.fail('Associated language should be reused');
    editorSource = 'unsaved contents when the statement is focused';
    await submissions.submit(associatedDocument, await readLocalAssociation(workspace.directory));
    assert.equal(sent.length, 5);
    assert.equal(registered.length, 4);
    assert.equal(sent[4].body.source_code, editorSource);
    assert.equal(sent[4].body.language_id, 'cpp');
  } finally { submissions.dispose(); global.fetch = originalFetch; }
});
