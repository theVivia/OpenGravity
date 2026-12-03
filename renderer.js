const byId = (id) => document.getElementById(id);
const messages = byId('messages');
const stack = byId('message-stack');
const promptInput = byId('prompt');
const editor = byId('code-editor');
const lineNumbers = byId('line-numbers');
const workbench = byId('workbench');
const terminalPanel = byId('terminal-panel');
const terminalOutput = byId('terminal-output');
const terminalInput = byId('terminal-input');
const composerPopup = byId('composer-popup');
const attachmentsEl = byId('attachments');
const connPopover = byId('conn-popover');

const permissions = new Map();
const tools = new Map();
const prefersMotion = !matchMedia('(prefers-reduced-motion: reduce)').matches;

const THEME_PRESETS = Object.freeze({
  aurora: { intensity: 88, hue: 0, opacity: 58, 'portrait-opacity': 18 },
  cyber: { intensity: 92, hue: 155, opacity: 60, 'portrait-opacity': 16 },
  sakura: { intensity: 84, hue: 285, opacity: 56, 'portrait-opacity': 22 },
  amber: { intensity: 82, hue: 42, opacity: 62, 'portrait-opacity': 16 },
  obsidian: { intensity: 22, hue: 0, opacity: 82, 'portrait-opacity': 8 }
});

const defaults = {
  intensity: 88,
  hue: 0,
  opacity: 58,
  'portrait-opacity': 18,
  'portrait-style': 'desk',
  'character-pack': 'builtin',
  motion: true,
  'show-companion': true,
  size: 100,
  wallpaper: '',
  character: ''
};

const portraits = Object.freeze({
  desk: 'assets/gemini-desk-complete.png',
  throne: 'assets/gemini-throne.png',
  poster: 'assets/gemini-backdrop.png'
});

const appearance = { ...defaults };
try {
  const saved = JSON.parse(localStorage.getItem('appearance') ?? '{}');
  Object.assign(appearance, saved);
  if (saved['portrait-revision'] !== 1) appearance['portrait-style'] = defaults['portrait-style'];
  if (saved['ui-revision'] !== 3) {
    appearance.intensity = defaults.intensity;
    appearance.opacity = defaults.opacity;
    appearance['portrait-opacity'] = defaults['portrait-opacity'];
    appearance.motion = true;
  }
} catch {}
appearance['portrait-revision'] = 1;
appearance['ui-revision'] = 3;

let ecosystem = {
  cli: { customPath: '', extraArgs: [], proxy: 'auto', autoConnect: true, skipPermissions: false, systemPrompt: '' },
  mcpServers: [],
  skills: [],
  characterPacks: [],
  registries: []
};
let discoverCatalog = [];
let discoverFilter = 'all';
let connected = false;
let connMeta = { agent: 'Antigravity', version: '', tier: '', mcpCount: 0, supportsImage: true };
let isSmokeMode = false;
let isLiveMode = false;
let busy = false;
let changing = false;
let reply = null;
let replyRaw = '';
let replyRaf = 0;
const messageQueue = [];
let drainAfterCancel = false;
let queuePaused = false;
let planPaused = false;
const sessionDrafts = new Map();
const liveSlots = new Map(); // threadId -> SessionSlot
const slotBySessionId = new Map(); // acpSessionId -> SessionSlot
let activeOptions = [];
let currentPlanEntries = null;
const WORKSTATE_KEY = 'hachimi-workstate-v1';
let persistedWorkstates = {};
try { persistedWorkstates = JSON.parse(localStorage.getItem(WORKSTATE_KEY) ?? '{}') || {}; } catch { persistedWorkstates = {}; }
let savedProjects = [];
try { savedProjects = JSON.parse(localStorage.getItem('hachimi-projects-v1') ?? '[]'); } catch {}
if (!Array.isArray(savedProjects)) savedProjects = [];
let replayUserNode = null;
let replayUserRaw = '';
let thoughtNode = null;
let thoughtBody = null;
let thoughtLabelEl = null;
let thoughtTimeEl = null;
let thoughtRaw = '';
let thoughtStartMs = 0;
let thoughtTimer = null;
let thoughtDone = false;
let directory = null;
let current = null;
let finishStreaming = null;
let gitInfo = { isRepo: false, branch: '', files: {}, dirtyCount: 0, insertions: 0, deletions: 0 };
let remoteSessions = [];
let acpCommands = [
  { name: 'goal', description: '持续推进任务直到彻底完成' },
  { name: 'plan', description: '先深度规划步骤与风险再执行' },
  { name: 'compact', description: '压缩当前对话历史以释放上下文窗口' },
  { name: 'schedule', description: '创建定时任务或一次性提醒' },
  { name: 'browser', description: '调用内置浏览器代理执行网页操作' },
  { name: 'grill-me', description: '通过问答对齐设计方案与细节' },
  { name: 'teamwork', description: '调度多代理协作完成复杂工程' },
  { name: 'learn', description: '沉淀本次经验为持久化规则或技能' },
  { name: 'boost', description: '启用多视角深度思考与严谨验证模式' }
];
let currentModeConfig = null;
let showArchived = false;
let sessionMeta = {};
try { sessionMeta = JSON.parse(localStorage.getItem('sessionMeta') ?? '{}'); } catch {}
let activeContextSession = null;

// Workbench multi-tab state
const openTabs = [];
let activeTab = null;
let fileAction = false;
let treeRevision = 0;

// Composer attachments (text files / terminal logs / images) & popup
const attachments = []; // { id, type: 'text'|'image', label, content?, data?, mimeType?, previewUrl? }
let popupMode = null;
let popupItems = [];
let popupIndex = 0;

// Command palette state
let paletteItems = [];
let paletteIndex = 0;

// Terminal state
let termRunning = false;
let termHistory = [];
let termHistoryIdx = -1;
let lastTermRun = null;

// Threads
let threads = [];
try { threads = JSON.parse(localStorage.getItem('threads') ?? '[]'); } catch {}

const poses = {
  '待机': 'idle',
  '处理中': 'thinking',
  '执行中': 'thinking',
  '回复中': 'writing',
  '等待确认': 'asking',
  '完成': 'happy'
};
for (const p of Object.values(poses)) {
  const preload = new Image();
  preload.src = 'assets/crosspet/' + p + '.webp';
}
let pose = 'idle';

function classifySystemAlert(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const isQuota = /quota reached|rate limit|limit reached|upgrade your subscription|insufficient credits|resource_exhausted|\b429\b/i.test(text);
  const isWarnPrefix = /^\s*[⚠⚠️]/.test(text);
  if (!isQuota && !isWarnPrefix) return null;
  const resetMatch = text.match(/resets?\s+in\s+([0-9dhms\s]+)/i);
  const resetHint = resetMatch ? `预计 ${resetMatch[1].trim()} 后重置` : '';
  return {
    kind: 'warn',
    isQuota,
    title: isQuota ? '模型额度已达上限' : '系统警告提示',
    resetHint,
    raw: text
  };
}

function notice(error) {
  const element = byId('notice');
  const raw = String(error?.message ?? error ?? '').trim();
  element.replaceChildren();
  element.classList.remove('alert-warn');
  if (!raw) {
    element.hidden = true;
    return;
  }
  const alert = classifySystemAlert(raw);
  element.hidden = false;
  if (!alert) {
    const inner = document.createElement('div');
    inner.className = 'notice-inner';
    const body = document.createElement('div');
    body.className = 'notice-body notice-text';
    body.textContent = raw;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tb-icon-btn sm';
    close.textContent = '×';
    close.title = '关闭提示';
    close.addEventListener('click', () => notice(''));
    inner.append(body, close);
    element.append(inner);
    return;
  }

  element.classList.add('alert-warn');
  const inner = document.createElement('div');
  inner.className = 'notice-inner';
  const ico = document.createElement('span');
  ico.className = 'notice-ico';
  ico.textContent = '⚠';
  const body = document.createElement('div');
  body.className = 'notice-body';
  const titleRow = document.createElement('div');
  titleRow.className = 'notice-title';
  titleRow.append(document.createTextNode(alert.title));
  if (alert.resetHint) {
    const pill = document.createElement('span');
    pill.className = 'notice-pill';
    pill.textContent = alert.resetHint;
    titleRow.append(pill);
  }
  const msg = document.createElement('div');
  msg.className = 'notice-text';
  msg.textContent = alert.raw;
  body.append(titleRow, msg);

  const acts = document.createElement('div');
  acts.className = 'notice-acts';
  if (alert.isQuota) {
    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'plan-act-btn';
    syncBtn.textContent = '↻ 刷新额度';
    syncBtn.addEventListener('click', () => void refreshUsageStats(true));
    acts.append(syncBtn);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'tb-icon-btn sm';
  close.textContent = '×';
  close.title = '关闭提示';
  close.addEventListener('click', () => notice(''));
  acts.append(close);

  inner.append(ico, body, acts);
  element.append(inner);
}

function workstateKey(t = current) {
  return t?.session || t?.id || '__new__';
}

function persistCurrentWorkstate(targetKey = null) {
  const key = targetKey || workstateKey();
  const serialQueue = messageQueue.map((q) => ({
    id: q.id,
    userText: q.userText || '',
    displayText: q.displayText || q.userText || '',
    fullPrompt: q.fullPrompt || q.userText || ''
  }));
  const hasPlan = Array.isArray(currentPlanEntries) && currentPlanEntries.length > 0;
  const draft = promptInput.value || '';
  if (!hasPlan && !serialQueue.length && !draft.trim()) {
    delete persistedWorkstates[key];
  } else {
    persistedWorkstates[key] = {
      plan: hasPlan ? { entries: currentPlanEntries, paused: planPaused, hidden: byId('plan-dock').hidden } : null,
      queue: serialQueue,
      queuePaused,
      draft,
      updatedAt: Date.now()
    };
  }
  // Keep at most 40 persisted session workstates so localStorage stays lean
  const keys = Object.keys(persistedWorkstates);
  if (keys.length > 40) {
    keys.sort((a, b) => (persistedWorkstates[a]?.updatedAt || 0) - (persistedWorkstates[b]?.updatedAt || 0));
    for (const old of keys.slice(0, keys.length - 40)) delete persistedWorkstates[old];
  }
  try { localStorage.setItem(WORKSTATE_KEY, JSON.stringify(persistedWorkstates)); } catch {}
}

function restorePersistedWorkstate(key, { restoreDraft = true } = {}) {
  const saved = persistedWorkstates[key];
  if (!saved) return false;
  if (saved.plan?.entries?.length) {
    planPaused = Boolean(saved.plan.paused);
    showPlan({ entries: saved.plan.entries }, { persist: false });
    byId('plan-dock').hidden = Boolean(saved.plan.hidden);
  } else {
    clearPlanDock(false);
  }
  messageQueue.length = 0;
  for (const q of saved.queue || []) {
    if (q && (q.fullPrompt || q.userText)) {
      messageQueue.push({
        id: q.id || crypto.randomUUID(),
        userText: q.userText || q.displayText || '',
        displayText: q.displayText || q.userText || '',
        fullPrompt: q.fullPrompt || q.userText || '',
        thumbUrls: [],
        imagePayload: []
      });
    }
  }
  queuePaused = Boolean(saved.queuePaused);
  renderQueueBar();
  if (restoreDraft && typeof saved.draft === 'string' && !promptInput.value) {
    promptInput.value = saved.draft;
    autoGrowPrompt();
  }
  return true;
}

function setEcoStatus(msg = '', isError = false) {
  const el = byId('eco-status');
  el.textContent = msg;
  el.classList.toggle('error', isError);
}

// ============================================================
// Frameless Window Controls & Markdown Link Handlers
// ============================================================
function applyWinMaximizedUI(maximized) {
  const isMax = Boolean(maximized);
  document.body.classList.toggle('maximized', isMax);
  const btn = byId('win-max');
  if (!btn) return;
  btn.setAttribute('aria-label', isMax ? '还原窗口' : '最大化');
  btn.title = isMax ? '还原窗口' : '最大化';
  btn.innerHTML = isMax
    ? '<svg viewBox="0 0 12 12" width="11" height="11"><rect x="2" y="3.5" width="6.5" height="6.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M3.8 3.5V2h6.2v6.2H8.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>'
    : '<svg viewBox="0 0 12 12" width="11" height="11"><rect x="2.2" y="2.2" width="7.6" height="7.6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';
}

byId('win-min').addEventListener('click', () => window.harness.winMinimize());
byId('win-max').addEventListener('click', async () => {
  const maximized = await window.harness.winMaximize();
  applyWinMaximizedUI(maximized);
});
byId('win-close').addEventListener('click', () => window.harness.winClose());

window.harness.subscribeWinState(({ maximized }) => applyWinMaximizedUI(maximized));
window.harness.winIsMaximized().then(applyWinMaximizedUI).catch(() => {});

// Pause heavy GPU effects while dragging window edges so frameless resizing stays 60fps
(() => {
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    document.body.classList.add('resizing');
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      document.body.classList.remove('resizing');
    }, 160);
  }, { passive: true });
})();

const ctxMenuEl = byId('ctx-menu');

function closeContextMenu() {
  if (ctxMenuEl) {
    ctxMenuEl.hidden = true;
    ctxMenuEl.replaceChildren();
  }
}

function joinWorkspacePath(rel = '') {
  if (!directory) return rel;
  if (!rel) return directory;
  const sep = directory.includes('\\') ? '\\' : '/';
  const cleanBase = directory.replace(/[\\/]+$/, '');
  const cleanRel = rel.replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep);
  return cleanBase + sep + cleanRel;
}

function toFileUrl(absPath) {
  if (!absPath) return '';
  if (/^file:\/\//i.test(absPath)) return absPath;
  const normalized = absPath.replace(/\\/g, '/');
  return normalized.startsWith('/') ? 'file://' + encodeURI(normalized) : 'file:///' + encodeURI(normalized);
}

function copyText(text, statusHint = '') {
  if (!text) return;
  navigator.clipboard?.writeText(String(text)).catch(() => {});
  if (statusHint) editorStatus(statusHint);
}

function openContextMenu(x, y, items) {
  if (!ctxMenuEl) return;
  sessionMenuEl.hidden = true;
  addCtxMenu.hidden = true;
  permModeMenu.hidden = true;
  ctxMenuEl.replaceChildren();
  for (const item of items) {
    if (!item) continue;
    if (item === 'sep') {
      ctxMenuEl.append(document.createElement('hr'));
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    if (item.danger) btn.classList.add('danger');
    if (item.disabled) btn.disabled = true;
    const labelSpan = document.createElement('span');
    labelSpan.textContent = item.label;
    btn.append(labelSpan);
    if (item.hint) {
      const hintSpan = document.createElement('small');
      hintSpan.className = 'ctx-hint';
      hintSpan.textContent = item.hint;
      btn.append(hintSpan);
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeContextMenu();
      Promise.resolve(item.action?.()).catch(notice);
    });
    ctxMenuEl.append(btn);
  }
  ctxMenuEl.style.left = '0px';
  ctxMenuEl.style.top = '0px';
  ctxMenuEl.hidden = false;
  const w = ctxMenuEl.offsetWidth || 210;
  const h = ctxMenuEl.offsetHeight || 220;
  ctxMenuEl.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x)) + 'px';
  ctxMenuEl.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, y)) + 'px';
}

document.addEventListener('click', (e) => {
  if (ctxMenuEl && !ctxMenuEl.hidden && !ctxMenuEl.contains(e.target)) closeContextMenu();
});
window.addEventListener('blur', closeContextMenu);

async function switchToProject(dir) {
  if (!dir) return;
  registerProject(dir);
  try {
    showDirectory(await window.harness.restoreWorkspace(dir));
  } catch {
    showDirectory(dir);
  }
  updateHistory();
}

function openProjectContextMenu(dir, label, x, y) {
  if (!dir) return;
  openContextMenu(x, y, [
    { label: '＋ 在此项目中新建会话', action: () => newSessionInProject(dir) },
    { label: '切换为当前工作区', action: () => switchToProject(dir) },
    { label: '打开代码工作台', action: async () => { await switchToProject(dir); toggleWorkbench(true); } },
    { label: '打开集成终端', action: async () => { await switchToProject(dir); toggleTerminal(true); } },
    'sep',
    { label: '在资源管理器中打开', action: () => window.harness.openFolder(dir) },
    { label: '在系统终端打开 (PowerShell)', action: () => window.harness.openInTerminal(dir) },
    { label: '在外部编辑器打开', hint: 'Code / Cursor', action: () => window.harness.openInEditor(dir) },
    { label: '复制项目路径', action: () => copyText(dir, `已复制路径 ${dir}`) },
    'sep',
    {
      label: `从侧边栏移除「${label}」`,
      danger: true,
      action: () => {
        const key = normDirKey(dir);
        savedProjects = savedProjects.filter((p) => normDirKey(p) !== key);
        try { localStorage.setItem('hachimi-projects-v1', JSON.stringify(savedProjects)); } catch {}
        updateHistory();
      }
    }
  ]);
}

window.onMarkdownLink = (url) => {
  window.harness.openExternal(url).catch(notice);
};

window.onMarkdownFileLink = async (fileUrl, mode = 'auto') => {
  try {
    const res = await window.harness.openLocalFile(fileUrl, mode);
    if (res?.openedInWorkbench && res.relative) {
      toggleWorkbench(true);
      await openFile(res.relative);
      if (res.line) jumpToEditorLine(res.line);
    }
  } catch (err) {
    notice(err);
  }
};

window.onMarkdownQuestionSubmit = (answerText, { sendNow = true } = {}) => {
  const text = String(answerText || '').trim();
  if (!text) return;
  if (sendNow) {
    promptInput.value = text;
    autoGrowPrompt();
    refresh();
    void send();
  } else {
    promptInput.value = promptInput.value ? `${promptInput.value.trimEnd()}\n${text}` : text;
    autoGrowPrompt();
    refresh();
    promptInput.focus();
  }
};

// ============================================================
// Appearance & Companion
// ============================================================
function applyAppearance() {
  const root = document.documentElement;
  root.style.setProperty('--intensity', appearance.intensity / 100);
  root.style.setProperty('--hue', appearance.hue + 'deg');
  root.style.setProperty('--opacity', appearance.opacity / 100);
  root.style.setProperty('--portrait-opacity', appearance['portrait-opacity'] / 100);

  const portrait = byId('portrait');
  if (appearance['portrait-style'] === 'none') {
    portrait.hidden = true;
    portrait.removeAttribute('src');
  } else {
    const portraitSource = Object.hasOwn(portraits, appearance['portrait-style'])
      ? portraits[appearance['portrait-style']]
      : portraits.desk;
    if (portrait.getAttribute('src') !== portraitSource) portrait.src = portraitSource;
  }

  root.style.setProperty('--character-size', appearance.size / 100);
  document.body.classList.toggle('still', !appearance.motion);
  document.body.classList.toggle('no-companion', !appearance['show-companion']);
  byId('companion').hidden = !appearance['show-companion'];

  const wallpaper = byId('wallpaper');
  wallpaper.hidden = !appearance.wallpaper;
  if (appearance.wallpaper) wallpaper.src = appearance.wallpaper;
  else wallpaper.removeAttribute('src');

  updateCharacter();
}

function updateCharacter() {
  const character = byId('character');
  const activePose = appearance.motion ? pose : 'idle';
  let source = appearance.character;
  if (!source && appearance['character-pack'] && appearance['character-pack'] !== 'builtin') {
    const pack = ecosystem.characterPacks.find((p) => p.id === appearance['character-pack']);
    if (pack) source = pack.poses[activePose] || pack.poses.idle || Object.values(pack.poses)[0];
  }
  if (!source) source = 'assets/crosspet/' + activePose + '.webp';
  if (character.getAttribute('src') !== source) character.src = source;
}

for (const id of ['character', 'portrait']) {
  const image = byId(id);
  image.addEventListener('error', () => { image.hidden = true; });
  image.addEventListener('load', () => {
    if (id === 'portrait' && appearance['portrait-style'] === 'none') return;
    image.hidden = false;
  });
}

function saveAppearance() {
  applyAppearance();
  try {
    localStorage.setItem('appearance', JSON.stringify(appearance));
    byId('appearance-error').textContent = '';
  } catch {
    byId('appearance-error').textContent = '图片超出本地存储空间。本次会显示，请缩小后再导入保存。';
  }
}

async function imageData(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 30 * 1024 * 1024) {
    throw new Error('请选择 30 MB 以内的 PNG、JPEG 或 WebP 图片。');
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1700 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.9);
  } finally {
    image.close();
  }
}

function syncAppearanceInputs() {
  for (const key of ['intensity', 'hue', 'opacity', 'portrait-opacity', 'motion', 'show-companion', 'size']) {
    const input = byId(key);
    if (input.type === 'checkbox') input.checked = Boolean(appearance[key]);
    else input.value = appearance[key];
  }
  const portraitStyle = byId('portrait-style');
  portraitStyle.value =
    appearance['portrait-style'] === 'none' || Object.hasOwn(portraits, appearance['portrait-style'])
      ? appearance['portrait-style']
      : defaults['portrait-style'];
  byId('character-pack').value = appearance['character-pack'] || 'builtin';
}

function applyPreset(name) {
  const preset = THEME_PRESETS[name];
  if (!preset) return;
  Object.assign(appearance, preset);
  syncAppearanceInputs();
  saveAppearance();
}

for (const key of ['intensity', 'hue', 'opacity', 'portrait-opacity', 'motion', 'show-companion', 'size']) {
  const input = byId(key);
  input.addEventListener('input', () => {
    appearance[key] = input.type === 'checkbox' ? input.checked : Number(input.value);
    saveAppearance();
  });
}

for (const key of ['wallpaper', 'character']) {
  const input = byId(key + '-file');
  input.addEventListener('change', async () => {
    if (!input.files[0]) return;
    try {
      appearance[key] = await imageData(input.files[0]);
      saveAppearance();
    } catch (error) {
      byId('appearance-error').textContent = error.message;
    } finally {
      input.value = '';
    }
  });
  byId('clear-' + key).addEventListener('click', () => {
    appearance[key] = '';
    saveAppearance();
  });
}

byId('theme-presets').addEventListener('click', (event) => {
  const btn = event.target.closest('[data-preset]');
  if (btn) applyPreset(btn.dataset.preset);
});

const portraitStyle = byId('portrait-style');
portraitStyle.addEventListener('change', () => {
  appearance['portrait-style'] = portraitStyle.value;
  saveAppearance();
});

byId('character-pack').addEventListener('change', (e) => {
  appearance['character-pack'] = e.target.value;
  saveAppearance();
});

const themeKeys = ['intensity', 'hue', 'opacity', 'portrait-opacity', 'motion', 'size'];
byId('import-theme').addEventListener('click', async () => {
  try {
    const theme = await window.harness.importTheme();
    if (!theme) return;
    if (theme.format !== 'hachimi-theme' || ![1, 2].includes(theme.version) || !theme.settings) {
      throw new Error('无法识别这个 Hachimi 主题。');
    }
    const values = {};
    for (const key of themeKeys) {
      if (!Object.hasOwn(theme.settings, key)) continue;
      const value = theme.settings[key];
      const input = byId(key);
      if (input.type === 'checkbox' ? typeof value !== 'boolean' : !Number.isInteger(value) || value < Number(input.min) || value > Number(input.max)) {
        throw new Error('主题参数无效：' + key);
      }
      values[key] = value;
    }
    Object.assign(appearance, values);
    syncAppearanceInputs();
    saveAppearance();
  } catch (error) { byId('appearance-error').textContent = error.message; }
});

byId('export-theme').addEventListener('click', async () => {
  try {
    const settings = Object.fromEntries(themeKeys.map((key) => [key, appearance[key]]));
    await window.harness.exportTheme({ format: 'hachimi-theme', version: 1, settings });
  } catch (error) { byId('appearance-error').textContent = error.message; }
});

byId('companion-toggle').addEventListener('click', () => {
  appearance['show-companion'] = false;
  byId('show-companion').checked = false;
  saveAppearance();
});

syncAppearanceInputs();
applyAppearance();

