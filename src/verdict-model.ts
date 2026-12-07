import { CheckerFeedback, OutputDiff, Submission, SubmissionDetails, JudgmentStatus, Verdict } from "./api-contract";

const statuses: readonly JudgmentStatus[] = ["QUEUED", "DISPATCHED", "JUDGING", "DONE", "FAILED", "SUPERSEDED"];
const verdicts: readonly Verdict[] = ["AC", "PE", "WA", "TLE", "MLE", "OLE", "RE", "CE"];
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const nullable = (v: unknown, check: (v: unknown) => boolean) => v === null || check(v);
const integer = (v: unknown): v is number => Number.isSafeInteger(v);
const natural = (v: unknown): v is number => integer(v) && v >= 0;
const positive = (v: unknown): v is number => integer(v) && v > 0;
const string = (v: unknown) => typeof v === "string";
const date = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));
const bool = (v: unknown) => typeof v === "boolean";
const verdict = (v: unknown) => verdicts.includes(v as Verdict);

function isDiff(v: unknown): v is OutputDiff {
  return object(v) && Array.isArray(v.lines) && v.lines.every(row =>
    object(row) && ["equal", "changed", "whitespace", "missing", "extra"].includes(row.kind as string) &&
    nullable(row.actual_line_number, positive) && nullable(row.expected_line_number, positive) &&
    nullable(row.actual, string) && nullable(row.expected, string)) &&
    natural(v.differing_lines) && natural(v.hidden_differing_lines) && v.hidden_differing_lines <= v.differing_lines &&
    bool(v.actual_cut) && bool(v.expected_cut) && bool(v.difference_beyond_excerpt) && bool(v.no_visible_difference);
}

function isFailedCase(v: unknown, legacyArchive: boolean): boolean {
  return object(v) && positive(v.ordinal) && bool(v.is_sample) && verdict(v.verdict) &&
    nullable(v.wall_time_ms, natural) && nullable(v.memory_kb, natural) &&
    nullable(v.exit_code, integer) && nullable(v.exit_signal, integer) &&
    (legacyArchive ? !("exit_signal_description" in v) : nullable(v.exit_signal_description, string)) &&
    (legacyArchive || v.is_sample === true ||
      (v.wall_time_ms === null && v.memory_kb === null && v.exit_code === null && v.exit_signal === null)) &&
    nullable(v.stderr_excerpt, string) && nullable(v.stdout_excerpt, string) &&
    nullable(v.output_diff, isDiff) && [null, "changed", "unavailable"].includes(v.diff_withheld as string | null) &&
    (v.diff_withheld === null || v.output_diff === null) &&
    ((v.verdict === "WA" || v.verdict === "PE") || (v.output_diff === null && v.diff_withheld === null));
}

function isCheckerFeedback(v: unknown): v is CheckerFeedback {
  return object(v) && string(v.stdout_excerpt) && string(v.stderr_excerpt) && bool(v.stdout_truncated);
}

export function isSubmission(v: unknown, id: string): v is Submission {
  return object(v) && isUuid(v.submission_id) && v.submission_id.toLowerCase() === id.toLowerCase() &&
    positive(v.arena_number) && string(v.language_id) && nullable(v.problem_set_id, isUuid) && date(v.submitted_at) &&
    statuses.includes(v.status as JudgmentStatus) && nullable(v.verdict, verdict) &&
    (v.status === "DONE" || v.verdict === null);
}

function checkSubmissionDetails(v: unknown, id: string, legacyArchive: boolean): boolean {
  return object(v) && isSubmission(v, id) && nullable(v.judgment_id, isUuid) &&
    (legacyArchive ? !("held" in v) && !("checker_feedback" in v) : bool(v.held)) &&
    (v.judgment_id !== null || (v.status === "QUEUED" && v.held !== true)) &&
    nullable(v.started_at, date) && nullable(v.finished_at, date) && nullable(v.max_wall_time_ms, natural) &&
    nullable(v.max_memory_kb, natural) && nullable(v.compile_log, string) && natural(v.source_size_bytes) &&
    string(v.source_filename) && (v.failed_test_case === null ||
      (v.status === "DONE" && v.held !== true && v.verdict !== "AC" && v.verdict !== "CE" &&
        object(v.failed_test_case) && isFailedCase(v.failed_test_case, legacyArchive) && v.failed_test_case.verdict === v.verdict)) &&
    (legacyArchive || v.checker_feedback === null ||
      (v.status === "DONE" && v.held === false && v.verdict !== null && isCheckerFeedback(v.checker_feedback) &&
        (v.failed_test_case === null || (object(v.failed_test_case) &&
          v.failed_test_case.output_diff === null && v.failed_test_case.diff_withheld === null))));
}

export function isSubmissionDetails(v: unknown, id: string): v is SubmissionDetails {
  return checkSubmissionDetails(v, id, false);
}

/** Recognize older local archives so a fresh authenticated lookup can update them.
 * Never accept the pre-review wire format for a live response or render it. */
export function isArchivedSubmissionDetails(v: unknown, id: string): boolean {
  return isSubmissionDetails(v, id) || checkSubmissionDetails(v, id, true);
}

export const statusLabels: Record<JudgmentStatus, string> = {
  QUEUED: "Queued", DISPATCHED: "Dispatched", JUDGING: "Judging", DONE: "Done",
  FAILED: "Operational failure", SUPERSEDED: "Superseded — waiting for replacement"
};
export const verdictLabels: Record<Verdict, string> = {
  AC: "Accepted", PE: "Presentation Error", WA: "Wrong Answer", TLE: "Time Limit Exceeded",
  MLE: "Memory Limit Exceeded", OLE: "Output Limit Exceeded", RE: "Runtime Error", CE: "Compilation Error"
};
export function resultLabel(result: SubmissionDetails): string {
  if (result.held) { return "Judgment held — administrator repair required"; }
  return result.status === "DONE" && result.verdict
    ? `${result.verdict} — ${verdictLabels[result.verdict]}` : statusLabels[result.status];
}
