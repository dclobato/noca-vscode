const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verdict, SUBMISSION_ID, TOKEN, mockArena } = require('./mock-arena.cjs');
const { ArenaClient, ArenaError } = require('../out/api-client');
const { isSubmissionDetails, resultLabel } = require('../out/verdict-model');
const { pollVerdict, retryAfterMs } = require('../out/verdict-poll');
const { renderVerdict, renderOutputDiff } = require('../out/verdict-view');

const state = (status, overrides = {}) => ({ ...verdict, status, verdict: status === 'DONE' ? 'AC' : null, ...overrides });
const newId = '493edabc-0b20-4c2a-b501-67e2590b39c0';
const diff = { lines: [
  { kind: 'equal', actual_line_number: 1, actual: '', expected_line_number: 1, expected: '' },
  { kind: 'whitespace', actual_line_number: 2, actual: '  a\t', expected_line_number: 2, expected: 'a' },
  { kind: 'extra', actual_line_number: 3, actual: '<script>bad</script>', expected_line_number: null, expected: null },
  { kind: 'changed', actual_line_number: 4, actual: '43', expected_line_number: 3, expected: '42' },
  { kind: 'missing', actual_line_number: null, actual: null, expected_line_number: 4, expected: 'last' }
], differing_lines: 6, hidden_differing_lines: 2, actual_cut: true, expected_cut: true,
  difference_beyond_excerpt: false, no_visible_difference: false };
const failed = { ordinal: 7, is_sample: false, verdict: 'WA', wall_time_ms: 0, memory_kb: null,
  exit_code: 0, exit_signal: null, stderr_excerpt: '<stderr>', stdout_excerpt: '', output_diff: diff, diff_withheld: null };

test('current server contract supports all statuses, all verdicts and no judgment', () => {
  for (const status of ['QUEUED', 'DISPATCHED', 'JUDGING', 'DONE', 'FAILED', 'SUPERSEDED']) {
    assert.ok(isSubmissionDetails(state(status), SUBMISSION_ID));
    assert.match(renderVerdict(state(status)), new RegExp(status));
  }
  const empty = state('QUEUED', { judgment_id: null, started_at: null, finished_at: null,
    max_wall_time_ms: null, max_memory_kb: null });
  assert.ok(isSubmissionDetails(empty, SUBMISSION_ID));
  assert.match(renderVerdict(empty), /Not available/);
  for (const v of ['AC', 'PE', 'WA', 'TLE', 'MLE', 'OLE', 'RE', 'CE']) {
    assert.ok(isSubmissionDetails(state('DONE', { verdict: v }), SUBMISSION_ID));
    assert.match(resultLabel(state('DONE', { verdict: v })), new RegExp('^' + v));
  }
  assert.match(renderVerdict(state('FAILED')), /not a contestant verdict/);
  assert.equal(isSubmissionDetails(state('FAILED', { verdict: 'WA' }), SUBMISSION_ID), false);
  assert.equal(isSubmissionDetails(state('JUDGING', { judgment_id: null }), SUBMISSION_ID), false);
  assert.equal(isSubmissionDetails(verdict, newId), false);
});

test('render only the authorized diagnostics, preserving line ordering, whitespace and null sides', () => {
  const result = state('DONE', { verdict: 'WA', failed_test_case: failed, problem_set_id: newId });
  assert.ok(isSubmissionDetails(result, SUBMISSION_ID));
  const html = renderVerdict(result, true);
  for (const phrase of ['Stopping case #7', 'Non-sample', '0 ms', 'Problem set ' + newId,
    'active judgment was replaced', 'Showing 4 of 6', '2 more not shown', 'Only the first part',
    '&lt;stderr&gt;', '<pre>  a\t</pre>', '<pre></pre>', '(missing)', '(nothing expected here)', '&lt;script&gt;',
    'class="equal"', 'class="whitespace"', 'class="changed"', 'class="extra"', 'class="missing"']) {
    assert.ok(html.includes(phrase), phrase);
  }
  assert.ok(!html.includes('<script>bad</script>'));
  assert.ok(html.indexOf('class="extra"') < html.indexOf('class="changed"'));
  assert.match(renderOutputDiff({ ...diff, no_visible_difference: true }), /No visible difference/);
  assert.match(renderOutputDiff({ ...diff, difference_beyond_excerpt: true }), /beyond the available excerpt/);
  for (const reason of ['changed', 'unavailable', null]) {
    const noDiff = { ...result, failed_test_case: { ...failed, output_diff: null, diff_withheld: reason, stdout_excerpt: 'own output' } };
    assert.ok(isSubmissionDetails(noDiff, SUBMISSION_ID));
    const html = renderVerdict(noDiff);
    assert.match(html, /own output/);
    assert.doesNotMatch(html, /<table>/);
    assert.match(html, reason === 'changed' ? /test data may have changed/ : reason === 'unavailable'
      ? /could not be verified/ : /No output comparison was provided/);
  }
  assert.match(renderVerdict(state('DONE', { verdict: 'CE', compile_log: '<compiler>' })), /&lt;compiler&gt;/);
  assert.equal(isSubmissionDetails({ ...result, failed_test_case: { ...failed, output_diff: { ...diff, lines: [{}] } } }, SUBMISSION_ID), false);
});

