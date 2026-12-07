import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, link, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Submission, SubmissionDetails } from "./api-contract";
import { normalizeServer } from "./credentials";
import { isArchivedSubmissionDetails, isSubmissionDetails, isUuid } from "./verdict-model";

export const ARCHIVE_DIRECTORY = ".noca-arena/submissions";

const missing = (error: unknown): boolean =>
  !!error && typeof error === "object" && "code" in error && error.code === "ENOENT";

async function regularDirectory(path: string, create: boolean): Promise<boolean> {
  let stat;
  try { stat = await lstat(path); }
  catch (error) {
    if (!missing(error)) { throw error; }
    if (!create) { return false; }
    try { await mkdir(path, { mode: 0o700 }); }
    catch (err) { if (!(err && typeof err === "object" && "code" in err && err.code === "EEXIST")) { throw err; } }
    stat = await lstat(path);
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) { throw new Error("Unsafe submission archive directory."); }
  return true;
}

async function archiveFolder(workspace: string, create: boolean): Promise<string | undefined> {
  if (!isAbsolute(workspace) || await realpath(workspace) !== workspace || !await regularDirectory(workspace, false)) {
    throw new Error("Workspace archive location changed.");
  }
  const folder = join(workspace, ".noca-arena");
  if (!await regularDirectory(folder, create)) { return undefined; }
  const submissions = join(folder, "submissions");
  if (!await regularDirectory(submissions, create)) { return undefined; }
  if (create) {
    // Do not edit an existing Git ignore file or follow an existing symlink.
    // The contents are participant feedback and should not be shared by default.
    await writeFile(join(submissions, ".gitignore"), "*\n", { flag: "wx", mode: 0o600 }).catch(error => {
      if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST")) { throw error; }
    });
  }
  return submissions;
}

function base(result: Submission): Submission {
  return {
    submission_id: result.submission_id, arena_number: result.arena_number, language_id: result.language_id,
    problem_set_id: result.problem_set_id, submitted_at: result.submitted_at, status: result.status, verdict: result.verdict
  };
}

/** Explicit allowlist: never persist unknown server fields, credentials or source code. */
function details(result: SubmissionDetails): SubmissionDetails {
  const c = result.failed_test_case;
  const diff = c?.output_diff;
  return {
    ...base(result), held: result.held, judgment_id: result.judgment_id, started_at: result.started_at, finished_at: result.finished_at,
    max_wall_time_ms: result.max_wall_time_ms, max_memory_kb: result.max_memory_kb, compile_log: result.compile_log,
    source_size_bytes: result.source_size_bytes, source_filename: result.source_filename,
    checker_feedback: result.checker_feedback === null ? null : {
      stdout_excerpt: result.checker_feedback.stdout_excerpt,
      stderr_excerpt: result.checker_feedback.stderr_excerpt,
      stdout_truncated: result.checker_feedback.stdout_truncated
    },
    failed_test_case: c === null ? null : {
      ordinal: c.ordinal, is_sample: c.is_sample, verdict: c.verdict, wall_time_ms: c.wall_time_ms,
      memory_kb: c.memory_kb, exit_code: c.exit_code, exit_signal: c.exit_signal, exit_signal_description: c.exit_signal_description,
      stderr_excerpt: c.stderr_excerpt, stdout_excerpt: c.stdout_excerpt, diff_withheld: c.diff_withheld,
      output_diff: diff ? {
        lines: diff.lines.map(r => ({ kind: r.kind, actual_line_number: r.actual_line_number, actual: r.actual,
          expected_line_number: r.expected_line_number, expected: r.expected })),
        differing_lines: diff.differing_lines, hidden_differing_lines: diff.hidden_differing_lines,
        actual_cut: diff.actual_cut, expected_cut: diff.expected_cut,
        difference_beyond_excerpt: diff.difference_beyond_excerpt, no_visible_difference: diff.no_visible_difference
      } : null
    }
  };
}

