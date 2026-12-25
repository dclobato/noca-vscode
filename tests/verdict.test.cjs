const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verdict, submission, SUBMISSION_ID, TOKEN, mockArena } = require('./mock-arena.cjs');
const { ArenaClient, ArenaError } = require('../out/api-client');
const { isSubmissionDetails, isArchivedSubmissionDetails, resultLabel } = require('../out/verdict-model');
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
const failed = { ordinal: 7, is_sample: false, verdict: 'WA', wall_time_ms: null, memory_kb: null,
  exit_code: null, exit_signal: null, exit_signal_description: null, stderr_excerpt: '<stderr>', stdout_excerpt: '', output_diff: diff, diff_withheld: null };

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
  for (const phrase of ['Stopping case #7', 'test case #7', 'secret', 'Problem set ' + newId,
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
    assert.doesNotMatch(html, /<table class="output-diff"/);
    assert.match(html, reason === 'changed' ? /test data may have changed/ : reason === 'unavailable'
      ? /could not be verified/ : /Your output/);
  }
  assert.match(renderVerdict(state('DONE', { verdict: 'CE', compile_log: '<compiler>' })), /&lt;compiler&gt;/);
  assert.doesNotMatch(html, /<dt>Exit code<\/dt>/);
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
    onRetry: (code, delay) => retries.push([code, delay]), ...overrides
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
  assert.deepEqual(p.retries, [[429, 12000], [503, 13000]]);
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

test('Arena visual parity uses the HTML badge colors and displays only supplied metrics', () => {
  const tones = { AC: 'accepted', PE: 'rejected', WA: 'rejected', TLE: 'warning',
    MLE: 'warning', OLE: 'warning', RE: 'warning', CE: 'neutral' };
  for (const [v, tone] of Object.entries(tones)) {
    const html = renderVerdict(state('DONE', { verdict: v }));
    assert.ok(html.includes(`<span class="badge verdict-badge ${tone}">${v}</span>`));
    assert.ok(html.includes(`<div class="verdict-summary ${tone}">`));
    assert.match(html, /card result-card/);
    assert.match(html, /card details-card/);
    assert.doesNotMatch(html, /<h2[^>]*>.*Source Code/);
    for (const color of ['#198754', '#dc3545', '#ffc107', '#6c757d']) assert.ok(html.includes(color));
  }
  const sample = { ...failed, is_sample: true, wall_time_ms: 0, memory_kb: 10, exit_code: 0 };
  const result = state('DONE', { verdict: 'WA', failed_test_case: sample });
  assert.ok(isSubmissionDetails(result, SUBMISSION_ID));
  assert.match(renderVerdict(result), /0 ms/);
  assert.match(renderVerdict(result), /10 KB/);
  assert.match(renderVerdict(result), /<dt>Exit code<\/dt><dd>0/);
  const unverified = { ...result, failed_test_case: { ...failed, is_sample: true } };
  assert.ok(isSubmissionDetails(unverified, SUBMISSION_ID));
  assert.doesNotMatch(renderVerdict(unverified), /<dt>Exit code<\/dt>/);
  const secret = state('DONE', { verdict: 'RE', failed_test_case: { ...failed,
    verdict: 'RE', output_diff: null, exit_signal_description: 'SIGSEGV — invalid memory access <signal>' } });
  assert.ok(isSubmissionDetails(secret, SUBMISSION_ID));
  const html = renderVerdict(secret);
  assert.match(html, /Process killed by signal: SIGSEGV/);
  assert.match(html, /&lt;signal&gt;/);
  assert.doesNotMatch(html, /<dt>Exit signal<\/dt>/);
  for (const key of ['wall_time_ms', 'memory_kb', 'exit_code', 'exit_signal']) {
    assert.equal(isSubmissionDetails({ ...secret, failed_test_case: { ...secret.failed_test_case, [key]: 123 } }, SUBMISSION_ID), false);
  }
});

test('held is a separate stopping outcome with the underlying status preserved', async () => {
  for (const status of ['QUEUED', 'DISPATCHED', 'JUDGING']) {
    const result = state(status, { held: true });
    assert.ok(isSubmissionDetails(result, SUBMISSION_ID));
    const p = poll([result, state('DONE')]);
    assert.equal(await p.promise, 'held');
    assert.equal(p.requests(), 1);
    assert.match(resultLabel(result), /administrator repair/);
    const html = renderVerdict(result);
    assert.match(html, /Judgment held/);
    assert.match(html, /Current status: /);
    assert.match(html, /Automatic polling stopped/);
    assert.doesNotMatch(html, /verdict-badge warning">[A-Z]+</);
  }
  assert.equal(isSubmissionDetails(state('QUEUED', { held: true, judgment_id: null }), SUBMISSION_ID), false);
  assert.equal(isSubmissionDetails({ ...verdict, held: 'false' }, SUBMISSION_ID), false);
});

test('checker feedback renders independently for AC, handles empty streams and stdout truncation', () => {
  const checker_feedback = { stdout_excerpt: '<checker>', stderr_excerpt: 'validation <error>', stdout_truncated: true };
  const accepted = state('DONE', { checker_feedback });
  assert.ok(isSubmissionDetails(accepted, SUBMISSION_ID));
  const markup = renderVerdict(accepted);
  assert.match(markup, /Output checker feedback/);
  assert.match(markup, /Validation result/);
  assert.match(markup, /&lt;checker&gt;/);
  assert.match(markup, /256 KiB/);
  assert.match(markup, /Validation errors/);
  assert.match(markup, /validation &lt;error&gt;/);
  const wrong = state('DONE', { verdict: 'WA', checker_feedback, failed_test_case: { ...failed, stdout_excerpt: 'own output', output_diff: null } });
  assert.ok(isSubmissionDetails(wrong, SUBMISSION_ID));
  assert.match(renderVerdict(wrong), /Program output · Test case #7/);
  assert.doesNotMatch(renderVerdict(wrong), /<table class="output-diff"/);
  const empty = state('DONE', { checker_feedback: { stdout_excerpt: '', stderr_excerpt: '', stdout_truncated: false } });
  assert.match(renderVerdict(empty), /output checker printed nothing/);
  assert.equal(isSubmissionDetails(state('JUDGING', { held: true, checker_feedback }), SUBMISSION_ID), false);
  assert.equal(isSubmissionDetails(state('DONE', { checker_feedback: { ...checker_feedback, stdout_truncated: 'true' } }), SUBMISSION_ID), false);
  const interactive = state('DONE', { verdict: 'WA' });
  assert.doesNotMatch(renderVerdict(interactive), /<table class="output-diff"/);
  assert.match(renderVerdict(interactive), /may be available on Arena/);
});

test('old local archives can be recognized without accepting old live wire data', () => {
  const old = { ...verdict };
  delete old.held;
  delete old.checker_feedback;
  old.verdict = 'WA';
  old.failed_test_case = { ...failed, wall_time_ms: 123, exit_code: 0 };
  delete old.failed_test_case.exit_signal_description;
  assert.equal(isArchivedSubmissionDetails(old, SUBMISSION_ID), true);
  assert.equal(isSubmissionDetails(old, SUBMISSION_ID), false);
  assert.equal(isArchivedSubmissionDetails(old, newId), false);
});

test('offline rendering clearly distinguishes a completed snapshot and a receipt-only archive', () => {
  const saved = { server: 'https://arena.example', savedAt: '2026-12-06T13:00:00Z', legacy: false };
  const html = renderVerdict(verdict, false, saved);
  assert.match(html, /Saved result/);
  assert.match(html, /Local snapshot, not a live query/);
  assert.match(html, /2026-12-06 13:00:00 UTC/);
  assert.match(html, /verdict-badge accepted">AC/);
  const queued = renderVerdict(submission, false, saved);
  assert.match(queued, /Only the submission receipt is saved/);
  assert.match(queued, /Recorded status: QUEUED/);
  assert.doesNotMatch(queued, /verdict-badge accepted">AC/);
  assert.match(renderVerdict(verdict, false, { ...saved, legacy: true }), /Older archive/);
});
