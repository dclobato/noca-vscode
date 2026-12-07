const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { readProblemPackage } = require('../out/problem-package');
const { renderStatementView } = require('../out/statement-view');
const archive = name => readFile(path.join(__dirname, 'fixtures', 'package-' + name + '.zip'));

test('public ZIP preserves sample ordinals and associated Markdown explanations', async () => {
  const data = await readProblemPackage(await archive('standard'), 1234);
  assert.deepEqual(data.examples.map(x => x.ordinal), [2,4]);
  assert.equal(data.examples[0].input, '1\n');
  assert.equal(data.examples[0].output, '2\n');
  assert.match(data.examples[0].explanation, /~~~dot/);
  assert.equal(data.examples[1].explanation, undefined);
  assert.equal(data.context.free_practice_allowed_languages[0], 'cpp');
  assert.equal(data.omittedMembers, 0);
});
test('interactive transcript preserves direction, line whitespace and explanation', async () => {
  const data = await readProblemPackage(await archive('interactive'), 1234);
  assert.equal(data.examples.length, 1);
  const example = data.examples[0];
  assert.equal(example.ordinal, 3);
  assert.deepEqual(example.interaction.lines, [
    { dir: 'validator', line: '3 ' }, { dir: 'user', line: '5' }, { dir: 'validator', line: '' }
  ]);
  assert.match(example.explanation, /~~~mermaid/);
  assert.equal(example.input, undefined);
});
test('reject unsafe or mismatched packages', async () => {
  await assert.rejects(readProblemPackage(await archive('unsafe'), 1234));
  await assert.rejects(readProblemPackage(await archive('standard'), 9999));
  await assert.rejects(readProblemPackage(Buffer.from('not a ZIP'), 1234));
});
test('statement data cannot escape the inert JSON element', async () => {
  const data = await readProblemPackage(await archive('standard'), 1234);
  data.statement = '</script><script>alert(1)</script>';
  const html = renderStatementView(data, { cspSource: 'https://assets.example', nonce: 'test-nonce',
    uri: file => 'https://assets.example/' + file });
  assert.ok(!html.includes(data.statement));
  assert.match(html, /\\u003c\/script\\u003e/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'nonce-test-nonce'/);
  assert.match(html, /vendor\/mermaid.tiny.js/);
  assert.match(html, /vendor\/viz-global.js/);
});
