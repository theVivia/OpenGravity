const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const BUILTIN_CATALOG = [
  {
    id: 'starter-mcp-memory',
    type: 'mcp',
    name: 'Memory 知识图谱记忆',
    author: 'ModelContextProtocol',
    license: 'MIT',
    sourceName: '内置精选',
    description: '让 Antigravity 拥有跨会话持久记忆，记住你的项目习惯与架构决策',
    manifest: {
      format: 'hachimi-package',
      version: 1,
      type: 'mcp',
      name: 'Memory 知识图谱记忆',
      mcpServers: [{
        name: 'memory',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-memory'],
        description: '本地持久化知识图谱记忆'
      }]
    }
  },
  {
    id: 'starter-mcp-context7',
    type: 'mcp',
    name: 'Context7 实时技术文档',
    author: 'Upstash',
    license: 'MIT',
    sourceName: '内置精选',
    description: '自动拉取 React / Next.js / Electron / Rust 等开源库最新版文档，拒绝过时 API',
    manifest: {
      format: 'hachimi-package',
      version: 1,
      type: 'mcp',
      name: 'Context7 实时技术文档',
      mcpServers: [{
        name: 'context7',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@upstash/context7-mcp'],
        description: '实时拉取开源库官方文档'
      }]
    }
  },
  {
    id: 'starter-mcp-thinking',
    type: 'mcp',
    name: 'Sequential Thinking 结构化推理',
    author: 'ModelContextProtocol',
    license: 'MIT',
    sourceName: '内置精选',
    description: '提供分步骤拆解、假设验证与回溯推理工具',
    manifest: {
      format: 'hachimi-package',
      version: 1,
      type: 'mcp',
      name: 'Sequential Thinking 结构化推理',
      mcpServers: [{
        name: 'sequential-thinking',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
        description: '结构化分步推理工具'
      }]
    }
  },
  {
    id: 'starter-theme-sakura',
    type: 'theme',
    name: '樱色棱镜 (Sakura Prism)',
    author: 'Hachimi Community',
    license: 'MIT',
    sourceName: '内置精选',
    description: '高通透粉紫流光极光玻璃主题，适配浅色/柔和二次元立绘',
    manifest: {
      format: 'hachimi-package',
      version: 1,
      type: 'theme',
      name: '樱色棱镜',
      theme: { intensity: 88, hue: 288, opacity: 54, 'portrait-opacity': 22, motion: true, size: 100 }
    }
  },
  {
    id: 'starter-theme-cyber',
    type: 'theme',
    name: '赛博电光青 (Cyber Prism)',
    author: 'Hachimi Community',
    license: 'MIT',
    sourceName: '内置精选',
    description: '高对比电光青蓝流动极光，专为长时间写代码优化',
    manifest: {
      format: 'hachimi-package',
      version: 1,
      type: 'theme',
      name: '赛博电光青',
      theme: { intensity: 92, hue: 155, opacity: 60, 'portrait-opacity': 16, motion: true, size: 100 }
    }
  },
  {
    id: 'starter-actions-oss',
    type: 'actions',
    name: '开源维护者动作套件',
    author: 'Hachimi Community',
    license: 'MIT',
    sourceName: '内置精选',
    description: '包含 PR 评审、Commit 生成、CHANGELOG 撰写与安全审计 4 个快捷动作',
    manifest: {
      format: 'hachimi-package',
      version: 1,
      type: 'actions',
      name: '开源维护者动作套件',
      actions: [
        {
          command: 'commit-msg',
          title: '生成规范 Commit 信息',
          description: '根据当前 Git diff 生成 Conventional Commits 中文提交说明',
          prompt: '请检查当前工作区的 git diff，生成一条简洁准确的 Conventional Commits 提交说明（包含类型、摘要与改动要点）：',
          author: 'Hachimi Community',
          enabled: true
        },
        {
          command: 'security-audit',
          title: '安全与权限审计',
          description: '排查路径遍历、命令注入、XSS、凭据泄露等安全隐患',
          prompt: '请对当前项目进行安全审计，重点检查路径遍历、命令注入、XSS/CSP 配置和敏感凭据处理，按严重程度列出问题与修复代码：',
          author: 'Hachimi Community',
          enabled: true
        },
        {
          command: 'changelog',
          title: '撰写版本更新日志',
          description: '汇总最近提交生成清晰的 GitHub Release Notes',
          prompt: '请查看最近的 Git 提交记录，整理成一份面向社区用户的 Markdown 版本更新日志（分新增功能、问题修复、破坏性变更）：',
          author: 'Hachimi Community',
          enabled: true
        }
      ]
    }
  }
];

