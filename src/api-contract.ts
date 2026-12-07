/** Contract from NOCA #412, #414, #112 and #113. Not yet live. */
export interface Profile {
  username: string;
  fullname: string;
  avatar: { mime_type: string; data_base64: string };
  security: {
    password_login_enabled: boolean;
    password_changed_at: string | null;
    password_age_days: number | null;
    two_factor_enabled: boolean;
    google_login_enabled: boolean;
  };
}

export interface CreateSubmission {
  language_id: string;
  source_code: string;
  problem_set_id?: string | null;
}

export type JudgmentStatus = "QUEUED" | "DISPATCHED" | "JUDGING" | "DONE" | "FAILED" | "SUPERSEDED";
export type Verdict = "AC" | "PE" | "WA" | "TLE" | "MLE" | "OLE" | "RE" | "CE";

export interface Submission {
  submission_id: string;
  arena_number: number;
  language_id: string;
  problem_set_id: string | null;
  submitted_at: string;
  status: JudgmentStatus;
  verdict: Verdict | null;
}

export interface OutputDiff {
  lines: Array<{
    kind: "equal" | "changed" | "whitespace" | "missing" | "extra";
    actual_line_number: number | null;
    actual: string | null;
    expected_line_number: number | null;
    expected: string | null;
  }>;
  differing_lines: number;
  hidden_differing_lines: number;
  actual_cut: boolean;
  expected_cut: boolean;
  difference_beyond_excerpt: boolean;
  no_visible_difference: boolean;
}

export interface FailedTestCase {
  ordinal: number;
  is_sample: boolean;
  verdict: Verdict;
  wall_time_ms: number | null;
  memory_kb: number | null;
  exit_code: number | null;
  exit_signal: number | null;
  stderr_excerpt: string | null;
  output_diff: OutputDiff | null;
  diff_withheld: "changed" | "unavailable" | null;
  stdout_excerpt: string | null;
}

export interface SubmissionDetails extends Submission {
  judgment_id: string;
  started_at: string | null;
  finished_at: string | null;
  max_wall_time_ms: number | null;
  max_memory_kb: number | null;
  compile_log: string | null;
  source_size_bytes: number;
  source_filename: string;
  failed_test_case: FailedTestCase | null;
}

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  errors?: Array<{ location: string; field: Array<string | number>; type: string }>;
}
