import * as vscode from "vscode";
import { basename, dirname } from "node:path";
import { ArenaClient, ArenaError } from "./api-client";
import { Submission } from "./api-contract";
import { Credential, normalizeServer } from "./credentials";
import { LocalProblem, readLocalAssociation } from "./local-problem";
import { sourceWorkspace } from "./workspace-archive";
import { readSubmissionContext } from "./problem-package";
import { freePracticeLanguages, makePending, matchesSource, mayHaveBeenSubmitted,
  PendingSubmission, PendingSubmissionStore, problemNumber, submissionBody } from "./submission-plan";

const SUBMIT = "Submit";
const RETRY = "Retry same submission";
const DISCARD = "Discard pending record";

export class Submissions implements vscode.Disposable {
  private busy = false;
  private disposed = false;
  private snapshot: { key: string; source: string } | undefined;

  constructor(private readonly configured: () => string | undefined,
    private readonly readCredential: () => Promise<Credential | undefined>,
    private readonly pendingStore: PendingSubmissionStore,
    private readonly onRegistered?: (submission: Submission, credential: Credential, workspaceDirectory?: string) => void) {}

  async submit(document?: vscode.TextDocument, expected?: LocalProblem): Promise<void> {
    await this.run(async () => {
      const credential = await this.getCredential();
      const pending = await this.pendingStore.get(credential);
      if (pending) {
        const answer = await vscode.window.showWarningMessage(
          `A submission for problem #${pending.arenaNumber} may already have reached Arena. Retry it with the same key, or explicitly discard the retry record. Discarding does not cancel a server submission.`,
          { modal: true }, RETRY, DISCARD);
        if (answer === RETRY) { await this.retryAttempt(credential, pending, document); return; }
        if (answer !== DISCARD) { return; }
        await this.pendingStore.clear(pending.key);
        this.snapshot = undefined;
      }

      const doc = document ?? vscode.window.activeTextEditor?.document;
      if (!doc || (doc.uri.scheme !== "file" && doc.uri.scheme !== "untitled")) {
        throw new ArenaError("Open your solution in a text editor first.");
      }
      const filename = basename(doc.fileName);
      const initialSource = doc.getText();
      // Validate before an authenticated network call; do not require a saved file.
      if (!initialSource.trim() || initialSource.includes("\0")) {
        throw new ArenaError("The source code is empty or contains a NUL character.");
      }
      const local = doc.uri.scheme === "file" ? await readLocalAssociation(dirname(doc.uri.fsPath)).catch(() => undefined) : undefined;
      if (expected && (!local || local.directory !== expected.directory ||
          local.server !== expected.server || local.context.arena_number !== expected.context.arena_number ||
          local.solutionFile !== filename || local.solutionFile !== expected.solutionFile)) {
        throw new ArenaError("The workspace solution association changed. Reopen the problem before submitting.");
      }
      if (local && local.server !== credential.server) {
        throw new ArenaError("This workspace belongs to a different Arena server. Configure its server and token before submitting.");
      }
      let arenaNumber = local?.context.arena_number;
      if (arenaNumber === undefined) {
        const input = await vscode.window.showInputBox({
          title: "NOCA Arena: Problem number",
          prompt: "Enter the public Arena problem number.",
          ignoreFocusOut: true,
          validateInput: value => problemNumber(value) ? undefined : "Enter a positive integer problem number."
        });
        if (input === undefined) { return; }
        arenaNumber = problemNumber(input);
        if (!arenaNumber) { throw new ArenaError("Invalid Arena problem number."); }
      }
      const number = arenaNumber;
      const client = this.client(credential);
      const context = await vscode.window.withProgress({
        location: vscode.ProgressLocation.Window, title: "NOCA Arena: Checking problem and languages"
      }, async () => readSubmissionContext(await client.getProblemPackage(number), number));
      const associated = local?.context.arena_number === arenaNumber && local.solutionFile === filename
        ? local.languageId ?? undefined : undefined;
      const options = freePracticeLanguages(context, doc.languageId, associated);
      // A prepared solution has an explicit language association. Reuse it
      // only if the fresh server context still permits that exact variant.
      let languageId = options.find(option => option.associated)?.id;
      if (!languageId) {
        const selected = await vscode.window.showQuickPick(options.map(option => ({
          label: option.id, description: option.recommended ? "Matches editor language" : undefined, option
        })), { title: "NOCA Arena: Select programming language", ignoreFocusOut: true,
          placeHolder: "Choose an Arena-supported language variant for free practice." });
        if (!selected) { return; }
        languageId = selected.option.id;
      }

      // Read the current editor contents immediately before confirmation. The
      // confirmed snapshot is the only source sent, including unsaved edits.
      const source = doc.getText();
      const body = submissionBody(languageId, source);
      const workspaceDirectory = await sourceWorkspace(doc);
      const assignmentWarning = context.problem_sets.length
        ? "\nImportant: this free-practice submission will not count toward the associated class assignments."
        : "";
      const answer = await vscode.window.showInformationMessage(
        `Submit ${filename} to Arena problem #${arenaNumber}?`,
        { modal: true, detail: `${context.title}\nServer: ${credential.server}\nLanguage: ${body.language_id}\nDestination: Free practice${assignmentWarning}${workspaceDirectory ? "\nThe submission result will be saved in the local workspace." : ""}${doc.isDirty || doc.isUntitled ? "\nIncludes unsaved editor contents." : ""}` },
        SUBMIT);
      if (answer !== SUBMIT) { return; }
      if (!await this.sameCredential(credential)) { throw new ArenaError("The local Arena credential changed or expired."); }
      const pendingBeforeSend = await this.pendingStore.get(credential);
      if (pendingBeforeSend) { throw new ArenaError("Another submission is pending. Use Retry Pending Submission before sending another."); }
      const attempt = makePending(credential, arenaNumber, filename, body, Date.now(), workspaceDirectory);
      await this.pendingStore.save(attempt);
      this.snapshot = { key: attempt.key, source };
      await this.send(credential, attempt, source, false);
    });
  }