function parseSourceSpec(raw) {
  const input = String(raw || '').trim();
  if (!input) throw new Error('请输入 GitHub 仓库（如 owner/repo）或 JSON 源地址。');

  // Direct JSON URL (https://.../hachimi.json or registry.json)
  if (/^https?:\/\/.+\.json(\?.*)?$/i.test(input)) {
    return { kind: 'json-url', url: input };
  }

  // GitHub URL: https://github.com/owner/repo(.git)?(/tree/branch)?
  const ghUrl = input.match(/^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/tree\/([A-Za-z0-9_./-]+))?\/?$/i);
  if (ghUrl) {
    return {
      kind: 'github',
      owner: ghUrl[1],
      repo: ghUrl[2],
      branch: ghUrl[3] || '',
      cloneUrl: `https://github.com/${ghUrl[1]}/${ghUrl[2]}.git`
    };
  }

  // Shorthand: owner/repo or owner/repo@branch
  const short = input.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:@([A-Za-z0-9_./-]+))?$/);
  if (short) {
    return {
      kind: 'github',
      owner: short[1],
      repo: short[2],
      branch: short[3] || '',
      cloneUrl: `https://github.com/${short[1]}/${short[2]}.git`
    };
  }

  // Generic https git repo (Gitee / GitLab / GitCode / self-hosted)
  if (/^https?:\/\/[^\s]+$/i.test(input)) {
    return { kind: 'git-url', cloneUrl: input };
  }

  throw new Error('格式不支持。请输入 owner/repo、GitHub 仓库地址或 .json 直链。');
}

async function fetchJsonWithClient(fetchFn, url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'Hachimi-OSS/0.2' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 512 * 1024) throw new Error('远端 JSON 文件超过 512 KB 安全上限。');
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function cloneShallowToTemp(cloneUrl, branch, proxyEnv = {}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hachimi-pkg-'));
  const args = ['clone', '--depth', '1'];
  if (branch) args.push('--branch', branch);
  args.push(cloneUrl, tmpDir);
  try {
    await execFileAsync('git', args, {
      timeout: 30000,
      windowsHide: true,
      env: { ...process.env, ...proxyEnv, GIT_TERMINAL_PROMPT: '0' }
    });
    return tmpDir;
  } catch (err) {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    throw new Error(`无法通过 git clone 拉取仓库：${err.message}`);
  }
}