// ============================================================
// Sidebar Toggle & Split Resizer
// ============================================================
function toggleSidebar(force) {
  const collapsed = force ?? !document.body.classList.contains('sidebar-collapsed');
  document.body.classList.toggle('sidebar-collapsed', collapsed);
}
byId('sidebar-toggle').addEventListener('click', () => toggleSidebar());

const resizer = byId('split-resizer');
resizer.addEventListener('mousedown', (event) => {
  event.preventDefault();
  resizer.classList.add('dragging');
  const startX = event.clientX;
  const startW = workbench.getBoundingClientRect().width;
  const onMove = (e) => {
    const next = Math.max(280, Math.min(window.innerWidth - 420, startW + (e.clientX - startX)));
    document.documentElement.style.setProperty('--wb-width', next + 'px');
  };
  const onUp = () => {
    resizer.classList.remove('dragging');
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
});

// ============================================================
// Code Workbench (Multi-tab, Line Numbers, Colored Diff, Search)
// ============================================================
function editorStatus(message = '') { byId('editor-status').textContent = message; }

function updateLineNumbers() {
  const count = (editor.value.match(/\n/g)?.length ?? 0) + 1;
  let out = '';
  for (let i = 1; i <= count; i++) out += i + '\n';
  lineNumbers.textContent = out;
}

editor.addEventListener('scroll', () => { lineNumbers.scrollTop = editor.scrollTop; });

function renderTabs() {
  const bar = byId('editor-tabs');
  bar.replaceChildren();
  for (const tab of openTabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'editor-tab' + (tab === activeTab ? ' active' : '');
    const dirty = tab.draft !== tab.initial;
    const label = document.createElement('span');
    label.textContent = (dirty ? '● ' : '') + tab.path.split('/').at(-1);
    label.title = tab.path;
    const close = document.createElement('span');
    close.className = 'tab-close';
    close.textContent = '×';
    close.addEventListener('click', (e) => { e.stopPropagation(); closeTab(tab); });
    btn.append(label, close);
    btn.addEventListener('click', () => activateTab(tab));
    btn.addEventListener('auxclick', (e) => {
      if (e.button === 1) { e.preventDefault(); closeTab(tab); }
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const abs = joinWorkspacePath(tab.path);
      openContextMenu(e.clientX, e.clientY, [
        { label: '关闭当前标签', action: () => closeTab(tab) },
        { label: '关闭其他标签', disabled: openTabs.length <= 1, action: () => { [...openTabs].forEach((t) => { if (t !== tab) closeTab(t); }); } },
        { label: '关闭全部标签', action: () => { [...openTabs].forEach((t) => closeTab(t)); } },
        'sep',
        { label: '用系统默认程序打开', action: () => window.harness.openPath(abs) },
        { label: '在资源管理器中定位', action: () => window.harness.revealPath(abs) },
        { label: '在外部编辑器打开', action: () => window.harness.openInEditor(abs) },
        'sep',
        { label: '复制相对路径', action: () => copyText(tab.path, `已复制 ${tab.path}`) },
        { label: '复制绝对路径', action: () => copyText(abs, `已复制 ${abs}`) },
        { label: '复制 file:// 链接', action: () => copyText(toFileUrl(abs), '已复制 file:// 链接') }
      ]);
    });
    bar.append(btn);
  }
}

function updateFileButtons() {
  const dirty = activeTab && editor.value !== activeTab.initial;
  byId('file-save').disabled = fileAction || !activeTab || !dirty;
  byId('file-diff').disabled = fileAction || !activeTab;
  byId('file-attach').disabled = fileAction || !activeTab;
  byId('file-open-ext').disabled = !activeTab;
  byId('file-reveal').disabled = !activeTab;
  const isMd = Boolean(activeTab && /\.md$/i.test(activeTab.path));
  byId('file-preview').hidden = !isMd;
  byId('file-name').textContent = activeTab?.path ?? '选择一个文件';
  renderTabs();
}

function closeDiff() {
  byId('code-diff').hidden = true;
  byId('code-preview').hidden = true;
  byId('file-diff').textContent = '差异';
  byId('file-preview').textContent = '预览';
  byId('editor-surface').hidden = false;
}

function jumpToEditorLine(lineNum) {
  if (!activeTab || !Number.isFinite(lineNum) || lineNum < 1) return;
  closeDiff();
  const lines = editor.value.split('\n');
  const clamped = Math.min(lines.length, Math.max(1, lineNum));
  let offset = 0;
  for (let i = 0; i < clamped - 1; i++) offset += lines[i].length + 1;
  editor.focus();
  editor.setSelectionRange(offset, offset + (lines[clamped - 1]?.length ?? 0));
  const lineHeight = 20;
  editor.scrollTop = Math.max(0, (clamped - 5) * lineHeight);
  lineNumbers.scrollTop = editor.scrollTop;
  editorStatus(`已定位到第 ${clamped} 行`);
}

function updateEditorCursor() {
  if (!activeTab || editor.disabled) return;
  const pos = editor.selectionStart;
  const before = editor.value.slice(0, pos);
  const line = (before.match(/\n/g)?.length ?? 0) + 1;
  const col = pos - before.lastIndexOf('\n');
  editorStatus(`行 ${line}, 列 ${col}${activeTab.draft !== activeTab.initial ? ' · 未保存' : ''}`);
}

function activateTab(tab) {
  if (activeTab) activeTab.draft = editor.value;
  closeDiff();
  activeTab = tab;
  if (tab) {
    editor.disabled = false;
    editor.value = tab.draft;
    updateLineNumbers();
  } else {
    editor.disabled = true;
    editor.value = '';
    lineNumbers.textContent = '1';
  }
  updateFileButtons();
}

function closeTab(tab) {
  if (tab === activeTab) tab.draft = editor.value;
  if (tab.draft !== tab.initial) {
    editorStatus(`「${tab.path}」有未保存修改，请先保存或点「重新加载」放弃修改。`);
    activateTab(tab);
    return;
  }
  const idx = openTabs.indexOf(tab);
  if (idx >= 0) openTabs.splice(idx, 1);
  if (activeTab === tab) activateTab(openTabs[Math.max(0, idx - 1)] ?? null);
  else renderTabs();
}

function canLeaveWorkspace() {
  if (activeTab) activeTab.draft = editor.value;
  const dirty = openTabs.find((t) => t.draft !== t.initial);
  if (!fileAction && !dirty) return true;
  editorStatus('请先保存当前未保存的文件，或点「重新加载」放弃修改。');
  return false;
}

function resetWorkbenchFiles() {
  openTabs.length = 0;
  activateTab(null);
  editorStatus();
}

async function openFile(relative, discard = false) {
  if (fileAction) return;
  const existing = openTabs.find((t) => t.path === relative);
  if (existing && !discard) {
    activateTab(existing);
    return;
  }
  fileAction = true;
  updateFileButtons();
  try {
    const result = await window.harness.readFile(relative);
    const normalized = result.text.replace(/\r\n/g, '\n');
    const crlf = result.text.includes('\r\n');
    if (existing) {
      existing.version = result.version;
      existing.initial = normalized;
      existing.draft = normalized;
      existing.crlf = crlf;
      activateTab(existing);
    } else {
      const tab = { path: relative, version: result.version, initial: normalized, draft: normalized, crlf };
      openTabs.push(tab);
      activateTab(tab);
    }
    editorStatus();
  } catch (error) {
    editorStatus(error.message);
  } finally {
    fileAction = false;
    updateFileButtons();
  }
}

async function saveFile() {
  if (byId('file-save').disabled || !activeTab) return;
  fileAction = true;
  updateFileButtons();
  const text = editor.value;
  try {
    const payload = activeTab.crlf ? text.replace(/\n/g, '\r\n') : text;
    const result = await window.harness.saveFile(activeTab.path, payload, activeTab.version);
    activeTab.version = result.version;
    activeTab.initial = text;
    activeTab.draft = text;
    editorStatus('已保存');
    void refreshGitStatus();
  } catch (error) {
    editorStatus(error.message);
  } finally {
    fileAction = false;
    updateFileButtons();
  }
}

function renderDiffView(rawDiff) {
  const container = byId('code-diff');
  container.replaceChildren();
  const text = rawDiff || 'Git 没有返回已跟踪的更改。';
  for (const line of text.split(/\r?\n/)) {
    const div = document.createElement('div');
    div.className = 'diff-line';
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
      div.classList.add('diff-meta');
    } else if (line.startsWith('@@')) {
      div.classList.add('diff-hunk');
    } else if (line.startsWith('+')) {
      div.classList.add('diff-add');
    } else if (line.startsWith('-')) {
      div.classList.add('diff-del');
    }
    div.textContent = line || ' ';
    container.append(div);
  }
}

async function renderTree(parent, relative, revision) {
  try {
    const entries = await window.harness.listFiles(relative);
    if (revision !== treeRevision) return;
    for (const row of entries) {
      const child = relative ? relative + '/' + row.name : row.name;
      if (row.directory) {
        const folder = document.createElement('details');
        const title = document.createElement('summary');
        const body = document.createElement('div');
        title.textContent = row.name;
        title.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const abs = joinWorkspacePath(child);
          openContextMenu(e.clientX, e.clientY, [
            { label: '在此目录新建文件', action: () => promptCreateEntry(false, child + '/') },
            { label: '在此目录新建文件夹', action: () => promptCreateEntry(true, child + '/') },
            'sep',
            { label: '在资源管理器中打开', action: () => window.harness.openPath(abs) },
            { label: '在系统终端打开', action: () => window.harness.openInTerminal(abs) },
            { label: '在外部编辑器打开', action: () => window.harness.openInEditor(abs) },
            'sep',
            { label: '复制相对路径', action: () => copyText(child, `已复制 ${child}`) },
            { label: '复制绝对路径', action: () => copyText(abs, `已复制 ${abs}`) },
            'sep',
            {
              label: '删除目录',
              danger: true,
              action: async () => {
                await window.harness.removeEntry(child);
                reloadTree();
                void refreshGitStatus();
                editorStatus(`已删除目录 ${child}`);
              }
            }
          ]);
        });
        folder.append(title, body);
        folder.addEventListener('toggle', () => {
          if (folder.open && !body.childNodes.length) void renderTree(body, child, revision);
        });
        parent.append(folder);
      } else {
        const rowWrap = document.createElement('div');
        rowWrap.className = 'tree-row' + (activeTab?.path === child ? ' active' : '');
        rowWrap.dataset.path = child;
        rowWrap.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const abs = joinWorkspacePath(child);
          openContextMenu(e.clientX, e.clientY, [
            { label: '在工作台打开', action: () => openFile(child) },
            { label: '用系统默认程序打开', action: () => window.harness.openPath(abs) },
            { label: '在资源管理器中定位', action: () => window.harness.revealPath(abs) },
            { label: '在外部编辑器打开', action: () => window.harness.openInEditor(abs) },
            'sep',
            {
              label: '附加到对话上下文 (@)',
              action: async () => {
                const res = await window.harness.readFile(child);
                addTextAttachment(child, `以下是工作区文件 \`${child}\` 的内容：\n\`\`\`\n${res.text.slice(0, 12000)}\n\`\`\``);
                promptInput.focus();
              }
            },
            { label: '复制相对路径', action: () => copyText(child, `已复制 ${child}`) },
            { label: '复制绝对路径', action: () => copyText(abs, `已复制 ${abs}`) },
            { label: '复制 file:// 链接', action: () => copyText(toFileUrl(abs), '已复制 file:// 链接') },
            'sep',
            { label: '重命名', action: () => startInlineRename(rowWrap, child, row.name) },
            {
              label: '删除文件',
              danger: true,
              action: async () => {
                await window.harness.removeEntry(child);
                const tab = openTabs.find((t) => t.path === child);
                if (tab) { tab.draft = tab.initial; closeTab(tab); }
                reloadTree();
                void refreshGitStatus();
                editorStatus(`已删除 ${child}`);
              }
            }
          ]);
        });
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tree-file-btn';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = row.name;
        button.append(nameSpan);
        const status = gitInfo.files?.[child];
        if (status) {
          const dot = document.createElement('em');
          dot.className = 'git-dot ' + status[0];
          dot.textContent = status;
          button.append(dot);
        }
        button.addEventListener('click', () => void openFile(child));

        const renBtn = document.createElement('button');
        renBtn.type = 'button';
        renBtn.className = 'tree-act';
        renBtn.title = '重命名文件';
        renBtn.textContent = '✎';
        renBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          startInlineRename(rowWrap, child, row.name);
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'tree-act del';
        delBtn.title = '删除文件';
        delBtn.textContent = '×';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (delBtn.dataset.armed === '1') {
            void window.harness.removeEntry(child).then(() => {
              const tab = openTabs.find((t) => t.path === child);
              if (tab) {
                tab.draft = tab.initial;
                closeTab(tab);
              }
              reloadTree();
              void refreshGitStatus();
              editorStatus(`已删除 ${child}`);
            }).catch((err) => editorStatus(err.message));
          } else {
            delBtn.dataset.armed = '1';
            delBtn.textContent = '✓';
            delBtn.title = '再次点击确认删除';
            editorStatus(`再次点击 ✓ 确认删除 ${child}`);
            setTimeout(() => {
              if (delBtn.isConnected && delBtn.dataset.armed === '1') {
                delete delBtn.dataset.armed;
                delBtn.textContent = '×';
                delBtn.title = '删除文件';
              }
            }, 3000);
          }
        });

        rowWrap.append(button, renBtn, delBtn);
        parent.append(rowWrap);
      }
    }
    if (!entries.length) parent.textContent = '空目录';
  } catch (error) {
    if (revision === treeRevision) parent.textContent = error.message;
  }
}

function startInlineRename(rowWrap, oldRel, oldName) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'inline-rename-input';
  input.value = oldName;
  input.style.cssText = 'width:100%;padding:3px 6px;border-radius:5px;border:1px solid var(--accent);background:#120f1c;font-size:12px;';
  rowWrap.replaceChildren(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const nextName = input.value.trim();
    if (save && nextName && nextName !== oldName && !nextName.includes('/') && !nextName.includes('\\')) {
      const prefix = oldRel.includes('/') ? oldRel.slice(0, oldRel.lastIndexOf('/') + 1) : '';
      const nextRel = prefix + nextName;
      try {
        await window.harness.renameEntry(oldRel, nextRel);
        const tab = openTabs.find((t) => t.path === oldRel);
        if (tab) { tab.path = nextRel; updateFileButtons(); }
        editorStatus(`已重命名为 ${nextRel}`);
        void refreshGitStatus();
      } catch (err) {
        editorStatus(err.message);
      }
    }
    reloadTree();
  };
  input.addEventListener('blur', () => void finish(true));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); void finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); void finish(false); }
  });
}

function reloadTree() {
  const root = byId('file-tree');
  root.replaceChildren();
  const revision = ++treeRevision;
  if (directory) void renderTree(root, '', revision);
  else root.textContent = '请先选择工作区';
}

function promptCreateEntry(isDir, prefix = '') {
  if (!directory) { editorStatus('请先选择工作区。'); return; }
  const tree = byId('file-tree');
  const existing = tree.querySelector('.inline-create');
  if (existing) existing.remove();
  const form = document.createElement('form');
  form.className = 'inline-create';
  const input = document.createElement('input');
  input.type = 'text';
  input.value = prefix;
  input.placeholder = isDir ? '新文件夹路径（如 src/utils）' : '新文件路径（如 notes.md）';
  input.style.cssText = 'width:100%;padding:5px 7px;margin-bottom:6px;border-radius:6px;border:1px solid var(--accent);background:#120f1c;font-size:12px;';
  form.append(input);
  tree.prepend(form);
  input.focus();
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') form.remove(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rel = input.value.trim();
    form.remove();
    if (!rel) return;
    try {
      await window.harness.createEntry(rel, isDir);
      reloadTree();
      if (!isDir) await openFile(rel);
      editorStatus(isDir ? `已创建文件夹 ${rel}` : `已创建文件 ${rel}`);
    } catch (err) {
      editorStatus(err.message);
    }
  });
}

byId('file-new').addEventListener('click', () => promptCreateEntry(false));
byId('dir-new').addEventListener('click', () => promptCreateEntry(true));

byId('wb-tab-files').addEventListener('click', () => {
  byId('wb-tab-files').classList.add('active');
  byId('wb-tab-search').classList.remove('active');
  byId('file-tree').hidden = false;
  byId('search-pane').hidden = true;
});
byId('wb-tab-search').addEventListener('click', () => {
  byId('wb-tab-search').classList.add('active');
  byId('wb-tab-files').classList.remove('active');
  byId('file-tree').hidden = true;
  byId('search-pane').hidden = false;
  byId('text-search-input').focus();
});

let searchTimer = null;
byId('text-search-input').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const query = e.target.value.trim();
  const list = byId('text-search-results');
  if (!query || !directory) { list.replaceChildren(); return; }
  searchTimer = setTimeout(async () => {
    try {
      const hits = await window.harness.searchText(query);
      list.replaceChildren();
      if (!hits.length) { list.textContent = '未找到匹配内容'; return; }
      for (const hit of hits) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-hit';
        const title = document.createElement('strong');
        title.textContent = `${hit.path}:${hit.line}`;
        const code = document.createElement('code');
        code.textContent = hit.preview;
        btn.append(title, code);
        btn.addEventListener('click', () => void openFile(hit.path).then(() => jumpToEditorLine(hit.line)));
        list.append(btn);
      }
    } catch (err) { list.textContent = err.message; }
  }, 220);
});

function clampWorkbenchWidth() {
  const raw = document.documentElement.style.getPropertyValue('--wb-width');
  if (!raw || !raw.endsWith('px')) return;
  const maxW = Math.max(260, window.innerWidth - 380);
  const cur = parseFloat(raw);
  if (Number.isFinite(cur) && cur > maxW) {
    document.documentElement.style.setProperty('--wb-width', maxW + 'px');
  }
}
window.addEventListener('resize', clampWorkbenchWidth);

function toggleWorkbench(force) {
  const open = force ?? workbench.hidden;
  workbench.hidden = !open;
  resizer.hidden = !open;
  document.body.classList.toggle('code-open', open);
  byId('code-toggle').setAttribute('aria-pressed', String(open));
  byId('rail-files').classList.toggle('active', open);
  byId('rail-home').classList.toggle('active', !open);
  if (open) {
    clampWorkbenchWidth();
    reloadTree();
  }
}

byId('code-toggle').addEventListener('click', () => toggleWorkbench());
byId('wb-close').addEventListener('click', () => toggleWorkbench(false));
byId('file-refresh').addEventListener('click', () => { void refreshGitStatus(); reloadTree(); });
byId('file-reload').addEventListener('click', () => { if (activeTab) void openFile(activeTab.path, true); });
byId('file-save').addEventListener('click', saveFile);
byId('file-open-ext').addEventListener('click', () => {
  if (!activeTab) return;
  window.harness.openPath(joinWorkspacePath(activeTab.path)).catch(notice);
});
byId('file-reveal').addEventListener('click', () => {
  if (!activeTab) return;
  window.harness.revealPath(joinWorkspacePath(activeTab.path)).catch(notice);
});
byId('file-attach').addEventListener('click', () => {
  if (!activeTab) return;
  addTextAttachment(activeTab.path, `以下是工作区文件 \`${activeTab.path}\` 的内容：\n\`\`\`\n${editor.value.slice(0, 12000)}\n\`\`\``);
  promptInput.focus();
});
byId('file-preview').addEventListener('click', () => {
  const preview = byId('code-preview');
  if (!preview.hidden) { closeDiff(); return; }
  if (!activeTab) return;
  byId('code-diff').hidden = true;
  byId('file-diff').textContent = '差异';
  byId('editor-surface').hidden = true;
  window.renderMarkdown(preview, editor.value);
  preview.hidden = false;
  byId('file-preview').textContent = '编辑';
});
byId('file-diff').addEventListener('click', async () => {
  const output = byId('code-diff');
  if (!output.hidden) { closeDiff(); return; }
  const currentTab = activeTab;
  if (!currentTab) return;
  try {
    const diff = await window.harness.diffFile(currentTab.path);
    if (currentTab !== activeTab) return;
    byId('code-preview').hidden = true;
    byId('file-preview').textContent = '预览';
    renderDiffView(diff);
    output.hidden = false;
    byId('editor-surface').hidden = true;
    byId('file-diff').textContent = '编辑';
    editorStatus('对比 Git HEAD 与磁盘内容');
  } catch {
    if (currentTab === activeTab) editorStatus('无法读取 Git 差异，请确认 Git 可用且工作区有提交。');
  }
});

editor.addEventListener('input', () => {
  if (activeTab) activeTab.draft = editor.value;
  updateLineNumbers();
  updateFileButtons();
  updateEditorCursor();
});
editor.addEventListener('click', updateEditorCursor);
editor.addEventListener('keyup', updateEditorCursor);
editor.addEventListener('keydown', (event) => {
  if (event.ctrlKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void saveFile();
  } else if (event.key === 'Tab') {
    event.preventDefault();
    editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
    editor.dispatchEvent(new Event('input'));
  }
});

// ============================================================
// Built-in Terminal
// ============================================================
function toggleTerminal(force) {
  const open = force ?? terminalPanel.hidden;
  terminalPanel.hidden = !open;
  byId('terminal-toggle').setAttribute('aria-pressed', String(open));
  byId('terminal-cwd').textContent = directory || '未选择工作区';
  if (open) terminalInput.focus();
}

function appendTerm(text, cls = '') {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  terminalOutput.append(span);
  terminalOutput.scrollTop = terminalOutput.scrollHeight;
}

byId('terminal-toggle').addEventListener('click', () => toggleTerminal());
byId('terminal-close').addEventListener('click', () => toggleTerminal(false));
byId('terminal-clear').addEventListener('click', () => {
  terminalOutput.replaceChildren();
  lastTermRun = null;
  byId('terminal-diagnose').disabled = true;
});
byId('terminal-stop').addEventListener('click', () => window.harness.killCommand().catch(() => {}));
byId('terminal-diagnose').addEventListener('click', () => {
  if (!lastTermRun) return;
  const snippet = `命令：\`${lastTermRun.command}\`\n退出码：${lastTermRun.code}\n输出：\n\`\`\`\n${(lastTermRun.output || '').slice(-4000)}\n\`\`\``;
  addTextAttachment(`终端: ${lastTermRun.command.slice(0, 18)}`, snippet);
  if (!promptInput.value.trim()) promptInput.value = '请帮我分析这条终端输出并给出修复建议：';
  refresh();
  promptInput.focus();
});

byId('terminal-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cmd = terminalInput.value.trim();
  if (!cmd || termRunning) return;
  if (!directory) { appendTerm('请先选择工作区目录。\n', 'term-err'); return; }
  terminalInput.value = '';
  termHistory.unshift(cmd);
  termHistory = termHistory.slice(0, 50);
  termHistoryIdx = -1;
  termRunning = true;
  byId('terminal-stop').hidden = false;
  appendTerm(`❯ ${cmd}\n`, 'term-cmd');
  try {
    const res = await window.harness.runCommand(cmd);
    lastTermRun = { command: cmd, code: res.code, output: (res.stdout + '\n' + res.stderr).trim() };
    byId('terminal-diagnose').disabled = false;
    appendTerm(`\n[退出码 ${res.code}]\n`, res.code === 0 ? '' : 'term-err');
    void refreshGitStatus();
  } catch (err) {
    appendTerm(err.message + '\n', 'term-err');
  } finally {
    termRunning = false;
    byId('terminal-stop').hidden = true;
  }
});

terminalInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp' && termHistory.length) {
    e.preventDefault();
    termHistoryIdx = Math.min(termHistory.length - 1, termHistoryIdx + 1);
    terminalInput.value = termHistory[termHistoryIdx];
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    termHistoryIdx = Math.max(-1, termHistoryIdx - 1);
    terminalInput.value = termHistoryIdx >= 0 ? termHistory[termHistoryIdx] : '';
  }
});

window.harness.subscribeTerminal((payload) => {
  if (payload.type === 'data') {
    appendTerm(payload.text, payload.stream === 'stderr' ? 'term-err' : '');
  }
});

