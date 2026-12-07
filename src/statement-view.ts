import { StatementPreview } from "./problem-package";

interface Assets {
  cspSource: string;
  nonce: string;
  uri: (path: string) => string;
}

function htmlText(text: string): string {
  return text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** The package is serialized only as inert JSON, never script source or HTML. */
export function renderStatementView(pkg: StatementPreview, assets: Assets, localWorkspace = false, hasSolution = false): string {
  const { cspSource, nonce, uri } = assets;
  const script = (path: string) => `<script nonce="${htmlText(nonce)}" src="${htmlText(uri(path))}" defer></script>`;
  const data = JSON.stringify(pkg).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${htmlText(nonce)}' 'wasm-unsafe-eval'; style-src ${htmlText(cspSource)} 'unsafe-inline'; font-src ${htmlText(cspSource)}; img-src data:; connect-src ${htmlText(cspSource)}; worker-src blob:;">
<title>${htmlText(pkg.context.title)}</title>
<link rel="stylesheet" href="${htmlText(uri("vendor/katex.min.css"))}">
<link rel="stylesheet" href="${htmlText(uri("statement.css"))}">
${script("vendor/marked.min.js")}
${script("vendor/purify.min.js")}
${script("markdown-directives.js")}
${script("noca-math-shield.js")}
${script("vendor/katex.min.js")}
${script("vendor/auto-render.min.js")}
${script("vendor/mermaid.tiny.js")}
${script("statement.js")}
</head>
<body>
<main>
  <header class="problem-header">
    <p class="eyebrow">NOCA Arena · Problem <span id="problem-number"></span></p>
    <h1 id="problem-title"></h1>
    <div id="problem-meta"></div>
    <section id="assignment-context" class="assignment-context" aria-label="Class assignments" hidden></section>
    ${localWorkspace ? `<p class="muted">Local workspace snapshot · available offline</p>
    <div class="workspace-actions"><button id="refresh-context" type="button">Refresh Arena Context</button>
    ${hasSolution ? '<button id="submit-solution" type="button">Submit Solution</button>' : ""}
    <span id="context-status" role="status" aria-live="polite"></span>
    <span id="submission-status" role="status" aria-live="polite"></span></div>` : ""}
    <div class="workspace-actions"${localWorkspace ? " hidden" : ""}>
      <button id="prepare-workspace" type="button">Prepare Workspace</button>
      <span id="workspace-status" role="status" aria-live="polite"></span>
    </div>
  </header>
  <figure id="problem-image" hidden><img id="image" alt="Problem illustration"></figure>
  <article id="statement" class="noca-markdown" aria-label="Problem statement"></article>
  <section class="examples" id="examples" hidden><h2>Examples</h2><div id="example-list"></div></section>
  <p id="preview-note" class="muted" hidden></p>
  <p id="render-note" role="status" class="muted" hidden></p>
</main>
<script type="application/json" id="package-data">${data}</script>
<div id="renderer-assets" data-viz="${htmlText(uri("vendor/viz-global.js"))}" hidden></div>
</body>
</html>`;
}
