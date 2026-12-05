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
  'cursor-glow': true,
  'sound-done': true,
  'sound-attention': true,
  'desktop-notify': true,
  'stt-url': '',
  'stt-key': '',
  'stt-model': '',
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
  '完成': 'happy',
  '出错': 'error',
  '警告': 'error'
};
for (const p of Object.values(poses)) {
  const preload = new Image();
  preload.src = 'assets/crosspet/' + p + '.webp';
}
let pose = 'idle';
let activeTurnErrored = false;
let lastTurnPayload = null;
let cliLoginAutoReconnect = false;

function classifySystemAlert(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const isQuota = /quota reached|rate limit|limit reached|upgrade your subscription|insufficient credits|resource_exhausted|\b429\b/i.test(text);
  const isWarnPrefix = /^\s*[⚠⚠️]/.test(text);
  const isNetErr = /^(?:there was a network issue|error invoking remote method|acp 请求超时|connection refused|failed to fetch|request failed)/i.test(text);
  if (!isQuota && !isWarnPrefix && !isNetErr) return null;
  const resetMatch = text.match(/resets?\s+in\s+([0-9dhms\s]+)/i);
  const resetHint = resetMatch ? `预计 ${resetMatch[1].trim()} 后重置` : '';
  return {
    kind: 'warn',
    isQuota,
    isNetErr: isNetErr || /network issue|tls handshake|timeout|断连|连接/i.test(text),
    title: isQuota ? '模型额度已达上限' : '系统警告提示',
    resetHint,
    raw: text
  };
}

function appendNetDiagnosticButtons(acts) {
  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'plan-act-btn';
  retryBtn.textContent = '↻ 重置连接并重试';
  retryBtn.title = '重新读取当前系统代理并重启 ACP 连接，若上一条已发送则自动重试';
  retryBtn.addEventListener('click', () => void resetAndRetryLastTurn());

  const diagBtn = document.createElement('button');
  diagBtn.type = 'button';
  diagBtn.className = 'plan-act-btn';
  diagBtn.textContent = '查看诊断日志';
  diagBtn.title = '在右侧面板查看当前代理、ACP stderr 与服务端报错日志';
  diagBtn.addEventListener('click', () => void openAcpDiagnosticsPreview());

  acts.append(retryBtn, diagBtn);
}

function notice(error) {
  const element = byId('notice');
  const raw = String(error?.message ?? error ?? '').trim();
  element.replaceChildren();
  element.classList.remove('alert-warn');
  if (!raw) {
    element.hidden = true;
    if (!busy && pose === 'error') {
      activeTurnErrored = false;
      characterState('待机');
    }
    return;
  }
  const alert = classifySystemAlert(raw);
  const needsNetDiag = Boolean(alert?.isNetErr) || /acp|network|timeout|超时|proxy|代理|connection/i.test(raw);
  const isCliUpdateFail = /CLI 自动更新失败|4 倍用量/i.test(raw);
  element.hidden = false;
  if (!alert) {
    const inner = document.createElement('div');
    inner.className = 'notice-inner';
    const body = document.createElement('div');
    body.className = 'notice-body notice-text';
    body.textContent = raw;
    const acts = document.createElement('div');
    acts.className = 'notice-acts';
    if (needsNetDiag) appendNetDiagnosticButtons(acts);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tb-icon-btn sm';
    close.textContent = '×';
    close.title = '关闭提示';
    close.addEventListener('click', () => notice(''));
    acts.append(close);
    inner.append(body, acts);
    element.append(inner);
    if (!busy) characterState('出错');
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
  if (isCliUpdateFail) {
    const updBtn = document.createElement('button');
    updBtn.type = 'button';
    updBtn.className = 'plan-act-btn';
    updBtn.textContent = '↻ 重试更新';
    updBtn.addEventListener('click', () => void triggerCliUpdate(true));
    acts.append(updBtn);
  }
  if (alert.isQuota) {
    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'plan-act-btn';
    syncBtn.textContent = '↻ 刷新额度';
    syncBtn.addEventListener('click', () => void refreshUsageStats(true));
    acts.append(syncBtn);
  }
  if (needsNetDiag) appendNetDiagnosticButtons(acts);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'tb-icon-btn sm';
  close.textContent = '×';
  close.title = '关闭提示';
  close.addEventListener('click', () => notice(''));
  acts.append(close);

  inner.append(ico, body, acts);
  element.append(inner);
  if (!busy) characterState('出错');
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
  let lastW = window.innerWidth;
  let lastH = window.innerHeight;
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    document.body.classList.add('resizing');
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      document.body.classList.remove('resizing');
    }, 120);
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
  const value = text == null ? '' : String(text);
  if (!value) return false;
  let ok = false;
  try {
    if (typeof window.harness?.copyText === 'function') {
      void window.harness.copyText(value);
      ok = true;
    } else if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).catch(() => {});
      ok = true;
    }
  } catch {}
  if (statusHint) editorStatus(statusHint);
  return ok;
}

let activeQuote = null;

function normalizeQuotePayload(src, role = 'agent') {
  const raw = typeof src === 'string' ? src : src?.text;
  const text = String(raw || '').trim();
  if (!text) return null;
  const normRole = (typeof src === 'object' && src?.role) || role;
  const label = (typeof src === 'object' && src?.label) || (normRole === 'user' ? '我的消息' : 'Antigravity 回复');
  return {
    role: normRole === 'user' ? 'user' : 'agent',
    label,
    text: text.slice(0, 1200)
  };
}

function renderQuoteBar() {
  const bar = byId('quote-bar');
  const labelEl = byId('quote-bar-label');
  const textEl = byId('quote-bar-text');
  if (!bar || !labelEl || !textEl) return;
  if (!activeQuote || !activeQuote.text) {
    bar.hidden = true;
    labelEl.textContent = '';
    textEl.textContent = '';
    return;
  }
  labelEl.textContent = `引用 · ${activeQuote.label}`;
  textEl.textContent = activeQuote.text.replace(/\s+/g, ' ');
  bar.hidden = false;
}

function setComposerQuote(text, role = 'agent', { focus = true } = {}) {
  const normalized = normalizeQuotePayload(text, role);
  if (!normalized) return false;
  activeQuote = normalized;
  renderQuoteBar();
  refresh();
  if (focus) promptInput?.focus();
  return true;
}

function clearComposerQuote() {
  if (!activeQuote) return;
  activeQuote = null;
  renderQuoteBar();
  refresh();
}

function hideSelectionBar() {
  const bar = byId('selection-bar');
  if (bar) bar.hidden = true;
}

function updateSelectionBar() {
  const bar = byId('selection-bar');
  if (!bar) return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    bar.hidden = true;
    return;
  }
  const text = sel.toString().trim();
  if (!text) {
    bar.hidden = true;
    return;
  }
  const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
  if (!anchorEl || anchorEl.closest('input, textarea, .composer, .selection-bar')) {
    bar.hidden = true;
    return;
  }
  if (!anchorEl.closest('.messages, #preview-body, #terminal-output')) {
    bar.hidden = true;
    return;
  }
  const range = sel.rangeCount ? sel.getRangeAt(0) : null;
  const rect = range?.getBoundingClientRect();
  if (!rect || (!rect.width && !rect.height)) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const bw = bar.offsetWidth || 136;
  const bh = bar.offsetHeight || 32;
  const top = rect.top > bh + 16 ? rect.top - bh - 8 : Math.min(window.innerHeight - bh - 12, rect.bottom + 8);
  const left = Math.max(12, Math.min(window.innerWidth - bw - 12, rect.left + rect.width / 2 - bw / 2));
  bar.style.top = `${Math.round(top)}px`;
  bar.style.left = `${Math.round(left)}px`;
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
// Dual Customizable Sounds (Done / Attention) + Desktop Notifications
// ============================================================
let chimeAudioCtx = null;
const lastChimeByKind = { done: 0, attention: 0 };
const customSounds = { done: null, attention: null };

function updateSoundSettingLabels() {
  const doneEl = byId('sound-done-name');
  const attEl = byId('sound-attention-name');
  const doneReset = byId('reset-sound-done');
  const attReset = byId('reset-sound-attention');
  if (doneEl) doneEl.textContent = customSounds.done?.name ? `自定义 · ${customSounds.done.name}` : '内置 · 水晶和弦';
  if (attEl) attEl.textContent = customSounds.attention?.name ? `自定义 · ${customSounds.attention.name}` : '内置 · 双音轻铃';
  if (doneReset) doneReset.hidden = !customSounds.done;
  if (attReset) attReset.hidden = !customSounds.attention;
}

async function loadCustomSounds() {
  try {
    const all = await window.harness.getCustomSounds();
    customSounds.done = all?.done || null;
    customSounds.attention = all?.attention || null;
  } catch {}
  updateSoundSettingLabels();
}

function playNotificationSound(kind = 'done', { force = false } = {}) {
  const slot = kind === 'attention' ? 'attention' : 'done';
  const enabledKey = slot === 'attention' ? 'sound-attention' : 'sound-done';
  if (!force && (isSmokeMode || appearance[enabledKey] === false)) return;
  const nowMs = Date.now();
  if (!force && nowMs - (lastChimeByKind[slot] || 0) < 900) return;
  lastChimeByKind[slot] = nowMs;

  if (customSounds[slot]?.dataUrl) {
    try {
      const audio = new Audio(customSounds[slot].dataUrl);
      audio.volume = 0.85;
      audio.play().catch(() => {});
      return;
    } catch {}
  }

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!chimeAudioCtx || chimeAudioCtx.state === 'closed') chimeAudioCtx = new AudioCtx();
    if (chimeAudioCtx.state === 'suspended') void chimeAudioCtx.resume();
    const ctx = chimeAudioCtx;
    const t0 = ctx.currentTime + 0.015;
    const notes = slot === 'attention'
      ? [{ f: 880, start: 0, dur: 0.24, vol: 0.095 }, { f: 1174.66, start: 0.11, dur: 0.34, vol: 0.105 }]
      : [
          { f: 783.99, start: 0, dur: 0.22, vol: 0.085 },
          { f: 1046.5, start: 0.085, dur: 0.26, vol: 0.095 },
          { f: 1318.51, start: 0.17, dur: 0.42, vol: 0.105 }
        ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f, t0 + n.start);
      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(n.f * 2, t0 + n.start);
      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.16, t0 + n.start);

      gain.gain.setValueAtTime(0.0001, t0 + n.start);
      gain.gain.linearRampToValueAtTime(n.vol, t0 + n.start + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);

      osc.connect(gain);
      harmonic.connect(harmGain);
      harmGain.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + n.start);
      harmonic.start(t0 + n.start);
      osc.stop(t0 + n.start + n.dur + 0.03);
      harmonic.stop(t0 + n.start + n.dur + 0.03);
    }
  } catch {}
}

function sendDesktopNotification({ title = 'Hachimi', body = '', sessionId = null, force = false } = {}) {
  if (isSmokeMode || appearance['desktop-notify'] === false) return;
  if (!force && document.hasFocus() && (!sessionId || sessionId === current?.session)) return;
  window.harness.notify({ title, body, sessionId }).catch(() => {});
}

window.harness.subscribeNotifyClick(({ sessionId }) => {
  if (!sessionId) return;
  const target = threads.find((t) => t.session === sessionId || t.id === sessionId)
    || remoteSessions.find((r) => r.sessionId === sessionId);
  if (target) {
    if (target.sessionId && !target.id) {
      void openRemoteSession({ id: target.sessionId, session: target.sessionId, title: target.title, directory: target.directory, remote: true, turns: [] });
    } else if (target.remote) {
      void openRemoteSession(target);
    } else {
      void openThread(target).catch(notice);
    }
  }
});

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
  const glowOff = appearance['cursor-glow'] === false;
  document.body.classList.toggle('no-cursor-glow', glowOff);
  if (glowOff) {
    document.body.classList.remove('cursor-active');
    for (const el of document.querySelectorAll('.glass-lit')) el.classList.remove('glass-lit');
  }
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
    if (pack) {
      source = pack.poses[activePose]
        || (activePose === 'error' ? pack.poses.asking : null)
        || pack.poses.idle
        || Object.values(pack.poses)[0];
    }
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
  for (const key of ['intensity', 'hue', 'opacity', 'portrait-opacity', 'motion', 'sound-done', 'sound-attention', 'desktop-notify', 'show-companion', 'size']) {
    const input = byId(key);
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = appearance[key] !== false;
    else input.value = appearance[key];
  }
  const glowInput = byId('cursor-glow-enabled');
  if (glowInput) glowInput.checked = appearance['cursor-glow'] !== false;
  updateSoundSettingLabels();
  void refreshLocalVoiceModelUI();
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

