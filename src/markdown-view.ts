export interface MarkdownAssets {
  cspSource: string;
  nonce: string;
  uri: (path: string) => string;
}

export function htmlText(text: string): string {
  return text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** JSON embedded in script[type=application/json] must never terminate that element. */
export function inertJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

/** Shared offline rendering resources: no server- or Markdown-supplied URL. */
export function markdownHead(title: string, assets: MarkdownAssets, entry: "statement.js" | "editorial.js"): string {
  const { cspSource, nonce, uri } = assets;
  const script = (path: string) => `<script nonce="${htmlText(nonce)}" src="${htmlText(uri(path))}" defer></script>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${htmlText(nonce)}' 'wasm-unsafe-eval'; style-src ${htmlText(cspSource)} 'unsafe-inline'; font-src ${htmlText(cspSource)}; img-src data:; connect-src ${htmlText(cspSource)}; worker-src blob:;">
<title>${htmlText(title)}</title>
<link rel="stylesheet" href="${htmlText(uri("vendor/katex.min.css"))}">
<link rel="stylesheet" href="${htmlText(uri("statement.css"))}">
${script("vendor/marked.min.js")}
${script("vendor/purify.min.js")}
${script("markdown-directives.js")}
${script("noca-math-shield.js")}
${script("vendor/katex.min.js")}
${script("vendor/auto-render.min.js")}
${script("vendor/mermaid.tiny.js")}
${script("markdown-renderer.js")}
${script(entry)}
</head>`;
}

export function rendererAssetNode(assets: MarkdownAssets): string {
  return `<div id="renderer-assets" data-viz="${htmlText(assets.uri("vendor/viz-global.js"))}" hidden></div>`;
}
