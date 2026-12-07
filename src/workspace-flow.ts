import * as vscode from "vscode";
import { ArenaClient, ArenaError } from "./api-client";
import { readProblemPackage } from "./problem-package";
import { prepareProblemWorkspace, solutionChoices } from "./problem-workspace";

export async function prepareWorkspace(
  arenaNumber: number, server: string, client: ArenaClient, valid: () => Promise<boolean>,
  statementPanel: vscode.WebviewPanel, status: (message: string) => void
): Promise<void> {
  const localWorkspace = vscode.workspace.workspaceFolders?.find(folder => folder.uri.scheme === "file");
  const selected = await vscode.window.showOpenDialog({
    title: `Choose a parent folder for Arena problem #${arenaNumber}`,
    openLabel: "Prepare Workspace",
    defaultUri: localWorkspace?.uri, canSelectFiles: false, canSelectFolders: true, canSelectMany: false
  });
  if (!selected?.length) { status(""); return; }
  if (selected[0].scheme !== "file") { throw new ArenaError("Choose a local filesystem folder."); }
  if (!await valid()) { throw new ArenaError("The local Arena credential changed or expired."); }

  // Download again on explicit import to preserve complete bytes, including
  // examples too large to fit in the statement preview. Do not retain the ZIP.
  status("Downloading the complete competitor package…");
  const archive = await client.getProblemPackage(arenaNumber);
  if (!await valid()) { throw new ArenaError("The local Arena credential changed or expired."); }
  const pkg = await readProblemPackage(archive, arenaNumber);
  const choices = solutionChoices(pkg.context);
  const selection = await vscode.window.showQuickPick([
    ...choices.map(choice => ({ label: choice.languageId, description: choice.filename, choice })),
    { label: "Do not create a solution file", description: "Import public files only", choice: undefined }
  ], { title: "NOCA Arena: Select a solution language",
    placeHolder: "Choose an Arena language variant or import the files only", ignoreFocusOut: true });
  if (!selection) { status(""); return; }
  if (!await valid()) { throw new ArenaError("The local Arena credential changed or expired."); }
  status("Preparing a new problem folder…");
  const result = await prepareProblemWorkspace(archive, pkg.context, server, selected[0].fsPath, selection.choice, valid);
  status(`Workspace prepared: ${result.directory}. When opening it in VS Code, trust this workspace ` +
    "(or its dedicated parent folder) to enable all NOCA Arena features.");
  if (result.solutionPath && await valid()) {
    statementPanel.reveal(statementPanel.viewColumn);
    await vscode.window.showTextDocument(vscode.Uri.file(result.solutionPath), {
      viewColumn: vscode.ViewColumn.Beside, preview: false
    });
  }
}
