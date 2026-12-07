import { CreateSubmission, MyBadges, PersonalRanking, ProblemEditorial, ProblemPage, ProblemQuery, Profile, Submission, SubmissionDetails, SubmissionSource } from "./api-contract";
import { isSubmissionDetails, isUuid } from "./verdict-model";
import { Buffer } from "node:buffer";
import { Credential, normalizeServer } from "./credentials";
import { isProblemPage, parseProblemQuery, problemQueryString } from "./problem-query";
import { parsePersonalRanking } from "./ranking-model";
import { parseMyBadges } from "./badge-model";
import { isArenaProblemNumber, parseProblemEditorial } from "./editorial-model";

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
                           idempotencyKey?: string,
                           responseFormat?: { accept: string; timeoutMs: number; decode: (response: Response) => Promise<T> },
                           signal?: AbortSignal): Promise<T> {
    const credential = await this.credential();
    if (signal?.aborted) { throw new ArenaError("Arena request cancelled."); }
    if (!credential || credential.server !== this.server || (credential.expiresAt !== null && credential.expiresAt <= Date.now())) {
      throw new ArenaError("Configure a valid local Arena token for this server.");
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${credential.token}`,
      Accept: responseFormat?.accept ?? "application/json, application/problem+json",
      "Cache-Control": "no-store"
    };
    if (body !== undefined) { headers["Content-Type"] = "application/json"; }
    if (idempotencyKey) { headers["Idempotency-Key"] = idempotencyKey; }
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); }
    const timeout = setTimeout(() => controller.abort(), responseFormat?.timeoutMs ?? 15000);
    try {
      let response: Response;
      try {
        response = await this.transport(this.server + "/api/v1" + path, {
          method, headers, body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "error", credentials: "omit", cache: "no-store", signal: controller.signal
        });
      } catch {
        throw new ArenaError("Could not reach Arena (connection, timeout or redirect).");
      }
      if (!response.ok) {
        // Never echo arbitrary server bodies, request headers or source code into UI/logs.
        throw new ArenaError(messages[response.status] ?? "Arena request failed.",
          response.status, response.headers.get("Retry-After") ?? undefined);
      }
      if (responseFormat) { return await responseFormat.decode(response); }
      try { return await response.json() as T; }
      catch { throw new ArenaError("Arena returned an invalid JSON response."); }
    } finally { clearTimeout(timeout); signal?.removeEventListener("abort", abort); }
  }

  getProfile(): Promise<Profile> {
    return this.request("/users/me", "GET");
  }

  async getProblemEditorial(arenaNumber: number, signal?: AbortSignal): Promise<ProblemEditorial> {
    if (!isArenaProblemNumber(arenaNumber)) { throw new ArenaError("Invalid problem number."); }
    try {
      return await this.request(`/problems/${arenaNumber}/editorial`, "GET", undefined, undefined, {
        accept: "application/json, application/problem+json", timeoutMs: 15000,
        decode: async response => {
          // JSON escaping can expand 512 KiB of Markdown by up to six times.
          const maxBytes = 4 * 1024 * 1024;
          if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("Content-Type") ?? "") ||
              Number(response.headers.get("Content-Length")) > maxBytes || !response.body) {
            await response.body?.cancel().catch(() => undefined);
            throw new ArenaError("Arena returned an invalid or oversized editorial response.");
          }
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let size = 0;
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) { break; }
              size += value.byteLength;
              if (size > maxBytes) { throw new ArenaError("Arena returned an oversized editorial response."); }
              chunks.push(value);
            }
          } catch (error) {
            await reader.cancel().catch(() => undefined);
            if (error instanceof ArenaError) { throw error; }
            throw new ArenaError("Could not download the editorial (connection or timeout).");
          } finally { reader.releaseLock(); }
          let value: unknown;
          try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))); }
          catch { throw new ArenaError("Arena returned an invalid UTF-8 editorial response."); }
          const editorial = parseProblemEditorial(value, arenaNumber);
          if (!editorial) { throw new ArenaError("Arena returned an unexpected editorial response."); }
          return editorial;
        }
      }, signal);
    } catch (error) {
      if (error instanceof ArenaError && error.status === 404) {
        throw new ArenaError("Editorial not available.", 404);
      }
      throw error;
    }
  }

  getMyBadges(signal?: AbortSignal): Promise<MyBadges> {
    return this.request("/users/me/badges", "GET", undefined, undefined, {
      accept: "application/json, application/problem+json", timeoutMs: 15000,
      decode: async response => {
        let value: unknown;
        try {
          if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("Content-Type") ?? "") ||
              Number(response.headers.get("Content-Length")) > 1024 * 1024 || !response.body) {
            await response.body?.cancel().catch(() => undefined);
            throw new Error();
          }
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let size = 0;
          try {
            for (;;) {
              const { done, value: chunk } = await reader.read();
              if (done) { break; }
              size += chunk.byteLength;
              if (size > 1024 * 1024) { throw new Error(); }
              chunks.push(chunk);
            }
          } catch (error) {
            await reader.cancel().catch(() => undefined);
            throw error;
          } finally { reader.releaseLock(); }
          value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
        } catch { throw new ArenaError("Arena returned an invalid or oversized badges response."); }
        const badges = parseMyBadges(value, this.server);
        if (!badges) { throw new ArenaError("Arena returned an unexpected badges response."); }
        return badges;
      }
    }, signal);
  }

  getMyRanking(signal?: AbortSignal): Promise<PersonalRanking> {
    return this.request("/ranking/me", "GET", undefined, undefined, {
      accept: "application/json, application/problem+json", timeoutMs: 15000,
      decode: async response => {
        let value: unknown;
        try {
          const body = await response.text();
          value = body.trim() ? JSON.parse(body) : null;
        } catch { throw new ArenaError("Arena returned an invalid ranking response."); }
        const ranking = parsePersonalRanking(value, this.server);
        if (!ranking) { throw new ArenaError("Arena returned an unexpected ranking response."); }
        return ranking;
      }
    }, signal);
  }

  async listProblems(query: ProblemQuery = {}): Promise<ProblemPage> {
    const validated = parseProblemQuery(query);
    if (!validated) { throw new ArenaError("Invalid problem search filters."); }
    const result = await this.request<unknown>("/problems?" + problemQueryString(validated), "GET");
    if (!isProblemPage(result)) { throw new ArenaError("Arena returned an unexpected problem list."); }
    return result;
  }

  getProblemPackage(arenaNumber: number): Promise<Buffer> {
    if (!Number.isSafeInteger(arenaNumber) || arenaNumber <= 0) {
      return Promise.reject(new ArenaError("Invalid problem number."));
    }
    return this.request<Buffer>(`/problems/${arenaNumber}/package`, "GET", undefined, undefined, {
      accept: "application/zip, application/problem+json", timeoutMs: 60000,
      decode: readZip
    });
  }

  createSubmission(arenaNumber: number, body: CreateSubmission, idempotencyKey: string): Promise<Submission> {
    if (!Number.isSafeInteger(arenaNumber) || arenaNumber <= 0 || !isUuid(idempotencyKey)) {
      return Promise.reject(new ArenaError("Invalid problem number or idempotency key."));
    }
    return this.request<Submission>(`/problems/${arenaNumber}/submissions`, "POST", body, idempotencyKey, {
      accept: "application/json, application/problem+json", timeoutMs: 15000,
      decode: async response => {
        let value: Submission;
        try { value = await response.json() as Submission; }
        catch { throw new ArenaError("Arena returned an invalid submission response."); }
        if (response.status !== 201 || !value || typeof value.submission_id !== "string" ||
            !isUuid(value.submission_id) || value.arena_number !== arenaNumber ||
            value.language_id !== body.language_id || value.problem_set_id !== (body.problem_set_id ?? null) ||
            value.status !== "QUEUED" || value.verdict !== null || typeof value.submitted_at !== "string" ||
            !Number.isFinite(Date.parse(value.submitted_at))) {
          throw new ArenaError("Arena returned an unexpected submission response.");
        }
        return value;
      }
    });
  }

  async getSubmission(submissionId: string, signal?: AbortSignal): Promise<SubmissionDetails> {
    if (!isUuid(submissionId)) { throw new ArenaError("Invalid submission ID."); }
    const result = await this.request<unknown>(`/submissions/${submissionId}`, "GET", undefined, undefined, undefined, signal);
    if (!isSubmissionDetails(result, submissionId)) { throw new ArenaError("Arena returned an unexpected verdict response."); }
    return result;
  }

  getSubmissionSource(submissionId: string, signal?: AbortSignal): Promise<SubmissionSource> {
    if (!isUuid(submissionId)) { return Promise.reject(new ArenaError("Invalid submission ID.")); }
    const id = submissionId.toLowerCase();
    return this.request(`/submissions/${id}/source`, "GET", undefined, undefined, {
      accept: "text/plain, application/problem+json", timeoutMs: 60000,
      decode: response => readSource(response, id)
    }, signal);
  }
}

// Allow historical submissions above today's 256 KiB submission limit, while
// bounding unexpected responses even if Content-Length is absent.
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
// Canonical NOCA language suffixes (shared/language_configs.py). Do not
// suggest other executable/installer file types from an untrusted header.
const SOURCE_EXTENSIONS = new Set(["c", "cpp", "py", "java", "js", "kt", "pas", "go", "rs", "cs",
  "hs", "lua", "pl", "f90", "swift", "rb", "sh", "scala", "ml", "php", "prg", "txt"]);

function sourceFilename(header: string | null, id: string): string {
  const prefix = "submission-" + id.slice(0, 8);
  // #413 emits only this canonical attachment form. Never interpret its value
  // as a path or decode percent escapes/filename* from an unexpected response.
  const name = /^attachment\s*;\s*filename\s*=\s*"(submission-[0-9a-f]{8}\.[A-Za-z0-9]{1,32})"\s*$/i.exec(header ?? "")?.[1];
  return name?.startsWith(prefix + ".") && SOURCE_EXTENSIONS.has(name.slice(prefix.length + 1).toLowerCase())
    ? name : prefix + ".txt";
}

async function readSource(response: Response, id: string): Promise<SubmissionSource> {
  if (response.status !== 200 || !/^text\/plain\s*;\s*charset\s*=\s*(?:utf-8|"utf-8")\s*$/i.test(response.headers.get("Content-Type") ?? "") ||
      Number(response.headers.get("Content-Length")) > MAX_SOURCE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new ArenaError("Arena returned an invalid or oversized source response.");
  }
  const reader = response.body?.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { break; }
        size += value.byteLength;
        if (size > MAX_SOURCE_BYTES) { throw new ArenaError("Submission source exceeds the download limit."); }
        chunks.push(Buffer.from(value));
      }
    }
  } catch (error) {
    await reader?.cancel().catch(() => undefined);
    if (error instanceof ArenaError) { throw error; }
    throw new ArenaError("Could not download the submission source (connection or timeout).");
  } finally { reader?.releaseLock(); }
  const bytes = Buffer.concat(chunks, size);
  // Unlike Response.text(), preserve an initial BOM and reject invalid UTF-8.
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new ArenaError("Could not read the submission source as UTF-8."); }
  return { filename: sourceFilename(response.headers.get("Content-Disposition"), id), text, bytes };
}

const MAX_PACKAGE_BYTES = 256 * 1024 * 1024;

async function readZip(response: Response): Promise<Buffer> {
  if (!/^application\/zip(?:;|$)/i.test(response.headers.get("Content-Type") ?? "") ||
      Number(response.headers.get("Content-Length")) > MAX_PACKAGE_BYTES || !response.body) {
    throw new ArenaError("Arena returned an invalid or oversized competitor package.");
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) { break; }
      size += value.byteLength;
      if (size > MAX_PACKAGE_BYTES) { throw new ArenaError("Competitor package exceeds the download limit."); }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof ArenaError) { throw error; }
    throw new ArenaError("Could not finish downloading the competitor package.");
  } finally { reader.releaseLock(); }
}
