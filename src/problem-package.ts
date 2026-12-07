import { Buffer } from "node:buffer";
import { fromBufferPromise, Entry } from "yauzl";
import { ArenaError } from "./api-client";
import { ProblemSetContext } from "./api-contract";

export const MAX_ENTRIES = 10_000;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_MARKDOWN_BYTES = 512 * 1024;
const MAX_PREVIEW_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

export interface SubmissionContext {
  arena_number: number;
  title: string;
  statement_language: "pt" | "en" | "es" | null;
  judge_type: "standard" | "interactive" | "checker";
  editorial_available: boolean;
  generated_at: string;
  limits: { time_limit_ms: number; memory_limit_kb: number };
  free_practice: boolean;
  free_practice_allowed_languages: string[];
  problem_sets: ProblemSetContext[];
}

export interface SampleInteraction {
  lines: Array<{ dir: "validator" | "user"; line: string }>;
  truncated: boolean;
}

export interface PublicExample {
  ordinal: number;
  input?: string;
  output?: string;
  explanation?: string;
  interaction?: SampleInteraction;
}

export type StatementContext = Pick<SubmissionContext, "arena_number" | "title" | "judge_type" |
  "statement_language" | "limits"> & Partial<Pick<SubmissionContext, "generated_at" | "editorial_available" | "free_practice" |
  "free_practice_allowed_languages" | "problem_sets">>;

export interface StatementPreview {
  context: StatementContext;
  statement: string;
  image?: { mime: string; base64: string };
  examples: PublicExample[];
  omittedMembers: number;
}

export interface ProblemPackage extends StatementPreview { context: SubmissionContext }

/** Only the documented public package members may be opened; no archive files are executed. */
export function allowedMember(name: string): boolean {
  return name === "statement.md" || name === "submission_context.json" ||
    /^image\.(?:png|gif|jpe?g|webp)$/i.test(name) ||
    /^(?:in\/\d+\.in|out\/\d+\.(?:out|sol|ans)|explanation\/\d+\.txt|interaction\/\d+\.(?:interaction|explain))$/.test(name);
}

export function validateEntry(entry: Entry): void {
  const name = entry.fileName;
  const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
  if (name.includes("\\") || name.includes("\0") || name.startsWith("/") ||
      name.split("/").some(part => part === ".." || part === ".") || /^[A-Za-z]:/.test(name) ||
      (mode !== 0 && mode !== 0o100000 && mode !== 0o040000) ||
      entry.uncompressedSize > MAX_ENTRY_BYTES || !Number.isSafeInteger(entry.uncompressedSize)) {
    throw new ArenaError("Unsafe or oversized member in the competitor package.");
  }
}

function isProblemSetContext(value: unknown): value is ProblemSetContext {
  if (!value || typeof value !== "object") { return false; }
  const item = value as Partial<ProblemSetContext>;
  const group = item.class;
  const date = (v: unknown): boolean => v === null || (typeof v === "string" && Number.isFinite(Date.parse(v)));
  const count = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  return typeof item.problem_set_id === "string" && typeof item.name === "string" &&
    date(item.starts_on) && date(item.deadline) && !!group &&
    typeof group.class_id === "string" && typeof group.name === "string" && !!group.teacher &&
    typeof group.teacher.username === "string" && typeof group.teacher.fullname === "string" &&
    count(item.problem_count) && count(item.solved_count) && Array.isArray(item.allowed_languages) &&
    item.allowed_languages.every(language => typeof language === "string") &&
    typeof item.is_accepting === "boolean" && typeof item.is_solved_in_set === "boolean" &&
    (item.best_verdict_in_set === null || ["AC", "PE", "WA", "TLE", "MLE", "OLE", "RE", "CE"].includes(item.best_verdict_in_set ?? "")) &&
    (item.best_submission_id_in_set === null || typeof item.best_submission_id_in_set === "string");
}

export function parseSubmissionContext(raw: string, arenaNumber: number): SubmissionContext {
  const c = JSON.parse(raw) as SubmissionContext;
  if (!c || c.arena_number !== arenaNumber || typeof c.title !== "string" ||
      !["standard", "interactive", "checker"].includes(c.judge_type) ||
      ![null, "pt", "en", "es"].includes(c.statement_language) ||
      typeof c.editorial_available !== "boolean" || typeof c.generated_at !== "string" || !Number.isFinite(Date.parse(c.generated_at)) ||
      typeof c.free_practice !== "boolean" || !c.limits ||
      !Number.isSafeInteger(c.limits.time_limit_ms) || c.limits.time_limit_ms <= 0 ||
      !Number.isSafeInteger(c.limits.memory_limit_kb) || c.limits.memory_limit_kb <= 0 ||
      !Array.isArray(c.free_practice_allowed_languages) ||
      !c.free_practice_allowed_languages.every(s => typeof s === "string") ||
      !Array.isArray(c.problem_sets) || !c.problem_sets.every(isProblemSetContext)) {
    throw new ArenaError("Invalid submission context in the competitor package.");
  }
  return c;
}

