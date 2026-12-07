# Offline renderer and upstream version pins

The Arena's competitor package contains data only. The extension builds and
ships the rendering libraries itself; it does not fetch JS/CSS from the Arena
server or a CDN at runtime. The ZIP reader is local Node.js code. Statement
previews, sample explanations and authorized editorial previews use the
same Markdown/KaTeX/diagram pipeline.

## Source of truth

Open the **local NOCA checkout** and inspect the `[tool.assets]` section of
`pyproject.toml`. The corresponding entries in this extension's
`package.json` are exact npm devDependency versions, with no caret or tilde:

| NOCA key | npm package | Current pin |
| --- | --- | --- |
| marked | marked | 15.0.12 |
| dompurify | dompurify | 3.3.3 |
| katex | katex | 0.16.45 |
| mermaid | @mermaid-js/tiny | 11.14.0 |
| viz | @viz-js/viz | 3.31.0 |

Check alignment from the root of the extension:

```sh
npm run check:arena-assets -- ../noca
# Or pass another local checkout or its pyproject.toml:
npm run check:arena-assets -- /path/to/noca/pyproject.toml
```

The script only reads the supplied local path; it does not clone, fetch,
contact a remote repository, or modify either project. It prints both sets of
versions and exits nonzero on any mismatch. The NOCA checkout must be the
revision whose rendering behavior the extension is targeting.

## Updating a pin

1. Read the updated NOCA `[tool.assets]` pins and run the comparison above.
2. Update the corresponding package(s) in `package.json` and
   `package-lock.json` together using npm (example, replacing VERSION):
   `npm install --save-dev --save-exact katex@VERSION`.
   Use the npm package names in the table, not the NOCA key names.
3. Run the comparison again, `npm ci`, `npm test`, and build the VSIX.
4. Validate text, tables, inline/display math, Mermaid, DOT/Graphviz, and
   explanations using real public Arena problem packages in the extension.
   Review security advisories when changing versions; don't silently update a
   pin independently of NOCA.

The NOCA-specific helper scripts `media/markdown-directives.js` and
`media/noca-math-shield.js` are vendored from the corresponding files in the
NOCA checkout's `shared/static/js/` directory (initial source revision
`f826f234`). Review upstream changes to those two files when updating the
renderer, copy the compatible revisions, and test parity; the script above
compares library versions, not the helper source code.

## Build and packaging

`npm ci` reproduces versions and integrity hashes locked by the extension.
`npm run prepare:renderer` copies the browser distributions and KaTeX fonts
into generated `media/vendor/`; this runs automatically before compile/watch.
The generated folder is not committed to Git, but is included in the VSIX.
Only the browser distributions, fonts, attribution material and the ZIP reader
runtime dependency are packaged; development dependencies stay out of the VSIX.

The shared pipeline in `media/markdown-renderer.js` and the shared
webview assets in `src/markdown-view.ts` serve both statement and editorial
views. The editorial has its own entry script and inert JSON payload, not a
simulated competitor package. The webview loads assets from the extension's own media directory, not from
`statement.md` or a server-provided URL. Its CSP restricts scripts to the
extension's nonce, network access to the extension resource origin, fonts
to bundled resources, and images to inert data URLs. Markdown is parsed,
math spans restored, then sanitized with an explicit tag/attribute allowlist and reconstructed as
an inert DOM tree without copying URL-bearing or active attributes. External
Markdown links and images are not interactive or automatically fetched.
The editorial preview replaces them with inert text markers (including image
alt text); the statement preview retains its existing behavior.
The shared NOCA Markdown directives only affect presentation (paragraph and
table alignment, borders, and escaped dollars); no directive resolves paths,
samples or package assets, so they also apply to editorials.
Diagrams are rendered as sanitized SVG images; Mermaid uses strict settings;
Graphviz runs in a bounded worker and retains source on failure. No package
scripts are loaded or executed. The preview is in memory. **Prepare Workspace** explicitly downloads the
complete ZIP again and imports its public files into a new local directory;
no ZIP or credentials are saved. The association file retains the dated
class assignment and free-practice snapshot so it is visible offline.

## Real-browser smoke test

The automated Node suite checks the CSP, inert JSON and deferred-script
loading order. For a real-DOM regression check after changing the renderer,
run the optional smoke test with a local Chromium or Chrome executable:

```sh
npm run check:renderer-smoke -- /path/to/chromium
```

It starts a temporary loopback server for the bundled assets and fabricated
`tests/fixtures/editorial.json` / `package-standard.zip` fixtures, uses the
browser's local DevTools protocol and leaves its browser sandbox enabled.
Verify Markdown/code/tables, KaTeX, Mermaid, Graphviz, a presentation
directive, invalid-diagram fallback, link and image placeholders, no
active fixture HTML, no external requests or leaked diagram diagnostics,
and the existing statement view. No live Arena, token or new npm dependency
is used.
