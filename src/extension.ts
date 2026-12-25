import * as vscode from "vscode";
import { ArenaClient, ArenaError } from "./api-client";
import { isProfile, renderProfileCard } from "./profile-card";
import { ProblemBrowser } from "./problem-browser";
import { ProblemStatements } from "./problem-statement";
import { LocalStatements } from "./local-statement";
import { Submissions } from "./submission-flow";
import { PendingSubmissionStore } from "./submission-plan";
import { Verdicts } from "./verdict-flow";
import { ArenaMenu } from "./arena-menu";
import { Rankings } from "./ranking-flow";
import { SubmissionSources } from "./submission-source";
import { Badges } from "./badge-flow";
import { Editorials } from "./editorial-flow";
import { arenaErrorMessage } from "./retry-notice";
import { CREDENTIAL_KEY, CredentialStore, isArenaToken, normalizeServer, DEFAULT_RETENTION, Retention, RETENTION_HOURS } from "./credentials";

function expirationLabel(expiresAt: number | null): string {
  return expiresAt === null ? "Until manually removed (no local expiration)" : new Date(expiresAt).toLocaleString();
}

function pickRetention(): Promise<Retention | undefined> {
  type Item = vscode.QuickPickItem & { hours: Retention };
  const picker = vscode.window.createQuickPick<Item>();
  const items: Item[] = RETENTION_HOURS.map(hours => ({
    label: `${hours} hour${hours === 1 ? "" : "s"}`,
    description: hours === DEFAULT_RETENTION ? "Default — suggested for a class" : undefined,
    hours
  }));
  items.unshift({ label: "10 minutes", description: "Short session", hours: "10min" });
  items.push({ label: "Until removed", description: "No local expiration — personal computers only", hours: "forever" });
  picker.title = "NOCA Arena: Keep token on this computer";
  picker.placeholder = "Select a duration (default: 2 hours).";
  picker.ignoreFocusOut = true;
  picker.items = items;
  picker.activeItems = items.filter(item => item.hours === DEFAULT_RETENTION);
  return new Promise(resolve => {
    let selected: Retention | undefined;
    picker.onDidAccept(() => {
      selected = picker.selectedItems[0]?.hours ?? picker.activeItems[0]?.hours;
      if (selected !== undefined) { picker.hide(); }
    });
    picker.onDidHide(() => { picker.dispose(); resolve(selected); });
    picker.show();
  });
}

function configuredServer(): string | undefined {
  // Never take a server address from a workspace (including an untrusted project).
  return vscode.workspace.getConfiguration("nocaArena").inspect<string>("serverUrl")?.globalValue;
}

