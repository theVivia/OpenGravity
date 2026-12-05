const test = require('node:test');
const assert = require('node:assert/strict');
const { renderMarkdown } = require('../markdown.js');

// Minimal DOM stub for zero-dependency Node testing
function createStubDocument() {
  class Node {
    constructor(tag) {
      this.tag = tag;
      this.className = '';
      this.children = [];
      this.text = '';
      this.title = '';
      this.ownerDocument = doc;
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n.tag === '#fragment') this.children.push(...n.children);
        else this.children.push(n);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    set textContent(v) { this.text = String(v); this.children = []; }
    get textContent() {
      return this.children.length ? this.children.map((c) => c.textContent).join('') : this.text;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
  }
  const doc = {
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => { const n = new Node('#text'); n.text = String(text); return n; },
    createDocumentFragment: () => new Node('#fragment')
  };
  return doc;
}

test('renderMarkdown safely renders headings, 4-backtick code fences, links, file:// links, task lists, tables, and neutralizes HTML/XSS', () => {
  const doc = createStubDocument();
  const root = doc.createElement('div');
  const md = [
    '# Title',
    '',
    '- [x] Done with **`code`** and [main.cjs](file:///e:/repo/main.cjs#L10)',
    '- [ ] Visit [Site](https://example.com) and <script>alert(1)</script>',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '````js',
    'const x = 42;',
    '````'
  ].join('\n');

  renderMarkdown(root, md);

  const headings = root.findAll((n) => n.className === 'md-h');
  assert.equal(headings.length, 1);
  assert.equal(headings[0].textContent, 'Title');

  const fileLinks = root.findAll((n) => n.className === 'md-file-link');
  assert.equal(fileLinks.length, 1);
  assert.equal(fileLinks[0].textContent, 'main.cjs');
  assert.equal(fileLinks[0].title, 'file:///e:/repo/main.cjs#L10');

  const webLinks = root.findAll((n) => n.className === 'md-link');
  assert.equal(webLinks.length, 1);
  assert.equal(webLinks[0].title, 'https://example.com');

  const checks = root.findAll((n) => n.className.includes('md-check'));
  assert.equal(checks.length, 2);
  assert.ok(checks[0].className.includes('checked'));

  const tables = root.findAll((n) => n.tag === 'table');
  assert.equal(tables.length, 1);

  const codeBlocks = root.findAll((n) => n.className === 'md-code-block');
  assert.equal(codeBlocks.length, 1);
  assert.ok(codeBlocks[0].textContent.includes('const x = 42;'));

  // XSS check: <script> must NEVER be created as an element
  assert.equal(root.findAll((n) => n.tag === 'script').length, 0);
  assert.ok(root.textContent.includes('<script>alert(1)</script>'));
});

test('renderMarkdown upgrades ACP ask_question choice lists into interactive cards and links bare URLs & local file paths', () => {
  const doc = createStubDocument();
  const root = doc.createElement('div');
  const md = [
    '请确认以下 2 个选项：',
    '机器 GUI 画布默认尺寸采用哪种规格?',
    '- [1] (Recommended) 扩展终端尺寸（默认 210×184）',
    '- [2] 严格原版尺寸（全线 176×166）',
    '',
    'UI 制作工作台放在哪个目录?',
    '- [1] (Recommended) 仓库内独立目录 `tools/ui.json`',
    '- [2] 仓库外同级目录 https://github.com/theVivia/OpenGravity'
  ].join('\n');

  renderMarkdown(root, md);

  const cards = root.findAll((n) => n.className === 'qa-card');
  assert.equal(cards.length, 1);
  const groups = root.findAll((n) => n.className === 'qa-group');
  assert.equal(groups.length, 2);
  const options = root.findAll((n) => n.tag === 'button' && n.className.includes('qa-option'));
  assert.equal(options.length, 4);
  const recBadges = root.findAll((n) => n.className === 'qa-rec');
  assert.equal(recBadges.length, 2);
  const fileLinks = root.findAll((n) => n.className === 'md-file-link');
  assert.equal(fileLinks.length, 1);
  assert.equal(fileLinks[0].title, 'tools/ui.json');
  const bareLinks = root.findAll((n) => n.className === 'md-link');
  assert.equal(bareLinks.length, 1);
  assert.equal(bareLinks[0].title, 'https://github.com/theVivia/OpenGravity');
});

test('renderMarkdown keeps ordered list numbering across nested bullets, blank lines, explicit start offsets, and unindented interruptions', () => {
  const doc = createStubDocument();

  // 1. Nested bullets + blank lines between items must remain one <ol>
  const nestedRoot = doc.createElement('div');
  renderMarkdown(nestedRoot, [
    '1. 第一项',
    '   - 场景：高频出现',
    '',
    '2. 第二项',
    '   - 场景：安慰对方'
  ].join('\n'));
  const nestedOls = nestedRoot.findAll((n) => n.tag === 'ol');
  assert.equal(nestedOls.length, 1);
  assert.equal(nestedOls[0].children.length, 2);
  assert.equal(nestedOls[0].children[0].findAll((n) => n.tag === 'ul').length, 1);
  assert.equal(nestedOls[0].children[1].findAll((n) => n.tag === 'ul').length, 1);

  // 2. Explicit start offset (3., 4., 5.) after a heading must preserve start=3 in one <ol>
  const offsetRoot = doc.createElement('div');
  renderMarkdown(offsetRoot, [
    '### 2. 喜剧与情绪峰值',
    '3. 委屈巴巴/撒娇',
    '   - 场景：求饶',
    '4. 脸红/羞愤',
    '   - 场景：反击',
    '5. 炸毛吐槽/急眼'
  ].join('\n'));
  const offsetOls = offsetRoot.findAll((n) => n.tag === 'ol');
  assert.equal(offsetOls.length, 1);
  assert.equal(offsetOls[0].start, 3);
  assert.equal(offsetOls[0].children.length, 3);

  // 3. Unindented bullet interrupting numbered items preserves start=3, 4, 5
  const interruptedRoot = doc.createElement('div');
  renderMarkdown(interruptedRoot, [
    '3. 委屈巴巴',
    '- 场景：求饶',
    '4. 脸红',
    '- 场景：反击',
    '5. 炸毛'
  ].join('\n'));
  const interruptedOls = interruptedRoot.findAll((n) => n.tag === 'ol');
  assert.equal(interruptedOls.length, 3);
  assert.deepEqual(interruptedOls.map((ol) => ol.start), [3, 4, 5]);

  // 4. CommonMark all-1. ordered list stays single <ol> without resetting li.value to 1
  const cmRoot = doc.createElement('div');
  renderMarkdown(cmRoot, [
    '1. Alpha',
    '   - sub A',
    '1. Beta'
  ].join('\n'));
  const cmOls = cmRoot.findAll((n) => n.tag === 'ol');
  assert.equal(cmOls.length, 1);
  assert.equal(cmOls[0].children.length, 2);
  assert.equal(cmOls[0].children[1].value, undefined);
});
