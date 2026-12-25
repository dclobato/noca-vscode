import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { ArenaClient, ArenaError } from "./api-client";
import { Credential, normalizeServer } from "./credentials";
import { Submission, SubmissionDetails } from "./api-contract";
import { isUuid, resultLabel } from "./verdict-model";
import { pollVerdict } from "./verdict-poll";
import { secondsLabel } from "./retry-notice";
import { renderVerdict } from "./verdict-view";
import { saveSubmissionArchive, SavedSubmissionSummary } from "./submission-archive";
import { findArchivedWorkspace, isOpenArchiveWorkspace, openWorkspaceArchive, savedWorkspaceSubmissions } from "./workspace-archive";

const COPY = "Copy submission ID";
const OPEN = "Open in Arena";
const DETAILS = "Show details";
const SAVED = "Open saved result";
const SOURCE = "Retrieve submission source";

function localTimestamp(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

type SubmissionItem = vscode.QuickPickItem & { record: SavedSubmissionSummary };
function submissionItem(record: SavedSubmissionSummary): SubmissionItem {
  const submission = record.submission;
  return {
    label: `${localTimestamp(submission.submitted_at)} — ${submission.submission_id}`,
    description: `#${submission.arena_number} · ${record.held ? "HELD" : submission.verdict ?? submission.status} · ${submission.language_id}`,
    detail: `${record.workspace} · ${record.server}`,
    record
  };
}

export class Verdicts implements vscode.Disposable {
  private readonly active = new Map<string, AbortController>();
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private readonly sourceActions = new Map<string, { handle: string; credential: Credential }>();
  private readonly savedPanels = new Map<string, vscode.WebviewPanel>();
  private readonly latestRun = new Map<string, AbortController>();
  private readonly lastJudgment = new Map<string, string>();
  private generation = 0;
  private disposed = false;
  constructor(private readonly configured: () => string | undefined,
    private readonly readCredential: () => Promise<Credential | undefined>,
    private readonly retrieveSource?: (id: string, credential: Credential) => Promise<void>) {}

  /** Only a currently displayed live panel can supply a contextual action. */
  async sourceFromPanel(handle: unknown): Promise<void> {
    if (typeof handle !== "string" || !this.retrieveSource) { return; }
    for (const [id, action] of this.sourceActions) {
      if (action.handle !== handle) { continue; }
      if (await this.same(action.credential) && this.sourceActions.get(id) === action) {
        await this.retrieveSource(id, action.credential);
      }
      return;
    }
  }

  private async same(expected: Credential): Promise<boolean> {
    if (this.disposed || (expected.expiresAt !== null && expected.expiresAt <= Date.now())) { return false; }
    const current = await this.readCredential();
    const server = this.configured();
    try {
      return !!current && !!server && normalizeServer(server) === expected.server &&
        current.server === expected.server && current.token === expected.token && current.expiresAt === expected.expiresAt;
    } catch { return false; }
  }

  private async input(title: string): Promise<string | undefined> {
    const answer = await vscode.window.showInputBox({ title, prompt: "Enter the submission UUID returned by Arena.",
      ignoreFocusOut: true, validateInput: v => isUuid(v.trim()) ? undefined : "Enter a submission UUID." });
    return answer !== undefined && isUuid(answer.trim()) ? answer.trim().toLowerCase() : undefined;
  }

  async lookup(): Promise<void> {
    const id = await this.input("NOCA Arena: Look up submission");
    if (!id) { return; }
    const credential = await this.readCredential();
    if (!credential || !await this.same(credential)) {
      void vscode.window.showWarningMessage("Configure a valid local Arena token first.");
      return;
    }
    await this.lookupReference(id, credential);
  }

  /** Shared UUID lookup for other authenticated Arena views. */
  async lookupReference(id: string, credential: Credential): Promise<void> {
    if (!isUuid(id) || !await this.same(credential)) { return; }
    await this.track(id, credential, true, await findArchivedWorkspace(credential.server, id));
  }

  async openSaved(): Promise<void> {
    if (this.disposed) { return; }
    const records = await savedWorkspaceSubmissions();
    if (this.disposed) { return; }
    if (!records.length) {
      void vscode.window.showInformationMessage("NOCA Arena: No saved submissions in the trusted local workspace.");
      return;
    }
    const selection = await vscode.window.showQuickPick(records.map(submissionItem), {
      title: "NOCA Arena: Saved Submissions", placeHolder: "Select a saved submission (newest first, local time)",
      matchOnDescription: true, matchOnDetail: true });
    if (selection && !this.disposed) {
      await this.showSaved(selection.record.workspace, selection.record.submission.submission_id);
    }
  }

  private async showSaved(workspace: string, id: string): Promise<void> {
    try {
      const archive = await openWorkspaceArchive(workspace, id);
      if (this.disposed) { return; }
      if (!archive) {
        void vscode.window.showWarningMessage("NOCA Arena: The saved submission is no longer available in this workspace.");
        return;
      }
      const result = archive.result ?? archive.submission;
      const title = `Saved #${result.arena_number}: ${archive.result?.held ? "HELD" : result.verdict ?? result.status}`;
      const key = JSON.stringify([workspace, id]);
      let panel = this.savedPanels.get(key);
      if (!panel) {
        panel = vscode.window.createWebviewPanel("nocaArena.savedVerdict", title,
          vscode.ViewColumn.Active, { enableScripts: false, localResourceRoots: [] });
        const created = panel;
        this.savedPanels.set(key, panel);
        panel.onDidDispose(() => { if (this.savedPanels.get(key) === created) { this.savedPanels.delete(key); } });
      }
      panel.title = title;
      panel.webview.html = renderVerdict(result, false, archive);
      panel.reveal();
    } catch {
      if (!this.disposed) { void vscode.window.showWarningMessage("NOCA Arena: Could not read the saved submission result."); }
    }
  }

  async open(): Promise<void> {
    const id = await this.input("NOCA Arena: Open submission in browser");
    const server = this.configured();
    if (!id) { return; }
    if (!server) { void vscode.window.showWarningMessage("Configure an Arena server first."); return; }
    await this.openPage(normalizeServer(server), id);
  }

  private async openPage(server: string, id: string): Promise<void> {
    await vscode.env.openExternal(vscode.Uri.parse(normalizeServer(server) + "/submissions/" + id));
  }

  private show(result: SubmissionDetails, rejudged: boolean, credential: Credential): void {
    const id = result.submission_id.toLowerCase();
    let panel = this.panels.get(id);
    if (!panel) {
      panel = vscode.window.createWebviewPanel("nocaArena.verdict", `Arena #${result.arena_number}: ${result.held ? "HELD" : result.verdict ?? result.status}`,
        { viewColumn: vscode.ViewColumn.Active, preserveFocus: true }, { enableScripts: false, localResourceRoots: [],
          enableCommandUris: this.retrieveSource ? ["nocaArena.retrieveSourceFromVerdict"] : false });
      const created = panel;
      this.panels.set(id, panel);
      panel.onDidDispose(() => {
        if (this.panels.get(id) === created) { this.panels.delete(id); this.sourceActions.delete(id); }
      });
    }
    panel.title = `Arena #${result.arena_number}: ${result.held ? "HELD" : result.verdict ?? result.status}`;
    const previous = this.sourceActions.get(id);
    const action = this.retrieveSource ? (previous &&
      previous.credential.server === credential.server && previous.credential.token === credential.token &&
      previous.credential.expiresAt === credential.expiresAt ? previous : { handle: randomUUID(), credential }) : undefined;
    if (action) { this.sourceActions.set(id, action); }
    panel.webview.html = renderVerdict(result, rejudged, undefined, action?.handle);
    panel.reveal(undefined, true);
  }

  async track(submissionId: string, credential: Credential, immediate = false,
    workspaceDirectory?: string, receipt?: Submission): Promise<void> {
    const id = submissionId.toLowerCase();
    const generation = this.generation;
    if (!isUuid(id) || !await this.same(credential) || generation !== this.generation || this.active.has(id)) { return; }
    const controller = new AbortController();
    this.active.set(id, controller);
    this.latestRun.set(id, controller);
    const expiry = credential.expiresAt === null ? undefined :
      setTimeout(() => controller.abort(), Math.max(0, credential.expiresAt - Date.now()));
    let latest: SubmissionDetails | undefined;
    let rejudged = false;
    const current = () => generation === this.generation && !this.disposed;
    const valid = async () => current() && await this.same(credential) && current();
    let message: string;
    let archivePath: string | undefined;
    let archiveWarning = false;
    const canWrite = async () => !!workspaceDirectory && await valid() && await isOpenArchiveWorkspace(workspaceDirectory) && await valid();
    const save = async (result: Submission | SubmissionDetails) => {
      if (!workspaceDirectory) { return; }
      try {
        archivePath = await saveSubmissionArchive(workspaceDirectory, credential.server, result, canWrite);
      } catch {
        if (!archiveWarning && await valid()) {
          archiveWarning = true;
          void vscode.window.showWarningMessage("NOCA Arena: Could not save the submission result in its original workspace. The submission itself is not affected.");
        }
      }
    };
    try {
      if (receipt) { await save(receipt); }
      if (!await valid()) { return; }
      const outcome = await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification, title: `NOCA Arena: Submission ${id}`, cancellable: true
      }, async (progress, token) => {
        const cancellation = token.onCancellationRequested(() => controller.abort());
        if (token.isCancellationRequested) { controller.abort(); }
        try {
          return await pollVerdict({
            fetch: signal => new ArenaClient(credential.server, async () => await valid() ? credential : undefined).getSubmission(id, signal),
            valid, signal: controller.signal, immediate,
            onResult: (result, replaced) => {
              const prior = this.lastJudgment.get(id);
              const newJudgment = replaced || (prior !== undefined && result.judgment_id !== null && prior !== result.judgment_id);
              if (result.judgment_id !== null) { this.lastJudgment.set(id, result.judgment_id); }
              latest = result;
              rejudged ||= newJudgment;
              progress.report({ message: (newJudgment ? "New judgment: " : "") + resultLabel(result) });
              if (this.panels.has(id)) { this.show(result, rejudged, credential); }
            },
            onRetry: (status, delayMs) => progress.report({ message: (status === 429 ? "Rate limited" : "Arena temporarily unavailable") +
              ` — waiting at least ${secondsLabel(delayMs)} before next check` })
          });
        } finally { cancellation.dispose(); }
      });
      if (!await valid() || this.latestRun.get(id) !== controller) { return; }
      if ((outcome === "complete" || outcome === "held") && latest) {
        this.show(latest, rejudged, credential);
        message = `Arena submission #${latest.arena_number}: ${resultLabel(latest)}.`;
        if (outcome === "held") { message += " Automatic tracking stopped. Look up its UUID after repair."; }
      } else {
        message = outcome === "timeout" ? "Verdict tracking timed out." : "Local verdict tracking stopped.";
        message += " Your submission was not cancelled on Arena. Look up its UUID to check again.";
      }
    } catch (error) {
      if (!await valid()) { return; }
      message = (error instanceof ArenaError ? error.message : "Could not check the submission.") +
        (error instanceof ArenaError && error.status === 403 ? " Verdict lookup requires submissions:verdict." : "") +
        " Your submission was not cancelled. Look up its UUID to check again.";
    } finally {
      try {
        if (latest && await valid()) { await save(latest); }
      } finally {
        clearTimeout(expiry);
        if (this.active.get(id) === controller) { this.active.delete(id); }
      }
    }
    if (!await valid()) { return; }
    const detail = latest;
    const actions = detail ? [DETAILS, COPY, OPEN] : [COPY, OPEN];
    if (detail && this.retrieveSource) { actions.push(SOURCE); }
    if (archivePath && !archiveWarning) { message += " Submission record saved in the workspace."; actions.push(SAVED); }
    void vscode.window.showInformationMessage(message, ...actions).then(async choice => {
      if (choice === SAVED && archivePath && workspaceDirectory) {
        await this.showSaved(workspaceDirectory, id);
        return;
      }
      if (!await valid()) { return; }
      if (choice === COPY) { await vscode.env.clipboard.writeText(id); }
      if (choice === OPEN) { await this.openPage(credential.server, id); }
      if (choice === DETAILS && detail && this.latestRun.get(id) === controller) { this.show(detail, rejudged, credential); }
      if (choice === SOURCE && detail && this.retrieveSource) { await this.retrieveSource(id, credential); }
    }).then(undefined, () => undefined);
  }

  reset(): void {
    this.generation++;
    for (const controller of this.active.values()) { controller.abort(); }
    this.active.clear();
    this.latestRun.clear();
    this.lastJudgment.clear();
    this.sourceActions.clear();
    for (const panel of [...this.panels.values()]) { panel.dispose(); }
    this.panels.clear();
  }
  dispose(): void {
    this.disposed = true;
    this.reset();
    for (const panel of [...this.savedPanels.values()]) { panel.dispose(); }
    this.savedPanels.clear();
  }
}