for (const key of ['intensity', 'hue', 'opacity', 'portrait-opacity', 'motion', 'sound-done', 'sound-attention', 'desktop-notify', 'show-companion', 'size']) {
  const input = byId(key);
  if (!input) continue;
  input.addEventListener('input', () => {
    appearance[key] = input.type === 'checkbox' ? input.checked : Number(input.value);
    saveAppearance();
  });
}
for (const sttKey of ['stt-url', 'stt-key', 'stt-model']) {
  const el = byId(sttKey);
  el?.addEventListener('change', () => {
    appearance[sttKey] = el.value.trim();
    saveAppearance();
  });
}
byId('cursor-glow-enabled').addEventListener('input', (e) => {
  appearance['cursor-glow'] = Boolean(e.target.checked);
  saveAppearance();
});
byId('test-sound-done').addEventListener('click', () => playNotificationSound('done', { force: true }));
byId('test-sound-attention').addEventListener('click', () => playNotificationSound('attention', { force: true }));
byId('pick-sound-done').addEventListener('click', async () => {
  try {
    const picked = await window.harness.pickCustomSound('done');
    if (picked) { customSounds.done = picked; updateSoundSettingLabels(); playNotificationSound('done', { force: true }); }
  } catch (err) { byId('appearance-error').textContent = err.message; }
});
byId('pick-sound-attention').addEventListener('click', async () => {
  try {
    const picked = await window.harness.pickCustomSound('attention');
    if (picked) { customSounds.attention = picked; updateSoundSettingLabels(); playNotificationSound('attention', { force: true }); }
  } catch (err) { byId('appearance-error').textContent = err.message; }
});
byId('reset-sound-done').addEventListener('click', async () => {
  await window.harness.clearCustomSound('done').catch(() => {});
  customSounds.done = null;
  updateSoundSettingLabels();
  playNotificationSound('done', { force: true });
});
byId('reset-sound-attention').addEventListener('click', async () => {
  await window.harness.clearCustomSound('attention').catch(() => {});
  customSounds.attention = null;
  updateSoundSettingLabels();
  playNotificationSound('attention', { force: true });
});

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
    const maxW = Math.min(520, Math.max(180, window.innerWidth - 420));
    const next = Math.max(180, Math.min(maxW, startW + (e.clientX - startX)));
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
// Right-Side Unified Preview & File Editor Drawer
// ============================================================
const previewPaneEl = byId('preview-pane');
const previewResizerEl = byId('preview-resizer');
let currentPreview = null; // { kind, name, fsPath?, relative?, text?, dataUrl?, size?, mtime?, lang?, showSource? }
let rightPaneMode = 'preview';

function setRightPaneMode(mode = 'preview') {
  rightPaneMode = mode === 'editor' ? 'editor' : 'preview';
  const richView = byId('preview-rich-view');
  const editorPane = byId('editor-pane');
  const tabPrev = byId('rp-tab-preview');
  const tabEdit = byId('rp-tab-editor');
  if (richView) richView.hidden = rightPaneMode !== 'preview';
  if (editorPane) editorPane.hidden = rightPaneMode !== 'editor';
  if (tabPrev) {
    tabPrev.classList.toggle('active', rightPaneMode === 'preview');
    tabPrev.setAttribute('aria-selected', String(rightPaneMode === 'preview'));
  }
  if (tabEdit) {
    tabEdit.classList.toggle('active', rightPaneMode === 'editor');
    tabEdit.setAttribute('aria-selected', String(rightPaneMode === 'editor'));
  }
  togglePreviewPane(true);
}

