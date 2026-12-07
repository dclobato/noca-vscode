import * as vscode from "vscode";
import { homedir } from "node:os";
import { lstat, open, unlink } from "node:fs/promises";
import type { Stats } from "node:fs";
import { ArenaClient, ArenaError } from "./api-client";
import { SubmissionSource } from "./api-contract";
import { Credential, normalizeServer } from "./credentials";
import { isUuid } from "./verdict-model";
import { retryAfterMs } from "./verdict-poll";

const OPEN = "Open as unsaved document";
const SAVE = "Save original source to a new file";
const MAX_RETRY_DELAY = 60 * 60_000;

// VS Code text models can normalize mixed line endings and consume a BOM.
// Always offer the exact byte-saving path for text that cannot round-trip.
function requiresExactSave(text: string): boolean {
  const withoutCrLf = text.replace(/\r\n/g, "");
  return text.startsWith("\uFEFF") || withoutCrLf.includes("\r") ||
    (withoutCrLf.includes("\n") && text.includes("\r\n"));
}

export class SubmissionSources implements vscode.Disposable {
  private pending?: AbortController;
  private generation = 0;
  private disposed = false;
  private readonly retryUntil = new Map<string, number>();

  constructor(private readonly configured: () => string | undefined,
              private readonly readCredential: () => Promise<Credential | undefined>,
              private readonly now = Date.now) {}

  private async same(expected: Credential): Promise<boolean> {
    const current = await this.readCredential();
    const server = this.configured();
    try {
      return !!current && !!server && normalizeServer(server) === expected.server &&
        current.server === expected.server && current.token === expected.token && current.expiresAt === expected.expiresAt &&
        (expected.expiresAt === null || expected.expiresAt > this.now());
    } catch { return false; }
  }

