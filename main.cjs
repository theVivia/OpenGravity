const { app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeImage, net, screen, session: electronSession, shell } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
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
const { LocalStreamingAsr } = require('./speech.cjs');

const execFileAsync = promisify(execFile);

const APP_USER_MODEL_ID = 'com.thevivia.hachimi';
const page = path.join(__dirname, 'index.html');
function resolveAppIconPath() {
  const fileName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  if (app.isPackaged) {
    const resIcon = path.join(process.resourcesPath, fileName);
    if (fsSync.existsSync(resIcon)) return resIcon;
  }
  return path.join(__dirname, 'assets', fileName);
}
const appIcon = resolveAppIconPath();
const smoke = process.argv.includes('--smoke-test');
const liveTest = process.argv.includes('--live-test');
const testing = smoke || liveTest;
if (process.platform === 'win32' && !testing) {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}
if (testing) app.setPath('userData', path.join(app.getPath('temp'), liveTest ? 'hachimi-live' : 'hachimi-smoke'));

function getWindowsLauncherExe() {
  if (process.platform === 'win32' && !app.isPackaged) {
    const custom = path.join(__dirname, 'node_modules', 'electron', 'dist', 'Hachimi.exe');
    if (fsSync.existsSync(custom)) return custom;
  }
  return process.execPath;
}

let handedOff = false;
if (
  process.platform === 'win32' &&
  !testing &&
  !app.isPackaged &&
  !process.argv.includes('--hachimi-handed-off') &&
  path.basename(process.execPath).toLowerCase() === 'electron.exe'
) {
  const hachimiExe = getWindowsLauncherExe();
  if (hachimiExe !== process.execPath) {
    const forwardArgs = process.argv.slice(1).filter((a) => a !== '--hachimi-handed-off');
    const args = forwardArgs.length ? [...forwardArgs, '--hachimi-handed-off'] : [__dirname, '--hachimi-handed-off'];
    handedOff = true;
    spawn(hachimiExe, args, { cwd: __dirname, detached: true, stdio: 'ignore' }).unref();
    app.exit(0);
  }
}