// ============================================================
// Composer Attachments (Files & Images), Slash Skills & @Mentions
// ============================================================
function renderAttachments() {
  attachmentsEl.replaceChildren();
  attachmentsEl.hidden = !attachments.length;
  for (const att of attachments) {
    const chip = document.createElement('span');
    chip.className = 'attachment-chip';
    if (att.type === 'image' && att.previewUrl) {
      const img = document.createElement('img');
      img.src = att.previewUrl;
      img.alt = att.label;
      chip.append(img);
    }
    chip.append(document.createTextNode(att.label));
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      const idx = attachments.indexOf(att);
      if (idx >= 0) attachments.splice(idx, 1);
      renderAttachments();
      refresh();
    });
    chip.append(rm);
    attachmentsEl.append(chip);
  }
  refresh();
}

function addTextAttachment(label, content) {
  attachments.push({ id: crypto.randomUUID(), type: 'text', label, content });
  renderAttachments();
}

async function addImageFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  if (file.size > 15 * 1024 * 1024) { notice('单张图片请小于 15 MB。'); return; }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
  const base64 = dataUrl.split(',')[1] ?? '';
  attachments.push({
    id: crypto.randomUUID(),
    type: 'image',
    label: file.name || '粘贴图片',
    mimeType: file.type,
    data: base64,
    previewUrl: dataUrl
  });
  renderAttachments();
}

byId('image-upload').addEventListener('change', async (e) => {
  for (const f of e.target.files ?? []) {
    await addImageFile(f).catch(notice);
  }
  e.target.value = '';
});

promptInput.addEventListener('paste', (e) => {
  const items = [...(e.clipboardData?.items ?? [])];
  const imageItem = items.find((it) => it.type.startsWith('image/'));
  if (imageItem) {
    e.preventDefault();
    const f = imageItem.getAsFile();
    if (f) void addImageFile(f).catch(notice);
  }
});

function closePopup() {
  popupMode = null;
  popupItems = [];
  composerPopup.hidden = true;
  composerPopup.replaceChildren();
}

const LOCAL_COMMANDS = Object.freeze([
  { name: 'code', description: '打开或关闭代码工作台', action: 'code' },
  { name: 'terminal', description: '打开或关闭集成终端', action: 'terminal' },
  { name: 'eco', description: '打开社区生态与内核中心', action: 'eco' },
  { name: 'clear', description: '开始一个全新会话', action: 'clear' }
]);

function detectSlashCommand(rawText) {
  const m = String(rawText || '').match(/^\s*\/([a-zA-Z0-9_-]+)(?:(\s+)([\s\S]*))?$/);
  if (!m) return null;
  const name = m[1];
  const lower = name.toLowerCase();
  const hasSpace = Boolean(m[2]);
  const rest = m[3] || '';
  const native = acpCommands.find((c) => String(c.name || '').toLowerCase() === lower);
  if (native) {
    return { kind: 'native', name: native.name, description: native.description || 'Antigravity 原生指令', hasSpace, rest };
  }
  const local = LOCAL_COMMANDS.find((c) => c.name === lower);
  if (local) {
    return { kind: 'local', name: local.name, description: local.description, action: local.action, hasSpace, rest };
  }
  if (hasSpace) {
    return { kind: 'unknown', name, description: '未在官方原生指令列表中（将按普通文本发送）', hasSpace, rest };
  }
  return null;
}

function updateActiveCommandUI() {
  const bar = byId('active-cmd-bar');
  const composer = byId('composer');
  if (!bar || !composer) return;
  const cmd = detectSlashCommand(promptInput.value);
  if (!cmd) {
    bar.hidden = true;
    bar.className = 'active-cmd-bar';
    bar.replaceChildren();
    composer.classList.remove('has-active-cmd');
    return;
  }
  composer.classList.toggle('has-active-cmd', cmd.kind === 'native' || cmd.kind === 'local');
  bar.hidden = false;
  bar.className = 'active-cmd-bar ' + cmd.kind;
  bar.replaceChildren();

  const pill = document.createElement('span');
  pill.className = 'cmd-chip-name';
  pill.textContent = '/' + cmd.name;

  const status = document.createElement('span');
  status.className = 'cmd-chip-status';
  status.textContent = cmd.kind === 'native'
    ? '原生指令已生效'
    : cmd.kind === 'local'
      ? '本地快捷指令'
      : '未识别指令';

  const desc = document.createElement('span');
  desc.className = 'cmd-chip-desc';
  desc.textContent = cmd.description;
  desc.title = cmd.description;

  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'cmd-chip-clear';
  clear.title = '移除指令前缀（保留后续正文）';
  clear.textContent = '×';
  clear.addEventListener('click', () => {
    promptInput.value = promptInput.value.replace(/^\s*\/[a-zA-Z0-9_-]+\s*/, '');
    autoGrowPrompt();
    refresh();
    promptInput.focus();
  });

  bar.append(pill, status, desc, clear);
}

function renderPopup() {
  composerPopup.replaceChildren();
  if (!popupItems.length) { closePopup(); return; }
  composerPopup.hidden = false;
  popupItems.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'popup-item' + (idx === popupIndex ? ' active' : '');
    const strong = document.createElement('strong');
    strong.textContent = item.title;
    const span = document.createElement('span');
    span.textContent = item.subtitle || '';
    btn.append(strong, span);
    if (item.nativeCmd || item.action) {
      const tag = document.createElement('em');
      tag.className = 'popup-tag' + (item.action ? ' local' : '');
      tag.textContent = item.action ? '本地快捷' : '原生指令';
      btn.append(tag);
    }
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); void applyPopupItem(item); });
    composerPopup.append(btn);
  });
}

function runLocalCommandAction(action) {
  if (action === 'clear') { void openThread(null); return true; }
  if (action === 'code') { toggleWorkbench(); return true; }
  if (action === 'terminal') { toggleTerminal(); return true; }
  if (action === 'eco') { openEcoDialog('mcp'); return true; }
  return false;
}

async function applyPopupItem(item) {
  if (popupMode === 'command' || popupMode === 'skill') {
    const val = promptInput.value;
    const pos = promptInput.selectionStart ?? val.length;
    const after = val.slice(pos);
    if (item.action) {
      closePopup();
      if (item.action === 'clear') {
        promptInput.value = '';
      } else {
        promptInput.value = after.replace(/^\s*/, '');
      }
      autoGrowPrompt();
      refresh();
      runLocalCommandAction(item.action);
      return;
    }
    if (item.nativeCmd) {
      const rest = after.replace(/^\s*/, '');
      const prefix = '/' + item.nativeCmd + ' ';
      promptInput.value = prefix + rest;
      closePopup();
      autoGrowPrompt();
      refresh();
      promptInput.focus();
      promptInput.setSelectionRange(prefix.length, prefix.length);
    } else {
      const rest = after.trimStart();
      const inserted = item.prompt + (rest ? '\n' + rest : '\n');
      promptInput.value = inserted;
      closePopup();
      autoGrowPrompt();
      refresh();
      promptInput.focus();
    }
  } else if (popupMode === 'file') {
    const val = promptInput.value;
    const pos = promptInput.selectionStart;
    const before = val.slice(0, pos).replace(/@[^\s@]*$/, '');
    const after = val.slice(pos);
    promptInput.value = before + after;
    closePopup();
    try {
      const res = await window.harness.readFile(item.path);
      addTextAttachment(item.path, `以下是工作区文件 \`${item.path}\` 的内容：\n\`\`\`\n${res.text.slice(0, 12000)}\n\`\`\``);
    } catch {
      addTextAttachment(item.path, `参考工作区文件路径：\`${item.path}\``);
    }
    promptInput.focus();
  }
}

async function updateComposerPopup() {
  const val = promptInput.value;
  const pos = promptInput.selectionStart;
  const before = val.slice(0, pos);

  if (before.startsWith('/') && !before.includes('\n') && !before.includes(' ')) {
    const q = before.slice(1).toLowerCase();
    const nativeItems = acpCommands.map((c) => ({
      title: '/' + c.name,
      subtitle: c.description || 'Antigravity 原生指令',
      nativeCmd: c.name
    }));
    const localBuiltins = LOCAL_COMMANDS.map((c) => ({
      title: '/' + c.name,
      subtitle: c.description,
      action: c.action
    }));
    popupMode = 'command';
    popupItems = [...nativeItems, ...localBuiltins].filter((item) =>
      item.title.slice(1).toLowerCase().includes(q) || (item.subtitle || '').toLowerCase().includes(q)
    ).slice(0, 14);
    popupIndex = 0;
    renderPopup();
    return;
  }

  const mention = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (mention && directory) {
    const q = mention[1];
    try {
      const files = await window.harness.searchFiles(q);
      popupMode = 'file';
      popupItems = files.slice(0, 12).map((p) => ({ title: '@' + p.split('/').at(-1), subtitle: p, path: p }));
      popupIndex = 0;
      renderPopup();
      return;
    } catch {}
  }
  closePopup();
}

// Add Context (+) Menu
const addCtxMenu = byId('add-context-menu');
const permModeMenu = byId('perm-mode-menu');
const sessionMenuEl = byId('session-menu');

byId('add-context-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  permModeMenu.hidden = true;
  addCtxMenu.hidden = !addCtxMenu.hidden;
});

addCtxMenu.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-ctx]');
  if (!btn) return;
  addCtxMenu.hidden = true;
  const kind = btn.dataset.ctx;
  if (kind === 'files') {
    try {
      const picked = await window.harness.pickContextFiles();
      for (const item of picked ?? []) {
        attachments.push({ id: crypto.randomUUID(), ...item });
      }
      renderAttachments();
      promptInput.focus();
    } catch (err) { notice(err); }
  } else if (kind === 'folder') {
    try {
      const item = await window.harness.pickContextFolder();
      if (item) {
        attachments.push({ id: crypto.randomUUID(), ...item });
        renderAttachments();
        promptInput.focus();
      }
    } catch (err) { notice(err); }
  } else if (kind === 'mentions') {
    if (!directory) { notice('请先选择项目目录。'); return; }
    const spacer = promptInput.value && !promptInput.value.endsWith(' ') ? ' ' : '';
    promptInput.value += spacer + '@';
    promptInput.focus();
    void updateComposerPopup();
  } else if (kind === 'actions') {
    const skills = (ecosystem.skills || []).filter((s) => s.enabled !== false);
    popupMode = 'skill';
    popupItems = skills.map((s) => ({ title: s.title, subtitle: s.description || s.prompt, prompt: s.prompt }));
    popupIndex = 0;
    renderPopup();
    promptInput.focus();
  } else if (kind === 'browser') {
    promptInput.value = '/browser ' + promptInput.value;
    refresh();
    promptInput.focus();
  } else if (kind === 'mcp') {
    openEcoDialog('mcp');
  }
});

// Permission Mode Shield Button
function updatePermModeUI() {
  const btn = byId('perm-mode-btn');
  const label = byId('perm-mode-label');
  const isTurbo = Boolean(ecosystem.cli?.skipPermissions);
  btn.classList.toggle('turbo', isTurbo);
  if (isTurbo) {
    label.textContent = 'Turbo';
    return;
  }
  const names = { default: 'Default', 'accept-edits': 'Accept edits', auto: 'Auto', plan: 'Plan' };
  const val = currentModeConfig?.currentValue || 'default';
  label.textContent = names[val] || val;
}

byId('perm-mode-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  addCtxMenu.hidden = true;
  permModeMenu.hidden = !permModeMenu.hidden;
});

permModeMenu.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-mode]');
  if (!btn) return;
  permModeMenu.hidden = true;
  const target = btn.dataset.mode;
  try {
    if (target === 'turbo') {
      ecosystem = await window.harness.saveCli({ ...ecosystem.cli, skipPermissions: true });
      updatePermModeUI();
      if (connected) await connect('auto');
      return;
    }
    if (ecosystem.cli?.skipPermissions) {
      ecosystem = await window.harness.saveCli({ ...ecosystem.cli, skipPermissions: false });
      if (connected) await connect('auto');
    }
    if (connected && currentModeConfig) {
      changing = true;
      refresh();
      try {
        await window.harness.configure(currentModeConfig.id, target);
      } finally {
        changing = false;
        refresh();
      }
    }
    updatePermModeUI();
  } catch (err) { notice(err); }
});

// Far-Left Activity Rail + Automations Dialog
byId('rail-home').addEventListener('click', () => {
  if (document.body.classList.contains('sidebar-collapsed')) toggleSidebar(false);
  if (!workbench.hidden) toggleWorkbench(false);
  byId('rail-home').classList.add('active');
});
byId('rail-files').addEventListener('click', () => toggleWorkbench());
byId('rail-auto').addEventListener('click', () => byId('auto-dialog').showModal());
byId('auto-close').addEventListener('click', () => byId('auto-dialog').close());
for (const btn of document.querySelectorAll('[data-slash]')) {
  btn.addEventListener('click', () => {
    byId('auto-dialog').close();
    promptInput.value = btn.dataset.slash + promptInput.value;
    refresh();
    promptInput.focus();
  });
}
byId('rail-mcp').addEventListener('click', () => openEcoDialog('mcp'));
byId('rail-git').addEventListener('click', () => toggleWorkbench());
byId('rail-term').addEventListener('click', () => toggleTerminal());
byId('rail-theme').addEventListener('click', () => { syncAppearanceInputs(); byId('settings').showModal(); });
byId('rail-eco').addEventListener('click', () => openEcoDialog('discover'));
byId('git-changes-bar').addEventListener('click', () => toggleWorkbench(true));

// Live Cloud Quota (official `agy -p "/usage" --output-format json`, 0 token cost) + Context Usage
const QUOTA_CACHE_KEY = 'hachimi-cloud-quota-v1';
let cloudQuota = { synced: false, groups: [], summary: {}, updatedAt: 0, error: '' };
let quotaLoading = false;
let lastCtxUsage = { used: 0, size: 1048576 };

function fmtTok(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return Math.round(n / 1000) + 'k';
  return String(n || 0);
}

function fmtResetCountdown(isoTime) {
  if (!isoTime) return '';
  const ms = Date.parse(isoTime);
  if (!Number.isFinite(ms) || ms <= Date.UTC(1971, 0, 1)) return '';
  const diffMs = ms - Date.now();
  if (diffMs <= 0) return '即将重置';
  const totalMins = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return hours > 0 ? `${days}天${hours}小时后重置` : `${days}天后重置`;
  if (hours > 0) return mins > 0 ? `${hours}小时${mins}分后重置` : `${hours}小时后重置`;
  return `${Math.max(1, mins)}分钟后重置`;
}

function quotaLevelClass(pct) {
  if (pct < 20) return 'level-low';
  if (pct < 50) return 'level-mid';
  return 'level-high';
}

function fmtSyncClock(ts) {
  if (!ts) return '等待同步';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `同步于 ${hh}:${mm}:${ss}`;
}

function applyQuotaMeter(pctElId, barElId, wrapElId, bucket) {
  const pctEl = byId(pctElId);
  const barEl = byId(barElId);
  const wrapEl = byId(wrapElId);
  if (!bucket || typeof bucket.percent !== 'number') {
    pctEl.textContent = quotaLoading ? '查询中…' : '--%';
    barEl.style.width = '0%';
    barEl.className = '';
    if (wrapEl) wrapEl.title = '';
    return;
  }
  const pct = Math.max(0, Math.min(100, Math.round(bucket.percent)));
  const reset = fmtResetCountdown(bucket.resetTime) || bucket.resetText || '';
  pctEl.textContent = `${pct}%`;
  barEl.style.width = `${pct > 0 ? Math.max(3, pct) : 0}%`;
  barEl.className = quotaLevelClass(pct);
  if (wrapEl) wrapEl.title = reset ? `剩余 ${pct}% · ${reset}` : `剩余 ${pct}%`;
}

async function refreshUsageStats(force = false) {
  if (isSmokeMode) return cloudQuota;
  quotaLoading = true;
  byId('quota-refresh')?.classList.add('spinning');
  updateQuotaCard();
  try {
    const res = await window.harness.usageStats(force);
    if (res && typeof res === 'object') {
      cloudQuota = res;
      if (res.synced && !isLiveMode) {
        try { localStorage.setItem(QUOTA_CACHE_KEY, JSON.stringify(res)); } catch {}
      }
    }
  } catch (err) {
    cloudQuota = { ...cloudQuota, error: err?.message || '查询失败' };
  } finally {
    quotaLoading = false;
    byId('quota-refresh')?.classList.remove('spinning');
    updateQuotaCard();
  }
  return cloudQuota;
}

byId('quota-refresh').addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  void refreshUsageStats(true);
});

function updateQuotaCard(ctxUsed = null, ctxSize = null) {
  if (typeof ctxUsed === 'number' && typeof ctxSize === 'number' && ctxSize > 0) {
    lastCtxUsage = { used: ctxUsed, size: ctxSize };
  }

  const badge = byId('quota-sync-badge');
  if (quotaLoading) badge.textContent = '同步中…';
  else if (cloudQuota.stale) badge.textContent = '缓存';
  else if (cloudQuota.synced) badge.textContent = '';
  else if (cloudQuota.error) badge.textContent = '未同步';
  else badge.textContent = '';

  const summary = cloudQuota.summary || {};
  applyQuotaMeter('quota-g5h-pct', 'quota-g5h-bar', 'quota-g5h-wrap', summary.gemini5h);
  applyQuotaMeter('quota-gwk-pct', 'quota-gwk-bar', 'quota-gwk-wrap', summary.geminiWeekly);

  const ctxPct = lastCtxUsage.size > 0 ? Math.min(100, Math.round((lastCtxUsage.used / lastCtxUsage.size) * 100)) : 0;
  byId('quota-ctx-mini').textContent = `${ctxPct}% · ${fmtTok(lastCtxUsage.used)}/${fmtTok(lastCtxUsage.size)}`;
  byId('quota-ctx-text').textContent = `${fmtTok(lastCtxUsage.used)} / ${fmtTok(lastCtxUsage.size)} (${ctxPct}%)`;
  byId('quota-ctx-bar').style.width = `${lastCtxUsage.used > 0 ? Math.max(2, ctxPct) : 0}%`;
  byId('quota-tier-text').textContent = connMeta.tier || 'Antigravity';
  byId('quota-updated-text').textContent = quotaLoading
    ? '正在查询官方额度…'
    : cloudQuota.synced
      ? fmtSyncClock(cloudQuota.updatedAt)
      : (cloudQuota.error ? '查询失败，点刷新重试' : '等待同步');
  byId('quota-updated-text').title = cloudQuota.error || '';

  const groupsEl = byId('quota-groups');
  groupsEl.replaceChildren();
  const groups = Array.isArray(cloudQuota.groups) ? cloudQuota.groups : [];
  if (!groups.length) {
    const empty = document.createElement('div');
    empty.className = 'quota-bucket-sub';
    empty.textContent = quotaLoading
      ? '正在通过官方 agy /usage 查询云端额度…'
      : (cloudQuota.error ? `暂未获取到云端额度：${cloudQuota.error.slice(0, 80)}` : '点击右上角 ↻ 即可同步官方云端额度');
    groupsEl.append(empty);
  } else {
    for (const group of groups) {
      const box = document.createElement('div');
      box.className = 'quota-group';
      const title = document.createElement('div');
      title.className = 'quota-group-title';
      title.textContent = group.name;
      box.append(title);
      // Display 5h first, then weekly for immediate readability
      const ordered = [...(group.buckets || [])].sort((a, b) => (a.window === '5h' ? -1 : b.window === '5h' ? 1 : 0));
      for (const b of ordered) {
        const item = document.createElement('div');
        item.className = 'quota-bucket';
        const row = document.createElement('div');
        row.className = 'quota-row';
        const label = document.createElement('span');
        label.textContent = b.window === '5h' ? '5h 额度' : b.window === 'weekly' ? '周额度' : (b.name || b.window);
        const val = document.createElement('strong');
        const pct = Math.max(0, Math.min(100, Math.round(b.percent ?? 0)));
        val.textContent = `${pct}% 剩余`;
        row.append(label, val);
        const bar = document.createElement('div');
        bar.className = 'quota-bar';
        const fill = document.createElement('i');
        fill.style.width = `${pct > 0 ? Math.max(3, pct) : 0}%`;
        fill.className = quotaLevelClass(pct);
        bar.append(fill);
        item.append(row, bar);
        const reset = fmtResetCountdown(b.resetTime) || b.resetText || '';
        if (reset) {
          const sub = document.createElement('div');
          sub.className = 'quota-bucket-sub';
          sub.textContent = reset;
          item.append(sub);
        }
        box.append(item);
      }
      groupsEl.append(box);
    }
  }
}

setInterval(() => {
  if (cloudQuota.synced && !quotaLoading) updateQuotaCard();
}, 60000);
updateQuotaCard();

// ============================================================
// Command Palette (Ctrl+K)
// ============================================================
async function buildPaletteItems(query) {
  const q = query.trim().toLowerCase();
  const base = [
    { title: '新建会话', sub: '快捷键 Ctrl+N · 开启新的 Antigravity 对话', run: () => openThread(null) },
    { title: '同步官方云端额度 (/usage)', sub: '立即查询 5h / 周剩余额度（零 Token 消耗）', run: () => refreshUsageStats(true) },
    { title: connected ? '重新连接 Antigravity' : '连接 Antigravity', sub: '建立或刷新 ACP 连接', run: () => connectOrChoose() },
    { title: '终端登录 Antigravity (agy acp --login)', sub: '打开系统终端登录自己的 Google 账号', run: () => window.harness.cliLogin().catch(notice) },
    { title: '切换代码工作台', sub: '文件树、多标签编辑器与彩色 Git Diff', run: () => toggleWorkbench() },
    { title: '切换集成终端', sub: '快捷键 Ctrl+`', run: () => toggleTerminal() },
    { title: '打开社区发现（GitHub 仓库直装 / 社区源）', sub: '零服务器去中心化社区扩展市场', run: () => openEcoDialog('discover') },
    { title: '打开社区生态与内核中心', sub: '管理 MCP 服务器、快捷动作与角色包', run: () => openEcoDialog('mcp') },
    { title: '打开虹彩外观与角色设置', sub: '调整流动虹彩光带、透明度与立绘', run: () => { syncAppearanceInputs(); byId('settings').showModal(); } },
    { title: '查看快捷键一览', sub: '快捷键 Ctrl+/', run: () => byId('shortcuts-dialog').showModal() },
    { title: '主题预设：流光虹彩', sub: '经典全彩流动极光玻璃', run: () => applyPreset('aurora') },
    { title: '主题预设：赛博霓虹', sub: '青蓝电光极光', run: () => applyPreset('cyber') },
    { title: '主题预设：樱色棱镜', sub: '粉紫梦幻极光', run: () => applyPreset('sakura') },
    { title: '主题预设：静谧黑曜', sub: '低饱和度深色专注模式', run: () => applyPreset('obsidian') }
  ];
  const remoteEntries = remoteSessions.slice(0, 12).map((rs) => ({
    title: '会话：' + (getMeta(rs.sessionId).title || rs.title),
    sub: rs.directory || 'Antigravity 会话',
    run: () => openRemoteSession({ id: rs.sessionId, session: rs.sessionId, title: rs.title, directory: rs.directory, remote: true })
  }));
  const sessionEntries = threads.slice(0, 8).map((t) => ({
    title: '会话：' + (getMeta(t.id).title || t.title),
    sub: t.directory || '本地会话',
    run: () => openThread(t)
  }));
  let fileEntries = [];
  if (directory && q) {
    try {
      const files = await window.harness.searchFiles(q);
      fileEntries = files.slice(0, 8).map((p) => ({
        title: '打开文件：' + p,
        sub: '代码工作台',
        run: () => { toggleWorkbench(true); void openFile(p); }
      }));
    } catch {}
  }
  const all = [...base, ...fileEntries, ...remoteEntries, ...sessionEntries];
  return q ? all.filter((it) => (it.title + ' ' + it.sub).toLowerCase().includes(q)) : all.slice(0, 16);
}

function renderPalette() {
  const list = byId('palette-list');
  list.replaceChildren();
  paletteItems.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-item' + (idx === paletteIndex ? ' active' : '');
    const strong = document.createElement('strong');
    strong.textContent = item.title;
    const span = document.createElement('span');
    span.textContent = item.sub;
    btn.append(strong, span);
    btn.addEventListener('click', () => {
      byId('cmd-palette').close();
      void item.run();
    });
    list.append(btn);
  });
}

