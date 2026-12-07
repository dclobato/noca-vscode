const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ArenaClient, ArenaError } = require('../out/api-client');
const { parseMyBadges, safeBadgeImageUrl } = require('../out/badge-model');
const { fetchBadgeImage, loadBadgeImages } = require('../out/badge-images');
const { renderBadges } = require('../out/badge-view');
const { mockArena, TOKEN, badges, PNG } = require('./mock-arena.cjs');
const server = 'https://arena.example/training';
const credential = { server, token: TOKEN, expiresAt: null };
const first = badges.items[0];
const data = 'data:image/png;base64,' + PNG.toString('base64');
const pngResponse = (body = PNG, headers = {}) => new Response(body, { headers: { 'Content-Type': 'image/png', ...headers } });
const signal = () => new AbortController().signal;

test('badges-only token uses owner-only GET independently of profile, ranking and related capabilities', async () => {
  const mock = mockArena({ prefix: '/training', capabilities: ['badges:read'] });
  const client = new ArenaClient(server, async () => credential, mock.transport);
  assert.deepEqual(await client.getMyBadges(), badges);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, server + '/api/v1/users/me/badges');
  assert.equal(mock.calls[0].options.method, 'GET');
  assert.equal(mock.calls[0].options.headers.Authorization, 'Bearer ' + TOKEN);
  assert.equal(mock.calls[0].options.cache, 'no-store');
  await assert.rejects(client.getProfile(), e => e.status === 403);
  await assert.rejects(client.getMyRanking(), e => e.status === 403);
  await assert.rejects(client.getSubmission(badges.items[1].submission_id), e => e.status === 403);
  await assert.rejects(client.getSubmissionSource(badges.items[1].submission_id), e => e.status === 403);
  await assert.rejects(client.getProblemPackage(1234), e => e.status === 403);
  const other = mockArena({ prefix: '/training', capabilities: ['profile:read', 'ranking:read', 'submissions:source'] });
  const denied = new ArenaClient(server, async () => credential, other.transport);
  await assert.rejects(denied.getMyBadges(), e => e.status === 403);
  assert.equal(other.calls.length, 1);
});

