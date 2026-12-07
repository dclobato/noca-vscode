const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { submission, verdict, SUBMISSION_ID, TOKEN } = require('./mock-arena.cjs');
const { ARCHIVE_DIRECTORY, saveSubmissionArchive, hasSubmissionArchive, loadSubmissionArchive, listSubmissionArchives } = require('../out/submission-archive');

const server = 'https://arena.example/training';
const otherId = '493edabc-0b20-4c2a-b501-67e2590b39c0';
const allowed = async () => true;
async function workspace(t) {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'noca-archive-')));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
}
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));

test('records a receipt immediately, updates its own result, and keeps separate submissions', async t => {
  const root = await workspace(t);
  const file = await saveSubmissionArchive(root, server, submission, allowed);
  assert.equal(file, path.join(root, ARCHIVE_DIRECTORY, SUBMISSION_ID + '.json'));
  assert.equal(await hasSubmissionArchive(root, server, SUBMISSION_ID), true);
  const original = await read(file);
  assert.equal(original.version, 1);
  assert.equal(original.server, server);
  assert.deepEqual(original.submission, submission);
  assert.equal(original.details, null);
  assert.equal(await fs.readFile(path.join(root, ARCHIVE_DIRECTORY, '.gitignore'), 'utf8'), '*\n');
  await saveSubmissionArchive(root, server, { ...verdict, unexpected: TOKEN, source_code: 'secret source' }, allowed);
  const updated = await read(file);
  assert.deepEqual(updated.details, verdict);
  assert.equal(updated.submission.status, 'DONE');
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /secret source|noca_at_/);
  await saveSubmissionArchive(root, server, submission, allowed);
  assert.deepEqual(await read(file), updated, 'retrying original receipt cannot regress result');
  const otherFile = await saveSubmissionArchive(root, server, { ...submission, submission_id: otherId }, allowed);
  assert.notEqual(otherFile, file);
  assert.deepEqual(await read(file), updated);
  const replacement = { ...verdict, verdict: 'WA', judgment_id: otherId, failed_test_case: {
    ordinal: 7, is_sample: false, verdict: 'WA', wall_time_ms: null, memory_kb: null,
    exit_code: null, exit_signal: null, exit_signal_description: null, stderr_excerpt: 'log', stdout_excerpt: '', diff_withheld: null,
    output_diff: { lines: [{ kind: 'missing', actual_line_number: null, actual: null, expected_line_number: 9,
      expected: '', private_input: 'never serialize' }], differing_lines: 1, hidden_differing_lines: 0, actual_cut: false,
      expected_cut: false, difference_beyond_excerpt: false, no_visible_difference: false },
    private_input: 'never serialize'
  } };
  await saveSubmissionArchive(root, server, replacement, allowed);
  const next = await read(file);
  assert.equal(next.details.judgment_id, otherId);
  assert.equal(next.details.verdict, 'WA');
  assert.equal(next.details.failed_test_case.output_diff.lines[0].expected, '');
  assert.equal(next.details.failed_test_case.output_diff.lines[0].actual, null);
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /private_input|never serialize/);
  assert.equal((await read(otherFile)).submission.status, 'QUEUED');
  await assert.rejects(saveSubmissionArchive(root, 'https://other.example', verdict, allowed), /does not match/);
  await assert.rejects(saveSubmissionArchive(root, server, { ...verdict, arena_number: 2 }, allowed), /does not match/);
});

