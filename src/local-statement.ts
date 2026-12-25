import * as vscode from "vscode";
import { basename, dirname } from "node:path";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { LocalProblem, readLocalAssociation, readLocalStatement, refreshLocalContext } from "./local-problem";
import { ArenaClient, ArenaError } from "./api-client";
import { Credential, normalizeServer } from "./credentials";
import { readSubmissionContext, StatementPreview } from "./problem-package";
import { renderStatementView } from "./statement-view";
import { arenaErrorMessage } from "./retry-notice";

export class LocalStatements implements vscode.Disposable {
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private disposed = false;
  private readonly pending = new Set<string>();

  constructor(private readonly extensionUri: vscode.Uri,
    private readonly configured: () => string | undefined,
    private readonly readCredential: () => Promise<Credential | undefined>,
    private readonly submitSolution: (document?: vscode.TextDocument, problem?: LocalProblem) => Promise<void>,
    private readonly openEditorial?: (number: number, server: string) => Promise<void>) {}

  /** Startup restoration only for a single trusted Arena workspace. */
  async restore(): Promise<void> {
    if (this.disposed || !vscode.workspace.isTrusted) { return; }
    const roots = vscode.workspace.workspaceFolders ?? [];
    if (roots.length !== 1 || roots[0].uri.scheme !== "file") { return; }
    const problem = await readLocalAssociation(roots[0].uri.fsPath);
    if (problem) { await this.open(problem, true); }
  }

