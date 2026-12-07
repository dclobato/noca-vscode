const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ArenaError } = require('../out/api-client');
const { problemNumber, freePracticeLanguages, submissionBody, makePending, matchesSource,
  mayHaveBeenSubmitted, PendingSubmissionStore, PENDING_KEY } = require('../out/submission-plan');

const context = { free_practice: true, free_practice_allowed_languages: ['gcc-cpp23', 'python3', 'pypy3', 'python3-ext'],
  problem_sets: [{ is_accepting: true, allowed_languages: ['rust'] }] };
const credential = { server: 'https://arena.example', token: 'noca_at_' + 'a'.repeat(43), expiresAt: null };

test('public problem numbers are positive safe integers', () => {
  assert.equal(problemNumber(' 1234 '), 1234);
  for (const value of ['', '0', '-1', '1.5', '1e3', '9007199254740992', '../1234']) {
    assert.equal(problemNumber(value), undefined);
  }
});

test('only free-practice languages are offered and exact associated variant comes first', () => {
  const options = freePracticeLanguages(context, 'python', 'pypy3');
  assert.deepEqual(options.map(option => option.id), ['pypy3', 'python3', 'python3-ext', 'gcc-cpp23']);
  assert.equal(options[0].associated, true);
  assert.equal(options[1].recommended, true);
  assert.ok(!options.some(option => option.id === 'rust'));
  assert.throws(() => freePracticeLanguages({ ...context, free_practice: false }, 'python'), ArenaError);
  assert.throws(() => freePracticeLanguages({ ...context, free_practice_allowed_languages: [] }, 'python'), ArenaError);
});

test('preserve exact UTF-8 source and free-practice destination; reject empty/NUL', () => {
  const source = 'print("ação")\r\n\n';
  assert.deepEqual(submissionBody('python3', source), { language_id: 'python3', source_code: source, problem_set_id: null });
  assert.throws(() => submissionBody('python3', '  \n'), ArenaError);
  assert.throws(() => submissionBody('python3', 'abc\0'), ArenaError);
});

test('pending retry survives restart, retains key and hash but never saves source', async () => {
  const memory = new Map();
  const secrets = { get: async key => memory.get(key), store: async (key, value) => memory.set(key, value),
    delete: async key => memory.delete(key) };
  let now = 100000;
  const source = 'print("an unsaved solution")\n';
  const body = submissionBody('python3', source);
  const root = require('node:path').resolve('workspace');
  const attempt = makePending(credential, 1234, 'solution.py', body, now, root);
  const store = new PendingSubmissionStore(secrets, () => now);
  await store.save(attempt);
  assert.ok(!memory.get(PENDING_KEY).includes(source));
  assert.ok(!memory.get(PENDING_KEY).includes(credential.token));
  const reopened = new PendingSubmissionStore(secrets, () => now);
  assert.deepEqual(await reopened.get(credential), attempt);
  assert.equal((await reopened.get(credential)).workspaceDirectory, root);
  assert.equal(matchesSource(attempt, source), true);
  assert.equal(matchesSource(attempt, source + '\n'), false);
  now += 24 * 3600000;
  assert.equal(await reopened.get(credential), undefined);
  assert.equal(memory.has(PENDING_KEY), false);
});

test('different or expired credentials cannot access retry records', async () => {
  const memory = new Map();
  const secrets = { get: async key => memory.get(key), store: async (key, value) => memory.set(key, value),
    delete: async key => memory.delete(key) };
  const now = 100000;
  const store = new PendingSubmissionStore(secrets, () => now);
  const attempt = makePending(credential, 1234, 'main.py', submissionBody('python3', 'code'), now);
  await store.save(attempt);
  assert.equal(await store.get({ ...credential, token: 'another' }), undefined);
  assert.equal(memory.has(PENDING_KEY), false);
  const finite = { ...credential, expiresAt: now };
  await store.save(makePending(finite, 1234, 'main.py', submissionBody('python3', 'code'), now));
  assert.equal(await store.get(finite), undefined);
});

test('only uncertain failures must preserve the retry key after first send', () => {
  assert.equal(mayHaveBeenSubmitted(new ArenaError('network')), true);
  assert.equal(mayHaveBeenSubmitted(new ArenaError('unavailable', 503)), true);
  for (const status of [401,403,404,409,413,422,429]) {
    assert.equal(mayHaveBeenSubmitted(new ArenaError('rejected', status)), false);
  }
});
