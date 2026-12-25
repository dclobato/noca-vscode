const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { ArenaClient, ArenaError } = require('../out/api-client');
const { isArenaProblemNumber, parseEditorialNumber, parseProblemEditorial } = require('../out/editorial-model');
const { renderEditorialView, renderEditorialNotice } = require('../out/editorial-view');
const { renderStatementView } = require('../out/statement-view');
const { readProblemPackage } = require('../out/problem-package');
const { mockArena, TOKEN, editorial } = require('./mock-arena.cjs');
const server = 'https://arena.example/training';
const credential = { server, token: TOKEN, expiresAt: null };
const assets = { cspSource: 'https://assets.example', nonce: 'test-nonce', uri: name => 'https://assets.example/' + name };

function assertScriptOrder(html, entry) {
  const order = ['vendor/marked.min.js', 'vendor/purify.min.js', 'markdown-directives.js', 'noca-math-shield.js',
    'vendor/katex.min.js', 'vendor/auto-render.min.js', 'vendor/mermaid.tiny.js', 'markdown-renderer.js', entry];
  const indexes = order.map(file => html.indexOf('src="https://assets.example/' + file + '" defer'));
  assert.ok(indexes.every((index, i) => index >= 0 && (i === 0 || index > indexes[i-1])), 'all deferred dependencies precede the view entry');
}

test('editorial-only token uses the dedicated private GET without profile, search or package authorization', async () => {
  const mock = mockArena({ prefix: '/training', capabilities: ['editorials:read'] });
  const client = new ArenaClient(server, async () => credential, mock.transport);
  assert.deepEqual(await client.getProblemEditorial(1234), editorial);
  assert.equal(mock.calls.length, 1);
  const { url, options } = mock.calls[0];
  assert.equal(url, server + '/api/v1/problems/1234/editorial');
  assert.equal(options.method, 'GET');
  assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.equal(options.cache, 'no-store');
  await assert.rejects(client.getProfile(), e => e.status === 403);
  await assert.rejects(client.getProblemPackage(1234), e => e.status === 403);
  const other = mockArena({ prefix: '/training', capabilities: ['profile:read', 'problems:package'] });
  const unauthorized = new ArenaClient(server, async () => credential, other.transport);
  await assert.rejects(unauthorized.getProblemEditorial(1234), e => e.status === 403);
  assert.equal(other.calls.length, 1);
});

test('server controls always, after_ac and after_n_tries; all unavailable cases are indistinguishable', async () => {
  for (const options of [{ editorialPolicy: 'always' }, { editorialPolicy: 'after_ac', editorialSolved: true },
    { editorialPolicy: 'after_n_tries', editorialSolved: true }, { editorialPolicy: 'after_n_tries', editorialTriesReached: true }]) {
    const mock = mockArena({ prefix: '/training', capabilities: ['editorials:read'], ...options });
    const client = new ArenaClient(server, async () => credential, mock.transport);
    assert.deepEqual(await client.getProblemEditorial(1234), { ...editorial, release_policy: options.editorialPolicy });
  }
  for (const options of [{ editorialPolicy: 'never', editorialSolved: true }, { editorialPolicy: 'after_ac' },
    { editorialPolicy: 'after_n_tries' }, { editorialExists: false }, { problemVisible: false }]) {
    const mock = mockArena({ prefix: '/training', capabilities: ['editorials:read'], ...options });
    const client = new ArenaClient(server, async () => credential, mock.transport);
    await assert.rejects(client.getProblemEditorial(1234), e => e.status === 404 && e.message === 'Editorial not available.');
  }
  const ambiguous = new ArenaClient(server, async () => credential, async () => new Response('secret reason and source', { status: 404 }));
  await assert.rejects(ambiguous.getProblemEditorial(1234), e => e.status === 404 && e.message === 'Editorial not available.');
});