  async openCurrent(): Promise<void> {
    const active = vscode.window.activeTextEditor?.document.uri;
    if (active?.scheme === "file") {
      const problem = await this.tryAssociation(dirname(active.fsPath));
      if (problem) { await this.open(problem, false); return; }
    }
    const matches: LocalProblem[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme !== "file") { continue; }
      const problem = await this.tryAssociation(folder.uri.fsPath);
      if (problem) { matches.push(problem); }
    }
    if (!matches.length) {
      void vscode.window.showWarningMessage("NOCA Arena: Open a prepared Arena problem folder or its solution file first.");
      return;
    }
    const selection = matches.length === 1 ? matches[0] : (await vscode.window.showQuickPick(
      matches.map(problem => ({ label: `#${problem.context.arena_number} — ${problem.context.title}`,
        description: problem.directory, problem })), { title: "NOCA Arena: Choose a workspace problem" }))?.problem;
    if (selection) { await this.open(selection, false); }
  }

  /** The side-menu action works even when a webview, rather than source code, has focus. */
  async submitCurrent(): Promise<void> {
    try {
      // An active local statement always refers to its associated solution.
      for (const [directory, panel] of this.panels) {
        if (!panel.active) { continue; }
        const problem = await this.tryAssociation(directory);
        if (!problem) { throw new ArenaError("The local problem association is no longer available."); }
        const document = await this.openAssociatedDocument(problem);
        await this.submitSolution(document, problem);
        return;
      }
      const active = vscode.window.activeTextEditor?.document;
      if (active && (active.uri.scheme === "file" || active.uri.scheme === "untitled")) {
        await this.submitSolution(active);
        return;
      }
      const matches = new Map<string, LocalProblem>();
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        if (folder.uri.scheme !== "file") { continue; }
        const problem = await this.tryAssociation(folder.uri.fsPath);
        if (problem?.solutionFile) { matches.set(problem.directory, problem); }
      }
      // A prepared solution can also be visible beside an online statement,
      // without its folder having been opened as the workspace root.
      for (const editor of vscode.window.visibleTextEditors ?? []) {
        const uri = editor.document.uri;
        if (uri.scheme !== "file") { continue; }
        const problem = await this.tryAssociation(dirname(uri.fsPath));
        if (problem?.solutionFile === basename(uri.fsPath)) { matches.set(problem.directory, problem); }
      }
      const values = [...matches.values()];
      if (!values.length) { throw new ArenaError("Open a solution file or a prepared Arena workspace first."); }
      const selected = values.length === 1 ? values[0] : (await vscode.window.showQuickPick(
        values.map(problem => ({ label: `#${problem.context.arena_number} — ${problem.context.title}`,
          description: problem.solutionFile ?? undefined, detail: problem.directory, problem })),
        { title: "NOCA Arena: Choose the solution to submit" }))?.problem;
      if (!selected) { return; }
      await this.submitSolution(await this.openAssociatedDocument(selected), selected);
    } catch (error) {
      void vscode.window.showWarningMessage(error instanceof ArenaError ? error.message :
        "Could not find the associated Arena solution.");
    }
  }

  private async tryAssociation(directory: string): Promise<LocalProblem | undefined> {
    try { return await readLocalAssociation(directory); } catch { return undefined; }
  }

  private async open(problem: LocalProblem, restoreSolution: boolean): Promise<void> {
    if (this.disposed || this.pending.has(problem.directory)) { return; }
    const existing = this.panels.get(problem.directory);
    if (existing) { existing.reveal(); return; }
    this.pending.add(problem.directory);
    try {
      const preview = await readLocalStatement(problem);
      if (this.disposed) { return; }
      const active = vscode.window.activeTextEditor;
      const beside = !!active;
      const media = vscode.Uri.joinPath(this.extensionUri, "media");
      const panel = vscode.window.createWebviewPanel("nocaArena.localStatement",
        `NOCA #${preview.context.arena_number} — ${preview.context.title}`,
        beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
        { enableScripts: true, localResourceRoots: [media] });
      this.panels.set(problem.directory, panel);
      let refreshing = false;
      let submitting = false;
      let openingEditorial = false;
      const listener = panel.webview.onDidReceiveMessage((message: unknown) => {
        if (!message || typeof message !== "object") { return; }
        const type = (message as Record<string, unknown>).type;
        if (type === "openEditorial" && this.openEditorial) {
          if (openingEditorial) { return; }
          openingEditorial = true;
          void this.editorial(problem, panel).catch(error => {
            if (this.panels.get(problem.directory) === panel) {
              void vscode.window.showWarningMessage(error instanceof ArenaError ? error.message : "Could not open the Arena editorial.");
            }
          }).finally(() => { openingEditorial = false; });
          return;
        }
        if (type === "submitWorkspaceSolution") {
          if (submitting || refreshing) {
            void panel.webview.postMessage({ type: "submissionStatus", message: "An Arena action is already in progress." });
            return;
          }
          submitting = true;
          void this.submit(problem, panel).catch(error => {
            if (this.panels.get(problem.directory) === panel) {
              void vscode.window.showWarningMessage(error instanceof ArenaError ? error.message :
                "Could not open the workspace solution.");
            }
          }).finally(() => {
            submitting = false;
            if (this.panels.get(problem.directory) === panel) {
              void panel.webview.postMessage({ type: "submissionStatus", message: "" });
            }
          });
          return;
        }
        if (type !== "refreshWorkspaceContext") { return; }
        if (refreshing || submitting) {
          void panel.webview.postMessage({ type: "contextStatus", message: "An Arena action is already in progress." });
          return;
        }
        refreshing = true;
        void this.refresh(problem, panel).catch(error => {
          if (this.panels.get(problem.directory) === panel) {
            void panel.webview.postMessage({ type: "contextStatus", message: arenaErrorMessage(error, "Could not refresh Arena context.") });
          }
        }).finally(() => { refreshing = false; });
      });
      panel.onDidDispose(() => {
        listener.dispose();
        if (this.panels.get(problem.directory) === panel) { this.panels.delete(problem.directory); }
      });
      this.render(panel, preview, problem.solutionFile !== null);
      // On a newly opened workspace with no active editor, restore the saved
      // solution as well. Never create or edit source files.
      if (restoreSolution && !beside && problem.solutionFile) {
        const source = join(problem.directory, problem.solutionFile);
        try {
          const stat = await lstat(source);
          if (stat.isFile() && !stat.isSymbolicLink()) {
            await vscode.window.showTextDocument(vscode.Uri.file(source), {
              viewColumn: vscode.ViewColumn.Beside, preview: false
            });
          }
        } catch { /* The source may have been renamed or removed. */ }
      }
    } finally { this.pending.delete(problem.directory); }
  }

  private render(panel: vscode.WebviewPanel, preview: StatementPreview, hasSolution: boolean): void {
    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    panel.title = `NOCA #${preview.context.arena_number} — ${preview.context.title}`;
    panel.webview.html = renderStatementView(preview, {
      cspSource: panel.webview.cspSource, nonce: crypto.randomUUID(),
      uri: name => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, ...name.split("/"))).toString()
    }, true, hasSolution, !!this.openEditorial);
  }

  private async editorial(problem: LocalProblem, panel: vscode.WebviewPanel): Promise<void> {
    const current = await this.tryAssociation(problem.directory);
    if (this.disposed || this.panels.get(problem.directory) !== panel) { return; }
    if (!current || current.server !== problem.server || current.context.arena_number !== problem.context.arena_number) {
      throw new ArenaError("The workspace problem association changed. Reopen its statement to check the editorial.");
    }
    await this.openEditorial?.(current.context.arena_number, current.server);
  }

  private async refresh(problem: LocalProblem, panel: vscode.WebviewPanel): Promise<void> {
    const credential = await this.readCredential();
    const currentServer = this.configured();
    if (!credential || !currentServer || credential.server !== problem.server ||
        normalizeServer(currentServer) !== problem.server) {
      throw new ArenaError("Configure a valid Arena token for this workspace's server first.");
    }
    const currentCredential = async (): Promise<Credential | undefined> => {
      if (this.disposed || this.panels.get(problem.directory) !== panel) { return undefined; }
      const current = await this.readCredential();
      const server = this.configured();
      if (!current || !server || normalizeServer(server) !== problem.server ||
          current.server !== credential.server || current.token !== credential.token ||
          current.expiresAt !== credential.expiresAt) { return undefined; }
      return current;
    };
    const client = new ArenaClient(problem.server, currentCredential);
    const context = await readSubmissionContext(await client.getProblemPackage(problem.context.arena_number),
      problem.context.arena_number);
    if (!await currentCredential()) { throw new ArenaError("The local Arena credential changed or expired."); }
    const updated = await refreshLocalContext(problem, context);
    const preview = await readLocalStatement(updated);
    if (this.panels.get(problem.directory) !== panel) { return; }
    this.render(panel, preview, updated.solutionFile !== null);
  }

  private async submit(problem: LocalProblem, panel: vscode.WebviewPanel): Promise<void> {
    const current = await readLocalAssociation(problem.directory);
    if (!current || current.server !== problem.server ||
        current.context.arena_number !== problem.context.arena_number || !current.solutionFile) {
      throw new ArenaError("No valid solution file is associated with this problem workspace.");
    }
    const document = await this.openAssociatedDocument(current);
    if (this.panels.get(problem.directory) !== panel || this.disposed) { return; }
    await this.submitSolution(document, current);
  }

  private async openAssociatedDocument(problem: LocalProblem): Promise<vscode.TextDocument> {
    if (!problem.solutionFile) { throw new ArenaError("No solution file is associated with this problem workspace."); }
    const source = join(problem.directory, problem.solutionFile);
    const stat = await lstat(source).catch(() => undefined);
    if (!stat?.isFile() || stat.isSymbolicLink()) {
      throw new ArenaError("The associated solution file is missing or is not a regular file.");
    }
    // openTextDocument returns an existing dirty buffer if the solution is
    // already open, and does not change focus from the statement webview.
    return vscode.workspace.openTextDocument(vscode.Uri.file(source));
  }

  dispose(): void {
    this.disposed = true;
    for (const panel of this.panels.values()) { panel.dispose(); }
    this.panels.clear();
  }
}
