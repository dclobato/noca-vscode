import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { ArenaClient, ArenaError } from "./api-client";
import { Credential, normalizeServer } from "./credentials";
import { loadBadgeImages } from "./badge-images";
import { BadgeReference, BadgeViewState, renderBadges } from "./badge-view";
import { retryAfterMs } from "./verdict-poll";

export interface BadgeActions {
  openProblem: (arenaNumber: number, credential: Credential) => Promise<void>;
  openVerdict: (submissionId: string, credential: Credential) => Promise<void>;
  retrieveSource: (submissionId: string, credential: Credential) => Promise<void>;
}

type Session = {
  panel: vscode.WebviewPanel;
  credential: Credential;
  viewId: string;
  references: BadgeReference[];
  actionsInProgress: Set<string>;
  pending?: AbortController;
};

/** Credential-scoped, explicitly refreshed earned badges; no persistent state. */
export class Badges implements vscode.Disposable {
  private session?: Session;
  private generation = 0;
  // Arena shares the user read budget across tokens. Without profile
  // permission we cannot distinguish a new token for the same user.
  private readonly retryUntil = new Map<string, number>();

  constructor(private readonly configuredServer: () => string | undefined,
              private readonly readCredential: () => Promise<Credential | undefined>,
              private readonly actions: BadgeActions,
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
    const panel = vscode.window.createWebviewPanel("nocaArena.badges", "NOCA Arena: My Badges",
      vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [] });
    const session: Session = { panel, credential, viewId: "", references: [], actionsInProgress: new Set() };
    this.session = session;
    const listener = panel.webview.onDidReceiveMessage(message => {
      void this.handle(session, message).catch(() => {
        if (this.session === session) { void vscode.window.showWarningMessage("NOCA Arena: Could not complete the badge action."); }
      });
    });
    panel.onDidDispose(() => {
      listener.dispose();
      session.pending?.abort();
      session.references = [];
      session.actionsInProgress.clear();
      if (this.session === session) { this.session = undefined; ++this.generation; }
    });
    await this.refresh(session);
  }

  private show(session: Session, state: BadgeViewState): void {
    if (this.session !== session) { return; }
    session.viewId = randomUUID();
    const { html, references } = renderBadges(session.viewId, state);
    session.references = references;
    session.panel.webview.html = html;
  }

  private async handle(session: Session, message: unknown): Promise<void> {
    if (this.session !== session || !message || typeof message !== "object") { return; }
    const m = message as Record<string, unknown>;
    if (m.viewId !== session.viewId) { return; }
    if (m.type === "refresh") { await this.refresh(session); return; }
    if ((m.type !== "openProblem" && m.type !== "openVerdict" && m.type !== "retrieveSource") ||
        typeof m.index !== "number" || !Number.isSafeInteger(m.index) || m.index < 0 || session.pending) { return; }
    const valid = await this.valid(session.credential);
    if (this.session !== session || m.viewId !== session.viewId || session.pending) { return; }
    if (!valid) { this.dispose(); return; }
    const reference = session.references[m.index];
    if (!reference) { return; }
    const id = m.type === "openProblem" ? reference.arena_number : reference.submission_id;
    if (id === null) { return; }
    // Use the validated reference, not its index: refresh may reorder badges.
    const key = m.type + ":" + String(id);
    if (session.actionsInProgress.has(key)) {
      void vscode.window.showWarningMessage("NOCA Arena: This badge action is already in progress.");
      return;
    }
    session.actionsInProgress.add(key);
    try {
      if (m.type === "openProblem" && reference.arena_number !== null) {
        await this.actions.openProblem(reference.arena_number, session.credential);
      } else if (m.type === "openVerdict" && reference.submission_id !== null) {
        await this.actions.openVerdict(reference.submission_id, session.credential);
      } else if (m.type === "retrieveSource" && reference.submission_id !== null) {
        await this.actions.retrieveSource(reference.submission_id, session.credential);
      }
    } finally { session.actionsInProgress.delete(key); }
  }

  private cooldownNotice(deadline: number): string {
    const seconds = Math.max(1, Math.ceil((deadline - this.now()) / 1000));
    return Number.isSafeInteger(seconds) ? `Please wait at least ${seconds} second${seconds === 1 ? "" : "s"} before refreshing.` :
      "Please wait before refreshing; Arena requested a long retry delay.";
  }

  private async refresh(session: Session): Promise<void> {
    if (this.session !== session || session.pending) { return; }
    const controller = new AbortController();
    session.pending = controller;
    // Invalidate actions and prior personalized data immediately on refresh.
    this.show(session, { notice: "Loading your achievements from Arena…", loading: true });
    try {
      const valid = await this.valid(session.credential);
      if (this.session !== session) { return; }
      if (!valid) { this.dispose(); return; }
      const { server } = session.credential;
      const deadline = this.retryUntil.get(server) ?? 0;
      if (deadline > this.now()) { this.show(session, { notice: this.cooldownNotice(deadline) }); return; }
      this.retryUntil.delete(server);
      const client = new ArenaClient(server, async () =>
        await this.valid(session.credential) && this.session === session ? session.credential : undefined);
      const badges = await client.getMyBadges(controller.signal);
      if (this.session !== session) { return; }
      const validAfterList = await this.valid(session.credential);
      if (this.session !== session) { return; }
      if (!validAfterList) { this.dispose(); return; }
      const images = await loadBadgeImages(badges.items.map(item => item.image_url), server, controller.signal);
      if (this.session !== session) { return; }
      const validAfterImages = await this.valid(session.credential);
      if (this.session !== session) { return; }
      if (!validAfterImages) { this.dispose(); return; }
      this.show(session, { badges, images });
    } catch (error) {
      let notice = error instanceof ArenaError ? error.message : "Could not load your Arena achievements.";
      if (error instanceof ArenaError) {
        if (error.status === 403) { notice += " Achievements require badges:read; profile:read and ranking:read are not required."; }
        if (error.status === 404) { notice += " The badges API may not be implemented on this server."; }
        if (error.status === 429 || error.status === 503) {
          const now = this.now();
          const delay = Math.min(60 * 60_000, Math.max(5000, retryAfterMs(error.retryAfter, now)));
          const deadline = now + delay;
          const server = session.credential.server;
          this.retryUntil.set(server, Math.max(deadline, this.retryUntil.get(server) ?? 0));
          notice += " " + this.cooldownNotice(deadline);
        }
      }
      if (this.session !== session) { return; }
      const valid = await this.valid(session.credential).catch(() => false);
      if (this.session !== session) { return; }
      if (!valid) { this.dispose(); return; }
      this.show(session, { notice });
    } finally { session.pending = undefined; }
  }

  dispose(): void {
    ++this.generation;
    const session = this.session;
    this.session = undefined;
    if (session) {
      session.pending?.abort();
      session.references = [];
      session.actionsInProgress.clear();
      session.panel.dispose();
    }
  }
}
