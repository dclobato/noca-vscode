const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { readProblemPackage } = require('../out/problem-package');
const { prepareProblemWorkspace, solutionChoices, WORKSPACE_METADATA } = require('../out/problem-workspace');
const { readLocalAssociation, readLocalStatement } = require('../out/local-problem');
const { renderStatementView } = require('../out/statement-view');

async function prepare(t, kind = 'standard') {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'noca-local-test-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const zip = await fs.readFile(path.join(__dirname, 'fixtures', 'package-' + kind + '.zip'));
  const { context } = await readProblemPackage(zip, 1234);
  return prepareProblemWorkspace(zip, context, 'https://arena.example', parent, solutionChoices(context)[0]);
}

test('previously prepared folder reopens entirely from local files', async t => {
  const result = await prepare(t);
  const association = await readLocalAssociation(result.directory);
  assert.equal(association.context.arena_number, 1234);
  assert.equal(association.context.title, 'ZIP reader fixture');
  assert.equal(association.solutionFile, 'solution.cpp');
  const preview = await readLocalStatement(association);
  assert.equal(preview.statement, '# Test\n\n$x^2$\n');
  assert.deepEqual(preview.examples.map(e => e.ordinal), [2, 4]);
  assert.match(preview.examples[0].explanation, /~~~dot/);
  assert.ok(!('problem_sets' in preview.context));
  const html = renderStatementView(preview, { cspSource: 'https://assets.example', nonce: 'test-nonce',
    uri: file => 'https://assets.example/' + file }, true);
  assert.match(html, /Local workspace snapshot/);
  assert.match(html, /class="workspace-actions" hidden/);
});

test('old metadata without title/language is supported; interactive transcript remains local', async t => {
  const result = await prepare(t, 'interactive');
  const metadata = path.join(result.directory, WORKSPACE_METADATA);
  const old = JSON.parse(await fs.readFile(metadata, 'utf8'));
  delete old.title; delete old.statement_language;
  await fs.writeFile(metadata, JSON.stringify(old));
  const association = await readLocalAssociation(result.directory);
  const preview = await readLocalStatement(association);
  assert.equal(preview.context.title, 'Test');
  assert.equal(preview.context.statement_language, null);
  assert.equal(preview.examples[0].interaction.lines[0].line, '3 ');
  assert.match(preview.examples[0].explanation, /~~~mermaid/);
});

test('unsafe solution path and invalid metadata never identify an external file', async t => {
  const result = await prepare(t);
  const metadata = path.join(result.directory, WORKSPACE_METADATA);
  const record = JSON.parse(await fs.readFile(metadata, 'utf8'));
  record.solution_file = '../outside.py';
  await fs.writeFile(metadata, JSON.stringify(record));
  assert.equal((await readLocalAssociation(result.directory)).solutionFile, null);
  record.arena_number = -1;
  await fs.writeFile(metadata, JSON.stringify(record));
  assert.equal(await readLocalAssociation(result.directory), undefined);
});
