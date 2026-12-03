# Hachimi 去中心化社区扩展规范（Zero-Server Community Spec v1）

Hachimi 采用 **零服务器、去中心化的 Git / GitHub 仓库源架构**（类似 Homebrew Tap / Obsidian Community Plugins / Lazy.nvim），不需要任何后端服务器或托管费用，即可构建开放、可持续的社区生态：

- **作者零门槛发布**：在任意公开 GitHub / Gitee / Git 仓库根目录放一个 `hachimi.json`，用户把 `owner/repo` 粘贴进 Hachimi「社区发现」即可一键拉取安装。
- **PR 审核式社区市场**：项目维护者只需在 GitHub 建一个免费公开仓库维护一份 `registry.json`，社区作者提交 PR 合并后，所有订阅该源的 Hachimi 客户端都会自动刷新展示。
- **自动代理穿透与克隆兜底**：优先通过 Electron `net.fetch`（自动继承系统代理）读取 `raw.githubusercontent.com`；遇图片角色包或网络受限时自动降级为 `git clone --depth 1`。
- **声明式安全模型**：所有社区包只包含纯声明式 JSON 与图片资源，不执行远端任意 JavaScript，强制校验路径防穿越与体积上限。

---

## 1. 社区扩展包清单：`hachimi.json`

放置在你的 Git 仓库根目录。一个包可以只提供一种能力，也可以作为 `bundle` 同时包含主题、MCP、快捷动作与角色包：

```json
{
  "format": "hachimi-package",
  "version": 1,
  "id": "my-awesome-pack",
  "type": "bundle",
  "name": "我的 Hachimi 开源扩展包",
  "author": "YourGitHubName",
  "license": "MIT",
  "description": "一句话说明这个包的功能",
  "theme": {
    "intensity": 86,
    "hue": 288,
    "opacity": 56,
    "portrait-opacity": 20,
    "motion": true,
    "size": 100
  },
  "mcpServers": [
    {
      "name": "memory",
      "enabled": true,
      "transport": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-memory"],
      "description": "持久化本地知识图谱记忆"
    }
  ],
  "actions": [
    {
      "command": "translate",
      "title": "技术文档中英互译",
      "description": "保留代码块与专业术语的自然翻译",
      "prompt": "请将以下技术文档翻译为流畅自然的中文，保留代码块与专有名词：",
      "author": "YourGitHubName",
      "enabled": true
    }
  ],
  "character": {
    "name": "My Mascot",
    "author": "ArtistName",
    "license": "CC BY-NC-SA 4.0",
    "poses": {
      "idle": "poses/idle.webp",
      "thinking": "poses/thinking.webp",
      "writing": "poses/writing.webp",
      "asking": "poses/asking.webp",
      "happy": "poses/happy.webp"
    }
  }
}
```

### 用户安装方式
在 Hachimi 打开 **「生态与内核 → 社区发现」**，顶部输入框支持以下任意格式：
- `owner/repo`（自动尝试 `main` / `master` 分支）
- `owner/repo@v1`（指定分支或标签）
- `https://github.com/owner/repo`
- `https://gitee.com/owner/repo.git`（任意 HTTPS Git 仓库）
- `https://example.com/path/hachimi.json`（任意静态 JSON 直链）

---

## 2. 社区索引源清单：`registry.json`

任何人都可以建一个免费公开 GitHub / Gitee 仓库，在根目录放 `registry.json` 作为社区市场索引源：

```json
{
  "format": "hachimi-registry",
  "version": 1,
  "name": "Hachimi Community Registry",
  "description": "社区开源扩展目录（通过 GitHub PR 审核收录）",
  "packages": [
    {
      "id": "sakura-theme",
      "type": "theme",
      "name": "樱色棱镜主题",
      "author": "Alice",
      "license": "MIT",
      "description": "粉紫流光玻璃主题",
      "repo": "alice/hachimi-sakura-theme"
    }
  ]
}
```

- 每个条目提供 `repo`（指向作者自己的 `owner/repo`）或直接内联 `manifest` 对象即可。
- 用户在「社区发现 → 订阅去中心化社区索引源」中添加该仓库或直链后，即可浏览、搜索并一键安装源内的全部扩展。

参考模板文件见 [examples/](file:///e:/dsh-workspace/Hachimi/examples/)。
