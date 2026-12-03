const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { EcosystemStore } = require('../ecosystem.cjs');

test('ecosystem persists MCP servers, skills, CLI settings, and converts enabled MCPs for ACP', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hachimi-eco-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const store = new EcosystemStore(dir);
  const initial = await store.get();
  assert.ok(initial.skills.length >= 4);

  await store.saveMcpServers([
    { name: 'mem', enabled: true, transport: 'stdio', command: 'npx', args: ['-y', 'demo-mcp'], env: { FOO: '1' } },
    { name: 'off', enabled: false, transport: 'stdio', command: 'node', args: ['off.js'] },
    { name: 'remote', enabled: true, transport: 'http', url: 'http://localhost:8787/mcp' }
  ]);
  const acpMcp = await store.getAcpMcpServers();
  assert.equal(acpMcp.length, 2);
  assert.equal(acpMcp[0].name, 'mem');
  assert.deepEqual(acpMcp[0].env, [{ name: 'FOO', value: '1' }]);
  assert.equal(acpMcp[1].type, 'http');

  await store.saveCli({ customPath: 'C:\\tools\\agy.exe', extraArgs: ['--verbose'] });
  const reloaded = new EcosystemStore(dir);
  const loaded = await reloaded.get();
  assert.equal(loaded.cli.customPath, 'C:\\tools\\agy.exe');
  assert.deepEqual(loaded.cli.extraArgs, ['--verbose']);
});

test('ecosystem imports and removes valid community character packs', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hachimi-eco-pack-'));
  const packSrc = await fs.mkdtemp(path.join(os.tmpdir(), 'hachimi-pack-src-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(packSrc, { recursive: true, force: true });
  });

  // 1x1 transparent PNG
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  );
  await fs.writeFile(path.join(packSrc, 'idle.png'), tinyPng);
  await fs.writeFile(path.join(packSrc, 'pack.json'), JSON.stringify({
    name: 'Test Mascot',
    author: 'Tester',
    license: 'MIT',
    poses: { idle: 'idle.png' }
  }));

  const store = new EcosystemStore(dir);
  const imported = await store.importCharacterPack(packSrc);
  assert.equal(imported.name, 'Test Mascot');
  assert.ok(imported.poses.idle.startsWith('data:image/png;base64,'));

  await store.removeCharacterPack(imported.id);
  assert.equal((await store.get()).characterPacks.length, 0);
});