  async retry(): Promise<void> {
    await this.run(async () => {
      const credential = await this.getCredential();
      const pending = await this.pendingStore.get(credential);
      if (!pending) { throw new ArenaError("There is no pending submission to retry for the current credential."); }
      await this.retryAttempt(credential, pending);
    });
  }

  private async retryAttempt(credential: Credential, pending: PendingSubmission, document?: vscode.TextDocument): Promise<void> {
    const source = this.snapshot?.key === pending.key ? this.snapshot.source : (document ?? vscode.window.activeTextEditor?.document)?.getText();
    if (source === undefined || !matchesSource(pending, source)) {
      throw new ArenaError("Open the exact original solution contents before retrying. The retry key is kept, but source code is not saved by the extension.");
    }
    const answer = await vscode.window.showWarningMessage(
      `Retry the original submission for problem #${pending.arenaNumber}?`,
      { modal: true, detail: `File: ${pending.filename}\nLanguage: ${pending.languageId}\nDestination: Free practice\nThe same idempotency key and exactly the original code will be sent.` },
      RETRY);
    if (answer !== RETRY) { return; }
    if (!await this.sameCredential(credential) || (await this.pendingStore.get(credential))?.key !== pending.key) {
      throw new ArenaError("The pending submission or local credential changed or expired.");
    }
    this.snapshot = { key: pending.key, source };
    await this.send(credential, pending, source, true);
  }

  private async send(credential: Credential, attempt: PendingSubmission, source: string, retry: boolean): Promise<void> {
    if (!await this.sameCredential(credential) || (await this.pendingStore.get(credential))?.key !== attempt.key) {
      throw new ArenaError("The pending submission or local credential changed or expired.");
    }
    try {
      const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window,
        title: "NOCA Arena: Submitting solution" }, () =>
        this.client(credential).createSubmission(attempt.arenaNumber,
          submissionBody(attempt.languageId, source), attempt.key));
      await this.pendingStore.clear(attempt.key);
      this.snapshot = undefined;
      if (await this.sameCredential(credential)) {
        this.onRegistered?.(result, credential, attempt.workspaceDirectory);
        void vscode.window.showInformationMessage(
          `Arena submission registered: ${result.submission_id} (${result.status}).`, "Copy submission ID")
          .then(async choice => { if (choice === "Copy submission ID") { await vscode.env.clipboard.writeText(result.submission_id); } })
          .then(undefined, () => undefined);
      }
    } catch (error) {
      if (!await this.sameCredential(credential)) { this.snapshot = undefined; return; }
      const uncertain = mayHaveBeenSubmitted(error);
      if (!uncertain && !retry) {
        await this.pendingStore.clear(attempt.key);
        this.snapshot = undefined;
      }
      const reason = error instanceof ArenaError ? error.message : "Could not submit the solution.";
      const wait = error instanceof ArenaError && error.status === 429 && /^\d+$/.test(error.retryAfter ?? "")
        ? ` Retry after ${error.retryAfter} seconds.` : "";
      throw new ArenaError(reason + wait + (uncertain || retry ?
        " The original submission may already exist. Use NOCA Arena: Retry Pending Submission to retry with the same key; no automatic retry was made." : ""));
    }
  }

  private async getCredential(): Promise<Credential> {
    const current = await this.readCredential();
    if (!current || !await this.sameCredential(current)) {
      throw new ArenaError("Configure a valid local Arena token for this server first.");
    }
    return current;
  }

  private async sameCredential(expected: Credential): Promise<boolean> {
    if (this.disposed) { return false; }
    const current = await this.readCredential();
    const server = this.configured();
    if (!current || !server) { return false; }
    try {
      return current.token === expected.token && current.expiresAt === expected.expiresAt &&
        current.server === expected.server && normalizeServer(server) === expected.server;
    } catch { return false; }
  }

  private client(credential: Credential): ArenaClient {
    return new ArenaClient(credential.server, async () => await this.sameCredential(credential) ? credential : undefined);
  }

  private async run(operation: () => Promise<void>): Promise<void> {
    if (this.busy || this.disposed) { return; }
    this.busy = true;
    try { await operation(); }
    catch (error) { void vscode.window.showWarningMessage(error instanceof ArenaError ? error.message : "Could not submit the solution to Arena."); }
    finally { this.busy = false; }
  }

  async reset(): Promise<void> { this.snapshot = undefined; await this.pendingStore.clear(); }
  dispose(): void { this.disposed = true; this.snapshot = undefined; }
}
