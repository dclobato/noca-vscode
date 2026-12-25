const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { parseProblemQuery, problemQueryString, isProblemPage } = require('../out/problem-query');
const { renderProblemBrowser } = require('../out/problem-browser-view');

test('serialize the exact API query, including repeated categories and offset', () => {
  const query = parseProblemQuery({ search: ' shortest path & graph ', category_slugs: ['bfs', 'dfs'],
    collection: 'obi', language: 'pt', judge_type: 'interactive', source: '__none__',
    sort_by: 'rating_desc', limit: 50, offset: 100 });
  const params = new URLSearchParams(problemQueryString(query));
  assert.equal(params.get('search'), 'shortest path & graph');
  assert.deepEqual(params.getAll('category_slugs'), ['bfs', 'dfs']);
  assert.equal(params.get('collection'), 'obi');
  assert.equal(params.get('language'), 'pt');
  assert.equal(params.get('judge_type'), 'interactive');
  assert.equal(params.get('source'), '__none__');
  assert.equal(params.get('sort_by'), 'rating_desc');
  assert.equal(params.get('limit'), '50');
  assert.equal(params.get('offset'), '100');
});
test('omitted ordering is automatic, page defaults match contract', () => {
  const query = new URLSearchParams(problemQueryString({}));
  assert.equal(query.get('limit'), '25');
  assert.equal(query.get('offset'), '0');
  assert.equal(query.has('sort_by'), false);
});
test('reject invalid query values and malformed pages', () => {
  for (const query of [null, [], { offset: -1 }, { limit: 101 }, { language: 'cpp' },
    { category_slugs: ['bfs', 3] }, { sort_by: 'unknown' }, { judge_type: 'invalid' }]) {
    assert.equal(parseProblemQuery(query), undefined);
  }
  assert.equal(isProblemPage({ total: 10, offset: 25, limit: 25, items: [] }), true);
  assert.equal(isProblemPage({ total: 0, offset: 0, limit: 25, items: [{}] }), false);
  assert.equal(isProblemPage({ total: -1, offset: 0, limit: 25, items: [] }), false);
});
test('difficulty accepts the full 0-10 range, including legacy zero ratings', () => {
  const page = value => ({ total: 1, offset: 0, limit: 25, items: [{
    arena_number: 1234, title: 'Legacy', author: null, source: null, statement_language: null,
    judge_type: 'standard', collection: null, categories: [], difficulty: { value, state: 'measured' },
    attempted_users: 0, solved_users: 0, ac_rate: null, favorite_users: 0, is_solved: false, is_favorite: false
  }] });
  for (const value of [0, 0.1, 10, null]) { assert.equal(isProblemPage(page(value)), true); }
  for (const value of [-0.1, 10.1, '0', undefined]) { assert.equal(isProblemPage(page(value)), false); }
});
test('webview HTML contains the full catalogue controls and valid static script', () => {
  const html = renderProblemBrowser('test-nonce');
  for (const label of ['Categories', 'Collection', 'Language', 'Judge type', 'Source',
    'Difficulty', 'User solves', 'AC rate', 'Favorites', 'Solved?', 'Previous', 'Next']) {
    assert.ok(html.includes(label));
  }
  const script = html.match(/<script nonce="test-nonce">([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(!script.includes('innerHTML'));
});