async function openPalette() {
  const dialog = byId('cmd-palette');
  const input = byId('palette-input');
  input.value = '';
  paletteItems = await buildPaletteItems('');
  paletteIndex = 0;
  renderPalette();
  dialog.showModal();
  input.focus();
}

byId('cmd-trigger').addEventListener('click', () => void openPalette());
byId('palette-input').addEventListener('input', async (e) => {
  paletteItems = await buildPaletteItems(e.target.value);
  paletteIndex = 0;
  renderPalette();
});
byId('palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' && paletteItems.length) {
    e.preventDefault();
    paletteIndex = (paletteIndex + 1) % paletteItems.length;
    renderPalette();
  } else if (e.key === 'ArrowUp' && paletteItems.length) {
    e.preventDefault();
    paletteIndex = (paletteIndex - 1 + paletteItems.length) % paletteItems.length;
    renderPalette();
  } else if (e.key === 'Enter' && paletteItems[paletteIndex]) {
    e.preventDefault();
    byId('cmd-palette').close();
    void paletteItems[paletteIndex].run();
  }
});

// ============================================================
// Ecosystem Center (MCP, Skills, Character Packs, CLI Kernel)
// ============================================================
function updateMcpBadge() {
  const enabledCount = (ecosystem.mcpServers || []).filter((m) => m.enabled).length;
  const badge = byId('mcp-badge');
  if (!badge) return;
  badge.textContent = String(enabledCount);
  badge.hidden = enabledCount === 0;
}

function renderCharacterPackSelect() {
  const select = byId('character-pack');
  select.replaceChildren(new Option('内置默认角色', 'builtin'));
  for (const pack of ecosystem.characterPacks || []) {
    select.append(new Option(`${pack.name} (${pack.author})`, pack.id));
  }
  select.value = appearance['character-pack'] || 'builtin';
}

