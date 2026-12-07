import { isAbsolute } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { ArenaError } from "./api-client";
import { CreateSubmission } from "./api-contract";
import { Credential, SecretStore } from "./credentials";
import { SubmissionContext } from "./problem-package";

export const PENDING_KEY = "nocaArena.pendingSubmission";
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

const families: Readonly<Record<string, string>> = {
  "gcc-c17": "c", c: "c", "gcc-cpp23": "cpp", cpp: "cpp", python3: "python",
  pypy3: "python", python: "python", java: "java", javascript: "javascript",
  kotlin: "kotlin", "fpc-pascal": "pascal", go: "go", rust: "rust", "c-sharp": "csharp",
  haskell: "haskell", lua: "lua", prolog: "prolog", fortran: "fortran",
  swift: "swift", ruby: "ruby", bash: "shellscript", perl: "perl", scala: "scala",
  ocaml: "ocaml", php: "php", harbour: "harbour"
};

export function problemNumber(input: string): number | undefined {
  const text = input.trim();
  if (!/^\d+$/.test(text)) { return undefined; }
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export interface LanguageOption { id: string; recommended: boolean; associated: boolean }

export function freePracticeLanguages(context: SubmissionContext, editorLanguage: string,
  associated?: string): LanguageOption[] {
  if (!context.free_practice) { throw new ArenaError("This problem does not allow free-practice submissions. Class submissions are not supported yet."); }
  const ids = [...new Set(context.free_practice_allowed_languages)].filter(id => /^[a-zA-Z0-9_-]{1,64}$/.test(id));
  if (!ids.length) { throw new ArenaError("No programming languages are available for free practice."); }
  return ids.map(id => ({
    id, associated: id === associated,
    recommended: Object.hasOwn(families, id.replace(/-ext$/, "")) && families[id.replace(/-ext$/, "")] === editorLanguage
  })).sort((a, b) => Number(b.associated) - Number(a.associated) || Number(b.recommended) - Number(a.recommended));
}

export function submissionBody(languageId: string, source: string): CreateSubmission {
  if (!source.trim() || source.includes("\0")) { throw new ArenaError("The source code is empty or contains a NUL character."); }
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(languageId)) { throw new ArenaError("Invalid Arena language identifier."); }
  return { language_id: languageId, source_code: source, problem_set_id: null };
}

export interface PendingSubmission {
  key: string;
  server: string;
  credentialHash: string;
  createdAt: number;
  arenaNumber: number;
  languageId: string;
  filename: string;
  sourceHash: string;
  workspaceDirectory?: string;
}

function credentialHash(credential: Credential): string {
  return sha256(JSON.stringify([credential.server, credential.token, credential.expiresAt]));
}

export function makePending(credential: Credential, arenaNumber: number, filename: string,
  body: CreateSubmission, now = Date.now(), workspaceDirectory?: string): PendingSubmission {
  return { key: randomUUID(), server: credential.server, credentialHash: credentialHash(credential),
    createdAt: now, arenaNumber, languageId: body.language_id, filename,
    sourceHash: sha256(body.source_code), ...(workspaceDirectory ? { workspaceDirectory } : {}) };
}

export function matchesSource(pending: PendingSubmission, source: string): boolean {
  return pending.sourceHash === sha256(source);
}

export function mayHaveBeenSubmitted(error: unknown): boolean {
  return !(error instanceof ArenaError) || error.status === undefined || error.status >= 500;
}

function validPending(record: PendingSubmission, credential: Credential, now: number): boolean {
  return !!record && typeof record.key === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(record.key) &&
    record.server === credential.server && record.credentialHash === credentialHash(credential) &&
    (credential.expiresAt === null || credential.expiresAt > now) &&
    Number.isSafeInteger(record.createdAt) && record.createdAt <= now && now - record.createdAt < RETRY_WINDOW_MS &&
    Number.isSafeInteger(record.arenaNumber) && record.arenaNumber > 0 &&
    typeof record.languageId === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(record.languageId) &&
    typeof record.filename === "string" && (record.workspaceDirectory === undefined ||
      (typeof record.workspaceDirectory === "string" && isAbsolute(record.workspaceDirectory))) && typeof record.sourceHash === "string" && /^[a-f0-9]{64}$/.test(record.sourceHash);
}

/** Persist only hashes and identifiers, never source code; keep the retry key before the POST. */
export class PendingSubmissionStore {
  constructor(private readonly secrets: SecretStore, private readonly now = Date.now) {}

  async get(credential: Credential): Promise<PendingSubmission | undefined> {
    const raw = await this.secrets.get(PENDING_KEY);
    if (!raw) { return undefined; }
    try {
      const value = JSON.parse(raw) as PendingSubmission;
      if (validPending(value, credential, this.now())) { return value; }
    } catch { /* Discard malformed local state. */ }
    if (await this.secrets.get(PENDING_KEY) === raw) { await this.secrets.delete(PENDING_KEY); }
    return undefined;
  }

  async save(pending: PendingSubmission): Promise<void> {
    await this.secrets.store(PENDING_KEY, JSON.stringify(pending));
  }

  async clear(key?: string): Promise<void> {
    if (!key) { if (await this.secrets.get(PENDING_KEY)) { await this.secrets.delete(PENDING_KEY); } return; }
    const raw = await this.secrets.get(PENDING_KEY);
    if (!raw) { return; }
    try {
      if (JSON.parse(raw).key === key && await this.secrets.get(PENDING_KEY) === raw) {
        await this.secrets.delete(PENDING_KEY);
      }
    } catch { /* Leave unrelated or malformed records for get() to clean up. */ }
  }
}
