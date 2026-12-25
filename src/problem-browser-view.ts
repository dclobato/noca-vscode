/** Static webview shell. Server values are rendered with textContent, never HTML. */
export function renderProblemBrowser(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>NOCA Arena: Problems</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size);
  color: var(--vscode-foreground); background: var(--vscode-editor-background); }
h1 { font-size: 24px; margin: 0 0 6px; }
.subtitle, .muted, small { color: var(--vscode-descriptionForeground); }
.subtitle { margin: 0 0 22px; }
.card { border: 1px solid var(--vscode-panel-border); border-radius: 9px; padding: 16px; }
.search-row, .filters, .toolbar, .paginator { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; }
.search-group { flex: 1 1 280px; }
label { display: grid; gap: 5px; font-size: 12px; }
input, select { min-height: 30px; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
  background: var(--vscode-input-background); color: var(--vscode-input-foreground); border-radius: 3px;
  padding: 5px 8px; font: inherit; }
input::placeholder { color: var(--vscode-input-placeholderForeground); }
button { min-height: 30px; font: inherit; border-radius: 4px; border: 1px solid transparent; padding: 5px 12px;
  cursor: pointer; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
button.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
button:disabled { opacity: .45; cursor: default; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
details { margin-top: 12px; }
summary { cursor: pointer; color: var(--vscode-textLink-foreground); width: fit-content; }
.filters { padding-top: 12px; }
.filters label { flex: 1 1 140px; min-width: 0; }
.toolbar { justify-content: space-between; margin: 18px 0 9px; align-items: center; }
.paginator { align-items: center; justify-content: flex-end; }
.table-wrap { overflow-x: auto; border: 1px solid var(--vscode-panel-border); border-radius: 6px; }
table { width: 100%; border-collapse: collapse; font-size: 12px; text-align: left; }
th { background: var(--vscode-editorWidget-background); white-space: nowrap; }
th, td { border-bottom: 1px solid var(--vscode-panel-border); padding: 9px 10px; vertical-align: middle; }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: var(--vscode-list-hoverBackground); }
.numeric { text-align: right; white-space: nowrap; }
.center { text-align: center; white-space: nowrap; }
.title { min-width: 160px; font-size: 13px; }
.source { min-width: 90px; }
.categories { min-width: 110px; }
.chip, .kind { display: inline-block; font-size: 11px; line-height: 1.5; border-radius: 10px; padding: 1px 7px;
  margin: 2px 3px 2px 0; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.favorite { color: var(--vscode-charts-red); font-size: 16px; }
.solved { color: var(--vscode-testing-iconPassed, var(--vscode-charts-green)); font-weight: 600; }
.problem-link { background: none; color: var(--vscode-textLink-foreground); padding: 0; min-height: 0; text-align: left; }
.problem-link:hover:not(:disabled) { background: transparent; text-decoration: underline; }
.difficulty-track { width: 74px; height: 6px; border-radius: 4px; background: var(--vscode-editorWidget-background);
  margin-top: 4px; overflow: hidden; }
.difficulty-fill { display: block; height: 100%; border-radius: 4px; background: var(--vscode-charts-blue); }
.difficulty-text { font-variant-numeric: tabular-nums; text-align: center; }
.error { color: var(--vscode-errorForeground); border: 1px solid var(--vscode-inputValidation-errorBorder, var(--vscode-panel-border));
  padding: 12px; margin: 10px 0; border-radius: 4px; }
.empty { text-align: center; padding: 26px; color: var(--vscode-descriptionForeground); }
[hidden] { display: none !important; }
footer { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
</style>
</head>
<body>
<header><h1>Problems</h1><p class="subtitle">NOCA Arena · Browse the problem catalogue</p></header>
<form id="filters" class="card">
  <div class="search-row">
    <label class="search-group">Search<input id="search" type="search" placeholder="Number, title, statement, author, source…"></label>
    <button class="primary" type="submit">Search</button>
    <button type="button" id="clear">Clear filters</button>
  </div>
  <details>
    <summary>More filters</summary>
    <div class="filters">
      <label>Categories (slugs, comma-separated)<input id="categories" placeholder="graphs, bfs"></label>
      <label>Collection (slug)<input id="collection" placeholder="All collections" list="collection-options"></label>
      <label>Language<select id="language"><option value="">All languages</option><option value="pt">Portuguese</option><option value="en">English</option><option value="es">Spanish</option></select></label>
      <label>Judge type<select id="judge"><option value="">All judge types</option><option value="standard">Standard</option><option value="interactive">Interactive</option><option value="checker">Output checker</option></select></label>
      <label>Source (exact match)<input id="source" list="source-options" placeholder="All sources"></label>
    </div>
    <datalist id="collection-options"></datalist><datalist id="source-options"><option value="__none__">No source</option></datalist>
  </details>
</form>
<div class="toolbar">
  <div id="summary" role="status" aria-live="polite">Loading problems…</div>
  <div class="paginator">
    <label>Sort by<select id="sort">
      <option value="">Automatic</option><option value="relevance">Relevance</option>
      <option value="number_asc">Number ↑</option><option value="number_desc">Number ↓</option>
      <option value="title_asc">Title A–Z</option><option value="title_desc">Title Z–A</option>
      <option value="source_asc">Source A–Z</option><option value="source_desc">Source Z–A</option>
      <option value="solvers_desc">User solves ↓</option><option value="solvers_asc">User solves ↑</option>
      <option value="favorites_desc">Favorites ↓</option><option value="favorites_asc">Favorites ↑</option>
      <option value="rating_asc">Difficulty ↑</option><option value="rating_desc">Difficulty ↓</option>
    </select></label>
    <label>Page size<select id="limit"><option>10</option><option selected>25</option><option>50</option><option>100</option></select></label>
  </div>
</div>
<p id="error" class="error" role="alert" hidden></p>
<div class="table-wrap">
  <table aria-label="Arena problems">
    <thead><tr><th class="center" aria-label="Favorite">♥</th><th>#</th><th>Title</th><th>Source</th><th>Categories</th>
      <th class="numeric">User solves</th><th class="numeric">AC rate</th><th class="numeric">Favorites</th>
      <th class="center">Solved?</th><th class="center">Difficulty</th></tr></thead>
    <tbody id="rows"><tr><td colspan="10" class="empty">Loading problems…</td></tr></tbody>
  </table>
</div>
<footer><span id="range" class="muted"></span><div class="paginator"><button id="previous" disabled>Previous</button>
  <span id="page" aria-live="polite"></span><button id="next" disabled>Next</button></div></footer>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const byId = id => document.getElementById(id);
  let offset = 0, total = 0, limit = 25, busy = false, activeQuery = null, requestId = 0;
  function queryFromForm() {
    const text = id => byId(id).value.trim() || undefined;
    return { search: text('search'), category_slugs: byId('categories').value.split(',').map(s => s.trim()).filter(Boolean),
      collection: text('collection'), language: text('language'), judge_type: text('judge'), source: text('source'),
      sort_by: text('sort'), limit: Number(byId('limit').value), offset: 0 };
  }
  function updateControls() {
    byId('previous').disabled = busy || offset === 0;
    byId('next').disabled = busy || offset + limit >= total;
  }
  function request(reset) {
    if (reset || !activeQuery) { activeQuery = queryFromForm(); }
    busy = true;
    byId('error').hidden = true;
    byId('summary').textContent = 'Loading problems…';
    byId('rows').replaceChildren();
    empty('Loading problems…'); updateControls();
    vscode.postMessage({ type: 'search', requestId: ++requestId, query: { ...activeQuery, offset: reset ? 0 : offset } });
  }
  function cell(row, text, css) {
    const td = document.createElement('td');
    td.textContent = text == null ? '—' : String(text);
    if (css) td.className = css;
    row.append(td); return td;
  }
  function empty(text) {
    const tr = document.createElement('tr');
    const td = cell(tr, text, 'empty'); td.colSpan = 10;
    byId('rows').append(tr);
  }
  function chip(text, css) {
    const span = document.createElement('span');
    span.textContent = text; span.className = css || 'chip'; return span;
  }
  function addOption(id, value, label) {
    const list = byId(id);
    if (Array.from(list.options).some(option => option.value === value)) return;
    const item = document.createElement('option'); item.value = value; item.label = label; list.append(item);
  }
  function showPage(data) {
    busy = false; total = data.total; offset = data.offset; limit = data.limit;
    byId('rows').replaceChildren();
    byId('summary').textContent = total.toLocaleString() + (total === 1 ? ' problem' : ' problems');
    byId('range').textContent = data.items.length ? 'Showing ' + (offset + 1) + '–' + (offset + data.items.length) + ' of ' + total : '';
    byId('page').textContent = total ? 'Page ' + (Math.floor(offset / limit) + 1) + ' of ' + Math.ceil(total / limit) : '';
    if (!data.items.length) empty('No problems found.');
    for (const problem of data.items) {
      const row = document.createElement('tr');
      const fav = cell(row, problem.is_favorite ? '♥' : '', 'center favorite');
      if (problem.is_favorite) fav.title = 'Favorited';
      cell(row, problem.arena_number, 'numeric');
      const title = cell(row, '', 'title');
      const link = document.createElement('button');
      link.type = 'button'; link.className = 'problem-link'; link.textContent = problem.title;
      link.title = 'Open statement in VS Code';
      link.addEventListener('click', () => vscode.postMessage({type:'openProblem', arena_number:problem.arena_number}));
      title.append(link);
      const browser = document.createElement('button');
      browser.type = 'button'; browser.textContent = '↗'; browser.className = 'problem-link';
      browser.title = 'Open in Arena browser'; browser.setAttribute('aria-label', 'Open problem in browser');
      browser.addEventListener('click', () => vscode.postMessage({type:'openProblemInBrowser', arena_number:problem.arena_number}));
      title.append(document.createTextNode(' '), browser);
      const editorial = document.createElement('button');
      editorial.type = 'button'; editorial.textContent = 'Editorial'; editorial.className = 'problem-link';
      editorial.title = 'Check editorial access in Arena';
      editorial.addEventListener('click', () => vscode.postMessage({type:'openEditorial', arena_number:problem.arena_number}));
      title.append(document.createTextNode(' '), editorial);
      if (problem.judge_type !== 'standard') title.append(chip(problem.judge_type === 'interactive' ? 'Interactive' : 'Checker', 'kind'));
      const meta = [problem.author, problem.collection && problem.collection.name, problem.statement_language && problem.statement_language.toUpperCase()].filter(Boolean);
      if (meta.length) { const sub = document.createElement('small'); sub.textContent = meta.join(' · '); title.append(document.createElement('br'), sub); }
      cell(row, problem.source, 'source');
      const cats = cell(row, '', 'categories');
      for (const category of problem.categories) {
        const badge = chip(category.name); badge.title = category.slug; cats.append(badge);
      }
      if (problem.collection) addOption('collection-options', problem.collection.slug, problem.collection.name);
      if (problem.source) addOption('source-options', problem.source, problem.source);
      const count = cell(row, problem.solved_users, 'numeric');
      if (problem.attempted_users !== null) count.title = problem.attempted_users + ' users attempted';
      cell(row, problem.ac_rate === null ? null : Math.round(problem.ac_rate * 100) + '%', 'numeric');
      cell(row, problem.favorite_users, 'numeric');
      const solved = cell(row, problem.is_solved ? '✓' : '', 'center solved'); if (problem.is_solved) solved.title = 'Solved';
      const difficulty = cell(row, '', 'center'); const rating = problem.difficulty;
      const text = document.createElement('div'); text.className = 'difficulty-text';
      text.textContent = rating.value === null ? '—' : (rating.state === 'estimated' ? '~' : '') + rating.value.toFixed(1);
      difficulty.append(text); difficulty.title = rating.state;
      if (rating.state === 'measured' && rating.value !== null) {
        const track = document.createElement('div'); track.className = 'difficulty-track';
        const bar = document.createElement('span'); bar.className = 'difficulty-fill';
        bar.style.width = rating.value * 10 + '%'; track.append(bar); difficulty.append(track);
      }
      byId('rows').append(row);
    }
    updateControls();
  }
  byId('filters').addEventListener('submit', event => { event.preventDefault(); request(true); });
  byId('clear').addEventListener('click', () => { byId('filters').reset(); byId('sort').value = ''; byId('limit').value = '25'; request(true); });
  byId('sort').addEventListener('change', () => request(true));
  byId('limit').addEventListener('change', () => request(true));
  byId('previous').addEventListener('click', () => { if (!busy && offset > 0) { offset = Math.max(0, offset - limit); request(false); } });
  byId('next').addEventListener('click', () => { if (!busy && offset + limit < total) { offset += limit; request(false); } });
  window.addEventListener('message', event => {
    const message = event.data;
    if (message.requestId !== requestId) return;
    if (message.type === 'page') showPage(message.data);
    if (message.type === 'error') {
      busy = false; total = 0; offset = 0;
      byId('error').textContent = message.message; byId('error').hidden = false;
      byId('summary').textContent = 'Unable to load problems'; byId('range').textContent = ''; byId('page').textContent = '';
      byId('rows').replaceChildren(); empty(message.retryLater ? 'Wait before searching again.' : 'Adjust the filters or retry the search.'); updateControls();
    }
  });
  request(true);
})();
</script>
</body>
</html>`;
}
