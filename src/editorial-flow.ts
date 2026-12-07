import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { ArenaClient, ArenaError } from "./api-client";
import { Credential, normalizeServer } from "./credentials";
import { isArenaProblemNumber, parseEditorialNumber } from "./editorial-model";
import { renderEditorialNotice, renderEditorialView } from "./editorial-view";
import { retryAfterMs } from "./verdict-poll";

interface Session {
  panel: vscode.WebviewPanel;
  credential: Credential;
  pending?: AbortController;
}

const sameCredential = (a: Credential, b: Credential): boolean =>
  a.server === b.server && a.token === b.token && a.expiresAt === b.expiresAt;

/** Private, in-memory editorial panels. Every explicit opening reauthorizes on Arena. */
export class Editorials implements vscode.Disposable {
  private readonly sessions = new Map<number, Session>();
  private readonly retryUntil = new Map<string, number>();
  private generation = 0;

  constructor(private readonly extensionUri: vscode.Uri,
              private readonly configured: () => string | undefined,
              private readonly readCredential: () => Promise<Credential | undefined>,
              private readonly now = Date.now) {}

  private async readCurrent(): Promise<Credential | undefined> {
    try { return await this.readCredential(); } catch { return undefined; }
  }

  private async valid(credential: Credential): Promise<boolean> {
    const current = await this.readCurrent();
    const server = this.configured();
    try {
      return !!current && !!server && normalizeServer(server) === credential.server && sameCredential(current, credential) &&
        (credential.expiresAt === null || credential.expiresAt > this.now());
    } catch { return false; }
  }

  async open(): Promise<void> {
    const generation = this.generation;
    const credential = await this.readCurrent();
    if (generation !== this.generation) { return; }
    if (!credential || !await this.valid(credential)) {
      if (generation === this.generation) { this.dispose(); this.warnCredential(); }
      return;
    }
    if (generation !== this.generation) { return; }
    const input = await vscode.window.showInputBox({ title: "NOCA Arena: Open Editorial",
      prompt: "Enter the problem's public Arena number.", ignoreFocusOut: true,
      validateInput: value => parseEditorialNumber(value) === undefined ? "Enter a positive Arena problem number." : undefined });
    if (input === undefined || generation !== this.generation) { return; }
    const number = parseEditorialNumber(input);
    if (number === undefined) { void vscode.window.showWarningMessage("NOCA Arena: Invalid problem number."); return; }
    await this.openReference(number, credential.server, credential);
  }

  private warnCredential(): void {
    void vscode.window.showWarningMessage("NOCA Arena: Configure a valid local Arena token for this problem's server.");
  }

  /** Context references may constrain the deployment and, for live views, credential. */
  async openReference(number: number, expectedServer: string, expected?: Credential): Promise<void> {
    if (!isArenaProblemNumber(number)) { return; }
    const generation = this.generation;
    const credential = await this.readCurrent();
    const valid = credential && await this.valid(credential);
    if (generation !== this.generation) { return; }
    if (!credential || !valid) { this.dispose(); this.warnCredential(); return; }
    // If an external credential mutation was observed before its event arrives,
    // never leave other personalized editorial panels visible under the old key.
    if ([...this.sessions.values()].some(session => !sameCredential(session.credential, credential))) { this.dispose(); }
    if (expected && !sameCredential(expected, credential)) { this.warnCredential(); return; }
    // A local workspace association is not an address from which we may send a token.
    if (expectedServer !== credential.server) { this.warnCredential(); return; }
    const existing = this.sessions.get(number);
    if (existing) {
      const pending = this.refresh(number, existing); // clear old content before revealing
      existing.panel.reveal();
      await pending;
      return;
    }
    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    const panel = vscode.window.createWebviewPanel("nocaArena.editorial", `Editorial · NOCA #${number}`,
      vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [media] });
    const session: Session = { panel, credential };
    this.sessions.set(number, session);
    panel.onDidDispose(() => {
      session.pending?.abort();
      if (this.sessions.get(number) === session) { this.sessions.delete(number); }
    });
    await this.refresh(number, session);
  }

  private retryNotice(deadline: number): string {
    const seconds = Math.max(1, Math.ceil((deadline - this.now()) / 1000));
    return `Please wait at least ${seconds} second${seconds === 1 ? "" : "s"} before trying again.`;
  }

  private async refresh(number: number, session: Session): Promise<void> {
    const active = () => this.sessions.get(number) === session;
    if (!active() || session.pending) { return; }
    const controller = new AbortController();
    session.pending = controller;
    // Clear private content and even its title before a fresh authorization decision.
    session.panel.title = `Editorial · NOCA #${number}`;
    session.panel.webview.html = renderEditorialNotice(number, "Checking editorial availability with Arena…");
    const credential = session.credential;
    try {
      const valid = await this.valid(credential);
      if (!active()) { return; }
      if (!valid) { this.dispose(); return; }
      const deadline = this.retryUntil.get(credential.server) ?? 0;
      if (deadline > this.now()) { session.panel.webview.html = renderEditorialNotice(number, this.retryNotice(deadline)); return; }
      this.retryUntil.delete(credential.server);
      const client = new ArenaClient(credential.server, async () =>
        active() && await this.valid(credential) && active() ? credential : undefined);
      const editorial = await client.getProblemEditorial(number, controller.signal);
      if (!active()) { return; }
      const stillValid = await this.valid(credential);
      if (!active()) { return; }
      if (!stillValid) { this.dispose(); return; }
      const media = vscode.Uri.joinPath(this.extensionUri, "media");
      const title = Array.from(editorial.title);
      const tabTitle = title.length > 120 ? title.slice(0, 119).join("") + "…" : editorial.title;
      session.panel.title = `Editorial · NOCA #${number} — ${tabTitle}`;
      session.panel.webview.html = renderEditorialView(editorial, { cspSource: session.panel.webview.cspSource,
        nonce: randomUUID(), uri: name => session.panel.webview.asWebviewUri(vscode.Uri.joinPath(media, ...name.split("/"))).toString() });
    } catch (error) {
      let message = error instanceof ArenaError ? error.message : "Could not open the Arena editorial.";
      if (error instanceof ArenaError) {
        if (error.status === 403) { message += " Editorials require editorials:read."; }
        if (error.status === 429 || error.status === 503) {
          const now = this.now();
          const deadline = now + Math.min(60 * 60_000, Math.max(5000, retryAfterMs(error.retryAfter, now)));
          const retry = Math.max(deadline, this.retryUntil.get(credential.server) ?? 0);
          this.retryUntil.set(credential.server, retry);
          message += " " + this.retryNotice(retry);
        }
      }
      if (!active()) { return; }
      const valid = await this.valid(credential).catch(() => false);
      if (!active()) { return; }
      if (!valid) { this.dispose(); return; }
      session.panel.webview.html = renderEditorialNotice(number, message + " Use Open Editorial to try again.");
    } finally { session.pending = undefined; }
  }

  dispose(): void {
    ++this.generation;
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    for (const session of sessions) { session.pending?.abort(); session.panel.dispose(); }
  }
}
