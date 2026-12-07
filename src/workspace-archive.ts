import * as vscode from "vscode";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, sep } from "node:path";
import { hasSubmissionArchive, listSubmissionArchives, loadSubmissionArchive, SavedSubmission, SavedSubmissionSummary } from "./submission-archive";

const within = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
};

async function workspaceRoots(): Promise<string[]> {
  if (!vscode.workspace?.isTrusted) { return []; }
  const roots = await Promise.all((vscode.workspace.workspaceFolders ?? [])
    .filter(folder => folder.uri.scheme === "file")
    .map(folder => realpath(folder.uri.fsPath).catch(() => undefined)));
  return [...new Set(roots.filter((root): root is string => root !== undefined))];
}

/** Capture the source's actual workspace, not whichever editor is active when the verdict arrives. */
export async function sourceWorkspace(document: vscode.TextDocument): Promise<string | undefined> {
  if (!vscode.workspace?.isTrusted || document.uri.scheme !== "file") { return undefined; }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (folder?.uri.scheme !== "file") { return undefined; }
  try {
    const root = await realpath(folder.uri.fsPath);
    const parent = await realpath(dirname(document.uri.fsPath));
    return within(root, parent) ? root : undefined;
  } catch { return undefined; }
}

export async function isOpenArchiveWorkspace(directory: string): Promise<boolean> {
  return (await workspaceRoots()).includes(directory);
}

/** A manual lookup updates an existing local submission only, never an unrelated workspace. */
export async function findArchivedWorkspace(server: string, id: string): Promise<string | undefined> {
  const roots = await workspaceRoots();
  const matches = await Promise.all(roots.map(async root => {
    try { return await hasSubmissionArchive(root, server, id) ? root : undefined; }
    catch { return undefined; }
  }));
  const found = matches.filter((root): root is string => root !== undefined);
  return found.length === 1 ? found[0] : undefined;
}

export async function savedWorkspaceSubmissions(): Promise<SavedSubmissionSummary[]> {
  const roots = await workspaceRoots();
  const lists = await Promise.all(roots.map(root => listSubmissionArchives(root).catch(() => [])));
  return lists.flat().sort((a, b) => Date.parse(b.submission.submitted_at) - Date.parse(a.submission.submitted_at));
}

export async function openWorkspaceArchive(workspace: string, id: string): Promise<SavedSubmission | undefined> {
  if (!await isOpenArchiveWorkspace(workspace)) { return undefined; }
  const result = await loadSubmissionArchive(workspace, id);
  return await isOpenArchiveWorkspace(workspace) ? result : undefined;
}
