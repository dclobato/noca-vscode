import { JUDGE_TYPES, PROBLEM_LANGUAGES, PROBLEM_SORTS, ProblemPage, ProblemQuery, ProblemSummary } from "./api-contract";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function optionalText(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === "string" && values.some(item => item === value);
}

/** Validate untrusted messages originating in the webview before sending requests. */
export function parseProblemQuery(value: unknown): ProblemQuery | undefined {
  if (!record(value)) { return undefined; }
  const q = value;
  if (!optionalText(q.search) || !optionalText(q.collection) || !optionalText(q.source) ||
      (q.category_slugs !== undefined && (!Array.isArray(q.category_slugs) ||
        !q.category_slugs.every(item => typeof item === "string"))) ||
      (q.language !== undefined && !oneOf(q.language, PROBLEM_LANGUAGES)) ||
      (q.judge_type !== undefined && !oneOf(q.judge_type, JUDGE_TYPES)) ||
      (q.sort_by !== undefined && !oneOf(q.sort_by, PROBLEM_SORTS)) ||
      (q.limit !== undefined && !integer(q.limit, 1, 100)) ||
      (q.offset !== undefined && !integer(q.offset))) {
    return undefined;
  }
  return {
    search: q.search?.trim() || undefined, collection: q.collection?.trim() || undefined,
    source: q.source?.trim() || undefined,
    category_slugs: (q.category_slugs as string[] | undefined)?.map(s => s.trim()).filter(Boolean),
    language: q.language as ProblemQuery["language"], judge_type: q.judge_type as ProblemQuery["judge_type"],
    sort_by: q.sort_by as ProblemQuery["sort_by"], limit: q.limit as number | undefined,
    offset: q.offset as number | undefined
  };
}

export function problemQueryString(query: ProblemQuery): string {
  const params = new URLSearchParams();
  for (const key of ["search", "collection", "language", "judge_type", "source", "sort_by"] as const) {
    if (query[key]) { params.set(key, query[key]); }
  }
  for (const slug of query.category_slugs ?? []) { params.append("category_slugs", slug); }
  params.set("limit", String(query.limit ?? 25));
  params.set("offset", String(query.offset ?? 0));
  return params.toString();
}

function namedSlug(value: unknown): boolean {
  return record(value) && typeof value.slug === "string" && typeof value.name === "string";
}

function nullableText(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function nullableNumber(value: unknown, min: number, max: number): boolean {
  return value === null || (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max);
}

function problemSummary(value: unknown): value is ProblemSummary {
  if (!record(value) || !record(value.difficulty)) { return false; }
  return integer(value.arena_number, 1) && typeof value.title === "string" &&
    nullableText(value.author) && nullableText(value.source) &&
    (value.statement_language === null || oneOf(value.statement_language, PROBLEM_LANGUAGES)) &&
    oneOf(value.judge_type, JUDGE_TYPES) && (value.collection === null || namedSlug(value.collection)) &&
    Array.isArray(value.categories) && value.categories.every(namedSlug) &&
    oneOf(value.difficulty.state, ["measured", "estimated", "unknown"]) &&
    // Legacy stored ratings of 0 are valid, although new ratings start at 0.1.
    nullableNumber(value.difficulty.value, 0, 10) &&
    [value.attempted_users, value.solved_users, value.favorite_users].every(n => n === null || integer(n)) &&
    nullableNumber(value.ac_rate, 0, 1) && typeof value.is_solved === "boolean" &&
    typeof value.is_favorite === "boolean";
}

export function isProblemPage(value: unknown): value is ProblemPage {
  return record(value) && integer(value.total) && integer(value.limit, 1, 100) &&
    integer(value.offset) && Array.isArray(value.items) && value.items.length <= value.limit &&
    value.items.every(problemSummary);
}
