const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { readProblemPackage } = require('../out/problem-package');
const { prepareProblemWorkspace, solutionChoices, WORKSPACE_METADATA } = require('../out/problem-workspace');
const archive = name => fs.readFile(path.join(__dirname, 'fixtures', 'package-' + name + '.zip'));
const server = 'https://arena.example/training';

async function temp(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'noca-workspace-test-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  return parent;
}

test('prepare a complete workspace and preserve the original sample bytes and ordinals', async t => {
  const parent = await temp(t);
  const data = await archive('standard');
  const { context } = await readProblemPackage(data, 1234);
  const solution = solutionChoices(context)[0];
  const result = await prepareProblemWorkspace(data, context, server, parent, solution);
  assert.equal(path.basename(result.directory), 'arena-1234');
  assert.equal(path.basename(result.solutionPath), 'solution.cpp');
  assert.equal(await fs.readFile(result.solutionPath, 'utf8'), '');
  assert.equal(await fs.readFile(path.join(result.directory, 'statement.md'), 'utf8'), '# Test\n\n$x^2$\n');
  assert.equal(await fs.readFile(path.join(result.directory, 'in', '0002.in'), 'utf8'), '1\n');
  assert.equal(await fs.readFile(path.join(result.directory, 'out', '0004.out'), 'utf8'), '6\n');
  assert.match(await fs.readFile(path.join(result.directory, 'explanation', '0002.txt'), 'utf8'), /~~~dot/);
  const metadata = JSON.parse(await fs.readFile(path.join(result.directory, WORKSPACE_METADATA), 'utf8'));
  assert.equal(metadata.arena_number, 1234);
  assert.equal(metadata.server, server);
  assert.equal(metadata.language_id, 'cpp');
  assert.equal(metadata.solution_file, 'solution.cpp');
  assert.deepEqual(metadata.problem_sets, []);
  assert.equal(metadata.free_practice, true);
  assert.deepEqual(metadata.free_practice_allowed_languages, ['cpp']);
  await assert.rejects(fs.stat(path.join(result.directory, 'submission_context.json')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(result.directory, 'explanation', '0004.txt')), { code: 'ENOENT' });
});

test('existing problem folder and solution remain untouched when importing again', async t => {
  const parent = await temp(t);
  const data = await archive('standard');
  const { context } = await readProblemPackage(data, 1234);
  const solution = solutionChoices(context)[0];
  const first = await prepareProblemWorkspace(data, context, server, parent, solution);
  await fs.writeFile(first.solutionPath, 'existing solution\n');
  const second = await prepareProblemWorkspace(data, context, server, parent, solution);
  assert.equal(path.basename(second.directory), 'arena-1234-2');
  assert.equal(await fs.readFile(first.solutionPath, 'utf8'), 'existing solution\n');
  assert.equal(await fs.readFile(second.solutionPath, 'utf8'), '');
});

test('interactive ZIP saves original transcript and explanation without creating a solution', async t => {
  const parent = await temp(t);
  const data = await archive('interactive');
  const { context } = await readProblemPackage(data, 1234);
  const result = await prepareProblemWorkspace(data, context, server, parent);
  assert.equal(result.solutionPath, undefined);
  const transcript = JSON.parse(await fs.readFile(path.join(result.directory, 'interaction', '003.interaction'), 'utf8'));
  assert.equal(transcript.lines[0].line, '3 ');
  assert.match(await fs.readFile(path.join(result.directory, 'interaction', '003.explain'), 'utf8'), /~~~mermaid/);
  await assert.rejects(fs.stat(path.join(result.directory, 'in')), { code: 'ENOENT' });
});

test('reject unsafe archive, expired credential and invalid solution without creating files', async t => {
  const parent = await temp(t);
  const data = await archive('standard');
  const { context } = await readProblemPackage(data, 1234);
  await assert.rejects(prepareProblemWorkspace(await archive('unsafe'), context, server, parent));
  await assert.rejects(prepareProblemWorkspace(data, context, server, parent, undefined, async () => false));
  await assert.rejects(prepareProblemWorkspace(data, context, server, parent, { languageId: 'cpp', filename: '../x.cpp' }));
  assert.deepEqual(await fs.readdir(parent), []);
});

test('language choices retain canonical variants without selecting a problem set', async () => {
  const { context } = await readProblemPackage(await archive('standard'), 1234);
  context.free_practice_allowed_languages = ['python3', 'python3-ext', 'pypy3', 'java-ext'];
  context.problem_sets = [
    { is_accepting: true, allowed_languages: ['gcc-cpp23', 'python3'] },
    { is_accepting: false, allowed_languages: ['rust'] }
  ];
  assert.deepEqual(solutionChoices(context), [
    { languageId: 'python3', filename: 'solution.py' },
    { languageId: 'python3-ext', filename: 'solution.py' },
    { languageId: 'pypy3', filename: 'solution.py' },
    { languageId: 'java-ext', filename: 'Main.java' },
    { languageId: 'gcc-cpp23', filename: 'solution.cpp' }
  ]);
});
