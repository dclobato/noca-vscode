import { PersonalRanking, RankingEntry } from "./api-contract";
import { normalizeServer } from "./credentials";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null;

/** Only absolute, credential-free Arena public-profile URLs from the configured deployment. */
export function safeProfileUrl(value: unknown, server: string): string | null {
  if (typeof value !== "string" || !value || /[\s\\?#]/.test(value)) { return null; }
  try {
    const base = new URL(normalizeServer(server));
    const url = new URL(value);
    const prefix = base.pathname.replace(/\/+$/, "") + "/profile/";
    if (url.origin !== base.origin || url.username || url.password || url.search || url.hash ||
        !url.pathname.startsWith(prefix) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url.pathname.slice(prefix.length))) {
      return null;
    }
    return url.href;
  } catch { return null; }
}

function entry(value: unknown, server: string): RankingEntry {
  const e = object(value) ? value : {};
  const name = typeof e.display_name === "string" && e.display_name.trim() ? e.display_name : null;
  return {
    rank: integer(e.rank, 1), display_name: name,
    profile_url: name !== null && name !== "Hidden user" ? safeProfileUrl(e.profile_url, server) : null,
    rating: integer(e.rating), solved_problems: integer(e.solved_problems, 0), confidence: integer(e.confidence, 0, 100)
  };
}

/** Project only documented fields. Missing data is not zero and missing lists are not empty lists. */
export function parsePersonalRanking(value: unknown, server: string): PersonalRanking | undefined {
  if (value !== null && !object(value)) { return undefined; }
  const v = value ?? {};
  const neighbors = (list: unknown): RankingEntry[] | null =>
    Array.isArray(list) ? list.slice(0, 10).map(row => entry(row, server)) : null;
  return {
    computed_at: typeof v.computed_at === "string" && Number.isFinite(Date.parse(v.computed_at)) ? v.computed_at : null,
    total_users: integer(v.total_users, 1),
    me: object(v.me) ? entry(v.me, server) : null,
    above: neighbors(v.above), below: neighbors(v.below)
  };
}
