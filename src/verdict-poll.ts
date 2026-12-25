import { ArenaError } from "./api-client";
import { SubmissionDetails } from "./api-contract";

export const POLL_TIMEOUT_MS = 5 * 60_000;
const INITIAL = 2000;
const MAX_INTERVAL = 30000;

export function retryAfterMs(value: string | undefined, now: number): number {
  if (!value) { return 0; }
  if (/^\d+$/.test(value.trim())) { return Number(value.trim()) * 1000; }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) { finish(); }
  });
}

type PollOptions = {
  fetch: (signal: AbortSignal) => Promise<SubmissionDetails>;
  valid: () => Promise<boolean>;
  signal: AbortSignal;
  onResult: (result: SubmissionDetails, rejudged: boolean) => void;
  onRetry: (status: number, delayMs: number) => void;
  immediate?: boolean;
  timeoutMs?: number;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
};
export type PollOutcome = "complete" | "held" | "cancelled" | "credential" | "timeout";

export async function pollVerdict(options: PollOptions): Promise<PollOutcome> {
  const now = options.now ?? Date.now;
  const wait = options.wait ?? sleep;
  const timeout = options.timeoutMs ?? POLL_TIMEOUT_MS;
  const deadline = now() + timeout;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal.addEventListener("abort", cancel, { once: true });
  if (options.signal.aborted) { cancel(); }
  const timer = setTimeout(cancel, timeout);
  let interval = INITIAL;
  let delay = options.immediate ? 0 : interval;
  let previousId: string | null | undefined;
  const state = async (): Promise<PollOutcome | undefined> => {
    if (options.signal.aborted) { return "cancelled"; }
    if (!await options.valid()) { return "credential"; }
    if (options.signal.aborted) { return "cancelled"; }
    if (controller.signal.aborted || now() >= deadline) { return "timeout"; }
    return undefined;
  };
  try {
    for (;;) {
      const before = await state();
      if (before) { return before; }
      if (delay > 0) { await wait(Math.min(delay, Math.max(0, deadline - now())), controller.signal); }
      const after = await state();
      if (after) { return after; }
      let result: SubmissionDetails;
      try { result = await options.fetch(controller.signal); }
      catch (error) {
        const stopped = await state();
        if (stopped) { return stopped; }
        if (!(error instanceof ArenaError) || (error.status !== 429 && error.status !== 503)) { throw error; }
        delay = Math.max(interval, retryAfterMs(error.retryAfter, now()));
        options.onRetry(error.status, delay);
        interval = Math.min(MAX_INTERVAL, Math.ceil(interval * 1.5));
        continue;
      }
      const stopped = await state();
      if (stopped) { return stopped; }
      const rejudged = previousId !== undefined && previousId !== null && previousId !== result.judgment_id;
      previousId = result.judgment_id;
      options.onResult(result, rejudged);
      if (result.held) { return "held"; }
      if (result.status === "DONE" || result.status === "FAILED") { return "complete"; }
      if (rejudged) { interval = INITIAL; }
      delay = interval;
      interval = Math.min(MAX_INTERVAL, Math.ceil(interval * 1.5));
    }
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener("abort", cancel);
  }
}