function renderEcoPanels() {
  updateMcpBadge();
  renderCharacterPackSelect();

  const mcpList = byId('mcp-list');
  mcpList.replaceChildren();
  if (!ecosystem.mcpServers.length) {
    const p = document.createElement('p');
    p.className = 'eco-hint';
    p.textContent = '尚未配置 MCP 服务器。添加或导入社区 MCP JSON 即可自由扩展 Antigravity 工具链。';
    mcpList.append(p);
  } else {
    for (const srv of ecosystem.mcpServers) {
      const card = document.createElement('div');
      card.className = 'eco-card';
      const main = document.createElement('div');
      main.className = 'eco-card-main';
      const title = document.createElement('strong');
      title.textContent = `${srv.name} (${srv.transport})`;
      const detail = document.createElement('small');
      detail.textContent = srv.transport === 'stdio' ? `${srv.command} ${(srv.args || []).join(' ')}`.trim() : srv.url;
      main.append(title, detail);
      const acts = document.createElement('div');
      acts.className = 'eco-card-actions';
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = srv.enabled;
      toggle.addEventListener('change', async () => {
        srv.enabled = toggle.checked;
        ecosystem = await window.harness.saveMcp(ecosystem.mcpServers);
        renderEcoPanels();
        setEcoStatus('已更新 MCP 配置，重连会话后生效。');
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'quiet icon-sm danger';
      del.textContent = '删除';
      del.addEventListener('click', async () => {
        ecosystem = await window.harness.saveMcp(ecosystem.mcpServers.filter((x) => x.id !== srv.id));
        renderEcoPanels();
        setEcoStatus('已移除 MCP 服务器。');
      });
      acts.append(toggle, del);
      card.append(main, acts);
      mcpList.append(card);
    }
  }

  const skillList = byId('skill-list');
  skillList.replaceChildren();
  for (const sk of ecosystem.skills || []) {
    const card = document.createElement('div');
    card.className = 'eco-card';
    const main = document.createElement('div');
    main.className = 'eco-card-main';
    const title = document.createElement('strong');
    title.textContent = sk.title || sk.command.replace(/^\//, '');
    const detail = document.createElement('small');
    detail.textContent = sk.description || sk.prompt;
    main.append(title, detail);
    const acts = document.createElement('div');
    acts.className = 'eco-card-actions';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = sk.enabled !== false;
    toggle.addEventListener('change', async () => {
      sk.enabled = toggle.checked;
      ecosystem = await window.harness.saveSkills(ecosystem.skills);
      setEcoStatus('已更新技能开关。');
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'quiet icon-sm danger';
    del.textContent = '删除';
    del.addEventListener('click', async () => {
      ecosystem = await window.harness.saveSkills(ecosystem.skills.filter((x) => x.id !== sk.id));
      renderEcoPanels();
      setEcoStatus('已删除技能。');
    });
    acts.append(toggle, del);
    card.append(main, acts);
    skillList.append(card);
  }

  const packList = byId('pack-list');
  packList.replaceChildren();
  if (!ecosystem.characterPacks.length) {
    const p = document.createElement('p');
    p.className = 'eco-hint';
    p.textContent = '暂未导入社区角色包。你可以从社区下载或自制包含 pack.json 的角色文件夹并一键导入。';
    packList.append(p);
  } else {
    for (const pack of ecosystem.characterPacks) {
      const card = document.createElement('div');
      card.className = 'eco-card';
      const main = document.createElement('div');
      main.className = 'eco-card-main';
      const title = document.createElement('strong');
      title.textContent = pack.name;
      const detail = document.createElement('small');
      detail.textContent = `作者：${pack.author} · 许可：${pack.license} · 表情数：${Object.keys(pack.poses || {}).length}`;
      main.append(title, detail);
      const acts = document.createElement('div');
      acts.className = 'eco-card-actions';
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'quiet icon-sm';
      useBtn.textContent = appearance['character-pack'] === pack.id ? '使用中' : '启用';
      useBtn.addEventListener('click', () => {
        appearance['character-pack'] = pack.id;
        saveAppearance();
        renderEcoPanels();
        setEcoStatus(`已切换角色包：${pack.name}`);
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'quiet icon-sm danger';
      delBtn.textContent = '移除';
      delBtn.addEventListener('click', async () => {
        ecosystem = await window.harness.removeCharacterPack(pack.id);
        if (appearance['character-pack'] === pack.id) {
          appearance['character-pack'] = 'builtin';
          saveAppearance();
        }
        renderEcoPanels();
        setEcoStatus('已移除角色包。');
      });
      acts.append(useBtn, delBtn);
      card.append(main, acts);
      packList.append(card);
    }
  }

  byId('cli-auto-connect').checked = ecosystem.cli?.autoConnect !== false;
  byId('cli-skip-perms').checked = Boolean(ecosystem.cli?.skipPermissions);
  byId('cli-proxy').value = ecosystem.cli?.proxy || 'auto';
  byId('cli-system-prompt').value = ecosystem.cli?.systemPrompt || '';
  byId('cli-path').value = ecosystem.cli?.customPath || '';
  byId('cli-args').value = (ecosystem.cli?.extraArgs || []).join(' ');
}

async function checkCliStatus() {
  const el = byId('cli-status-text');
  const heroText = byId('hero-status-text');
  el.textContent = '正在检测本机 agy CLI…';
  try {
    const status = await window.harness.cliStatus();
    const proxyNote = status.proxyUrl ? ` · 代理 ${status.proxyUrl}` : ' · 直连';
    if (status.installed) {
      el.textContent = `已就绪 · v${status.version}${proxyNote} (${status.path})`;
      if (!connected) {
        heroText.textContent = directory
          ? `检测到本机 Antigravity CLI v${status.version}${proxyNote} · 点击「立即连接」开始对话`
          : `检测到本机 Antigravity CLI v${status.version}${proxyNote} · 请先选择项目目录并连接`;
      }
    } else {
      el.textContent = (status.error || '未检测到 agy CLI。') + proxyNote;
      if (!connected) heroText.textContent = `未检测到本机 agy CLI${proxyNote}，可在「生态与内核」一键安装。`;
    }
  } catch (err) {
    el.textContent = err.message;
  }
}

function updateHeroStatusBar() {
  const heroText = byId('hero-status-text');
  const connectBtn = byId('hero-connect-btn');
  if (connected) {
    const tierPart = connMeta.tier ? ` · ${connMeta.tier}` : '';
    const verPart = connMeta.version ? ` v${connMeta.version}` : '';
    const mcpPart = connMeta.mcpCount ? ` · ${connMeta.mcpCount} MCP` : '';
    heroText.textContent = `已连接 ${connMeta.agent}${verPart}${tierPart}${mcpPart}`;
    connectBtn.textContent = '已就绪';
    connectBtn.disabled = true;
  } else {
    connectBtn.textContent = directory ? '立即连接' : '选择目录并连接';
    connectBtn.disabled = changing || busy;
  }
}

function openEcoDialog(tabName = 'discover') {
  connPopover.hidden = true;
  setEcoStatus('');
  renderEcoPanels();
  for (const t of document.querySelectorAll('.eco-tab')) t.classList.toggle('active', t.dataset.tab === tabName);
  for (const p of document.querySelectorAll('.eco-panel')) p.hidden = p.dataset.panel !== tabName;
  if (tabName === 'kernel') void checkCliStatus();
  if (tabName === 'discover') void loadDiscoverCatalog();
  byId('eco-dialog').showModal();
}

byId('eco-close').addEventListener('click', () => byId('eco-dialog').close());
for (const tab of document.querySelectorAll('.eco-tab')) {
  tab.addEventListener('click', () => {
    const name = tab.dataset.tab;
    for (const t of document.querySelectorAll('.eco-tab')) t.classList.toggle('active', t.dataset.tab === name);
    for (const p of document.querySelectorAll('.eco-panel')) p.hidden = p.dataset.panel !== name;
    if (name === 'kernel') void checkCliStatus();
    if (name === 'discover') void loadDiscoverCatalog();
  });
}

function applyInstalledTheme(themeObj) {
  if (!themeObj || typeof themeObj !== 'object') return;
  for (const key of themeKeys) {
    if (!Object.hasOwn(themeObj, key)) continue;
    const val = themeObj[key];
    const input = byId(key);
    if (input.type === 'checkbox' ? typeof val === 'boolean' : Number.isInteger(val) && val >= Number(input.min) && val <= Number(input.max)) {
      appearance[key] = val;
    }
  }
  syncAppearanceInputs();
  saveAppearance();
}

function renderDiscoverGrid() {
  const grid = byId('discover-grid');
  grid.replaceChildren();
  const q = byId('discover-search').value.trim().toLowerCase();
  const items = discoverCatalog.filter((pkg) => {
    if (discoverFilter !== 'all' && pkg.type !== discoverFilter) return false;
    return !q || (pkg.name + ' ' + pkg.description + ' ' + pkg.author).toLowerCase().includes(q);
  });
  if (!items.length) {
    const p = document.createElement('p');
    p.className = 'eco-hint';
    p.textContent = '没有匹配的社区扩展包。你可以在上方直接输入 owner/repo 拉取任意 GitHub 仓库。';
    grid.append(p);
    return;
  }
  const typeLabels = { mcp: 'MCP', theme: '主题', actions: '动作', character: '角色包', bundle: '组合包' };
  for (const pkg of items) {
    const card = document.createElement('article');
    card.className = 'discover-card';
    const head = document.createElement('div');
    head.className = 'discover-head';
    const title = document.createElement('strong');
    title.textContent = pkg.name;
    const tag = document.createElement('span');
    tag.className = 'pkg-tag';
    tag.textContent = typeLabels[pkg.type] || pkg.type;
    head.append(title, tag);

    const desc = document.createElement('p');
    desc.textContent = pkg.description || '社区开源扩展包';

    const foot = document.createElement('div');
    foot.className = 'discover-foot';
    const meta = document.createElement('span');
    meta.textContent = `${pkg.author} · ${pkg.sourceName || '社区源'}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quiet icon-sm';
    btn.textContent = '安装';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = '安装中…';
      try {
        const res = await window.harness.communityInstall(pkg);
        if (res.ecosystem) ecosystem = res.ecosystem;
        if (res.theme) applyInstalledTheme(res.theme);
        renderEcoPanels();
        btn.textContent = '已安装';
        setEcoStatus(`已安装「${res.name}」：${res.installed.join('、')}`);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = '安装';
        setEcoStatus(err.message, true);
      }
    });
    foot.append(meta, btn);
    card.append(head, desc, foot);
    grid.append(card);
  }
}

function renderRegistryList() {
  const list = byId('registry-list');
  list.replaceChildren();
  const regs = ecosystem.registries || [];
  if (!regs.length) {
    const p = document.createElement('p');
    p.className = 'eco-hint';
    p.textContent = '当前仅显示内置精选目录。添加任意 GitHub/Gitee 社区索引源（registry.json）即可零服务器自动聚合社区投稿。';
    list.append(p);
    return;
  }
  for (const url of regs) {
    const card = document.createElement('div');
    card.className = 'eco-card';
    const main = document.createElement('div');
    main.className = 'eco-card-main';
    const title = document.createElement('strong');
    title.textContent = url;
    main.append(title);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'quiet icon-sm danger';
    del.textContent = '移除';
    del.addEventListener('click', async () => {
      ecosystem = await window.harness.saveRegistries(regs.filter((u) => u !== url));
      renderRegistryList();
      void loadDiscoverCatalog();
      setEcoStatus('已移除社区源。');
    });
    card.append(main, del);
    list.append(card);
  }
}

async function loadDiscoverCatalog() {
  renderRegistryList();
  try {
    const res = await window.harness.communityCatalog();
    discoverCatalog = res?.items ?? [];
    renderDiscoverGrid();
    if (res?.errors?.length) {
      setEcoStatus(`部分社区源拉取失败：${res.errors.map((e) => `${e.url} (${e.error})`).join('；')}`, true);
    }
  } catch (err) {
    setEcoStatus(err.message, true);
  }
}

byId('discover-filters').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-filter]');
  if (!btn) return;
  discoverFilter = btn.dataset.filter;
  for (const b of byId('discover-filters').querySelectorAll('[data-filter]')) {
    b.classList.toggle('active', b === btn);
  }
  renderDiscoverGrid();
});
byId('discover-search').addEventListener('input', renderDiscoverGrid);
byId('discover-refresh').addEventListener('click', () => {
  setEcoStatus('正在刷新社区目录…');
  void loadDiscoverCatalog().then(() => setEcoStatus('社区目录已刷新。'));
});

byId('repo-install-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = byId('repo-install-input');
  const spec = input.value.trim();
  if (!spec) return;
  const btn = byId('repo-install-btn');
  btn.disabled = true;
  btn.textContent = '拉取中…';
  setEcoStatus(`正在从 ${spec} 拉取 hachimi.json 清单…`);
  try {
    const res = await window.harness.communityInstall(spec);
    if (res.ecosystem) ecosystem = res.ecosystem;
    if (res.theme) applyInstalledTheme(res.theme);
    renderEcoPanels();
    input.value = '';
    setEcoStatus(`安装成功！「${res.name}」包含：${res.installed.join('、')}`);
  } catch (err) {
    setEcoStatus(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '拉取并安装';
  }
});

byId('registry-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = byId('registry-input');
  const url = input.value.trim();
  if (!url) return;
  try {
    ecosystem = await window.harness.saveRegistries([...(ecosystem.registries || []), url]);
    input.value = '';
    renderRegistryList();
    setEcoStatus(`已订阅社区源：${url}，正在同步…`);
    await loadDiscoverCatalog();
  } catch (err) { setEcoStatus(err.message, true); }
});

const MCP_PRESETS = Object.freeze({
  memory: { name: 'memory', enabled: true, transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'], description: '本地持久化知识图谱记忆' },
  thinking: { name: 'sequential-thinking', enabled: true, transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'], description: '结构化分步推理工具' },
  context7: { name: 'context7', enabled: true, transport: 'stdio', command: 'npx', args: ['-y', '@upstash/context7-mcp'], description: '实时拉取最新开源库官方文档' },
  playwright: { name: 'playwright', enabled: true, transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'], description: '自动化浏览器控制与页面调试' }
});

byId('mcp-presets').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-mcp-preset]');
  if (!btn) return;
  const preset = MCP_PRESETS[btn.dataset.mcpPreset];
  if (!preset) return;
  if (ecosystem.mcpServers.some((m) => m.name === preset.name)) {
    setEcoStatus(`MCP「${preset.name}」已在列表中。`);
    return;
  }
  try {
    ecosystem = await window.harness.saveMcp([...ecosystem.mcpServers, { ...preset }]);
    renderEcoPanels();
    setEcoStatus(`已添加热门 MCP：${preset.name}（重连会话后生效）`);
  } catch (err) { setEcoStatus(err.message, true); }
});

byId('mcp-transport').addEventListener('change', (e) => {
  const isStdio = e.target.value === 'stdio';
  byId('mcp-stdio-fields').hidden = !isStdio;
  byId('mcp-url-fields').hidden = isStdio;
});

byId('mcp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const transport = byId('mcp-transport').value;
  const entry = {
    name: byId('mcp-name').value.trim(),
    enabled: true,
    transport,
    command: byId('mcp-command').value.trim(),
    args: byId('mcp-args').value.trim() ? byId('mcp-args').value.trim().split(/\s+/) : [],
    url: byId('mcp-url').value.trim(),
    description: byId('mcp-desc').value.trim()
  };
  if (transport === 'stdio' && !entry.command) { setEcoStatus('stdio 类型必须填写启动命令。', true); return; }
  if (transport !== 'stdio' && !entry.url) { setEcoStatus('HTTP/SSE 类型必须填写服务地址。', true); return; }
  try {
    ecosystem = await window.harness.saveMcp([...ecosystem.mcpServers, entry]);
    e.target.reset();
    byId('mcp-stdio-fields').hidden = false;
    byId('mcp-url-fields').hidden = true;
    renderEcoPanels();
    setEcoStatus(`已添加 MCP：${entry.name}（重连会话生效）`);
  } catch (err) { setEcoStatus(err.message, true); }
});

byId('mcp-import').addEventListener('click', async () => {
  try {
    const data = await window.harness.importJson('导入 MCP 配置');
    if (!data) return;
    const list = Array.isArray(data) ? data : Array.isArray(data.mcpServers) ? data.mcpServers : null;
    if (!list) throw new Error('JSON 格式需为数组或包含 mcpServers 数组。');
    ecosystem = await window.harness.saveMcp([...ecosystem.mcpServers, ...list]);
    renderEcoPanels();
    setEcoStatus(`成功导入 ${list.length} 个 MCP 服务器。`);
  } catch (err) { setEcoStatus(err.message, true); }
});
byId('mcp-export').addEventListener('click', async () => {
  try {
    await window.harness.exportJson('hachimi-mcp.json', { format: 'hachimi-mcp', version: 1, mcpServers: ecosystem.mcpServers });
    setEcoStatus('已导出 MCP 配置。');
  } catch (err) { setEcoStatus(err.message, true); }
});

byId('skill-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const entry = {
    command: byId('skill-cmd').value.trim(),
    title: byId('skill-title').value.trim(),
    description: byId('skill-desc').value.trim(),
    prompt: byId('skill-prompt').value.trim(),
    author: 'Local',
    enabled: true
  };
  try {
    ecosystem = await window.harness.saveSkills([...ecosystem.skills, entry]);
    e.target.reset();
    renderEcoPanels();
    setEcoStatus(`已添加快捷动作：${entry.title}`);
  } catch (err) { setEcoStatus(err.message, true); }
});

byId('skill-import').addEventListener('click', async () => {
  try {
    const data = await window.harness.importJson('导入社区动作包');
    if (!data) return;
    const list = Array.isArray(data) ? data : Array.isArray(data.skills) ? data.skills : Array.isArray(data.actions) ? data.actions : null;
    if (!list) throw new Error('JSON 格式需为数组或包含 actions / skills 数组。');
    ecosystem = await window.harness.saveSkills([...ecosystem.skills, ...list]);
    renderEcoPanels();
    setEcoStatus(`成功导入 ${list.length} 个快捷动作。`);
  } catch (err) { setEcoStatus(err.message, true); }
});
byId('skill-export').addEventListener('click', async () => {
  try {
    await window.harness.exportJson('hachimi-actions.json', { format: 'hachimi-actions', version: 1, actions: ecosystem.skills });
    setEcoStatus('已导出快捷动作包。');
  } catch (err) { setEcoStatus(err.message, true); }
});

byId('pack-import').addEventListener('click', async () => {
  try {
    const pack = await window.harness.importCharacterPack();
    if (!pack) return;
    ecosystem = await window.harness.getEcosystem();
    appearance['character-pack'] = pack.id;
    saveAppearance();
    renderEcoPanels();
    setEcoStatus(`已导入并启用角色包：${pack.name}`);
  } catch (err) { setEcoStatus(err.message, true); }
});

byId('cli-recheck').addEventListener('click', () => void checkCliStatus());
byId('cli-install').addEventListener('click', async () => {
  try {
    await window.harness.cliInstall();
    setEcoStatus('已打开终端运行官方 Antigravity CLI 安装脚本（已自动注入当前代理），安装完成后点「重新检测」。');
  } catch (err) { setEcoStatus(err.message, true); }
});
byId('cli-login').addEventListener('click', async () => {
  try {
    await window.harness.cliLogin();
    setEcoStatus('已打开终端执行 agy acp --login（已自动注入当前代理），完成登录后回来重连。');
  } catch (err) { setEcoStatus(err.message, true); }
});
byId('cli-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    ecosystem = await window.harness.saveCli({
      autoConnect: byId('cli-auto-connect').checked,
      skipPermissions: byId('cli-skip-perms').checked,
      proxy: byId('cli-proxy').value.trim() || 'auto',
      systemPrompt: byId('cli-system-prompt').value,
      customPath: byId('cli-path').value.trim(),
      extraArgs: byId('cli-args').value.trim() ? byId('cli-args').value.trim().split(/\s+/) : []
    });
    setEcoStatus('已保存内核与代理设置，重连会话后生效。');
    void checkCliStatus();
  } catch (err) { setEcoStatus(err.message, true); }
});

// ============================================================
// ACP Connection, Popover, Messaging, Streaming & Markdown
// ============================================================
function setPill(id, label, active) {
  const status = byId(id);
  status.replaceChildren(document.createElement('i'), document.createTextNode(label));
  status.classList.toggle('online', active);
}

function updateConnPopover() {
  byId('conn-pop-agent').textContent = connMeta.agent + (connMeta.version ? ` v${connMeta.version}` : '');
  const tierEl = byId('conn-pop-tier');
  tierEl.textContent = connMeta.tier || '';
  tierEl.hidden = !connMeta.tier;
  byId('conn-pop-meta').textContent = connected
    ? `当前工作区：${directory || '未选择'}\n已加载 MCP：${connMeta.mcpCount} 个 · 多模态图片：${connMeta.supportsImage ? '支持' : '不支持'}`
    : '当前未连接到 Antigravity ACP。';
  byId('conn-pop-disconnect').disabled = !connected || busy || changing;
}

function refresh() {
  const hasDraft = Boolean(promptInput.value.trim() || attachments.length);
  const sendBtn = byId('send');
  sendBtn.disabled = !directory || changing || !hasDraft;
  sendBtn.classList.toggle('queue-mode', busy);
  sendBtn.title = busy
    ? 'Enter 排队发送 · Ctrl + Enter 立即插队打断本轮'
    : 'Enter 发送 · Shift + Enter 换行';
  byId('connect').disabled = changing || busy;
  byId('folder').disabled = changing;
  byId('cancel').hidden = !busy;
  byId('new-session').disabled = changing;
  for (const button of byId('history').querySelectorAll('button')) button.disabled = changing;
  for (const select of byId('configuration').querySelectorAll('select')) select.disabled = busy || changing;
  updateHeroStatusBar();
  updateConnPopover();
  updateActiveCommandUI();
  renderQueueBar();
}

function characterState(label) {
  pose = poses[label] ?? 'idle';
  updateCharacter();
  setPill('character-state', label, busy);
  byId('companion').classList.toggle('running', busy);
}

function setConnection(value, label) {
  connected = value;
  setPill('connection', label, value);
  byId('rail-dot').hidden = !value;
  updateQuotaCard();
  refresh();
}

function getSelectedModelName() {
  const group = byId('configuration');
  const selects = [...group.querySelectorAll('select')];
  const modelSelect =
    selects.find((s) => s.dataset.category === 'model' || s.dataset.configId === 'model') ||
    selects.find((s) => /model|模型/i.test(s.getAttribute('aria-label') || '')) ||
    selects[0];
  if (!modelSelect) return '';
  return (modelSelect.selectedOptions?.[0]?.textContent || '').trim();
}

function updatePromptPlaceholder() {
  const target = getSelectedModelName() || 'Antigravity';
  promptInput.placeholder = `给 ${target} 发消息… 输入 / 调用原生指令，输入 @ 引用文件，Ctrl+V 粘贴图片`;
}

function renderConfig(configs) {
  activeOptions = Array.isArray(configs) ? configs : [];
  const group = byId('configuration');
  group.replaceChildren();
  currentModeConfig = null;
  for (const option of activeOptions) {
    if (option.type !== 'select' || !option.options?.length) continue;
    if (option.category === 'mode' || option.id === 'mode') {
      currentModeConfig = option;
      continue;
    }
    const select = document.createElement('select');
    select.setAttribute('aria-label', option.name);
    select.title = option.description || option.name;
    select.dataset.configId = option.id || '';
    select.dataset.category = option.category || '';
    const addOption = (container, item) => {
      const entry = new Option(item.name ?? item.value, item.value);
      entry.title = item.description ?? '';
      container.append(entry);
    };
    for (const item of option.options) {
      if (!item.options) addOption(select, item);
      else {
        const optgroup = document.createElement('optgroup');
        optgroup.label = item.name;
        for (const child of item.options) addOption(optgroup, child);
        select.append(optgroup);
      }
    }
    select.value = option.currentValue;
    select.addEventListener('change', async () => {
      updatePromptPlaceholder();
      changing = true;
      refresh();
      try { await window.harness.configure(option.id, select.value, current?.session || null); }
      catch (error) { select.value = option.currentValue; updatePromptPlaceholder(); notice(error); }
      finally { changing = false; updatePromptPlaceholder(); refresh(); }
    });
    group.append(select);
  }
  updatePromptPlaceholder();
  updatePermModeUI();
  refresh();
}

function addMessage(role, text = '', thumbs = []) {
  byId('empty').hidden = true;
  const wrap = document.createElement('div');
  wrap.className = 'message-wrap ' + role;

  const article = document.createElement('article');
  article.className = 'message ' + role;
  article.dataset.raw = text;

  if (role === 'user') {
    if (thumbs.length) {
      const row = document.createElement('div');
      row.className = 'msg-thumbs';
      for (const url of thumbs) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = '附件图片';
        row.append(img);
      }
      article.append(row);
    }
    if (text) {
      const cmd = detectSlashCommand(text);
      if (cmd && cmd.kind === 'native') {
        const pill = document.createElement('span');
        pill.className = 'msg-cmd-pill';
        pill.textContent = '/' + cmd.name;
        article.append(pill);
        if (cmd.rest) article.append(document.createTextNode(cmd.rest));
      } else {
        article.append(document.createTextNode(text));
      }
    }
  } else if (role === 'agent' && text) {
    window.renderMarkdown(article, text);
  } else {
    article.textContent = text;
  }

  const actions = document.createElement('div');
  actions.className = 'message-actions';
  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'msg-act-btn';
  copyBtn.textContent = '复制';
  copyBtn.addEventListener('click', () => {
    const raw = article.dataset.raw || article.textContent;
    navigator.clipboard?.writeText(raw).then(() => {
      copyBtn.textContent = '已复制';
      setTimeout(() => { copyBtn.textContent = '复制'; }, 1200);
    }).catch(() => {});
  });
  actions.append(copyBtn);

  if (role === 'user') {
    const reuseBtn = document.createElement('button');
    reuseBtn.type = 'button';
    reuseBtn.className = 'msg-act-btn';
    reuseBtn.textContent = '编辑重发';
    reuseBtn.addEventListener('click', () => {
      promptInput.value = article.dataset.raw || article.textContent;
      autoGrowPrompt();
      refresh();
      promptInput.focus();
    });
    actions.append(reuseBtn);
  } else if (role === 'agent') {
    const regenBtn = document.createElement('button');
    regenBtn.type = 'button';
    regenBtn.className = 'msg-act-btn';
    regenBtn.textContent = '重新生成';
    regenBtn.addEventListener('click', () => {
      if (busy || changing) return;
      const userMsgs = [...stack.querySelectorAll('.message.user')];
      const lastUser = userMsgs.at(-1);
      const lastText = lastUser?.dataset.raw || lastUser?.textContent || '';
      if (!lastText.trim()) return;
      promptInput.value = lastText;
      refresh();
      void send();
    });
    actions.append(regenBtn);
  }

  wrap.append(article, actions);
  stack.append(wrap);
  messages.scrollTop = messages.scrollHeight;
  return article;
}

function clearThoughtTimer() {
  if (thoughtTimer) {
    clearInterval(thoughtTimer);
    thoughtTimer = null;
  }
}

function resetThoughtState() {
  clearThoughtTimer();
  thoughtNode = null;
  thoughtBody = null;
  thoughtLabelEl = null;
  thoughtTimeEl = null;
  thoughtRaw = '';
  thoughtStartMs = 0;
  thoughtDone = false;
}

function createThoughtCard(active = true, historicalText = '') {
  byId('empty').hidden = true;
  const details = document.createElement('details');
  details.className = 'thought' + (active ? ' active' : '') + (!historicalText ? ' empty-body' : '');
  const summary = document.createElement('summary');
  const dot = document.createElement('i');
  dot.className = 'thought-dot';
  const label = document.createElement('span');
  label.textContent = active ? '正在思考…' : '思考过程';
  const timeEl = document.createElement('span');
  timeEl.className = 'thought-time';
  timeEl.textContent = active ? '0.0s' : '';
  summary.append(dot, label, timeEl);
  const body = document.createElement('div');
  body.className = 'thought-body';
  if (historicalText) window.renderMarkdown(body, historicalText);
  details.append(summary, body);
  stack.append(details);
  messages.scrollTop = messages.scrollHeight;
  return { details, body, label, timeEl };
}

function startThinkingIndicator() {
  resetThoughtState();
  const card = createThoughtCard(true, '');
  thoughtNode = card.details;
  thoughtBody = card.body;
  thoughtLabelEl = card.label;
  thoughtTimeEl = card.timeEl;
  thoughtStartMs = Date.now();
  thoughtTimer = setInterval(() => {
    if (!thoughtTimeEl || thoughtDone) return;
    const sec = ((Date.now() - thoughtStartMs) / 1000).toFixed(1);
    thoughtTimeEl.textContent = `${sec}s`;
  }, 100);
}

function triggerFinishGlow(el) {
  if (!el) return;
  el.classList.remove('just-done');
  void el.offsetWidth;
  el.classList.add('just-done');
  setTimeout(() => el.classList.remove('just-done'), 1700);
}

function finishThinkingIndicator(autoCollapse = true) {
  if (!thoughtNode || thoughtDone) return;
  thoughtDone = true;
  clearThoughtTimer();
  thoughtNode.classList.remove('active');
  thoughtNode.classList.add('done-glow');
  triggerFinishGlow(thoughtNode);
  const sec = thoughtStartMs ? ((Date.now() - thoughtStartMs) / 1000).toFixed(1) : '';
  const hasText = Boolean(thoughtRaw.trim());
  thoughtNode.classList.toggle('empty-body', !hasText);
  if (thoughtLabelEl) {
    thoughtLabelEl.textContent = hasText
      ? (sec ? `已思考 ${sec}s · 思考链` : '思考过程')
      : (sec ? `已思考 ${sec}s` : '已思考');
  }
  if (thoughtTimeEl) thoughtTimeEl.textContent = hasText ? '点击展开/收起' : '';
  if (autoCollapse && !hasText) thoughtNode.open = false;
}

function showThoughtChunk(text) {
  byId('empty').hidden = true;
  if (!thoughtNode || thoughtDone) {
    resetThoughtState();
    const card = createThoughtCard(busy, '');
    thoughtNode = card.details;
    thoughtBody = card.body;
    thoughtLabelEl = card.label;
    thoughtTimeEl = card.timeEl;
    if (busy) {
      thoughtStartMs = Date.now();
      thoughtTimer = setInterval(() => {
        if (!thoughtTimeEl || thoughtDone) return;
        thoughtTimeEl.textContent = `${((Date.now() - thoughtStartMs) / 1000).toFixed(1)}s`;
      }, 100);
    }
  }
  thoughtRaw += text;
  thoughtNode.classList.remove('empty-body');
  if (busy && !thoughtDone) thoughtNode.open = true;
  window.renderMarkdown(thoughtBody, thoughtRaw);
  messages.scrollTop = messages.scrollHeight;
}

function showTool(update) {
  let card = tools.get(update.toolCallId);
  if (!card) {
    const node = document.createElement('details');
    node.className = 'tool';
    const summary = document.createElement('summary');
    const title = document.createElement('span');
    const status = document.createElement('small');
    const detail = document.createElement('pre');
    detail.hidden = true;
    summary.append(title, status);
    node.append(summary, detail);
    stack.append(node);
    card = { node, title, status, detail };
    tools.set(update.toolCallId, card);
  }
  if (update.title) card.title.textContent = update.title;
  const labels = { pending: '等待', in_progress: '执行中', completed: '完成', failed: '失败' };
  if (update.status) {
    const wasCompleted = card.node.classList.contains('completed');
    const isRunning = update.status === 'pending' || update.status === 'in_progress';
    card.status.textContent = labels[update.status] ?? update.status;
    card.node.classList.toggle('running', isRunning);
    card.node.classList.toggle('completed', update.status === 'completed');
    card.node.classList.toggle('failed', update.status === 'failed');
    if (!wasCompleted && update.status === 'completed') triggerFinishGlow(card.node);
  }
  const parts = [];
  if (update.locations?.length) {
    parts.push(update.locations.map((item) => item.path + (item.line ? ':' + item.line : '')).join('\n'));
  }
  if (update.rawInput) {
    try { parts.push('输入:\n' + (typeof update.rawInput === 'string' ? update.rawInput : JSON.stringify(update.rawInput, null, 2))); } catch {}
  }
  if (update.rawOutput) {
    try {
      const outStr = typeof update.rawOutput === 'string' ? update.rawOutput : JSON.stringify(update.rawOutput, null, 2);
      parts.push('输出:\n' + outStr.slice(0, 4000));
    } catch {}
  } else if (Array.isArray(update.content) && update.content.length) {
    const txt = update.content.map((c) => c.content?.text ?? c.text ?? '').filter(Boolean).join('\n');
    if (txt) parts.push('输出:\n' + txt.slice(0, 4000));
  }
  const detailText = parts.filter(Boolean).join('\n---\n');
  if (detailText) {
    card.detail.textContent = detailText;
    card.detail.hidden = false;
  }
  messages.scrollTop = messages.scrollHeight;
  if (busy && !permissions.size) characterState(update.status === 'in_progress' ? '执行中' : '处理中');
}

function clearPlanDock(persist = false) {
  currentPlanEntries = null;
  planPaused = false;
  const dock = byId('plan-dock');
  if (!dock) return;
  dock.hidden = true;
  dock.classList.remove('active', 'all-done', 'paused');
  byId('plan-dock-list').replaceChildren();
  byId('plan-dock-title').textContent = '目标与执行计划';
  byId('plan-dock-count').textContent = '0 / 0';
  const pauseBtn = byId('plan-dock-pause');
  if (pauseBtn) { pauseBtn.textContent = '暂停'; pauseBtn.classList.remove('active'); }
  if (persist) persistCurrentWorkstate();
}

byId('plan-dock-close').addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  byId('plan-dock').hidden = true;
  persistCurrentWorkstate();
});

byId('plan-dock-clear').addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  clearPlanDock(true);
});

byId('plan-dock-done').addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (!currentPlanEntries?.length) return;
  planPaused = false;
  const next = currentPlanEntries.map((entry) => ({
    ...entry,
    status: entry.status === 'failed' ? 'failed' : 'completed'
  }));
  showPlan({ entries: next });
});

byId('plan-dock-pause').addEventListener('click', async (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (!currentPlanEntries?.length) return;
  planPaused = !planPaused;
  showPlan({ entries: currentPlanEntries });
  if (planPaused) {
    if (busy) {
      drainAfterCancel = false;
      byId('turn-status').textContent = '已暂停当前目标';
      try { await window.harness.cancel(current?.session || null); } catch (err) { notice(err); }
    }
  } else {
    const remaining = currentPlanEntries
      .filter((it) => it.status !== 'completed' && it.status !== 'done')
      .map((it, idx) => `${idx + 1}. ${it.content ?? it.title ?? ''}`)
      .join('\n');
    if (remaining && !busy) {
      const resumeText = `请继续推进以下未完成的目标与计划步骤：\n${remaining}`;
      void dispatchTurn({
        id: crypto.randomUUID(),
        userText: resumeText,
        displayText: '▶ 继续推进当前目标与计划',
        fullPrompt: resumeText,
        thumbUrls: [],
        imagePayload: []
      });
    }
  }
});

byId('plan-dock-add').addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const dock = byId('plan-dock');
  const list = byId('plan-dock-list');
  dock.open = true;
  if (list.querySelector('.plan-add-row')) { list.querySelector('.plan-add-row input')?.focus(); return; }
  const row = document.createElement('div');
  row.className = 'plan-entry plan-add-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'plan-inline-input inline-rename-input';
  input.placeholder = '输入新步骤内容，Enter 添加，Esc 取消…';
  row.append(input);
  list.append(row);
  input.focus();
  let finished = false;
  const done = (save) => {
    if (finished) return;
    finished = true;
    const val = input.value.trim();
    row.remove();
    if (save && val) {
      const next = [...(currentPlanEntries || []), { content: val, status: 'pending' }];
      showPlan({ entries: next });
    }
  };
  input.addEventListener('blur', () => done(true));
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); done(true); }
    if (ev.key === 'Escape') { ev.preventDefault(); done(false); }
  });
});

function extractGoalDirective(rawText) {
  const text = String(rawText || '');
  if (/<!--\s*GOAL_COMPLETE\s*-->/i.test(text)) return 'completed';
  if (/<!--\s*GOAL_CANCELLED\s*-->/i.test(text)) return 'cancelled';
  return null;
}

function stripGoalDirectives(rawText) {
  return String(rawText || '').replace(/\s*<!--\s*GOAL_(?:COMPLETE|CANCELLED)\s*-->\s*/gi, '\n').trimEnd();
}

function finalizePlanEntries(entries, { stopReason = '', assistantText = '', paused = false } = {}) {
  if (!Array.isArray(entries) || !entries.length) return { entries, changed: false };
  const directive = extractGoalDirective(assistantText);
  if (directive === 'completed') {
    let changed = false;
    const next = entries.map((e) => {
      if (e.status !== 'completed' && e.status !== 'failed') { changed = true; return { ...e, status: 'completed' }; }
      return e;
    });
    return { entries: next, changed };
  }
  if (directive === 'cancelled') {
    let changed = false;
    const next = entries.map((e) => {
      if (e.status === 'in_progress') { changed = true; return { ...e, status: 'failed' }; }
      return e;
    });
    return { entries: next, changed };
  }
  // Normal turn completion without cancel/pause/quota warning
  const cleanText = stripGoalDirectives(assistantText).trim();
  const isNormalEnd = (!stopReason || stopReason === 'end_turn') && !paused && cleanText.length > 0 && !classifySystemAlert(cleanText);
  if (!isNormalEnd) return { entries, changed: false };

  const allSeeded = entries.every((e) => Boolean(e.seeded)) || (entries.length === 1 && /^(目标|计划)：/.test(entries[0].content || ''));
  const hasPending = entries.some((e) => e.status === 'pending');
  const hasInProgress = entries.some((e) => e.status === 'in_progress');
  if (allSeeded || (!hasPending && hasInProgress)) {
    let changed = false;
    const next = entries.map((e) => {
      if (e.status === 'in_progress' || (allSeeded && e.status === 'pending')) {
        changed = true;
        return { ...e, status: 'completed' };
      }
      return e;
    });
    return { entries: next, changed };
  }
  return { entries, changed: false };
}

function showPlan(update, { persist = true } = {}) {
  const entries = (update?.entries ?? []).filter((e) => e && (e.content || e.title)).map((e) => ({
    content: String(e.content ?? e.title ?? '').trim(),
    status: e.status || 'pending',
    seeded: Boolean(e.seeded)
  }));
  if (!entries.length) {
    clearPlanDock(persist);
    return;
  }
  currentPlanEntries = entries;
  const dock = byId('plan-dock');
  const list = byId('plan-dock-list');
  const titleEl = byId('plan-dock-title');
  const countEl = byId('plan-dock-count');
  const pauseBtn = byId('plan-dock-pause');
  const doneBtn = byId('plan-dock-done');

  const normStatus = (raw) => {
    if (raw === 'done' || raw === 'completed') return 'completed';
    if (raw === 'in_progress' || raw === 'running') return 'in_progress';
    if (raw === 'failed' || raw === 'error') return 'failed';
    return 'pending';
  };

  let doneCount = 0;
  let activeText = '';
  list.replaceChildren();
  const icons = { pending: '○', in_progress: '●', completed: '✓', failed: '✕' };
  const nextCycle = { pending: 'in_progress', in_progress: 'completed', completed: 'pending', failed: 'in_progress' };

  entries.forEach((e, idx) => {
    const st = normStatus(e.status);
    e.status = st;
    const label = e.content;
    if (st === 'completed') doneCount++;
    if (!activeText && st === 'in_progress') activeText = label;
    const row = document.createElement('div');
    row.className = 'plan-entry ' + st;

    const iconBtn = document.createElement('button');
    iconBtn.type = 'button';
    iconBtn.className = 'plan-entry-icon-btn';
    iconBtn.title = '点击切换步骤状态（待办 / 进行中 / 已完成）';
    iconBtn.textContent = icons[st] ?? '○';
    iconBtn.addEventListener('click', () => {
      currentPlanEntries[idx].status = nextCycle[st] || 'pending';
      showPlan({ entries: currentPlanEntries });
    });

    const textEl = document.createElement('span');
    textEl.className = 'plan-entry-text';
    textEl.textContent = label;

    const startEdit = () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'plan-inline-input inline-rename-input';
      input.value = currentPlanEntries[idx].content;
      textEl.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const commit = (save) => {
        if (done) return;
        done = true;
        const nextVal = input.value.trim();
        if (save && nextVal) currentPlanEntries[idx].content = nextVal;
        showPlan({ entries: currentPlanEntries });
      };
      input.addEventListener('blur', () => commit(true));
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
        if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
      });
    };
    textEl.addEventListener('dblclick', startEdit);

    const acts = document.createElement('div');
    acts.className = 'plan-entry-acts';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'plan-mini-btn';
    editBtn.title = '修改该步骤';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', startEdit);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'plan-mini-btn del';
    delBtn.title = '删除该步骤';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', () => {
      currentPlanEntries.splice(idx, 1);
      showPlan({ entries: currentPlanEntries });
    });

    acts.append(editBtn, delBtn);
    row.append(iconBtn, textEl, acts);
    list.append(row);
  });

  const wasAllDone = dock.classList.contains('all-done');
  const allDone = doneCount === entries.length;
  if (allDone) planPaused = false;
  dock.classList.toggle('active', !allDone && !planPaused);
  dock.classList.toggle('paused', !allDone && planPaused);
  dock.classList.toggle('all-done', allDone);
  if (!wasAllDone && allDone) triggerFinishGlow(dock);

  if (doneBtn) doneBtn.hidden = allDone;
  if (pauseBtn) {
    pauseBtn.hidden = allDone;
    pauseBtn.textContent = planPaused ? '继续' : '暂停';
    pauseBtn.classList.toggle('active', planPaused);
  }
  titleEl.textContent = allDone
    ? '目标已完成'
    : planPaused
      ? '目标已暂停'
      : activeText
        ? `正在推进 · ${activeText}`
        : '目标与执行计划';
  countEl.textContent = `${doneCount} / ${entries.length}`;
  dock.hidden = false;
  if (!allDone) dock.open = true;
  if (persist) persistCurrentWorkstate();
}

function seedGoalPlan(userText) {
  const m = String(userText || '').trim().match(/^\/(goal|plan)\s+(.+)$/is);
  if (!m) return;
  const firstLine = m[2].split(/\r?\n/).map((s) => s.trim()).find(Boolean) || m[2];
  const label = firstLine.replace(/\s+/g, ' ').trim().slice(0, 84);
  if (!label) return;
  planPaused = false;
  showPlan({
    entries: [{
      content: `${m[1].toLowerCase() === 'goal' ? '目标' : '计划'}：${label}`,
      status: 'in_progress',
      seeded: true
    }]
  });
}

function flushReplyRender() {
  if (replyRaf) {
    cancelAnimationFrame(replyRaf);
    replyRaf = 0;
  }
  if (!reply) return;
  const following = messages.scrollHeight - messages.scrollTop <= messages.clientHeight + 56;
  const cleanRaw = stripGoalDirectives(replyRaw);
  reply.dataset.raw = cleanRaw;
  window.renderMarkdown(reply, cleanRaw);
  const alert = classifySystemAlert(cleanRaw);
  reply.classList.toggle('alert-warning', Boolean(alert));
  if (alert && !reply.dataset.alertShown) {
    reply.dataset.alertShown = '1';
    notice(alert.raw);
    if (alert.isQuota && !isSmokeMode) void refreshUsageStats(true);
  }
  const directive = extractGoalDirective(replyRaw);
  if (directive && currentPlanEntries?.length) {
    const fin = finalizePlanEntries(currentPlanEntries, { assistantText: replyRaw });
    if (fin.changed) showPlan({ entries: fin.entries });
  }
  if (following) messages.scrollTop = messages.scrollHeight;
}

function scheduleReplyRender() {
  if (isSmokeMode) {
    flushReplyRender();
    return;
  }
  if (replyRaf) return;
  replyRaf = requestAnimationFrame(() => {
    replyRaf = 0;
    flushReplyRender();
  });
}

function buildPermissionCard(data, targetSessionId = null) {
  const card = document.createElement('section');
  card.className = 'permission';
  const title = document.createElement('p');
  title.textContent = '请求权限 · ' + (data.toolCall?.title ?? '工具调用');
  const actions = document.createElement('div');
  actions.className = 'permission-actions';
  const choose = async (id) => {
    for (const button of actions.children) button.disabled = true;
    try { await window.harness.decide(data.id, id, targetSessionId); }
    catch (error) {
      notice(error);
      for (const button of actions.children) button.disabled = false;
    }
  };
  for (const entry of [...data.options, { name: '取消', optionId: null }]) {
    const button = document.createElement('button');
    button.className = 'quiet';
    button.type = 'button';
    button.textContent = entry.name;
    button.addEventListener('click', () => choose(entry.optionId));
    actions.append(button);
  }
  card.append(title);
  const details = data.toolCall?.locations?.map((item) => item.path).filter(Boolean);
  if (details?.length) {
    const paths = document.createElement('p');
    paths.textContent = details.join('、');
    card.append(paths);
  }
  card.append(actions);
  return card;
}

function showPermission(data) {
  const card = buildPermissionCard(data, current?.session || null);
  permissions.set(data.id, card);
  byId('permissions').append(card);
  characterState('等待确认');
  updateHistory();
}

function handleBackgroundAcpEvent(slot, type, data) {
  if (type === 'turnFinished') {
    if (slot.thoughtTimer) { clearInterval(slot.thoughtTimer); slot.thoughtTimer = null; }
    if (slot.thoughtNode && !slot.thoughtDone) {
      slot.thoughtDone = true;
      slot.thoughtNode.classList.remove('active');
      slot.thoughtNode.classList.add('done-glow');
      const sec = slot.thoughtStartMs ? ((Date.now() - slot.thoughtStartMs) / 1000).toFixed(1) : '';
      if (slot.thoughtLabelEl) {
        slot.thoughtLabelEl.textContent = slot.thoughtRaw.trim()
          ? (sec ? `已思考 ${sec}s · 思考链` : '思考过程')
          : (sec ? `已思考 ${sec}s` : '已思考');
      }
      if (slot.thoughtTimeEl) slot.thoughtTimeEl.textContent = slot.thoughtRaw.trim() ? '点击展开/收起' : '';
    }
    if (slot.reply && slot.replyRaw) {
      const cleanBg = stripGoalDirectives(slot.replyRaw);
      slot.reply.dataset.raw = cleanBg;
      window.renderMarkdown(slot.reply, cleanBg);
    }
    slot.finishStreaming?.();
    return;
  }
  if (type === 'config') {
    slot.options = Array.isArray(data) ? data : [];
    return;
  }
  if (type === 'update') {
    if (data.sessionUpdate === 'agent_thought_chunk' && data.content?.type === 'text') {
      if (!slot.thoughtNode || slot.thoughtDone) {
        const details = document.createElement('details');
        details.className = 'thought active';
        const summary = document.createElement('summary');
        const dot = document.createElement('i');
        dot.className = 'thought-dot';
        const label = document.createElement('span');
        label.textContent = '正在思考…';
        const timeEl = document.createElement('span');
        timeEl.className = 'thought-time';
        summary.append(dot, label, timeEl);
        const body = document.createElement('div');
        body.className = 'thought-body';
        details.append(summary, body);
        slot.stageEl.append(details);
        slot.thoughtNode = details;
        slot.thoughtBody = body;
        slot.thoughtLabelEl = label;
        slot.thoughtTimeEl = timeEl;
        slot.thoughtRaw = '';
        slot.thoughtDone = false;
      }
      slot.thoughtRaw += data.content.text;
      slot.thoughtNode.classList.remove('empty-body');
      window.renderMarkdown(slot.thoughtBody, slot.thoughtRaw);
    }
    if (data.sessionUpdate === 'agent_message_chunk' && data.content?.type === 'text') {
      if (!slot.reply) {
        const wrap = document.createElement('div');
        wrap.className = 'message-wrap agent';
        const article = document.createElement('article');
        article.className = 'message agent';
        wrap.append(article);
        slot.stageEl.append(wrap);
        slot.reply = article;
        slot.replyRaw = '';
      }
      slot.replyRaw += data.content.text;
      const cleanBg = stripGoalDirectives(slot.replyRaw);
      slot.reply.dataset.raw = cleanBg;
      window.renderMarkdown(slot.reply, cleanBg);
    }
    if (data.sessionUpdate === 'plan' && data.entries?.length) {
      slot.planEntries = data.entries;
      slot.planHidden = false;
    }
    if (data.sessionUpdate === 'session_info_update' && data.title && slot.thread) {
      slot.thread.title = data.title;
      updateHistory();
    }
    if (data.sessionUpdate === 'tool_call' || data.sessionUpdate === 'tool_call_update') {
      let card = slot.tools.get(data.toolCallId);
      if (!card) {
        const node = document.createElement('details');
        node.className = 'tool';
        const summary = document.createElement('summary');
        const title = document.createElement('span');
        const status = document.createElement('small');
        const detail = document.createElement('pre');
        detail.hidden = true;
        summary.append(title, status);
        node.append(summary, detail);
        slot.stageEl.append(node);
        card = { node, title, status, detail };
        slot.tools.set(data.toolCallId, card);
      }
      if (data.title) card.title.textContent = data.title;
      const labels = { pending: '等待', in_progress: '执行中', completed: '完成', failed: '失败' };
      if (data.status) {
        card.status.textContent = labels[data.status] ?? data.status;
        card.node.classList.toggle('running', data.status === 'pending' || data.status === 'in_progress');
        card.node.classList.toggle('completed', data.status === 'completed');
        card.node.classList.toggle('failed', data.status === 'failed');
      }
    }
    return;
  }
  if (type === 'sessionMigrated' && data?.newSessionId) {
    if (slot.sessionId) slotBySessionId.delete(slot.sessionId);
    slot.sessionId = data.newSessionId;
    if (slot.thread) { slot.thread.session = data.newSessionId; slot.thread.remote = false; }
    slotBySessionId.set(data.newSessionId, slot);
    return;
  }
  if (type === 'permission') {
    const card = buildPermissionCard(data, slot.sessionId);
    slot.permissions.set(data.id, card);
    slot.permEl.append(card);
    updateHistory();
    return;
  }
  if (type === 'permissionClosed') {
    slot.permissions.get(data)?.remove();
    slot.permissions.delete(data);
    updateHistory();
    return;
  }
  if (type === 'closed') {
    for (const card of slot.permissions.values()) card.remove();
    slot.permissions.clear();
    slot.queue.length = 0;
    slot.busy = false;
    slot.connected = false;
    updateHistory();
  }
}

window.harness.subscribe(({ type, data, sessionId }) => {
  // Route background session events to their own isolated slot without touching the active conversation!
  if (sessionId && current?.session && sessionId !== current.session) {
    const bgSlot = slotBySessionId.get(sessionId);
    if (bgSlot) handleBackgroundAcpEvent(bgSlot, type, data);
    return;
  }
  if (sessionId && !current?.session) {
    const bgSlot = slotBySessionId.get(sessionId);
    if (bgSlot) {
      handleBackgroundAcpEvent(bgSlot, type, data);
      return;
    }
  }

  if (type === 'turnFinished') {
    finishThinkingIndicator(true);
    flushReplyRender();
    finishStreaming?.();
  }
  if (type === 'config') renderConfig(data);
  if (type === 'update') {
    if (data.sessionUpdate === 'user_message_chunk' && data.content?.type === 'text') {
      flushReplyRender();
      reply = null;
      replyRaw = '';
      resetThoughtState();
      if (!replayUserNode) {
        replayUserNode = addMessage('user', '');
        replayUserRaw = '';
      }
      replayUserRaw += data.content.text;
      replayUserNode.dataset.raw = replayUserRaw;
      replayUserNode.textContent = replayUserRaw;
      messages.scrollTop = messages.scrollHeight;
    }
    if (data.sessionUpdate === 'agent_thought_chunk' && data.content?.type === 'text') {
      replayUserNode = null;
      replayUserRaw = '';
      showThoughtChunk(data.content.text);
      if (busy && !permissions.size) characterState('处理中');
    }
    if (data.sessionUpdate === 'agent_message_chunk' && data.content?.type === 'text') {
      replayUserNode = null;
      replayUserRaw = '';
      finishThinkingIndicator(false);
      if (!reply) {
        reply = addMessage('agent');
        replyRaw = '';
      }
      replyRaw += data.content.text;
      scheduleReplyRender();
      if (busy && !permissions.size) characterState('回复中');
    }
    if (data.sessionUpdate === 'plan') {
      showPlan(data);
    }
    if (data.sessionUpdate === 'session_info_update' && data.title) {
      if (current) current.title = data.title;
      byId('session-title').textContent = data.title;
    }
    if (data.sessionUpdate === 'available_commands_update' && Array.isArray(data.availableCommands) && data.availableCommands.length) {
      acpCommands = data.availableCommands;
      updateActiveCommandUI();
    }
    if (data.sessionUpdate === 'usage_update' && typeof data.used === 'number' && typeof data.size === 'number' && data.size > 0) {
      updateQuotaCard(data.used, data.size);
    }
    if (data.sessionUpdate === 'tool_call' || data.sessionUpdate === 'tool_call_update') {
      replayUserNode = null;
      replayUserRaw = '';
      showTool(data);
    }
  }
  if (type === 'sessionMigrated' && data?.newSessionId) {
    if (current?.session) slotBySessionId.delete(current.session);
    if (current) {
      current.session = data.newSessionId;
      current.remote = false;
    }
    byId('turn-status').textContent = '已自动续接为可写 ACP 会话';
  }
  if (type === 'permission') {
    flushReplyRender();
    showPermission(data);
  }
  if (type === 'permissionClosed') {
    permissions.get(data)?.remove();
    permissions.delete(data);
    if (busy && !permissions.size) characterState('处理中');
    updateHistory();
  }
  if (type === 'closed') {
    for (const card of permissions.values()) card.remove();
    permissions.clear();
    messageQueue.length = 0;
    drainAfterCancel = false;
    busy = false;
    setConnection(false, current?.session ? '继续会话' : '连接 Antigravity');
    renderConfig([]);
    characterState('待机');
    if (data !== 'ACP 已关闭') notice(data);
    updateHistory();
  }
});

async function refreshGitStatus() {
  const badge = byId('git-badge');
  const railBadge = byId('rail-git-count');
  const changesBar = byId('git-changes-bar');
  if (!directory) {
    gitInfo = { isRepo: false, branch: '', files: {}, dirtyCount: 0, insertions: 0, deletions: 0 };
    badge.hidden = true;
    railBadge.hidden = true;
    changesBar.hidden = true;
    return;
  }
  try {
    gitInfo = await window.harness.gitStatus();
    if (gitInfo.isRepo) {
      badge.textContent = `${gitInfo.branch}${gitInfo.dirtyCount ? ` · ${gitInfo.dirtyCount}` : ''}`;
      badge.hidden = false;
      railBadge.textContent = String(gitInfo.dirtyCount);
      railBadge.hidden = !gitInfo.dirtyCount;
      if (gitInfo.dirtyCount > 0) {
        byId('git-changes-files').textContent = `${gitInfo.dirtyCount} files changed`;
        byId('git-changes-ins').textContent = `+${gitInfo.insertions || 0}`;
        byId('git-changes-del').textContent = `-${gitInfo.deletions || 0}`;
        changesBar.hidden = false;
      } else {
        changesBar.hidden = true;
      }
    } else {
      badge.hidden = true;
      railBadge.hidden = true;
      changesBar.hidden = true;
    }
  } catch {
    badge.hidden = true;
    railBadge.hidden = true;
    changesBar.hidden = true;
  }
}

function normDirKey(dir) {
  if (!dir || typeof dir !== 'string') return '';
  return dir.replace(/[\\/]+$/, '').toLowerCase();
}

function registerProject(dir) {
  if (!dir || typeof dir !== 'string') return;
  const key = normDirKey(dir);
  if (!key) return;
  if (!savedProjects.some((p) => normDirKey(p) === key)) {
    savedProjects.push(dir);
    try { localStorage.setItem('hachimi-projects-v1', JSON.stringify(savedProjects.slice(-30))); } catch {}
  }
}

function showDirectory(value) {
  const changed = directory !== value;
  directory = value;
  if (value) registerProject(value);
  const folderName = directory ? directory.split(/[\\/]/).filter(Boolean).at(-1) || directory : '选择项目目录';
  byId('directory').textContent = folderName;
  byId('folder').title = directory || '选择或切换项目目录';
  byId('open-folder').hidden = !directory;
  byId('terminal-cwd').textContent = directory || '未选择工作区';
  if (value) {
    try { localStorage.setItem('last-workspace', value); } catch {}
  }
  if (changed) {
    resetWorkbenchFiles();
    void refreshGitStatus().then(() => { if (!workbench.hidden) reloadTree(); });
  }
  refresh();
}

async function connect(mode = 'auto', skipReplay = false) {
  changing = true;
  connPopover.hidden = true;
  notice();
  if (!connected) setConnection(false, '连接中…');
  try {
    const result = await window.harness.connect(current?.session, current?.directory || directory, mode, skipReplay);
    current ??= { id: result.session || crypto.randomUUID(), title: '新会话', turns: [] };
    current.session = result.session;
    current.directory = result.directory;
    connMeta = {
      agent: result.agent || 'Antigravity',
      version: result.agentVersion || '',
      tier: result.tier || '',
      mcpCount: result.mcpCount || 0,
      supportsImage: result.supportsImage !== false
    };
    if (Array.isArray(result.remoteSessions)) {
      remoteSessions = result.remoteSessions;
    }
    showDirectory(result.directory);
    const tierSuffix = connMeta.tier ? ` · ${connMeta.tier}` : ' 已连接';
    setConnection(true, `${connMeta.agent}${tierSuffix}`);
    renderConfig(result.options);
    updateHistory();
    if (!isSmokeMode && !isLiveMode && (!cloudQuota.synced || cloudQuota.stale)) {
      void refreshUsageStats(false);
    }
    return true;
  } catch (error) {
    setConnection(false, current?.session ? '继续会话' : '连接 Antigravity');
    notice(error);
    return false;
  } finally {
    changing = false;
    refresh();
  }
}

async function connectOrChoose() {
  // Never pop a confusing folder dialog when user clicks "连接 Antigravity" — connect directly!
  return connect('auto');
}

async function syncRemoteSessions() {
  if (isSmokeMode) return;
  try {
    const list = await window.harness.listSessions();
    if (Array.isArray(list)) {
      remoteSessions = list;
      updateHistory();
    }
  } catch (err) {
    notice(err);
  }
}

function renderQueueBar() {
  const bar = byId('queue-bar');
  if (!bar) return;
  bar.replaceChildren();
  bar.hidden = !messageQueue.length;
  bar.classList.toggle('paused', queuePaused);
  if (!messageQueue.length) return;

  const head = document.createElement('div');
  head.className = 'queue-head';
  const headTitle = document.createElement('strong');
  headTitle.textContent = queuePaused
    ? `队列已暂停（${messageQueue.length} 条待发）`
    : `插入 / 排队消息（${messageQueue.length} 条）`;
  const headActs = document.createElement('div');
  headActs.className = 'queue-head-acts';

  const togglePause = document.createElement('button');
  togglePause.type = 'button';
  togglePause.className = 'plan-act-btn' + (queuePaused ? ' active' : '');
  togglePause.textContent = queuePaused ? '▶ 继续队列' : '⏸ 暂停队列';
  togglePause.addEventListener('click', () => {
    queuePaused = !queuePaused;
    persistCurrentWorkstate();
    renderQueueBar();
    if (!queuePaused && !busy && connected && !changing && messageQueue.length) {
      const next = messageQueue.shift();
      persistCurrentWorkstate();
      renderQueueBar();
      if (next) void dispatchTurn(next);
    }
  });

  const clearAll = document.createElement('button');
  clearAll.type = 'button';
  clearAll.className = 'plan-act-btn danger';
  clearAll.textContent = '清空';
  clearAll.addEventListener('click', () => {
    messageQueue.length = 0;
    queuePaused = false;
    persistCurrentWorkstate();
    renderQueueBar();
  });

  headActs.append(togglePause, clearAll);
  head.append(headTitle, headActs);
  bar.append(head);

  messageQueue.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'queue-item';
    const badge = document.createElement('span');
    badge.className = 'queue-badge';
    badge.textContent = queuePaused ? `已暂停 #${idx + 1}` : (busy ? `排队 #${idx + 1}` : `待发送 #${idx + 1}`);
    const text = document.createElement('span');
    text.className = 'queue-text';
    text.textContent = item.displayText || '[图片]';
    text.title = item.displayText || '[图片]';

    const startInlineEdit = () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'plan-inline-input inline-rename-input';
      input.value = item.userText || item.displayText || '';
      text.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const commit = (save) => {
        if (done) return;
        done = true;
        const val = input.value.trim();
        if (save && val) {
          item.userText = val;
          item.displayText = val;
          item.fullPrompt = val;
          persistCurrentWorkstate();
        }
        renderQueueBar();
      };
      input.addEventListener('blur', () => commit(true));
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
        if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
      });
    };
    text.addEventListener('dblclick', startInlineEdit);

    const acts = document.createElement('div');
    acts.className = 'queue-acts';

    const steer = document.createElement('button');
    steer.type = 'button';
    steer.className = 'queue-btn steer';
    steer.textContent = busy ? '立即插队' : '立即发送';
    steer.title = busy ? '打断当前回复并立即发送此消息' : '立即发送此消息';
    steer.addEventListener('click', () => void triggerQueuedItem(item.id));

    const mod = document.createElement('button');
    mod.type = 'button';
    mod.className = 'queue-btn';
    mod.textContent = '修改';
    mod.title = '行内直接修改内容';
    mod.addEventListener('click', startInlineEdit);

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'queue-btn';
    edit.textContent = '收回';
    edit.title = '放回输入框继续编辑';
    edit.addEventListener('click', () => {
      const i = messageQueue.findIndex((q) => q.id === item.id);
      if (i < 0) return;
      const [removed] = messageQueue.splice(i, 1);
      promptInput.value = promptInput.value ? `${removed.userText}\n${promptInput.value}` : removed.userText;
      autoGrowPrompt();
      persistCurrentWorkstate();
      refresh();
      promptInput.focus();
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'queue-btn';
    del.textContent = '×';
    del.title = '删除该排队消息';
    del.addEventListener('click', () => {
      const i = messageQueue.findIndex((q) => q.id === item.id);
      if (i >= 0) messageQueue.splice(i, 1);
      persistCurrentWorkstate();
      renderQueueBar();
    });

    acts.append(steer, mod, edit, del);
    row.append(badge, text, acts);
    bar.append(row);
  });
}

async function triggerQueuedItem(itemId) {
  const idx = messageQueue.findIndex((q) => q.id === itemId);
  if (idx < 0) return;
  if (idx > 0) {
    const [picked] = messageQueue.splice(idx, 1);
    messageQueue.unshift(picked);
  }
  renderQueueBar();
  if (busy) {
    drainAfterCancel = true;
    byId('turn-status').textContent = '正在插队打断当前回复…';
    try { await window.harness.cancel(current?.session || null); } catch (err) { notice(err); }
  } else {
    const next = messageQueue.shift();
    renderQueueBar();
    if (next) void dispatchTurn(next);
  }
}

function captureComposerPayload() {
  const userText = promptInput.value.trim();
  const textAtts = attachments.filter((a) => a.type === 'text');
  const imgAtts = attachments.filter((a) => a.type === 'image');
  const fullPrompt = [...textAtts.map((a) => a.content), userText].filter(Boolean).join('\n\n');
  if (!fullPrompt && !imgAtts.length) return null;
  const displayText = textAtts.length
    ? `[附件: ${textAtts.map((a) => a.label).join(', ')}]\n${userText}`
    : userText;
  return {
    id: crypto.randomUUID(),
    userText,
    displayText,
    fullPrompt,
    thumbUrls: imgAtts.map((a) => a.previewUrl).filter(Boolean),
    imagePayload: imgAtts.map((a) => ({ data: a.data, mimeType: a.mimeType }))
  };
}

async function send(interruptNow = false) {
  if (byId('send').disabled) return;
  closePopup();
  const localCmd = !attachments.length ? detectSlashCommand(promptInput.value) : null;
  if (localCmd && localCmd.kind === 'local' && !localCmd.rest.trim()) {
    promptInput.value = '';
    autoGrowPrompt();
    refresh();
    runLocalCommandAction(localCmd.action);
    return;
  }
  const payload = captureComposerPayload();
  if (!payload) return;

  promptInput.value = '';
  autoGrowPrompt();
  attachments.length = 0;
  renderAttachments();
  notice();

  if (busy) {
    if (interruptNow) {
      messageQueue.unshift(payload);
      queuePaused = false;
      drainAfterCancel = true;
      persistCurrentWorkstate();
      renderQueueBar();
      byId('turn-status').textContent = '正在插队打断当前回复…';
      try { await window.harness.cancel(current?.session || null); } catch (err) { notice(err); }
    } else {
      messageQueue.push(payload);
      persistCurrentWorkstate();
      renderQueueBar();
    }
    refresh();
    return;
  }

  persistCurrentWorkstate();
  return dispatchTurn(payload);
}

async function dispatchTurn(payload) {
  if (!connected && !await connect()) {
    messageQueue.unshift(payload);
    renderQueueBar();
    return;
  }

  const runThread = current;
  const runSessionId = current?.session || null;

  notice();
  reply = null;
  replyRaw = '';
  resetThoughtState();
  seedGoalPlan(payload.userText);

  addMessage('user', payload.displayText, payload.thumbUrls);
  if (!runThread.turns.length) {
    runThread.title = (payload.userText || payload.displayText || '图片对话').replace(/\s+/g, ' ').slice(0, 46);
  }
  const turn = { user: payload.displayText || '[图片]', assistant: '' };
  runThread.turns.push(turn);
  updateHistory();

  busy = true;
  if (!isSmokeMode) startThinkingIndicator();
  characterState('处理中');
  byId('turn-status').textContent = '正在思考…';
  refresh();

  let stopReason = '';
  const streamed = new Promise((resolve) => { finishStreaming = resolve; });
  try {
    const response = await window.harness.send(payload.fullPrompt, payload.imagePayload, runSessionId);
    await streamed;
    stopReason = response?.stopReason || '';
    if (current === runThread) {
      if (stopReason === 'cancelled') {
        byId('turn-status').textContent = drainAfterCancel ? '已插队切换新消息' : '已停止';
      } else {
        byId('turn-status').textContent = stopReason === 'end_turn' ? '' : '本轮结束';
      }
    }
  } catch (error) {
    if (current === runThread) {
      notice(error);
      byId('turn-status').textContent = '请求失败';
    }
  } finally {
    const isStillActive = current === runThread;
    if (isStillActive) {
      finishThinkingIndicator(true);
      finishStreaming = null;
      busy = false;
      const rawAssistant = replyRaw || reply?.textContent || '';
      turn.assistant = stripGoalDirectives(rawAssistant);
      if (currentPlanEntries?.length) {
        const fin = finalizePlanEntries(currentPlanEntries, {
          stopReason,
          assistantText: rawAssistant,
          paused: planPaused
        });
        if (fin.changed) showPlan({ entries: fin.entries });
      }
      updateHistory();
      characterState(turn.assistant ? '完成' : '待机');
      void refreshGitStatus();
      if (!isSmokeMode) void refreshUsageStats(true);
      const shouldDrain = !queuePaused && messageQueue.length > 0 && connected && !changing && (stopReason !== 'cancelled' || drainAfterCancel);
      drainAfterCancel = false;
      refresh();
      if (shouldDrain) {
        const next = messageQueue.shift();
        persistCurrentWorkstate();
        renderQueueBar();
        if (next) setTimeout(() => void dispatchTurn(next), 30);
      }
    } else {
      // Finished in background while user is working in another session/project!
      const bgSlot = liveSlots.get(runThread.id) || (runSessionId ? slotBySessionId.get(runSessionId) : null);
      if (bgSlot) {
        bgSlot.busy = false;
        bgSlot.finishStreaming = null;
        bgSlot.turnStatus = stopReason === 'cancelled' ? '已停止' : '';
        const rawBg = bgSlot.replyRaw || bgSlot.reply?.textContent || '';
        turn.assistant = stripGoalDirectives(rawBg);
        if (bgSlot.planEntries?.length) {
          const fin = finalizePlanEntries(bgSlot.planEntries, {
            stopReason,
            assistantText: rawBg,
            paused: Boolean(bgSlot.planPaused)
          });
          if (fin.changed) {
            bgSlot.planEntries = fin.entries;
            const bgKey = workstateKey(runThread);
            const prevSaved = persistedWorkstates[bgKey] || {};
            persistedWorkstates[bgKey] = {
              ...prevSaved,
              plan: { entries: bgSlot.planEntries, paused: Boolean(bgSlot.planPaused), hidden: Boolean(bgSlot.planHidden) },
              updatedAt: Date.now()
            };
            try { localStorage.setItem(WORKSTATE_KEY, JSON.stringify(persistedWorkstates)); } catch {}
          }
        }
      }
      if (runThread.id) {
        const meta = getMeta(runThread.id);
        sessionMeta[runThread.id] = { ...meta, unread: true };
        saveSessionMeta();
      }
      if (!isSmokeMode) void refreshUsageStats(true);
      updateHistory();
    }
  }
}

function saveSessionMeta() {
  try { localStorage.setItem('sessionMeta', JSON.stringify(sessionMeta)); } catch {}
}

function getMeta(id) {
  return sessionMeta[id] || {};
}

function openSessionMenu(thread, anchorBtn, clientX = null, clientY = null) {
  closeContextMenu();
  activeContextSession = thread;
  const meta = getMeta(thread.id);
  byId('sact-pin-btn').textContent = meta.pinned ? '取消置顶' : '置顶';
  byId('sact-unread-btn').textContent = meta.unread ? '标记已读' : '标记未读';
  byId('sact-archive-btn').textContent = meta.archived ? '取消归档' : '归档';
  const openDirBtn = byId('sact-open-dir-btn');
  if (openDirBtn) openDirBtn.hidden = !thread.directory;
  let left;
  let top;
  if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
    left = clientX;
    top = clientY;
  } else if (anchorBtn) {
    const rect = anchorBtn.getBoundingClientRect();
    left = rect.right - 160;
    top = rect.bottom + 4;
  } else {
    left = 120;
    top = 120;
  }
  sessionMenuEl.style.left = Math.min(window.innerWidth - 200, Math.max(8, left)) + 'px';
  sessionMenuEl.style.top = Math.min(window.innerHeight - 300, Math.max(8, top)) + 'px';
  sessionMenuEl.hidden = false;
}

sessionMenuEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-sact]');
  if (!btn || !activeContextSession) return;
  const act = btn.dataset.sact;
  const target = activeContextSession;
  sessionMenuEl.hidden = true;
  const meta = { ...getMeta(target.id) };

  if (act === 'rename') {
    const row = [...byId('history').querySelectorAll('.history-item')].find((el) => el.dataset.sid === target.id);
    if (row) {
      const strong = row.querySelector('strong');
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'inline-rename-input';
      input.value = meta.title || target.title;
      input.style.cssText = 'flex:1;min-width:0;padding:2px 6px;border-radius:5px;border:1px solid var(--accent);background:#120f20;font-size:12.5px;';
      strong.replaceWith(input);
      input.focus();
      input.select();
      const commit = () => {
        const val = input.value.trim();
        if (val) {
          sessionMeta[target.id] = { ...meta, title: val };
          saveSessionMeta();
          if (current?.id === target.id) { current.title = val; byId('session-title').textContent = val; }
        }
        updateHistory();
      };
      input.addEventListener('blur', commit);
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); }
        if (ev.key === 'Escape') { input.value = ''; input.blur(); }
      });
    }
  } else if (act === 'pin') {
    sessionMeta[target.id] = { ...meta, pinned: !meta.pinned };
    saveSessionMeta();
    updateHistory();
  } else if (act === 'unread') {
    sessionMeta[target.id] = { ...meta, unread: !meta.unread };
    saveSessionMeta();
    updateHistory();
  } else if (act === 'open-dir') {
    if (target.directory) window.harness.openFolder(target.directory).catch(notice);
  } else if (act === 'copy-id') {
    navigator.clipboard?.writeText(target.session || target.id).catch(() => {});
  } else if (act === 'export') {
    let turns = target.turns || [];
    if (!turns.length && target.remote) {
      try {
        const msgs = await window.harness.readHistory(target.session);
        const md = [`# ${meta.title || target.title}`, '', ...msgs.map((m) => `### ${m.role === 'user' ? 'User' : 'Assistant'}\n${m.text}\n`)].join('\n');
        await window.harness.exportChat(meta.title || target.title, md);
        return;
      } catch (err) { notice(err); return; }
    }
    const md = [`# ${meta.title || target.title}`, '', ...turns.flatMap((t) => [`### User\n${t.user}\n`, `### Assistant\n${t.assistant}\n`])].join('\n');
    await window.harness.exportChat(meta.title || target.title, md).catch(notice);
  } else if (act === 'archive') {
    sessionMeta[target.id] = { ...meta, archived: !meta.archived };
    saveSessionMeta();
    updateHistory();
  } else if (act === 'delete') {
    if (target.remote) {
      sessionMeta[target.id] = { ...meta, hidden: true };
      saveSessionMeta();
    } else {
      threads = threads.filter((t) => t.id !== target.id);
      try { localStorage.setItem('threads', JSON.stringify(threads)); } catch {}
    }
    if (current?.id === target.id) void openThread(null);
    else updateHistory();
  }
});

