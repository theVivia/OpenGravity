const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

const ignored = new Set(['.git', 'node_modules', '.tools', 'backups', 'dist', 'build', '.next', '__pycache__']);
const limit = 1024 * 1024;

function validateRelative(workspace, relative = '') {
  if (!workspace || typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes(':')) {
    throw new Error('请选择工作区内的文件。');
  }
  const segments = relative ? relative.split(/[\\/]/).filter(Boolean) : [];
  if (segments.some((segment) => segment === '.' || segment === '..' || ignored.has(segment.toLowerCase()))) {
    throw new Error('该路径不在文件工作台的访问范围内。');
  }
  return segments;
}

async function resolveEntry(workspace, relative = '') {
  const segments = validateRelative(workspace, relative);
  const root = await fs.realpath(workspace);
  let entry = root;
  for (const segment of segments) {
    entry = path.join(entry, segment);
    if ((await fs.lstat(entry)).isSymbolicLink()) throw new Error('文件工作台不会穿过链接。');
  }
  const canonical = await fs.realpath(entry);
  const child = path.relative(root, canonical);
  if (child === '..' || child.startsWith('..' + path.sep) || path.isAbsolute(child)) {
    throw new Error('该路径在工作区之外。');
  }
  return canonical;
}

async function resolveNewTarget(workspace, relative) {
  const segments = validateRelative(workspace, relative);
  if (!segments.length) throw new Error('请输入有效的文件或文件夹名称。');
  const parentRel = segments.slice(0, -1).join('/');
  const parent = await resolveEntry(workspace, parentRel);
  const name = segments.at(-1);
  if (/[<>:"|?*\0]/.test(name)) throw new Error('名称包含非法字符。');
  const target = path.join(parent, name);
  const root = await fs.realpath(workspace);
  const child = path.relative(root, target);
  if (child === '..' || child.startsWith('..' + path.sep) || path.isAbsolute(child)) {
    throw new Error('目标路径在工作区之外。');
  }
  return target;
}

async function list(workspace, relative) {
  const entry = await resolveEntry(workspace, relative);
  const items = await fs.readdir(entry, { withFileTypes: true });
  return items
    .filter((item) => !ignored.has(item.name.toLowerCase()) && (item.isFile() || item.isDirectory()))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .map((item) => ({ name: item.name, directory: item.isDirectory() }));
}

async function read(workspace, relative) {
  const file = await resolveEntry(workspace, relative);
  const info = await fs.stat(file);
  if (!info.isFile() || info.size > limit) throw new Error('只能编辑 1 MB 以内的文本文件。');
  const bytes = await fs.readFile(file);
  if (bytes.length > limit || bytes.includes(0)) throw new Error('只能编辑 1 MB 以内的文本文件。');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return { text, version: createHash('sha256').update(bytes).digest('hex'), size: info.size };
}

async function save(workspace, relative, text, version) {
  if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > limit) {
    throw new Error('文件内容超出编辑范围。');
  }
  const file = await resolveEntry(workspace, relative);
  const current = await read(workspace, relative);
  if (current.version !== version) throw new Error('文件已被外部修改。请重新打开后再保存。');
  await fs.writeFile(file, text, 'utf8');
  return { version: createHash('sha256').update(text).digest('hex') };
}

async function create(workspace, relative, isDirectory = false) {
  const target = await resolveNewTarget(workspace, relative);
  const exists = await fs.stat(target).then(() => true, () => false);
  if (exists) throw new Error('目标文件或文件夹已存在。');
  if (isDirectory) await fs.mkdir(target);
  else await fs.writeFile(target, '', 'utf8');
  return true;
}

async function rename(workspace, fromRel, toRel) {
  const from = await resolveEntry(workspace, fromRel);
  const to = await resolveNewTarget(workspace, toRel);
  const exists = await fs.stat(to).then(() => true, () => false);
  if (exists) throw new Error('目标名称已存在。');
  await fs.rename(from, to);
  return true;
}

async function remove(workspace, relative) {
  if (!relative) throw new Error('不能删除工作区根目录。');
  const target = await resolveEntry(workspace, relative);
  await fs.rm(target, { recursive: true, force: false });
  return true;
}

async function diff(workspace, relative) {
  const file = await resolveEntry(workspace, relative);
  const root = await fs.realpath(workspace);
  const options = { cwd: root, windowsHide: true, timeout: 10000, maxBuffer: 2 * limit };
  const name = path.relative(root, file).split(path.sep).join('/');
  const { stdout } = await run(
    'git',
    ['--literal-pathspecs', '--no-pager', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--', name],
    options
  );
  return stdout;
}

async function gitStatus(workspace) {
  if (!workspace) return { isRepo: false, branch: '', files: {}, dirtyCount: 0, insertions: 0, deletions: 0 };
  const root = await fs.realpath(workspace);
  const options = { cwd: root, windowsHide: true, timeout: 5000, maxBuffer: limit };
  try {
    const [{ stdout: branchOut }, { stdout: statusOut }, statRes] = await Promise.all([
      run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], options),
      run('git', ['status', '--porcelain', '-uall'], options),
      run('git', ['diff', '--shortstat', 'HEAD'], options).catch(() => ({ stdout: '' }))
    ]);
    const files = {};
    for (const line of statusOut.split(/\r?\n/)) {
      if (!line || line.length < 4) continue;
      const code = line.slice(0, 2).trim();
      const rawPath = line.slice(3).replace(/^"|"$/g, '');
      const rel = rawPath.includes(' -> ') ? rawPath.split(' -> ').at(-1) : rawPath;
      files[rel.replace(/\\/g, '/')] = code;
    }
    const stat = statRes.stdout || '';
    const ins = Number(stat.match(/(\d+)\s+insertion/)?.[1] ?? 0);
    const del = Number(stat.match(/(\d+)\s+deletion/)?.[1] ?? 0);
    return {
      isRepo: true,
      branch: branchOut.trim(),
      files,
      dirtyCount: Object.keys(files).length,
      insertions: ins,
      deletions: del
    };
  } catch {
    return { isRepo: false, branch: '', files: {}, dirtyCount: 0, insertions: 0, deletions: 0 };
  }
}

