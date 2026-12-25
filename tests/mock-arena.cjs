// In-memory Fetch transport: no network, no real tokens.
const assert = require('node:assert/strict');
const TOKEN = 'noca_at_' + 'a'.repeat(43);
const ranking = require('./fixtures/ranking.json');
const badges = require('./fixtures/badges.json');
const editorial = require('./fixtures/editorial.json');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8iAAAAAASUVORK5CYII=', 'base64');
const SUBMISSION_ID = '3fafeb4a-8664-4dd0-812c-0725d90fb063';
const source = '// olá 🧪\r\nint main() { return 0; }\r\n';
const profile = {
  username: 'student', fullname: 'Example Student',
  avatar: { mime_type: 'image/png', data_base64: 'iVBORw0KGgo=' },
  security: { password_login_enabled: true, password_changed_at: null,
    password_age_days: null, two_factor_enabled: false, google_login_enabled: false }
};
const submission = {
  submission_id: SUBMISSION_ID, arena_number: 1234, language_id: 'gcc-c17',
  problem_set_id: null, submitted_at: '2026-12-06T12:30:15Z',
  status: 'QUEUED', verdict: null
};
const verdict = {
  ...submission, status: 'DONE', verdict: 'AC', held: false,
  judgment_id: '1c494378-714c-4ef9-a41c-427853dc5fc6',
  started_at: '2026-12-06T12:30:16Z', finished_at: '2026-12-06T12:30:18Z',
  max_wall_time_ms: 125, max_memory_kb: 8192, compile_log: null,
  source_size_bytes: 22, source_filename: 'main.c', failed_test_case: null, checker_feedback: null
};
function problem(status, headers = {}) {
  return new Response(JSON.stringify({ type: 'about:blank', title: 'Mock error', status }),
    { status, headers: { 'Content-Type': 'application/problem+json', ...headers } });
}
function mockArena({ errorStatus, prefix = '', editorialPolicy = 'always', editorialSolved = false, editorialTriesReached = false, editorialExists = true,
  problemVisible = true, capabilities = ['profile:read', 'submissions:create', 'submissions:verdict', 'submissions:source', 'ranking:read', 'badges:read', 'editorials:read'] } = {}) {
  const calls = [];
  const transport = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    const path = new URL(url).pathname;
    if (path.startsWith(prefix + '/static/img/badges/')) {
      assert.deepEqual(options.headers, { Accept: 'image/png' });
      assert.equal(options.referrerPolicy, 'no-referrer');
      assert.equal(options.cache, 'no-store');
      return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
    }
    if (options.headers.Authorization !== 'Bearer ' + TOKEN) return problem(401);
    if (errorStatus) return problem(errorStatus, errorStatus === 429 ? { 'Retry-After': '5' } : {});
    if (path === prefix + '/api/v1/users/me' && options.method === 'GET') {
      return capabilities.includes('profile:read') ? Response.json(profile) : problem(403);
    }
    if (path === prefix + '/api/v1/ranking/me' && options.method === 'GET') {
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers['Cache-Control'], 'no-store');
      assert.equal(options.body, undefined);
      assert.equal(new URL(url).search, '');
      return capabilities.includes('ranking:read') ? Response.json(ranking, { headers: { 'Cache-Control': 'private, no-store' } }) : problem(403);
    }
    if (path === prefix + '/api/v1/users/me/badges' && options.method === 'GET') {
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers['Cache-Control'], 'no-store');
      assert.equal(options.body, undefined);
      assert.equal(new URL(url).search, '');
      return capabilities.includes('badges:read') ? Response.json({ ...badges,
        items: badges.items.map(item => ({ ...item, image_url: new URL(url).origin + prefix + '/static/img/badges/' + item.badge_key + '.png' }))
      }, { headers: { 'Cache-Control': 'private, no-store' } }) : problem(403);
    }
    if (path === prefix + '/api/v1/problems/1234/submissions' && options.method === 'POST') {
      if (!capabilities.includes('submissions:create')) return problem(403);
      assert.ok(options.headers['Idempotency-Key']);
      const body = JSON.parse(options.body);
      assert.equal(body.language_id, 'gcc-c17');
      return Response.json(submission, { status: 201,
        headers: { Location: prefix + '/api/v1/submissions/' + SUBMISSION_ID } });
    }
    if (path === prefix + '/api/v1/problems/1234/package' && options.method === 'GET') {
      if (!capabilities.includes('problems:package')) return problem(403);
      const archive = require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures', 'package-standard.zip'));
      return new Response(archive, { headers: { 'Content-Type': 'application/zip' } });
    }
    if (path === prefix + '/api/v1/problems/1234/editorial' && options.method === 'GET') {
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers['Cache-Control'], 'no-store');
      assert.equal(options.body, undefined);
      assert.equal(new URL(url).search, '');
      if (!capabilities.includes('editorials:read')) return problem(403);
      if (!editorialExists || !problemVisible || editorialPolicy === 'never' || (editorialPolicy === 'after_ac' && !editorialSolved) ||
          (editorialPolicy === 'after_n_tries' && !editorialSolved && !editorialTriesReached)) return problem(404);
      return Response.json({ ...editorial, release_policy: editorialPolicy }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    if (path === prefix + '/api/v1/submissions/' + SUBMISSION_ID && options.method === 'GET') {
      return capabilities.includes('submissions:verdict') ? Response.json(verdict) : problem(403);
    }
    if (path === prefix + '/api/v1/submissions/' + SUBMISSION_ID + '/source' && options.method === 'GET') {
      assert.equal(options.cache, 'no-store');
      assert.equal(options.headers['Cache-Control'], 'no-store');
      assert.equal(options.headers.Accept, 'text/plain, application/problem+json');
      assert.equal(options.body, undefined);
      assert.equal(new URL(url).search, '');
      return capabilities.includes('submissions:source') ? new Response(source, { headers: {
        'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="submission-3fafeb4a.c"',
        'Cache-Control': 'private, no-store'
      } }) : problem(403);
    }
    return problem(404);
  };
  return { transport, calls };
}
module.exports = { mockArena, TOKEN, SUBMISSION_ID, profile, submission, verdict, ranking, source, badges, PNG, editorial };
