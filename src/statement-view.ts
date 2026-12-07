import { StatementPreview } from "./problem-package";
import { htmlText, inertJson, markdownHead, MarkdownAssets, rendererAssetNode } from "./markdown-view";

function editorialHint(pkg: StatementPreview): string {
  const available = pkg.context.editorial_available;
  const generated = pkg.context.generated_at;
  const date = generated && Number.isFinite(Date.parse(generated)) ? " (" + new Date(generated).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC") + ")" : "";
  const state = available === undefined ? "Availability not recorded in this package." :
    available ? "Package snapshot" + date + ": editorial was available." : "Package snapshot" + date + ": editorial was not available.";
  return state + " Arena checks access again when opened.";
}

/** The package is serialized only as inert JSON, never script source or HTML. */
export function renderStatementView(pkg: StatementPreview, assets: MarkdownAssets, localWorkspace = false, hasSolution = false,
                                    hasEditorialAction = false): string {
  return `${markdownHead(pkg.context.title, assets, "statement.js")}
<body>
<main>
  <header class="problem-header">
    <p class="eyebrow">NOCA Arena · Problem <span id="problem-number"></span></p>
    <h1 id="problem-title"></h1>
    <div id="problem-meta"></div>
    ${hasEditorialAction ? `<div class="workspace-actions"><button type="button" id="open-editorial">Open Editorial</button>
    <span id="editorial-hint" class="muted">${htmlText(editorialHint(pkg))}</span></div>` : ""}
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
<script type="application/json" id="package-data">${inertJson(pkg)}</script>
${rendererAssetNode(assets)}
</body>
</html>`;
}
