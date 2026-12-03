// Zero-dependency safe DOM Markdown & code highlighter for Hachimi
(() => {
  const KEYWORDS = new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case',
    'break', 'continue', 'class', 'extends', 'new', 'this', 'super', 'import', 'export', 'from', 'default',
    'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'true', 'false',
    'null', 'undefined', 'def', 'elif', 'pass', 'with', 'as', 'lambda', 'yield', 'None', 'True', 'False',
    'fn', 'pub', 'struct', 'enum', 'impl', 'trait', 'match', 'mut', 'use', 'mod', 'type', 'interface',
    'package', 'func', 'go', 'defer', 'chan', 'select', 'int', 'string', 'bool', 'void', 'public', 'private'
  ]);

  function highlightCode(doc, code) {
    const frag = doc.createDocumentFragment();
    const tokenRe = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g;
    let last = 0;
    let m;
    while ((m = tokenRe.exec(code)) !== null) {
      if (m.index > last) frag.append(doc.createTextNode(code.slice(last, m.index)));
      const tok = m[0];
      const span = doc.createElement('span');
      if (tok.startsWith('//') || tok.startsWith('#') || tok.startsWith('/*')) span.className = 'tok-comment';
      else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) span.className = 'tok-string';
      else if (/^\d/.test(tok)) span.className = 'tok-number';
      else if (KEYWORDS.has(tok)) span.className = 'tok-keyword';
      else {
        frag.append(doc.createTextNode(tok));
        last = tokenRe.lastIndex;
        continue;
      }
      span.textContent = tok;
      frag.append(span);
      last = tokenRe.lastIndex;
    }
    if (last < code.length) frag.append(doc.createTextNode(code.slice(last)));
    return frag;
  }

  function renderInline(doc, text, depth = 0) {
    const frag = doc.createDocumentFragment();
    const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|\[([^\]]+)\]\(((?:https?|file):\/\/[^\s)]+)\))/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) frag.append(doc.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      if (tok.startsWith('`')) {
        const el = doc.createElement('code');
        el.className = 'md-inline-code';
        el.textContent = tok.slice(1, -1);
        frag.append(el);
      } else if (tok.startsWith('**') || tok.startsWith('__')) {
        const el = doc.createElement('strong');
        const inner = tok.slice(2, -2);
        if (depth < 2) el.append(renderInline(doc, inner, depth + 1));
        else el.textContent = inner;
        frag.append(el);
      } else if (tok.startsWith('~~')) {
        const el = doc.createElement('del');
        el.textContent = tok.slice(2, -2);
        frag.append(el);
      } else if (tok.startsWith('*')) {
        const el = doc.createElement('em');
        const inner = tok.slice(1, -1);
        if (depth < 2) el.append(renderInline(doc, inner, depth + 1));
        else el.textContent = inner;
        frag.append(el);
      } else if (tok.startsWith('[')) {
        const href = m[3];
        const isFile = href.startsWith('file://');
        const el = doc.createElement('button');
        el.type = 'button';
        el.className = isFile ? 'md-file-link' : 'md-link';
        el.title = href;
        el.textContent = m[2];
        el.addEventListener?.('click', () => {
          if (typeof window !== 'undefined') {
            if (isFile) window.onMarkdownFileLink?.(href);
            else window.onMarkdownLink?.(href);
          }
        });
        frag.append(el);
      }
      last = re.lastIndex;
    }
    if (last < text.length) frag.append(doc.createTextNode(text.slice(last)));
    return frag;
  }

  function renderMarkdown(container, rawText) {
    const doc = container.ownerDocument || document;
    const text = String(rawText ?? '');
    container.replaceChildren();
    if (!text) return;

    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block (supports ``` or ````+)
      const fence = line.match(/^(`{3,})([\w.+-]*)\s*$/);
      if (fence) {
        const ticks = fence[1];
        const lang = fence[2] || 'text';
        const codeLines = [];
        const closeRe = new RegExp('^' + '`'.repeat(ticks.length) + '\\s*$');
        i++;
        while (i < lines.length && !closeRe.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const codeText = codeLines.join('\n');
        const wrapper = doc.createElement('div');
        wrapper.className = 'md-code-block';
        const head = doc.createElement('div');
        head.className = 'md-code-head';
        const badge = doc.createElement('span');
        badge.textContent = lang;
        const copyBtn = doc.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'md-copy-btn';
        copyBtn.textContent = '复制';
        copyBtn.addEventListener?.('click', () => {
          if (typeof navigator !== 'undefined') {
            navigator.clipboard?.writeText(codeText).then(() => {
              copyBtn.textContent = '已复制';
              setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
            }).catch(() => {});
          }
        });
        head.append(badge, copyBtn);
        const pre = doc.createElement('pre');
        const codeEl = doc.createElement('code');
        codeEl.append(highlightCode(doc, codeText));
        pre.append(codeEl);
        wrapper.append(head, pre);
        container.append(wrapper);
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
        container.append(doc.createElement('hr'));
        i++;
        continue;
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        const h = doc.createElement('h' + (heading[1].length + 1));
        h.className = 'md-h';
        h.append(renderInline(doc, heading[2].trim()));
        container.append(h);
        i++;
        continue;
      }

      if (line.startsWith('>')) {
        const quoteLines = [];
        while (i < lines.length && lines[i].startsWith('>')) {
          quoteLines.push(lines[i].replace(/^>\s?/, ''));
          i++;
        }
        const bq = doc.createElement('blockquote');
        quoteLines.forEach((ql, idx) => {
          if (idx > 0) bq.append(doc.createElement('br'));
          bq.append(renderInline(doc, ql));
        });
        container.append(bq);
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const table = doc.createElement('table');
        table.className = 'md-table';
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        for (const h of headers) {
          const th = doc.createElement('th');
          th.append(renderInline(doc, h));
          hr.append(th);
        }
        thead.append(hr);
        const tbody = doc.createElement('tbody');
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          const tr = doc.createElement('tr');
          for (const cell of parseRow(lines[i])) {
            const td = doc.createElement('td');
            td.append(renderInline(doc, cell));
            tr.append(td);
          }
          tbody.append(tr);
          i++;
        }
        table.append(thead, tbody);
        container.append(table);
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const ul = doc.createElement('ul');
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const body = lines[i].replace(/^\s*[-*+]\s+/, '');
          const li = doc.createElement('li');
          const task = body.match(/^\[([ xX])\]\s+(.*)$/);
          if (task) {
            li.className = 'md-task-item';
            const box = doc.createElement('span');
            box.className = 'md-check' + (task[1].toLowerCase() === 'x' ? ' checked' : '');
            box.textContent = task[1].toLowerCase() === 'x' ? '✓' : '';
            li.append(box, renderInline(doc, task[2]));
          } else {
            li.append(renderInline(doc, body));
          }
          ul.append(li);
          i++;
        }
        container.append(ul);
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = doc.createElement('ol');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = doc.createElement('li');
          li.append(renderInline(doc, lines[i].replace(/^\s*\d+\.\s+/, '')));
          ol.append(li);
          i++;
        }
        container.append(ol);
        continue;
      }

      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^`{3,}/.test(lines[i]) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !lines[i].startsWith('>') &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      const p = doc.createElement('p');
      paraLines.forEach((pl, idx) => {
        if (idx > 0) p.append(doc.createElement('br'));
        p.append(renderInline(doc, pl));
      });
      container.append(p);
    }
  }

  if (typeof window !== 'undefined') window.renderMarkdown = renderMarkdown;
  if (typeof module !== 'undefined' && module.exports) module.exports = { renderMarkdown };
})();
