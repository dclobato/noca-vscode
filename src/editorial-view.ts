import { ProblemEditorial } from "./api-contract";
import { htmlText, inertJson, markdownHead, MarkdownAssets, rendererAssetNode } from "./markdown-view";

/** The server response is inert JSON; only the shared offline renderer consumes its Markdown. */
export function renderEditorialView(editorial: ProblemEditorial, assets: MarkdownAssets): string {
  return `${markdownHead(editorial.title, assets, "editorial.js")}
<body><main>
  <header class="problem-header">
    <p class="eyebrow">NOCA Arena · Editorial for problem <span id="problem-number"></span></p>
    <h1 id="problem-title"></h1>
    <p class="muted">Authorized by Arena for this request. Links and images are shown only as inert text; external resources are not loaded.</p>
  </header>
  <article id="editorial" class="noca-markdown" aria-label="Editorial"></article>
  <p id="render-note" role="status" class="muted" hidden></p>
</main>
<script type="application/json" id="editorial-data">${inertJson(editorial)}</script>
${rendererAssetNode(assets)}
</body></html>`;
}

export function renderEditorialNotice(arenaNumber: number, message: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>body{padding:28px;font-family:var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editor-background)}p{overflow-wrap:anywhere}</style></head>
<body><h1>Editorial · NOCA #${arenaNumber}</h1><p role="status">${htmlText(message)}</p></body></html>`;
}