test('number parsing validates positive int32 and rejects mismatched/malformed/oversized responses', async () => {
  assert.equal(parseEditorialNumber(' 001234 '), 1234);
  assert.equal(parseEditorialNumber('2147483647'), 2147483647);
  for (const value of ['0', '-1', '1.0', '+1', '1e3', '2147483648', '../12', '', '１２３']) {
    assert.equal(parseEditorialNumber(value), undefined);
  }
  const mock = mockArena({ prefix: '/training' });
  const client = new ArenaClient(server, async () => credential, mock.transport);
  for (const number of [0, -3, 1.5, 2147483648, Infinity, NaN, '1234', null]) {
    assert.equal(isArenaProblemNumber(number), false);
    await assert.rejects(client.getProblemEditorial(number), ArenaError);
  }
  assert.equal(mock.calls.length, 0);
  for (const value of [null, [], {}, { ...editorial, arena_number: 1235 }, { ...editorial, title: null },
    { ...editorial, title: 'x'.repeat(4097) }, { ...editorial, release_policy: 'never' }, { ...editorial, release_policy: 'unknown' },
    { ...editorial, editorial: null }, { ...editorial, editorial: '\ud800' }, { ...editorial, editorial: 'á'.repeat(262145) }]) {
    assert.equal(parseProblemEditorial(value, 1234), undefined);
  }
  const projection = { ...editorial, extra: TOKEN };
  assert.deepEqual(parseProblemEditorial(projection, 1234), editorial);
  for (const make of [() => new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    () => new Response(Buffer.from([0xff]), { headers: { 'Content-Type': 'application/json' } }),
    () => Response.json(null), () => new Response(JSON.stringify(editorial)), () => new Response(null, { status: 204 }),
    () => Response.json(editorial, { headers: { 'Content-Length': '9999999' } }),
    () => new Response('x'.repeat(4 * 1024 * 1024 + 1), { headers: { 'Content-Type': 'application/json' } })]) {
    const bad = new ArenaClient(server, async () => credential, async () => make());
    await assert.rejects(bad.getProblemEditorial(1234), ArenaError);
  }
  for (const status of [401,403,422,429,503]) {
    const bad = new ArenaClient(server, async () => credential, async () => new Response(TOKEN, { status, headers: { 'Retry-After': '21' } }));
    await assert.rejects(bad.getProblemEditorial(1234), e => e.status === status && e.retryAfter === '21' && !e.message.includes(TOKEN));
  }
});

test('editorial HTML embeds original Markdown only in inert JSON and loads the shared local renderer', async () => {
  const maliciousTitle = { ...editorial, title: '<img src=x> Shortest Path' };
  const html = renderEditorialView(maliciousTitle, assets);
  const data = html.match(/<script type="application\/json" id="editorial-data">([\s\S]+?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(data), maliciousTitle);
  assert.match(data, /\\u003c\/script\\u003e/);
  assert.doesNotMatch(data, /<script|<img/);
  const markup = html.replace(data, '');
  assert.match(markup, /<title>&lt;img src=x&gt; Shortest Path<\/title>/);
  assert.match(markup, /default-src 'none'/);
  assert.match(markup, /img-src data:/);
  assert.match(markup, /connect-src https:\/\/assets\.example/);
  assert.match(markup, /script-src 'nonce-test-nonce'/);
  assert.doesNotMatch(markup, /example\.invalid|<script>window|onerror=|id="package-data"|prepare-workspace|submit-solution/);
  for (const resource of ['vendor/marked.min.js', 'vendor/purify.min.js', 'vendor/katex.min.js', 'vendor/mermaid.tiny.js',
    'vendor/viz-global.js', 'markdown-renderer.js', 'editorial.js']) assert.ok(markup.includes(resource));
  assertScriptOrder(markup, 'editorial.js');
  const notice = renderEditorialNotice(1234, '<script>private</script>');
  assert.doesNotMatch(notice, /<script>|editorial-data/);
  assert.match(notice, /&lt;script&gt;private&lt;\/script&gt;/);
  for (const file of ['markdown-renderer.js', 'editorial.js', 'statement.js']) {
    const code = await fs.readFile(path.join(__dirname, '..', 'media', file), 'utf8');
    assert.doesNotThrow(() => new vm.Script(code));
  }
  const renderer = await fs.readFile(path.join(__dirname, '..', 'media', 'markdown-renderer.js'), 'utf8');
  assert.match(renderer, /DOMPurify\.sanitize/);
  assert.match(renderer, /document\.createTextNode/);
  assert.match(renderer, /trust: false/);
  assert.match(renderer, /securityLevel: 'strict'/);
  assert.match(renderer, /Graphviz timeout/);
});

test('the statement action is enabled for both current and stale availability hints and older snapshots', async () => {
  const archive = await fs.readFile(path.join(__dirname, 'fixtures', 'package-standard.zip'));
  const pkg = await readProblemPackage(archive, 1234);
  for (const [value, hint] of [[true, /editorial was available/], [false, /editorial was not available/], [undefined, /Availability not recorded/]]) {
    const preview = { ...pkg, context: { ...pkg.context, editorial_available: value } };
    const html = renderStatementView(preview, assets, true, true, true);
    assert.match(html, /<button type="button" id="open-editorial">Open Editorial<\/button>/);
    assert.match(html, hint);
    assert.match(html, /Arena checks access again when opened/);
    assert.match(html, /markdown-renderer.js/);
    assertScriptOrder(html, 'statement.js');
    assert.doesNotMatch(html, /editorial-data/);
  }
});