function formatBytes(n) {
  const num = Number(n || 0);
  if (!num) return '';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function fileKindInfo(kind = 'file', ext = '') {
  const cleanExt = String(ext || '').replace(/^\./, '').toUpperCase();
  const labels = {
    image: cleanExt || 'IMG',
    pdf: 'PDF',
    video: cleanExt || 'VID',
    audio: cleanExt || 'AUD',
    html: 'HTML',
    svg: 'SVG',
    markdown: 'MD',
    code: cleanExt || 'CODE',
    office: cleanExt || 'DOC',
    archive: cleanExt || 'ZIP',
    design: cleanExt || '3D',
    dir: 'DIR',
    binary: cleanExt || 'BIN',
    file: cleanExt || 'FILE'
  };
  return { badge: labels[kind] || cleanExt || 'FILE', cls: `kind-${kind || 'file'}` };
}

function togglePreviewPane(open) {
  const next = typeof open === 'boolean' ? open : previewPaneEl.hidden;
  previewPaneEl.hidden = !next;
  previewResizerEl.hidden = !next;
  document.body.classList.toggle('preview-open', next);
  byId('preview-toggle')?.setAttribute('aria-pressed', String(next));
  byId('rail-home')?.classList.toggle('active', workbench.hidden && !next);
}

function renderPreviewPayload(item) {
  currentPreview = item;
  setRightPaneMode('preview');
  const badge = byId('preview-kind-badge');
  const info = fileKindInfo(item.kind, item.ext);
  badge.textContent = info.badge;
  badge.className = 'file-kind-badge ' + info.cls;
  byId('preview-title').textContent = item.name || '预览';
  byId('preview-title').title = item.fsPath || item.name || '';

  const canToggleSource = ['html', 'svg', 'markdown'].includes(item.kind) && typeof item.text === 'string';
  const modeBtn = byId('preview-mode-btn');
  modeBtn.hidden = !canToggleSource;
  modeBtn.textContent = item.showSource ? '渲染预览' : '源码';
  byId('preview-edit-btn').hidden = !item.relative;
  byId('preview-ext-btn').hidden = !item.fsPath;
  byId('preview-reveal-btn').hidden = !item.fsPath;

  const metaParts = [];
  if (item.fsPath) metaParts.push(item.fsPath);
  if (item.size) metaParts.push(formatBytes(item.size));
  const metaEl = byId('preview-meta');
  metaEl.textContent = metaParts.join(' · ');
  metaEl.hidden = !metaParts.length;

  const body = byId('preview-body');
  body.replaceChildren();

  if (item.showSource && typeof item.text === 'string') {
    const pre = document.createElement('pre');
    pre.className = 'preview-code';
    pre.textContent = item.text;
    body.append(pre);
    return;
  }

  if (item.kind === 'image' && item.dataUrl) {
    const wrap = document.createElement('div');
    wrap.className = 'preview-img-wrap';
    const img = document.createElement('img');
    img.className = 'preview-img';
    img.src = item.dataUrl;
    img.alt = item.name || '预览图片';
    img.title = '点击切换自适应 / 原始尺寸';
    img.addEventListener('click', () => img.classList.toggle('actual'));
    wrap.append(img);
    body.append(wrap);
    return;
  }

  if (item.kind === 'video' && item.dataUrl) {
    const wrap = document.createElement('div');
    wrap.className = 'preview-media-wrap';
    const vid = document.createElement('video');
    vid.controls = true;
    vid.src = item.dataUrl;
    wrap.append(vid);
    body.append(wrap);
    return;
  }

  if (item.kind === 'audio' && item.dataUrl) {
    const wrap = document.createElement('div');
    wrap.className = 'preview-media-wrap';
    const aud = document.createElement('audio');
    aud.controls = true;
    aud.src = item.dataUrl;
    wrap.append(aud);
    body.append(wrap);
    return;
  }

  if (item.kind === 'pdf' && item.dataUrl) {
    const iframe = document.createElement('iframe');
    iframe.className = 'preview-iframe';
    iframe.src = item.dataUrl;
    iframe.title = item.name || 'PDF 预览';
    body.append(iframe);
    return;
  }

  if ((item.kind === 'html' || item.kind === 'svg') && typeof item.text === 'string') {
    const iframe = document.createElement('iframe');
    iframe.className = 'preview-iframe' + (item.kind === 'svg' ? ' svg-frame' : '');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.title = item.name || '实时预览';
    iframe.srcdoc = item.kind === 'svg'
      ? `<!doctype html><html><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#100e1c;">${item.text}</body></html>`
      : item.text;
    body.append(iframe);
    return;
  }

  if (item.kind === 'markdown' && typeof item.text === 'string') {
    const wrap = document.createElement('div');
    wrap.className = 'preview-md message agent';
    window.renderMarkdown(wrap, item.text);
    body.append(wrap);
    return;
  }

  if (item.kind === 'code' && typeof item.text === 'string') {
    const pre = document.createElement('pre');
    pre.className = 'preview-code';
    pre.textContent = item.text;
    body.append(pre);
    return;
  }

  if (item.kind === 'dir' && Array.isArray(item.items)) {
    const list = document.createElement('div');
    list.className = 'preview-dir-list';
    for (const entry of item.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preview-dir-row';
      btn.textContent = (entry.isDir ? '📁 ' : '📄 ') + entry.name;
      btn.addEventListener('click', () => {
        const sep = item.fsPath.includes('\\') ? '\\' : '/';
        void openPreviewForFile(item.fsPath.replace(/[\\/]+$/, '') + sep + entry.name);
      });
      list.append(btn);
    }
    body.append(list);
    return;
  }

  // Binary / Office / 3D / Archive info card
  const card = document.createElement('div');
  card.className = 'preview-binary-card';
  const bigBadge = document.createElement('span');
  bigBadge.className = 'file-kind-badge ' + info.cls;
  bigBadge.textContent = info.badge;
  const strong = document.createElement('strong');
  strong.textContent = item.name || '文件';
  const desc = document.createElement('p');
  desc.textContent = item.note || `${formatBytes(item.size)} · 此格式暂不支持内嵌渲染，可一键用系统默认程序打开`;
  card.append(bigBadge, strong, desc);
  if (item.fsPath) {
    const acts = document.createElement('div');
    acts.className = 'preview-binary-acts';
    const extBtn = document.createElement('button');
    extBtn.type = 'button';
    extBtn.className = 'prism-btn sm';
    extBtn.textContent = '系统默认程序打开';
    extBtn.addEventListener('click', () => window.harness.openPath(item.fsPath).catch(notice));
    const revBtn = document.createElement('button');
    revBtn.type = 'button';
    revBtn.className = 'quiet sm';
    revBtn.textContent = '资源管理器定位';
    revBtn.addEventListener('click', () => window.harness.revealPath(item.fsPath).catch(notice));
    acts.append(extBtn, revBtn);
    card.append(acts);
  }
  body.append(card);
}

async function openPreviewForFile(rawPath) {
  try {
    const data = await window.harness.previewFile(rawPath);
    renderPreviewPayload({ ...data, showSource: false });
  } catch (err) {
    notice(err);
  }
}

function openPreviewForAttachment(att) {
  if (!att) return;
  if (att.filePath) {
    void openPreviewForFile(att.filePath);
    return;
  }
  if (att.type === 'image' && att.previewUrl) {
    renderPreviewPayload({ kind: 'image', name: att.label || '图片', dataUrl: att.previewUrl, size: att.size || 0 });
    return;
  }
  if (att.type === 'text' && att.content) {
    renderPreviewPayload({ kind: 'code', name: att.label || '文本附件', text: att.content, size: att.content.length });
  }
}

window.onMarkdownCodePreview = (lang, codeText) => {
  const lower = String(lang || '').toLowerCase();
  const kind = lower === 'svg' ? 'svg' : (lower === 'md' || lower === 'markdown') ? 'markdown' : 'html';
  renderPreviewPayload({ kind, name: `代码片段预览 (${lower.toUpperCase()})`, text: codeText, showSource: false });
};

byId('preview-toggle').addEventListener('click', () => togglePreviewPane());
byId('preview-close').addEventListener('click', () => togglePreviewPane(false));
byId('rp-tab-preview')?.addEventListener('click', () => setRightPaneMode('preview'));
byId('rp-tab-editor')?.addEventListener('click', () => setRightPaneMode('editor'));
byId('preview-mode-btn').addEventListener('click', () => {
  if (!currentPreview) return;
  renderPreviewPayload({ ...currentPreview, showSource: !currentPreview.showSource });
});
byId('preview-edit-btn').addEventListener('click', () => {
  if (!currentPreview?.relative) return;
  void openFile(currentPreview.relative);
});
byId('preview-ext-btn').addEventListener('click', () => {
  if (currentPreview?.fsPath) window.harness.openPath(currentPreview.fsPath).catch(notice);
});
byId('preview-reveal-btn').addEventListener('click', () => {
  if (currentPreview?.fsPath) window.harness.revealPath(currentPreview.fsPath).catch(notice);
});

// Drag-resize right preview drawer
previewResizerEl.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const startX = e.clientX;
  const startW = previewPaneEl.getBoundingClientRect().width;
  previewResizerEl.classList.add('dragging');
  const onMove = (ev) => {
    const next = Math.max(280, Math.min(window.innerWidth - 400, startW - (ev.clientX - startX)));
    document.documentElement.style.setProperty('--preview-width', next + 'px');
  };
  const onUp = () => {
    previewResizerEl.classList.remove('dragging');
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
});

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
  byId('file-diff').classList.remove('active');
  byId('file-diff').title = '查看 Git 差异';
  byId('file-preview').classList.remove('active');
  byId('file-preview').title = '预览渲染 Markdown';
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
    setRightPaneMode('editor');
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
    setRightPaneMode('editor');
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
            { label: '在右侧预览', action: () => openPreviewForFile(abs) },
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
        button.addEventListener('click', () => {
          if (/\.(?:png|jpe?g|webp|gif|bmp|ico|svg|pdf|mp4|webm|mp3|wav|ogg|html?)$/i.test(child)) {
            void openPreviewForFile(joinWorkspacePath(child));
          } else {
            void openFile(child);
          }
        });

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
  const maxW = Math.min(520, Math.max(180, window.innerWidth - 420));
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
  byId('rail-files')?.classList.toggle('active', open);
  byId('rail-home')?.classList.toggle('active', !open && previewPaneEl.hidden);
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
  byId('file-diff').classList.remove('active');
  byId('file-diff').title = '查看 Git 差异';
  byId('editor-surface').hidden = true;
  window.renderMarkdown(preview, editor.value);
  preview.hidden = false;
  byId('file-preview').classList.add('active');
  byId('file-preview').title = '返回源码编辑';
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
    byId('file-preview').classList.remove('active');
    byId('file-preview').title = '预览渲染 Markdown';
    renderDiffView(diff);
    output.hidden = false;
    byId('editor-surface').hidden = true;
    byId('file-diff').classList.add('active');
    byId('file-diff').title = '返回源码编辑';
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
    const kind = att.kind || (att.type === 'image' ? 'image' : att.type === 'audio' ? 'audio' : 'code');
    chip.className = 'attachment-chip clickable-file' + (kind === 'audio' ? ' audio-chip' : '');
    chip.title = '点击在右侧预览';
    if (att.type === 'image' && att.previewUrl) {
      const img = document.createElement('img');
      img.src = att.previewUrl;
      img.alt = att.label;
      chip.append(img);
    } else {
      const badge = document.createElement('span');
      const info = fileKindInfo(kind, att.ext);
      badge.className = 'file-kind-badge ' + info.cls;
      badge.textContent = info.badge;
      chip.append(badge);
    }
    const nameSpan = document.createElement('span');
    nameSpan.textContent = att.label;
    chip.append(nameSpan);
    if (att.size) {
      const sizeEl = document.createElement('span');
      sizeEl.className = 'att-meta';
      sizeEl.textContent = formatBytes(att.size);
      chip.append(sizeEl);
    }
    chip.addEventListener('click', () => openPreviewForAttachment(att));
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.title = '移除附件';
    rm.addEventListener('click', (e) => {
      e.stopPropagation();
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

// ============================================================
// Voice Recorder (16kHz mono WAV + live level meter + playable bubble)
// ============================================================
let voiceState = null;
let voiceModelDownloading = false;

function fmtVoiceDur(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function encodeWav16k(chunks, inputRate) {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const merged = new Float32Array(totalLen);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.length; }

  const targetRate = 16000;
  const ratio = inputRate / targetRate;
  const outLen = Math.max(1, Math.round(totalLen / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(totalLen - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, merged[idx] || 0));
    pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buf);
  const writeStr = (pos, str) => { for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  let p = 44;
  for (let i = 0; i < pcm.length; i++, p += 2) view.setInt16(p, pcm[i], true);
  return new Uint8Array(buf);
}

async function refreshLocalVoiceModelUI() {
  try {
    const st = await window.harness.voiceStatus();
    const statusEl = byId('stt-model-status');
    const dlBtn = byId('stt-model-download');
    const delBtn = byId('stt-model-delete');
    if (statusEl) {
      if (!st.available) statusEl.textContent = '引擎未就绪';
      else if (st.downloading) statusEl.textContent = '下载中…';
      else if (st.modelReady) statusEl.textContent = `已就绪 · ${formatBytes(st.modelSizeBytes) || '226 MB'}`;
      else statusEl.textContent = '未下载 · 约 226 MB';
    }
    if (dlBtn) {
      dlBtn.hidden = Boolean(st.modelReady);
      dlBtn.disabled = Boolean(st.downloading || !st.available);
      dlBtn.textContent = st.downloading ? '下载中…' : '下载模型';
    }
    if (delBtn) delBtn.hidden = !st.modelReady;
    return st;
  } catch {
    return null;
  }
}

window.harness.subscribeVoiceDownload((p) => {
  const pct = Math.max(0, Math.min(100, Number(p?.percent) || 0));
  const label = p?.file === '完成'
    ? '100% · 模型已就绪'
    : `${pct}% · ${p?.file || ''} (${formatBytes(p?.receivedBytes)} / ${formatBytes(p?.totalBytes)})`;
  const dlPct = byId('voice-dl-pct');
  const dlFill = byId('voice-dl-fill');
  const dlSub = byId('voice-dl-sub');
  if (dlPct) dlPct.textContent = `${pct}%`;
  if (dlFill) dlFill.style.width = `${pct}%`;
  if (dlSub) dlSub.textContent = label;
  const setWrap = byId('stt-model-progress-wrap');
  const setFill = byId('stt-model-progress-fill');
  const setStatus = byId('stt-model-status');
  if (setWrap) setWrap.hidden = pct >= 100;
  if (setFill) setFill.style.width = `${pct}%`;
  if (setStatus && pct < 100) setStatus.textContent = `下载中 ${pct}%`;
});

async function runVoiceModelDownload(autoStartAfter = false) {
  if (voiceModelDownloading) return;
  voiceModelDownloading = true;
  const startBtn = byId('voice-dl-start');
  const cancelBtn = byId('voice-dl-cancel');
  if (startBtn) { startBtn.disabled = true; startBtn.textContent = '下载中…'; }
  if (cancelBtn) cancelBtn.textContent = '取消下载';
  byId('stt-model-progress-wrap').hidden = false;
  try {
    await window.harness.voiceDownloadModel();
    byId('voice-dl-bar').hidden = true;
    await refreshLocalVoiceModelUI();
    if (autoStartAfter) void startVoiceRecording();
  } catch (err) {
    notice(err);
    await refreshLocalVoiceModelUI();
  } finally {
    voiceModelDownloading = false;
    if (startBtn) { startBtn.disabled = false; startBtn.textContent = '一键下载并开始'; }
    if (cancelBtn) cancelBtn.textContent = '关闭';
    byId('stt-model-progress-wrap').hidden = true;
  }
}

byId('voice-dl-start').addEventListener('click', () => void runVoiceModelDownload(true));
byId('voice-dl-cancel').addEventListener('click', () => {
  if (voiceModelDownloading) void window.harness.voiceCancelDownload();
  byId('voice-dl-bar').hidden = true;
});
byId('stt-model-download').addEventListener('click', () => void runVoiceModelDownload(false));
byId('stt-model-delete').addEventListener('click', async () => {
  await window.harness.voiceDeleteModel().catch(notice);
  await refreshLocalVoiceModelUI();
});

function composeVoicePrompt(baseText, spoken) {
  const base = String(baseText || '');
  const s = String(spoken || '').trim();
  if (!s) return base;
  if (!base.trim()) return s;
  return `${base.trimEnd()} ${s}`;
}

async function startVoiceRecording() {
  if (voiceState) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    notice('当前环境不支持麦克风访问。');
    return;
  }
  const stInfo = await refreshLocalVoiceModelUI();
  if (!stInfo?.available) {
    notice(`本地实时语音引擎未就绪：${stInfo?.loadError || 'sherpa-onnx-node 加载失败'}`);
    return;
  }
  if (!stInfo.modelReady) {
    byId('voice-dl-bar').hidden = false;
    return;
  }

  byId('turn-status').textContent = '正在加载本地流式语音模型…';
  try {
    await window.harness.voiceStreamStart();
  } catch (err) {
    byId('turn-status').textContent = '';
    notice(err);
    return;
  }
  byId('turn-status').textContent = '';

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (err) {
    void window.harness.voiceStreamCancel();
    notice(`无法访问麦克风（${err?.message || '权限被拒绝或未检测到麦克风'}）。`);
    return;
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 64;
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const baseText = promptInput.value;
  let pendingChunks = [];
  let pumping = false;

  const pumpChunks = async () => {
    if (pumping || !voiceState || !pendingChunks.length) return;
    pumping = true;
    try {
      while (voiceState && pendingChunks.length) {
        const batch = pendingChunks;
        pendingChunks = [];
        let total = 0;
        for (const c of batch) total += c.length;
        const merged = new Float32Array(total);
        let off = 0;
        for (const c of batch) { merged.set(c, off); off += c.length; }
        const res = await window.harness.voiceStreamChunk(merged, ctx.sampleRate || 48000);
        if (voiceState && res && typeof res.text === 'string') {
          voiceState.lastText = res.text;
          promptInput.value = composeVoicePrompt(baseText, res.text);
          autoGrowPrompt();
          refresh();
          const hintEl = byId('voice-hint');
          if (hintEl) hintEl.textContent = res.text ? '正在实时流式识别…' : '请开始说话，边说边出字…';
        }
      }
    } catch (err) {
      notice(err);
    } finally {
      pumping = false;
    }
  };

  processor.onaudioprocess = (ev) => {
    if (!voiceState) return;
    pendingChunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
    void pumpChunks();
  };
  source.connect(analyser);
  source.connect(processor);
  processor.connect(ctx.destination);

  const startedAt = Date.now();
  const bars = [...byId('voice-meter').querySelectorAll('i')];
  const freqData = new Uint8Array(analyser.frequencyBinCount);
  const timerId = setInterval(() => {
    const sec = (Date.now() - startedAt) / 1000;
    byId('voice-timer').textContent = fmtVoiceDur(sec);
    if (sec >= 300) void finishVoiceRecording(false);
  }, 250);

  let rafId = 0;
  const tickMeter = () => {
    if (!voiceState) return;
    analyser.getByteFrequencyData(freqData);
    bars.forEach((bar, idx) => {
      const v = freqData[(idx * 2) % freqData.length] || 0;
      bar.style.height = Math.max(4, Math.round((v / 255) * 20)) + 'px';
    });
    rafId = requestAnimationFrame(tickMeter);
  };

  voiceState = { stream, ctx, source, processor, baseText, lastText: '', startedAt, timerId, stopRaf: () => cancelAnimationFrame(rafId) };
  byId('voice-timer').textContent = '0:00';
  byId('voice-hint').textContent = '请开始说话，边说边出字…';
  byId('voice-dl-bar').hidden = true;
  byId('voice-bar').hidden = false;
  byId('voice-btn').classList.add('recording');
  byId('composer').classList.add('is-recording');
  tickMeter();
}

function cleanupVoiceRecording() {
  if (!voiceState) return null;
  const st = voiceState;
  voiceState = null;
  clearInterval(st.timerId);
  st.stopRaf?.();
  try { st.processor.disconnect(); } catch {}
  try { st.source.disconnect(); } catch {}
  try { st.ctx.close(); } catch {}
  for (const track of st.stream.getTracks()) { try { track.stop(); } catch {} }
  byId('voice-bar').hidden = true;
  byId('voice-btn').classList.remove('recording');
  byId('composer').classList.remove('is-recording');
  return st;
}

async function finishVoiceRecording(sendImmediately = false) {
  const st = cleanupVoiceRecording();
  if (!st) return;
  try {
    const res = await window.harness.voiceStreamFinish();
    const finalText = String(res?.text || st.lastText || '').trim();
    promptInput.value = composeVoicePrompt(st.baseText, finalText);
    autoGrowPrompt();
    refresh();
    if (sendImmediately && promptInput.value.trim()) {
      await send();
    } else {
      promptInput.focus();
    }
  } catch (err) {
    notice(err);
  }
}

async function cancelVoiceRecording() {
  const st = cleanupVoiceRecording();
  if (!st) return;
  await window.harness.voiceStreamCancel().catch(() => {});
  promptInput.value = st.baseText;
  autoGrowPrompt();
  refresh();
}

byId('voice-btn').addEventListener('click', () => {
  if (voiceState) void finishVoiceRecording(false);
  else void startVoiceRecording();
});
byId('voice-attach-btn').addEventListener('click', () => void finishVoiceRecording(false));
byId('voice-send-btn').addEventListener('click', () => void finishVoiceRecording(true));
byId('voice-cancel-btn').addEventListener('click', () => void cancelVoiceRecording());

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
  const prevScroll = composerPopup.scrollTop;
  composerPopup.replaceChildren();
  if (!popupItems.length) { closePopup(); return; }
  composerPopup.hidden = false;
  let activeBtn = null;
  popupItems.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'popup-item' + (idx === popupIndex ? ' active' : '');
    if (idx === popupIndex) activeBtn = btn;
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
  composerPopup.scrollTop = prevScroll;
  if (activeBtn) {
    const pad = 6;
    const top = activeBtn.offsetTop;
    const bottom = top + activeBtn.offsetHeight;
    if (top - pad < composerPopup.scrollTop) {
      composerPopup.scrollTop = Math.max(0, top - pad);
    } else if (bottom + pad > composerPopup.scrollTop + composerPopup.clientHeight) {
      composerPopup.scrollTop = bottom + pad - composerPopup.clientHeight;
    }
    try { activeBtn.scrollIntoView({ block: 'nearest' }); } catch {}
  }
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
  if (!workbench.hidden) toggleWorkbench(false);
  if (!previewPaneEl.hidden) togglePreviewPane(false);
  byId('rail-home').classList.add('active');
});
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
byId('rail-theme').addEventListener('click', () => { syncAppearanceInputs(); byId('settings').showModal(); });
byId('rail-eco').addEventListener('click', () => openEcoDialog('discover'));
byId('git-badge').addEventListener('click', () => toggleWorkbench(true));

// Live Cloud Quota (official `agy -p "/usage" --output-format json`, 0 token cost) + Context Usage
const QUOTA_CACHE_KEY = 'hachimi-cloud-quota-v1';
const LAST_SESSION_KEY = 'hachimi-last-session-v1';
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
  const totalSecs = Math.ceil(diffMs / 1000);
  if (totalSecs < 600) {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return mins > 0 ? `${mins}分${String(secs).padStart(2, '0')}秒后重置` : `${secs}秒后重置`;
  }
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
  const secAgo = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const rel = secAgo < 5 ? '刚刚' : secAgo < 60 ? `${secAgo}秒前` : `${Math.floor(secAgo / 60)}分钟前`;
  return `${hh}:${mm}:${ss} · ${rel}`;
}

