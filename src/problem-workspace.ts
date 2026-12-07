import { Buffer } from "node:buffer";
import { createWriteStream } from "node:fs";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fromBufferPromise, Entry } from "yauzl";
import { ArenaError } from "./api-client";
import { normalizeServer } from "./credentials";
import { allowedMember, MAX_ENTRIES, MAX_TOTAL_BYTES, SubmissionContext, validateEntry } from "./problem-package";

export const WORKSPACE_METADATA = ".noca-arena.json";
export interface SolutionChoice { languageId: string; filename: string }
export interface PreparedWorkspace { directory: string; solutionPath?: string; fileCount: number }

// File associations follow the canonical NOCA language families. Unknown future
// language IDs remain available with a safe text filename.
const filenames: Readonly<Record<string, string>> = {
  "gcc-c17": "solution.c", "gcc-cpp23": "solution.cpp", python3: "solution.py",
  pypy3: "solution.py", java: "Main.java", javascript: "solution.js",
  kotlin: "Main.kt", "fpc-pascal": "solution.pas", go: "solution.go",
  rust: "solution.rs", "c-sharp": "solution.cs", haskell: "solution.hs",
  lua: "solution.lua", prolog: "solution.pl", fortran: "solution.f90",
  swift: "solution.swift", ruby: "solution.rb", bash: "solution.sh",
  perl: "solution.pl", scala: "Main.scala", ocaml: "solution.ml",
  php: "solution.php", harbour: "solution.prg",
  c: "solution.c", cpp: "solution.cpp", python: "solution.py"
};

export function solutionChoices(context: SubmissionContext): SolutionChoice[] {
  const ids = new Set(context.free_practice ? context.free_practice_allowed_languages : []);
  for (const set of context.problem_sets) {
    if (!set || typeof set !== "object") { continue; }
    const value = set as Record<string, unknown>;
    if (value.is_accepting === true && Array.isArray(value.allowed_languages)) {
      for (const id of value.allowed_languages) { if (typeof id === "string") { ids.add(id); } }
    }
  }
  return [...ids].filter(id => /^[a-zA-Z0-9_-]{1,64}$/.test(id)).map(languageId => ({
    languageId, filename: Object.hasOwn(filenames, languageId.replace(/-ext$/, ""))
      ? filenames[languageId.replace(/-ext$/, "")] : "solution.txt"
  }));
}

function isExists(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && error.code === "EEXIST";
}

/** Always reserve a fresh directory; existing files or symlinks are never used. */
async function reserveDirectory(parent: string, arenaNumber: number): Promise<string> {
  const base = await realpath(parent);
  for (let suffix = 1; suffix <= 1000; suffix++) {
    const directory = join(base, `arena-${arenaNumber}${suffix === 1 ? "" : "-" + suffix}`);
    try { await mkdir(directory, { mode: 0o700 }); return directory; }
    catch (error) { if (!isExists(error)) { throw error; } }
  }
  throw new ArenaError("Too many existing folders for this Arena problem. Choose another parent folder.");
}

/** Copy exact original public member bytes, not the potentially truncated preview. */
export async function prepareProblemWorkspace(archive: Buffer, context: SubmissionContext,
  server: string, parent: string, solution?: SolutionChoice,
  stillAuthorized: () => Promise<boolean> = async () => true): Promise<PreparedWorkspace> {
  if (!Number.isSafeInteger(context.arena_number) || context.arena_number <= 0) {
    throw new ArenaError("Invalid Arena problem number.");
  }
  if (solution && !solutionChoices(context).some(s => s.languageId === solution.languageId && s.filename === solution.filename)) {
    throw new ArenaError("Invalid solution language or filename.");
  }
  const normalized = normalizeServer(server);
  const zip = await fromBufferPromise(archive, { lazyEntries: true, autoClose: false,
    validateEntrySizes: true, strictFileNames: true });
  let directory: string | undefined;
  try {
    if (zip.entryCount > MAX_ENTRIES) { throw new ArenaError("Too many files in the competitor package."); }
    const entries: Entry[] = [];
    const seen = new Set<string>();
    let total = 0;
    for await (const entry of zip.eachEntry()) {
      validateEntry(entry);
      total += entry.uncompressedSize;
      if (total > MAX_TOTAL_BYTES) { throw new ArenaError("Competitor package exceeds the extraction limit."); }
      const name = entry.fileName;
      if (name.endsWith("/")) { continue; }
      const key = name.toLowerCase();
      if (seen.has(key)) { throw new ArenaError("Duplicate member in the competitor package."); }
      seen.add(key);
      // The personalized submission_context.json is intentionally never saved.
      if (!allowedMember(name) || name === "submission_context.json") { continue; }
      if (context.judge_type === "interactive" ? /^(in|out|explanation)\//.test(name) : name.startsWith("interaction/")) {
        continue;
      }
      entries.push(entry);
    }
    if (!entries.some(entry => entry.fileName === "statement.md") || !seen.has("submission_context.json")) {
      throw new ArenaError("Competitor package is missing its statement or submission context.");
    }
    if (!await stillAuthorized()) { throw new ArenaError("The local Arena credential changed or expired."); }
    directory = await reserveDirectory(parent, context.arena_number);
    const folders = new Set<string>();
    for (const entry of entries) {
      if (!await stillAuthorized()) { throw new ArenaError("The local Arena credential changed or expired."); }
      const parts = entry.fileName.split("/");
      if (parts.length === 2 && !folders.has(parts[0])) {
        await mkdir(join(directory, parts[0]), { mode: 0o700 });
        folders.add(parts[0]);
      }
      const input = await zip.openReadStreamPromise(entry);
      await pipeline(input, createWriteStream(join(directory, ...parts), { flags: "wx", mode: 0o600 }));
    }
    if (!await stillAuthorized()) { throw new ArenaError("The local Arena credential changed or expired."); }
    const solutionPath = solution ? join(directory, solution.filename) : undefined;
    if (solutionPath) { await writeFile(solutionPath, "", { flag: "wx", mode: 0o600 }); }
    // Only non-sensitive association data: never credentials or personalized
    // problem-set memberships. Future submission commands must revalidate.
    await writeFile(join(directory, WORKSPACE_METADATA), JSON.stringify({
      version: 1, arena_number: context.arena_number, server: normalized,
      title: context.title, statement_language: context.statement_language,
      judge_type: context.judge_type, limits: context.limits,
      solution_file: solution?.filename ?? null, language_id: solution?.languageId ?? null
    }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    return { directory, solutionPath, fileCount: entries.length };
  } catch (error) {
    if (directory) {
      throw new ArenaError("Workspace preparation stopped. Existing files were not overwritten; check the newly created folder " + directory + ".");
    }
    if (error instanceof ArenaError) { throw error; }
    throw new ArenaError("Could not prepare the Arena workspace. No existing files were overwritten.");
  } finally { zip.close(); }
}
