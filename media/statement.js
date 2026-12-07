/* global marked, DOMPurify, NocaMathShield, NocaMarkdownDirectives, renderMathInElement, mermaid */
(function () {
  'use strict';
  const data = JSON.parse(document.getElementById('package-data').textContent);
  const byId = id => document.getElementById(id);
  const context = data.context;
  const workspaceButton = byId('prepare-workspace');
  if (!workspaceButton.closest('.workspace-actions').hidden && typeof acquireVsCodeApi === 'function') {
    const vscode = acquireVsCodeApi();
    workspaceButton.addEventListener('click', () => {
      workspaceButton.disabled = true;
      byId('workspace-status').textContent = 'Choose a folder…';
      vscode.postMessage({ type: 'prepareWorkspace' });
    });
    window.addEventListener('message', event => {
      const message = event.data;
      if (!message || message.type !== 'workspaceStatus') return;
      if (message.message || !message.done) byId('workspace-status').textContent = message.message || '';
      if (message.done) workspaceButton.disabled = false;
    });
  } else { workspaceButton.disabled = true; }
  const refreshButton = byId('refresh-context');
  if (refreshButton && typeof acquireVsCodeApi === 'function') {
    const vscode = acquireVsCodeApi();
    const submitButton = byId('submit-solution');
    if (submitButton) {
      submitButton.addEventListener('click', () => {
        submitButton.disabled = true;
        byId('submission-status').textContent = 'Preparing submission…';
        vscode.postMessage({ type: 'submitWorkspaceSolution' });
      });
      window.addEventListener('message', event => {
        const message = event.data;
        if (!message || message.type !== 'submissionStatus') return;
        byId('submission-status').textContent = message.message || '';
        submitButton.disabled = false;
      });
    }
    refreshButton.addEventListener('click', () => {
      refreshButton.disabled = true;
      byId('context-status').textContent = 'Updating Arena context…';
      vscode.postMessage({ type: 'refreshWorkspaceContext' });
    });
    window.addEventListener('message', event => {
      const message = event.data;
      if (!message || message.type !== 'contextStatus') return;
      byId('context-status').textContent = message.message || '';
      refreshButton.disabled = false;
    });
  }
  const markdownOptions = {
    ALLOWED_TAGS: ['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b',
      'em', 'i', 'del', 's', 'u', 'sub', 'sup', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li',
      'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'div', 'span'],
    ALLOWED_ATTR: ['class', 'align', 'start', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true
  };
  function element(tag, text, css) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (css) node.className = css;
    return node;
  }
  function toMarkdown(container, source) {
    const shield = NocaMathShield.shieldMathSpans(source);
    const prepared = NocaMarkdownDirectives.prepareMarkdown(shield.markdown);
    const parsed = marked.parse(prepared, { breaks: true, gfm: true });
    const sanitized = DOMPurify.sanitize(NocaMathShield.restoreMathSpans(parsed, shield.spans), markdownOptions);
    // Rebuild a strictly inert HTML tree instead of reparsing a sanitizer string
    // into a live DOM. Never copy URLs, event handlers, ids, style or custom elements.
    const allowed = new Set(markdownOptions.ALLOWED_TAGS);
    let count = 0;
    function copy(node, target, depth) {
      if (++count > 100000 || depth > 100) throw Error('Markdown exceeds the preview complexity limit');
      if (node.nodeType === Node.TEXT_NODE) { target.append(document.createTextNode(node.textContent)); return; }
      if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
      const tag = node.localName;
      if (!allowed.has(tag)) return;
      const safe = document.createElement(tag);
      for (const attr of markdownOptions.ALLOWED_ATTR) {
        const value = node.getAttribute(attr);
        if (value === null) continue;
        if (attr === 'class') {
          for (const token of value.split(/\s+/)) {
            if (/^(?:language|lang)-[a-zA-Z0-9_+.-]+$/.test(token)) safe.classList.add(token);
          }
        } else if (attr === 'align' ? /^(?:left|center|right)$/.test(value) : /^\d{1,6}$/.test(value)) {
          safe.setAttribute(attr, value);
        }
      }
      for (const child of node.childNodes) copy(child, safe, depth + 1);
      target.append(safe);
    }
    const safe = document.createDocumentFragment();
    for (const child of sanitized.childNodes) copy(child, safe, 0);
    container.replaceChildren(safe);
  }
  function showAssignments() {
    const section = byId('assignment-context');
    if (!Array.isArray(context.problem_sets)) {
      if (refreshButton) {
        section.append(element('p', 'Class assignment information is not available in this older workspace. Refresh Arena Context to update it.', 'assignment-help'));
        section.hidden = false;
      }
      return;
    }
    if (!context.problem_sets.length) return;
    const pending = context.problem_sets.filter(set => set.is_accepting && !set.is_solved_in_set).length;
    const heading = element('h2', 'Class assignments');
    if (pending) heading.append(element('span', pending + ' pending', 'assignment-count'));
    section.append(heading);
    for (const set of context.problem_sets) {
      const card = element('article', undefined, 'assignment-card');
      const info = element('div', undefined, 'assignment-info');
      info.append(element('h3', set.name),
        element('p', set.class.name + ' · ' + set.class.teacher.fullname, 'muted'));
      const details = element('div', undefined, 'assignment-details');
      const date = value => value ? new Date(value).toLocaleString() : 'No deadline';
      if (set.starts_on) details.append(element('span', 'Starts: ' + date(set.starts_on)));
      details.append(element('span', 'Due: ' + date(set.deadline)),
        element('span', 'Set progress: ' + set.solved_count + ' / ' + set.problem_count));
      if (set.best_verdict_in_set) details.append(element('span', 'Best verdict: ' + set.best_verdict_in_set));
      info.append(details);
      const badges = element('div', undefined, 'assignment-badges');
      badges.append(element('span', set.is_solved_in_set ? 'Solved in this list' : 'Not solved in this list',
        'assignment-badge ' + (set.is_solved_in_set ? 'assignment-solved' : 'assignment-unsolved')));
      const future = set.starts_on && Date.parse(set.starts_on) > Date.now();
      const state = set.is_accepting ? 'Accepting submissions' : future ? 'Not started' : 'Not accepting submissions';
      badges.append(element('span', state, 'assignment-badge'));
      card.append(info, badges);
      section.append(card);
    }
    if (context.free_practice === true) {
      section.append(element('p', 'Free-practice submissions do not count toward these class assignments.', 'assignment-help'));
    } else if (context.free_practice === false) {
      section.append(element('p', 'Free practice is unavailable for this problem.', 'assignment-help'));
    }
    if (refreshButton && context.generated_at) {
      section.append(element('p', 'Snapshot from ' + new Date(context.generated_at).toLocaleString() +
        ' — refresh to check current assignment status. Submission eligibility is revalidated by Arena.', 'assignment-help'));
    }
    section.hidden = false;
  }
  function showFields() {
    byId('problem-number').textContent = '#' + context.arena_number;
    byId('problem-title').textContent = context.title;
    const meta = byId('problem-meta');
    const judge = { standard: 'Standard judge', interactive: 'Interactive', checker: 'Output checker' }[context.judge_type];
    [judge, 'Time limit: ' + context.limits.time_limit_ms + ' ms',
      'Memory limit: ' + context.limits.memory_limit_kb + ' KB',
      context.statement_language && context.statement_language.toUpperCase()].filter(Boolean)
      .forEach(text => meta.append(element('span', text)));
    if (data.image && /^image\/(png|jpeg|gif|webp)$/.test(data.image.mime) &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(data.image.base64)) {
      byId('image').src = 'data:' + data.image.mime + ';base64,' + data.image.base64;
      byId('problem-image').hidden = false;
    }
    if (data.omittedMembers) {
      byId('preview-note').textContent = 'Some large package members are omitted from this preview.';
      byId('preview-note').hidden = false;
    }
    showAssignments();
    toMarkdown(byId('statement'), data.statement);
    const list = byId('example-list');
    for (const example of data.examples) {
      const card = element('article', undefined, 'example');
      card.append(element('h3', (example.interaction ? 'Sample interaction ' : 'Example ') + example.ordinal));
      const grid = element('div', undefined, 'example-grid');
      for (const [key, label] of [['input', 'Input'], ['output', 'Output']]) {
        if (example[key] === undefined) continue;
        const section = element('div');
        section.append(element('div', label, 'example-label'), element('pre', example[key]));
        grid.append(section);
      }
      if (example.interaction) {
        const table = element('table', undefined, 'interaction-table');
        const rows = element('tbody');
        for (const turn of example.interaction.lines) {
          const side = turn.dir === 'validator' ? 'Validator' : 'User';
          const row = element('tr', undefined, 'interaction-' + turn.dir);
          const name = element('th', side); name.scope = 'row';
          row.append(name, element('td', turn.line, 'interaction-line'));
          rows.append(row);
        }
        table.append(rows); card.append(table);
        if (example.interaction.truncated) card.append(element('p', 'Transcript truncated.', 'muted'));
      } else {
        card.append(grid);
      }
      if (example.explanation !== undefined) {
        const explanation = element('div', undefined, 'noca-markdown');
        explanation.append(element('h4', 'Explanation'));
        const body = element('div');
        toMarkdown(body, example.explanation);
        explanation.append(body); card.append(explanation);
      }
      list.append(card);
    }
    byId('examples').hidden = !data.examples.length;
  }
  function svgImage(svg, name) {
    // Use the inert image context: no diagram scripts, HTML, links or network actions.
    const clean = DOMPurify.sanitize(svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ['script', 'foreignObject', 'a', 'image'],
      FORBID_ATTR: ['href', 'xlink:href']
    });
    if (!clean.includes('<svg')) throw Error('Invalid SVG');
    const figure = element('figure', undefined, 'diagram');
    const img = element('img');
    img.alt = name; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(clean);
    figure.append(img); return figure;
  }
  function fallback(code, message) {
    code.parentElement.after(element('p', message + ' — source shown above.', 'diagram-fallback'));
  }
  let vizSource;
  function graphvizWorker() {
    // VS Code webviews require a blob worker. Only a bundled extension asset is fetched.
    vizSource ||= fetch(byId('renderer-assets').dataset.viz).then(response => {
      if (!response.ok) throw Error('Graphviz asset missing');
      return response.text();
    });
    return vizSource.then(source => {
      const workerCode = source + '\n;self.onmessage=async function(event){try{const viz=await self.Viz.instance();const result=viz.render(event.data,{format:"svg"});self.postMessage({svg:result.status==="success"?result.output:null});}catch{self.postMessage({svg:null});}};';
      const url = URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      return worker;
    });
  }
  async function graphviz(dot) {
    const worker = await graphvizWorker();
    return new Promise((resolve, reject) => {
      let timer;
      const finish = (error, svg) => {
        clearTimeout(timer); worker.terminate();
        if (error) reject(error); else resolve(svg);
      };
      timer = setTimeout(() => finish(Error('Graphviz timeout')), 10000);
      worker.onmessage = event => event.data.svg ? finish(null, event.data.svg) : finish(Error('Graphviz layout failed'));
      worker.onerror = () => finish(Error('Graphviz worker failed'));
      worker.postMessage(dot);
    });
  }
  async function diagrams() {
    const blocks = Array.from(document.querySelectorAll('pre > code.language-mermaid, pre > code.language-dot, pre > code.language-graphviz'));
    if (!blocks.length) return;
    const dark = document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast');
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default',
      htmlLabels: false, flowchart: { htmlLabels: false }, maxTextSize: 65536, maxEdges: 500 });
    // Bound the total number and size of diagram sources handled by the preview.
    for (const [index, code] of blocks.entries()) {
      const source = code.textContent;
      if (index >= 30 || source.length > 65536) { fallback(code, 'Diagram exceeds the preview limit'); continue; }
      try {
        const isMermaid = code.classList.contains('language-mermaid');
        // Do not allow embedded Mermaid init/config directives to change security settings.
        if (isMermaid && (/%%\s*\{/.test(source) || /^\s*---\s*\r?\n/.test(source))) {
          throw Error('Diagram configuration not allowed');
        }
        const svg = isMermaid ? (await mermaid.render('diagram-' + index, source)).svg : await graphviz(source);
        code.parentElement.replaceWith(svgImage(svg, isMermaid ? 'Mermaid diagram' : 'Graphviz diagram'));
      } catch { fallback(code, 'Diagram could not be rendered'); }
    }
  }
  async function render() {
    showFields();
    for (const container of document.querySelectorAll('.noca-markdown')) {
      renderMathInElement(container, {
        delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }],
        throwOnError: false, trust: false, maxExpand: 1000, maxSize: 20,
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'svg']
      });
      NocaMarkdownDirectives.apply(container);
    }
    await diagrams();
  }
  render().catch(() => {
    byId('render-note').textContent = 'Some content could not be rendered.';
    byId('render-note').hidden = false;
    if (!byId('statement').textContent) byId('statement').textContent = data.statement;
  });
})();
