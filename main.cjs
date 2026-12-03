const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, net, screen, session: electronSession, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { AcpClient, choices } = require('./acp.cjs');
const workspace = require('./workspace.cjs');
const { EcosystemStore } = require('./ecosystem.cjs');
const { WorkspaceTerminal } = require('./terminal.cjs');
const community = require('./community.cjs');
const { parseUsageJson } = require('./usage.cjs');

const execFileAsync = promisify(execFile);

const page = path.join(__dirname, 'index.html');
const appIcon = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const smoke = process.argv.includes('--smoke-test');
const liveTest = process.argv.includes('--live-test');
const testing = smoke || liveTest;
if (process.platform === 'win32' && !testing) {
  app.setAppUserModelId('com.thevivia.opengravity');
}
if (testing) app.setPath('userData', path.join(app.getPath('temp'), liveTest ? 'hachimi-live' : 'hachimi-smoke'));

let hasSingleInstanceLock = true;
if (!testing) {
  hasSingleInstanceLock = app.requestSingleInstanceLock();
  if (!hasSingleInstanceLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (window && !window.isDestroyed()) {
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
      }
    });
  }
}

let window;
let tray;
let appIconImage = null;
let lastNormalBounds = null;
let isQuitting = false;
const sessionPool = new Map(); // sessionId -> { sessionId, client, directory, options, busy, tier, mcpCount }
const activeClients = new Set(); // live AcpClient instances
const permOwners = new Map(); // permissionId -> { client, sessionId }
const suppressReplaySessions = new Set(); // sessionId -> skip replayed message chunks
const replayedCounts = new Map(); // sessionId -> count during session/load
let activeSessionId = null;
let connecting = false;
let selectedDirectory;
let ecosystem;
let terminal;

function emit(type, data, sessionId = activeSessionId) {
  if (window && !window.isDestroyed()) window.webContents.send('acp:event', { type, data, sessionId });
}

function getSessionEntry(targetSessionId = null) {
  const sid = targetSessionId || activeSessionId;
  if (!sid) throw new Error('请先连接 Antigravity');
  const entry = sessionPool.get(sid);
  if (!entry || !entry.client || entry.client.closed) throw new Error('请先连接 Antigravity');
  return entry;
}

function isClientBusy(conn) {
  for (const entry of sessionPool.values()) {
    if (entry.client === conn && entry.busy) return true;
  }
  return false;
}

function findIdleClient() {
  for (const conn of activeClients) {
    if (!conn.closed && !isClientBusy(conn)) return conn;
  }
  return null;
}

function closeAllClients() {
  for (const conn of [...activeClients]) {
    try { conn.close(); } catch {}
  }
  activeClients.clear();
  sessionPool.clear();
  permOwners.clear();
  activeSessionId = null;
}

function emitTerminal(payload) {
  if (window && !window.isDestroyed()) window.webContents.send('terminal:event', payload);
}

async function resolveProxyEnv(setting = 'auto') {
  const mode = (setting || 'auto').trim();
  if (mode === 'none') return { proxyUrl: '', env: {} };
  let proxyUrl = '';
  if (mode !== 'auto') {
    proxyUrl = /^[a-z]+:\/\//i.test(mode) ? mode : `http://${mode}`;
  } else {
    try {
      const raw = await electronSession.defaultSession.resolveProxy('https://daily-cloudcode-pa.googleapis.com');
      // e.g. "PROXY 127.0.0.1:7890; DIRECT" or "SOCKS5 127.0.0.1:10808"
      for (const part of String(raw || '').split(';')) {
        const trimmed = part.trim();
        const m = trimmed.match(/^(PROXY|HTTPS|SOCKS5|SOCKS4|SOCKS)\s+(\S+)$/i);
        if (m) {
          const scheme = m[1].toUpperCase().startsWith('SOCKS') ? 'socks5' : 'http';
          proxyUrl = `${scheme}://${m[2]}`;
          break;
        }
      }
    } catch {}
    if (!proxyUrl) {
      proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY || '';
    }
  }
  if (!proxyUrl) return { proxyUrl: '', env: {} };
  return {
    proxyUrl,
    env: {
      HTTP_PROXY: proxyUrl,
      HTTPS_PROXY: proxyUrl,
      ALL_PROXY: proxyUrl,
      http_proxy: proxyUrl,
      https_proxy: proxyUrl,
      all_proxy: proxyUrl
    }
  };
}

async function findAgy(customPath = '') {
  if (customPath && path.isAbsolute(customPath)) {
    if (await fs.stat(customPath).then((item) => item.isFile(), () => false)) return customPath;
  }
  const name = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'agy', 'bin'),
    path.join(app.getPath('home'), '.local', 'bin'),
    ...(process.env.PATH ?? '').split(path.delimiter)
  ];
  for (const dir of dirs) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    if (await fs.stat(candidate).then((item) => item.isFile(), () => false)) return candidate;
  }
  throw new Error('找不到 agy。安装官方 Antigravity CLI 并运行 agy acp --login 后重连。');
}

function handle(name, callback) {
  ipcMain.handle(name, (event, ...params) => {
    const source = new URL(event.senderFrame.url);
    if (event.sender !== window.webContents || source.protocol !== 'file:' || fileURLToPath(source) !== page) {
      throw new Error('无效的应用窗口');
    }
    return callback(...params);
  });
}

function reportChoices(entry) {
  if (!entry) return;
  emit('config', entry.options, entry.sessionId);
}

function getSafeNormalBounds(saved = null) {
  const workArea = screen.getPrimaryDisplay()?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
  const defaultW = Math.min(1320, Math.max(920, workArea.width - 100));
  const defaultH = Math.min(840, Math.max(620, workArea.height - 80));
  const maxNormalW = Math.max(920, workArea.width - 32);
  const maxNormalH = Math.max(620, workArea.height - 32);

  const validSavedW = Number.isInteger(saved?.width) && saved.width >= 860 && saved.width <= maxNormalW;
  const validSavedH = Number.isInteger(saved?.height) && saved.height >= 580 && saved.height <= maxNormalH;
  const width = validSavedW ? saved.width : defaultW;
  const height = validSavedH ? saved.height : defaultH;

  let x = Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2));
  let y = Math.round(workArea.y + Math.max(0, (workArea.height - height) / 2));
  if (Number.isInteger(saved?.x) && Number.isInteger(saved?.y)) {
    const visible = screen.getAllDisplays().some((d) => {
      const wa = d.workArea;
      return saved.x + width > wa.x + 80 && saved.x < wa.x + wa.width - 80
        && saved.y + height > wa.y + 60 && saved.y < wa.y + wa.height - 60;
    });
    if (visible) { x = saved.x; y = saved.y; }
  }
  return { x, y, width, height };
}

