const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ArenaClient, ArenaError } = require('../out/api-client');
const { mockArena, TOKEN, SUBMISSION_ID, profile, submission, verdict } = require('./mock-arena.cjs');
const server = 'https://arena.example/training';
const credential = (overrides = {}) => ({ server, token: TOKEN, expiresAt: Date.now() + 3600000, ...overrides });
const key = '9fa07d65-e6ec-45a8-8faa-febbfa868288';
test('profile, submission, and verdict use documented paths, headers and JSON', async () => {
  const mock = mockArena({ prefix: '/training' });
  const client = new ArenaClient(server, async () => credential(), mock.transport);
  assert.deepEqual(await client.getProfile(), profile);
  const body = { language_id: 'gcc-c17', source_code: 'int main(){return 0;}\n', problem_set_id: null };
  assert.deepEqual(await client.createSubmission(1234, body, key), submission);
  assert.deepEqual(await client.getSubmission(SUBMISSION_ID), verdict);
  assert.deepEqual(JSON.parse(mock.calls[1].options.body), body);
  assert.equal(mock.calls[1].options.headers['Idempotency-Key'], key);
});
test('do not send absent, expired or differently bound credentials', async () => {
  const mock = mockArena();
  for (const value of [undefined, credential({ expiresAt: Date.now() }), credential({ server: 'https://other.example' }),
    credential({ server: 'https://arena.example/other' })]) {
    const client = new ArenaClient(server, async () => value, mock.transport);
    await assert.rejects(client.getProfile(), ArenaError);
  }
  assert.equal(mock.calls.length, 0);
});
test('fetch fresh credentials per request and stop after removal', async () => {
  const mock = mockArena({ prefix: '/training' });
  let value = credential();
  const client = new ArenaClient(server, async () => value, mock.transport);
  await client.getProfile();
  value = undefined;
  await assert.rejects(client.getProfile(), ArenaError);
  assert.equal(mock.calls.length, 1);
});
test('HTTP failures have safe messages and no automatic retry', async () => {
  for (const status of [401,403,404,409,413,422,429,503]) {
    const mock = mockArena({ errorStatus: status });
    const client = new ArenaClient(server, async () => credential(), mock.transport);
    await assert.rejects(client.getProfile(), error => error instanceof ArenaError && error.status === status &&
      (status !== 429 || error.retryAfter === '5'));
    assert.equal(mock.calls.length, 1);
  }
});
test('invalid IDs and redirect/network errors cannot leak arbitrary error text', async () => {
  const mock = mockArena();
  const client = new ArenaClient(server, async () => credential(), mock.transport);
  await assert.rejects(client.getSubmission('../users/me'), ArenaError);
  await assert.rejects(client.createSubmission(-1, {}, key), ArenaError);
  await assert.rejects(client.createSubmission(1234, {}, 'bad'), ArenaError);
  assert.equal(mock.calls.length, 0);
  const broken = new ArenaClient(server, async () => credential(), async () => { throw Error(TOKEN); });
  await assert.rejects(broken.getProfile(), error => !error.message.includes(TOKEN));
});
test('malformed JSON is rejected', async () => {
  const client = new ArenaClient(server, async () => credential(), async () => new Response('not json'));
  await assert.rejects(client.getProfile(), ArenaError);
});
test('a token explicitly stored without a local deadline can authenticate', async () => {
  const mock = mockArena({ prefix: '/training' });
  const client = new ArenaClient(server, async () => credential({ expiresAt: null }), mock.transport);
  assert.deepEqual(await client.getProfile(), profile);
});
test('private HTTP development server retains exact credential binding', async () => {
  const privateServer = 'http://10.0.1.27:8000/training';
  const mock = mockArena({ prefix: '/training' });
  const client = new ArenaClient(privateServer, async () => credential({ server: privateServer }), mock.transport);
  assert.deepEqual(await client.getProfile(), profile);
  assert.equal(mock.calls[0].url, privateServer + '/api/v1/users/me');
  const other = new ArenaClient('http://10.0.1.28:8000/training',
    async () => credential({ server: privateServer }), mock.transport);
  await assert.rejects(other.getProfile(), ArenaError);
  assert.equal(mock.calls.length, 1);
});
test('catalogue preserves an empty page and exact pagination in the request', async () => {
  const client = new ArenaClient(server, async () => credential(), async (url, options) => {
    const requested = new URL(url);
    assert.equal(requested.pathname, '/training/api/v1/problems');
    assert.equal(requested.searchParams.get('search'), 'unmatched');
    assert.equal(requested.searchParams.get('limit'), '25');
    assert.equal(requested.searchParams.get('offset'), '50');
    assert.equal(options.method, 'GET');
    return Response.json({ total: 0, limit: 25, offset: 50, items: [] });
  });
  assert.deepEqual(await client.listProblems({ search: 'unmatched', offset: 50 }),
    { total: 0, limit: 25, offset: 50, items: [] });
});

test('competitor package enforces errors and preserves binary response', async () => {
  const archive = await require('node:fs/promises').readFile(
    require('node:path').join(__dirname, 'fixtures', 'package-standard.zip'));
  const client = new ArenaClient(server, async () => credential(), async (url, options) => {
    assert.equal(url, server + '/api/v1/problems/1234/package');
    assert.equal(options.headers.Accept, 'application/zip, application/problem+json');
    assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
    return new Response(archive, { headers: { 'Content-Type': 'application/zip' } });
  });
  assert.deepEqual(await client.getProblemPackage(1234), archive);
  for (const status of [401, 403, 404, 429, 503]) {
    const mock = mockArena({ errorStatus: status });
    const denied = new ArenaClient(server, async () => credential(), mock.transport);
    await assert.rejects(denied.getProblemPackage(1234), error => error instanceof ArenaError && error.status === status);
    assert.equal(mock.calls.length, 1);
  }
  const invalid = new ArenaClient(server, async () => credential(), async () => Response.json({ unexpected: true }));
  await assert.rejects(invalid.getProblemPackage(1234), ArenaError);
});
