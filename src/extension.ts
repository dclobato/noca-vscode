import * as vscode from "vscode";

/** Register the commands provided by the extension. */
export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("nocaArena.about", () =>
      vscode.window.showInformationMessage(
        "NOCA Arena is under development. Submission and verdict tracking are not available yet."
      )
    )
  );
}