test('preserve server order, counts, watermark semantics, award date, and opaque action references', () => {
  const parsed = parseMyBadges(badges, server);
  assert.deepEqual(parsed, badges);
  const { html, references } = renderBadges('fixture-nonce', { badges: parsed, images: new Map([[first.image_url, data]]) });
  const index = badges.items.map(b => html.indexOf(b.name));
  assert.ok(index[0] > 0 && index[0] < index[1] && index[1] < index[2]);
  assert.match(html, /<strong>3<\/strong>/);
  assert.match(html, /Badge processing reference/);
  assert.match(html, /2026-12-06 12:15:00 UTC/);
  assert.match(html, /not an award time or the exact time a badge cycle finished/);
  assert.match(html, /Awarded<\/span> 2026-11-18 10:15:00 UTC/);
  assert.match(html, /Solve a problem on the first attempt/);
  assert.match(html, /Problem #1250/);
  assert.match(html, /View verdict/);
  assert.match(html, /Retrieve source/);
  assert.match(html, /problems:package/);
  assert.match(html, /submissions:verdict/);
  assert.match(html, /submissions:source/);
  assert.ok(html.includes(data));
  assert.match(html, /Image unavailable/);
  assert.match(html, /img-src data:/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /https:\/\/arena\.example|d6996b46|3fafeb4a/);
  assert.ok(!html.includes(TOKEN));
  assert.deepEqual(references, badges.items.map(({ submission_id, arena_number }) => ({ submission_id, arena_number })));
  const empty = renderBadges('fixture-nonce', { badges: parseMyBadges({ computed_at: null, total: 0, items: [] }, server), images: new Map() });
  assert.match(empty.html, /<strong>0<\/strong>/);
  assert.match(empty.html, /Badge processing reference/);
  assert.match(empty.html, /Not available/);
  assert.match(empty.html, /No achievements yet/);
  assert.deepEqual(empty.references, []);
  const emptyWithWatermark = renderBadges('fixture-nonce', { badges: parseMyBadges({ computed_at: badges.computed_at, total: 0, items: [] }, server), images: new Map() });
  assert.match(emptyWithWatermark.html, /2026-12-06 12:15:00 UTC/);
});

test('unsafe optional fields do not create actions, raw HTML or remote image URLs', () => {
  const raw = { computed_at: null, total: 1, items: [{ ...first, name: '<img src=x onerror=alert(1)>', description: '<script>secret</script>',
    submission_id: 'invalid', arena_number: -1, image_url: 'https://untrusted.example/badge.png',
    extra: 'private-extra' }] };
  const parsed = parseMyBadges(raw, server);
  assert.equal(parsed.items[0].submission_id, null);
  assert.equal(parsed.items[0].arena_number, null);
  assert.equal(parsed.items[0].image_url, null);
  assert.equal(parsed.items[0].awarded_at, first.awarded_at);
  assert.ok(!('extra' in parsed.items[0]));
  const { html, references } = renderBadges('fixture-nonce', { badges: parsed, images: new Map() });
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;script&gt;secret&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img src=x|<script>secret|private-extra|untrusted\.example|data-action="/);
  assert.deepEqual(references, [{ submission_id: null, arena_number: null }]);
  const incomplete = parseMyBadges({ ...raw, items: [{ ...raw.items[0], arena_number: 42 }] }, server);
  const html2 = renderBadges('fixture-nonce', { badges: incomplete, images: new Map() }).html;
  assert.match(html2, /Problem #42/);
  assert.doesNotMatch(html2, /data-action="openVerdict"|data-action="retrieveSource"/);
});

test('strict envelope, malformed JSON, bounded payload and status errors are safe', async () => {
  for (const value of [null, [], {}, { ...badges, total: 0 }, { ...badges, computed_at: 'bad' },
    { ...badges, items: [first, first], total: 2 }, { ...badges, items: [{ ...first, name: null }], total: 1 },
    { computed_at: null, total: 513, items: Array.from({ length: 513 }, (_, i) => ({ ...first, badge_key: 'badge-' + i })) }]) {
    assert.equal(parseMyBadges(value, server), undefined);
  }
  const large = { computed_at: null, total: 129, items: Array.from({ length: 129 }, (_, i) => ({ ...first, badge_key: 'badge-' + i })) };
  assert.equal(parseMyBadges(large, server).total, 129);
  for (const date of ['not a date', null, '2026-02-30T01:00:00Z', '2026-11-18T10:15:00+01:00', '2026-12-06T24:00:00Z']) {
    assert.equal(parseMyBadges({ computed_at: null, total: 1, items: [{ ...first, awarded_at: date }] }, server), undefined);
    if (date !== null) assert.equal(parseMyBadges({ ...badges, computed_at: date }, server), undefined);
  }
  const offset = { ...badges, computed_at: '2026-12-06T12:15:00.123456+00:00' };
  assert.equal(parseMyBadges(offset, server).computed_at, offset.computed_at);
  for (const make of [() => new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    () => Response.json(null), () => new Response(JSON.stringify(badges)),
    () => Response.json(badges, { headers: { 'Content-Length': String(1024 * 1024 + 1) } }),
    () => new Response('x'.repeat(1024 * 1024 + 1), { headers: { 'Content-Type': 'application/json' } }),
    () => new Response(null, { status: 204 })]) {
    const client = new ArenaClient(server, async () => credential, async () => make());
    await assert.rejects(client.getMyBadges(), ArenaError);
  }
  for (const status of [401,403,429,503]) {
    const mock = mockArena({ errorStatus: status });
    const client = new ArenaClient(server, async () => credential, mock.transport);
    await assert.rejects(client.getMyBadges(), e => e.status === status && (status !== 429 || e.retryAfter === '5'));
  }
});

test('image URLs must be absolute, same exact origin and deployment public PNG path', async () => {
  const url = first.image_url;
  const unsafe = [url + '?token=' + TOKEN, url + '#secret', url.replace('arena.example', 'evil.example'),
    url.replace('https://', 'https://user:pass@'), url.replace('https:', 'http:'), url.replace('/training/', '/'),
    url.replace('/badges/', '/other/'), url.replace('oneshot.png', 'nested/oneshot.png'), url.replace('.png', '.svg'),
    url.replace('oneshot.png', '%2e%2e%2fsecret.png'), 'data:image/png;base64,abc', 'file:///tmp/x.png',
    '/training/static/img/badges/oneshot.png'];
  for (const candidate of unsafe) {
    assert.equal(safeBadgeImageUrl(candidate, server), null);
    assert.equal(await fetchBadgeImage(candidate, server, signal(), async () => assert.fail('unsafe image must not be requested')), null);
  }
  assert.equal(safeBadgeImageUrl(url, server), url);
  assert.equal(safeBadgeImageUrl('http://10.0.0.1:8000/training/static/img/badges/x.png', 'http://10.0.0.1:8000/training'),
    'http://10.0.0.1:8000/training/static/img/badges/x.png');
});

test('public image transport has no token, cookies, redirects or referrer and checks size, type and dimensions', async () => {
  let count = 0;
  const transport = async (url, options) => {
    count++;
    assert.equal(url, first.image_url);
    assert.equal(options.method, 'GET');
    assert.deepEqual(options.headers, { Accept: 'image/png' });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.cache, 'no-store');
    return pngResponse();
  };
  assert.deepEqual(await fetchBadgeImage(first.image_url, server, signal(), transport), PNG);
  const images = await loadBadgeImages([first.image_url, first.image_url, null], server, signal(), transport);
  assert.deepEqual([...images], [[first.image_url, data]]);
  assert.equal(count, 2);
  const hugeDimensions = Buffer.from(PNG);
  hugeDimensions.writeUInt32BE(90000, 16);
  for (const make of [() => new Response('', { status: 404 }), () => new Response(PNG, { status: 302 }),
    () => pngResponse(PNG, { 'Content-Type': 'image/svg+xml' }), () => pngResponse('not PNG'),
    () => pngResponse(PNG.subarray(0, 24)), () => pngResponse(hugeDimensions),
    () => pngResponse(PNG, { 'Content-Length': '9999999' }), () => pngResponse(Buffer.alloc(160 * 1024 + 1)),
    () => { throw new Error('network'); }]) {
    assert.equal(await fetchBadgeImage(first.image_url, server, signal(), async () => make()), null);
  }
  const aborted = new AbortController();
  aborted.abort();
  assert.equal(await fetchBadgeImage(first.image_url, server, aborted.signal, async () => assert.fail('cancelled')), null);
  const cancellation = new AbortController();
  assert.equal(await fetchBadgeImage(first.image_url, server, cancellation.signal, async (_url, options) => {
    cancellation.abort(); assert.equal(options.signal.aborted, true); return pngResponse();
  }), null);
});

test('aggregate image budget and batch timeout retain partial results and do not duplicate embedded data', async () => {
  const urls = badges.items.map(item => item.image_url);
  const limited = await loadBadgeImages(urls, server, signal(), async () => pngResponse(),
    { totalBytes: PNG.length * 2, batchTimeoutMs: 1000 });
  assert.equal(limited.size, 2);
  const html = renderBadges('fixture-nonce', { badges: parseMyBadges(badges, server), images: limited }).html;
  assert.equal((html.match(/<img alt="" data-image="/g) || []).length, 2);
  assert.equal(html.split(data).length - 1, 1, 'identical image bytes are embedded only once');
  const repeated = { ...badges, items: badges.items.map(item => ({ ...item, image_url: first.image_url })) };
  const repeatedHtml = renderBadges('fixture-nonce', { badges: parseMyBadges(repeated, server), images: new Map([[first.image_url, data]]) }).html;
  assert.equal((repeatedHtml.match(/<img alt="" data-image="/g) || []).length, 3);
  assert.equal(repeatedHtml.split(data).length - 1, 1);
  let timedOut = false;
  const partial = await loadBadgeImages(urls, server, signal(), async (url, options) => {
    if (url === urls[0]) return pngResponse();
    await new Promise(resolve => options.signal.addEventListener('abort', resolve, { once: true }));
    timedOut = true;
    throw new Error('timed out');
  }, { totalBytes: PNG.length * 3, batchTimeoutMs: 25 });
  assert.equal(timedOut, true);
  assert.deepEqual([...partial], [[urls[0], data]]);
  const partialHtml = renderBadges('fixture-nonce', { badges: parseMyBadges(badges, server), images: partial }).html;
  assert.equal((partialHtml.match(/<img alt="" data-image="/g) || []).length, 1);
  assert.match(partialHtml, /Image unavailable/);
});