byId('toggle-archived').addEventListener('click', () => {
  showArchived = !showArchived;
  byId('toggle-archived').classList.toggle('active', showArchived);
  updateHistory();
});

function getThreadRuntimeStatus(thread) {
  if (current && (thread.id === current.id || (thread.session && thread.session === current.session))) {
    return { running: busy, waitingPerm: permissions.size > 0 };
  }
  const slot = liveSlots.get(thread.id) || (thread.session ? slotBySessionId.get(thread.session) : null);
  if (slot) return { running: Boolean(slot.busy), waitingPerm: slot.permissions.size > 0 };
  return { running: false, waitingPerm: false };
}

function renderSessionRow(thread) {
  const m = getMeta(thread.id);
  const displayTitle = m.title || thread.title;
  const isSelected = Boolean(current && (thread.id === current.id || (thread.session && thread.session === current.session)));
  const rt = getThreadRuntimeStatus(thread);

  const rowWrap = document.createElement('div');
  rowWrap.className = 'history-item' + (isSelected ? ' selected' : '') + (rt.running ? ' running' : '');
  rowWrap.dataset.sid = thread.id;

  const item = document.createElement('button');
  item.className = 'history-row';
  item.type = 'button';
  item.title = thread.directory ? `${displayTitle}\n${thread.directory}` : displayTitle;
  const icon = document.createElement('span');
  icon.textContent = m.pinned ? '★' : (thread.remote ? '✦' : '◆');
  icon.setAttribute('aria-hidden', 'true');
  const title = document.createElement('strong');
  title.textContent = displayTitle;
  item.append(icon, title);

  if (rt.waitingPerm) {
    const dot = document.createElement('i');
    dot.className = 'history-perm-dot';
    dot.title = '等待权限确认';
    item.append(dot);
  } else if (rt.running) {
    const dot = document.createElement('i');
    dot.className = 'history-running-dot';
    dot.title = '后台任务运行中';
    item.append(dot);
  } else if (m.unread) {
    const dot = document.createElement('i');
    dot.className = 'history-unread-dot';
    dot.title = '有新完成的回复';
    item.append(dot);
  }

  item.addEventListener('click', () => {
    if (m.unread) { sessionMeta[thread.id] = { ...m, unread: false }; saveSessionMeta(); }
    if (thread.remote) void openRemoteSession(thread);
    else void openThread(thread).catch(notice);
  });

  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'history-more';
  more.title = '会话操作（重命名 / 置顶 / 未读 / 导出 / 归档 / 删除）';
  more.textContent = '⋯';
  more.addEventListener('click', (e) => {
    e.stopPropagation();
    openSessionMenu(thread, more);
  });

  rowWrap.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openSessionMenu(thread, null, e.clientX, e.clientY);
  });

  rowWrap.append(item, more);
  return rowWrap;
}

