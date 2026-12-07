const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { readProblemPackage } = require('../out/problem-package');
const { prepareProblemWorkspace, solutionChoices } = require('../out/problem-workspace');

test('sidebar submission locates the prepared solution when no text editor has focus', async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'noca-sidebar-test-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const archive = await fs.readFile(path.join(__dirname, 'fixtures', 'package-standard.zip'));
  const { context } = await readProblemPackage(archive, 1234);
  const server = 'https://arena.example';
  const prepared = await prepareProblemWorkspace(archive, context, server, parent, solutionChoices(context)[0]);
  const uri = file => ({ scheme: 'file', fsPath: file });
  const dirty = { uri: uri(prepared.solutionPath), fileName: prepared.solutionPath, isDirty: true,
    getText: () => 'unsaved solution' };
  const fake = {
    Uri: { file: uri },
    window: {
      activeTextEditor: undefined,
      visibleTextEditors: [],
      showQuickPick: async () => assert.fail('Single workspace should not prompt'),
      showWarningMessage: async message => assert.fail(message)
    },
    workspace: {
      workspaceFolders: [{ uri: uri(prepared.directory) }],
      openTextDocument: async requested => {
        assert.equal(requested.fsPath, prepared.solutionPath);
        return dirty;
      }
    }
  };
  const load = Module._load;
  let LocalStatements;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ LocalStatements } = require('../out/local-statement'));
  } finally { Module._load = load; }
  const submitted = [];
  const statements = new LocalStatements(uri(parent), () => server, async () => undefined,
    async (document, association) => submitted.push({ document, association }));
  try {
    await statements.submitCurrent();
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].document, dirty);
    assert.equal(submitted[0].association.context.arena_number, 1234);

    // The prepared directory is outside the opened workspace, but its dirty
    // buffer remains visible next to the online statement.
    fake.workspace.workspaceFolders = [{ uri: uri(parent) }];
    fake.window.visibleTextEditors = [{ document: dirty }];
    await statements.submitCurrent();
    assert.equal(submitted.length, 2);
    assert.equal(submitted[1].document, dirty);

    // The ordinary active-editor path remains available for standalone files.
    fake.window.activeTextEditor = { document: dirty };
    await statements.submitCurrent();
    assert.equal(submitted.length, 3);
    assert.equal(submitted[2].document, dirty);
    assert.equal(submitted[2].association, undefined);
  } finally { statements.dispose(); }
});
