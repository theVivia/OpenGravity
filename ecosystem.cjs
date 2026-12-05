const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DEFAULT_SKILLS = [
  {
    id: 'builtin-review',
    command: '/review',
    title: '代码审查',
    description: '审查当前改动或指定文件的 Bug、安全隐患与性能问题',
    prompt: '请帮我审查以下代码或当前工作区的 Git 改动，重点指出潜在 Bug、边界条件、安全风险和可维护性改进建议：',
    author: 'Hachimi Community',
    enabled: true
  },
  {
    id: 'builtin-explain',
    command: '/explain',
    title: '架构与代码讲解',
    description: '用清晰的结构解释代码逻辑与数据流',
    prompt: '请用简洁清晰的中文讲解下面这段代码或模块的设计思路、核心流程和关键依赖：',
    author: 'Hachimi Community',
    enabled: true
  },
  {
    id: 'builtin-refactor',
    command: '/refactor',
    title: '重构优化',
    description: '保持行为不变的前提下简化结构、提升可读性',
    prompt: '请在不改变外部行为的前提下，分析并重构以下目标代码，减少重复逻辑并提升清晰度：',
    author: 'Hachimi Community',
    enabled: true
  },
  {
    id: 'builtin-fix',
    command: '/fix',
    title: '错误诊断与修复',
    description: '定位报错根因并给出最小化修复方案',
    prompt: '请帮我分析以下报错信息的根本原因，并给出最小化、可验证的修复方案：',
    author: 'Hachimi Community',
    enabled: true
  },
  {
    id: 'builtin-test',
    command: '/test',
    title: '补充单元测试',
    description: '为指定模块编写覆盖核心路径与边界条件的测试',
    prompt: '请为以下模块编写简洁可靠的单元测试，覆盖正常路径和主要边界/异常情况：',
    author: 'Hachimi Community',
    enabled: true
  }
];

const DEFAULT_CONFIG = {
  version: 1,
  cli: {
    customPath: '',
    extraArgs: [],
    proxy: 'auto',
    autoConnect: true,
    skipPermissions: false,
    systemPrompt: ''
  },
  mcpServers: [],
  skills: DEFAULT_SKILLS,
  characterPacks: [],
  registries: []
};