function hasAnyActiveTurn() {
  if (busy) return true;
  for (const slot of liveSlots.values()) {
    if (slot.busy) return true;
  }
  return false;
}

let lastQuotaAutoResetAt = 0;
function startLiveQuotaLoop() {
  if (isSmokeMode) return;
  // 1-second lightweight UI countdown & freshness ticker + auto-refresh when a bucket resets
  setInterval(() => {
    if (document.hidden || !cloudQuota?.updatedAt) return;
    updateQuotaCard();
    const buckets = [cloudQuota.summary?.gemini5h, cloudQuota.summary?.geminiWeekly, cloudQuota.summary?.claude5h, cloudQuota.summary?.claudeWeekly].filter(Boolean);
    const justReset = buckets.some((b) => {
      const ms = Date.parse(b.resetTime || '');
      return Number.isFinite(ms) && ms > Date.UTC(1971, 0, 1) && ms <= Date.now() && ms >= cloudQuota.updatedAt;
    });
    if (justReset && !quotaLoading && Date.now() - lastQuotaAutoResetAt > 30000) {
      lastQuotaAutoResetAt = Date.now();
      void refreshUsageStats(true);
    }
  }, 1000);

  // Adaptive zero-token official /usage background polling (20s while AI is busy, 45s while idle)
  setInterval(() => {
    if (document.hidden || quotaLoading) return;
    const intervalMs = hasAnyActiveTurn() ? 20000 : 45000;
    const ageMs = Date.now() - (cloudQuota?.updatedAt || 0);
    if (ageMs >= intervalMs) {
      void refreshUsageStats(true);
    }
  }, 5000);

  // Immediate quiet sync when user switches back to Hachimi
  window.addEventListener('focus', () => {
    if (quotaLoading) return;
    if (Date.now() - (cloudQuota?.updatedAt || 0) > 18000) {
      void refreshUsageStats(false);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !quotaLoading && Date.now() - (cloudQuota?.updatedAt || 0) > 18000) {
      void refreshUsageStats(false);
    }
  });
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
  badge.classList.toggle('live', Boolean(cloudQuota.synced && !quotaLoading && !cloudQuota.stale));
  if (quotaLoading) badge.textContent = '同步中…';
  else if (cloudQuota.stale) badge.textContent = '缓存';
  else if (cloudQuota.synced) badge.textContent = '● 实时';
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
    { title: '登录 / 切换 Antigravity 账号', sub: '支持浏览器授权后粘贴授权码完成登录', run: () => void openCliLoginDialog() },
    { title: '强制检查 / 更新 Antigravity CLI', sub: '避免旧版本 CLI 引发 4 倍额度消耗', run: () => void triggerCliUpdate(true) },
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
    const upd = status.updateState;
    const updNote = upd?.status === 'updated'
      ? ` · 已自动更新至 v${upd.toVersion || status.version}`
      : upd?.status === 'up-to-date'
        ? ' · 已是最新'
        : upd?.status === 'failed'
          ? ' · 自动更新失败（建议手动更新）'
          : '';
    if (status.installed) {
      el.textContent = `已就绪 · v${status.version}${updNote}${proxyNote} (${status.path})`;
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

function handleCliUpdateState(state) {
  if (!state || isSmokeMode) return;
  if (state.status === 'checking') {
    setEcoStatus('正在自动检查并更新 Antigravity CLI…');
    return;
  }
  if (state.status === 'updated') {
    const note = `Antigravity CLI 已自动更新至 v${state.toVersion || ''}`;
    setEcoStatus(note);
    if (!busy && !byId('turn-status').textContent) {
      byId('turn-status').textContent = note;
      setTimeout(() => {
        if (byId('turn-status').textContent === note) byId('turn-status').textContent = '';
      }, 4500);
    }
    void checkCliStatus();
    return;
  }
  if (state.status === 'up-to-date') {
    setEcoStatus(`Antigravity CLI 已是最新版 ${state.toVersion ? `v${state.toVersion}` : ''}`);
    void checkCliStatus();
    return;
  }
  if (state.status === 'failed') {
    const warn = `⚠ Antigravity CLI 自动更新失败（旧版本可能触发 4 倍用量消耗）：${state.message || '请检查代理后重试'}`;
    setEcoStatus(warn, true);
    notice(warn);
    void checkCliStatus();
  }
}

async function triggerCliUpdate(manual = false) {
  try {
    if (manual) byId('cli-status-text').textContent = '正在更新 Antigravity CLI…';
    const res = await window.harness.cliUpdate();
    handleCliUpdateState(res);
    return res;
  } catch (err) {
    setEcoStatus(err.message, true);
    if (manual) notice(err);
    return null;
  }
}

window.harness.subscribeCliUpdate?.((state) => handleCliUpdateState(state));

async function openCliLoginDialog() {
  const dlg = byId('cli-login-dialog');
  const statusEl = byId('cli-login-status');
  const logEl = byId('cli-login-log');
  const urlRow = byId('cli-login-url-row');
  const urlPreview = byId('cli-login-url-preview');
  const codeInput = byId('cli-login-code');
  codeInput.value = '';
  logEl.textContent = '';
  urlRow.hidden = true;
  urlPreview.textContent = '';
  urlRow.dataset.url = '';
  statusEl.className = 'login-status';
  statusEl.textContent = '正在启动登录进程（agy acp --login）…';
  cliLoginAutoReconnect = true;
  if (!dlg.open) dlg.showModal();
  try {
    await window.harness.cliLoginStart();
  } catch (err) {
    statusEl.className = 'login-status err';
    statusEl.textContent = err?.message || '启动登录失败';
  }
}

window.harness.subscribeCliLogin?.((ev) => {
  const dlg = byId('cli-login-dialog');
  const statusEl = byId('cli-login-status');
  const logEl = byId('cli-login-log');
  const urlRow = byId('cli-login-url-row');
  const urlPreview = byId('cli-login-url-preview');
  if (!ev) return;
  if (ev.type === 'output' && ev.text) {
    logEl.textContent += ev.text;
    logEl.scrollTop = logEl.scrollHeight;
    if (/code|授权码|paste|enter/i.test(ev.text)) {
      statusEl.className = 'login-status';
      statusEl.textContent = '已在等待输入授权码：请从浏览器复制授权码并粘贴到上方提交';
      byId('cli-login-code').focus();
    }
  } else if (ev.type === 'url' && ev.url) {
    urlRow.hidden = false;
    urlRow.dataset.url = ev.url;
    urlPreview.textContent = ev.url;
  } else if (ev.type === 'error') {
    statusEl.className = 'login-status err';
    statusEl.textContent = ev.message || '登录出错';
  } else if (ev.type === 'done') {
    if (ev.ok) {
      statusEl.className = 'login-status ok';
      statusEl.textContent = '✓ 登录成功！正在刷新 Antigravity 连接状态…';
      void checkCliStatus();
      setTimeout(() => {
        if (dlg.open) dlg.close();
        if (cliLoginAutoReconnect) {
          cliLoginAutoReconnect = false;
          void connect('auto');
        }
      }, 900);
    } else {
      statusEl.className = 'login-status err';
      statusEl.textContent = `登录未完成（退出码 ${ev.code ?? '-'}），可点下方「重新发起登录」或改用外部终端登录。`;
    }
  }
});

async function openAcpDiagnosticsPreview() {
  try {
    const diag = await window.harness.acpDiagnostics(current?.session || null);
    const lines = [
      `=== Hachimi ACP 网络与内核诊断 ===`,
      `当前代理: ${diag.proxyUrl || '(direct)'}`,
      `CLI 版本: ${diag.cliVersion || '未知'}`,
      `最近日志文件: ${diag.logFile || '(未找到)'}`,
      '',
      '--- ACP 进程 stderr（最近输出） ---',
      ...(diag.stderr?.length ? diag.stderr : ['（暂无 stderr 输出）']),
      '',
      '--- acp-server 日志异常摘录 ---',
      ...(diag.logLines?.length ? diag.logLines : ['（未捕获到异常行）'])
    ];
    renderPreviewPayload({
      kind: 'code',
      name: 'ACP 诊断日志.log',
      ext: '.log',
      text: lines.join('\n')
    });
  } catch (err) {
    notice(err);
  }
}

async function resetAndRetryLastTurn() {
  if (busy || changing) return;
  changing = true;
  notice();
  setConnection(false, '重置连接中…');
  byId('turn-status').textContent = '正在清理旧代理连接并重建 ACP…';
  refresh();
  try {
    const result = await window.harness.resetAndReconnect(current?.session || null, current?.directory || directory);
    applyConnectionResult(result);
    if (lastTurnPayload) {
      const retryPayload = { ...lastTurnPayload, id: crypto.randomUUID() };
      byId('turn-status').textContent = '已重建连接，正在重试发送…';
      setTimeout(() => void dispatchTurn(retryPayload), 40);
    } else {
      byId('turn-status').textContent = '已重新连接 Antigravity';
      setTimeout(() => {
        if (byId('turn-status').textContent === '已重新连接 Antigravity') byId('turn-status').textContent = '';
      }, 3000);
    }
  } catch (error) {
    setConnection(false, current?.session ? '继续会话' : '连接 Antigravity');
    notice(error);
  } finally {
    changing = false;
    refresh();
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
byId('cli-update-btn').addEventListener('click', () => void triggerCliUpdate(true));
byId('cli-install').addEventListener('click', async () => {
  try {
    await window.harness.cliInstall();
    setEcoStatus('已打开终端运行官方 Antigravity CLI 安装脚本（已自动注入当前代理），安装完成后点「重新检测」。');
  } catch (err) { setEcoStatus(err.message, true); }
});
byId('cli-login').addEventListener('click', () => void openCliLoginDialog());

byId('cli-login-close').addEventListener('click', () => byId('cli-login-dialog').close());
byId('cli-login-dialog').addEventListener('close', () => { void window.harness.cliLoginCancel().catch(() => {}); });
byId('cli-login-open-url').addEventListener('click', () => {
  const url = byId('cli-login-url-row').dataset.url;
  if (url) void window.harness.openExternal(url).catch(() => {});
});
byId('cli-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const statusEl = byId('cli-login-status');
  try {
    await window.harness.cliLoginSubmitCode(byId('cli-login-code').value);
    statusEl.className = 'login-status';
    statusEl.textContent = '已提交授权码，正在等待 Antigravity 确认…';
  } catch (err) {
    statusEl.className = 'login-status err';
    statusEl.textContent = err.message;
  }
});
byId('cli-login-paste-btn').addEventListener('click', async () => {
  const statusEl = byId('cli-login-status');
  try {
    const clip = (await navigator.clipboard?.readText())?.trim() || '';
    if (!clip) {
      statusEl.className = 'login-status err';
      statusEl.textContent = '剪贴板为空，请先在浏览器点 Copy to Clipboard';
      return;
    }
    byId('cli-login-code').value = clip;
    await window.harness.cliLoginSubmitCode(clip);
    statusEl.className = 'login-status';
    statusEl.textContent = '已从剪贴板粘贴并提交授权码，正在校验…';
  } catch (err) {
    statusEl.className = 'login-status err';
    statusEl.textContent = err?.message || '读取剪贴板失败，请手动 Ctrl+V 粘贴后点提交';
  }
});
byId('cli-login-restart').addEventListener('click', () => void openCliLoginDialog());
byId('cli-login-external').addEventListener('click', async () => {
  byId('cli-login-dialog').close();
  try {
    await window.harness.cliLoginExternal();
    setEcoStatus('已打开外部终端执行 agy acp --login，完成登录后回来重连。');
  } catch (err) { notice(err); }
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
  const hasDraft = Boolean(promptInput.value.trim() || attachments.length || activeQuote);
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
  const comp = byId('companion');
  comp.classList.toggle('running', busy);
  comp.classList.toggle('error', pose === 'error');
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

function addMessage(role, text = '', thumbs = [], fileCards = [], quote = null) {
  byId('empty').hidden = true;
  const wrap = document.createElement('div');
  wrap.className = 'message-wrap ' + role;

  const article = document.createElement('article');
  article.className = 'message ' + role;
  article.dataset.raw = text;

  if (role === 'user') {
    const normQuote = normalizeQuotePayload(quote);
    if (normQuote) {
      const qChip = document.createElement('div');
      qChip.className = 'msg-quote-chip';
      const qLabel = document.createElement('div');
      qLabel.className = 'msg-quote-chip-label';
      qLabel.textContent = `引用 · ${normQuote.label}`;
      const qText = document.createElement('div');
      qText.className = 'msg-quote-chip-text';
      qText.textContent = normQuote.text;
      qChip.append(qLabel, qText);
      article.append(qChip);
    }
    if (thumbs.length) {
      const row = document.createElement('div');
      row.className = 'msg-thumbs';
      for (const item of thumbs) {
        const url = typeof item === 'string' ? item : item?.previewUrl;
        if (!url) continue;
        const img = document.createElement('img');
        img.src = url;
        img.alt = (typeof item === 'object' && item?.label) || '附件图片';
        img.title = '点击在右侧大图预览';
        img.addEventListener('click', () => {
          renderPreviewPayload({
            kind: 'image',
            name: (typeof item === 'object' && item?.label) || '图片预览',
            fsPath: (typeof item === 'object' && item?.filePath) || '',
            size: (typeof item === 'object' && item?.size) || 0,
            dataUrl: url
          });
        });
        row.append(img);
      }
      article.append(row);
    }
    if (fileCards.length) {
      const fRow = document.createElement('div');
      fRow.className = 'msg-file-cards';
      for (const f of fileCards) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'msg-file-card';
        card.title = '点击在右侧预览';
        const badge = document.createElement('span');
        const info = fileKindInfo(f.kind || 'file', f.ext);
        badge.className = 'file-kind-badge ' + info.cls;
        badge.textContent = info.badge;
        const meta = document.createElement('span');
        meta.className = 'msg-file-card-info';
        const nameEl = document.createElement('strong');
        nameEl.textContent = f.label || '文件';
        meta.append(nameEl);
        if (f.size) {
          const sz = document.createElement('small');
          sz.textContent = formatBytes(f.size);
          meta.append(sz);
        }
        card.append(badge, meta);
        card.addEventListener('click', () => openPreviewForAttachment(f));
        fRow.append(card);
      }
      article.append(fRow);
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
    article.classList.toggle('alert-warning', Boolean(classifySystemAlert(text)));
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
    if (copyText(raw)) {
      copyBtn.textContent = '已复制';
      setTimeout(() => { copyBtn.textContent = '复制'; }, 1200);
    }
  });
  const quoteBtn = document.createElement('button');
  quoteBtn.type = 'button';
  quoteBtn.className = 'msg-act-btn';
  quoteBtn.textContent = '引用';
  quoteBtn.addEventListener('click', () => {
    const raw = (article.dataset.raw || article.textContent || '').trim();
    if (!raw) return;
    setComposerQuote(raw, role);
  });
  actions.append(copyBtn, quoteBtn);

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

function markThoughtCardFailed(node, labelEl, timeEl, startMs, hasText) {
  if (!node) return;
  node.classList.remove('active', 'done-glow');
  node.classList.add('error-glow');
  const sec = startMs ? ((Date.now() - startMs) / 1000).toFixed(1) : '';
  if (labelEl) {
    labelEl.textContent = hasText
      ? (sec ? `思考中断 ${sec}s · 思考链` : '思考中断 · 思考链')
      : (sec ? `思考中断 ${sec}s` : '思考中断');
  }
  if (timeEl) timeEl.textContent = hasText ? '点击展开/收起' : '';
}

function finishThinkingIndicator(autoCollapse = true, { failed = false } = {}) {
  if (!thoughtNode || thoughtDone) return;
  thoughtDone = true;
  clearThoughtTimer();
  thoughtNode.classList.remove('active');
  const hasText = Boolean(thoughtRaw.trim());
  thoughtNode.classList.toggle('empty-body', !hasText);
  if (failed) {
    markThoughtCardFailed(thoughtNode, thoughtLabelEl, thoughtTimeEl, thoughtStartMs, hasText);
  } else {
    thoughtNode.classList.add('done-glow');
    triggerFinishGlow(thoughtNode);
    const sec = thoughtStartMs ? ((Date.now() - thoughtStartMs) / 1000).toFixed(1) : '';
    if (thoughtLabelEl) {
      thoughtLabelEl.textContent = hasText
        ? (sec ? `已思考 ${sec}s · 思考链` : '思考过程')
        : (sec ? `已思考 ${sec}s` : '已思考');
    }
    if (thoughtTimeEl) thoughtTimeEl.textContent = hasText ? '点击展开/收起' : '';
  }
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

function isSystemPromptText(text) {
  return /^(?:【目标与计划已更新】|请继续推进以下未完成的目标与计划步骤：|↻\s*已(?:保存并)?同步|▶\s*继续推进当前目标与计划|已同步当前目标与执行计划给\s*AI|已保存并同步更新后的目标与计划给\s*AI|已继续推进当前目标与计划)/.test(String(text || '').trim());
}

function addSystemEvent(label, detail = '') {
  byId('empty').hidden = true;
  const details = document.createElement('details');
  details.className = 'system-event' + (detail ? '' : ' empty-body');

  const summary = document.createElement('summary');
  const dot = document.createElement('i');
  dot.className = 'system-event-dot';
  const labelEl = document.createElement('span');
  labelEl.className = 'system-event-label';
  labelEl.textContent = label || '系统事件';
  summary.append(dot, labelEl);

  if (detail) {
    const hint = document.createElement('span');
    hint.className = 'system-event-hint';
    hint.textContent = '点击查看详情';
    summary.append(hint);
  }
  details.append(summary);

  if (detail) {
    const body = document.createElement('div');
    body.className = 'system-event-body';
    body.textContent = detail;
    details.append(body);
  }

  stack.append(details);
  if (messages) messages.scrollTop = messages.scrollHeight;
  return details;
}

function syncPlanToAgent(reason = 'updated') {
  if (!currentPlanEntries?.length) return false;
  const statusIcons = { completed: '✓', in_progress: '●', failed: '✕', pending: '○' };
  const formatted = currentPlanEntries
    .map((e, idx) => `${idx + 1}. [${statusIcons[e.status] || '○'}] ${e.content ?? e.title ?? ''}`)
    .join('\n');
  const syncPrompt = `【目标与计划已更新】请严格按照以下最新目标与步骤继续执行：\n\n${formatted}`;
  const payload = {
    id: crypto.randomUUID(),
    userText: syncPrompt,
    displayText: reason === 'manual' ? '已同步当前目标与执行计划给 AI' : '已保存并同步更新后的目标与计划给 AI',
    fullPrompt: syncPrompt,
    systemEvent: true,
    systemDetail: formatted,
    thumbUrls: [],
    fileCards: [],
    imagePayload: []
  };
  if (busy) {
    messageQueue.push(payload);
    persistCurrentWorkstate();
    renderQueueBar();
    refresh();
    byId('turn-status').textContent = '已将更新后的计划加入待发送队列';
  } else if (connected || directory) {
    void dispatchTurn(payload);
  }
  return true;
}

function createPlanTextareaEditor({ initialValue = '', placeholder = '', onSave, onCancel }) {
  const wrap = document.createElement('div');
  wrap.className = 'plan-edit-wrap';

  const ta = document.createElement('textarea');
  ta.className = 'plan-inline-textarea inline-rename-input';
  ta.value = initialValue;
  if (placeholder) ta.placeholder = placeholder;

  const acts = document.createElement('div');
  acts.className = 'plan-edit-actions';

  const hint = document.createElement('span');
  hint.className = 'plan-edit-hint';
  hint.textContent = 'Ctrl+Enter 保存并同步 · Esc 取消';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'plan-act-btn';
  cancelBtn.textContent = '取消';

  const saveOnlyBtn = document.createElement('button');
  saveOnlyBtn.type = 'button';
  saveOnlyBtn.className = 'plan-act-btn';
  saveOnlyBtn.textContent = '仅保存';

  const saveSyncBtn = document.createElement('button');
  saveSyncBtn.type = 'button';
  saveSyncBtn.className = 'plan-act-btn sync';
  saveSyncBtn.textContent = '保存并同步给 AI';

  acts.append(hint, cancelBtn, saveOnlyBtn, saveSyncBtn);
  wrap.append(ta, acts);

  let finished = false;
  const finishSave = (syncNow) => {
    if (finished) return;
    finished = true;
    onSave(ta.value.trim(), syncNow);
  };
  const finishCancel = () => {
    if (finished) return;
    finished = true;
    onCancel();
  };

  cancelBtn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); finishCancel(); });
  saveOnlyBtn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); finishSave(false); });
  saveSyncBtn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); finishSave(true); });
  ta.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      finishSave(true);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      finishCancel();
    }
  });
  requestAnimationFrame(() => {
    ta.style.height = Math.min(220, Math.max(76, ta.scrollHeight + 4)) + 'px';
  });
  return { wrap, textarea: ta };
}