function isNearWorkArea(bounds) {
  if (!bounds) return false;
  const wa = (screen.getDisplayMatching(bounds) || screen.getPrimaryDisplay())?.workArea;
  if (!wa) return false;
  return bounds.width >= wa.width - 20 && bounds.height >= wa.height - 20;
}

// Window Controls (Frameless custom titlebar)
handle('win:minimize', () => { window?.minimize(); });
handle('win:maximize', () => {
  if (!window || window.isDestroyed()) return false;
  if (window.isFullScreen()) {
    window.setFullScreen(false);
  }
  if (window.isMaximized()) {
    window.unmaximize();
    const after = window.getBounds();
    const wa = (screen.getDisplayMatching(after) || screen.getPrimaryDisplay())?.workArea;
    if (wa && (after.width >= wa.width - 20 || after.height >= wa.height - 20)) {
      const target = (lastNormalBounds && !isNearWorkArea(lastNormalBounds))
        ? lastNormalBounds
        : getSafeNormalBounds();
      window.setBounds(target);
    }
  } else {
    const cur = window.getBounds();
    if (!isNearWorkArea(cur) && cur.width >= 860 && cur.height >= 580) {
      lastNormalBounds = { ...cur };
    }
    window.maximize();
  }
  const maximized = window.isMaximized();
  window.webContents.send('win:state', { maximized });
  return maximized;
});
handle('win:close', () => { window?.close(); });
handle('win:isMaximized', () => Boolean(window?.isMaximized()));

function normalizeAcpCwd(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch {}
  if (process.platform === 'win32' && /^[\\/][A-Za-z]:/.test(decoded)) {
    decoded = decoded.slice(1);
  }
  return path.normalize(decoded);
}

handle('app:initial', async () => {
  if (testing) selectedDirectory ??= __dirname;
  else selectedDirectory ??= app.getPath('home');
  return {
    directory: selectedDirectory,
    smoke,
    liveTest,
    version: app.getVersion(),
    platform: process.platform
  };
});

handle('app:choose', async () => {
  const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
  if (result.canceled) return null;
  selectedDirectory = result.filePaths[0];
  return selectedDirectory;
});

handle('app:restoreWorkspace', async (directory) => {
  if (
    typeof directory !== 'string' || !path.isAbsolute(directory) ||
    !await fs.stat(directory).then((entry) => entry.isDirectory(), () => false)
  ) {
    throw new Error('原会话的工作区不可用。');
  }
  selectedDirectory = directory;
  return selectedDirectory;
});

const EXTERNAL_OPEN_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.svg', '.tif', '.tiff', '.psd',
  '.mp4', '.mov', '.mkv', '.avi', '.webm', '.mp3', '.wav', '.flac', '.ogg',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.7z', '.rar', '.tar', '.gz', '.exe', '.msi', '.lnk',
  '.cmo3', '.moc3', '.can3', '.blend', '.fbx', '.obj', '.glb', '.gltf', '.unitypackage', '.uasset', '.jar'
]);

async function resolveSafeLocalPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) throw new Error('无效的本地路径');
  let target = rawPath.trim();
  if (/^file:\/\//i.test(target)) {
    target = fileURLToPath(target.split('#')[0]);
  } else if (!path.isAbsolute(target)) {
    if (!selectedDirectory) throw new Error('请先选择项目目录');
    target = path.resolve(selectedDirectory, target);
  }
  const st = await fs.stat(target).catch(() => null);
  if (!st) throw new Error(`路径不存在：${target}`);
  return { fsPath: target, isDir: st.isDirectory() };
}

handle('app:openFolder', async (targetDir = null) => {
  const dir = (typeof targetDir === 'string' && targetDir.trim()) ? targetDir.trim() : selectedDirectory;
  if (!dir) throw new Error('请先选择项目目录');
  const errMsg = await shell.openPath(dir);
  if (errMsg) throw new Error(errMsg);
  return true;
});

handle('shell:openPath', async (rawPath) => {
  const { fsPath } = await resolveSafeLocalPath(rawPath);
  const errMsg = await shell.openPath(fsPath);
  if (errMsg) throw new Error(errMsg);
  return fsPath;
});

handle('shell:revealPath', async (rawPath) => {
  const { fsPath } = await resolveSafeLocalPath(rawPath);
  shell.showItemInFolder(fsPath);
  return fsPath;
});

