// Tiny, safe Markdown-to-HTML for streamed suggestions: escapes everything first,
// then allows **bold**, *italic*, `code`, headings, bullet and numbered lists.
(function (root) {
  'use strict';
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  }
  function render(md) {
    const lines = escapeHtml(md || '').split('\n');
    const html = [];
    let list = null;
    const close = () => { if (list) { html.push(`</${list}>`); list = null; } };
    for (const raw of lines) {
      const line = raw.trimEnd();
      let m;
      if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
        if (list !== 'ul') { close(); html.push('<ul>'); list = 'ul'; }
        html.push(`<li>${inline(m[1])}</li>`);
      } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
        if (list !== 'ol') { close(); html.push('<ol>'); list = 'ol'; }
        html.push(`<li>${inline(m[1])}</li>`);
      } else if ((m = line.match(/^#{1,4}\s+(.*)$/))) {
        close(); html.push(`<h4>${inline(m[1])}</h4>`);
      } else if (line.trim() === '') {
        close();
      } else {
        close(); html.push(`<p>${inline(line)}</p>`);
      }
    }
    close();
    return html.join('');
  }
  const api = { render, escapeHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OCMarkdown = api;
})(typeof self !== 'undefined' ? self : this);