export function activate(context: vscode.ExtensionContext): void {
  const store = new CredentialStore(context.secrets);
  const sources = new SubmissionSources(configuredServer, () => store.read());
  const editorials = new Editorials(context.extensionUri, configuredServer, () => store.read());
  const verdicts = new Verdicts(configuredServer, () => store.read(), (id, credential) => sources.retrieve(id, credential));
  const submissions = new Submissions(configuredServer, () => store.read(), new PendingSubmissionStore(context.secrets),
    (submission, credential, workspaceDirectory) => {
      void verdicts.track(submission.submission_id, credential, false, workspaceDirectory, submission).catch(() => undefined);
    });
  const localStatements = new LocalStatements(context.extensionUri, configuredServer, () => store.read(),
    (document, problem) => submissions.submit(document, problem),
    (number, server) => editorials.openReference(number, server));
  const problems = new ProblemBrowser(configuredServer, () => store.read(), new ProblemStatements(context.extensionUri),
    (number, credential) => editorials.openReference(number, credential.server, credential));
  const rankings = new Rankings(configuredServer, () => store.read());
  const badges = new Badges(configuredServer, () => store.read(), {
    openProblem: (number, credential) => problems.openProblem(number, credential),
    openVerdict: (id, credential) => verdicts.lookupReference(id, credential),
    retrieveSource: (id, credential) => sources.retrieve(id, credential)
  });
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right);
  status.command = "nocaArena.tokenStatus";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let refreshGeneration = 0;
  let profilePanel: vscode.WebviewPanel | undefined;

  function closeProfile(): void {
    profilePanel?.dispose();
    profilePanel = undefined;
  }

  async function refresh(): Promise<void> {
    const generation = ++refreshGeneration;
    const credential = await store.read();
    if (disposed || generation !== refreshGeneration) { return; }
    clearTimeout(timer);
    if (!credential) { closeProfile(); problems.dispose(); rankings.dispose(); badges.dispose(); editorials.dispose(); verdicts.reset(); sources.reset(); await submissions.reset(); }
    status.text = credential ? "$(lock) NOCA Arena" : "$(unlock) NOCA Arena";
    status.tooltip = credential
      ? `Local token retention: ${expirationLabel(credential.expiresAt)}. Click to manage.`
      : "No local Arena token. Click to configure.";
    status.show();
    // Also recheck periodically after sleep or clock adjustments.
    timer = setTimeout(() => run(refresh), credential && credential.expiresAt !== null
      ? Math.max(1, Math.min(30000, credential.expiresAt - Date.now())) : 30000);
  }

  function run(operation: () => Promise<void>): Promise<void> {
    return operation().catch(() => {
      void vscode.window.showErrorMessage("NOCA Arena: Could not access local credentials. Try again.");
    });
  }

  async function configure(): Promise<void> {
    const input = await vscode.window.showInputBox({
      title: "NOCA Arena: Server URL", value: configuredServer(),
      prompt: "Enter an HTTPS Arena URL, or HTTP for a 10.x.x.x address.",
      ignoreFocusOut: true,
      validateInput: value => {
        try { normalizeServer(value); return undefined; }
        catch { return "Use HTTPS or HTTP in 10.0.0.0/8, without credentials, query or fragment."; }
      }
    });
    if (input === undefined) { return; }
    const server = normalizeServer(input);
    const retention = await pickRetention();
    if (retention === undefined) { return; }
    const token = await vscode.window.showInputBox({
      title: "NOCA Arena: Personal access token", password: true, ignoreFocusOut: true,
      prompt: "Create a token in Arena's profile. Local expiration does not revoke the server token.",
      validateInput: value => isArenaToken(value.trim()) ? undefined : "Enter an Arena personal token (noca_at_…)."
    });
    if (token === undefined) { return; }
    await vscode.workspace.getConfiguration("nocaArena").update("serverUrl", server, vscode.ConfigurationTarget.Global);
    const credential = await store.save(server, token.trim(), retention);
    await submissions.reset();
    verdicts.reset();
    sources.reset();
    closeProfile();
    problems.dispose();
    rankings.dispose();
    badges.dispose();
    editorials.dispose();
    await refresh();
    void vscode.window.showInformationMessage(
      `Arena token saved locally. Retention: ${expirationLabel(credential.expiresAt)}. Remove it before leaving a shared computer.`);
  }

  async function validate(): Promise<void> {
    const server = configuredServer();
    if (!server) {
      void vscode.window.showWarningMessage("Configure your Arena server and token first.");
      return;
    }
    try {
      const credential = await store.read();
      if (!credential || credential.server !== normalizeServer(server)) {
        throw new ArenaError("Configure a valid local Arena token for this server.");
      }
      const profile = await new ArenaClient(server, async () => {
        const current = await store.read();
        return current?.token === credential.token && current.server === credential.server &&
          current.expiresAt === credential.expiresAt ? current : undefined;
      }).getProfile();
      if (!isProfile(profile)) {
        throw new ArenaError("Arena returned an unexpected profile response.");
      }
      const current = await store.read();
      if (!current || current.token !== credential.token || current.server !== credential.server ||
          current.expiresAt !== credential.expiresAt || disposed) { return; }
      if (!profilePanel) {
        const panel = vscode.window.createWebviewPanel("nocaArena.profile", "NOCA Arena: Profile",
          vscode.ViewColumn.Active, { enableScripts: false, localResourceRoots: [] });
        profilePanel = panel;
        panel.onDidDispose(() => { if (profilePanel === panel) { profilePanel = undefined; } });
      }
      profilePanel.webview.html = renderProfileCard(profile, credential.server, credential.expiresAt);
      profilePanel.reveal();
      void vscode.window.showInformationMessage("NOCA Arena: Token validated.");
    } catch (error) {
      const message = arenaErrorMessage(error, "Could not validate the token.");
      void vscode.window.showWarningMessage(message +
        (error instanceof ArenaError && error.status === 404 ? " The profile API may not be implemented yet." : ""));
    }
  }

  async function remove(): Promise<void> {
    await store.remove();
    await submissions.reset();
    verdicts.reset();
    sources.reset();
    closeProfile();
    problems.dispose();
    rankings.dispose();
    badges.dispose();
    editorials.dispose();
    await refresh();
    void vscode.window.showInformationMessage("Arena token removed from this computer. The server token has not been revoked.");
  }

  async function tokenStatus(): Promise<void> {
    const credential = await store.read();
    if (!credential) { await configure(); return; }
    const selection = await vscode.window.showQuickPick(["Validate token", "Replace token", "Remove token"], {
      title: `NOCA Arena: local token retention: ${expirationLabel(credential.expiresAt)}`,
      placeHolder: credential.server
    });
    if (selection === "Validate token") { await validate(); }
    if (selection === "Replace token") { await configure(); }
    if (selection === "Remove token") { await remove(); }
  }

  context.subscriptions.push(
    status,
    problems,
    rankings,
    badges,
    editorials,
    localStatements,
    submissions,
    verdicts,
    sources,
    vscode.window.registerTreeDataProvider("nocaArena.actions", new ArenaMenu()),
    vscode.workspace.onDidGrantWorkspaceTrust(() => { void localStatements.restore().catch(() => undefined); }),
    { dispose: () => { disposed = true; clearTimeout(timer); closeProfile(); } },
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration("nocaArena.serverUrl")) { problems.dispose(); rankings.dispose(); badges.dispose(); editorials.dispose(); verdicts.reset(); sources.reset(); void run(() => submissions.reset()); }
    }),
    context.secrets.onDidChange(event => { if (event.key === CREDENTIAL_KEY) { closeProfile(); problems.dispose(); rankings.dispose(); badges.dispose(); editorials.dispose(); verdicts.reset(); sources.reset(); void run(() => submissions.reset()); void run(refresh); } }),
    vscode.commands.registerCommand("nocaArena.openWorkspaceProblem", () =>
      localStatements.openCurrent().catch(() => { void vscode.window.showWarningMessage("NOCA Arena: Could not reopen the local problem statement."); })),
    vscode.commands.registerCommand("nocaArena.submitSolution", () => localStatements.submitCurrent()),
    vscode.commands.registerCommand("nocaArena.retrySubmission", () => submissions.retry()),
    vscode.commands.registerCommand("nocaArena.lookupSubmission", () => run(() => verdicts.lookup())),
    vscode.commands.registerCommand("nocaArena.retrieveSubmissionSource", () => run(() => sources.retrieve())),
    vscode.commands.registerCommand("nocaArena.retrieveSourceFromVerdict", handle => run(() => verdicts.sourceFromPanel(handle))),
    vscode.commands.registerCommand("nocaArena.savedSubmissions", () => verdicts.openSaved()),
    vscode.commands.registerCommand("nocaArena.openSubmission", () => run(() => verdicts.open())),
    vscode.commands.registerCommand("nocaArena.problems", () => run(() => problems.open())),
    vscode.commands.registerCommand("nocaArena.openEditorial", () => run(() => editorials.open())),
    vscode.commands.registerCommand("nocaArena.ranking", () => run(() => rankings.open())),
    vscode.commands.registerCommand("nocaArena.badges", () => run(() => badges.open())),
    vscode.commands.registerCommand("nocaArena.configureToken", () => run(configure)),
    vscode.commands.registerCommand("nocaArena.validateToken", () => run(validate)),
    vscode.commands.registerCommand("nocaArena.removeToken", () => run(remove)),
    vscode.commands.registerCommand("nocaArena.tokenStatus", () => run(tokenStatus)),
    vscode.commands.registerCommand("nocaArena.about", () =>
      vscode.window.showInformationMessage(
        "NOCA Arena: Token management, problems, editorials, solution submission, verdict tracking, source retrieval, personal ranking and badges are available when supported by the configured Arena."
      )
    )
  );
  void run(refresh);
  void localStatements.restore().catch(() => undefined);
}