let hasSingleInstanceLock = !handedOff;
if (!testing && !handedOff) {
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
let speechAsr;
let cliUpdateState = { status: 'idle', fromVersion: '', toVersion: '', checkedAt: 0, message: '' };
let cliUpdatePromise = null;
let activeLoginProc = null;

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

function countClientSessions(conn) {
  let count = 0;
  for (const entry of sessionPool.values()) {
    if (entry.client === conn) count++;
  }
  return count;
}

function findReusableClient(cliKey) {
  const candidates = [];
  for (const conn of activeClients) {
    if (!conn.closed && conn._cliKey === cliKey) candidates.push(conn);
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const busyDiff = Number(isClientBusy(a)) - Number(isClientBusy(b));
    if (busyDiff !== 0) return busyDiff;
    return countClientSessions(a) - countClientSessions(b);
  });
  return candidates[0];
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
          const host = m[2].replace(/^[a-z]+:\/\//i, '');
          proxyUrl = `${scheme}://${host}`;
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
      all_proxy: proxyUrl,
      NO_PROXY: '127.0.0.1,localhost,::1',
      no_proxy: '127.0.0.1,localhost,::1'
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

function clampBoundsToWorkArea(bounds) {
  const raw = bounds || {};
  const fallback = screen.getPrimaryDisplay()?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
  const targetDisplay = (Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.width) && Number.isFinite(raw.height))
    ? (screen.getDisplayMatching({
        x: Math.round(raw.x),
        y: Math.round(raw.y),
        width: Math.max(100, Math.round(raw.width)),
        height: Math.max(100, Math.round(raw.height))
      }) || screen.getPrimaryDisplay())
    : screen.getPrimaryDisplay();
  const wa = targetDisplay?.workArea || fallback;
  const minW = Math.min(860, wa.width);
  const minH = Math.min(580, wa.height);
  const width = Math.min(Math.max(minW, Math.round(raw.width || 1120)), wa.width);
  const height = Math.min(Math.max(minH, Math.round(raw.height || 740)), wa.height);
  const maxX = wa.x + wa.width - width;
  const maxY = wa.y + wa.height - height;
  const x = Math.max(wa.x, Math.min(Math.round(Number.isFinite(raw.x) ? raw.x : wa.x + (wa.width - width) / 2), maxX));
  const y = Math.max(wa.y, Math.min(Math.round(Number.isFinite(raw.y) ? raw.y : wa.y + (wa.height - height) / 2), maxY));
  return { x, y, width, height };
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
  return clampBoundsToWorkArea({ x, y, width, height });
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
    if (!testing) {
      setTimeout(() => {
        if (!window || window.isDestroyed() || window.isMaximized() || window.isMinimized()) return;
        const after = window.getBounds();
        const wa = (screen.getDisplayMatching(after) || screen.getPrimaryDisplay())?.workArea;
        if (wa && (after.width >= wa.width - 20 || after.height >= wa.height - 20 || after.x < wa.x || after.y < wa.y || after.x + after.width > wa.x + wa.width || after.y + after.height > wa.y + wa.height)) {
          const target = clampBoundsToWorkArea(
            (lastNormalBounds && !isNearWorkArea(lastNormalBounds)) ? lastNormalBounds : getSafeNormalBounds()
          );
          window.setBounds(target);
        } else {
          window.setBounds(clampBoundsToWorkArea(after));
        }
        void syncWindowViewport(window, { forceNudge: true });
      }, 45);
    }
  } else {
    const cur = window.getBounds();
    if (!isNearWorkArea(cur) && cur.width >= 860 && cur.height >= 580) {
      lastNormalBounds = clampBoundsToWorkArea(cur);
    }
    window.maximize();
    if (!testing) setTimeout(() => void syncWindowViewport(window), 45);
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

handle('app:copyText', (text = '') => {
  const value = text == null ? '' : String(text);
  if (!value) return false;
  clipboard.writeText(value);
  return true;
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
    return { installed: true, path: exe, version, proxyUrl, updateState: cliUpdateState };
  } catch (error) {
    return { installed: false, path: '', version: '', proxyUrl, error: error.message, updateState: cliUpdateState };
  }
});

async function readAgyVersion(exe) {
  try {
    const { stdout } = await execFileAsync(exe, ['--version'], { timeout: 5000, windowsHide: true });
    return stdout.trim().split(/\r?\n/)[0] ?? '';
  } catch {
    return '';
  }
}

function emitCliUpdate(state) {
  cliUpdateState = { ...state };
  if (window && !window.isDestroyed()) window.webContents.send('cli:updateStatus', cliUpdateState);
}

async function ensureCliUpToDate({ force = false } = {}) {
  if (testing) return cliUpdateState;
  if (!force && cliUpdateState.checkedAt && Date.now() - cliUpdateState.checkedAt < 6 * 3600 * 1000 && cliUpdateState.status !== 'failed') {
    return cliUpdateState;
  }
  if (cliUpdatePromise) return cliUpdatePromise;

  cliUpdatePromise = (async () => {
    const prevVersion = cliUpdateState.toVersion || cliUpdateState.fromVersion || '';
    emitCliUpdate({ status: 'checking', fromVersion: prevVersion, toVersion: '', checkedAt: cliUpdateState.checkedAt, message: '正在检查 Antigravity CLI 更新…' });
    try {
      const eco = await ecosystem.get();
      const exe = await findAgy(eco.cli.customPath);
      const fromVersion = await readAgyVersion(exe);
      const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
      const { stdout, stderr } = await execFileAsync(exe, ['update'], {
        timeout: 25000,
        windowsHide: true,
        env: { ...process.env, ...proxyEnv }
      });
      const toVersion = await readAgyVersion(exe) || fromVersion;
      const updated = Boolean(toVersion && fromVersion && toVersion !== fromVersion);
      if (updated) {
        for (const conn of [...activeClients]) {
          if (!isClientBusy(conn)) {
            try { conn.close(); } catch {}
          }
        }
      }
      const rawNote = [stdout, stderr].filter(Boolean).join('\n').trim().split(/\r?\n/).slice(-2).join(' ');
      const next = {
        status: updated ? 'updated' : 'up-to-date',
        fromVersion,
        toVersion,
        checkedAt: Date.now(),
        message: rawNote || (updated ? `已自动更新至 ${toVersion}` : `已是最新版本 ${toVersion}`)
      };
      emitCliUpdate(next);
      return next;
    } catch (error) {
      const next = {
        status: 'failed',
        fromVersion: prevVersion,
        toVersion: prevVersion,
        checkedAt: Date.now(),
        message: error?.message || '更新失败'
      };
      emitCliUpdate(next);
      return next;
    } finally {
      cliUpdatePromise = null;
    }
  })();

  return cliUpdatePromise;
}

handle('cli:update', () => ensureCliUpToDate({ force: true }));
handle('cli:updateState', () => cliUpdateState);

function emitLoginEvent(payload) {
  if (window && !window.isDestroyed()) window.webContents.send('cli:loginEvent', payload);
}

function stopActiveLoginProc() {
  if (activeLoginProc) {
    try { activeLoginProc.kill(); } catch {}
    activeLoginProc = null;
  }
}

handle('cli:loginStart', async () => {
  stopActiveLoginProc();
  const eco = await ecosystem.get();
  const exe = await findAgy(eco.cli.customPath);
  const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
  const proc = spawn(exe, ['acp', '--login'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, ...proxyEnv }
  });
  activeLoginProc = proc;
  let lastUrl = '';
  const onChunk = (buf) => {
    if (activeLoginProc !== proc) return;
    const text = String(buf || '');
    if (!text) return;
    emitLoginEvent({ type: 'output', text });
    const m = text.match(/https:\/\/[^\s"'<>]+/i);
    if (m && m[0] !== lastUrl) {
      lastUrl = m[0];
      emitLoginEvent({ type: 'url', url: lastUrl });
    }
  };
  proc.stdout.on('data', onChunk);
  proc.stderr.on('data', onChunk);
  proc.on('error', (error) => {
    if (activeLoginProc === proc) activeLoginProc = null;
    emitLoginEvent({ type: 'error', message: error?.message || '无法启动登录进程' });
  });
  proc.on('close', (code) => {
    if (activeLoginProc === proc) activeLoginProc = null;
    emitLoginEvent({ type: 'done', ok: code === 0, code });
  });
  return { started: true };
});

handle('cli:loginSubmitCode', (code) => {
  const trimmed = String(code || '').trim();
  if (!trimmed) throw new Error('请先粘贴授权码');
  if (!activeLoginProc || activeLoginProc.killed || !activeLoginProc.stdin?.writable) {
    throw new Error('登录会话尚未启动或已结束，请点击「重新发起登录」');
  }
  activeLoginProc.stdin.write(`${trimmed}\n`);
  return { sent: true };
});

handle('cli:loginCancel', () => {
  stopActiveLoginProc();
  return true;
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

const openExternalLogin = async () => {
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
};
handle('cli:login', openExternalLogin);
handle('cli:loginExternal', openExternalLogin);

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

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.avi']);
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.flac', '.aac']);
const DOC_EXTS = new Set(['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.csv']);
const ARCHIVE_EXTS = new Set(['.zip', '.7z', '.rar', '.tar', '.gz']);
const DESIGN_EXTS = new Set(['.psd', '.ai', '.fig', '.cmo3', '.moc3', '.can3', '.blend', '.fbx', '.obj', '.glb', '.gltf']);

function mimeForExt(ext) {
  const map = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
    '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.aac': 'audio/aac',
    '.pdf': 'application/pdf'
  };
  return map[ext] || 'application/octet-stream';
}

function classifyFileKind(ext) {
  if (ext === '.svg') return 'svg';
  if (ext === '.html' || ext === '.htm') return 'html';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.pdf') return 'pdf';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (DOC_EXTS.has(ext)) return 'office';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (DESIGN_EXTS.has(ext)) return 'design';
  return 'file';
}

handle('context:pickFiles', async () => {
  const picked = await dialog.showOpenDialog(window, {
    title: '选择要附加到对话的文件（支持图片 / 文档 / PDF / 音视频 / 代码等）',
    properties: ['openFile', 'multiSelections']
  });
  if (picked.canceled || !picked.filePaths.length) return [];
  const results = [];
  for (const fp of picked.filePaths.slice(0, 8)) {
    const name = path.basename(fp);
    const ext = path.extname(fp).toLowerCase();
    const info = await fs.stat(fp).catch(() => null);
    if (!info || !info.isFile()) continue;
    const kind = classifyFileKind(ext);
    const mime = mimeForExt(ext);
    if (IMAGE_EXTS.has(ext) && info.size <= 15 * 1024 * 1024) {
      const buf = await fs.readFile(fp);
      const b64 = buf.toString('base64');
      results.push({ type: 'image', kind: 'image', ext, label: name, filePath: fp, size: info.size, mimeType: mime, data: b64, previewUrl: `data:${mime};base64,${b64}` });
    } else if (kind === 'audio' && info.size <= 30 * 1024 * 1024) {
      let previewUrl = '';
      if (info.size <= 8 * 1024 * 1024) {
        const buf = await fs.readFile(fp);
        previewUrl = `data:${mime};base64,${buf.toString('base64')}`;
      }
      results.push({ type: 'file', kind: 'audio', ext, label: name, filePath: fp, size: info.size, mimeType: mime, previewUrl, content: `参考音频文件 \`${fp}\`（大小 ${Math.round(info.size / 1024)} KB）` });
    } else if ((kind === 'video' || kind === 'pdf' || kind === 'office' || kind === 'archive' || kind === 'design') || info.size > 512 * 1024) {
      results.push({
        type: 'file',
        kind,
        ext,
        label: name,
        filePath: fp,
        size: info.size,
        mimeType: mime,
        content: `附加文件 \`${fp}\`（类型 ${ext || 'file'}，大小 ${Math.round(info.size / 1024)} KB），如需查看请使用 read_file 或对应工具读取。`
      });
    } else {
      const buf = await fs.readFile(fp);
      if (!buf.includes(0)) {
        results.push({
          type: 'text',
          kind: kind === 'file' ? 'code' : kind,
          ext,
          label: name,
          filePath: fp,
          size: info.size,
          content: `以下是附加文件 \`${fp}\` 的内容：\n\`\`\`\n${buf.toString('utf8').slice(0, 14000)}\n\`\`\``
        });
      } else {
        results.push({
          type: 'file',
          kind: 'binary',
          ext,
          label: name,
          filePath: fp,
          size: info.size,
          mimeType: mime,
          content: `附加二进制文件 \`${fp}\`（大小 ${Math.round(info.size / 1024)} KB）。`
        });
      }
    }
  }
  return results;
});

handle('preview:readFile', async (rawPath) => {
  const { fsPath, isDir } = await resolveSafeLocalPath(rawPath);
  const st = await fs.stat(fsPath);
  const name = path.basename(fsPath);
  const ext = path.extname(fsPath).toLowerCase();
  let relative = '';
  if (selectedDirectory) {
    try {
      const root = await fs.realpath(selectedDirectory);
      const target = await fs.realpath(fsPath);
      const rel = path.relative(root, target);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) relative = rel.split(path.sep).join('/');
    } catch {}
  }
  if (isDir) {
    const entries = await fs.readdir(fsPath, { withFileTypes: true }).catch(() => []);
    return { kind: 'dir', name, ext: '', fsPath, relative, size: st.size, mtime: st.mtimeMs, items: entries.slice(0, 120).map((e) => ({ name: e.name, isDir: e.isDirectory() })) };
  }
  const kind = classifyFileKind(ext);
  const mimeType = mimeForExt(ext);
  if (IMAGE_EXTS.has(ext)) {
    if (st.size > 20 * 1024 * 1024) return { kind: 'binary', name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, note: '图片超过 20 MB，请点外部打开查看' };
    const buf = await fs.readFile(fsPath);
    return { kind: 'image', name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, mimeType, dataUrl: `data:${mimeType};base64,${buf.toString('base64')}` };
  }
  if (kind === 'video' || kind === 'audio') {
    if (st.size <= 16 * 1024 * 1024) {
      const buf = await fs.readFile(fsPath);
      return { kind, name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, mimeType, dataUrl: `data:${mimeType};base64,${buf.toString('base64')}` };
    }
    return { kind: 'binary', name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, note: '媒体文件超过 16 MB，请点「外部打开」用系统播放器查看' };
  }
  if (kind === 'pdf') {
    if (st.size <= 16 * 1024 * 1024) {
      const buf = await fs.readFile(fsPath);
      return { kind: 'pdf', name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, mimeType, dataUrl: `data:application/pdf;base64,${buf.toString('base64')}` };
    }
    return { kind: 'binary', name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, note: 'PDF 文件超过 16 MB，请点「外部打开」查看' };
  }
  if (st.size <= 512 * 1024) {
    const buf = await fs.readFile(fsPath);
    if (!buf.includes(0)) {
      const text = buf.toString('utf8');
      if (kind === 'html' || kind === 'svg' || kind === 'markdown') {
        return { kind, name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, text };
      }
      return { kind: 'code', name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs, lang: ext.replace(/^\./, '') || 'text', text };
    }
  }
  return { kind: 'binary', name, ext, fsPath, relative, size: st.size, mtime: st.mtimeMs };
});

handle('app:notify', ({ title = 'Hachimi', body = '', sessionId = null } = {}) => {
  if (testing || !Notification.isSupported()) return false;
  const n = new Notification({
    title: String(title || 'Hachimi').slice(0, 80),
    body: String(body || '').slice(0, 220),
    icon: process.platform === 'win32' ? appIcon : (appIconImage && !appIconImage.isEmpty() ? appIconImage : appIcon),
    silent: true
  });
  n.on('click', () => {
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      if (sessionId) window.webContents.send('notify:click', { sessionId });
    }
  });
  n.show();
  return true;
});

async function getSoundsDir() {
  const dir = path.join(app.getPath('userData'), 'sounds');
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function readSavedSoundSlot(slot) {
  if (slot !== 'done' && slot !== 'attention') return null;
  const dir = await getSoundsDir();
  const metaPath = path.join(dir, `${slot}.json`);
  try {
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    const audioPath = path.join(dir, meta.file);
    const buf = await fs.readFile(audioPath);
    return { name: meta.name || meta.file, dataUrl: `data:${meta.mimeType || 'audio/mpeg'};base64,${buf.toString('base64')}` };
  } catch {
    return null;
  }
}

handle('sound:getAll', async () => ({
  done: await readSavedSoundSlot('done'),
  attention: await readSavedSoundSlot('attention')
}));

handle('sound:pick', async (slot) => {
  if (slot !== 'done' && slot !== 'attention') throw new Error('无效的提示音槽位');
  const picked = await dialog.showOpenDialog(window, {
    title: slot === 'done' ? '选择任务完成提示音' : '选择需确认提示音',
    properties: ['openFile'],
    filters: [{ name: '音频文件', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'webm', 'aac'] }]
  });
  if (picked.canceled || !picked.filePaths[0]) return null;
  const src = picked.filePaths[0];
  const st = await fs.stat(src);
  if (st.size > 5 * 1024 * 1024) throw new Error('自定义提示音请小于 5 MB');
  const ext = path.extname(src).toLowerCase() || '.mp3';
  const mimeType = mimeForExt(ext);
  const buf = await fs.readFile(src);
  const dir = await getSoundsDir();
  const fileName = `${slot}${ext}`;
  await fs.writeFile(path.join(dir, fileName), buf);
  await fs.writeFile(path.join(dir, `${slot}.json`), JSON.stringify({ file: fileName, name: path.basename(src), mimeType }), 'utf8');
  return { name: path.basename(src), dataUrl: `data:${mimeType};base64,${buf.toString('base64')}` };
});

handle('sound:clear', async (slot) => {
  if (slot !== 'done' && slot !== 'attention') return false;
  const dir = await getSoundsDir();
  const metaPath = path.join(dir, `${slot}.json`);
  try {
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    if (meta?.file) await fs.unlink(path.join(dir, meta.file)).catch(() => {});
  } catch {}
  await fs.unlink(metaPath).catch(() => {});
  return true;
});

handle('voice:status', () => speechAsr.getStatus());
handle('voice:downloadModel', () => speechAsr.downloadModel(net.fetch.bind(net), (progress) => {
  if (window && !window.isDestroyed()) window.webContents.send('voice:downloadProgress', progress);
}));
handle('voice:cancelDownload', () => { speechAsr.cancelDownload(); return true; });
handle('voice:deleteModel', () => speechAsr.deleteModel());
handle('voice:streamStart', () => speechAsr.startSession());
handle('voice:streamChunk', (samples, sampleRate = 16000) => speechAsr.feedSamples(samples, sampleRate));
handle('voice:streamFinish', () => speechAsr.finishSession());
handle('voice:streamCancel', () => speechAsr.cancelSession());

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

handle('voice:saveAudio', async (base64Wav, durationSec = 0) => {
  if (typeof base64Wav !== 'string' || !base64Wav.length || base64Wav.length > 22 * 1024 * 1024) {
    throw new Error('语音数据无效或超过大小限制（15 MB）');
  }
  const buf = Buffer.from(base64Wav, 'base64');
  const voiceDir = path.join(app.getPath('userData'), 'voice');
  await fs.mkdir(voiceDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = path.join(voiceDir, `voice-${stamp}.wav`);
  await fs.writeFile(filePath, buf);
  return { filePath, durationSec: Math.max(1, Math.round(Number(durationSec) || 0)), size: buf.length };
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
  if (!force && lastCloudQuota && Date.now() - lastCloudQuota.updatedAt < 8000) {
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
  const eco = await ecosystem.get();
  const executable = await findAgy(eco.cli.customPath);
  const cliFlags = [];
  if (eco.cli.skipPermissions) cliFlags.push('--dangerously-skip-permissions');
  const args = ['acp', ...cliFlags, ...(eco.cli.extraArgs ?? [])];
  const cliKey = JSON.stringify([executable, ...args]);

  const warm = findReusableClient(cliKey) || findIdleClient() || [...activeClients].find((c) => !c.closed);
  if (warm) {
    try {
      const res = await warm.request('session/list', {}, 15000);
      return filterAndFormatRemoteSessions(res?.sessions);
    } catch {
      return [];
    }
  }
  const { env: proxyEnv } = await resolveProxyEnv(eco.cli.proxy);
  const cwd = selectedDirectory || app.getPath('home');
  const conn = new AcpClient(executable, args, cwd, proxyEnv);
  conn._cliKey = cliKey;
  activeClients.add(conn);
  attachClientEvents(conn);
  try {
    const info = await conn.initialize();
    const rawName = info?.agentInfo?.title ?? info?.agentInfo?.name ?? 'Antigravity';
    agentMeta = {
      name: rawName.replace(/\s*ACP\s*Server$/i, '').trim() || 'Antigravity',
      version: info?.agentInfo?.version ?? '',
      supportsImage: Boolean(info?.agentCapabilities?.promptCapabilities?.image),
      canList: Boolean(info?.agentCapabilities?.sessionCapabilities?.list),
      canAppendPrompt: Boolean(info?.agentCapabilities?._meta?.antigravity?.systemPrompt?.append)
    };
    const res = await conn.request('session/list', {}, 15000);
    return filterAndFormatRemoteSessions(res?.sessions);
  } catch {
    activeClients.delete(conn);
    try { conn.close(); } catch {}
    return [];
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

async function connectAcpSession(previousSession, previousDirectory, mode = 'auto', skipReplay = false, { bypassPool = false } = {}) {
  // Instant reattach if this session is already live in our multi-session pool (even while running or while another connect is in flight!)
  if (!bypassPool && previousSession && sessionPool.has(previousSession)) {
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

  if (connecting) throw new Error('正在建立连接，请稍候');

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
    if (!smoke && !cliUpdateState.checkedAt) {
      await Promise.race([
        ensureCliUpToDate(),
        new Promise((resolve) => setTimeout(resolve, 12000))
      ]);
    }
    const mcpServers = smoke ? [] : await ecosystem.getAcpMcpServers();

    const executable = smoke ? process.execPath : await findAgy(eco.cli.customPath);
    const cliFlags = [];
    if (eco.cli.skipPermissions) cliFlags.push('--dangerously-skip-permissions');
    const args = smoke
      ? [path.join(__dirname, 'test', 'fixture.cjs')]
      : ['acp', ...cliFlags, ...(eco.cli.extraArgs ?? [])];
    const cliKey = JSON.stringify([executable, ...args]);

    const spawnFreshClient = async () => {
      if (smoke) process.env.ELECTRON_RUN_AS_NODE = '1';
      const { env: proxyEnv } = smoke ? { env: {} } : await resolveProxyEnv(eco.cli.proxy);
      let conn;
      try {
        conn = new AcpClient(executable, args, targetDir, proxyEnv);
        conn._cliKey = cliKey;
        activeClients.add(conn);
        attachClientEvents(conn);
      } finally {
        if (smoke) delete process.env.ELECTRON_RUN_AS_NODE;
      }
      const info = await conn.initialize();
      if (info.protocolVersion !== 1) throw new Error(`当前客户端无法使用 ACP v${info.protocolVersion}`);
      const rawName = info.agentInfo?.title ?? info.agentInfo?.name ?? 'Antigravity';
      agentMeta = {
        name: rawName.replace(/\s*ACP\s*Server$/i, '').trim() || 'Antigravity',
        version: info.agentInfo?.version ?? '',
        supportsImage: Boolean(info.agentCapabilities?.promptCapabilities?.image),
        canList: Boolean(info.agentCapabilities?.sessionCapabilities?.list),
        canAppendPrompt: Boolean(info.agentCapabilities?._meta?.antigravity?.systemPrompt?.append)
      };
      return conn;
    };

    const openSessionOn = async (conn) => {
      const setup = { cwd: targetDir, mcpServers };
      if (!smoke && eco.cli.systemPrompt?.trim() && agentMeta.canAppendPrompt) {
        setup._meta = { antigravity: { systemPrompt: { append: eco.cli.systemPrompt.trim() } } };
      }
      if (previousSession && mode === 'load') {
        replayedCounts.set(previousSession, 0);
        if (skipReplay) suppressReplaySessions.add(previousSession);
        let res;
        try {
          res = await conn.request('session/load', { ...setup, sessionId: previousSession }, 45000);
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
        return res;
      }
      if (previousSession) {
        return conn.request('session/resume', { ...setup, sessionId: previousSession }, 45000);
      }
      return conn.request('session/new', setup, 45000);
    };

    // Reuse an already-authenticated warm ACP process for all modes when available
    // (agy acp multiplexes concurrent sessions on separate goroutines cleanly).
    const warm = (!smoke && !bypassPool) ? findReusableClient(cliKey) : null;
    if (warm) {
      connection = warm;
      reused = true;
    } else {
      connection = await spawnFreshClient();
    }

    let result;
    try {
      result = await openSessionOn(connection);
    } catch (error) {
      if (reused && /ACP 已断开|ACP 已退出|ACP 请求超时|timeout/i.test(error?.message || '')) {
        reused = false;
        connection = await spawnFreshClient();
        result = await openSessionOn(connection);
      } else {
        throw error;
      }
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
    if (/tls handshake timeout|network|timeout|超时|econnreset|etimedout/i.test(error.message || '')) {
      throw new Error(`网络或代理握手超时（账号登录状态未失效），请点右侧「↻ 重置连接并重试」或检查代理节点：\n${error.message}`);
    }
    if (error.code === -32000 || /auth|login|sign.in|credential/i.test(error.message)) {
      throw new Error(`${error.message}\n请点击顶栏「登录 / 切换账号」或在终端运行 agy acp --login 登录自己的账号。`);
    }
    throw error;
  } finally {
    connecting = false;
  }
}

handle('acp:connect', (previousSession, previousDirectory, mode = 'auto', skipReplay = false) =>
  connectAcpSession(previousSession, previousDirectory, mode, skipReplay)
);

handle('acp:diagnostics', async (targetSessionId = null) => {
  const eco = await ecosystem.get();
  const { proxyUrl } = await resolveProxyEnv(eco.cli.proxy);
  const sid = targetSessionId || activeSessionId;
  const entry = sid ? sessionPool.get(sid) : null;
  const client = entry?.client || [...activeClients].find((c) => !c.closed) || null;
  const stderr = client && typeof client.getRecentStderr === 'function' ? client.getRecentStderr(25) : [];

  let logFile = '';
  let logLines = [];
  try {
    const logDir = path.join(app.getPath('home'), '.gemini', 'antigravity-cli', 'log');
    const names = await fs.readdir(logDir);
    const acpLogs = [];
    for (const name of names) {
      if (!/^acp-server-.*\.log$/i.test(name)) continue;
      const full = path.join(logDir, name);
      const st = await fs.stat(full).catch(() => null);
      if (st?.isFile()) acpLogs.push({ full, mtime: st.mtimeMs });
    }
    acpLogs.sort((a, b) => b.mtime - a.mtime);
    if (acpLogs.length) {
      logFile = acpLogs[0].full;
      const raw = await fs.readFile(logFile, 'utf8');
      const lines = raw.split(/\r?\n/);
      const matched = lines.filter((l) => /^(?:E|W)\d{4}\s|TLS|timeout|failed|attempt|network/i.test(l));
      logLines = (matched.length ? matched : lines.filter(Boolean)).slice(-30);
    }
  } catch {}

  return {
    proxyUrl: proxyUrl || '(direct)',
    cliVersion: cliUpdateState.toVersion || cliUpdateState.fromVersion || '',
    stderr,
    logFile,
    logLines
  };
});

handle('acp:resetAndReconnect', async (sessionId = null, targetDirectory = null) => {
  const sid = sessionId || activeSessionId;
  if (sid && sessionPool.has(sid)) {
    const entry = sessionPool.get(sid);
    if (entry && !entry.busy) {
      sessionPool.delete(sid);
      const client = entry.client;
      let shared = false;
      for (const other of sessionPool.values()) {
        if (other.client === client) { shared = true; break; }
      }
      if (!shared && client && !client.closed) {
        activeClients.delete(client);
        try { client.close(); } catch {}
      }
    }
  }
  for (const conn of [...activeClients]) {
    if (!isClientBusy(conn)) {
      let hasBusy = false;
      for (const e of sessionPool.values()) {
        if (e.client === conn && e.busy) { hasBusy = true; break; }
      }
      if (!hasBusy) {
        activeClients.delete(conn);
        try { conn.close(); } catch {}
      }
    }
  }
  return connectAcpSession(sid, targetDirectory, 'auto', true, { bypassPool: true });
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
  stopActiveLoginProc();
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
    const relaunchExe = getWindowsLauncherExe();
    if (process.platform === 'win32' && !app.isPackaged) {
      app.relaunch({ execPath: relaunchExe, args: [__dirname, '--hachimi-handed-off'] });
    } else {
      app.relaunch();
    }
    app.exit(0);
  }, 150);
}

function getAppRelaunchCommand() {
  const exe = getWindowsLauncherExe();
  return app.isPackaged ? `"${exe}"` : `"${exe}" "${__dirname}"`;
}

function applyWindowIdentity(target = window) {
  if (!target || target.isDestroyed()) return;
  try {
    target.setIcon(process.platform === 'win32' ? appIcon : (appIconImage && !appIconImage.isEmpty() ? appIconImage : appIcon));
  } catch {}
  if (process.platform === 'win32' && !testing && typeof target.setAppDetails === 'function') {
    try {
      target.setAppDetails({
        appId: APP_USER_MODEL_ID,
        appIconPath: appIcon,
        appIconIndex: 0,
        relaunchCommand: getAppRelaunchCommand(),
        relaunchDisplayName: 'Hachimi'
      });
    } catch {}
  }
}

async function syncWindowViewport(target = window, { forceNudge = false } = {}) {
  if (testing || !target || target.isDestroyed()) return;
  try {
    await target.webContents.setVisualZoomLevelLimits(1, 1);
    target.webContents.setZoomFactor(1);
  } catch {}
  try {
    target.webContents.send('win:state', { maximized: target.isMaximized() });
  } catch {}
  if (target.isMaximized() || target.isMinimized() || target.isFullScreen()) return;
  try {
    const cur = target.getBounds();
    const clamped = clampBoundsToWorkArea(cur);
    if (cur.x !== clamped.x || cur.y !== clamped.y || cur.width !== clamped.width || cur.height !== clamped.height) {
      target.setBounds(clamped);
      lastNormalBounds = { ...clamped };
    }
    const [cw, ch] = target.getContentSize();
    const js = await target.webContents.executeJavaScript('({ iw: window.innerWidth, ih: window.innerHeight })').catch(() => null);
    const desynced = Boolean(js && (Math.abs(js.iw - cw) > 8 || Math.abs(js.ih - ch) > 8));
    if ((forceNudge || desynced) && cw >= 400 && ch >= 300) {
      target.setContentSize(cw + 1, ch);
      target.setContentSize(cw, ch);
    }
  } catch {}
}

function resetWindowLayout() {
  if (!window || window.isDestroyed()) return;
  try {
    if (window.isMinimized()) window.restore();
    if (window.isFullScreen()) window.setFullScreen(false);
    if (window.isMaximized()) window.unmaximize();
    const safe = getSafeNormalBounds(null);
    lastNormalBounds = { ...safe };
    window.setBounds(safe);
    applyWindowIdentity(window);
    window.show();
    window.focus();
    setTimeout(() => void syncWindowViewport(window, { forceNudge: true }), 60);
  } catch {}
}

function createTray() {
  if (testing || tray) return;
  tray = new Tray(process.platform === 'win32' ? appIcon : (appIconImage && !appIconImage.isEmpty() ? appIconImage : appIcon));
  tray.setToolTip('Hachimi');
  const showWindow = () => {
    if (!window || window.isDestroyed()) return;
    applyWindowIdentity(window);
    if (window.isMinimized()) window.restore();
    window.show();
    applyWindowIdentity(window);
    window.focus();
    setTimeout(() => void syncWindowViewport(window), 40);
  };
  const menu = Menu.buildFromTemplate([
    { label: '显示 Hachimi', click: showWindow },
    { label: '重置窗口位置与大小', click: () => resetWindowLayout() },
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
  const safe = clampBoundsToWorkArea(lastNormalBounds || (maximized ? window.getNormalBounds() : window.getBounds()));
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
    electronSession.defaultSession.setPermissionCheckHandler((wc, permission) => (
      permission === 'media' && wc === window?.webContents
    ));
    electronSession.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
      callback(permission === 'media' && wc === window?.webContents);
    });
    ecosystem = new EcosystemStore(app.getPath('userData'));
    await ecosystem.load();
    terminal = new WorkspaceTerminal(emitTerminal);
    speechAsr = new LocalStreamingAsr(app.getPath('userData'));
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
      icon: process.platform === 'win32' ? appIcon : (appIconImage.isEmpty() ? appIcon : appIconImage),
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
    applyWindowIdentity(window);
    window.once('ready-to-show', () => {
      if (testing || !window || window.isDestroyed()) return;
      applyWindowIdentity(window);
      if (winState.maximized) window.maximize();
      window.show();
      applyWindowIdentity(window);
      setTimeout(() => applyWindowIdentity(window), 200);
      setTimeout(() => void syncWindowViewport(window), 80);
    });
    let viewportSyncTimer = null;
    const scheduleViewportSync = (forceNudge = false) => {
      if (testing) return;
      clearTimeout(viewportSyncTimer);
      viewportSyncTimer = setTimeout(() => void syncWindowViewport(window, { forceNudge }), 80);
    };
    window.on('show', () => { if (!testing) { applyWindowIdentity(window); scheduleViewportSync(false); } });
    window.on('restore', () => { if (!testing) { applyWindowIdentity(window); scheduleViewportSync(true); } });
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
    window.on('resized', () => {
      scheduleViewportSync(false);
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
      scheduleViewportSync(true);
    });
    screen.on('display-metrics-changed', () => {
      scheduleViewportSync(true);
    });
    window.webContents.on('did-finish-load', () => {
      if (!window || window.isDestroyed()) return;
      try {
        void window.webContents.setVisualZoomLevelLimits(1, 1);
        window.webContents.setZoomFactor(1);
      } catch {}
      window.webContents.send('win:state', { maximized: window.isMaximized() });
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('before-input-event', (event, input) => {
      if ((input.control || input.meta) && !input.alt && ['+', '=', '-', '_', '0'].includes(input.key)) {
        event.preventDefault();
      }
    });
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    await window.loadFile(page);
    if (testing) await runSmoke();
    else void ensureCliUpToDate();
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
