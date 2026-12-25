import { ArenaError } from "./api-client";
import { retryAfterMs } from "./verdict-poll";

const MAX_WAIT_MS = 60 * 60_000;

export function secondsLabel(ms: number): string {
  const seconds = Math.max(1, Math.ceil(Math.min(ms, MAX_WAIT_MS) / 1000));
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/** Safe message for views without a local cooldown, including the server's requested wait. */
export function arenaErrorMessage(error: unknown, fallback: string, now = Date.now()): string {
  if (!(error instanceof ArenaError)) { return fallback; }
  const wait = error.status === 429 || error.status === 503 ? retryAfterMs(error.retryAfter, now) : 0;
  return error.message + (wait > 0
    ? ` Please wait at least ${secondsLabel(wait)} before trying again.` : "");
}