export function parseInteraction(text: string): SampleInteraction {
  const value = JSON.parse(text) as SampleInteraction;
  if (!value || !Array.isArray(value.lines) || !value.lines.length ||
      !value.lines.every(line => line && ["validator", "user"].includes(line.dir) && typeof line.line === "string") ||
      (value.truncated !== undefined && typeof value.truncated !== "boolean")) {
    throw new ArenaError("Invalid interactive example in the competitor package.");
  }
  return { lines: value.lines.map(line => ({ dir: line.dir, line: line.line })), truncated: value.truncated ?? false };
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

export async function readProblemPackage(data: Buffer, arenaNumber: number): Promise<ProblemPackage> {
  let zip;
  try {
    zip = await fromBufferPromise(data, { lazyEntries: true, autoClose: false,
      validateEntrySizes: true, strictFileNames: true });
    if (zip.entryCount > MAX_ENTRIES) { throw new ArenaError("Too many files in the competitor package."); }
    const seen = new Set<string>();
    const examples = new Map<number, PublicExample>();
    let context: SubmissionContext | undefined;
    let statement: string | undefined;
    let image: ProblemPackage["image"];
    let total = 0;
    let previewTotal = 0;
    let omittedMembers = 0;
    for await (const entry of zip.eachEntry()) {
      validateEntry(entry);
      total += entry.uncompressedSize;
      if (total > MAX_TOTAL_BYTES) { throw new ArenaError("Competitor package exceeds the extraction limit."); }
      const name = entry.fileName;
      if (name.endsWith("/")) { continue; }
      if (seen.has(name)) { throw new ArenaError("Duplicate member in the competitor package."); }
      seen.add(name);
      if (!allowedMember(name)) { continue; }
      const cap = name === "statement.md" || name === "submission_context.json" ? MAX_MARKDOWN_BYTES :
        name.startsWith("image.") ? MAX_IMAGE_BYTES : MAX_PREVIEW_BYTES;
      // Very large sample data is not needed for an in-editor preview.
      if (entry.uncompressedSize > cap) {
        if (name === "statement.md" || name === "submission_context.json") {
          throw new ArenaError("Competitor package metadata or statement is too large.");
        }
        omittedMembers++;
        continue;
      }
      const required = name === "statement.md" || name === "submission_context.json";
      if (!required && previewTotal + entry.uncompressedSize > 24 * 1024 * 1024) {
        omittedMembers++;
        continue;
      }
      previewTotal += entry.uncompressedSize;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > cap) { throw new ArenaError("Competitor package member exceeds the preview limit."); }
        chunks.push(bytes);
      }
      const member = Buffer.concat(chunks, size);
      if (name === "statement.md") { statement = utf8.decode(member); continue; }
      if (name === "submission_context.json") { context = parseSubmissionContext(utf8.decode(member), arenaNumber); continue; }
      if (/^image\./i.test(name)) {
        const ext = name.split(".").pop()!.toLowerCase();
        image = { mime: "image/" + (ext === "jpg" ? "jpeg" : ext), base64: member.toString("base64") };
        continue;
      }
      const match = /^(in|out|explanation|interaction)\/(\d+)\.(\w+)$/.exec(name);
      if (!match) { continue; }
      const ordinal = Number(match[2]);
      if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > 1000) { continue; }
      const example = examples.get(ordinal) ?? { ordinal };
      const text = new TextDecoder().decode(member);
      if (match[1] === "in") { example.input = text; }
      else if (match[1] === "out") { example.output = text; }
      else if (match[3] === "interaction") { example.interaction = parseInteraction(utf8.decode(member)); }
      else { example.explanation = utf8.decode(member); }
      examples.set(ordinal, example);
    }
    if (statement === undefined || !context) { throw new ArenaError("Competitor package is missing its statement or submission context."); }
    const publicExamples = [...examples.values()].sort((a, b) => a.ordinal - b.ordinal)
      .filter(example => context.judge_type === "interactive" ? example.interaction !== undefined :
        example.input !== undefined || example.output !== undefined);
    return { context, statement, image, examples: publicExamples, omittedMembers };
  } catch (error) {
    if (error instanceof ArenaError) { throw error; }
    throw new ArenaError("Arena returned an invalid competitor package.");
  } finally { zip?.close(); }
}

/** Submission preflight needs the personalized metadata, not the sample payloads. */
export async function readSubmissionContext(data: Buffer, arenaNumber: number): Promise<SubmissionContext> {
  let zip;
  try {
    zip = await fromBufferPromise(data, { lazyEntries: true, autoClose: false,
      validateEntrySizes: true, strictFileNames: true });
    if (zip.entryCount > MAX_ENTRIES) { throw new ArenaError("Too many files in the competitor package."); }
    let context: SubmissionContext | undefined;
    let total = 0;
    for await (const entry of zip.eachEntry()) {
      validateEntry(entry);
      total += entry.uncompressedSize;
      if (total > MAX_TOTAL_BYTES) { throw new ArenaError("Competitor package exceeds the extraction limit."); }
      if (entry.fileName !== "submission_context.json") { continue; }
      if (context || entry.uncompressedSize > MAX_MARKDOWN_BYTES) {
        throw new ArenaError("Invalid submission context in the competitor package.");
      }
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > MAX_MARKDOWN_BYTES) { throw new ArenaError("Submission context is too large."); }
        chunks.push(bytes);
      }
      context = parseSubmissionContext(utf8.decode(Buffer.concat(chunks, size)), arenaNumber);
    }
    if (!context) { throw new ArenaError("Competitor package is missing its submission context."); }
    return context;
  } catch (error) {
    if (error instanceof ArenaError) { throw error; }
    throw new ArenaError("Arena returned an invalid competitor package.");
  } finally { zip?.close(); }
}
