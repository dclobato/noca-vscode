import * as vscode from "vscode";

type MenuItem = { label: string; icon?: string; command?: string; children?: MenuItem[] };

const MENU: MenuItem[] = [
  {
    label: "Arena", children: [
      { label: "Problems", icon: "list-unordered", command: "nocaArena.problems" },
      { label: "Open Editorial", icon: "book", command: "nocaArena.openEditorial" },
      { label: "Look Up Submission", icon: "search", command: "nocaArena.lookupSubmission" },
      { label: "Retrieve Submission Source", icon: "file-code", command: "nocaArena.retrieveSubmissionSource" },
      { label: "Open Submission in Browser", icon: "link-external", command: "nocaArena.openSubmission" },
      { label: "My Profile", icon: "account", command: "nocaArena.validateToken" },
      { label: "My Ranking", icon: "graph", command: "nocaArena.ranking" },
      { label: "My Badges", icon: "award", command: "nocaArena.badges" }
    ]
  },
  {
    label: "Workspace", children: [
      { label: "Open Workspace Problem", icon: "book", command: "nocaArena.openWorkspaceProblem" },
      { label: "Submit Solution", icon: "cloud-upload", command: "nocaArena.submitSolution" },
      { label: "Retry Pending Submission", icon: "refresh", command: "nocaArena.retrySubmission" },
      { label: "Saved Submissions", icon: "history", command: "nocaArena.savedSubmissions" }
    ]
  },
  {
    label: "Connection", children: [
      { label: "Configure or Replace Token", icon: "key", command: "nocaArena.configureToken" },
      { label: "Manage Local Token", icon: "lock", command: "nocaArena.tokenStatus" },
      { label: "Remove Local Token", icon: "trash", command: "nocaArena.removeToken" },
      { label: "About", icon: "info", command: "nocaArena.about" }
    ]
  }
];

/** Native tree menu; actions reuse the same commands and confirmation flows. */
export class ArenaMenu implements vscode.TreeDataProvider<MenuItem> {
  getChildren(element?: MenuItem): MenuItem[] {
    return element ? element.children ?? [] : MENU;
  }

  getTreeItem(element: MenuItem): vscode.TreeItem {
    const item = new vscode.TreeItem(element.label, element.children
      ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
    if (element.icon) { item.iconPath = new vscode.ThemeIcon(element.icon); }
    if (element.command) {
      item.command = { command: element.command, title: element.label };
      item.tooltip = element.label;
    }
    return item;
  }
}
