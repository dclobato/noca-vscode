/* global NocaMarkdownRenderer, acquireVsCodeApi */
(function () {
  'use strict';
  const data = JSON.parse(document.getElementById('package-data').textContent);
  const byId = id => document.getElementById(id);
  const context = data.context;
  const { element, toMarkdown } = NocaMarkdownRenderer;
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : undefined;
  const workspaceButton = byId('prepare-workspace');
  if (!workspaceButton.closest('.workspace-actions').hidden && vscode) {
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
  if (refreshButton && vscode) {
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
  const editorialButton = byId('open-editorial');
  if (editorialButton && vscode) {
    editorialButton.addEventListener('click', () => vscode.postMessage({ type: 'openEditorial' }));
  } else if (editorialButton) { editorialButton.disabled = true; }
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
  async function render() {
    showFields();
    await NocaMarkdownRenderer.renderAll();
  }
  render().catch(() => {
    byId('render-note').textContent = 'Some content could not be rendered.';
    byId('render-note').hidden = false;
    if (!byId('statement').textContent) byId('statement').textContent = data.statement;
  });
})();