async function fetchManifestFromSpec(rawInput, fetchFn, proxyEnv = {}, preferredFile = 'hachimi.json') {
  const spec = parseSourceSpec(rawInput);
  if (spec.kind === 'json-url') {
    const data = await fetchJsonWithClient(fetchFn, spec.url);
    return { data, tempDir: null, spec };
  }

  // Fast path for GitHub JSON manifests (no git clone needed unless it's a character pack or raw fetch fails)
  if (spec.kind === 'github') {
    const branches = spec.branch ? [spec.branch] : ['main', 'master'];
    for (const br of branches) {
      const rawUrl = `https://raw.githubusercontent.com/${spec.owner}/${spec.repo}/${br}/${preferredFile}`;
      try {
        const data = await fetchJsonWithClient(fetchFn, rawUrl, 8000);
        // If it's a character pack with local pose images, clone repo so images are available locally
        if (preferredFile === 'hachimi.json' && (data.type === 'character' || data.character?.poses)) {
          const tempDir = await cloneShallowToTemp(spec.cloneUrl, br, proxyEnv);
          return { data, tempDir, spec: { ...spec, branch: br } };
        }
        return { data, tempDir: null, spec: { ...spec, branch: br } };
      } catch {
        // try next branch or fall back to git clone
      }
    }
  }

  // Universal fallback: shallow git clone (works for GitHub, Gitee, GitCode, proxies, and image packs)
  const tempDir = await cloneShallowToTemp(spec.cloneUrl, spec.branch, proxyEnv);
  try {
    const candidates = preferredFile === 'registry.json'
      ? ['registry.json']
      : ['hachimi.json', 'pack.json'];
    for (const fname of candidates) {
      const full = path.join(tempDir, fname);
      const text = await fs.readFile(full, 'utf8').catch(() => '');
      if (text) {
        const parsed = JSON.parse(text);
        if (fname === 'pack.json' && parsed.poses) {
          return {
            data: {
              format: 'hachimi-package',
              version: 1,
              type: 'character',
              name: parsed.name,
              author: parsed.author,
              license: parsed.license,
              description: parsed.description,
              character: parsed
            },
            tempDir,
            spec
          };
        }
        return { data: parsed, tempDir, spec };
      }
    }
    throw new Error(`仓库根目录未找到 ${preferredFile} 清单文件。`);
  } catch (err) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function applyManifestPackage(manifest, tempDir, ecosystemStore) {
  if (!manifest || typeof manifest !== 'object') throw new Error('无效的社区包清单。');
  const installed = [];
  let appliedTheme = null;

  // Support installing MCP servers
  const mcpList = Array.isArray(manifest.mcpServers) ? manifest.mcpServers : [];
  if (mcpList.length) {
    const eco = await ecosystemStore.get();
    const existingNames = new Set(eco.mcpServers.map((m) => m.name));
    const additions = mcpList.filter((m) => m && m.name && !existingNames.has(m.name));
    if (additions.length) {
      await ecosystemStore.saveMcpServers([...eco.mcpServers, ...additions]);
    }
    installed.push(`MCP (${mcpList.length})`);
  }

  // Support installing Actions / prompt templates
  const actList = Array.isArray(manifest.actions)
    ? manifest.actions
    : Array.isArray(manifest.skills)
      ? manifest.skills
      : [];
  if (actList.length) {
    const eco = await ecosystemStore.get();
    const existingTitles = new Set(eco.skills.map((s) => s.title));
    const additions = actList.filter((a) => a && (a.title || a.command) && !existingTitles.has(a.title));
    if (additions.length) {
      await ecosystemStore.saveSkills([...eco.skills, ...additions]);
    }
    installed.push(`快捷动作 (${actList.length})`);
  }

  // Support installing Theme settings (validated strictly)
  const themeObj = manifest.theme || (manifest.format === 'hachimi-theme' ? manifest.settings : null);
  if (themeObj && typeof themeObj === 'object') {
    appliedTheme = themeObj;
    installed.push('主题配色');
  }

  // Support installing Character pack (requires tempDir with local pose images)
  const charMeta = manifest.character || (manifest.poses ? manifest : null);
  if (charMeta && charMeta.poses && tempDir) {
    const packJsonPath = path.join(tempDir, 'pack.json');
    const exists = await fs.stat(packJsonPath).then(() => true, () => false);
    if (!exists) {
      await fs.writeFile(packJsonPath, JSON.stringify({
        name: charMeta.name || manifest.name || 'Community Character',
        author: charMeta.author || manifest.author || 'Community',
        license: charMeta.license || manifest.license || 'Custom',
        description: charMeta.description || manifest.description || '',
        poses: charMeta.poses
      }), 'utf8');
    }
    const pack = await ecosystemStore.importCharacterPack(tempDir);
    installed.push(`角色包 (${pack.name})`);
  }

  if (!installed.length) {
    throw new Error('清单中没有可安装的内容（需包含 mcpServers、actions、theme 或 character）。');
  }
  return {
    name: manifest.name || '社区扩展包',
    installed,
    theme: appliedTheme,
    ecosystem: await ecosystemStore.get()
  };
}

async function installFromSource(rawInput, ecosystemStore, fetchFn, proxyEnv = {}) {
  const { data, tempDir } = await fetchManifestFromSpec(rawInput, fetchFn, proxyEnv, 'hachimi.json');
  try {
    return await applyManifestPackage(data, tempDir, ecosystemStore);
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function fetchRegistryCatalog(registryUrls, fetchFn, proxyEnv = {}) {
  const items = [...BUILTIN_CATALOG];
  const errors = [];
  for (const rawUrl of registryUrls ?? []) {
    try {
      const { data, tempDir } = await fetchManifestFromSpec(rawUrl, fetchFn, proxyEnv, 'registry.json');
      if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      const list = Array.isArray(data?.packages) ? data.packages : Array.isArray(data) ? data : [];
      const sourceName = data?.name || rawUrl;
      for (const pkg of list) {
        if (!pkg || !pkg.name || (!pkg.repo && !pkg.url && !pkg.manifest)) continue;
        items.push({
          id: pkg.id || `${sourceName}-${pkg.name}`,
          type: pkg.type || 'bundle',
          name: String(pkg.name).slice(0, 80),
          author: String(pkg.author || 'Community').slice(0, 60),
          license: String(pkg.license || 'MIT').slice(0, 40),
          description: String(pkg.description || '').slice(0, 180),
          sourceName,
          repo: pkg.repo || pkg.url || '',
          manifest: pkg.manifest || null
        });
      }
    } catch (err) {
      errors.push({ url: rawUrl, error: err.message });
    }
  }
  return { items, errors };
}

module.exports = {
  BUILTIN_CATALOG,
  parseSourceSpec,
  applyManifestPackage,
  installFromSource,
  fetchRegistryCatalog
};