handle('shell:openInTerminal', async (targetDir = null) => {
  const raw = (typeof targetDir === 'string' && targetDir.trim()) ? targetDir.trim() : selectedDirectory;
  if (!raw) throw new Error('请先选择项目目录');
  const { fsPath, isDir } = await resolveSafeLocalPath(raw);
  const cwd = isDir ? fsPath : path.dirname(fsPath);
  if (process.platform === 'win32') {
    const escaped = cwd.replace(/'/g, "''");
    launchWindowsPowerShell(`Set-Location -LiteralPath '${escaped}'`, process.env);
  } else {
    await shell.openPath(cwd);
  }
  return cwd;
});

handle('shell:openInEditor', async (rawPath = null) => {
  const raw = (typeof rawPath === 'string' && rawPath.trim()) ? rawPath.trim() : selectedDirectory;
  if (!raw) throw new Error('请先选择项目目录或文件');
  const { fsPath } = await resolveSafeLocalPath(raw);
  const candidates = process.platform === 'win32'
    ? ['code.cmd', 'cursor.cmd', 'antigravity.cmd', 'code', 'cursor', 'antigravity']
    : ['code', 'cursor', 'antigravity'];
  for (const bin of candidates) {
    try {
      const child = spawn(bin, [fsPath], { detached: true, stdio: 'ignore', shell: process.platform === 'win32', windowsHide: true });
      const ok = await new Promise((resolve) => {
        let settled = false;
        child.once('error', () => { if (!settled) { settled = true; resolve(false); } });
        child.once('spawn', () => { if (!settled) { settled = true; child.unref(); resolve(true); } });
      });
      if (ok) return { launched: bin, path: fsPath };
    } catch {}
  }
  const errMsg = await shell.openPath(fsPath);
  if (errMsg) throw new Error(errMsg);
  return { launched: 'default', path: fsPath };
});

handle('app:showEditMenu', ({ hasSelection = false, isEditable = false } = {}) => {
  if (!window || window.isDestroyed()) return false;
  const template = [];
  if (isEditable) {
    template.push(
      { label: '撤销', role: 'undo' },
      { label: '重做', role: 'redo' },
      { type: 'separator' },
      { label: '剪切', role: 'cut', enabled: Boolean(hasSelection) },
      { label: '复制', role: 'copy', enabled: Boolean(hasSelection) },
      { label: '粘贴', role: 'paste' },
      { type: 'separator' },
      { label: '全选', role: 'selectAll' }
    );
  } else {
    template.push(
      { label: '复制', role: 'copy', enabled: Boolean(hasSelection) },
      { label: '全选', role: 'selectAll' }
    );
  }
  const menu = Menu.buildFromTemplate(template);
  menu.popup({ window });
  return true;
});

handle('app:openExternal', async (rawUrl) => {
  if (typeof rawUrl !== 'string' || !/^https?:\/\//i.test(rawUrl)) {
    throw new Error('只允许打开 http/https 链接');
  }
  await shell.openExternal(rawUrl);
  return true;
});

handle('app:openLocalFile', async (fileUrl, mode = 'auto') => {
  if (typeof fileUrl !== 'string' || !fileUrl.trim()) return { openedInWorkbench: false };
  let fsPath;
  const rawTrim = fileUrl.trim();
  const lineMatch = rawTrim.match(/#L(\d+)/i);
  const line = lineMatch ? Number(lineMatch[1]) : null;
  try {
    const clean = rawTrim.split('#')[0];
    if (/^file:\/\//i.test(clean)) {
      fsPath = fileURLToPath(clean);
    } else if (path.isAbsolute(clean)) {
      fsPath = clean;
    } else if (selectedDirectory) {
      fsPath = path.resolve(selectedDirectory, clean);
    } else {
      return { openedInWorkbench: false };
    }
  } catch {
    return { openedInWorkbench: false };
  }

  const st = await fs.stat(fsPath).catch(() => null);
  if (!st) throw new Error(`找不到本地文件：${fsPath}`);

  if (mode === 'reveal') {
    shell.showItemInFolder(fsPath);
    return { openedInWorkbench: false, fsPath, revealed: true };
  }
  if (mode === 'external' || st.isDirectory()) {
    const errMsg = await shell.openPath(fsPath);
    if (errMsg) throw new Error(errMsg);
    return { openedInWorkbench: false, fsPath, openedExternally: true };
  }

  const ext = path.extname(fsPath).toLowerCase();
  if (mode === 'auto' && EXTERNAL_OPEN_EXTS.has(ext)) {
    const errMsg = await shell.openPath(fsPath);
    if (errMsg) throw new Error(errMsg);
    return { openedInWorkbench: false, fsPath, openedExternally: true };
  }

  if (selectedDirectory) {
    try {
      const root = await fs.realpath(selectedDirectory);
      const target = await fs.realpath(fsPath);
      const rel = path.relative(root, target);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return { openedInWorkbench: true, relative: rel.split(path.sep).join('/'), fsPath: target, line };
      }
    } catch {}
  }
  const errMsg = await shell.openPath(fsPath);
  if (errMsg) shell.showItemInFolder(fsPath);
  return { openedInWorkbench: false, fsPath, openedExternally: true };
});

handle('cli:status', async () => {
  const eco = await ecosystem.get();
  const { proxyUrl } = await resolveProxyEnv(eco.cli.proxy);
  try {
    const exe = await findAgy(eco.cli.customPath);
    let version = '';
    try {
      const { stdout } = await execFileAsync(exe, ['--version'], { timeout: 5000, windowsHide: true });
      version = stdout.trim().split(/\r?\n/)[0] ?? '';
    } catch {
      version = '已检测到可执行文件';
    }
    return { installed: true, path: exe, version, proxyUrl };
  } catch (error) {
    return { installed: false, path: '', version: '', proxyUrl, error: error.message };
  }
});

function launchWindowsPowerShell(script, env) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  // Use powershell Start-Process to open a clean interactive console without cmd.exe quote mangling
  spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-WindowStyle', 'Hidden',
      '-Command',
      `Start-Process powershell.exe -ArgumentList '-NoExit','-NoLogo','-EncodedCommand','${encoded}'`
    ],
    {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ...env },
      windowsHide: true
    }
  ).unref();
}

handle('cli:login', async () => {
  const eco = await ecosystem.get();
  const exe = await findAgy(eco.cli.customPath);
  const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
  if (process.platform === 'win32') {
    const safeExe = exe.replace(/'/g, "''");
    launchWindowsPowerShell(`& '${safeExe}' acp --login`, proxyEnv);
  } else {
    spawn(exe, ['acp', '--login'], { detached: true, stdio: 'ignore', env: { ...process.env, ...proxyEnv } }).unref();
  }
  return true;
});

handle('cli:install', async () => {
  const eco = await ecosystem.get();
  const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
  if (process.platform === 'win32') {
    launchWindowsPowerShell('irm https://antigravity.google/install.ps1 | iex', proxyEnv);
  } else {
    spawn('sh', ['-lc', 'curl -fsSL https://antigravity.google/install.sh | sh'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ...proxyEnv }
    }).unref();
  }
  return true;
});

handle('workspace:list', (relative) => workspace.list(selectedDirectory, relative));
handle('workspace:read', (relative) => workspace.read(selectedDirectory, relative));
handle('workspace:save', (relative, contents, version) => workspace.save(selectedDirectory, relative, contents, version));
handle('workspace:create', (relative, isDir) => workspace.create(selectedDirectory, relative, isDir));
handle('workspace:rename', (fromRel, toRel) => workspace.rename(selectedDirectory, fromRel, toRel));
handle('workspace:remove', (relative) => workspace.remove(selectedDirectory, relative));
handle('workspace:diff', (relative) => workspace.diff(selectedDirectory, relative));
handle('workspace:gitStatus', () => workspace.gitStatus(selectedDirectory));
handle('workspace:searchFiles', (query) => workspace.searchFiles(selectedDirectory, query));
handle('workspace:searchText', (query) => workspace.searchText(selectedDirectory, query));

