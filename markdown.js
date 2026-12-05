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

  const LOCAL_FILE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|ico|svg|psd|mp4|mov|mkv|webm|mp3|wav|pdf|docx?|xlsx?|pptx?|zip|7z|rar|tar|gz|cmo3|moc3|can3|blend|fbx|obj|glb|gltf|md|txt|json|ya?ml|toml|xml|ini|cfg|env|html?|css|scss|less|cjs|mjs|jsx?|tsx?|py|java|kt|rs|go|c|cpp|h|hpp|cs|rb|php|sh|bash|ps1|bat|cmd|sql|gradle|properties)$/i;

  function looksLikeLocalFilePath(raw) {
    const s = String(raw || '').trim();
    if (!s || s.length > 260 || /\s/.test(s)) return false;
    if (/^(?:https?:|mailto:|data:|--)/i.test(s)) return false;
    if (/^[a-zA-Z]:[\\/][^<>:"|?*]+/.test(s)) return true;
    if (/^\.{1,2}[\\/][^<>:"|?*]+/.test(s)) return true;
    if (LOCAL_FILE_EXT_RE.test(s) && !/[<>:"|?*]/.test(s)) return true;
    return false;
  }

  function makeLinkButton(doc, label, href, isFile) {
    const el = doc.createElement('button');
    el.type = 'button';
    el.className = isFile ? 'md-file-link' : 'md-link';
    el.title = href;
    if (el.dataset) el.dataset.href = href;
    el.textContent = label;
    el.addEventListener?.('click', () => {
      if (typeof window !== 'undefined') {
        if (isFile) window.onMarkdownFileLink?.(href);
        else window.onMarkdownLink?.(href);
      }
    });
    return el;
  }

  function renderInline(doc, text, depth = 0) {
    const frag = doc.createDocumentFragment();
    const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+))/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) frag.append(doc.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      if (tok.startsWith('`')) {
        const inner = tok.slice(1, -1);
        if (looksLikeLocalFilePath(inner)) {
          frag.append(makeLinkButton(doc, inner, inner, true));
        } else {
          const el = doc.createElement('code');
          el.className = 'md-inline-code';
          el.textContent = inner;
          frag.append(el);
        }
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
        if (/^https?:\/\//i.test(href)) {
          frag.append(makeLinkButton(doc, m[2], href, false));
        } else if (/^file:\/\//i.test(href) || looksLikeLocalFilePath(href.split('#')[0])) {
          frag.append(makeLinkButton(doc, m[2], href, true));
        } else {
          frag.append(doc.createTextNode(tok));
        }
      } else if (m[4]) {
        const cleanUrl = m[4].replace(/[.,;:!?)\]}'"。，；：！？）】」』]+$/, '');
        const trailing = m[4].slice(cleanUrl.length);
        frag.append(makeLinkButton(doc, cleanUrl, cleanUrl, false));
        if (trailing) frag.append(doc.createTextNode(trailing));
      }
      last = re.lastIndex;
    }
    if (last < text.length) frag.append(doc.createTextNode(text.slice(last)));
    return frag;
  }

  const QA_OPTION_RE = /^\s*[-*+•]\s*\[(\d+)\]\s+(.+)$/;

  function parseQuestionBlockAt(lines, startIdx) {
    let j = startIdx;
    const options = [];
    while (j < lines.length && QA_OPTION_RE.test(lines[j])) {
      const m = lines[j].match(QA_OPTION_RE);
      let rawText = m[2].trim();
      j++;
      while (
        j < lines.length &&
        lines[j].trim() &&
        !QA_OPTION_RE.test(lines[j]) &&
        !/^\s*[-*+•]\s+/.test(lines[j]) &&
        !/^\s*\d+\.\s+/.test(lines[j]) &&
        !/^(#{1,4})\s+/.test(lines[j]) &&
        !/^`{3,}/.test(lines[j]) &&
        /^\s{2,}/.test(lines[j])
      ) {
        rawText += ' ' + lines[j].trim();
        j++;
      }
      let recommended = false;
      const recMatch = rawText.match(/^(?:\(\s*Recommended\s*\)|（\s*Recommended\s*）|\(\s*推荐\s*\)|（\s*推荐\s*）)\s*/i);
      if (recMatch) {
        recommended = true;
        rawText = rawText.slice(recMatch[0].length).trim();
      }
      options.push({ num: m[1], text: rawText, recommended });
    }
    if (options.length < 2) return null;
    return { options, nextIndex: j };
  }

  function isLikelyQuestionTitle(line) {
    const s = String(line || '').trim();
    if (!s || s.length > 180) return false;
    if (/^`{3,}|^>|^\|/.test(s)) return false;
    return true;
  }

  function buildQuestionCard(doc, questions) {
    const card = doc.createElement('section');
    card.className = 'qa-card';

    const head = doc.createElement('div');
    head.className = 'qa-head';
    const title = doc.createElement('strong');
    title.textContent = questions.length > 1 ? `请选择 ${questions.length} 项确认` : '请选择一项回复';
    const status = doc.createElement('span');
    status.className = 'qa-status';
    status.textContent = `0 / ${questions.length} 已选`;
    head.append(title, status);
    card.append(head);

    const selections = questions.map(() => ({ optionIndex: -1, customText: '' }));
    const optionButtonsByQ = [];
    const customInputs = [];

    const hasAnyRecommended = questions.some((q) => q.options.some((o) => o.recommended));
    const sendBtn = doc.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'prism-btn sm qa-send-btn';
    sendBtn.disabled = true;
    sendBtn.textContent = '发送选择';

    const fillBtn = doc.createElement('button');
    fillBtn.type = 'button';
    fillBtn.className = 'quiet sm';
    fillBtn.disabled = true;
    fillBtn.textContent = '填入输入框';

    const updateState = () => {
      let picked = 0;
      for (const s of selections) {
        if (s.optionIndex >= 0 || s.customText.trim()) picked++;
      }
      status.textContent = `${picked} / ${questions.length} 已选`;
      sendBtn.disabled = picked === 0;
      fillBtn.disabled = picked === 0;
      sendBtn.textContent = picked > 0 ? `发送选择 (${picked}/${questions.length})` : '发送选择';
    };

    const formatAnswers = () => {
      const out = [];
      questions.forEach((q, idx) => {
        const s = selections[idx];
        const custom = s.customText.trim();
        const opt = s.optionIndex >= 0 ? q.options[s.optionIndex] : null;
        if (!opt && !custom) return;
        const ans = opt && custom
          ? `[${opt.num}] ${opt.text}（补充：${custom}）`
          : opt
            ? `[${opt.num}] ${opt.text}`
            : custom;
        if (questions.length > 1 && q.title) {
          out.push(`${idx + 1}. ${q.title} -> ${ans}`);
        } else {
          out.push(ans);
        }
      });
      return out.join('\n');
    };

    const submit = (sendNow) => {
      const answer = formatAnswers();
      if (!answer) return;
      if (typeof window !== 'undefined') {
        window.onMarkdownQuestionSubmit?.(answer, { sendNow });
      }
      if (sendNow) {
        card.className = 'qa-card submitted';
        status.textContent = '✓ 已提交选择';
        sendBtn.disabled = true;
        fillBtn.disabled = true;
      }
    };

    questions.forEach((q, qIdx) => {
      const group = doc.createElement('div');
      group.className = 'qa-group';
      if (q.title) {
        const qTitle = doc.createElement('div');
        qTitle.className = 'qa-question';
        if (questions.length > 1) {
          const idxSpan = doc.createElement('span');
          idxSpan.className = 'qa-qnum';
          idxSpan.textContent = String(qIdx + 1);
          qTitle.append(idxSpan);
        }
        const qText = doc.createElement('span');
        qText.append(renderInline(doc, q.title));
        qTitle.append(qText);
        group.append(qTitle);
      }

      const optsWrap = doc.createElement('div');
      optsWrap.className = 'qa-options';
      const btns = [];
      q.options.forEach((opt, oIdx) => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'qa-option' + (opt.recommended ? ' recommended' : '');
        const num = doc.createElement('span');
        num.className = 'qa-num';
        num.textContent = opt.num;
        const body = doc.createElement('span');
        body.className = 'qa-opt-text';
        body.append(renderInline(doc, opt.text));
        btn.append(num);
        if (opt.recommended) {
          const rec = doc.createElement('span');
          rec.className = 'qa-rec';
          rec.textContent = '推荐';
          btn.append(rec);
        }
        btn.append(body);
        btn.addEventListener?.('click', () => {
          const nextIdx = selections[qIdx].optionIndex === oIdx ? -1 : oIdx;
          selections[qIdx].optionIndex = nextIdx;
          btns.forEach((b, i) => {
            b.className = 'qa-option' + (q.options[i].recommended ? ' recommended' : '') + (i === nextIdx ? ' selected' : '');
          });
          updateState();
        });
        btns.push(btn);
        optsWrap.append(btn);
      });
      optionButtonsByQ.push(btns);
      group.append(optsWrap);

      const customInput = doc.createElement('input');
      customInput.type = 'text';
      customInput.className = 'qa-custom-input';
      customInput.placeholder = '或输入自定义回答 / 补充说明…';
      customInput.addEventListener?.('input', () => {
        selections[qIdx].customText = customInput.value;
        updateState();
      });
      customInput.addEventListener?.('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          submit(true);
        }
      });
      customInputs.push(customInput);
      group.append(customInput);
      card.append(group);
    });

    const footer = doc.createElement('div');
    footer.className = 'qa-footer';
    if (hasAnyRecommended) {
      const recAllBtn = doc.createElement('button');
      recAllBtn.type = 'button';
      recAllBtn.className = 'quiet sm qa-rec-all';
      recAllBtn.textContent = questions.length > 1 ? '✦ 全部采纳推荐并发送' : '✦ 采纳推荐并发送';
      recAllBtn.addEventListener?.('click', () => {
        questions.forEach((q, qIdx) => {
          const rIdx = q.options.findIndex((o) => o.recommended);
          const pick = rIdx >= 0 ? rIdx : 0;
          selections[qIdx].optionIndex = pick;
          optionButtonsByQ[qIdx].forEach((b, i) => {
            b.className = 'qa-option' + (q.options[i].recommended ? ' recommended' : '') + (i === pick ? ' selected' : '');
          });
        });
        updateState();
        submit(true);
      });
      footer.append(recAllBtn);
    }
    fillBtn.addEventListener?.('click', () => submit(false));
    sendBtn.addEventListener?.('click', () => submit(true));
    footer.append(fillBtn, sendBtn);
    card.append(footer);
    return card;
  }

  function measureIndent(line) {
    const m = String(line || '').match(/^[ \t]*/);
    return m ? m[0].replace(/\t/g, '  ').length : 0;
  }

  function parseListLine(line) {
    const s = String(line || '');
    const ulMatch = s.match(/^([ \t]*)([-*+])\s+(.*)$/);
    if (ulMatch) {
      return {
        type: 'ul',
        indent: ulMatch[1].replace(/\t/g, '  ').length,
        start: 1,
        body: ulMatch[3]
      };
    }
    const olMatch = s.match(/^([ \t]*)(\d+)\.\s+(.*)$/);
    if (olMatch) {
      return {
        type: 'ol',
        indent: olMatch[1].replace(/\t/g, '  ').length,
        start: parseInt(olMatch[2], 10) || 1,
        body: olMatch[3]
      };
    }
    return null;
  }

  function parseListBlock(doc, lines, startIdx, baseIndent, listType) {
    const listEl = doc.createElement(listType);
    let firstStart = null;
    let expectedNum = null;
    let lastLi = null;
    let i = startIdx;

    while (i < lines.length) {
      const cur = lines[i];
      if (!cur.trim()) {
        let look = i;
        while (look < lines.length && !lines[look].trim()) look++;
        if (look >= lines.length) break;
        const nextItem = parseListLine(lines[look]);
        if (nextItem && ((nextItem.indent > baseIndent && lastLi) || (nextItem.indent === baseIndent && nextItem.type === listType))) {
          i = look;
          continue;
        }
        break;
      }

      const item = parseListLine(cur);
      if (!item) {
        if (
          lastLi &&
          measureIndent(cur) > baseIndent &&
          !/^[ \t]*(?:`{3,}|#{1,4}\s+|>\s?|(?:\*{3,}|-{3,}|_{3,})\s*$)/.test(cur)
        ) {
          lastLi.append(doc.createElement('br'), renderInline(doc, cur.trim()));
          i++;
          continue;
        }
        break;
      }

      if (item.indent < baseIndent) break;
      if (item.indent > baseIndent) {
        if (lastLi) {
          const sub = parseListBlock(doc, lines, i, item.indent, item.type);
          lastLi.append(sub.el);
          i = sub.nextIndex;
          continue;
        }
        break;
      }
      if (item.type !== listType) break;

      const li = doc.createElement('li');
      if (listType === 'ol') {
        if (firstStart === null) {
          firstStart = item.start;
          expectedNum = item.start;
          if (firstStart !== 1) {
            listEl.start = firstStart;
            listEl.setAttribute?.('start', String(firstStart));
          }
        } else if (item.start > expectedNum) {
          li.value = item.start;
          li.setAttribute?.('value', String(item.start));
          expectedNum = item.start;
        }
        expectedNum++;
        li.append(renderInline(doc, item.body));
      } else {
        const task = item.body.match(/^\[([ xX])\]\s+(.*)$/);
        if (task) {
          li.className = 'md-task-item';
          const box = doc.createElement('span');
          box.className = 'md-check' + (task[1].toLowerCase() === 'x' ? ' checked' : '');
          box.textContent = task[1].toLowerCase() === 'x' ? '✓' : '';
          li.append(box, renderInline(doc, task[2]));
        } else {
          li.append(renderInline(doc, item.body));
        }
      }
      listEl.append(li);
      lastLi = li;
      i++;
    }

    return { el: listEl, nextIndex: i };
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
        badge.className = 'md-code-lang';
        badge.textContent = lang;
        const headActs = doc.createElement('div');
        headActs.className = 'md-code-acts';
        const lowerLang = String(lang || '').toLowerCase();
        if (['html', 'htm', 'svg', 'md', 'markdown'].includes(lowerLang)) {
          const prevBtn = doc.createElement('button');
          prevBtn.type = 'button';
          prevBtn.className = 'md-copy-btn md-preview-btn';
          prevBtn.textContent = '右侧预览';
          prevBtn.addEventListener?.('click', () => {
            if (typeof window !== 'undefined') {
              window.onMarkdownCodePreview?.(lowerLang, codeText);
            }
          });
          headActs.append(prevBtn);
        }
        const copyBtn = doc.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'md-copy-btn';
        copyBtn.textContent = '复制代码';
        copyBtn.addEventListener?.('click', () => {
          const markCopied = () => {
            copyBtn.textContent = '已复制';
            setTimeout(() => { copyBtn.textContent = '复制代码'; }, 1400);
          };
          if (typeof window !== 'undefined' && typeof window.harness?.copyText === 'function') {
            window.harness.copyText(codeText);
            markCopied();
            return;
          }
          if (typeof navigator !== 'undefined') {
            navigator.clipboard?.writeText(codeText).then(markCopied).catch(() => {});
          }
        });
        headActs.append(copyBtn);
        head.append(badge, headActs);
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

      // Interactive ACP ask_question choice block(s): `- [1] (Recommended) ...`
      const firstQa = QA_OPTION_RE.test(line) ? parseQuestionBlockAt(lines, i) : null;
      if (firstQa) {
        const questions = [];
        let firstTitle = '';
        // If previous paragraph ended right before `- [1]`, absorb its final question line
        const lastEl = container.children ? container.children[container.children.length - 1] : null;
        if (lastEl && lastEl._rawParaLines && lastEl._rawParaLines.length) {
          const prevLines = lastEl._rawParaLines;
          const candidate = prevLines[prevLines.length - 1];
          if (isLikelyQuestionTitle(candidate)) {
            firstTitle = candidate.trim();
            const remaining = prevLines.slice(0, -1);
            if (remaining.length) {
              lastEl.replaceChildren();
              remaining.forEach((pl, idx) => {
                if (idx > 0) lastEl.append(doc.createElement('br'));
                lastEl.append(renderInline(doc, pl));
              });
              lastEl._rawParaLines = remaining;
            } else if (typeof lastEl.remove === 'function') {
              lastEl.remove();
            } else if (Array.isArray(container.children)) {
              container.children.pop();
            }
          }
        }
        questions.push({ title: firstTitle, options: firstQa.options });
        i = firstQa.nextIndex;

        // Absorb consecutive follow-up questions in the same ask_question block
        while (i < lines.length) {
          let look = i;
          while (look < lines.length && !lines[look].trim()) look++;
          if (look >= lines.length) break;
          // Direct options without title
          if (QA_OPTION_RE.test(lines[look])) {
            const nextQa = parseQuestionBlockAt(lines, look);
            if (!nextQa) break;
            questions.push({ title: '', options: nextQa.options });
            i = nextQa.nextIndex;
            continue;
          }
          // Single-line question title (optionally with blank line) followed by `- [1]` options
          const titleCand = lines[look].replace(/^#{1,4}\s+/, '').trim();
          let optLook = look + 1;
          while (optLook < lines.length && !lines[optLook].trim()) optLook++;
          if (isLikelyQuestionTitle(titleCand) && optLook < lines.length && QA_OPTION_RE.test(lines[optLook])) {
            const nextQa = parseQuestionBlockAt(lines, optLook);
            if (!nextQa) break;
            questions.push({ title: titleCand, options: nextQa.options });
            i = nextQa.nextIndex;
            continue;
          }
          break;
        }
        container.append(buildQuestionCard(doc, questions));
        continue;
      }

      const firstList = parseListLine(line);
      if (firstList) {
        const parsed = parseListBlock(doc, lines, i, firstList.indent, firstList.type);
        container.append(parsed.el);
        i = parsed.nextIndex;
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
      p._rawParaLines = paraLines;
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