async function walkFiles(workspace, maxFiles = 2000) {
  const root = await fs.realpath(workspace);
  const results = [];
  async function walk(dir, relPrefix) {
    if (results.length >= maxFiles) return;
    let items;
    try {
      items = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (results.length >= maxFiles) return;
      if (ignored.has(item.name.toLowerCase())) continue;
      const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
      const full = path.join(dir, item.name);
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) {
        await walk(full, rel);
      } else if (item.isFile()) {
        results.push({ path: rel, full });
      }
    }
  }
  await walk(root, '');
  return results;
}

async function searchFiles(workspace, query = '', maxResults = 60) {
  const all = await walkFiles(workspace);
  const q = query.trim().toLowerCase();
  const matched = q
    ? all.filter((item) => item.path.toLowerCase().includes(q))
    : all;
  return matched.slice(0, maxResults).map((item) => item.path);
}

async function searchText(workspace, query, maxResults = 80) {
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return [];
  const all = await walkFiles(workspace, 800);
  const hits = [];
  for (const item of all) {
    if (hits.length >= maxResults) break;
    try {
      const info = await fs.stat(item.full);
      if (info.size > 256 * 1024) continue;
      const bytes = await fs.readFile(item.full);
      if (bytes.includes(0)) continue;
      const text = bytes.toString('utf8');
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          hits.push({ path: item.path, line: i + 1, preview: lines[i].trim().slice(0, 140) });
          if (hits.length >= maxResults) break;
        }
      }
    } catch {
      // skip unreadable files
    }
  }
  return hits;
}

module.exports = { list, read, save, create, rename, remove, diff, gitStatus, searchFiles, searchText };
