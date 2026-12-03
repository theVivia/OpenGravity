const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const community = require('../community.cjs');
const { EcosystemStore } = require('../ecosystem.cjs');

test('parseSourceSpec parses GitHub shorthand, branch, full URL, raw JSON URL, and rejects invalid specs', () => {
  assert.deepEqual(community.parseSourceSpec('alice/hachimi-pack'), {
    kind: 'github',
    owner: 'alice',
    repo: 'hachimi-pack',
    branch: '',
    cloneUrl: 'https://github.com/alice/hachimi-pack.git'
  });
  assert.equal(community.parseSourceSpec('alice/hachimi-pack@dev').branch, 'dev');
  assert.equal(community.parseSourceSpec('https://github.com/alice/repo/tree/v2').branch, 'v2');
  assert.equal(community.parseSourceSpec('https://example.com/registry.json').kind, 'json-url');
  assert.equal(community.parseSourceSpec('https://gitee.com/alice/repo.git').kind, 'git-url');
  assert.throws(() => community.parseSourceSpec(''), /请输入/);
  assert.throws(() => community.parseSourceSpec('not a valid repo!'), /格式不支持/);
});

test('applyManifestPackage installs MCP, actions, theme, and character pack into EcosystemStore', async (t) => {
  const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hachimi-comm-store-'));
  const pkgDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hachimi-comm-pkg-'));
  t.after(async () => {
    await fs.rm(storeDir, { recursive: true, force: true });
    await fs.rm(pkgDir, { recursive: true, force: true });
  });

  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  );
  await fs.writeFile(path.join(pkgDir, 'idle.png'), tinyPng);

  const store = new EcosystemStore(storeDir);
  const res = await community.applyManifestPackage({
    format: 'hachimi-package',
    version: 1,
    name: 'All-in-One Pack',
    author: 'Tester',
    theme: { intensity: 80, hue: 120, opacity: 60 },
    mcpServers: [{ name: 'demo-mcp', enabled: true, transport: 'stdio', command: 'node', args: ['srv.js'] }],
    actions: [{ command: 'demo', title: 'Demo Action', prompt: 'Hello' }],
    character: { name: 'Mini Bot', author: 'Tester', license: 'MIT', poses: { idle: 'idle.png' } }
  }, pkgDir, store);

  assert.equal(res.name, 'All-in-One Pack');
  assert.equal(res.installed.length, 4);
  assert.equal(res.theme.hue, 120);
  const saved = await store.get();
  assert.ok(saved.mcpServers.some((m) => m.name === 'demo-mcp'));
  assert.ok(saved.skills.some((s) => s.title === 'Demo Action'));
  assert.equal(saved.characterPacks.length, 1);
});

test('fetchRegistryCatalog merges remote registry feeds and isolates broken sources', async () => {
  const mockFetch = async (url) => {
    if (url.includes('good.json')) {
      return {
        ok: true,
        text: async () => JSON.stringify({
          format: 'hachimi-registry',
          version: 1,
          name: 'Community Hub',
          packages: [{ id: 'p1', type: 'theme', name: 'Neon Mint', author: 'Bob', repo: 'bob/neon-mint' }]
        })
      };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  const { items, errors } = await community.fetchRegistryCatalog(
    ['https://example.com/good.json', 'https://example.com/bad.json'],
    mockFetch
  );
  assert.ok(items.some((p) => p.name === 'Neon Mint' && p.sourceName === 'Community Hub'));
  assert.ok(items.length > community.BUILTIN_CATALOG.length);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].url, 'https://example.com/bad.json');
});