byId('plan-dock-sync')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  syncPlanToAgent('manual');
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
        displayText: '已继续推进当前目标与计划',
        fullPrompt: resumeText,
        systemEvent: true,
        systemDetail: remaining,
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
  if (list.querySelector('.plan-add-row')) { list.querySelector('.plan-add-row textarea')?.focus(); return; }
  const row = document.createElement('div');
  row.className = 'plan-entry plan-add-row';
  const { wrap, textarea } = createPlanTextareaEditor({
    initialValue: '',
    placeholder: '输入完整目标或计划步骤（支持多行与拖拽右下角拉伸）…',
    onSave: (val, syncNow) => {
      row.remove();
      if (val) {
        const next = [...(currentPlanEntries || []), { content: val, status: 'pending' }];
        showPlan({ entries: next });
        if (syncNow) syncPlanToAgent('added');
      }
    },
    onCancel: () => {
      row.remove();
    }
  });
  row.append(wrap);
  list.append(row);
  textarea.focus();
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
      if (row.querySelector('.plan-edit-wrap')) return;
      acts.hidden = true;
      const { wrap, textarea } = createPlanTextareaEditor({
        initialValue: currentPlanEntries[idx].content,
        placeholder: '编辑完整目标或计划步骤…',
        onSave: (nextVal, syncNow) => {
          if (nextVal) currentPlanEntries[idx].content = nextVal;
          showPlan({ entries: currentPlanEntries });
          if (syncNow && nextVal) syncPlanToAgent('edited');
        },
        onCancel: () => {
          showPlan({ entries: currentPlanEntries, persist: false });
        }
      });
      textEl.replaceWith(wrap);
      textarea.focus();
      textarea.select();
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
  if (!wasAllDone && allDone) {
    triggerFinishGlow(dock);
    playNotificationSound('done');
  }

  const syncBtn = byId('plan-dock-sync');
  if (syncBtn) syncBtn.hidden = !entries.length;
  if (doneBtn) doneBtn.hidden = allDone;
  if (pauseBtn) {
    pauseBtn.hidden = allDone;
    pauseBtn.textContent = planPaused ? '继续' : '暂停';
    pauseBtn.classList.toggle('active', planPaused);
  }
  const activeFirstLine = activeText ? (activeText.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '') : '';
  titleEl.textContent = allDone
    ? '目标已完成'
    : planPaused
      ? '目标已暂停'
      : activeFirstLine
        ? `正在推进 · ${activeFirstLine}`
        : '目标与执行计划';
  countEl.textContent = `${doneCount} / ${entries.length}`;
  dock.hidden = false;
  if (!allDone) dock.open = true;
  if (persist) persistCurrentWorkstate();
}