handle('context:pickFiles', async () => {
  const picked = await dialog.showOpenDialog(window, {
    title: '选择要附加到对话的文件或图片',
    properties: ['openFile', 'multiSelections']
  });
  if (picked.canceled || !picked.filePaths.length) return [];
  const results = [];
  for (const fp of picked.filePaths.slice(0, 6)) {
    const name = path.basename(fp);
    const ext = path.extname(fp).toLowerCase();
    const info = await fs.stat(fp).catch(() => null);
    if (!info || !info.isFile()) continue;
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) && info.size <= 15 * 1024 * 1024) {
      const buf = await fs.readFile(fp);
      const mime = ext === '.jpg' ? 'image/jpeg' : `image/${ext.slice(1)}`;
      const b64 = buf.toString('base64');
      results.push({ type: 'image', label: name, mimeType: mime, data: b64, previewUrl: `data:${mime};base64,${b64}` });
    } else if (info.size <= 512 * 1024) {
      const buf = await fs.readFile(fp);
      if (!buf.includes(0)) {
        results.push({
          type: 'text',
          label: name,
          content: `以下是附加文件 \`${fp}\` 的内容：\n\`\`\`\n${buf.toString('utf8').slice(0, 14000)}\n\`\`\``
        });
      }
    }
  }
  return results;
});

handle('context:pickFolder', async () => {
  const picked = await dialog.showOpenDialog(window, {
    title: '选择要附加到对话的文件夹',
    properties: ['openDirectory']
  });
  if (picked.canceled || !picked.filePaths[0]) return null;
  const dir = picked.filePaths[0];
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const listing = entries.slice(0, 60).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join('\n');
  return {
    type: 'text',
    label: path.basename(dir) + '/',
    content: `参考目录 \`${dir}\`，包含以下内容：\n\`\`\`\n${listing || '（空目录）'}\n\`\`\``
  };
});

handle('terminal:run', (command) => terminal.run(command, selectedDirectory));
handle('terminal:kill', () => terminal.kill());