  /** Direct UUID entry or a context-bound reference supplied by another Arena view. */
  async retrieve(submissionId?: string, expected?: Credential): Promise<void> {
    if (this.disposed) { return; }
    if (this.pending) {
      void vscode.window.showWarningMessage("NOCA Arena: A source retrieval is already in progress.");
      return;
    }
    const generation = this.generation;
    const controller = new AbortController();
    this.pending = controller;
    const active = () => !this.disposed && this.generation === generation && !controller.signal.aborted;
    let credential: Credential | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const valid = async () => active() && !!credential && await this.same(credential) && active();
    try {
      credential = expected ?? await this.readCredential();
      if (!active()) { return; }
      if (!credential || !await valid()) {
        if (active()) { void vscode.window.showWarningMessage("NOCA Arena: Configure a valid local Arena token first."); }
        return;
      }
      if (credential.expiresAt !== null) {
        expiry = setTimeout(() => controller.abort(), Math.max(0, credential.expiresAt - this.now()));
      }
      const input = submissionId ?? await vscode.window.showInputBox({
        title: "NOCA Arena: Retrieve Submission Source", prompt: "Enter the submission UUID returned by Arena.",
        ignoreFocusOut: true, validateInput: v => isUuid(v.trim()) ? undefined : "Enter a submission UUID."
      });
      if (input === undefined || !await valid()) { return; }
      if (!isUuid(input.trim())) { void vscode.window.showWarningMessage("NOCA Arena: Invalid submission ID."); return; }
      const id = input.trim().toLowerCase();
      const deadline = this.retryUntil.get(credential.server) ?? 0;
      if (deadline > this.now()) {
        void vscode.window.showWarningMessage("NOCA Arena: " + this.cooldownNotice(deadline));
        return;
      }
      this.retryUntil.delete(credential.server);
      const choice = await vscode.window.showQuickPick([OPEN, SAVE], {
        title: "NOCA Arena: Retrieve Source — " + id,
        placeHolder: "Choose how to receive your original source code."
      });
      if ((choice !== OPEN && choice !== SAVE) || !await valid()) { return; }
      const bound = credential;
      const source = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
        title: "NOCA Arena: Retrieving submission source", cancellable: true }, async (_progress, token) => {
        const cancel = token.onCancellationRequested(() => controller.abort());
        if (token.isCancellationRequested) { controller.abort(); }
        try {
          if (!await valid()) { return undefined; }
          return await new ArenaClient(bound.server, async () => await valid() ? bound : undefined)
            .getSubmissionSource(id, controller.signal);
        } finally { cancel.dispose(); }
      });
      if (!source || !await valid()) { return; }
      if (choice === OPEN) {
        if (!requiresExactSave(source.text)) {
          // Final authorization check before handing the explicitly requested
          // source to the editor. Once the native document exists, always
          // reveal it: otherwise VS Code can retain an invisible dirty model.
          if (!await valid()) { return; }
          const document = await vscode.workspace.openTextDocument({ content: source.text });
          await vscode.window.showTextDocument(document, { preview: false });
          if (document.getText() === source.text) { return; }
        }
        const action = await vscode.window.showWarningMessage(
          "NOCA Arena: The editor cannot preserve this source exactly as an unsaved document. Save the original bytes instead?",
          { modal: true }, SAVE);
        if (action !== SAVE || !await valid()) { return; }
      }
      await this.save(source, valid);
    } catch (error) {
      if (!active()) { return; }
      if (!credential) {
        void vscode.window.showWarningMessage("NOCA Arena: Could not access local credentials.");
        return;
      }
      if (!await valid().catch(() => false)) { return; }
      let message = error instanceof ArenaError ? error.message : "Could not retrieve the submission source.";
      if (error instanceof ArenaError) {
        if (error.status === 403) { message += " Source retrieval requires submissions:source, independently of verdict access."; }
        if (error.status === 404) { message = "Submission not found or not accessible with this token (or the source API is unavailable)."; }
        if (error.status === 429 || error.status === 503) {
          const now = this.now();
          // This local guard is not a second authorization policy. Bound
          // implausible server delays, keeping normal shared-limit cooldowns.
          const delay = Math.min(MAX_RETRY_DELAY, Math.max(5000, retryAfterMs(error.retryAfter, now)));
          const deadline = now + delay;
          this.retryUntil.set(credential.server, deadline);
          message += " " + this.cooldownNotice(deadline);
        }
      }
      void vscode.window.showWarningMessage("NOCA Arena: " + message);
    } finally {
      clearTimeout(expiry);
      if (this.pending === controller) { this.pending = undefined; }
    }
  }

  private cooldownNotice(deadline: number): string {
    const seconds = Math.max(1, Math.ceil((deadline - this.now()) / 1000));
    return Number.isSafeInteger(seconds) ? `Please wait at least ${seconds} seconds before retrying.` :
      "Please wait before retrying; Arena requested a long retry delay.";
  }

  private async save(source: SubmissionSource, valid: () => Promise<boolean>): Promise<void> {
    const target = await vscode.window.showSaveDialog({
      title: "NOCA Arena: Save original source (new file only)",
      defaultUri: vscode.Uri.joinPath(vscode.Uri.file(homedir()), source.filename),
      saveLabel: "Save new file"
    });
    if (!target || !await valid()) { return; }
    if (target.scheme !== "file") {
      void vscode.window.showWarningMessage("NOCA Arena: Choose a local file to save the original source.");
      return;
    }
    let created: Stats | undefined;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      // Exclusive creation refuses existing files and symlinks. Keep the
      // identity of our new file so failed writes can be cleaned up without
      // intentionally removing a different file substituted at that path.
      handle = await open(target.fsPath, "wx", 0o600);
      created = await handle.stat();
      await handle.writeFile(source.bytes);
      await handle.close();
      handle = undefined;
    } catch (error) {
      await handle?.close().catch(() => undefined);
      let cleaned = false;
      if (created) {
        try {
          const current = await lstat(target.fsPath);
          if (current.isFile() && current.dev === created.dev && current.ino === created.ino) {
            await unlink(target.fsPath);
            cleaned = true;
          }
        } catch { /* Do not mask the failure or delete an unknown file. */ }
      }
      const exists = (error as NodeJS.ErrnoException)?.code === "EEXIST";
      void vscode.window.showWarningMessage(exists
        ? "NOCA Arena: The destination already exists and was not overwritten. Choose a different file."
        : cleaned || !handle ? "NOCA Arena: Could not save the source." :
          "NOCA Arena: Could not save the source; a new file may be incomplete. Check the chosen destination.");
      return;
    }
    void vscode.window.showInformationMessage("NOCA Arena: Original submission source saved.");
  }

  reset(): void {
    ++this.generation;
    this.pending?.abort();
    this.pending = undefined;
  }

  dispose(): void { this.disposed = true; this.reset(); }
}
