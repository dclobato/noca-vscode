import * as vscode from "vscode";
import { ArenaClient, ArenaError } from "./api-client";
import { readProblemPackage } from "./problem-package";
import { renderStatementView } from "./statement-view";
import { prepareWorkspace } from "./workspace-flow";
import { arenaErrorMessage } from "./retry-notice";

function inertPage(title: string, message: string): string {
  const escape = (text: string) => text.replace(/[&<>"]/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  })[c]!);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>body{padding:28px;font-family:var(--vscode-font-family);color:var(--vscode-foreground)}</style></head>
<body><h1>${escape(title)}</h1><p>${escape(message)}</p></body></html>`;
}

/** Keeps downloaded statements in memory only for the local credential's lifetime. */
export class ProblemStatements implements vscode.Disposable {
  private readonly panels = new Map<number, vscode.WebviewPanel>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  async open(arenaNumber: number, server: string, client: ArenaClient, valid: () => Promise<boolean>,
             openEditorial?: () => Promise<void>): Promise<void> {
    const existing = this.panels.get(arenaNumber);
    if (existing) { existing.reveal(); return; }
    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    const panel = vscode.window.createWebviewPanel("nocaArena.statement", `NOCA #${arenaNumber}`,
      vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [media] });
    this.panels.set(arenaNumber, panel);
    let busy = false;
    let ready = false;
    let openingEditorial = false;
    const active = async () => this.panels.get(arenaNumber) === panel && await valid();
    const updateStatus = (message: string, done = false) => {
      if (this.panels.get(arenaNumber) === panel) {
        void panel.webview.postMessage({ type: "workspaceStatus", message, done });
      }
    };
    const listener = panel.webview.onDidReceiveMessage((message: unknown) => {
      if (!ready || !message || typeof message !== "object") { return; }
      const type = (message as Record<string, unknown>).type;
      if (type === "openEditorial" && openEditorial) {
        if (openingEditorial) { return; }
        openingEditorial = true;
        void (async () => { if (await active() && this.panels.get(arenaNumber) === panel) { await openEditorial(); } })()
          .catch(() => { if (this.panels.get(arenaNumber) === panel) { void vscode.window.showWarningMessage("Could not open the Arena editorial."); } })
          .finally(() => { openingEditorial = false; });
        return;
      }
      if (busy || type !== "prepareWorkspace") { return; }
      busy = true;
      void prepareWorkspace(arenaNumber, server, client, active, panel, updateStatus)
        .catch(error => updateStatus(arenaErrorMessage(error, "Could not prepare the Arena workspace.")))
        .finally(() => { busy = false; updateStatus("", true); });
    });
    panel.onDidDispose(() => {
      listener.dispose();
      if (this.panels.get(arenaNumber) === panel) { this.panels.delete(arenaNumber); }
    });
    panel.webview.html = inertPage(`Problem #${arenaNumber}`, "Downloading the competitor package…");
    try {
      const archive = await client.getProblemPackage(arenaNumber);
      if (this.panels.get(arenaNumber) !== panel) { return; }
      if (!await valid()) { panel.dispose(); return; }
      const pkg = await readProblemPackage(archive, arenaNumber);
      if (this.panels.get(arenaNumber) !== panel) { return; }
      if (!await valid()) { panel.dispose(); return; }
      if (this.panels.get(arenaNumber) !== panel) { return; }
      panel.title = `NOCA #${arenaNumber} — ${pkg.context.title}`;
      ready = true;
      panel.webview.html = renderStatementView(pkg, {
        cspSource: panel.webview.cspSource,
        nonce: crypto.randomUUID(),
        uri: name => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, ...name.split("/"))).toString()
      }, false, false, !!openEditorial);
    } catch (error) {
      if (this.panels.get(arenaNumber) !== panel) { return; }
      const message = arenaErrorMessage(error, "Could not open the competitor package.");
      panel.webview.html = inertPage(`Problem #${arenaNumber}`,
        message + (error instanceof ArenaError && error.status === 403 ? " Problem packages require problems:package." : "") +
        " Close this tab and retry, or use the catalogue's browser link.");
    }
  }

  dispose(): void {
    for (const panel of this.panels.values()) { panel.dispose(); }
    this.panels.clear();
  }
}