type Archive = { version: 1; server: string; saved_at: string; submission: Submission; details: SubmissionDetails | null };

type StoredArchive = Omit<Archive, "details"> & { details: unknown };

async function readArchive(path: string, server: string, id: string): Promise<StoredArchive | undefined> {
  let stat;
  try { stat = await lstat(path); } catch (error) { if (missing(error)) { return undefined; } throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) {
    throw new Error("Unsafe submission archive file.");
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let json: string;
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.size > 4 * 1024 * 1024) { throw new Error("Unsafe submission archive file."); }
    const buffer = Buffer.alloc(current.size + 1);
    let used = 0;
    while (used < buffer.length) {
      const { bytesRead } = await handle.read(buffer, used, buffer.length - used, used);
      if (!bytesRead) { break; }
      used += bytesRead;
    }
    if (used !== current.size) { throw new Error("Submission archive changed during read."); }
    json = buffer.subarray(0, used).toString("utf8");
  } finally { await handle.close(); }
  const record = JSON.parse(json) as StoredArchive;
  if (!record || record.version !== 1 || typeof record.server !== "string" || record.server !== server ||
      !record.submission || !isUuid(record.submission.submission_id) || record.submission.submission_id.toLowerCase() !== id.toLowerCase() ||
      (record.details !== null && !isArchivedSubmissionDetails(record.details, id))) {
    throw new Error("Existing submission archive does not match.");
  }
  return record;
}

export async function hasSubmissionArchive(workspace: string, server: string, id: string): Promise<boolean> {
  if (!isUuid(id)) { return false; }
  const directory = await archiveFolder(workspace, false);
  if (!directory) { return false; }
  return !!await readArchive(join(directory, id.toLowerCase() + ".json"), normalizeServer(server), id);
}

/** Save the receipt immediately, then replace only that submission's record with the latest known details. */
export async function saveSubmissionArchive(workspace: string, server: string, result: Submission | SubmissionDetails,
  canWrite: () => Promise<boolean>): Promise<string | undefined> {
  if (!isUuid(result.submission_id) || !await canWrite()) { return undefined; }
  server = normalizeServer(server);
  const directory = await archiveFolder(workspace, true);
  if (!directory) { return undefined; }
  const path = join(directory, result.submission_id.toLowerCase() + ".json");
  const prior = await readArchive(path, server, result.submission_id);
  if (prior && (prior.submission.arena_number !== result.arena_number ||
      prior.submission.language_id !== result.language_id || prior.submission.problem_set_id !== result.problem_set_id ||
      Date.parse(prior.submission.submitted_at) !== Date.parse(result.submitted_at))) {
    throw new Error("Existing submission archive does not match.");
  }
  const full = "judgment_id" in result;
  if (full && !isSubmissionDetails(result, result.submission_id)) { throw new Error("Invalid submission details."); }
  if (prior && !full) { return path; } // An original idempotent receipt must not overwrite a later verdict.
  const record: Archive = { version: 1, server, saved_at: new Date().toISOString(),
    submission: base(result), details: full ? details(result) : null };
  const temporary = join(directory, "." + randomUUID() + ".tmp");
  try {
    if (!await canWrite()) { return undefined; }
    await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    if (!await canWrite() || await archiveFolder(workspace, false) !== directory) { return undefined; }
    // Refuse to replace unrelated or redirected content; concurrent writes
    // from this extension are serialized at the verdict flow.
    const latest = await readArchive(path, server, result.submission_id);
    if (JSON.stringify(latest) !== JSON.stringify(prior)) { throw new Error("Submission archive changed during save."); }
    if (!await canWrite()) { return undefined; }
    if (prior) { await rename(temporary, path); }
    else { await link(temporary, path); } // Exclusive creation: never replace an unrelated new file.
    return path;
  } finally { await unlink(temporary).catch(() => undefined); }
}
