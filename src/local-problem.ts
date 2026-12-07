import { Buffer } from "node:buffer";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ArenaError } from "./api-client";
import { normalizeServer } from "./credentials";
import { allowedMember, parseInteraction, parseSubmissionContext, PublicExample, StatementContext, StatementPreview, SubmissionContext } from "./problem-package";
import { contextSnapshot, WORKSPACE_METADATA } from "./problem-workspace";

const MAX_TEXT = 512 * 1024;
const MAX_IMAGE = 16 * 1024 * 1024;
const MAX_TOTAL = 24 * 1024 * 1024;
const MAX_METADATA = 1024 * 1024;

export interface LocalProblem {
  directory: string;
  server: string;
  context: StatementContext;
  solutionFile: string | null;
  languageId: string | null;
}

function missing(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && error.code === "ENOENT";
}

/** Do not follow a symlink or read an unbounded user-edited file. */
async function readBounded(file: string, cap: number): Promise<Buffer | undefined> {
  let stat;
  try { stat = await lstat(file); } catch (error) { if (missing(error)) { return undefined; } throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > cap) { return undefined; }
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.size > cap) { return undefined; }
    const data = Buffer.alloc(current.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) { break; }
      offset += bytesRead;
    }
    return offset > current.size ? undefined : data.subarray(0, offset);
  } finally { await handle.close(); }
}

export async function readLocalAssociation(folder: string): Promise<LocalProblem | undefined> {
  const directory = await realpath(folder);
  const raw = await readBounded(join(directory, WORKSPACE_METADATA), MAX_METADATA);
  if (!raw) { return undefined; }
  try {
    const value = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
    const number = value.arena_number;
    const judge = value.judge_type;
    const limits = value.limits as Record<string, unknown> | undefined;
    const positive = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
    if (value.version !== 1 || !positive(number) || typeof value.server !== "string" ||
        (judge !== "standard" && judge !== "interactive" && judge !== "checker") || !limits ||
        !positive(limits.time_limit_ms) || !positive(limits.memory_limit_kb)) { return undefined; }
    const language = value.statement_language;
    const solution = value.solution_file;
    const languageId = value.language_id;
    let snapshot: SubmissionContext | undefined;
    try { snapshot = contextSnapshot(parseSubmissionContext(raw.toString("utf8"), number)); }
    catch { /* Older workspaces have no authenticated context snapshot. */ }
    return {
      directory, server: normalizeServer(value.server),
      context: snapshot ?? {
        arena_number: number, title: typeof value.title === "string" && value.title.trim() ? value.title : `Problem #${number}`,
        judge_type: judge, statement_language: language === "pt" || language === "en" || language === "es" ? language : null,
        limits: { time_limit_ms: limits.time_limit_ms, memory_limit_kb: limits.memory_limit_kb }
      },
      solutionFile: typeof solution === "string" && /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(solution) ? solution : null,
      languageId: typeof languageId === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(languageId) ? languageId : null
    };
  } catch { return undefined; }
}

export async function readLocalStatement(problem: LocalProblem): Promise<StatementPreview> {
  const raw = await readBounded(join(problem.directory, "statement.md"), MAX_TEXT);
  if (!raw) { throw new ArenaError("The local statement.md is missing, too large or not a regular file."); }
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const statement = utf8.decode(raw);
  const examples = new Map<number, PublicExample>();
  let image: StatementPreview["image"];
  let total = raw.length;
  let omittedMembers = 0;
  const dirs = problem.context.judge_type === "interactive" ? ["interaction"] : ["in", "out", "explanation"];
  const names = (await readdir(problem.directory)).filter(name => /^image\.(png|gif|jpe?g|webp)$/i.test(name)).sort();
  if (names.length) {
    const data = await readBounded(join(problem.directory, names[0]), MAX_IMAGE);
    if (data) {
      const ext = names[0].split(".").pop()!.toLowerCase();
      image = { mime: "image/" + (ext === "jpg" ? "jpeg" : ext), base64: data.toString("base64") };
      total += data.length;
    } else { omittedMembers++; }
  }
  for (const dir of dirs) {
    const folder = join(problem.directory, dir);
    let stat;
    try { stat = await lstat(folder); } catch (error) { if (missing(error)) { continue; } throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) { continue; }
    for (const name of (await readdir(folder)).sort()) {
      const member = dir + "/" + name;
      if (!allowedMember(member)) { continue; }
      const match = /^(\d+)\.(\w+)$/.exec(name);
      if (!match) { continue; }
      const ordinal = Number(match[1]);
      if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > 1000) { continue; }
      const cap = Math.min(MAX_TEXT, MAX_TOTAL - total);
      if (cap <= 0) { omittedMembers++; continue; }
      const data = await readBounded(join(folder, name), cap);
      if (!data) { omittedMembers++; continue; }
      total += data.length;
      const example = examples.get(ordinal) ?? { ordinal };
      try {
        if (dir === "in") { example.input = data.toString("utf8"); }
        else if (dir === "out") { example.output = data.toString("utf8"); }
        else if (match[2] === "interaction") { example.interaction = parseInteraction(utf8.decode(data)); }
        else { example.explanation = utf8.decode(data); }
        examples.set(ordinal, example);
      } catch { omittedMembers++; }
    }
  }
  const context = { ...problem.context };
  if (context.title === `Problem #${context.arena_number}`) {
    const heading = /^#\s+(.+)$/m.exec(statement)?.[1];
    if (heading) { context.title = heading.trim(); }
  }
  return { context, statement, image, omittedMembers,
    examples: [...examples.values()].filter(e => context.judge_type === "interactive" ?
      e.interaction !== undefined : e.input !== undefined || e.output !== undefined).sort((a, b) => a.ordinal - b.ordinal) };
}


/** Update only the association on explicit request, leaving all source and public files untouched. */
export async function refreshLocalContext(problem: LocalProblem, context: SubmissionContext): Promise<LocalProblem> {
  const target = join(problem.directory, WORKSPACE_METADATA);
  const raw = await readBounded(target, MAX_METADATA);
  if (!raw || context.arena_number !== problem.context.arena_number) {
    throw new ArenaError("The local problem association no longer matches.");
  }
  const record = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  if (record.version !== 1 || record.arena_number !== context.arena_number || record.server !== problem.server) {
    throw new ArenaError("The local problem association changed.");
  }
  const temporary = join(problem.directory, `.noca-arena-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify({ ...record, ...contextSnapshot(context) }, null, 2) + "\n",
      { flag: "wx", mode: 0o600 });
    const latest = await readBounded(target, MAX_METADATA);
    if (!latest || !latest.equals(raw)) { throw new ArenaError("The local problem association changed."); }
    await rename(temporary, target);
  } finally { await unlink(temporary).catch(() => undefined); }
  const updated = await readLocalAssociation(problem.directory);
  if (!updated) { throw new ArenaError("Could not reload the updated local problem association."); }
  return updated;
}