function updateHistory() {
  const curMeta = current ? getMeta(current.id) : {};
  byId('session-title').textContent = curMeta.title || current?.title || '新会话';
  if (current?.turns?.length) {
    threads = [current, ...threads.filter((thread) => thread.id !== current.id && thread.session !== current.session)].slice(0, 60);
    try { localStorage.setItem('threads', JSON.stringify(threads)); } catch {}
  }

  const merged = [];
  const seenSessions = new Set();
  const seenIds = new Set();
  for (const rs of remoteSessions) {
    if (!rs.sessionId || seenSessions.has(rs.sessionId)) continue;
    seenSessions.add(rs.sessionId);
    seenIds.add(rs.sessionId);
    merged.push({
      id: rs.sessionId,
      session: rs.sessionId,
      title: rs.title || '未命名会话',
      directory: rs.directory,
      updatedAt: rs.updatedAt,
      remote: true,
      turns: []
    });
  }
  for (const t of threads) {
    if ((t.session && seenSessions.has(t.session)) || seenIds.has(t.id)) continue;
    seenIds.add(t.id);
    if (t.session) seenSessions.add(t.session);
    merged.push(t);
  }
  // Also include any live background running sessions not yet persisted in threads
  for (const slot of liveSlots.values()) {
    const t = slot.thread;
    if (!t || seenIds.has(t.id) || (t.session && seenSessions.has(t.session))) continue;
    seenIds.add(t.id);
    merged.unshift(t);
  }

  const filter = byId('history-search').value.trim().toLowerCase();
  const visible = merged.filter((t) => {
    const m = getMeta(t.id);
    if (m.hidden) return false;
    if (!showArchived && m.archived) return false;
    if (showArchived && !m.archived) return false;
    const title = (m.title || t.title || '').toLowerCase();
    return !filter || title.includes(filter) || (t.directory || '').toLowerCase().includes(filter);
  });

  byId('history-count').textContent = String(visible.length);
  const list = byId('history');
  list.replaceChildren();

  // 1. Pinned conversations section (if any)
  const pinned = visible.filter((t) => getMeta(t.id).pinned);
  const unpinned = visible.filter((t) => !getMeta(t.id).pinned);
  if (pinned.length) {
    const hdr = document.createElement('div');
    hdr.className = 'history-group-title';
    hdr.textContent = '★ 已置顶';
    list.append(hdr);
    for (const thread of pinned) list.append(renderSessionRow(thread));
  }

  // 2. Group by Project Folder (big unit) -> Conversations (small unit)
  const projectMap = new Map(); // normDirKey -> { dir, label, items: [] }
  const ensureProject = (dir) => {
    const key = normDirKey(dir) || '__other__';
    if (!projectMap.has(key)) {
      const label = dir ? (dir.split(/[\\/]/).filter(Boolean).at(-1) || dir) : '其他会话';
      projectMap.set(key, { dir: dir || '', label, items: [] });
    }
    return projectMap.get(key);
  };
  if (directory && !filter) ensureProject(directory);
  for (const p of savedProjects) {
    if (!filter || p.toLowerCase().includes(filter)) ensureProject(p);
  }
  for (const thread of unpinned) {
    ensureProject(thread.directory).items.push(thread);
  }

  for (const proj of projectMap.values()) {
    if (!proj.items.length && !proj.dir) continue;
    const details = document.createElement('details');
    details.className = 'project-group';
    details.open = true;

    const head = document.createElement('summary');
    head.className = 'project-group-head';
    head.title = proj.dir || proj.label;
    head.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/></svg>';
    const nameEl = document.createElement('span');
    nameEl.className = 'project-group-name';
    nameEl.textContent = proj.label;
    const countEl = document.createElement('span');
    countEl.className = 'project-group-count';
    countEl.textContent = String(proj.items.length);
    head.append(nameEl, countEl);

    if (proj.dir) {
      head.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openProjectContextMenu(proj.dir, proj.label, e.clientX, e.clientY);
      });
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'project-new-btn';
      addBtn.title = `在项目「${proj.label}」中新建独立会话`;
      addBtn.textContent = '+';
      addBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void newSessionInProject(proj.dir);
      });
      head.append(addBtn);
    }

    const body = document.createElement('div');
    body.className = 'project-group-items';
    if (!proj.items.length) {
      const hint = document.createElement('div');
      hint.className = 'project-empty';
      hint.textContent = '点右侧 + 开始新会话';
      body.append(hint);
    } else {
      for (const thread of proj.items) body.append(renderSessionRow(thread));
    }

    details.append(head, body);
    list.append(details);
  }
  refresh();
}

function saveActiveToSlot() {
  if (!current) return;
  const hasNodes = Boolean(stack.querySelector('.message-wrap,.tool,.thought'));
  if (!busy && !connected && !hasNodes && !permissions.size && !messageQueue.length) return;

  const existing = liveSlots.get(current.id) || (current.session ? slotBySessionId.get(current.session) : null);
  const stageEl = existing?.stageEl || document.createElement('div');
  const permEl = existing?.permEl || document.createElement('div');
  stageEl.replaceChildren();
  permEl.replaceChildren();
  for (const el of [...stack.querySelectorAll('.message-wrap,.tool,.thought,.plan-card')]) {
    stageEl.append(el);
  }
  for (const card of [...byId('permissions').children]) {
    permEl.append(card);
  }

  const slot = {
    id: current.id,
    thread: current,
    sessionId: current.session || null,
    directory: current.directory || directory,
    connected,
    busy,
    options: [...activeOptions],
    tier: connMeta.tier || '',
    stageEl,
    permEl,
    reply,
    replyRaw,
    replyRaf,
    replayUserNode,
    replayUserRaw,
    thoughtNode,
    thoughtBody,
    thoughtLabelEl,
    thoughtTimeEl,
    thoughtRaw,
    thoughtStartMs,
    thoughtTimer,
    thoughtDone,
    tools: new Map(tools),
    permissions: new Map(permissions),
    planEntries: currentPlanEntries,
    planPaused,
    planHidden: byId('plan-dock').hidden,
    queue: [...messageQueue],
    queuePaused,
    drainAfterCancel,
    turnStatus: byId('turn-status').textContent,
    finishStreaming
  };

  liveSlots.set(slot.id, slot);
  if (slot.sessionId) slotBySessionId.set(slot.sessionId, slot);

  // Detach active pointers WITHOUT killing background timers or DOM nodes!
  reply = null;
  replyRaw = '';
  replyRaf = 0;
  replayUserNode = null;
  replayUserRaw = '';
  thoughtNode = null;
  thoughtBody = null;
  thoughtLabelEl = null;
  thoughtTimeEl = null;
  thoughtRaw = '';
  thoughtStartMs = 0;
  thoughtTimer = null;
  thoughtDone = false;
  tools.clear();
  permissions.clear();
  messageQueue.length = 0;
  drainAfterCancel = false;
  finishStreaming = null;
  busy = false;
  connected = false;
}

function restoreSlotToActive(slot) {
  current = slot.thread;
  reply = slot.reply;
  replyRaw = slot.replyRaw;
  replyRaf = slot.replyRaf;
  replayUserNode = slot.replayUserNode;
  replayUserRaw = slot.replayUserRaw;
  thoughtNode = slot.thoughtNode;
  thoughtBody = slot.thoughtBody;
  thoughtLabelEl = slot.thoughtLabelEl;
  thoughtTimeEl = slot.thoughtTimeEl;
  thoughtRaw = slot.thoughtRaw;
  thoughtStartMs = slot.thoughtStartMs;
  thoughtTimer = slot.thoughtTimer;
  thoughtDone = slot.thoughtDone;
  tools.clear();
  for (const [k, v] of slot.tools) tools.set(k, v);
  permissions.clear();
  for (const [k, v] of slot.permissions) permissions.set(k, v);
  messageQueue.length = 0;
  messageQueue.push(...slot.queue);
  queuePaused = Boolean(slot.queuePaused);
  planPaused = Boolean(slot.planPaused);
  drainAfterCancel = slot.drainAfterCancel;
  finishStreaming = slot.finishStreaming;
  busy = slot.busy;
  connected = slot.connected;

  stack.querySelectorAll('.message-wrap,.tool,.thought,.plan-card').forEach((el) => el.remove());
  for (const el of [...slot.stageEl.children]) stack.append(el);
  byId('permissions').replaceChildren(...slot.permEl.children);
  byId('empty').hidden = Boolean(stack.querySelector('.message-wrap,.tool,.thought'));
  byId('turn-status').textContent = slot.turnStatus || '';

  if (slot.planEntries?.length) {
    showPlan({ entries: slot.planEntries }, { persist: false });
    byId('plan-dock').hidden = Boolean(slot.planHidden);
  } else {
    clearPlanDock(false);
  }

  connMeta.tier = slot.tier || connMeta.tier;
  const tierSuffix = connMeta.tier ? ` · ${connMeta.tier}` : ' 已连接';
  setConnection(connected, connected ? `${connMeta.agent}${tierSuffix}` : (current?.session ? '继续会话' : '连接 Antigravity'));
  renderConfig(slot.options || []);
  characterState(permissions.size ? '等待确认' : (busy ? '处理中' : '待机'));
  messages.scrollTop = messages.scrollHeight;
}

async function newSessionInProject(projectDir) {
  if (changing) return;
  if (projectDir) {
    registerProject(projectDir);
    try { showDirectory(await window.harness.restoreWorkspace(projectDir)); } catch { showDirectory(projectDir); }
  }
  await openThread(null, projectDir || directory);
}

function draftKeyOf(t) {
  return t?.session || t?.id || '__new__';
}

async function openRemoteSession(remote) {
  if (changing) return;
  if (current?.session === remote.session && (connected || busy)) return;

  if (current) {
    sessionDrafts.set(draftKeyOf(current), promptInput.value);
    persistCurrentWorkstate();
    saveActiveToSlot();
  }

  // Instant 0ms restore if this session is already live in memory (e.g. running in background!)
  const existingSlot = liveSlots.get(remote.session) || slotBySessionId.get(remote.session);
  if (existingSlot) {
    restoreSlotToActive(existingSlot);
    promptInput.value = sessionDrafts.get(draftKeyOf(current)) ?? '';
    autoGrowPrompt();
    if (existingSlot.directory) {
      try { showDirectory(await window.harness.restoreWorkspace(existingSlot.directory)); } catch {}
    }
    updateHistory();
    if (existingSlot.connected && existingSlot.sessionId) {
      await window.harness.connect(existingSlot.sessionId, existingSlot.directory || directory, 'load', true).catch(() => {});
    }
    promptInput.focus();
    return;
  }

  current = { id: remote.session, session: remote.session, title: remote.title, directory: remote.directory, turns: [], remote: true };
  reply = null;
  replyRaw = '';
  replayUserNode = null;
  replayUserRaw = '';
  messageQueue.length = 0;
  drainAfterCancel = false;
  renderQueueBar();
  clearPlanDock();
  resetThoughtState();
  tools.clear();
  permissions.clear();
  byId('permissions').replaceChildren();
  stack.querySelectorAll('.message-wrap,.tool,.thought,.plan-card').forEach((element) => element.remove());
  promptInput.value = sessionDrafts.get(draftKeyOf(current)) ?? '';
  restorePersistedWorkstate(workstateKey(current), { restoreDraft: !promptInput.value });
  autoGrowPrompt();
  attachments.length = 0;
  renderAttachments();
  notice();

  // 1. Instant local transcript render (< 20ms!) — includes historical thinking chains!
  let hasLocal = false;
  try {
    const localMsgs = await window.harness.readHistory(remote.session);
    if (Array.isArray(localMsgs) && localMsgs.length) {
      hasLocal = true;
      byId('empty').hidden = true;
      for (const msg of localMsgs) {
        if (msg.role === 'thought') createThoughtCard(false, msg.text);
        else addMessage(msg.role === 'user' ? 'user' : 'agent', msg.text);
      }
      messages.scrollTop = messages.scrollHeight;
    }
  } catch {}

  if (!hasLocal) {
    byId('empty').hidden = true;
    byId('turn-status').textContent = '正在加载会话…';
  } else {
    byId('turn-status').textContent = '同步内核会话中…';
  }

  if (remote.directory) {
    try { showDirectory(await window.harness.restoreWorkspace(remote.directory)); } catch {}
  }
  updateHistory();

  // 2. Reuse idle warm ACP process (or spawn independent one if another session is busy!)
  const ok = await connect('load', hasLocal);
  if (ok && !stack.querySelector('.message-wrap')) {
    byId('empty').hidden = false;
  }
  if (ok && /加载|同步/.test(byId('turn-status').textContent)) {
    byId('turn-status').textContent = '';
  }
  promptInput.focus();
}

async function openThread(thread, targetDirectory = null) {
  if (changing || (thread && thread === current) || (thread?.directory && thread.directory !== directory && !canLeaveWorkspace())) return;
  const prevThread = current;
  const prevBusy = busy;
  const prevConnected = connected;

  if (prevThread) {
    if (thread) sessionDrafts.set(draftKeyOf(prevThread), promptInput.value);
    persistCurrentWorkstate(workstateKey(prevThread));
    saveActiveToSlot();
  }

  // Instant 0ms restore if switching back to a live/background session slot!
  if (thread) {
    const existingSlot = liveSlots.get(thread.id) || (thread.session ? slotBySessionId.get(thread.session) : null);
    if (existingSlot) {
      restoreSlotToActive(existingSlot);
      promptInput.value = sessionDrafts.get(draftKeyOf(thread)) ?? '';
      autoGrowPrompt();
      if (thread.directory) {
        try { showDirectory(await window.harness.restoreWorkspace(thread.directory)); } catch {}
      }
      if (existingSlot.connected && existingSlot.sessionId) {
        await window.harness.connect(existingSlot.sessionId, existingSlot.directory || directory, 'auto', true).catch(() => {});
      }
      updateHistory();
      promptInput.focus();
      return;
    }
  }

  // Never kill a busy background session! Only disconnect an idle previous session in smoke mode.
  const keepWarmNew = !thread && (prevConnected || prevBusy) && !isSmokeMode && !isLiveMode;
  if (!keepWarmNew && !prevBusy && prevThread?.session && isSmokeMode && !thread) {
    changing = true;
    refresh();
    try { await window.harness.disconnect(prevThread.session); }
    catch {}
    finally { changing = false; }
  }

  current = thread;
  reply = null;
  replyRaw = '';
  busy = false;
  connected = false;
  messageQueue.length = 0;
  drainAfterCancel = false;
  renderQueueBar();
  clearPlanDock();
  resetThoughtState();
  tools.clear();
  permissions.clear();
  byId('permissions').replaceChildren();
  stack.querySelectorAll('.message-wrap,.tool,.thought,.plan-card').forEach((element) => element.remove());
  byId('empty').hidden = false;
  // Clicking "+ 新建会话" (thread === null) preserves any unsent draft & attachments the user already typed!
  if (thread) {
    promptInput.value = sessionDrafts.get(draftKeyOf(thread)) ?? '';
    attachments.length = 0;
    renderAttachments();
    restorePersistedWorkstate(workstateKey(thread), { restoreDraft: !promptInput.value });
  }
  autoGrowPrompt();
  notice();
  byId('turn-status').textContent = '';
  for (const turn of thread?.turns ?? []) {
    addMessage('user', turn.user);
    if (turn.assistant) addMessage('agent', turn.assistant);
  }
  if (thread?.directory) showDirectory(await window.harness.restoreWorkspace(thread.directory));
  else if (targetDirectory) {
    try { showDirectory(await window.harness.restoreWorkspace(targetDirectory)); } catch { showDirectory(targetDirectory); }
  } else if (!directory && !keepWarmNew) {
    await window.harness.initial().then(({ directory: initial }) => showDirectory(initial));
  }

  if (keepWarmNew) {
    setConnection(false, '连接中…');
    updateHistory();
    void connect('new');
  } else {
    setConnection(false, thread?.session ? '继续会话' : '连接 Antigravity');
    renderConfig([]);
    characterState('待机');
    updateHistory();
  }
  promptInput.focus();
}

// Connection Pill & Popover Interactions
byId('connect').addEventListener('click', (e) => {
  e.stopPropagation();
  if (connected) {
    connPopover.hidden = !connPopover.hidden;
    updateConnPopover();
  } else {
    void connectOrChoose();
  }
});
document.addEventListener('click', (e) => {
  if (!connPopover.hidden && !e.target.closest('.conn-wrap')) connPopover.hidden = true;
  if (!addCtxMenu.hidden && !e.target.closest('#add-context-menu') && !e.target.closest('#add-context-btn')) addCtxMenu.hidden = true;
  if (!permModeMenu.hidden && !e.target.closest('#perm-mode-menu') && !e.target.closest('#perm-mode-btn')) permModeMenu.hidden = true;
  if (!sessionMenuEl.hidden && !e.target.closest('#session-menu') && !e.target.closest('.history-more')) sessionMenuEl.hidden = true;
});
byId('conn-pop-reconnect').addEventListener('click', () => { connPopover.hidden = true; void connectOrChoose(); });
byId('conn-pop-disconnect').addEventListener('click', () => { connPopover.hidden = true; void window.harness.disconnect(current?.session || null).catch(notice); });
byId('conn-pop-login').addEventListener('click', () => { connPopover.hidden = true; void window.harness.cliLogin().catch(notice); });
byId('conn-pop-eco').addEventListener('click', () => openEcoDialog('kernel'));

byId('hero-connect-btn').addEventListener('click', () => void connectOrChoose());
byId('hero-login-btn').addEventListener('click', () => void window.harness.cliLogin().catch(notice));

// Starter cards on empty hero
for (const card of document.querySelectorAll('.starter-card')) {
  card.addEventListener('click', () => {
    if (card.dataset.action === 'workbench') { toggleWorkbench(true); return; }
    if (card.dataset.action === 'eco') { openEcoDialog('mcp'); return; }
    if (card.dataset.prompt) {
      const skill = (ecosystem.skills || []).find((s) => s.command === card.dataset.prompt.trim());
      promptInput.value = skill ? skill.prompt + '\n' : card.dataset.prompt;
      refresh();
      promptInput.focus();
    }
  });
}

