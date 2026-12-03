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
