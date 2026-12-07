/* global NocaMarkdownRenderer */
(function () {
  'use strict';
  const data = JSON.parse(document.getElementById('editorial-data').textContent);
  const body = document.getElementById('editorial');
  async function render() {
    document.getElementById('problem-title').textContent = data.title;
    document.getElementById('problem-number').textContent = '#' + data.arena_number;
    NocaMarkdownRenderer.toMarkdown(body, data.editorial, { showExternalPlaceholders: true });
    await NocaMarkdownRenderer.renderAll();
  }
  render().catch(() => {
    const note = document.getElementById('render-note');
    note.textContent = 'Some content could not be rendered; unrendered Markdown is shown as text.';
    note.hidden = false;
    if (!body.textContent) body.textContent = data.editorial;
  });
})();
