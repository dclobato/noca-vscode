const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ArenaClient, ArenaError } = require('../out/api-client');
const { parsePersonalRanking, safeProfileUrl } = require('../out/ranking-model');
const { renderRanking } = require('../out/ranking-view');
const { mockArena, TOKEN, ranking } = require('./mock-arena.cjs');
const server = 'https://arena.example/training';
const credential = { server, token: TOKEN, expiresAt: null };
const render = data => renderRanking('fixture-nonce', { ranking: parsePersonalRanking(data, server) });

test('ranking-only token works independently of profile and uses private authenticated GET', async () => {
  const mock = mockArena({ prefix: '/training', capabilities: ['ranking:read'] });
  const client = new ArenaClient(server, async () => credential, mock.transport);
  assert.deepEqual(await client.getMyRanking(), ranking);
  assert.equal(mock.calls[0].url, server + '/api/v1/ranking/me');
  assert.equal(mock.calls[0].options.headers.Authorization, 'Bearer ' + TOKEN);
  assert.equal(mock.calls[0].options.cache, 'no-store');
  await assert.rejects(client.getProfile(), e => e.status === 403);
  const profileOnly = mockArena({ prefix: '/training', capabilities: ['profile:read'] });
  const denied = new ArenaClient(server, async () => credential, profileOnly.transport);
  await assert.rejects(denied.getMyRanking(), e => e.status === 403);
  assert.equal(profileOnly.calls.length, 1);
});

test('same-rank neighbors on both sides, server ordering, personal metrics and anonymity', () => {
  const { html, links } = render(ranking);
  const table = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
  assert.deepEqual([...table.matchAll(/<td>(\d+)<\/td><th/g)].map(m => Number(m[1])), [343, 345, 345, 345, 348]);
  const names = ['Public neighbor', 'Hidden user', 'Example Student', 'Private profile', 'Another neighbor'];
  const indexes = names.map(name => table.indexOf(name));
  assert.ok(indexes.every((index, i) => index >= 0 && (i === 0 || index > indexes[i-1])));
  assert.match(table, /<tr class="own">.*?\s*<td>345<\/td><th scope="row">Example Student <span class="badge">You/s);
  assert.match(html, /1250/);
  assert.match(html, /2026-12-06 03:00:00 UTC/);
  assert.match(html, /82%/);
  assert.match(html, /87/);
  assert.match(html, /1520/);
  assert.deepEqual(links, [ranking.above[0].profile_url, ranking.below[1].profile_url]);
  assert.ok(!html.includes('https://arena.example'));
  assert.ok(!html.includes(TOKEN));
  assert.match(html, /default-src 'none'/);
  assert.equal((table.match(/data-profile="/g) || []).length, 2);
});

test('extremes and hidden owner; missing timestamp and partial data are distinct from zero', () => {
  const first = { ...ranking, computed_at: null, total_users: 1, above: [], below: [],
    me: { ...ranking.me, rank: 1, profile_url: null, rating: 0, solved_problems: 0, confidence: 0 } };
  const { html, links } = render(first);
  assert.match(html, /No users above/);
  assert.match(html, /No users below/);
  assert.match(html, /Your rating last computed: Not available/);
  assert.match(html, /0%/);
  assert.match(html, /Example Student/);
  assert.match(html, /class="own"/);
  assert.deepEqual(links, []);
  assert.match(render({ ...ranking, above: [] }).html, /No users above/);
  assert.match(render({ ...ranking, below: [] }).html, /No users below/);
  const partial = render({ me: { rating: 0, display_name: 'Partial owner' }, above: [{ rank: 9, confidence: 101 }] });
  assert.match(partial.html, /Partial owner/);
  assert.match(partial.html, /Users below unavailable/);
  assert.match(partial.html, /title="Not available">—/);
  assert.doesNotMatch(partial.html, /101%/);
  const empty = render(null);
  assert.match(empty.html, /Your ranking is not available/);
  assert.match(empty.html, /Users above unavailable/);
  assert.match(empty.html, /Users below unavailable/);
  assert.equal(parsePersonalRanking({ ...ranking, above: Array(15).fill(ranking.above[0]) }, server).above.length, 10);
});

test('ignore extra identifiers; unsafe profile URL, hidden profile and HTML are never rendered as links', () => {
  const url = ranking.above[0].profile_url;
  const unsafe = [url + '?token=' + TOKEN, url + '#secret', url.replace('arena.example', 'other.example'),
    url.replace('https://', 'https://name:pass@'), url.replace('https:', 'http:'), 'javascript:alert(1)',
    'command:workbench.action.openSettings', 'file:///tmp/a', url.replace('/training/', '/'), url.replace('/profile/', '/other/')];
  for (const candidate of unsafe) assert.equal(safeProfileUrl(candidate, server), null);
  assert.equal(safeProfileUrl(url, server), url);
  assert.equal(safeProfileUrl('http://10.0.0.1:8000/profile/4af12ef4-79ba-47ac-aca2-2acf7d532735', 'http://10.0.0.1:8000'),
    'http://10.0.0.1:8000/profile/4af12ef4-79ba-47ac-aca2-2acf7d532735');
  const malicious = { ...ranking, above: [{ ...ranking.above[1], profile_url: url, username: 'secret-username', id: 'secret-id' }],
    below: [{ ...ranking.below[0], display_name: '<img src=x onerror=alert(1)>', profile_url: unsafe[0] }] };
  const projected = parsePersonalRanking(malicious, server);
  assert.equal(projected.above[0].profile_url, null);
  assert.ok(!('username' in projected.above[0]));
  const { html, links } = render(malicious);
  assert.deepEqual(links, []);
  assert.match(html, /Hidden user/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /secret-username|secret-id|<img src=x/);
});

test('empty, malformed and error responses are safe; Retry-After is preserved', async () => {
  for (const response of [new Response(null, { status: 204 }), new Response(''), Response.json(null), Response.json({})]) {
    const client = new ArenaClient(server, async () => credential, async () => response);
    assert.deepEqual(await client.getMyRanking(), { computed_at: null, total_users: null, me: null, above: null, below: null });
  }
  for (const response of [new Response('{'), Response.json([]), Response.json('unexpected')]) {
    const client = new ArenaClient(server, async () => credential, async () => response);
    await assert.rejects(client.getMyRanking(), ArenaError);
  }
  for (const status of [401, 403, 429, 503]) {
    const mock = mockArena({ errorStatus: status });
    const client = new ArenaClient(server, async () => credential, mock.transport);
    await assert.rejects(client.getMyRanking(), e => e instanceof ArenaError && e.status === status && (status !== 429 || e.retryAfter === '5'));
    assert.equal(mock.calls.length, 1);
  }
});
