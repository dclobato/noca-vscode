const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CredentialStore, normalizeServer, CREDENTIAL_KEY, RETENTION_HOURS } = require('../out/credentials');
const { TOKEN } = require('./mock-arena.cjs');

function makeStore() {
  const memory = new Map();
  const secrets = {
    get: async key => memory.get(key),
    store: async (key, value) => { memory.set(key, value); },
    delete: async key => { memory.delete(key); }
  };
  let now = 1000000;
  return { secrets, memory, store: new CredentialStore(secrets, () => now),
    advance: ms => { now += ms; }, clock: () => now };
}
test('HTTPS with deployment prefix, no credentials/query/fragment', () => {
  assert.equal(normalizeServer(' https://ARENA.example:443/training/ '), 'https://arena.example/training');
  for (const url of ['http://arena.example', 'https://user:pass@arena.example', 'https://a/?token=x', 'https://a/#x']) {
    assert.throws(() => normalizeServer(url));
  }
});
test('all permitted durations expire absolutely, including across restart', async () => {
  for (const hours of RETENTION_HOURS) {
    const { store, memory, secrets, advance, clock } = makeStore();
    const saved = await store.save('https://arena.example', TOKEN, hours);
    assert.equal(saved.expiresAt, clock() + hours * 3600000);
    advance(hours * 3600000 - 1);
    const restarted = new CredentialStore(secrets, clock);
    assert.deepEqual(await restarted.read(), saved);
    advance(1);
    assert.equal(await restarted.read(), undefined);
    assert.equal(memory.has(CREDENTIAL_KEY), false);
  }
});
test('reject invalid tokens and duration; removal and replacement', async () => {
  const { store } = makeStore();
  await assert.rejects(store.save('https://a', TOKEN, 25));
  await assert.rejects(store.save('https://a', TOKEN, 0));
  await assert.rejects(store.save('https://a', 'noca_ct_' + 'a'.repeat(43), 2));
  await store.save('https://a', TOKEN, 2);
  await store.save('https://b', TOKEN, 1);
  assert.equal((await store.read()).server, 'https://b');
  await store.remove();
  assert.equal(await store.read(), undefined);
});
test('discard corrupted or overlong stored credentials', async () => {
  const { store, secrets, clock, memory } = makeStore();
  for (const value of ['{', 'null', JSON.stringify({ server: 'https://a', token: TOKEN,
    expiresAt: clock() + 25 * 3600000 })]) {
    await secrets.store(CREDENTIAL_KEY, value);
    assert.equal(await store.read(), undefined);
    assert.equal(memory.has(CREDENTIAL_KEY), false);
  }
});
test('two hours is the default; forever survives restart and can be removed', async () => {
  const { DEFAULT_RETENTION } = require('../out/credentials');
  assert.equal(DEFAULT_RETENTION, 2);
  const { store, secrets, advance, clock } = makeStore();
  const saved = await store.save('https://arena.example', TOKEN, 'forever');
  assert.equal(saved.expiresAt, null);
  advance(365 * 24 * 3600000);
  const restarted = new CredentialStore(secrets, clock);
  assert.deepEqual(await restarted.read(), saved);
  await restarted.remove();
  assert.equal(await restarted.read(), undefined);
});
test('HTTP is allowed only for literal IPs in 10.0.0.0/8', () => {
  for (const url of ['http://10.0.0.0', 'http://10.255.255.255', 'http://10.0.1.27:8000/arena']) {
    assert.equal(normalizeServer(url), url);
  }
  for (const url of ['http://9.255.255.255', 'http://11.0.0.0', 'http://192.168.1.1',
    'http://10.0.0.1.example.com', 'http://localhost', 'http://127.0.0.1',
    'http://10.0.0.1@outside.example', 'http://10.0.0.1/?token=x']) {
    assert.throws(() => normalizeServer(url));
  }
});
test('ten-minute token expires exactly after ten minutes', async () => {
  const { store, advance, clock, memory } = makeStore();
  const saved = await store.save('https://arena.example', TOKEN, '10min');
  assert.equal(saved.expiresAt, clock() + 600000);
  advance(599999);
  assert.deepEqual(await store.read(), saved);
  advance(1);
  assert.equal(await store.read(), undefined);
  assert.equal(memory.has(CREDENTIAL_KEY), false);
});
