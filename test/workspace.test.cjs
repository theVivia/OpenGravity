const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const workspace = require('../workspace.cjs');

test('workspace lists, reads, saves, creates, renames, searches, and rejects stale edits and traversal', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hachimi-workspace-'));
  const file = path.join(dir, 'example.txt');
  await fs.mkdir(path.join(dir, 'node_modules'));
  await fs.writeFile(file, '原始内容\r\n');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  assert.deepEqual(await workspace.list(dir, ''), [{ name: 'example.txt', directory: false }]);
  const original = await workspace.read(dir, 'example.txt');
  assert.equal(original.text, '原始内容\r\n');
  await workspace.save(dir, 'example.txt', '修改后\r\n', original.version);
  assert.equal(await fs.readFile(file, 'utf8'), '修改后\r\n');
  await assert.rejects(workspace.save(dir, 'example.txt', '旧版本', original.version), /外部修改/);
  await assert.rejects(workspace.read(dir, '../example.txt'), /访问范围/);

  await workspace.create(dir, 'sub', true);
  await workspace.create(dir, 'sub/hello.js', false);
  const created = await workspace.read(dir, 'sub/hello.js');
  await workspace.save(dir, 'sub/hello.js', 'const hachimi = "open";\n', created.version);

  const files = await workspace.searchFiles(dir, 'hello');
  assert.deepEqual(files, ['sub/hello.js']);

  const hits = await workspace.searchText(dir, 'hachimi');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, 'sub/hello.js');
  assert.equal(hits[0].line, 1);

  await workspace.rename(dir, 'sub/hello.js', 'sub/renamed.js');
  assert.deepEqual(await workspace.searchFiles(dir, 'renamed'), ['sub/renamed.js']);
  await workspace.remove(dir, 'sub');
  assert.deepEqual(await workspace.searchFiles(dir, 'renamed'), []);
});