// Export current chat to Markdown (works for both local & synced Antigravity sessions!)
byId('export-chat').addEventListener('click', async () => {
  const domMsgs = [...stack.querySelectorAll('.message')].map((el) => ({
    role: el.classList.contains('user') ? 'User' : 'Assistant',
    text: el.dataset.raw || el.textContent || ''
  })).filter((m) => m.text.trim());
  if (!domMsgs.length && !current?.turns?.length) {
    notice('当前会话还没有可导出的内容。');
    return;
  }
  const title = (current && getMeta(current.id).title) || current?.title || 'Hachimi 对话记录';
  const body = domMsgs.length
    ? domMsgs.flatMap((m) => [`### ${m.role}`, m.text, ''])
    : current.turns.flatMap((t, idx) => [`## Round ${idx + 1}`, '', '### User', t.user, '', '### Assistant', t.assistant || '_（无回复）_', '']);
  const md = [`# ${title}`, '', `> 工作区：\`${current?.directory || directory || '未指定'}\``, '', ...body].join('\n');
  try { await window.harness.exportChat(title, md); }
  catch (err) { notice(err); }
});

// Auto-growing textarea + Drag & Drop + Floating Scroll-to-Bottom
function autoGrowPrompt() {
  promptInput.style.height = 'auto';
  const next = Math.min(200, Math.max(44, promptInput.scrollHeight));
  promptInput.style.height = next + 'px';
}

const scrollBtn = byId('scroll-bottom-btn');
messages.addEventListener('scroll', () => {
  const far = messages.scrollHeight - messages.scrollTop - messages.clientHeight > 160;
  scrollBtn.hidden = !far;
});
scrollBtn.addEventListener('click', () => {
  messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' });
});

const convMain = document.querySelector('.conversation');
const dropOverlay = byId('drop-overlay');
let dragDepth = 0;
convMain.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  dropOverlay.hidden = false;
});
convMain.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
});
convMain.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
convMain.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  for (const f of [...(e.dataTransfer?.files ?? [])].slice(0, 6)) {
    if (f.type.startsWith('image/')) {
      await addImageFile(f).catch(notice);
    } else if (f.size <= 512 * 1024) {
      try {
        const text = await f.text();
        if (!text.includes('\0')) {
          addTextAttachment(f.name, `以下是拖入文件 \`${f.name}\` 的内容：\n\`\`\`\n${text.slice(0, 14000)}\n\`\`\``);
        }
      } catch {}
    }
  }
  promptInput.focus();
});

byId('shortcuts-close').addEventListener('click', () => byId('shortcuts-dialog').close());

byId('add-project').addEventListener('click', async () => {
  try {
    const picked = await window.harness.choose();
    if (picked) {
      registerProject(picked);
      await newSessionInProject(picked);
    }
  } catch (err) { notice(err); }
});
byId('sync-sessions').addEventListener('click', () => void syncRemoteSessions());
byId('history-search').addEventListener('input', updateHistory);
byId('open-folder').addEventListener('click', () => window.harness.openFolder().catch(notice));
byId('folder').addEventListener('click', async () => {
  if (!canLeaveWorkspace()) return;
  try {
    const result = await window.harness.choose();
    if (result && result !== directory) {
      registerProject(result);
      await newSessionInProject(result);
    }
  } catch (error) { notice(error); }
});
byId('new-session').addEventListener('click', () => openThread(null, directory).catch(notice));
byId('composer').addEventListener('submit', (event) => { event.preventDefault(); void send(false); });
byId('cancel').addEventListener('click', () => {
  drainAfterCancel = false;
  window.harness.cancel(current?.session || null).catch(notice);
});

promptInput.addEventListener('input', () => {
  autoGrowPrompt();
  persistCurrentWorkstate();
  refresh();
  void updateComposerPopup();
});

promptInput.addEventListener('keydown', (event) => {
  if (popupMode && popupItems.length) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      popupIndex = (popupIndex + 1) % popupItems.length;
      renderPopup();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      popupIndex = (popupIndex - 1 + popupItems.length) % popupItems.length;
      renderPopup();
      return;
    }
    if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
      event.preventDefault();
      void applyPopupItem(popupItems[popupIndex]);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closePopup();
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send(Boolean(event.ctrlKey || event.metaKey));
  }
});

// Click outside any modal dialog backdrop to close it
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (event) => {
    if (event.target === dlg) dlg.close();
  });
}

byId('folder').addEventListener('contextmenu', (e) => {
  if (!directory) return;
  e.preventDefault();
  e.stopPropagation();
  const label = directory.split(/[\\/]/).filter(Boolean).at(-1) || directory;
  openProjectContextMenu(directory, label, e.clientX, e.clientY);
});

// Unified context menu for links, file links, chat messages, and editable text inputs
document.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented) return;
  const target = e.target;
  if (!target) return;

  const fileLink = target.closest?.('.md-file-link');
  if (fileLink) {
    e.preventDefault();
    const href = fileLink.dataset.href || fileLink.title || '';
    if (!href) return;
    openContextMenu(e.clientX, e.clientY, [
      { label: '在代码工作台打开', action: () => window.onMarkdownFileLink(href, 'workbench') },
      { label: '用系统默认程序打开', action: () => window.onMarkdownFileLink(href, 'external') },
      { label: '在资源管理器中定位', action: () => window.onMarkdownFileLink(href, 'reveal') },
      { label: '在外部编辑器打开', action: () => window.harness.openInEditor(href) },
      'sep',
      { label: '复制文件链接 / 路径', action: () => copyText(href) }
    ]);
    return;
  }

  const extLink = target.closest?.('.md-link');
  if (extLink) {
    e.preventDefault();
    const href = extLink.dataset.href || extLink.title || '';
    if (!href) return;
    openContextMenu(e.clientX, e.clientY, [
      { label: '在默认浏览器中打开', action: () => window.harness.openExternal(href) },
      { label: '复制链接地址', action: () => copyText(href) }
    ]);
    return;
  }

  const isEditable = Boolean(target.closest?.('textarea, input:not([type="checkbox"]):not([type="range"]):not([type="file"])'));
  const sel = window.getSelection?.()?.toString?.() || '';
  if (isEditable) {
    e.preventDefault();
    const el = target.closest('textarea, input');
    const hasSel = Boolean(sel) || (typeof el.selectionStart === 'number' && el.selectionEnd > el.selectionStart);
    void window.harness.showEditMenu({ hasSelection: hasSel, isEditable: true });
    return;
  }

  const msgEl = target.closest?.('.message');
  if (msgEl) {
    e.preventDefault();
    const raw = msgEl.dataset.raw || msgEl.textContent || '';
    openContextMenu(e.clientX, e.clientY, [
      sel ? { label: '复制选中文本', action: () => copyText(sel) } : null,
      { label: '复制整条消息', action: () => copyText(raw) },
      {
        label: sel ? '引用选中内容到输入框' : '引用此消息到输入框',
        action: () => {
          const quoteSrc = (sel || raw).trim().slice(0, 600);
          const quoted = quoteSrc.split('\n').map((l) => '> ' + l).join('\n') + '\n\n';
          promptInput.value = quoted + promptInput.value;
          autoGrowPrompt();
          refresh();
          promptInput.focus();
        }
      }
    ]);
    return;
  }

  if (sel) {
    e.preventDefault();
    void window.harness.showEditMenu({ hasSelection: true, isEditable: false });
  }
});

// Unified Escape handler (capture phase) for ALL popovers, floating menus, and modal dialogs
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.isComposing) return;
  if (event.target?.closest?.('.inline-create, .inline-rename-input')) return;

  if (!composerPopup.hidden) {
    event.preventDefault();
    event.stopPropagation();
    closePopup();
    return;
  }
  const popovers = [ctxMenuEl, sessionMenuEl, addCtxMenu, permModeMenu, connPopover];
  const openPopover = popovers.find((el) => el && !el.hidden);
  if (openPopover) {
    event.preventDefault();
    event.stopPropagation();
    openPopover.hidden = true;
    return;
  }
  const openDialogs = [...document.querySelectorAll('dialog[open]')];
  if (openDialogs.length) {
    event.preventDefault();
    event.stopPropagation();
    openDialogs.at(-1).close();
  }
}, true);

// Volumetric Glass Cursor Specular & Iridescent Rim Follower (60fps rAF-throttled)
(() => {
  const GLASS_SELECTOR = '.composer, .starter-card, .quota-card, .discover-card, .prism-btn, .message.user, .message.agent';
  let lastLit = null;
  let rafId = 0;
  let lastX = -500;
  let lastY = -500;
  let lastTarget = null;

  const paint = () => {
    rafId = 0;
    if (document.body.classList.contains('still') || document.body.classList.contains('resizing')) return;
    document.documentElement.style.setProperty('--gx', lastX + 'px');
    document.documentElement.style.setProperty('--gy', lastY + 'px');
    document.body.classList.add('cursor-active');
    const surface = lastTarget?.closest?.(GLASS_SELECTOR) || null;
    if (lastLit && lastLit !== surface) {
      lastLit.classList.remove('glass-lit');
    }
    if (surface) {
      const rect = surface.getBoundingClientRect();
      surface.style.setProperty('--mx', (lastX - rect.left) + 'px');
      surface.style.setProperty('--my', (lastY - rect.top) + 'px');
      surface.classList.add('glass-lit');
      lastLit = surface;
    } else {
      lastLit = null;
    }
  };

  window.addEventListener('pointermove', (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    lastTarget = e.target;
    if (!rafId) rafId = requestAnimationFrame(paint);
  }, { passive: true });

  document.addEventListener('pointerleave', () => {
    document.body.classList.remove('cursor-active');
    if (lastLit) { lastLit.classList.remove('glass-lit'); lastLit = null; }
  });
})();

// Global shortcuts
window.addEventListener('keydown', (event) => {
  if (event.ctrlKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    void openPalette();
  } else if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'e') {
    event.preventDefault();
    toggleWorkbench();
  } else if (event.ctrlKey && event.key.toLowerCase() === 'b') {
    event.preventDefault();
    toggleSidebar();
  } else if (event.ctrlKey && event.key === '`') {
    event.preventDefault();
    toggleTerminal();
  } else if (event.ctrlKey && event.key.toLowerCase() === 'n') {
    event.preventDefault();
    void openThread(null).catch(notice);
  } else if (event.ctrlKey && event.key === '/') {
    event.preventDefault();
    const dlg = byId('shortcuts-dialog');
    if (dlg.open) dlg.close();
    else dlg.showModal();
  }
});

const ready = Promise.all([
  window.harness.initial(),
  window.harness.getEcosystem().catch(() => ecosystem)
]).then(async ([initInfo, eco]) => {
  isSmokeMode = Boolean(initInfo.smoke);
  isLiveMode = Boolean(initInfo.liveTest);
  ecosystem = eco;
  renderEcoPanels();
  applyAppearance();
  let initial = initInfo.directory;
  if (!isSmokeMode && !isLiveMode) {
    try {
      const last = localStorage.getItem('last-workspace');
      if (last) initial = await window.harness.restoreWorkspace(last);
    } catch {}
  }
  showDirectory(initial);
  updateHistory();
  if (!isSmokeMode && !isLiveMode) {
    restorePersistedWorkstate('__new__', { restoreDraft: true });
    refresh();
    try {
      const cachedQuota = JSON.parse(localStorage.getItem(QUOTA_CACHE_KEY) ?? 'null');
      if (cachedQuota?.synced) {
        cloudQuota = { ...cachedQuota, stale: true };
        updateQuotaCard();
      }
    } catch {}
    void checkCliStatus();
    void refreshUsageStats(false);
    if (ecosystem.cli?.autoConnect !== false) {
      void connect('auto');
    } else {
      void syncRemoteSessions();
    }
  } else if (isLiveMode) {
    void refreshUsageStats(true);
  }
}).catch(notice);

// ============================================================
// Automated Smoke & Live Tests
// ============================================================
async function waitFor(fn) {
  for (let i = 0; i < 80; i++) {
    const result = fn();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('测试等待超时');
}

window.runSmoke = async () => {
  await ready;
  byId('code-toggle').click();
  const readme = await waitFor(() => [...byId('file-tree').querySelectorAll('button')].find((button) => button.textContent.includes('README.md')));
  readme.click();
  await waitFor(() => !editor.disabled && editor.value.includes('Hachimi'));
  const workbenchOpens = !workbench.hidden && byId('file-save').disabled;
  byId('wb-close').click();
  const workbenchCloses = workbench.hidden;
  if (!await connect()) return { passed: false, error: byId('notice').textContent };
  const model = byId('configuration').querySelector('select');
  model.value = 'neon';
  model.dispatchEvent(new Event('change'));
  await waitFor(() => !changing);
  const modelPlaceholder = promptInput.placeholder.startsWith('给 Gemini 4 Neon 发消息');
  promptInput.value = '测试工具进度和权限确认';
  refresh();
  const pending = send();
  const approve = await waitFor(() => reply?.textContent === '已收到' && document.querySelector('.permission button'));
  const asking = byId('character').getAttribute('src').endsWith('/asking.webp');
  const partial = reply?.textContent === '已收到';
  // Test queueing while busy (send button stays enabled & queues into #queue-bar)
  promptInput.value = '插队测试消息';
  refresh();
  const canQueueWhileBusy = !byId('send').disabled;
  await send(false);
  const queuedRendered = !byId('queue-bar').hidden && byId('queue-bar').querySelectorAll('.queue-item').length === 1;
  messageQueue.length = 0;
  renderQueueBar();
  const queueWorks = canQueueWhileBusy && queuedRendered && byId('queue-bar').hidden;
  // Test TRUE multi-tasking: create a fresh session while Session 1 is still running, then switch back!
  const runningThread = current;
  const newBtnUnlockedWhileBusy = !byId('new-session').disabled;
  await openThread(null);
  const bgRunningBadge = Boolean(byId('history').querySelector('.history-perm-dot, .history-running-dot'));
  const secondSessionIdle = !busy && current !== runningThread;
  await openThread(runningThread);
  const restoredWhileBusy = busy && reply?.textContent === '已收到' && Boolean(document.querySelector('.permission button'));
  const multiTaskNewSession = newBtnUnlockedWhileBusy && bgRunningBadge && secondSessionIdle && restoredWhileBusy;
  const projectHierarchy = Boolean(byId('history').querySelector('.project-group .project-new-btn'));
  document.querySelector('.permission button').click();
  await pending;
  await waitFor(() => reply?.textContent === '已收到。审批已处理。' && !permissions.size);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const ribbon = document.querySelector('.aurora .ribbon');
  const position = getComputedStyle(ribbon).translate;
  await new Promise((resolve) => setTimeout(resolve, 180));
  const portrait = byId('portrait');
  await waitFor(() => portrait.complete && portrait.naturalWidth > portrait.naturalHeight);
  const startingStyle = portraitStyle.value;
  for (const style of Object.keys(portraits)) {
    portraitStyle.value = style;
    portraitStyle.dispatchEvent(new Event('change'));
    await waitFor(() => portrait.getAttribute('src') === portraits[style] && portrait.complete && portrait.naturalWidth > portrait.naturalHeight);
  }
  portraitStyle.value = startingStyle;
  portraitStyle.dispatchEvent(new Event('change'));
  const adjustedOpacity = byId('portrait-opacity');
  const previousOpacity = adjustedOpacity.value;
  adjustedOpacity.value = 0;
  adjustedOpacity.dispatchEvent(new Event('input'));
  const portraitHidden = getComputedStyle(portrait).opacity === '0';
  adjustedOpacity.value = previousOpacity;
  adjustedOpacity.dispatchEvent(new Event('input'));
  const portraitFaded = Number(getComputedStyle(portrait).opacity) > 0 && Number(getComputedStyle(portrait).opacity) < 0.3;
  const result = {
    streamed: partial && reply?.textContent === '已收到。审批已处理。',
    model: byId('configuration').querySelector('select').value,
    tool: stack.querySelector('.tool')?.textContent.includes('完成'),
    permissionCleared: !permissions.size,
    character: await waitFor(() => byId('character').complete && byId('character').naturalWidth > 0),
    asking,
    workbenchOpens,
    workbenchCloses,
    modelPlaceholder,
    queueWorks,
    multiTaskNewSession,
    projectHierarchy,
    portraitSwitch: portrait.getAttribute('src') === portraits[startingStyle],
    portraitHidden,
    portraitFaded,
    animatedRainbow: position !== 'none' && getComputedStyle(ribbon).translate !== position,
    saved: threads[0]?.turns[0]?.assistant === '已收到。审批已处理。'
  };
  const oldThread = current;
  await openThread(null);
  await openThread(oldThread);
  result.restored = stack.querySelector('.message.agent')?.textContent === '已收到。审批已处理。' && await connect();
  openEcoDialog('discover');
  result.communityDiscover = await waitFor(() => byId('discover-grid').querySelectorAll('.discover-card').length >= 4);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  const ecoClosedByEsc = !byId('eco-dialog').open;
  byId('settings').showModal();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  const settingsClosedByEsc = !byId('settings').open;
  addCtxMenu.hidden = false;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  const popoverClosedByEsc = addCtxMenu.hidden;
  result.escClosesDialogs = ecoClosedByEsc && settingsClosedByEsc && popoverClosedByEsc;
  showPlan({ entries: [{ content: '分析需求', status: 'completed' }, { content: '置顶展示目标与计划', status: 'in_progress' }] });
  result.planDockWorks = !byId('plan-dock').hidden && byId('plan-dock-count').textContent === '1 / 2' && byId('plan-dock-title').textContent.includes('置顶展示目标与计划');
  // Verify plan pause, persistence across restarts, and quota warning highlight
  byId('plan-dock-pause').click();
  const planPausedOk = byId('plan-dock').classList.contains('paused') && byId('plan-dock-pause').textContent === '继续';
  const savedWork = JSON.parse(localStorage.getItem(WORKSTATE_KEY) ?? '{}')[workstateKey()];
  const persistedOk = Boolean(savedWork?.plan?.paused && savedWork.plan.entries?.length === 2);
  result.planEditPausePersist = planPausedOk && persistedOk;
  // Verify manual 1-click finish, seeded /goal auto-completion, and GOAL_COMPLETE directive stripping
  byId('plan-dock-done').click();
  const manualDoneOk = byId('plan-dock').classList.contains('all-done') && byId('plan-dock-count').textContent === '2 / 2';
  seedGoalPlan('/goal 完成最终交付验收');
  const finSeed = finalizePlanEntries(currentPlanEntries, { stopReason: 'end_turn', assistantText: '全部完成 <!-- GOAL_COMPLETE -->' });
  const seedAutoDoneOk = finSeed.changed && finSeed.entries.every((e) => e.status === 'completed') && stripGoalDirectives('全部完成 <!-- GOAL_COMPLETE -->') === '全部完成';
  result.goalAutoCompletes = manualDoneOk && seedAutoDoneOk;
  clearPlanDock(true);
  // Verify programmatic maximize -> unmaximize toggle and UI sync
  const wasMax = await window.harness.winIsMaximized();
  const afterMax = await window.harness.winMaximize();
  applyWinMaximizedUI(afterMax);
  const maxClassOk = afterMax !== wasMax && document.body.classList.contains('maximized') === afterMax;
  const afterRestore = await window.harness.winMaximize();
  applyWinMaximizedUI(afterRestore);
  result.windowMaximizeToggle = maxClassOk && afterRestore === wasMax && document.body.classList.contains('maximized') === wasMax;
  notice('⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1m15s.');
  result.quotaAlertHighlight = !byId('notice').hidden && byId('notice').classList.contains('alert-warn') && byId('notice').textContent.includes('1m15s');
  notice('');
  await Promise.all([
    document.fonts.load('500 14px "Google Sans Flex"'),
    document.fonts.load('500 13px "Google Sans Code"')
  ]);
  const rootStyle = getComputedStyle(document.documentElement);
  result.fontsConfigured = rootStyle.getPropertyValue('--font-sans').includes('Google Sans Flex')
    && rootStyle.getPropertyValue('--font-mono').includes('Google Sans Code')
    && document.fonts.check('500 14px "Google Sans Flex"')
    && document.fonts.check('500 13px "Google Sans Code"');
  // Verify project repo right-click context menu & Escape dismissal
  const projHead = byId('history').querySelector('.project-group-head');
  projHead?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
  const projCtxShown = !ctxMenuEl.hidden && ctxMenuEl.textContent.includes('在资源管理器中打开') && ctxMenuEl.textContent.includes('在外部编辑器打开');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  result.projectContextMenu = projCtxShown && ctxMenuEl.hidden;
  // Verify editor toolbar external-open and reveal buttons exist
  result.editorExternalButtons = Boolean(byId('file-open-ext') && byId('file-reveal'));
  // Verify interactive ACP ask_question card renders clickable options & fills composer
  const qaHost = document.createElement('div');
  window.renderMarkdown(qaHost, '请选择默认方案?\n- [1] (Recommended) 方案 A `package.json`\n- [2] 方案 B');
  const firstOpt = qaHost.querySelector('.qa-option');
  firstOpt?.click();
  const fillBtn = [...qaHost.querySelectorAll('.qa-footer button')].find((b) => b.textContent.includes('填入输入框'));
  promptInput.value = '';
  fillBtn?.click();
  result.interactiveQaCard = Boolean(qaHost.querySelector('.qa-card') && firstOpt?.classList.contains('selected') && promptInput.value.includes('[1] 方案 A'));
  // Verify slash autocomplete preserves trailing text and lights up active command highlight
  promptInput.value = '/go 帮我优化布局';
  promptInput.setSelectionRange(3, 3);
  await updateComposerPopup();
  const goalItem = popupItems.find((it) => it.nativeCmd === 'goal');
  if (goalItem) await applyPopupItem(goalItem);
  result.slashPreservesText = promptInput.value === '/goal 帮我优化布局' && !byId('active-cmd-bar').hidden && byId('composer').classList.contains('has-active-cmd');
  // Verify "+ 新建会话" preserves unsent draft in the composer
  await openThread(null);
  result.newSessionKeepsDraft = promptInput.value === '/goal 帮我优化布局';
  promptInput.value = '';
  refresh();
  return { passed: result.model === 'neon' && Object.entries(result).every(([key, value]) => key === 'model' || value === true), ...result };
};

window.runLiveTest = async () => {
  await ready;
  if (!await connect()) return { passed: false, error: byId('notice').textContent };
  const selects = [...byId('configuration').querySelectorAll('select')];
  const model = selects.find((menu) => [...menu.options].some((option) => /gemini 4 neon/i.test(option.textContent)));
  const neon = [...model?.options ?? []].find((option) => /^gemini 4 neon$/i.test(option.textContent));
  if (!neon) return { passed: false, error: '官方 ACP 未提供 Neon' };
  model.value = neon.value;
  model.dispatchEvent(new Event('change'));
  await waitFor(() => !changing);
  promptInput.value = 'Reply with exactly ACP_OK. Do not use tools.';
  refresh();
  const pending = send();
  const waitTimeout = setTimeout(() => window.harness.cancel().catch(() => {}), 45000);
  try { await pending; } finally { clearTimeout(waitTimeout); }
  const received = reply?.textContent.trim() === 'ACP_OK';
  const selected = [...byId('configuration').querySelectorAll('select')].some((item) => item.value === neon.value);
  const quota = await refreshUsageStats(true);
  const quotaSynced = Boolean(quota?.synced && quota?.summary?.gemini5h && quota?.summary?.geminiWeekly);
  byId('quota-card').open = true;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return {
    passed: received && selected && quotaSynced,
    received,
    selected,
    quotaSynced,
    quota: {
      gemini5h: quota?.summary?.gemini5h?.percent ?? null,
      geminiWeekly: quota?.summary?.geminiWeekly?.percent ?? null,
      claude5h: quota?.summary?.claude5h?.percent ?? null,
      claudeWeekly: quota?.summary?.claudeWeekly?.percent ?? null
    },
    tier: connMeta.tier,
    version: connMeta.version,
    error: byId('notice').textContent || quota?.error || ''
  };
};
