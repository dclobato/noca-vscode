const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { readProblemPackage } = require('../out/problem-package');
const { prepareProblemWorkspace, solutionChoices, WORKSPACE_METADATA } = require('../out/problem-workspace');
const { readLocalAssociation, readLocalStatement, refreshLocalContext } = require('../out/local-problem');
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
  assert.deepEqual(preview.context.problem_sets, []);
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
  delete old.problem_sets; delete old.free_practice; delete old.generated_at;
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


test('refresh older workspace with full assignment snapshot and keep the existing solution', async t => {
  const result = await prepare(t);
  const metadata = path.join(result.directory, WORKSPACE_METADATA);
  const old = JSON.parse(await fs.readFile(metadata, 'utf8'));
  for (const key of ['problem_sets', 'free_practice', 'free_practice_allowed_languages', 'generated_at', 'editorial_available']) {
    delete old[key];
  }
  await fs.writeFile(metadata, JSON.stringify(old));
  await fs.writeFile(result.solutionPath, 'my existing solution\n');
  const before = await readLocalAssociation(result.directory);
  assert.equal(before.context.problem_sets, undefined);
  const zip = await fs.readFile(path.join(__dirname, 'fixtures', 'package-standard.zip'));
  const { context } = await readProblemPackage(zip, 1234);
  context.problem_sets = [{
    problem_set_id: '3fafeb4a-8664-4dd0-812c-0725d90fb063', name: 'Practice list', starts_on: null, deadline: null,
    class: { class_id: '1c494378-714c-4ef9-a41c-427853dc5fc6', name: 'Test class', teacher: { username: 'teacher', fullname: 'Example Teacher' } },
    problem_count: 4, solved_count: 1, allowed_languages: ['cpp'],
    is_accepting: true, is_solved_in_set: false, best_verdict_in_set: null, best_submission_id_in_set: null
  }];
  const updated = await refreshLocalContext(before, context);
  assert.deepEqual(updated.context.problem_sets, context.problem_sets);
  assert.equal(updated.context.generated_at, context.generated_at);
  assert.equal(updated.languageId, 'cpp');
  assert.equal(await fs.readFile(result.solutionPath, 'utf8'), 'my existing solution\n');
  const preview = await readLocalStatement(updated);
  const html = renderStatementView(preview, { cspSource: 'https://assets.example', nonce: 'test-nonce',
    uri: file => 'https://assets.example/' + file }, true, true);
  assert.match(html, /Practice list/);
  assert.match(html, /Class assignments/);
  assert.match(html, /Refresh Arena Context/);
  assert.match(html, /id="submit-solution"/);
});
