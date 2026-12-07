/* global marked, DOMPurify, NocaMathShield, NocaMarkdownDirectives, renderMathInElement, mermaid */
(function () {
  'use strict';
  const byId = id => document.getElementById(id);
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
  function toMarkdown(container, source, { showExternalPlaceholders = false } = {}) {
    const shield = NocaMathShield.shieldMathSpans(source);
    const prepared = NocaMarkdownDirectives.prepareMarkdown(shield.markdown);
    const parsed = marked.parse(prepared, { breaks: true, gfm: true });
    // Keep only the label/alt in a detached fragment for editorial placeholders.
    // URLs and active attributes are never allowed, even on the temporary nodes.
    const options = showExternalPlaceholders ? {
      ...markdownOptions, ALLOWED_TAGS: [...markdownOptions.ALLOWED_TAGS, 'a', 'img'],
      ALLOWED_ATTR: [...markdownOptions.ALLOWED_ATTR, 'alt']
    } : markdownOptions;
    const sanitized = DOMPurify.sanitize(NocaMathShield.restoreMathSpans(parsed, shield.spans), options);
    // Rebuild a strictly inert HTML tree instead of reparsing a sanitizer string
    // into a live DOM. Never copy URLs, event handlers, ids, style or custom elements.
    const allowed = new Set(markdownOptions.ALLOWED_TAGS);
    let count = 0;
    function copy(node, target, depth) {
      if (++count > 100000 || depth > 100) throw Error('Markdown exceeds the preview complexity limit');
      if (node.nodeType === Node.TEXT_NODE) { target.append(document.createTextNode(node.textContent)); return; }
      if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
      const tag = node.localName;
      if (showExternalPlaceholders && tag === 'img') {
        const alt = node.getAttribute('alt')?.trim();
        target.append(element('span', alt ? '[Image not loaded: ' + alt + ']' : '[Image not loaded]', 'external-placeholder'));
        return;
      }
      if (showExternalPlaceholders && tag === 'a') {
        for (const child of node.childNodes) copy(child, target, depth + 1);
        target.append(element('span', ' [Link not opened]', 'external-placeholder'));
        return;
      }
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
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', logLevel: 5, suppressErrorRendering: true, theme: dark ? 'dark' : 'default',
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
  async function renderAll() {
    for (const container of document.querySelectorAll('.noca-markdown')) {
      renderMathInElement(container, {
        delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }],
        throwOnError: false, trust: false, strict: 'ignore', errorCallback: () => undefined, maxExpand: 1000, maxSize: 20,
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'svg']
      });
      NocaMarkdownDirectives.apply(container);
    }
    await diagrams();
  }
  window.NocaMarkdownRenderer = Object.freeze({ element, toMarkdown, renderAll });
})();
