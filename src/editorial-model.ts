import { Buffer } from "node:buffer";
import { ProblemEditorial } from "./api-contract";

const MAX_EDITORIAL_BYTES = 512 * 1024;

export function isArenaProblemNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 2147483647;
}

export function parseEditorialNumber(value: string): number | undefined {
  const text = value.trim();
  if (!/^\d+$/.test(text)) { return undefined; }
  const number = Number(text);
  return isArenaProblemNumber(number) ? number : undefined;
}

function validUtf8(value: string, limit: number): boolean {
  // JSON escapes can encode lone UTF-16 surrogates even with a valid UTF-8 body.
  return Buffer.byteLength(value, "utf8") <= limit && Buffer.from(value, "utf8").toString("utf8") === value;
}

/** Only the response for the requested problem and a released policy is valid. */
export function parseProblemEditorial(value: unknown, expected: number): ProblemEditorial | undefined {
  if (!isArenaProblemNumber(expected) || !value || typeof value !== "object" || Array.isArray(value)) { return undefined; }
  const v = value as Record<string, unknown>;
  if (v.arena_number !== expected || typeof v.title !== "string" || !v.title.trim() || !validUtf8(v.title, 4096) ||
      (v.release_policy !== "always" && v.release_policy !== "after_ac" && v.release_policy !== "after_n_tries") ||
      typeof v.editorial !== "string" || !validUtf8(v.editorial, MAX_EDITORIAL_BYTES)) { return undefined; }
  return { arena_number: expected, title: v.title, release_policy: v.release_policy, editorial: v.editorial };
}
