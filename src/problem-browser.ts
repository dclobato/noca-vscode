import * as vscode from "vscode";
import { ArenaClient, ArenaError } from "./api-client";
import { Credential, normalizeServer } from "./credentials";
import { parseProblemQuery } from "./problem-query";
import { renderProblemBrowser } from "./problem-browser-view";
import { ProblemStatements } from "./problem-statement";
import { isArenaProblemNumber } from "./editorial-model";
import { arenaErrorMessage } from "./retry-notice";

export class ProblemBrowser implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private generation = 0;
  private lifecycle = 0;
  private editorialNumbers = new Set<number>();

  constructor(private readonly configuredServer: () => string | undefined,
              private readonly readCredential: () => Promise<Credential | undefined>,
              private readonly statements: ProblemStatements,
              private readonly openEditorial?: (number: number, credential: Credential) => Promise<void>) {}

  async open(): Promise<void> {
    const configured = this.configuredServer();
    const credential = await this.readCredential();
    if (!configured || !credential || !await this.sameCredential(credential)) {
      this.dispose();
      void vscode.window.showWarningMessage("NOCA Arena: Configure a valid local Arena token for this server.");
      return;
    }
    if (this.panel) { this.panel.reveal(); return; }
    const panel = vscode.window.createWebviewPanel("nocaArena.problems", "NOCA Arena: Problems",
      vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true });
    this.panel = panel;
    this.editorialNumbers.clear();
    const client = new ArenaClient(credential.server, async () =>
      await this.sameCredential(credential) ? credential : undefined);
    const subscription = panel.webview.onDidReceiveMessage((message: unknown) => {
      void this.handleMessage(panel, client, credential, message);
    });
    panel.onDidDispose(() => {
      subscription.dispose();
      if (this.panel === panel) { this.panel = undefined; this.editorialNumbers.clear(); ++this.generation; }
    });
    panel.webview.html = renderProblemBrowser(crypto.randomUUID());
  }

  private async sameCredential(credential: Credential): Promise<boolean> {
    const current = await this.readCredential();
    const configured = this.configuredServer();
    if (!current || !configured) { return false; }
    try {
      return current.token === credential.token && current.server === credential.server &&
        (credential.expiresAt === null || credential.expiresAt > Date.now()) &&
        current.expiresAt === credential.expiresAt && normalizeServer(configured) === credential.server;
    } catch { return false; }
  }

  /** Open the package directly from a validated Arena reference (e.g. a badge). */
  async openProblem(arenaNumber: number, credential: Credential): Promise<void> {
    if (!Number.isSafeInteger(arenaNumber) || arenaNumber <= 0) { return; }
    const lifecycle = this.lifecycle;
    const valid = async () => lifecycle === this.lifecycle && await this.sameCredential(credential) && lifecycle === this.lifecycle;
    if (!await valid()) { return; }
    const client = new ArenaClient(credential.server, async () => await valid() ? credential : undefined);
    const editorial = this.openEditorial;
    await this.statements.open(arenaNumber, credential.server, client, valid,
      editorial ? () => editorial(arenaNumber, credential) : undefined);
  }

  private async handleMessage(panel: vscode.WebviewPanel, client: ArenaClient, credential: Credential,
                              message: unknown): Promise<void> {
    if (this.panel !== panel || !message || typeof message !== "object") { return; }
    const m = message as Record<string, unknown>;
    if (m.type === "openEditorial") {
      const number = m.arena_number;
      if (!this.openEditorial || !isArenaProblemNumber(number) || !this.editorialNumbers.has(number)) { return; }
      try {
        const valid = await this.sameCredential(credential);
        if (this.panel !== panel || !this.editorialNumbers.has(number)) { return; }
        if (!valid) { this.dispose(); return; }
        await this.openEditorial(number, credential);
      } catch {
        if (this.panel === panel) { void vscode.window.showWarningMessage("Could not open the Arena editorial."); }
      }
      return;
    }
    const request = ++this.generation;
    try {
      const valid = await this.sameCredential(credential);
      if (this.panel !== panel || request !== this.generation) { return; }
      if (!valid) { this.dispose(); return; }
      if (m.type === "openProblem" || m.type === "openProblemInBrowser") {
        if (typeof m.arena_number === "number" && Number.isSafeInteger(m.arena_number) && m.arena_number > 0) {
          if (m.type === "openProblem") {
            await this.openProblem(m.arena_number, credential);
          } else {
            await vscode.env.openExternal(vscode.Uri.parse(credential.server + "/problems/" + m.arena_number));
          }
        }
        return;
      }
      if (m.type !== "search" || typeof m.requestId !== "number" || !Number.isSafeInteger(m.requestId)) { return; }
      const query = parseProblemQuery(m.query);
      if (!query) { throw new ArenaError("Invalid problem search filters."); }
      this.editorialNumbers.clear();
      const page = await client.listProblems(query);
      const stillValid = await this.sameCredential(credential);
      if (this.panel !== panel || request !== this.generation) { return; }
      if (!stillValid) { this.dispose(); return; }
      this.editorialNumbers = new Set(page.items.map(problem => problem.arena_number));
      await panel.webview.postMessage({ type: "page", data: page, requestId: m.requestId });
    } catch (error) {
      if (this.panel === panel && request === this.generation) {
        const message = arenaErrorMessage(error, "Could not load Arena problems.");
        const retryLater = error instanceof ArenaError && (error.status === 429 || error.status === 503);
        await panel.webview.postMessage({ type: "error", message, retryLater, requestId: m.requestId });
      }
    }
  }

  dispose(): void {
    ++this.generation;
    ++this.lifecycle;
    const panel = this.panel;
    this.panel = undefined;
    this.editorialNumbers.clear();
    panel?.dispose();
    this.statements.dispose();
  }
}
