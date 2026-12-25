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

/** Personal ranking projection. Null also represents an unavailable field in a partial response. */
export interface RankingEntry {
  rank: number | null;
  display_name: string | null;
  profile_url: string | null;
  rating: number | null;
  solved_problems: number | null;
  confidence: number | null;
}

export interface PersonalRanking {
  computed_at: string | null;
  total_users: number | null;
  me: RankingEntry | null;
  above: RankingEntry[] | null;
  below: RankingEntry[] | null;
}

/** Current earned badges; invalid optional navigation/image references are omitted. */
export interface EarnedBadge {
  badge_key: string;
  name: string;
  description: string;
  image_url: string | null;
  awarded_at: string;
  submission_id: string | null;
  arena_number: number | null;
}

export interface MyBadges {
  computed_at: string | null;
  total: number;
  items: EarnedBadge[];
}

/** The authorized projection of NOCA #116. A 'never' policy cannot return 200. */
export interface ProblemEditorial {
  arena_number: number;
  title: string;
  release_policy: "always" | "after_ac" | "after_n_tries";
  editorial: string;
}

export interface CreateSubmission {
  language_id: string;
  source_code: string;
  problem_set_id?: string | null;
}

/** Original UTF-8 payload and safe attachment name from NOCA #413. */
export interface SubmissionSource {
  filename: string;
  text: string;
  bytes: Uint8Array;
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
  exit_signal_description: string | null;
  stderr_excerpt: string | null;
  output_diff: OutputDiff | null;
  diff_withheld: "changed" | "unavailable" | null;
  stdout_excerpt: string | null;
}

export interface CheckerFeedback {
  stdout_excerpt: string;
  stderr_excerpt: string;
  stdout_truncated: boolean;
}

export interface SubmissionDetails extends Submission {
  held: boolean;
  judgment_id: string | null;
  started_at: string | null;
  finished_at: string | null;
  max_wall_time_ms: number | null;
  max_memory_kb: number | null;
  compile_log: string | null;
  source_size_bytes: number;
  source_filename: string;
  failed_test_case: FailedTestCase | null;
  checker_feedback: CheckerFeedback | null;
}

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  errors?: Array<{ location: string; field: Array<string | number>; type: string }>;
}

export const PROBLEM_LANGUAGES = ["pt", "en", "es"] as const;
export const JUDGE_TYPES = ["standard", "interactive", "checker"] as const;
export const PROBLEM_SORTS = ["relevance", "number_asc", "number_desc", "title_asc", "title_desc",
  "rating_asc", "rating_desc", "solvers_asc", "solvers_desc", "favorites_asc", "favorites_desc",
  "source_asc", "source_desc"] as const;
export type StatementLanguage = typeof PROBLEM_LANGUAGES[number];
export type JudgeType = typeof JUDGE_TYPES[number];
export type ProblemSort = typeof PROBLEM_SORTS[number];

export interface ProblemQuery {
  search?: string;
  category_slugs?: string[];
  collection?: string;
  language?: StatementLanguage;
  judge_type?: JudgeType;
  source?: string;
  sort_by?: ProblemSort;
  limit?: number;
  offset?: number;
}

export interface NamedSlug { slug: string; name: string }

export interface ProblemSummary {
  arena_number: number;
  title: string;
  author: string | null;
  source: string | null;
  statement_language: StatementLanguage | null;
  judge_type: JudgeType;
  collection: NamedSlug | null;
  categories: NamedSlug[];
  difficulty: { value: number | null; state: "measured" | "estimated" | "unknown" };
  attempted_users: number | null;
  solved_users: number | null;
  ac_rate: number | null;
  favorite_users: number | null;
  is_solved: boolean;
  is_favorite: boolean;
}

export interface ProblemPage {
  total: number;
  limit: number;
  offset: number;
  items: ProblemSummary[];
}

export interface ProblemSetSummary {
  problem_set_id: string;
  name: string;
  starts_on: string | null;
  deadline: string | null;
  class: { class_id: string; name: string; teacher: { username: string; fullname: string } };
  problem_count: number;
  solved_count: number;
  allowed_languages: string[];
}

export interface ProblemSetContext extends ProblemSetSummary {
  is_accepting: boolean;
  is_solved_in_set: boolean;
  best_verdict_in_set: Verdict | null;
  best_submission_id_in_set: string | null;
}
