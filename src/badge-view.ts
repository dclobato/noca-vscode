import { EarnedBadge, MyBadges } from "./api-contract";

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]!));
const date = (value: string | null): string => value === null ? "Not available" :
  new Date(value).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");

export type BadgeAction = "openProblem" | "openVerdict" | "retrieveSource";
export type BadgeReference = Pick<EarnedBadge, "arena_number" | "submission_id">;
export type BadgeViewState = { badges: MyBadges; images: ReadonlyMap<string, string> } | { notice: string; loading?: boolean };

/** The webview gets no server URLs, credentials or submission UUIDs. */
export function renderBadges(viewId: string, state: BadgeViewState): { html: string; references: BadgeReference[] } {
  const references: BadgeReference[] = [];
  const imageData: string[] = [];
  const imageIndexes = new Map<string, number>();
  let content: string;
  if ("badges" in state) {
    const { computed_at, total, items } = state.badges;
    const card = (badge: EarnedBadge): string => {
      const index = references.push({ arena_number: badge.arena_number, submission_id: badge.submission_id }) - 1;
      const image = badge.image_url ? state.images.get(badge.image_url) : undefined;
      const png = image && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image) ? image : undefined;
      let imageIndex = png ? imageIndexes.get(png) : undefined;
      // Embed each distinct data URI only once, even if many badges share it.
      if (png && imageIndex === undefined) {
        imageIndex = imageData.push(png) - 1;
        imageIndexes.set(png, imageIndex);
      }
      const button = (action: BadgeAction, label: string, capability: string) =>
        `<button type="button" class="action" data-action="${action}" data-index="${index}" title="Requires ${capability}">${escape(label)}</button>`;
      return `<article class="badge-card"><div class="art"><span class="fallback"${imageIndex !== undefined ? ' hidden' : ""}><span aria-hidden="true">★</span><small>Image unavailable</small></span>
        ${imageIndex !== undefined ? `<img alt="" data-image="${imageIndex}" width="96" height="96">` : ""}</div>
        <div class="detail"><h2>${escape(badge.name)}</h2><p class="description">${escape(badge.description)}</p>
        <p class="date"><span>Awarded</span> ${escape(date(badge.awarded_at))}</p>
        <div class="actions">${badge.arena_number !== null ? button("openProblem", `Problem #${badge.arena_number}`, "problems:package") : ""}
        ${badge.submission_id !== null ? button("openVerdict", "View verdict", "submissions:verdict") +
          button("retrieveSource", "Retrieve source", "submissions:source") : ""}</div></div></article>`;
    };
    content = `<section class="summary" aria-label="Current achievements"><div class="count"><strong>${total}</strong><span>current achievement${total === 1 ? "" : "s"}</span></div>
      <div><h2>Badge processing reference</h2><p class="watermark">${escape(date(computed_at))}</p>
      <p class="muted">Durable processing watermark; it may remain unchanged between cycles. It is not an award time or the exact time a badge cycle finished.</p></div></section>
      ${items.length ? `<section class="cards" aria-label="Earned badges">${items.map(card).join("")}</section>
      <p class="muted footnote">Problem, verdict and source actions require their own token capabilities; Arena checks each request.</p>` :
      '<section class="empty" role="status"><h2>No achievements yet</h2><p>Your currently earned badges will appear here.</p></section>'}`;
  } else {
    content = `<section class="empty" role="status">${escape(state.notice)}</section>`;
  }
  const loading = "loading" in state && state.loading;
  return { references, html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${viewId}';">
<title>NOCA Arena — My Badges</title><style>
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { background: var(--vscode-editor-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family);
  font-size: var(--vscode-font-size); margin: 0; padding: 24px; line-height: 1.5; }
main { margin: 0 auto; max-width: 1050px; display: grid; gap: 16px; }
header { display: flex; justify-content: space-between; align-items: end; flex-wrap: wrap; gap: 12px; }
h1 { margin: 0; font-size: 2em; } h2 { font-size: 1.16em; margin: 0; overflow-wrap: anywhere; } p { margin: 4px 0; overflow-wrap: anywhere; }
.muted { color: var(--vscode-descriptionForeground); }
.summary, .empty, .badge-card { border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius: 8px;
  padding: 18px; background: var(--vscode-editorWidget-background); min-width: 0; }
.summary { display: flex; flex-wrap: wrap; gap: 16px 30px; align-items: center; }
.summary > div:last-child { flex: 1 1 240px; }
.count { min-width: 125px; padding-right: 20px; border-right: 1px solid var(--vscode-panel-border); }
.count strong { font-size: 2.8em; line-height: 1.1; font-variant-numeric: tabular-nums; display: block; }
.count span { color: var(--vscode-descriptionForeground); }
.watermark { font-weight: 600; font-variant-numeric: tabular-nums; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 330px), 1fr)); gap: 14px; }
.badge-card { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 14px; align-items: start; }
.art { width: 96px; height: 96px; display: grid; place-items: center; }
.art img { object-fit: contain; display: block; width: 96px; height: 96px; }
.fallback { width: 96px; height: 96px; display: flex; flex-direction: column; align-items: center; justify-content: center;
  border: 1px dashed var(--vscode-panel-border); border-radius: 8px; color: var(--vscode-descriptionForeground); text-align: center; padding: 4px; }
.fallback > span { font-size: 2em; } .fallback small { font-size: .8em; }
.description { margin: 6px 0 10px; } .date { font-size: .9em; color: var(--vscode-descriptionForeground); overflow-wrap: anywhere; }
.date span { font-weight: 600; margin-right: .3em; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
button { font: inherit; cursor: pointer; border: 1px solid transparent; border-radius: 3px; }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
#refresh { padding: 6px 14px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
#refresh:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); } #refresh:disabled { opacity: .65; cursor: default; }
.action { padding: 4px 8px; color: var(--vscode-button-secondaryForeground, var(--vscode-foreground)); background: var(--vscode-button-secondaryBackground, transparent);
  border-color: var(--vscode-button-border, var(--vscode-panel-border)); text-align: left; font-size: .9em; }
.action:hover { background: var(--vscode-button-secondaryHoverBackground, var(--vscode-list-hoverBackground)); }
.footnote { font-size: .9em; } @media(max-width: 440px) { body { padding: 12px; } .badge-card,.summary,.empty { padding: 12px; } .count { border: none; } }
</style></head><body><main><header><div><div class="muted">NOCA Arena · Achievements</div><h1>My Badges</h1></div>
<button id="refresh" type="button"${loading ? " disabled" : ""}>Refresh</button></header>
${content}</main><script nonce="${viewId}">
const vscode = acquireVsCodeApi();
const viewId = ${JSON.stringify(viewId)};
const imageData = ${JSON.stringify(imageData)};
document.getElementById('refresh').addEventListener('click', () => vscode.postMessage({type:'refresh', viewId}));
document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () =>
  vscode.postMessage({type:button.dataset.action, viewId, index:Number(button.dataset.index)})));
document.querySelectorAll('.art img').forEach(img => {
  const fallback = () => { img.hidden = true; img.parentElement.querySelector('.fallback').hidden = false; };
  img.addEventListener('error', fallback, {once:true});
  img.src = imageData[Number(img.dataset.image)];
  if (img.complete && img.naturalWidth === 0) fallback();
});
</script></body></html>` };
}