function poll(sequence, overrides = {}) {
  let time = 0;
  const delays = [], results = [], retries = [];
  const controller = new AbortController();
  let requests = 0;
  const promise = pollVerdict({
    signal: controller.signal, valid: async () => true, now: () => time,
    wait: async ms => { delays.push(ms); time += ms; },
    fetch: async () => { requests++; const next = sequence.shift(); if (next instanceof Error) throw next; return next; },
    onResult: (result, replaced) => results.push([result.status, replaced]),
    onRetry: code => retries.push(code), ...overrides
  });
  return { promise, delays, results, retries, controller, requests: () => requests };
}

test('polling starts at two seconds, backs off, and tracks a superseded judgment until replacement', async () => {
  const p = poll([state('QUEUED'), state('DISPATCHED'), state('JUDGING'), state('SUPERSEDED'),
    state('QUEUED', { judgment_id: newId }), state('DONE', { judgment_id: newId })]);
  assert.equal(await p.promise, 'complete');
  assert.deepEqual(p.results, [['QUEUED', false], ['DISPATCHED', false], ['JUDGING', false],
    ['SUPERSEDED', false], ['QUEUED', true], ['DONE', false]]);
  assert.deepEqual(p.delays, [2000, 2000, 3000, 4500, 6750, 2000]);
});

test('429 and 503 honor Retry-After, other HTTP failures stop immediately', async () => {
  const p = poll([new ArenaError('limited', 429, '12'), new ArenaError('unavailable', 503, 'Thu, 01 Jan 1970 00:00:25 GMT'), state('FAILED')], { immediate: true });
  assert.equal(await p.promise, 'complete');
  assert.deepEqual(p.delays, [12000, 13000]);
  assert.deepEqual(p.retries, [429, 503]);
  assert.equal(retryAfterMs('bad', 0), 0);
  for (const status of [401, 403, 404, 422]) {
    const p = poll([new ArenaError('stop', status)], { immediate: true });
    await assert.rejects(p.promise, error => error.status === status);
    assert.equal(p.requests(), 1);
  }
});

test('timeout, cancellation or credential removal stop further reads and discard late responses', async () => {
  const timed = poll([state('JUDGING'), state('JUDGING')], { timeoutMs: 3500 });
  assert.equal(await timed.promise, 'timeout');
  assert.equal(timed.requests(), 1);
  assert.deepEqual(timed.delays, [2000, 1500]);
  const cancelled = new AbortController();
  const during = poll([], { signal: cancelled.signal, fetch: async () => { cancelled.abort(); return state('DONE'); } });
  assert.equal(await during.promise, 'cancelled');
  assert.equal(during.results.length, 0);
  let active = true;
  const expired = poll([], { valid: async () => active, fetch: async () => { active = false; return state('DONE'); } });
  assert.equal(await expired.promise, 'credential');
  assert.equal(expired.results.length, 0);
});

test('GET requires independent verdict capability and rejects invalid/incorrect detail payload', async () => {
  const server = 'https://arena.example';
  const credential = async () => ({ server, token: TOKEN, expiresAt: null });
  const denied = mockArena({ capabilities: ['submissions:create'] });
  await assert.rejects(new ArenaClient(server, credential, denied.transport).getSubmission(SUBMISSION_ID), e => e.status === 403);
  const client = new ArenaClient(server, credential, async (_url, opts) => {
    assert.equal(opts.method, 'GET');
    assert.equal(opts.body, undefined);
    return Response.json({ ...verdict, submission_id: newId });
  });
  await assert.rejects(client.getSubmission(SUBMISSION_ID), /unexpected verdict response/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(new ArenaClient(server, credential, () => assert.fail('Must not read after cancellation'))
    .getSubmission(SUBMISSION_ID, controller.signal), /cancelled/);
});
