<p align="center">
  <img src="assets/icon.png" width="96" height="96" alt="OpenGravity (Hachimi) Logo">
</p>

<h1 align="center">OpenGravity (Hachimi)</h1>

<p align="center">
  非官方开源、高度自由、零服务器社区生态的桌面 AI 工作台 —— 以官方 <strong>Antigravity CLI (<code>agy acp</code>)</strong> 为内核。<br>
  <em>Unofficial open-source iridescent glass desktop workbench powered by the official Antigravity CLI.</em>
</p>

<p align="center">
  <a href="https://github.com/theVivia/OpenGravity/releases/download/v0.3.0/OpenGravity-promo.mp4"><strong>▶ 观看 / 下载宣传视频 (1080p MP4)</strong></a> ·
  <a href="promo/OpenGravity-promo.mp4">仓库内视频文件</a> ·
  <a href="promo/render.cjs">纯代码视频渲染脚本</a>
</p>

---

## 核心理念

- **内核纯粹合规**：源代码采用 [MIT 许可](LICENSE)，不包含官方 CLI 或任何账号凭据。用户在本机通过官方 `agy acp --login` 登录自己的账号，本应用仅通过本地 JSON-RPC (ACP) 与官方 `agy` 命令通信，绝不接触账号凭据。
- **零服务器去中心化社区**：无需维护任何后端服务器！通过 [社区扩展规范 (COMMUNITY_SPEC.md)](COMMUNITY_SPEC.md)，任何社区作者只需在自己的 GitHub / Gitee 仓库放一个 `hachimi.json`，用户填 `owner/repo` 即可一键安装；也可订阅基于 GitHub PR 审核的 `registry.json` 社区索引源。
- **比官方客户端更自由**：流动虹彩玻璃美学、原生 Antigravity 会话秒开同步、实时思考链与计时、官方零 Token 云端额度同步、可视化 MCP 扩展、多标签代码工作台、集成终端与全局命令面板全部开箱即用。

> **免责声明**：OpenGravity（代号 Hachimi）为独立开源社区项目，与 Google、Anthropic、OpenAI 等公司无任何官方隶属或背书关系。

## 功能总览

1. **无缝 Antigravity 原生融合**
   - 自动检测并连接本机 `agy acp`（跨电脑自动读取 Windows/macOS/Linux 系统代理，支持自定义覆盖）
   - 同步你在 Antigravity 中的真实会话（按项目分组），点击毫秒级秒开历史对话并复用常驻内核进程；IDE 原生会话续聊自动无缝迁移为可写 ACP 会话
   - 输入框键入 `/` 呼出 **Antigravity 原生指令**（`/goal`、`/plan`、`/compact`、`/schedule`、`/browser`、`/teamwork` 等），占位提示实时联动当前所选模型
   - 实时思考状态卡片（`正在思考… X.Xs` 动态计时 + 流式思考链展开 + 历史思考链回放）
   - 底部支持多模型切换、思考强度调节、**权限盾牌模式**（`Default` / `Accept edits` / `Auto` / `Plan` / `Turbo 免确认`）以及图片粘贴/拖拽多模态发送
   - 系统托盘后台驻留（关闭窗口最小化到托盘，托盘右键支持「重启 Hachimi」与「彻底退出并暂停所有任务」）+ 单实例自动唤醒
2. **现代桌面工作流**
   - 左侧独立功能导航轨（主页、代码工作台、自动化工作流、MCP 扩展、Git 变更、终端、虹彩外观与内核设置）
   - 左下角**实时云端额度卡片**：通过官方 `agy -p "/usage" --output-format json` 查询（**零 Token 消耗、不走模型推理**），同步 Gemini Models 与 Claude & GPT models 的 5h / 周剩余百分比及重置倒计时，并在启动、连接及每轮对话结束后自动刷新
   - 完整会话操作菜单（行内重命名、置顶、标记未读、复制 ID、导出 Markdown、归档、删除）
   - 全局命令面板 (`Ctrl+K`)、快捷键一览 (`Ctrl+/`)、全弹窗统一 `Esc` / 点击遮罩退出、拖拽上传文件/图片、可点击 `file://` 链接直达代码工作台对应行号
3. **多标签代码工作台 + 内置终端 (`Ctrl+\``)**
   - 多标签编辑、行号与光标行列显示、文件树行内重命名/二次确认删除、全文搜索跳转行号、Markdown 实时预览、彩色 Git Diff、一键收起 (`Ctrl+Shift+E`)
   - 零原生依赖集成终端，支持整棵进程树终止与一键将报错「发给 AI 诊断」
4. **去中心化开源社区生态**
   - **社区发现**：输入任意 `owner/repo` / Git URL / JSON 直链一键安装，或订阅多个社区 `registry.json` 源
   - **MCP 服务器**：内置热门社区 MCP 一键预设，连接会话自动注入 `agy acp`
   - **快捷动作 (Actions)**：通过输入框 `＋ → Actions` 触发，支持 JSON 包导入导出
   - **虹彩外观与社区角色包**：3 层流动虹彩光带 + 5 套预设 + 支持导入本地或 GitHub 社区角色包 (`pack.json`)

## 快速开始

```powershell
# 1. 安装官方 Antigravity CLI 并在终端登录自己的账号
agy acp --login

# 2. 启动应用
npm ci
npm start
```

> 如果目标电脑尚未安装 `agy`，打开应用后可在「生态与内核 → Antigravity 内核」点击「一键安装 / 更新 CLI」（会自动注入当前电脑的系统代理）。

## 测试与验证

```powershell
# 运行全部 7 组单元测试（ACP、工作区、生态、去中心化社区、Markdown、终端、官方 /usage 解析）
npm test

# 运行桌面端冒烟测试
npm run smoke
```

## 开源与社区

- 扩展开发与发布指南：[COMMUNITY_SPEC.md](COMMUNITY_SPEC.md)
- 示例模板目录：[examples/](examples/)
- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)

## 开源协议与素材署名

本项目采用**代码与角色素材分离授权**：

- **源代码**：采用 [MIT License](LICENSE) 开源，可自由使用、修改与分发。
- **桌宠角色素材（`assets/crosspet/`）**：采用 **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)**（署名-非商业性使用-相同方式共享），来源 **CrossPet** 及相关社区创作者，完整署名与说明见 [assets/crosspet/LICENSE.md](assets/crosspet/LICENSE.md)。
- **背景立绘与头像图标（`assets/gemini-*.png`、`assets/icon.png`、`assets/icon.ico`）**：非官方社区二次元同人展示素材，**不包含在 MIT 商用授权范围内**。如原作者对使用或署名有任何异议，请提交 GitHub Issue，我们将第一时间修改或移除。
