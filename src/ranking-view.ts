import { PersonalRanking, RankingEntry } from "./api-contract";

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]!));
const number = (v: number | null, suffix = "") => v === null
  ? '<span class="muted" title="Not available">—</span>' : escape(String(v) + suffix);

export type RankingViewState = { ranking: PersonalRanking } | { notice: string; loading?: boolean };

/** No URL or credential is sent to the webview. Profile buttons refer to a view-local index. */
export function renderRanking(viewId: string, state: RankingViewState): { html: string; links: string[] } {
  const links: string[] = [];
  const name = (entry: RankingEntry) => {
    if (entry.display_name === null) { return '<span class="muted">Not available</span>'; }
    const label = escape(entry.display_name);
    if (entry.display_name === "Hidden user" || !entry.profile_url) { return label; }
    return `<button type="button" class="profile" data-profile="${links.push(entry.profile_url) - 1}" title="Open public profile in browser">${label} ↗</button>`;
  };
  const row = (entry: RankingEntry, own = false) => `<tr${own ? ' class="own"' : ""}>
    <td>${number(entry.rank)}</td><th scope="row">${name(entry)}${own ? ' <span class="badge">You</span>' : ""}</th>
    <td>${number(entry.rating)}</td><td>${number(entry.solved_problems)}</td><td>${number(entry.confidence, "%")}</td></tr>`;
  const neighbors = (entries: RankingEntry[] | null, side: string) => entries === null
    ? `<tr><td colspan="5" class="muted">Users ${side} unavailable.</td></tr>`
    : entries.length === 0 ? `<tr><td colspan="5" class="muted">No users ${side}.</td></tr>`
    : entries.map(entry => row(entry)).join("");
  const metric = (label: string, value: number | null, suffix = "") =>
    `<div class="metric"><span>${label}</span><strong>${number(value, suffix)}</strong></div>`;
  let content: string;
  if ("ranking" in state) {
    const { me, total_users, computed_at, above, below } = state.ranking;
    const date = computed_at === null ? "Not available" : new Date(computed_at).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
    content = `<section class="card" aria-label="Your ranking">
      <h2>${me?.display_name ? escape(me.display_name) : "Your position"}</h2>
      ${me === null ? '<p class="muted">Your ranking is not available.</p>' : ""}
      <div class="metrics">${metric("Rank", me?.rank ?? null)}${metric("Rating", me?.rating ?? null)}
      ${metric("Solved problems", me?.solved_problems ?? null)}${metric("Confidence", me?.confidence ?? null, "%")}
      ${metric("Total users", total_users)}</div><p class="muted">Your rating last computed: ${escape(date)}</p>
    </section>
    <section class="card"><h2>Ranking neighborhood</h2><p class="muted">Up to ten users on either side, in Arena ranking order.</p>
    <div class="table-wrap"><table aria-label="Ranking neighborhood"><thead><tr><th scope="col">Rank</th><th scope="col">User</th>
      <th scope="col">Rating</th><th scope="col">Solved</th><th scope="col">Confidence</th></tr></thead><tbody>
      ${neighbors(above, "above")}${me ? row(me, true) : '<tr class="own"><td colspan="5">Your position is unavailable.</td></tr>'}${neighbors(below, "below")}
    </tbody></table></div></section>`;
  } else {
    content = `<section class="card" role="status">${escape(state.notice)}</section>`;
  }
  const loading = "loading" in state && state.loading;
  return { links, html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${viewId}';">
<title>NOCA Arena — My Ranking</title><style>
* { box-sizing: border-box; }
body { background: var(--vscode-editor-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family);
  font-size: var(--vscode-font-size); margin: 0; padding: 24px; line-height: 1.5; }
main { margin: 0 auto; max-width: 980px; display: grid; gap: 16px; }
header { display: flex; justify-content: space-between; align-items: end; flex-wrap: wrap; gap: 12px; }
h1 { margin: 0; font-size: 2em; } h2 { font-size: 1.2em; margin: 0 0 12px; overflow-wrap: anywhere; }
p { margin: 10px 0 0; } .muted { color: var(--vscode-descriptionForeground); }
.card { border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius: 8px;
  padding: 18px; background: var(--vscode-editorWidget-background); min-width: 0; }
.metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(110px,1fr)); gap: 12px; }
.metric { border: 1px solid var(--vscode-panel-border); padding: 12px; border-radius: 6px; }
.metric span { display: block; color: var(--vscode-descriptionForeground); } .metric strong { font-size: 1.6em; }
button { font: inherit; cursor: pointer; border: 1px solid transparent; }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
#refresh { padding: 6px 14px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-radius: 3px; }
#refresh:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); } #refresh:disabled { opacity: .65; cursor: default; }
.table-wrap { overflow-x: auto; margin-top: 12px; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: right; padding: 8px 10px; border-bottom: 1px solid var(--vscode-panel-border); }
th:nth-child(2) { text-align: left; min-width: 120px; overflow-wrap: anywhere; } thead { color: var(--vscode-descriptionForeground); }
.own { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); font-weight: bold; }
.own .muted { color: inherit; } .own .profile { color: inherit; }
.badge { display: inline-block; margin-left: 4px; padding: 1px 7px; border-radius: 8px; font-size: .85em;
  background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.profile { background: transparent; color: var(--vscode-textLink-foreground); text-align: left; padding: 0; overflow-wrap: anywhere; }
.profile:hover { text-decoration: underline; }
@media (max-width: 500px) { body { padding: 12px; } .card { padding: 12px; } }
</style></head><body><main><header><div><div class="muted">NOCA Arena · Personal ranking</div><h1>My Ranking</h1></div>
<button id="refresh" type="button"${loading ? " disabled" : ""}>Refresh</button></header>
${content}</main><script nonce="${viewId}">
const vscode = acquireVsCodeApi();
const viewId = ${JSON.stringify(viewId)};
document.getElementById('refresh').addEventListener('click', () => vscode.postMessage({type:'refresh', viewId}));
document.querySelectorAll('[data-profile]').forEach(button => button.addEventListener('click', () =>
  vscode.postMessage({type:'openProfile', viewId, index:Number(button.dataset.profile)})));
</script></body></html>` };
}
