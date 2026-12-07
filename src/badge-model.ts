import { EarnedBadge, MyBadges } from "./api-contract";
import { normalizeServer } from "./credentials";
import { isUuid } from "./verdict-model";

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= limit;
function date(value: unknown): string | null {
  if (typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value)) { return null; }
  const timestamp = Date.parse(value);
  // Date.parse normalizes some invalid calendar dates instead of rejecting.
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 19) === value.slice(0, 19)
    ? value : null;
}

// The real catalogue contains fewer than 50 entries; reject unexpectedly
// large or inconsistent lists instead of displaying a misleading partial total.
const MAX_BADGES = 512;

/** Only absolute public PNG URLs on the configured Arena's exact deployment. */
export function safeBadgeImageUrl(value: unknown, server: string): string | null {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value) || /[\s\\?#]/.test(value)) { return null; }
  try {
    const base = new URL(normalizeServer(server));
    const url = new URL(value);
    const prefix = base.pathname.replace(/\/+$/, "") + "/static/img/badges/";
    if (url.origin !== base.origin || url.username || url.password || url.search || url.hash ||
        !url.pathname.startsWith(prefix) || !/^[A-Za-z0-9_-]{1,100}\.png$/.test(url.pathname.slice(prefix.length))) { return null; }
    return url.href;
  } catch { return null; }
}

/** Preserve the authoritative order; never infer badge membership locally. */
export function parseMyBadges(value: unknown, server: string): MyBadges | undefined {
  if (!object(value) || !Array.isArray(value.items) || value.items.length > MAX_BADGES ||
      value.total !== value.items.length || (value.computed_at !== null && date(value.computed_at) === null)) { return undefined; }
  const items: EarnedBadge[] = [];
  const keys = new Set<string>();
  for (const entry of value.items) {
    if (!object(entry) || !text(entry.badge_key, 128) || keys.has(entry.badge_key) ||
        !text(entry.name, 256) || !text(entry.description, 4096)) { return undefined; }
    const awardedAt = date(entry.awarded_at);
    if (awardedAt === null) { return undefined; }
    keys.add(entry.badge_key);
    items.push({ badge_key: entry.badge_key, name: entry.name, description: entry.description,
      image_url: safeBadgeImageUrl(entry.image_url, server), awarded_at: awardedAt,
      submission_id: isUuid(entry.submission_id) ? entry.submission_id.toLowerCase() : null,
      arena_number: typeof entry.arena_number === "number" && Number.isSafeInteger(entry.arena_number) && entry.arena_number > 0
        ? entry.arena_number : null });
  }
  return { computed_at: date(value.computed_at), total: items.length, items };
}