handle('chat:export', async (title, markdown) => {
  if (typeof markdown !== 'string') throw new Error('无效的导出内容');
  const safeName = (String(title || 'hachimi-chat').replace(/[\\/:*?"<>|]/g, '_').slice(0, 48)) + '.md';
  const picked = await dialog.showSaveDialog(window, {
    defaultPath: safeName,
    filters: [{ name: 'Markdown 文档', extensions: ['md'] }]
  });
  if (picked.canceled) return false;
  await fs.writeFile(picked.filePath, markdown, 'utf8');
  return true;
});

handle('theme:import', async () => {
  const picked = await dialog.showOpenDialog(window, {
    properties: ['openFile'],
    filters: [{ name: 'Hachimi 主题', extensions: ['json'] }]
  });
  if (picked.canceled) return null;
  const source = picked.filePaths[0];
  if ((await fs.stat(source)).size > 16384) throw new Error('主题文件过大。');
  return JSON.parse(await fs.readFile(source, 'utf8'));
});

handle('theme:export', async (theme) => {
  const contents = JSON.stringify(theme, null, 2);
  if (typeof contents !== 'string' || contents.length > 16384) throw new Error('主题文件无效。');
  const picked = await dialog.showSaveDialog(window, {
    defaultPath: 'hachimi-theme.json',
    filters: [{ name: 'Hachimi 主题', extensions: ['json'] }]
  });
  if (picked.canceled) return false;
  await fs.writeFile(picked.filePath, contents + '\n', 'utf8');
  return true;
});

handle('eco:get', () => ecosystem.get());
handle('eco:saveCli', (cli) => ecosystem.saveCli(cli));
handle('eco:saveMcp', (servers) => ecosystem.saveMcpServers(servers));
handle('eco:saveSkills', (skills) => ecosystem.saveSkills(skills));
handle('eco:saveRegistries', (urls) => ecosystem.saveRegistries(urls));

handle('community:catalog', async () => {
  const eco = await ecosystem.get();
  const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
  return community.fetchRegistryCatalog(eco.registries, net.fetch.bind(net), proxyEnv);
});

handle('community:install', async (specOrPkg) => {
  const eco = await ecosystem.get();
  const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
  if (typeof specOrPkg === 'string') {
    return community.installFromSource(specOrPkg, ecosystem, net.fetch.bind(net), proxyEnv);
  }
  if (specOrPkg?.manifest) {
    return community.applyManifestPackage(specOrPkg.manifest, null, ecosystem);
  }
  if (specOrPkg?.repo) {
    return community.installFromSource(specOrPkg.repo, ecosystem, net.fetch.bind(net), proxyEnv);
  }
  throw new Error('无效的社区安装项。');
});

handle('eco:importJson', async (title) => {
  const picked = await dialog.showOpenDialog(window, {
    title: title || '导入配置',
    properties: ['openFile'],
    filters: [{ name: 'JSON 配置', extensions: ['json'] }]
  });
  if (picked.canceled) return null;
  const source = picked.filePaths[0];
  if ((await fs.stat(source)).size > 256 * 1024) throw new Error('配置文件过大。');
  return JSON.parse(await fs.readFile(source, 'utf8'));
});

handle('eco:exportJson', async (defaultName, payload) => {
  const contents = JSON.stringify(payload, null, 2);
  const picked = await dialog.showSaveDialog(window, {
    defaultPath: defaultName || 'hachimi-pack.json',
    filters: [{ name: 'JSON 配置', extensions: ['json'] }]
  });
  if (picked.canceled) return false;
  await fs.writeFile(picked.filePath, contents + '\n', 'utf8');
  return true;
});

handle('eco:importCharacterPack', async () => {
  const picked = await dialog.showOpenDialog(window, {
    title: '选择角色包文件夹（需包含 pack.json）',
    properties: ['openDirectory']
  });
  if (picked.canceled) return null;
  return ecosystem.importCharacterPack(picked.filePaths[0]);
});

handle('eco:removeCharacterPack', (id) => ecosystem.removeCharacterPack(id));

async function filterAndFormatRemoteSessions(rawSessions) {
  const brainRoot = path.join(app.getPath('home'), '.gemini', 'antigravity', 'brain');
  const out = [];
  for (const s of rawSessions ?? []) {
    if (!s?.sessionId || !/^[0-9a-f-]{8,64}$/i.test(s.sessionId)) continue;
    // Match Antigravity IDE: only show real conversations that have a brain/<sessionId> directory
    const hasBrainDir = await fs.stat(path.join(brainRoot, s.sessionId)).then((st) => st.isDirectory(), () => false);
    if (!hasBrainDir) continue;
    out.push({
      sessionId: s.sessionId,
      title: s.title || '未命名 Antigravity 会话',
      directory: normalizeAcpCwd(s.cwd),
      updatedAt: s.updatedAt || '',
      source: 'antigravity'
    });
  }
  return out;
}

handle('acp:readHistory', (sessionId) => loadLocalAntigravityTranscript(sessionId));

let usageFetchPromise = null;
let lastCloudQuota = null;

async function fetchOfficialUsageQuota(force = false) {
  if (smoke) return { synced: false, smoke: true, groups: [], summary: {}, updatedAt: 0 };
  if (!force && lastCloudQuota && Date.now() - lastCloudQuota.updatedAt < 15000) {
    return lastCloudQuota;
  }
  if (usageFetchPromise) return usageFetchPromise;

  usageFetchPromise = (async () => {
    try {
      const eco = await ecosystem.get();
      const executable = await findAgy(eco.cli.customPath);
      const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
      const { stdout } = await execFileAsync(
        executable,
        ['-p', '/usage', '--output-format', 'json'],
        {
          cwd: selectedDirectory || app.getPath('home'),
          env: { ...process.env, ...proxyEnv },
          timeout: 25000,
          windowsHide: true,
          maxBuffer: 2 * 1024 * 1024
        }
      );
      const parsed = parseUsageJson(stdout);
      lastCloudQuota = parsed;
      return parsed;
    } catch (err) {
      const message = err?.stderr?.trim() || err?.message || '查询官方额度失败';
      if (lastCloudQuota) {
        return { ...lastCloudQuota, stale: true, error: message };
      }
      return { synced: false, groups: [], summary: {}, updatedAt: 0, error: message };
    } finally {
      usageFetchPromise = null;
    }
  })();

  return usageFetchPromise;
}

handle('acp:usageStats', (force = false) => fetchOfficialUsageQuota(Boolean(force)));

handle('acp:listSessions', async () => {
  if (smoke) return [];
  const warm = findIdleClient() || [...activeClients].find((c) => !c.closed);
  if (warm) {
    try {
      const res = await warm.request('session/list', {}, 15000);
      return filterAndFormatRemoteSessions(res?.sessions);
    } catch {
      return [];
    }
  }
  const eco = await ecosystem.get();
  const executable = await findAgy(eco.cli.customPath);
  const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
  const cwd = selectedDirectory || app.getPath('home');
  const temp = new AcpClient(executable, ['acp'], cwd, proxyEnv);
  try {
    await temp.initialize();
    const res = await temp.request('session/list', {}, 15000);
    return filterAndFormatRemoteSessions(res?.sessions);
  } finally {
    temp.close();
  }
});

async function loadLocalAntigravityTranscript(sessionId) {
  if (!sessionId || !/^[0-9a-f-]{8,64}$/i.test(sessionId)) return [];
  const logsDir = path.join(app.getPath('home'), '.gemini', 'antigravity', 'brain', sessionId, '.system_generated', 'logs');
  const candidates = [path.join(logsDir, 'transcript_full.jsonl'), path.join(logsDir, 'transcript.jsonl')];
  let raw = '';
  for (const file of candidates) {
    try {
      raw = await fs.readFile(file, 'utf8');
      if (raw) break;
    } catch {}
  }
  if (!raw) return [];
  const items = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
      const m = obj.content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
      const text = (m ? m[1] : obj.content).trim();
      if (text) items.push({ role: 'user', text });
    } else if (obj.type === 'PLANNER_RESPONSE') {
      if (typeof obj.thinking === 'string' && obj.thinking.trim()) {
        items.push({ role: 'thought', text: obj.thinking.trim() });
      }
      if (typeof obj.content === 'string' && obj.content.trim()) {
        const clean = obj.content.replace(/<!--\s*GOAL_(?:COMPLETE|CANCELLED)\s*-->/g, '').trim();
        if (clean) items.push({ role: 'agent', text: clean });
      }
    }
  }
  return items;
}

let agentMeta = { name: 'Antigravity', version: '', supportsImage: true, canList: false, canAppendPrompt: false };

function attachClientEvents(connection) {
  connection.on('update', (params) => {
    const sid = params?.sessionId;
    if (!sid) return;
    const entry = sessionPool.get(sid);
    const uType = params.update?.sessionUpdate;
    if (uType === 'user_message_chunk' || uType === 'agent_message_chunk') {
      replayedCounts.set(sid, (replayedCounts.get(sid) || 0) + 1);
      if (suppressReplaySessions.has(sid)) return;
    }
    if (uType === 'config_option_update' && entry) {
      entry.options = params.update.configOptions ?? [];
      reportChoices(entry);
    }
    emit('update', params.update, sid);
  });
  connection.on('permission', (data) => {
    let sid = data?.sessionId || null;
    if (!sid) {
      for (const entry of sessionPool.values()) {
        if (entry.client === connection && entry.busy) { sid = entry.sessionId; break; }
      }
    }
    if (!sid) {
      for (const entry of sessionPool.values()) {
        if (entry.client === connection) { sid = entry.sessionId; break; }
      }
    }
    permOwners.set(data.id, { client: connection, sessionId: sid || activeSessionId });
    emit('permission', data, sid || activeSessionId);
  });
  connection.on('permissionClosed', (id) => {
    const owner = permOwners.get(id);
    permOwners.delete(id);
    emit('permissionClosed', id, owner?.sessionId || activeSessionId);
  });
  connection.on('closed', (reason) => {
    activeClients.delete(connection);
    const affected = [];
    for (const [sid, entry] of [...sessionPool.entries()]) {
      if (entry.client === connection) {
        entry.busy = false;
        sessionPool.delete(sid);
        affected.push(sid);
      }
    }
    for (const [pid, owner] of [...permOwners.entries()]) {
      if (owner.client === connection) permOwners.delete(pid);
    }
    for (const sid of affected) {
      if (activeSessionId === sid) activeSessionId = null;
      emit('closed', reason, sid);
    }
  });
}

handle('acp:connect', async (previousSession, previousDirectory, mode = 'auto', skipReplay = false) => {
  if (connecting) throw new Error('正在建立连接，请稍候');

  // Instant reattach if this session is already live in our multi-session pool (even while running!)
  if (previousSession && sessionPool.has(previousSession)) {
    const existing = sessionPool.get(previousSession);
    if (existing?.client && !existing.client.closed) {
      activeSessionId = existing.sessionId;
      selectedDirectory = existing.directory;
      return {
        session: existing.sessionId,
        directory: existing.directory,
        options: existing.options,
        busy: existing.busy,
        reattached: true,
        remoteSessions: null,
        agent: agentMeta.name,
        agentVersion: agentMeta.version,
        tier: existing.tier || '',
        supportsImage: agentMeta.supportsImage,
        mcpCount: existing.mcpCount || 0
      };
    }
    sessionPool.delete(previousSession);
  }

  let targetDir = selectedDirectory;
  if (typeof previousDirectory === 'string' && path.isAbsolute(previousDirectory)) {
    if (await fs.stat(previousDirectory).then((item) => item.isDirectory(), () => false)) {
      targetDir = previousDirectory;
    }
  }
  if (!targetDir) targetDir = app.getPath('home');
  selectedDirectory = targetDir;

  connecting = true;
  let connection = null;
  let reused = false;
  try {
    const eco = await ecosystem.get();
    const mcpServers = smoke ? [] : await ecosystem.getAcpMcpServers();

    // Reuse an idle warm ACP process when available; if all existing clients are busy running background tasks,
    // spawn a fresh independent ACP process so projects/sessions never block each other!
    const idle = !smoke && (mode === 'load' || mode === 'new') ? findIdleClient() : null;
    if (idle) {
      connection = idle;
      reused = true;
    } else {
      const executable = smoke ? process.execPath : await findAgy(eco.cli.customPath);
      const cliFlags = [];
      if (eco.cli.skipPermissions) cliFlags.push('--dangerously-skip-permissions');
      const args = smoke
        ? [path.join(__dirname, 'test', 'fixture.cjs')]
        : ['acp', ...cliFlags, ...(eco.cli.extraArgs ?? [])];
      if (smoke) process.env.ELECTRON_RUN_AS_NODE = '1';
      const { env: proxyEnv } = smoke ? { env: {} } : await resolveProxyEnv(eco.cli.proxy);
      try {
        connection = new AcpClient(executable, args, targetDir, proxyEnv);
        activeClients.add(connection);
        attachClientEvents(connection);
      } finally {
        if (smoke) delete process.env.ELECTRON_RUN_AS_NODE;
      }
      const info = await connection.initialize();
      if (info.protocolVersion !== 1) throw new Error(`当前客户端无法使用 ACP v${info.protocolVersion}`);
      const rawName = info.agentInfo?.title ?? info.agentInfo?.name ?? 'Antigravity';
      agentMeta = {
        name: rawName.replace(/\s*ACP\s*Server$/i, '').trim() || 'Antigravity',
        version: info.agentInfo?.version ?? '',
        supportsImage: Boolean(info.agentCapabilities?.promptCapabilities?.image),
        canList: Boolean(info.agentCapabilities?.sessionCapabilities?.list),
        canAppendPrompt: Boolean(info.agentCapabilities?._meta?.antigravity?.systemPrompt?.append)
      };
    }

    const setup = { cwd: targetDir, mcpServers };
    if (!smoke && eco.cli.systemPrompt?.trim() && agentMeta.canAppendPrompt) {
      setup._meta = { antigravity: { systemPrompt: { append: eco.cli.systemPrompt.trim() } } };
    }
    let result;
    if (previousSession && mode === 'load') {
      replayedCounts.set(previousSession, 0);
      if (skipReplay) suppressReplaySessions.add(previousSession);
      try {
        result = await connection.request('session/load', { ...setup, sessionId: previousSession }, 45000);
      } finally {
        suppressReplaySessions.delete(previousSession);
      }
      if (!skipReplay && (replayedCounts.get(previousSession) || 0) === 0) {
        const localHistory = await loadLocalAntigravityTranscript(previousSession);
        for (const msg of localHistory) {
          const updateType = msg.role === 'user'
            ? 'user_message_chunk'
            : msg.role === 'thought'
              ? 'agent_thought_chunk'
              : 'agent_message_chunk';
          emit('update', {
            sessionUpdate: updateType,
            content: { type: 'text', text: msg.text }
          }, previousSession);
        }
      }
    } else if (previousSession) {
      result = await connection.request('session/resume', { ...setup, sessionId: previousSession }, 30000);
    } else {
      result = await connection.request('session/new', setup, 30000);
    }
    const sid = result.sessionId ?? previousSession;
    if (!sid) throw new Error('Antigravity 没有返回会话');
    let sessionOptions = result.configOptions ?? [];
    if (!sessionOptions.some((item) => item.category === 'model') && result.models?.availableModels) {
      sessionOptions = [...sessionOptions, {
        id: 'legacy-model', name: '模型', category: 'model', type: 'select',
        currentValue: result.models.currentModelId,
        options: result.models.availableModels.map((model) => ({ name: model.name, value: model.modelId }))
      }];
    }
    const tier = result._meta?.antigravity?.tier?.name ?? '';
    sessionPool.set(sid, {
      sessionId: sid,
      client: connection,
      directory: targetDir,
      options: sessionOptions,
      busy: false,
      tier,
      mcpCount: mcpServers.length
    });
    activeSessionId = sid;

    // Clean up excess idle clients (keep pool lean: at most 1 idle client beyond active/busy ones)
    for (const c of [...activeClients]) {
      if (c === connection || isClientBusy(c)) continue;
      let ownsActive = false;
      for (const e of sessionPool.values()) {
        if (e.client === c && e.sessionId === activeSessionId) ownsActive = true;
      }
      if (!ownsActive && activeClients.size > 3) {
        try { c.close(); } catch {}
      }
    }

    let remoteSessions = null;
    if (!smoke && !reused && agentMeta.canList) {
      try {
        const listed = await connection.request('session/list', {}, 15000);
        remoteSessions = await filterAndFormatRemoteSessions(listed?.sessions);
      } catch {}
    }
    return {
      session: sid,
      directory: targetDir,
      options: sessionOptions,
      busy: false,
      remoteSessions,
      agent: agentMeta.name,
      agentVersion: agentMeta.version,
      tier,
      supportsImage: agentMeta.supportsImage,
      mcpCount: mcpServers.length
    };
  } catch (error) {
    if (!reused && connection) {
      activeClients.delete(connection);
      try { connection.close(); } catch {}
    }
    if (error.code === -32000 || /auth|login|sign.in|credential/i.test(error.message)) {
      throw new Error(`${error.message}\n请点击顶栏「登录 Antigravity」或在终端运行 agy acp --login 登录自己的账号。`);
    }
    throw error;
  } finally {
    connecting = false;
  }
});

handle('acp:disconnect', (targetSessionId = null) => {
  const sid = targetSessionId || activeSessionId;
  if (!sid) return;
  const entry = sessionPool.get(sid);
  if (!entry) return;
  if (entry.busy) throw new Error('当前会话仍在运行，请先停止该会话');
  const conn = entry.client;
  sessionPool.delete(sid);
  if (activeSessionId === sid) activeSessionId = null;
  let stillUsed = false;
  for (const e of sessionPool.values()) {
    if (e.client === conn) { stillUsed = true; break; }
  }
  if (!stillUsed && conn && !conn.closed) {
    try { conn.close(); } catch {}
  } else {
    emit('closed', 'ACP 已关闭', sid);
  }
});

handle('acp:config', async (id, value, targetSessionId = null) => {
  const entry = getSessionEntry(targetSessionId);
  const config = entry.options.find((item) => item.id === id);
  if (entry.busy || !config || !choices(config).some((item) => item.value === value)) {
    throw new Error('当前无法修改该选项');
  }
  if (id === 'legacy-model') {
    await entry.client.request('session/set_model', { sessionId: entry.sessionId, modelId: value });
    config.currentValue = value;
  } else {
    const result = await entry.client.request('session/set_config_option', { sessionId: entry.sessionId, configId: id, value });
    entry.options = result.configOptions ?? entry.options;
  }
  reportChoices(entry);
});

async function migrateUnwritableSession(entry) {
  const oldSessionId = entry.sessionId;
  const connection = entry.client;
  const eco = await ecosystem.get();
  const mcpServers = smoke ? [] : await ecosystem.getAcpMcpServers();
  const cwd = entry.directory || selectedDirectory || app.getPath('home');
  const setup = { cwd, mcpServers };
  if (!smoke && eco.cli.systemPrompt?.trim() && agentMeta.canAppendPrompt) {
    setup._meta = { antigravity: { systemPrompt: { append: eco.cli.systemPrompt.trim() } } };
  }
  const prevValues = new Map(entry.options.map((o) => [o.id, o.currentValue]));
  const created = await connection.request('session/new', setup, 30000);
  if (!created?.sessionId) throw new Error('无法为该历史会话创建可写 ACP 上下文');
  const newSessionId = created.sessionId;
  sessionPool.delete(oldSessionId);
  entry.sessionId = newSessionId;
  entry.options = created.configOptions ?? entry.options;
  sessionPool.set(newSessionId, entry);
  if (activeSessionId === oldSessionId) activeSessionId = newSessionId;
  for (const [cfgId, val] of prevValues) {
    const opt = entry.options.find((o) => o.id === cfgId);
    if (opt && opt.currentValue !== val && choices(opt).some((c) => c.value === val)) {
      try {
        const res = await connection.request('session/set_config_option', { sessionId: newSessionId, configId: cfgId, value: val });
        entry.options = res.configOptions ?? entry.options;
      } catch {}
    }
  }
  reportChoices(entry);
  emit('sessionMigrated', { oldSessionId, newSessionId }, oldSessionId);

  const history = await loadLocalAntigravityTranscript(oldSessionId);
  if (!history.length) return '';
  const recent = history.slice(-8).map((m) =>
    `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text.slice(0, 1200)}`
  ).join('\n\n');
  return `[系统提示：用户正在续接此前 Antigravity 桌面端会话 ${oldSessionId}，以下是最近对话记录供参考]\n\n${recent}\n\n[以下是用户的新消息]`;
}

handle('acp:send', async (text, images = [], targetSessionId = null) => {
  const entry = getSessionEntry(targetSessionId);
  const hasText = typeof text === 'string' && text.trim().length > 0;
  const validImages = Array.isArray(images)
    ? images.filter((img) => img && typeof img.data === 'string' && typeof img.mimeType === 'string').slice(0, 6)
    : [];
  if (entry.busy || (!hasText && !validImages.length) || (hasText && text.length > 200000)) {
    throw new Error('无法发送这条消息');
  }
  const buildBlocks = (msgText) => {
    const out = [];
    for (const img of validImages) out.push({ type: 'image', data: img.data, mimeType: img.mimeType });
    if (msgText) out.push({ type: 'text', text: msgText });
    return out;
  };

  entry.busy = true;
  try {
    try {
      return await entry.client.request('session/prompt', { sessionId: entry.sessionId, prompt: buildBlocks(hasText ? text : '') }, 0);
    } catch (error) {
      if (!smoke && /trajectory not found|not_found/i.test(error?.message || '')) {
        const contextPrefix = await migrateUnwritableSession(entry);
        const mergedText = contextPrefix
          ? `${contextPrefix}\n\n${hasText ? text : '请查看附件图片。'}`
          : (hasText ? text : '');
        return await entry.client.request('session/prompt', { sessionId: entry.sessionId, prompt: buildBlocks(mergedText) }, 0);
      }
      throw error;
    }
  } finally {
    entry.busy = false;
    emit('turnFinished', null, entry.sessionId);
  }
});

handle('acp:cancel', (targetSessionId = null) => {
  const entry = getSessionEntry(targetSessionId);
  entry.client.cancel(entry.sessionId);
});

handle('acp:permission', (id, choice, targetSessionId = null) => {
  const owner = permOwners.get(id);
  if (owner?.client && !owner.client.closed) {
    owner.client.decide(id, choice);
    return;
  }
  getSessionEntry(targetSessionId).client.decide(id, choice);
});

async function runSmoke() {
  const result = await window.webContents.executeJavaScript(liveTest ? 'window.runLiveTest()' : 'window.runSmoke()');
  await fs.writeFile(path.join(app.getPath('userData'), 'smoke.json'), JSON.stringify(result, null, 2));
  const screenshot = await window.webContents.capturePage();
  await fs.writeFile(path.join(app.getPath('userData'), 'smoke.png'), screenshot.toPNG());
  closeAllClients();
  app.exit(result.passed ? 0 : 1);
}

function cancelRunningTasks() {
  for (const entry of sessionPool.values()) {
    try {
      if (entry.client && !entry.client.closed && entry.busy) {
        entry.client.cancel(entry.sessionId);
      }
    } catch {}
  }
  try { terminal?.kill(); } catch {}
}

function quitCompletely() {
  if (isQuitting) return;
  isQuitting = true;
  cancelRunningTasks();
  try { tray?.destroy(); } catch {}
  tray = null;
  // Brief delay lets session/cancel flush to ACP stdin before terminating process
  setTimeout(() => {
    closeAllClients();
    app.quit();
  }, 150);
}

function restartApp() {
  if (isQuitting) return;
  isQuitting = true;
  cancelRunningTasks();
  try { tray?.destroy(); } catch {}
  tray = null;
  setTimeout(() => {
    closeAllClients();
    app.relaunch();
    app.exit(0);
  }, 150);
}

function createTray() {
  if (testing || tray) return;
  const img = appIconImage || nativeImage.createFromPath(appIcon);
  tray = new Tray(img.isEmpty() ? appIcon : img);
  tray.setToolTip('Hachimi');
  const showWindow = () => {
    if (!window || window.isDestroyed()) return;
    if (appIconImage && !appIconImage.isEmpty()) window.setIcon(appIconImage);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  const menu = Menu.buildFromTemplate([
    { label: '显示 Hachimi', click: showWindow },
    { label: '重启 Hachimi', click: () => restartApp() },
    { type: 'separator' },
    { label: '彻底退出 Hachimi（暂停所有任务）', click: () => quitCompletely() }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
}

async function loadWindowState() {
  if (testing) return { x: undefined, y: undefined, width: 1440, height: 920, maximized: false };
  const file = path.join(app.getPath('userData'), 'window-state.json');
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    const safe = getSafeNormalBounds(data);
    return { ...safe, maximized: Boolean(data.maximized) };
  } catch {
    return { ...getSafeNormalBounds(), maximized: false };
  }
}

async function saveWindowState() {
  if (testing || !window || window.isDestroyed() || window.isMinimized()) return;
  const file = path.join(app.getPath('userData'), 'window-state.json');
  const maximized = window.isMaximized();
  if (!maximized) {
    const cur = window.getBounds();
    if (!isNearWorkArea(cur) && cur.width >= 860 && cur.height >= 580) {
      lastNormalBounds = { ...cur };
    }
  }
  const safe = getSafeNormalBounds(lastNormalBounds || (maximized ? window.getNormalBounds() : window.getBounds()));
  try {
    await fs.writeFile(file, JSON.stringify({
      x: safe.x,
      y: safe.y,
      width: safe.width,
      height: safe.height,
      maximized
    }) + '\n', 'utf8');
  } catch {}
}

if (testing || hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    app.setName('Hachimi');
    appIconImage = nativeImage.createFromPath(appIcon);
    ecosystem = new EcosystemStore(app.getPath('userData'));
    await ecosystem.load();
    terminal = new WorkspaceTerminal(emitTerminal);
    const winState = await loadWindowState();
    lastNormalBounds = { x: winState.x, y: winState.y, width: winState.width, height: winState.height };

    window = new BrowserWindow({
      x: winState.x,
      y: winState.y,
      width: winState.width,
      height: winState.height,
      minWidth: 860,
      minHeight: 580,
      resizable: true,
      minimizable: true,
      maximizable: true,
      thickFrame: true,
      title: 'Hachimi',
      icon: appIconImage.isEmpty() ? appIcon : appIconImage,
      frame: false,
      show: false,
      backgroundColor: '#090910',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: !testing
      }
    });
    if (!appIconImage.isEmpty()) window.setIcon(appIconImage);
    window.once('ready-to-show', () => {
      if (testing || !window || window.isDestroyed()) return;
      if (!appIconImage.isEmpty()) window.setIcon(appIconImage);
      if (winState.maximized) window.maximize();
      window.show();
    });
    createTray();
    let saveTimer = null;
    const scheduleSaveBounds = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => void saveWindowState(), 400);
    };
    window.on('resize', () => {
      if (!window || window.isDestroyed() || window.isMaximized() || window.isMinimized()) return;
      scheduleSaveBounds();
    });
    window.on('move', () => {
      if (!window || window.isDestroyed() || window.isMaximized() || window.isMinimized()) return;
      scheduleSaveBounds();
    });
    window.on('close', (event) => {
      void saveWindowState();
      if (!testing && !isQuitting) {
        event.preventDefault();
        window.hide();
      }
    });
    window.on('maximize', () => {
      scheduleSaveBounds();
      window?.webContents.send('win:state', { maximized: true });
    });
    window.on('unmaximize', () => {
      scheduleSaveBounds();
      window?.webContents.send('win:state', { maximized: false });
    });
    window.webContents.on('did-finish-load', () => {
      if (!window || window.isDestroyed()) return;
      window.webContents.send('win:state', { maximized: window.isMaximized() });
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    await window.loadFile(page);
    if (testing) await runSmoke();
  }).catch(async (error) => {
    if (testing) await fs.writeFile(path.join(app.getPath('userData'), 'smoke.json'), JSON.stringify({ error: error.message }));
    else dialog.showErrorBox('Hachimi', error.message);
    app.exit(1);
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  cancelRunningTasks();
  closeAllClients();
  try { tray?.destroy(); } catch {}
  tray = null;
});
app.on('window-all-closed', () => {
  if (testing || isQuitting) app.quit();
});