class EcosystemStore {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.configFile = path.join(baseDir, 'hachimi-ecosystem.json');
    this.packsDir = path.join(baseDir, 'character-packs');
    this.data = null;
  }

  async load() {
    if (this.data) return this.data;
    try {
      const raw = await fs.readFile(this.configFile, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = {
        version: 1,
        cli: {
          customPath: typeof parsed.cli?.customPath === 'string' ? parsed.cli.customPath : '',
          extraArgs: Array.isArray(parsed.cli?.extraArgs) ? parsed.cli.extraArgs.filter((x) => typeof x === 'string') : [],
          proxy: typeof parsed.cli?.proxy === 'string' && parsed.cli.proxy.trim() ? parsed.cli.proxy.trim() : 'auto',
          autoConnect: parsed.cli?.autoConnect !== false,
          skipPermissions: Boolean(parsed.cli?.skipPermissions),
          systemPrompt: typeof parsed.cli?.systemPrompt === 'string' ? parsed.cli.systemPrompt : ''
        },
        mcpServers: Array.isArray(parsed.mcpServers) ? parsed.mcpServers : [],
        skills: Array.isArray(parsed.skills) && parsed.skills.length ? parsed.skills : [...DEFAULT_SKILLS],
        characterPacks: Array.isArray(parsed.characterPacks) ? parsed.characterPacks : [],
        registries: Array.isArray(parsed.registries) ? parsed.registries.filter((u) => typeof u === 'string' && u.trim()) : []
      };
    } catch {
      this.data = structuredClone(DEFAULT_CONFIG);
    }
    return this.data;
  }

  async save() {
    await fs.mkdir(this.baseDir, { recursive: true });
    await fs.writeFile(this.configFile, JSON.stringify(this.data, null, 2) + '\n', 'utf8');
    return this.data;
  }

  async get() {
    return this.load();
  }

  async saveRegistries(urls) {
    await this.load();
    if (!Array.isArray(urls)) throw new Error('无效的社区源列表。');
    const clean = [...new Set(urls.map((u) => String(u ?? '').trim()).filter(Boolean))].slice(0, 20);
    this.data.registries = clean;
    return this.save();
  }

  async saveCli(cli) {
    await this.load();
    this.data.cli = {
      customPath: typeof cli?.customPath === 'string' ? cli.customPath.trim() : '',
      extraArgs: Array.isArray(cli?.extraArgs)
        ? cli.extraArgs.map((s) => String(s).trim()).filter(Boolean)
        : [],
      proxy: typeof cli?.proxy === 'string' && cli.proxy.trim() ? cli.proxy.trim() : 'auto',
      autoConnect: cli?.autoConnect !== false,
      skipPermissions: Boolean(cli?.skipPermissions),
      systemPrompt: typeof cli?.systemPrompt === 'string' ? cli.systemPrompt.slice(0, 8000) : ''
    };
    return this.save();
  }

  async saveMcpServers(servers) {
    await this.load();
    if (!Array.isArray(servers)) throw new Error('无效的 MCP 服务器列表。');
    this.data.mcpServers = servers.map((item) => ({
      id: typeof item.id === 'string' && item.id ? item.id : randomUUID(),
      name: String(item.name ?? '').trim() || 'unnamed-mcp',
      enabled: Boolean(item.enabled),
      transport: ['stdio', 'http', 'sse'].includes(item.transport) ? item.transport : 'stdio',
      command: String(item.command ?? '').trim(),
      args: Array.isArray(item.args) ? item.args.map(String) : [],
      env: item.env && typeof item.env === 'object' ? Object.fromEntries(
        Object.entries(item.env).map(([k, v]) => [String(k), String(v)])
      ) : {},
      url: String(item.url ?? '').trim(),
      description: String(item.description ?? '').trim()
    }));
    return this.save();
  }

  async getAcpMcpServers() {
    await this.load();
    const out = [];
    for (const srv of this.data.mcpServers) {
      if (!srv.enabled) continue;
      if (srv.transport === 'stdio' && srv.command) {
        out.push({
          name: srv.name,
          command: srv.command,
          args: srv.args ?? [],
          env: Object.entries(srv.env ?? {}).map(([name, value]) => ({ name, value }))
        });
      } else if ((srv.transport === 'http' || srv.transport === 'sse') && srv.url) {
        out.push({
          name: srv.name,
          type: srv.transport,
          url: srv.url,
          headers: []
        });
      }
    }
    return out;
  }

  async saveSkills(skills) {
    await this.load();
    if (!Array.isArray(skills)) throw new Error('无效的技能列表。');
    this.data.skills = skills.map((item) => {
      let cmd = String(item.command ?? '').trim();
      if (cmd && !cmd.startsWith('/')) cmd = '/' + cmd;
      return {
        id: typeof item.id === 'string' && item.id ? item.id : randomUUID(),
        command: cmd || '/custom',
        title: String(item.title ?? '').trim() || cmd || '未命名技能',
        description: String(item.description ?? '').trim(),
        prompt: String(item.prompt ?? ''),
        author: String(item.author ?? 'Community').trim(),
        enabled: item.enabled !== false
      };
    });
    return this.save();
  }

  async importCharacterPack(folderPath) {
    await this.load();
    const manifestPath = path.join(folderPath, 'pack.json');
    let manifest;
    try {
      manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    } catch {
      throw new Error('所选目录缺少有效的 pack.json 清单文件。');
    }
    if (!manifest.name || typeof manifest.name !== 'string') {
      throw new Error('pack.json 必须包含角色包名称 (name)。');
    }
    const id = 'pack-' + randomUUID().slice(0, 8);
    const dest = path.join(this.packsDir, id);
    await fs.mkdir(dest, { recursive: true });
    const poseNames = ['idle', 'thinking', 'writing', 'asking', 'happy', 'error'];
    const poses = {};
    for (const pose of poseNames) {
      const rel = manifest.poses?.[pose];
      if (!rel || typeof rel !== 'string' || path.isAbsolute(rel) || rel.includes('..')) continue;
      const src = path.join(folderPath, rel);
      const ext = path.extname(src).toLowerCase();
      if (!['.png', '.webp', '.jpg', '.jpeg', '.gif'].includes(ext)) continue;
      const data = await fs.readFile(src);
      if (data.length > 10 * 1024 * 1024) continue;
      const outName = `${pose}${ext}`;
      await fs.writeFile(path.join(dest, outName), data);
      poses[pose] = `data:image/${ext.slice(1) === 'jpg' ? 'jpeg' : ext.slice(1)};base64,${data.toString('base64')}`;
    }
    if (!Object.keys(poses).length) {
      await fs.rm(dest, { recursive: true, force: true });
      throw new Error('角色包中没有找到可用的表情图片（支持 png/webp/jpg/gif）。');
    }
    const pack = {
      id,
      name: manifest.name.slice(0, 60),
      author: String(manifest.author ?? 'Community').slice(0, 60),
      license: String(manifest.license ?? 'Custom').slice(0, 60),
      description: String(manifest.description ?? '').slice(0, 160),
      poses
    };
    this.data.characterPacks.push(pack);
    await this.save();
    return pack;
  }

  async removeCharacterPack(id) {
    await this.load();
    this.data.characterPacks = this.data.characterPacks.filter((p) => p.id !== id);
    await fs.rm(path.join(this.packsDir, id), { recursive: true, force: true }).catch(() => {});
    return this.save();
  }
}

module.exports = { EcosystemStore, DEFAULT_SKILLS };
