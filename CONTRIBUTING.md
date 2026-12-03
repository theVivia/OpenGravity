# 贡献指南 (Contributing to Hachimi)

感谢你关注 **Hachimi**！这是一个面向社区、零构建依赖的开源 Antigravity ACP 桌面客户端。

## 项目结构

- `main.cjs` — Electron 主进程、安全 IPC 路由、CLI 检测与 ACP 生命周期管理
- `acp.cjs` — 纯 Node.js JSON-RPC 2.0 ACP 协议客户端
- `workspace.cjs` — 工作区安全路径校验、文件读写、创建/重命名/删除、Git 状态与全文搜索
- `terminal.cjs` — 零原生依赖的工作区终端命令执行器
- `ecosystem.cjs` — MCP 服务器、斜杠技能、角色包与内核配置持久化管理
- `preload.cjs` — `contextIsolation: true` 沙箱桥接层
- `index.html` / `style.css` / `markdown.js` / `renderer.js` — 前端界面、零依赖 Markdown 渲染器与交互逻辑
- `assets/icon.{svg,png,ico}` — Hachimi 开源原创应用图标

## 安全与开源原则

1. **绝不触碰用户凭据**：认证完全交由本机官方 `agy acp --login` 处理。
2. **保持严格沙箱与 CSP**：渲染进程启用 `sandbox: true` 与 `contextIsolation: true`，禁止远程脚本与未转义的 `innerHTML` 注入。
3. **零原生编译依赖**：避免引入 `node-pty` 等需要本地编译的原生模块，保证 `npm ci && npm start` 开箱即用。
4. **版权清晰**：请勿向仓库提交无明确开源许可的第三方立绘或角色素材；社区素材应通过「生态中心 → 角色包」由用户自行导入。

## 提交前验证

```powershell
npm test
npm run smoke
```