function seedGoalPlan(userText) {
  const m = String(userText || '').trim().match(/^\/(goal|plan)\s+([\s\S]+)$/i);
  if (!m) return;
  const fullText = m[2].trim();
  if (!fullText) return;
  planPaused = false;
  showPlan({
    entries: [{
      content: `${m[1].toLowerCase() === 'goal' ? '目标' : '计划'}：${fullText}`,
      status: 'in_progress',
      seeded: true
    }]
  });
}

function moveReplyToBottom(articleEl, containerEl, { scroll = false } = {}) {
  const wrap = articleEl?.closest?.('.message-wrap');
  if (wrap && containerEl && wrap.parentElement === containerEl && containerEl.lastElementChild !== wrap) {
    containerEl.append(wrap);
  }
  if (scroll && messages) {
    messages.scrollTop = messages.scrollHeight;
    requestAnimationFrame(() => {
      if (messages) messages.scrollTop = messages.scrollHeight;
    });
  }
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
  playNotificationSound('attention');
  sendDesktopNotification({
    title: 'Hachimi 需要你的权限确认',
    body: data?.toolCall?.title || 'AI 正在等待你确认一项操作',
    sessionId: current?.session || null
  });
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
      slot.reply.classList.toggle('alert-warning', Boolean(classifySystemAlert(cleanBg)));
      moveReplyToBottom(slot.reply, slot.stageEl);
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
      moveReplyToBottom(slot.reply, slot.stageEl);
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
    if (reply) moveReplyToBottom(reply, stack, { scroll: true });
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
      moveReplyToBottom(reply, stack);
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
  if (!directory) {
    gitInfo = { isRepo: false, branch: '', files: {}, dirtyCount: 0, insertions: 0, deletions: 0 };
    badge.hidden = true;
    if (railBadge) railBadge.hidden = true;
    return;
  }
  try {
    gitInfo = await window.harness.gitStatus();
    if (gitInfo.isRepo) {
      badge.textContent = `${gitInfo.branch}${gitInfo.dirtyCount ? ` · ${gitInfo.dirtyCount}` : ''}`;
      badge.title = gitInfo.dirtyCount
        ? `当前仓库 ${gitInfo.branch} 分支有 ${gitInfo.dirtyCount} 个变更文件 (+${gitInfo.insertions || 0} / -${gitInfo.deletions || 0})，点击打开左侧项目栏查看`
        : `当前仓库 ${gitInfo.branch} 分支工作区干净`;
      badge.hidden = false;
      if (railBadge) {
        railBadge.textContent = String(gitInfo.dirtyCount);
        railBadge.hidden = !gitInfo.dirtyCount;
      }
    } else {
      badge.hidden = true;
      if (railBadge) railBadge.hidden = true;
    }
  } catch {
    badge.hidden = true;
    if (railBadge) railBadge.hidden = true;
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

function applyConnectionResult(result) {
  current ??= { id: result.session || crypto.randomUUID(), title: '新会话', turns: [] };
  current.session = result.session;
  current.directory = result.directory;
  if (!isSmokeMode && current.session) {
    try { localStorage.setItem(LAST_SESSION_KEY, current.session); } catch {}
  }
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
}

async function connect(mode = 'auto', skipReplay = false) {
  changing = true;
  connPopover.hidden = true;
  notice();
  if (!connected) setConnection(false, '连接中…');
  try {
    const result = await window.harness.connect(current?.session, current?.directory || directory, mode, skipReplay);
    applyConnectionResult(result);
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
  if (isSmokeMode) return [];
  try {
    const list = await window.harness.listSessions();
    if (Array.isArray(list)) {
      remoteSessions = list;
      updateHistory();
    }
  } catch (err) {
    notice(err);
  }
  return remoteSessions;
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
  const nonImgAtts = attachments.filter((a) => a.type !== 'image');
  const imgAtts = attachments.filter((a) => a.type === 'image');
  const quote = activeQuote ? { ...activeQuote } : null;
  const quoteBlock = quote
    ? `[引用 · ${quote.label}]\n` + quote.text.split('\n').map((l) => `> ${l}`).join('\n')
    : '';
  const fullPrompt = [quoteBlock, ...nonImgAtts.map((a) => a.content).filter(Boolean), userText].filter(Boolean).join('\n\n');
  if (!fullPrompt && !imgAtts.length) return null;
  const displayText = userText;
  return {
    id: crypto.randomUUID(),
    userText,
    displayText,
    fullPrompt,
    quote,
    thumbUrls: imgAtts.map((a) => ({ label: a.label, filePath: a.filePath, size: a.size, previewUrl: a.previewUrl })).filter((x) => x.previewUrl),
    fileCards: nonImgAtts.map((a) => ({ type: a.type, kind: a.kind, ext: a.ext, label: a.label, filePath: a.filePath, size: a.size, content: a.content, previewUrl: a.previewUrl })),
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
  clearComposerQuote();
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
  lastTurnPayload = payload;

  notice();
  reply = null;
  replyRaw = '';
  resetThoughtState();
  seedGoalPlan(payload.userText);

  if (payload.systemEvent) {
    addSystemEvent(payload.displayText, payload.systemDetail || '');
  } else {
    addMessage('user', payload.displayText, payload.thumbUrls, payload.fileCards || [], payload.quote || null);
  }
  if (!runThread.turns.length && !payload.systemEvent) {
    const firstFile = payload.fileCards?.[0]?.label;
    runThread.title = (payload.userText || payload.displayText || payload.quote?.text || (firstFile ? `文件: ${firstFile}` : '图片对话')).replace(/\s+/g, ' ').slice(0, 46);
  }
  const turn = {
    user: payload.displayText || (payload.fileCards?.length ? `[文件: ${payload.fileCards.map((f) => f.label).join(', ')}]` : (payload.quote ? '[引用回复]' : '[图片]')),
    assistant: '',
    ...(payload.quote ? { quote: payload.quote } : {}),
    ...(payload.systemEvent ? { systemEvent: true, systemDetail: payload.systemDetail || '' } : {})
  };
  runThread.turns.push(turn);
  updateHistory();

  busy = true;
  activeTurnErrored = false;
  if (!isSmokeMode) startThinkingIndicator();
  characterState('处理中');
  byId('turn-status').textContent = '正在思考…';
  refresh();

  let stopReason = '';
  let turnFailed = false;
  let turnErrorText = '';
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
    turnFailed = true;
    turnErrorText = String(error?.message ?? error ?? '').trim();
    if (current === runThread) {
      notice(error);
      byId('turn-status').textContent = '请求失败';
    }
  } finally {
    const isStillActive = current === runThread;
    if (isStillActive) {
      finishThinkingIndicator(true);
      if (reply) moveReplyToBottom(reply, stack, { scroll: true });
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
      const replyAlert = classifySystemAlert(turn.assistant);
      const isErrorTurn = turnFailed || Boolean(replyAlert);
      activeTurnErrored = isErrorTurn;
      if (isErrorTurn && thoughtNode) {
        markThoughtCardFailed(thoughtNode, thoughtLabelEl, thoughtTimeEl, thoughtStartMs, Boolean(thoughtRaw.trim()));
      }
      const shouldDrain = !queuePaused && messageQueue.length > 0 && connected && !changing && (stopReason !== 'cancelled' || drainAfterCancel);
      drainAfterCancel = false;
      const hasUnfinishedPlan = Boolean(currentPlanEntries?.length && currentPlanEntries.some((e) => e.status === 'pending' || e.status === 'in_progress'));
      const needsUserChoice = Boolean(reply?.querySelector('.qa-card'));
      const isNormalEnd = !stopReason || stopReason === 'end_turn';

      if (isErrorTurn) {
        characterState('出错');
        playNotificationSound('attention');
        sendDesktopNotification({
          title: `Hachimi 遇到异常：${runThread.title || '当前会话'}`,
          body: (turnErrorText || turn.assistant).replace(/\s+/g, ' ').slice(0, 120),
          sessionId: runSessionId || runThread.id
        });
      } else if (stopReason === 'cancelled') {
        characterState('待机');
      } else if (shouldDrain) {
        characterState('处理中');
      } else if (needsUserChoice) {
        characterState('等待确认');
        playNotificationSound('attention');
        sendDesktopNotification({
          title: `Hachimi 需要你的确认：${runThread.title || '当前会话'}`,
          body: turn.assistant.replace(/\s+/g, ' ').slice(0, 120),
          sessionId: runSessionId || runThread.id
        });
      } else if (hasUnfinishedPlan || planPaused || !isNormalEnd) {
        characterState('待机');
      } else if (turn.assistant) {
        characterState('完成');
        playNotificationSound('done');
        sendDesktopNotification({
          title: `Hachimi 已完成：${runThread.title || '当前会话'}`,
          body: turn.assistant.replace(/\s+/g, ' ').slice(0, 120),
          sessionId: runSessionId || runThread.id
        });
      } else {
        characterState('待机');
      }

      void refreshGitStatus();
      if (!isSmokeMode) void refreshUsageStats(true);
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
      const rawBg = bgSlot ? (bgSlot.replyRaw || bgSlot.reply?.textContent || '') : '';
      if (bgSlot) {
        bgSlot.busy = false;
        bgSlot.finishStreaming = null;
        bgSlot.turnStatus = turnFailed ? '请求失败' : (stopReason === 'cancelled' ? '已停止' : '');
        turn.assistant = stripGoalDirectives(rawBg);
      }
      const bgAlert = classifySystemAlert(turn.assistant);
      const bgFailed = turnFailed || Boolean(bgAlert);
      if (bgSlot) {
        bgSlot.errored = bgFailed;
        if (bgFailed && bgSlot.thoughtNode) {
          markThoughtCardFailed(bgSlot.thoughtNode, bgSlot.thoughtLabelEl, bgSlot.thoughtTimeEl, bgSlot.thoughtStartMs, Boolean(bgSlot.thoughtRaw?.trim()));
        }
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
      const bgHasUnfinishedPlan = Boolean(bgSlot?.planEntries?.length && bgSlot.planEntries.some((e) => e.status === 'pending' || e.status === 'in_progress'));
      const bgNeedsUserChoice = Boolean(bgSlot?.reply?.querySelector('.qa-card'));
      const bgIsNormalEnd = !stopReason || stopReason === 'end_turn';
      if (runThread.id) {
        const meta = getMeta(runThread.id);
        sessionMeta[runThread.id] = { ...meta, unread: true };
        saveSessionMeta();
      }
      if (bgFailed) {
        playNotificationSound('attention');
        sendDesktopNotification({
          title: `后台会话出错：${runThread.title || '新会话'}`,
          body: (turnErrorText || turn.assistant || '请返回查看报错详情').replace(/\s+/g, ' ').slice(0, 120),
          sessionId: runSessionId || runThread.id,
          force: true
        });
      } else if (bgNeedsUserChoice) {
        playNotificationSound('attention');
        sendDesktopNotification({
          title: `后台会话需要确认：${runThread.title || '新会话'}`,
          body: turn.assistant.replace(/\s+/g, ' ').slice(0, 120),
          sessionId: runSessionId || runThread.id,
          force: true
        });
      } else if (!bgHasUnfinishedPlan && !bgSlot?.planPaused && bgIsNormalEnd && stopReason !== 'cancelled' && turn.assistant && !bgSlot?.queue?.length) {
        playNotificationSound('done');
        sendDesktopNotification({
          title: `后台会话已完成：${runThread.title || '新会话'}`,
          body: turn.assistant.replace(/\s+/g, ' ').slice(0, 120),
          sessionId: runSessionId || runThread.id,
          force: true
        });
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
    // Evict from liveSlots & persisted workstates so deleted conversations never reappear
    const deletedSlot = liveSlots.get(target.id) || (target.session ? slotBySessionId.get(target.session) : null);
    if (deletedSlot) {
      liveSlots.delete(deletedSlot.id);
      if (deletedSlot.sessionId) slotBySessionId.delete(deletedSlot.sessionId);
    }
    liveSlots.delete(target.id);
    if (target.session) slotBySessionId.delete(target.session);
    delete persistedWorkstates[workstateKey(target)];
    try { localStorage.setItem(WORKSTATE_KEY, JSON.stringify(persistedWorkstates)); } catch {}
    sessionDrafts.delete(draftKeyOf(target));

    if (target.remote) {
      sessionMeta[target.id] = { ...meta, hidden: true };
      saveSessionMeta();
    } else {
      threads = threads.filter((t) => t.id !== target.id);
      try { localStorage.setItem('threads', JSON.stringify(threads)); } catch {}
    }

    const wasCurrent = Boolean(current && (current.id === target.id || (target.session && current.session === target.session)));
    if (wasCurrent) {
      const deadSid = current.session;
      const wasBusy = busy;
      current = null;
      busy = false;
      connected = false;
      if (deadSid && !wasBusy) void window.harness.disconnect(deadSid).catch(() => {});
      void openThread(null);
    } else {
      updateHistory();
    }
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
  // Only include live background sessions that actually have messages, running turns, or pending permissions
  for (const slot of liveSlots.values()) {
    const t = slot.thread;
    if (!t || seenIds.has(t.id) || (t.session && seenSessions.has(t.session))) continue;
    const hasActivity = Boolean(slot.busy || slot.permissions?.size || t.turns?.length || t.remote);
    if (!hasActivity) continue;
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
  const hasNodes = Boolean(stack.querySelector('.message-wrap,.tool,.thought,.system-event'));
  const hasRealContent = Boolean(busy || hasNodes || current.turns?.length || current.remote || permissions.size || messageQueue.length);
  if (!hasRealContent) {
    // Discard empty idle draft instead of turning it into a phantom sidebar session!
    liveSlots.delete(current.id);
    if (current.session) slotBySessionId.delete(current.session);
    return;
  }

  const existing = liveSlots.get(current.id) || (current.session ? slotBySessionId.get(current.session) : null);
  const stageEl = existing?.stageEl || document.createElement('div');
  const permEl = existing?.permEl || document.createElement('div');
  stageEl.replaceChildren();
  permEl.replaceChildren();
  for (const el of [...stack.querySelectorAll('.message-wrap,.tool,.thought,.system-event,.plan-card')]) {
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
    errored: activeTurnErrored,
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
  activeTurnErrored = false;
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
  activeTurnErrored = Boolean(slot.errored);

  stack.querySelectorAll('.message-wrap,.tool,.thought,.system-event,.plan-card').forEach((el) => el.remove());
  for (const el of [...slot.stageEl.children]) stack.append(el);
  byId('permissions').replaceChildren(...slot.permEl.children);
  byId('empty').hidden = Boolean(stack.querySelector('.message-wrap,.tool,.thought,.system-event'));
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
  characterState(permissions.size ? '等待确认' : (busy ? '处理中' : (slot.errored ? '出错' : '待机')));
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
  if (!isSmokeMode && remote?.session) {
    try { localStorage.setItem(LAST_SESSION_KEY, remote.session); } catch {}
  }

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
  stack.querySelectorAll('.message-wrap,.tool,.thought,.system-event,.plan-card').forEach((element) => element.remove());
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
        else if (msg.role === 'user' && isSystemPromptText(msg.text)) addSystemEvent('已同步目标与执行计划给 AI', msg.text);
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
    if (!isSmokeMode && thread.session) {
      try { localStorage.setItem(LAST_SESSION_KEY, thread.session); } catch {}
    }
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

  // Never eagerly create a phantom ACP session when opening an empty new-chat canvas or after deleting a session.
  // Session creation happens lazily the moment the user actually sends a message (dispatchTurn -> connect()).
  if (!prevBusy && prevThread?.session && !thread && isSmokeMode) {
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
  stack.querySelectorAll('.message-wrap,.tool,.thought,.system-event,.plan-card').forEach((element) => element.remove());
  byId('empty').hidden = false;
  // Clicking "+ 新建会话" (thread === null) preserves any unsent draft & attachments the user already typed!
  if (thread) {
    promptInput.value = sessionDrafts.get(draftKeyOf(thread)) ?? '';
    attachments.length = 0;
    renderAttachments();
    clearComposerQuote();
    restorePersistedWorkstate(workstateKey(thread), { restoreDraft: !promptInput.value });
  }
  autoGrowPrompt();
  notice();
  byId('turn-status').textContent = '';
  for (const turn of thread?.turns ?? []) {
    if (turn.systemEvent || isSystemPromptText(turn.user)) {
      addSystemEvent(turn.user || '已同步目标与执行计划给 AI', turn.systemDetail || '');
    } else {
      addMessage('user', turn.user, [], [], turn.quote || null);
    }
    if (turn.assistant) addMessage('agent', turn.assistant);
  }
  if (thread?.directory) showDirectory(await window.harness.restoreWorkspace(thread.directory));
  else if (targetDirectory) {
    try { showDirectory(await window.harness.restoreWorkspace(targetDirectory)); } catch { showDirectory(targetDirectory); }
  } else if (!directory) {
    await window.harness.initial().then(({ directory: initial }) => showDirectory(initial));
  }

  setConnection(false, thread?.session ? '继续会话' : '连接 Antigravity');
  if (thread || !activeOptions.length) renderConfig([]);
  characterState('待机');
  updateHistory();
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
byId('conn-pop-login').addEventListener('click', () => { connPopover.hidden = true; void openCliLoginDialog(); });
byId('conn-pop-update').addEventListener('click', () => { connPopover.hidden = true; void triggerCliUpdate(true); });
byId('conn-pop-eco').addEventListener('click', () => openEcoDialog('kernel'));

byId('hero-connect-btn').addEventListener('click', () => void connectOrChoose());
byId('hero-login-btn').addEventListener('click', () => void openCliLoginDialog());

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
  const guessKind = (ext) => {
    if (ext === '.pdf') return 'pdf';
    if (ext === '.svg') return 'svg';
    if (ext === '.html' || ext === '.htm') return 'html';
    if (ext === '.md' || ext === '.markdown') return 'markdown';
    if (['.mp4', '.webm', '.mov', '.mkv', '.avi'].includes(ext)) return 'video';
    if (['.wav', '.mp3', '.m4a', '.ogg', '.flac', '.aac'].includes(ext)) return 'audio';
    if (['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.csv'].includes(ext)) return 'office';
    if (['.zip', '.7z', '.rar', '.tar', '.gz'].includes(ext)) return 'archive';
    if (['.psd', '.ai', '.fig', '.cmo3', '.moc3', '.can3', '.blend', '.fbx', '.obj', '.glb', '.gltf'].includes(ext)) return 'design';
    return 'code';
  };
  for (const f of [...(e.dataTransfer?.files ?? [])].slice(0, 8)) {
    const filePath = window.harness.getPathForFile?.(f) || f.path || '';
    const dot = f.name.lastIndexOf('.');
    const ext = dot >= 0 ? f.name.slice(dot).toLowerCase() : '';
    if (f.type.startsWith('image/')) {
      await addImageFile(f).catch(notice);
      const last = attachments[attachments.length - 1];
      if (last && last.type === 'image') { last.filePath = filePath; last.size = f.size; last.ext = ext; renderAttachments(); }
    } else {
      const kind = guessKind(ext);
      const isTextLike = !['pdf', 'video', 'audio', 'office', 'archive', 'design'].includes(kind) && f.size <= 512 * 1024;
      let embedded = '';
      if (isTextLike) {
        try {
          const text = await f.text();
          if (!text.includes('\0')) embedded = text.slice(0, 14000);
        } catch {}
      }
      attachments.push({
        id: crypto.randomUUID(),
        type: embedded ? 'text' : 'file',
        kind: embedded ? kind : (kind === 'code' ? 'binary' : kind),
        ext,
        label: f.name,
        filePath,
        size: f.size,
        content: embedded
          ? `以下是拖入文件 \`${filePath || f.name}\` 的内容：\n\`\`\`\n${embedded}\n\`\`\``
          : `拖入文件 \`${filePath || f.name}\`（类型 ${ext || 'file'}，大小 ${formatBytes(f.size) || '未知'}），如需查看请使用 read_file 或对应工具读取。`
      });
      renderAttachments();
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
      { label: '在右侧预览', action: () => openPreviewForFile(href) },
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
        label: sel ? '引用选中内容' : '引用此消息',
        action: () => {
          const role = msgEl.classList.contains('user') ? 'user' : 'agent';
          setComposerQuote(sel || raw, role);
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
  const popovers = [ctxMenuEl, sessionMenuEl, addCtxMenu, permModeMenu, connPopover, byId('selection-bar')];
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
    if (document.body.classList.contains('still') || document.body.classList.contains('resizing') || document.body.classList.contains('no-cursor-glow')) return;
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
    if (e.buttons & 1) return;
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

// Quote bar & text selection floating bar
byId('quote-bar-clear')?.addEventListener('click', () => clearComposerQuote());
(() => {
  const selBar = byId('selection-bar');
  const selCopyBtn = byId('selection-copy-btn');
  const selQuoteBtn = byId('selection-quote-btn');
  selBar?.addEventListener('mousedown', (e) => e.preventDefault());
  selCopyBtn?.addEventListener('click', () => {
    const text = window.getSelection()?.toString() || '';
    if (!text.trim()) return;
    copyText(text, '已复制选中文本');
    selCopyBtn.textContent = '已复制';
    setTimeout(() => { selCopyBtn.textContent = '复制'; hideSelectionBar(); }, 700);
  });
  selQuoteBtn?.addEventListener('click', () => {
    const sel = window.getSelection();
    const text = sel?.toString()?.trim() || '';
    if (!text) return;
    const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
    const msgEl = anchorEl?.closest?.('.message');
    const role = msgEl?.classList.contains('user') ? 'user' : 'agent';
    setComposerQuote(text, role);
    sel.removeAllRanges();
    hideSelectionBar();
  });
  document.addEventListener('mouseup', () => setTimeout(updateSelectionBar, 0));
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) hideSelectionBar();
  });
  messages?.addEventListener('scroll', hideSelectionBar, { passive: true });
})();

// Ensure OS clipboard receives non-editable text selections on Ctrl+C / copy
document.addEventListener('copy', (event) => {
  const active = document.activeElement;
  const isEditable = active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable);
  if (isEditable) return;
  const selText = window.getSelection()?.toString() || '';
  if (!selText) return;
  event.preventDefault();
  event.clipboardData?.setData('text/plain', selText);
  copyText(selText);
});

// Global shortcuts
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'c') {
    const active = document.activeElement;
    const isEditable = active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable);
    if (!isEditable) {
      const selText = window.getSelection()?.toString() || '';
      if (selText) {
        event.preventDefault();
        copyText(selText);
      }
    }
  }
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
    void loadCustomSounds();
    void checkCliStatus();
    void refreshUsageStats(false);
    startLiveQuotaLoop();
    // Read-only session list sync on startup, then restore & auto-connect the last active session over the warm ACP client (NEVER creating a phantom empty session)!
    void (async () => {
      const synced = await syncRemoteSessions();
      if (ecosystem.cli?.autoConnect === false || current || connected || changing) return;
      let lastSid = '';
      try { lastSid = localStorage.getItem(LAST_SESSION_KEY) || ''; } catch {}
      const list = synced?.length ? synced : remoteSessions;
      const targetRemote = (lastSid && list.find((r) => r.session === lastSid)) || list[0] || null;
      if (targetRemote) {
        await openRemoteSession(targetRemote);
        return;
      }
      const targetLocal = (lastSid && threads.find((t) => t.session === lastSid)) || threads.find((t) => t.session);
      if (targetLocal) {
        await openThread(targetLocal);
        await connect('auto');
      }
    })();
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
  const workbenchOpens = !workbench.hidden && !previewPaneEl.hidden && byId('file-save').disabled;
  byId('wb-close').click();
  byId('preview-close').click();
  const workbenchCloses = workbench.hidden && previewPaneEl.hidden;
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
  const replyAtBottomAfterTools = Boolean(reply && reply.closest('.message-wrap') === stack.lastElementChild);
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
    replyAtBottomAfterTools,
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
  seedGoalPlan('/goal 第一行超长目标说明\n第二行详细验收标准：' + '详细内容'.repeat(30));
  const fullGoalText = byId('plan-dock-list').querySelector('.plan-entry-text')?.textContent || '';
  byId('plan-dock-list').querySelector('.plan-mini-btn')?.click();
  const planEditTa = byId('plan-dock-list').querySelector('.plan-inline-textarea');
  const planSyncBtn = [...byId('plan-dock-list').querySelectorAll('.plan-act-btn')].find((b) => b.textContent.includes('同步给 AI'));
  const planCancelBtn = [...byId('plan-dock-list').querySelectorAll('.plan-act-btn')].find((b) => b.textContent === '取消');
  result.planFullTextAndResizableEditor = fullGoalText.length > 140
    && fullGoalText.includes('第二行详细验收标准')
    && Boolean(planEditTa && planSyncBtn)
    && getComputedStyle(planEditTa).resize === 'vertical'
    && getComputedStyle(byId('plan-dock-list')).resize === 'vertical';
  planCancelBtn?.click();
  clearPlanDock(true);
  // Verify programmatic maximize -> unmaximize toggle and UI sync
  const wasMax = await window.harness.winIsMaximized();
  const afterMax = await window.harness.winMaximize();
  applyWinMaximizedUI(afterMax);
  const maxClassOk = afterMax !== wasMax && document.body.classList.contains('maximized') === afterMax;
  const afterRestore = await window.harness.winMaximize();
  applyWinMaximizedUI(afterRestore);
  result.windowMaximizeToggle = maxClassOk && afterRestore === wasMax && document.body.classList.contains('maximized') === wasMax;
  result.windowControlsVisible = ['win-min', 'win-max', 'win-close'].every((id) => {
    const r = byId(id)?.getBoundingClientRect();
    return Boolean(r && r.width >= 28 && r.height >= 24 && r.left >= 0 && r.right <= window.innerWidth + 1 && r.top >= 0 && r.bottom <= 48);
  });
  notice('⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1m15s.');
  result.quotaAlertHighlight = !byId('notice').hidden && byId('notice').classList.contains('alert-warn') && byId('notice').textContent.includes('1m15s');
  result.errorPoseOnAlert = byId('character').getAttribute('src').includes('error.webp')
    && byId('character-state').textContent.includes('出错')
    && byId('companion').classList.contains('error');
  notice('');
  result.errorPoseClears = byId('character').getAttribute('src').includes('idle.webp')
    && !byId('companion').classList.contains('error');
  const histWarnNode = addMessage('agent', '⚠ There was a network issue connecting to the server, please try again.');
  result.historyWarningHighlighted = histWarnNode.classList.contains('alert-warning');
  startThinkingIndicator();
  finishThinkingIndicator(true, { failed: true });
  result.errorThoughtCardStyle = Boolean(thoughtNode?.classList.contains('error-glow') && !thoughtNode?.classList.contains('done-glow') && thoughtLabelEl?.textContent.includes('思考中断'));
  thoughtNode?.remove();
  resetThoughtState();
  histWarnNode.closest('.message-wrap')?.remove();
  result.loginDialogReady = Boolean(byId('cli-login-dialog') && byId('cli-login-code') && byId('cli-login-submit-btn'));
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
  // Verify voice recorder UI + WAV encoder header + live countdown precision + distinct file/link/code colors
  const wavTest = encodeWav16k([new Float32Array(1600)], 16000);
  const wavHeader = String.fromCharCode(...wavTest.slice(0, 4)) + String.fromCharCode(...wavTest.slice(8, 12));
  result.voiceControlsReady = Boolean(byId('voice-btn') && byId('voice-bar') && byId('voice-dl-bar') && wavHeader === 'RIFFWAVE' && (await window.harness.voiceStatus())?.available);
  const styleHost = document.createElement('div');
  styleHost.style.position = 'fixed';
  styleHost.style.left = '-9999px';
  document.body.append(styleHost);
  window.renderMarkdown(styleHost, '查看 `README.md` 与 `const x = 1` 和 https://example.com\n```js\nconst y = 2;\n```');
  const cFile = getComputedStyle(styleHost.querySelector('.md-file-link')).color;
  const cLink = getComputedStyle(styleHost.querySelector('.md-link')).color;
  const cCode = getComputedStyle(styleHost.querySelector('.md-inline-code')).color;
  const cBlockBg = getComputedStyle(styleHost.querySelector('.md-code-block')).backgroundColor;
  styleHost.remove();
  result.distinctMarkdownVisuals = cFile !== cLink && cFile !== cCode && cLink !== cCode && Boolean(cBlockBg);
  result.liveQuotaCountdown = fmtResetCountdown(new Date(Date.now() + 95000).toISOString()).includes('秒后重置');
  // Verify cursor-glow toggle, dual sound toggles, desktop notify toggle, and right-side preview drawer
  const glowCb = byId('cursor-glow-enabled');
  glowCb.checked = false;
  glowCb.dispatchEvent(new Event('input'));
  const glowDisabledOk = document.body.classList.contains('no-cursor-glow');
  glowCb.checked = true;
  glowCb.dispatchEvent(new Event('input'));
  const doneCb = byId('sound-done');
  const attCb = byId('sound-attention');
  const notifyCb = byId('desktop-notify');
  doneCb.checked = false; doneCb.dispatchEvent(new Event('input'));
  attCb.checked = false; attCb.dispatchEvent(new Event('input'));
  notifyCb.checked = false; notifyCb.dispatchEvent(new Event('input'));
  const soundToggleOk = appearance['sound-done'] === false && appearance['sound-attention'] === false && appearance['desktop-notify'] === false;
  doneCb.checked = true; doneCb.dispatchEvent(new Event('input'));
  attCb.checked = true; attCb.dispatchEvent(new Event('input'));
  notifyCb.checked = true; notifyCb.dispatchEvent(new Event('input'));
  result.soundAndCursorToggle = glowDisabledOk && !document.body.classList.contains('no-cursor-glow') && soundToggleOk && appearance['sound-done'] === true && appearance['sound-attention'] === true;
  window.onMarkdownCodePreview('html', '<h1>Hello Preview</h1>');
  const previewOpenOk = !byId('preview-pane').hidden && document.body.classList.contains('preview-open') && Boolean(byId('preview-body').querySelector('iframe'));
  togglePreviewPane(false);
  result.rightPreviewDrawer = previewOpenOk && byId('preview-pane').hidden;
  // Verify switching away from an empty draft never creates a phantom "新会话" in the sidebar
  await openThread(null);
  current = { id: 'phantom-empty-check', session: 'phantom-sid', title: '新会话', directory, turns: [] };
  connected = true;
  saveActiveToSlot();
  updateHistory();
  const noPhantom = !byId('history').querySelector('[data-sid="phantom-empty-check"]') && !liveSlots.has('phantom-empty-check');
  current = null;
  connected = false;
  result.noPhantomNewSessions = noPhantom;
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
  // Verify text selection + native copy + message quote workflow
  const selMsg = addMessage('agent', 'Selectable copy check 123');
  const selWrap = selMsg.closest('.message-wrap');
  const selRange = document.createRange();
  selRange.selectNodeContents(selMsg);
  const domSel = window.getSelection();
  domSel.removeAllRanges();
  domSel.addRange(selRange);
  const pickedText = domSel.toString().trim();
  const hasQuoteBtn = [...(selWrap?.querySelectorAll('.msg-act-btn') || [])].some((b) => b.textContent === '引用');
  result.textSelectable = getComputedStyle(selMsg).userSelect === 'text'
    && pickedText.includes('Selectable copy check 123')
    && hasQuoteBtn
    && copyText(pickedText);
  domSel.removeAllRanges();
  selWrap?.remove();

  setComposerQuote('Quoting this agent insight', 'agent', { focus: false });
  const quoteBarVisible = !byId('quote-bar').hidden && byId('quote-bar-text').textContent.includes('Quoting this agent insight');
  promptInput.value = '请进一步解释';
  const qPayload = captureComposerPayload();
  const qUserMsg = addMessage('user', qPayload?.displayText || '', [], [], qPayload?.quote || null);
  result.messageQuoteWorks = quoteBarVisible
    && Boolean(qPayload?.fullPrompt.includes('> Quoting this agent insight') && qPayload?.fullPrompt.includes('请进一步解释'))
    && Boolean(qUserMsg.querySelector('.msg-quote-chip')?.textContent.includes('Quoting this agent insight'));
  qUserMsg.closest('.message-wrap')?.remove();
  clearComposerQuote();

  promptInput.value = '/';
  promptInput.setSelectionRange(1, 1);
  await updateComposerPopup();
  for (let k = 0; k < 8; k++) {
    promptInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  }
  const activePopupBtn = composerPopup.querySelector('.popup-item.active');
  result.popupKeyboardScrolls = !composerPopup.hidden
    && popupIndex > 0
    && Boolean(activePopupBtn)
    && activePopupBtn.offsetTop >= composerPopup.scrollTop
    && activePopupBtn.offsetTop + activePopupBtn.offsetHeight <= composerPopup.scrollTop + composerPopup.clientHeight + 2;
  closePopup();

  const railBtns = [...byId('activity-rail').querySelectorAll('.rail-btn')].map((b) => b.id);
  result.uiCleanupVerified = railBtns.join(',') === 'rail-home,rail-auto,rail-eco,rail-theme'
    && !workbench.querySelector('.editor-pane')
    && Boolean(previewPaneEl.querySelector('#editor-pane'))
    && Boolean(byId('export-chat')?.querySelector('path')?.getAttribute('d')?.startsWith('M8 10V2.5'));

  const evNode = addSystemEvent('已保存并同步更新后的目标与计划给 AI', '1. [●] 测试步骤');
  result.systemEventNotUserBubble = evNode.classList.contains('system-event') && !evNode.closest('.message.user') && !evNode.classList.contains('user');
  evNode.remove();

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
