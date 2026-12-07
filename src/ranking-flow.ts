import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { ArenaClient, ArenaError } from "./api-client";
import { Credential, normalizeServer } from "./credentials";
import { safeProfileUrl } from "./ranking-model";
import { RankingViewState, renderRanking } from "./ranking-view";
import { retryAfterMs } from "./verdict-poll";

type Session = {
  panel: vscode.WebviewPanel;
  credential: Credential;
  viewId: string;
  links: string[];
  pending?: AbortController;
};

/** Independent, explicitly refreshed ranking panel; no persistence of ranking data. */
export class Rankings implements vscode.Disposable {
  private session?: Session;
  private generation = 0;
  // Keep the cooldown even if the tab is closed/reopened; Arena limits reads across tokens.
  private readonly retryUntil = new Map<string, number>();

  constructor(private readonly configuredServer: () => string | undefined,
              private readonly readCredential: () => Promise<Credential | undefined>,
              private readonly now = Date.now) {}

  private async valid(credential: Credential): Promise<boolean> {
    const current = await this.readCredential();
    const configured = this.configuredServer();
    try {
      return !!current && !!configured && normalizeServer(configured) === credential.server &&
        current.server === credential.server && current.token === credential.token && current.expiresAt === credential.expiresAt &&
        (current.expiresAt === null || current.expiresAt > this.now());
    } catch { return false; }
  }

  async open(): Promise<void> {
    const generation = this.generation;
    const credential = await this.readCredential();
    const valid = credential && await this.valid(credential);
    if (generation !== this.generation) { return; }
    if (!credential || !valid) {
      this.dispose();
      void vscode.window.showWarningMessage("NOCA Arena: Configure a valid local Arena token for this server.");
      return;
    }
    const current = this.session;
    if (current && current.credential.server === credential.server && current.credential.token === credential.token &&
        current.credential.expiresAt === credential.expiresAt) {
      current.panel.reveal();
      await this.refresh(current);
      return;
    }
    this.dispose();
    const panel = vscode.window.createWebviewPanel("nocaArena.ranking", "NOCA Arena: My Ranking",
      vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true });
    const session: Session = { panel, credential, viewId: "", links: [] };
    this.session = session;
    const listener = panel.webview.onDidReceiveMessage(message => {
      void this.handle(session, message).catch(() => {
        if (this.session === session) { this.dispose(); }
      });
    });
    panel.onDidDispose(() => {
      listener.dispose();
      session.pending?.abort();
      session.links = [];
      if (this.session === session) { this.session = undefined; ++this.generation; }
    });
    await this.refresh(session);
  }

  private show(session: Session, state: RankingViewState): void {
    if (this.session !== session) { return; }
    session.viewId = randomUUID();
    const { html, links } = renderRanking(session.viewId, state);
    session.links = links;
    session.panel.webview.html = html;
  }

  private async handle(session: Session, message: unknown): Promise<void> {
    if (this.session !== session || !message || typeof message !== "object") { return; }
    const m = message as Record<string, unknown>;
    if (m.viewId !== session.viewId) { return; }
    if (m.type === "refresh") { await this.refresh(session); return; }
    if (m.type !== "openProfile" || typeof m.index !== "number" || !Number.isSafeInteger(m.index) || m.index < 0) { return; }
    const valid = await this.valid(session.credential);
    if (this.session !== session || m.viewId !== session.viewId) { return; }
    if (!valid) { this.dispose(); return; }
    const url = safeProfileUrl(session.links[m.index], session.credential.server);
    if (url) { await vscode.env.openExternal(vscode.Uri.parse(url)); }
  }

  private cooldownNotice(deadline: number): string {
    const seconds = Math.max(1, Math.ceil((deadline - this.now()) / 1000));
    return Number.isSafeInteger(seconds)
      ? `Please wait at least ${seconds} second${seconds === 1 ? "" : "s"} before refreshing.`
      : "Please wait before refreshing; Arena requested a long retry delay.";
  }

  private async refresh(session: Session): Promise<void> {
    if (this.session !== session || session.pending) { return; }
    const controller = new AbortController();
    session.pending = controller;
    try {
      const valid = await this.valid(session.credential);
      if (this.session !== session) { return; }
      if (!valid) { this.dispose(); return; }
      const { server } = session.credential;
      const deadline = this.retryUntil.get(server) ?? 0;
      if (deadline > this.now()) {
        this.show(session, { notice: this.cooldownNotice(deadline) });
        return;
      }
      this.retryUntil.delete(server);
      this.show(session, { notice: "Loading your ranking from Arena…", loading: true });
      const client = new ArenaClient(server, async () =>
        await this.valid(session.credential) && this.session === session ? session.credential : undefined);
      const ranking = await client.getMyRanking(controller.signal);
      const stillValid = await this.valid(session.credential);
      if (this.session !== session) { return; }
      if (!stillValid) { this.dispose(); return; }
      this.show(session, { ranking });
    } catch (error) {
      const now = this.now();
      let notice = error instanceof ArenaError ? error.message : "Could not load your Arena ranking.";
      if (error instanceof ArenaError) {
        if (error.status === 403) { notice += " Ranking requires ranking:read; profile:read is not required."; }
        if (error.status === 404) { notice += " The ranking API may not be implemented on this server."; }
        if (error.status === 429 || error.status === 503) {
          const deadline = now + Math.max(5000, retryAfterMs(error.retryAfter, now));
          const server = session.credential.server;
          this.retryUntil.set(server, Math.max(deadline, this.retryUntil.get(server) ?? 0));
          notice += " " + this.cooldownNotice(deadline);
        }
      }
      if (this.session !== session) { return; }
      if (!await this.valid(session.credential).catch(() => false)) { if (this.session === session) { this.dispose(); } return; }
      this.show(session, { notice });
    } finally { session.pending = undefined; }
  }

  dispose(): void {
    ++this.generation;
    const session = this.session;
    this.session = undefined;
    if (session) {
      session.pending?.abort();
      session.links = [];
      session.panel.dispose();
    }
  }
}
