import { CreateSubmission, ProblemPage, ProblemQuery, Profile, Submission, SubmissionDetails } from "./api-contract";
import { Credential, normalizeServer } from "./credentials";
import { isProblemPage, parseProblemQuery, problemQueryString } from "./problem-query";

export class ArenaError extends Error {
  constructor(message: string, readonly status?: number, readonly retryAfter?: string) {
    super(message);
    this.name = "ArenaError";
  }
}

const messages: Record<number, string> = {
  401: "Token rejected. It may be invalid, expired or revoked. Configure a new token in Arena.",
  403: "Access denied. Check your account and the token's required capabilities in Arena.",
  404: "Resource or API operation not available on this Arena server.",
  409: "The request conflicts with the current server state.",
  413: "The submission is too large.",
  422: "The server rejected the request data.",
  429: "Arena rate limit reached. Please wait before trying again.",
  503: "Arena is temporarily unavailable."
};

export type Fetch = typeof fetch;

/** Deliberately no automatic retries, especially for submission creation. */
export class ArenaClient {
  private readonly server: string;

  constructor(server: string, private readonly credential: () => Promise<Credential | undefined>,
              private readonly transport: Fetch = fetch) {
    this.server = normalizeServer(server);
  }

  private async request<T>(path: string, method: "GET" | "POST", body?: unknown,
                           idempotencyKey?: string): Promise<T> {
    const credential = await this.credential();
    if (!credential || credential.server !== this.server || (credential.expiresAt !== null && credential.expiresAt <= Date.now())) {
      throw new ArenaError("Configure a valid local Arena token for this server.");
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${credential.token}`,
      Accept: "application/json, application/problem+json"
    };
    if (body !== undefined) { headers["Content-Type"] = "application/json"; }
    if (idempotencyKey) { headers["Idempotency-Key"] = idempotencyKey; }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      let response: Response;
      try {
        response = await this.transport(this.server + "/api/v1" + path, {
          method, headers, body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "error", credentials: "omit", signal: controller.signal
        });
      } catch {
        throw new ArenaError("Could not reach Arena (connection, timeout or redirect).");
      }
      if (!response.ok) {
        // Never echo arbitrary server bodies, request headers or source code into UI/logs.
        throw new ArenaError(messages[response.status] ?? "Arena request failed.",
          response.status, response.headers.get("Retry-After") ?? undefined);
      }
      try { return await response.json() as T; }
      catch { throw new ArenaError("Arena returned an invalid JSON response."); }
    } finally { clearTimeout(timeout); }
  }

  getProfile(): Promise<Profile> {
    return this.request("/users/me", "GET");
  }

  async listProblems(query: ProblemQuery = {}): Promise<ProblemPage> {
    const validated = parseProblemQuery(query);
    if (!validated) { throw new ArenaError("Invalid problem search filters."); }
    const result = await this.request<unknown>("/problems?" + problemQueryString(validated), "GET");
    if (!isProblemPage(result)) { throw new ArenaError("Arena returned an unexpected problem list."); }
    return result;
  }

  createSubmission(arenaNumber: number, body: CreateSubmission, idempotencyKey: string): Promise<Submission> {
    if (!Number.isSafeInteger(arenaNumber) || arenaNumber <= 0 || !isUuid(idempotencyKey)) {
      return Promise.reject(new ArenaError("Invalid problem number or idempotency key."));
    }
    return this.request(`/problems/${arenaNumber}/submissions`, "POST", body, idempotencyKey);
  }

  getSubmission(submissionId: string): Promise<SubmissionDetails> {
    if (!isUuid(submissionId)) { return Promise.reject(new ArenaError("Invalid submission ID.")); }
    return this.request(`/submissions/${submissionId}`, "GET");
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
