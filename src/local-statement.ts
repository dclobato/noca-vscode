import * as vscode from "vscode";
import { dirname } from "node:path";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { LocalProblem, readLocalAssociation, readLocalStatement } from "./local-problem";
import { renderStatementView } from "./statement-view";

export class LocalStatements implements vscode.Disposable {
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private disposed = false;
  private readonly pending = new Set<string>();

  constructor(private readonly extensionUri: vscode.Uri) {}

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
      panel.onDidDispose(() => {
        if (this.panels.get(problem.directory) === panel) { this.panels.delete(problem.directory); }
      });
      panel.webview.html = renderStatementView(preview, {
        cspSource: panel.webview.cspSource, nonce: crypto.randomUUID(),
        uri: name => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, ...name.split("/"))).toString()
      }, true);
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

  dispose(): void {
    this.disposed = true;
    for (const panel of this.panels.values()) { panel.dispose(); }
    this.panels.clear();
  }
}