test('skips writing when workspace or credential is unavailable, and refuses symlinked or unrelated paths', async t => {
  const root = await workspace(t);
  const elsewhere = await workspace(t);
  assert.equal(await saveSubmissionArchive(root, server, verdict, async () => false), undefined);
  assert.equal(await hasSubmissionArchive(root, server, SUBMISSION_ID), false);
  // A late cancellation must leave no temporary file or result.
  let check = 0;
  assert.equal(await saveSubmissionArchive(root, server, verdict, async () => ++check < 3), undefined);
  assert.deepEqual(await fs.readdir(path.join(root, ARCHIVE_DIRECTORY)), ['.gitignore']);
  const other = path.join(elsewhere, 'other.json');
  await fs.writeFile(other, 'untouched');
  const file = path.join(root, ARCHIVE_DIRECTORY, SUBMISSION_ID + '.json');
  await fs.symlink(other, file);
  await assert.rejects(saveSubmissionArchive(root, server, verdict, allowed), /Unsafe submission archive file/);
  assert.equal(await fs.readFile(other, 'utf8'), 'untouched');
  const unsafeRoot = await workspace(t);
  await fs.symlink(elsewhere, path.join(unsafeRoot, '.noca-arena'), 'dir');
  await assert.rejects(saveSubmissionArchive(unsafeRoot, server, verdict, allowed), /Unsafe submission archive directory/);
  assert.deepEqual(await fs.readdir(elsewhere), ['other.json']);
});

test('archive the new held and checker fields and update a prior-format archive', async t => {
  const root = await workspace(t);
  const file = await saveSubmissionArchive(root, server, submission, allowed);
  const record = await read(file);
  const legacy = { ...verdict };
  delete legacy.held;
  delete legacy.checker_feedback;
  record.details = legacy;
  await fs.writeFile(file, JSON.stringify(record));
  assert.equal(await hasSubmissionArchive(root, server, SUBMISSION_ID), true);
  const held = { ...verdict, status: 'JUDGING', verdict: null, held: true, checker_feedback: null };
  await saveSubmissionArchive(root, server, held, allowed);
  assert.equal((await read(file)).details.held, true);
  const done = { ...verdict, checker_feedback: {
    stdout_excerpt: 'accepted', stderr_excerpt: '', stdout_truncated: true,
    staff_only: 'do not retain'
  } };
  await saveSubmissionArchive(root, server, done, allowed);
  const actual = (await read(file)).details;
  assert.equal(actual.held, false);
  assert.deepEqual(actual.checker_feedback, { stdout_excerpt: 'accepted', stderr_excerpt: '', stdout_truncated: true });
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /staff_only/);
});

test('offline archive list and load retain distinct snapshots and mask old numeric case data', async t => {
  const root = await workspace(t);
  const file = await saveSubmissionArchive(root, server, verdict, allowed);
  const later = { ...submission, submission_id: otherId, submitted_at: '2026-12-07T00:00:00Z' };
  await saveSubmissionArchive(root, server, later, allowed);
  await fs.writeFile(path.join(root, ARCHIVE_DIRECTORY, 'd290f1ee-6c54-4b01-90e6-d701748f0851.json'), '{bad json');
  const receipt = await loadSubmissionArchive(root, otherId);
  assert.equal(receipt.result, null);
  assert.deepEqual(receipt.submission, later);
  const saved = await loadSubmissionArchive(root, SUBMISSION_ID);
  assert.deepEqual(saved.result, verdict);
  assert.equal(saved.legacy, false);
  assert.deepEqual((await listSubmissionArchives(root)).map(r => [r.submission.submission_id, r.hasResult]),
    [[otherId, false], [SUBMISSION_ID, true]]);
  const record = await read(file);
  const old = { ...verdict, verdict: 'RE', failed_test_case: { ordinal: 1, is_sample: true, verdict: 'RE',
    wall_time_ms: 19, memory_kb: 20, exit_code: 1, exit_signal: 11, stderr_excerpt: '<old error>',
    stdout_excerpt: null, output_diff: null, diff_withheld: null } };
  delete old.held;
  delete old.checker_feedback;
  record.details = old;
  await fs.writeFile(file, JSON.stringify(record));
  const legacy = await loadSubmissionArchive(root, SUBMISSION_ID);
  assert.equal(legacy.legacy, true);
  for (const key of ['wall_time_ms', 'memory_kb', 'exit_code', 'exit_signal', 'exit_signal_description'])
    assert.equal(legacy.result.failed_test_case[key], null);
  assert.equal(legacy.result.failed_test_case.stderr_excerpt, '<old error>');
  assert.deepEqual(await read(file), record, 'offline viewer never rewrites the archived file');
});
