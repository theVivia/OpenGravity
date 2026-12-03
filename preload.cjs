const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('harness', {
  winMinimize: () => ipcRenderer.invoke('win:minimize'),
  winMaximize: () => ipcRenderer.invoke('win:maximize'),
  winClose: () => ipcRenderer.invoke('win:close'),
  winIsMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  subscribeWinState: (handler) => ipcRenderer.on('win:state', (_e, state) => handler(state)),

  initial: () => ipcRenderer.invoke('app:initial'),
  choose: () => ipcRenderer.invoke('app:choose'),
  restoreWorkspace: (directory) => ipcRenderer.invoke('app:restoreWorkspace', directory),
  openFolder: () => ipcRenderer.invoke('app:openFolder'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  openLocalFile: (fileUrl) => ipcRenderer.invoke('app:openLocalFile', fileUrl),

  cliStatus: () => ipcRenderer.invoke('cli:status'),
  cliLogin: () => ipcRenderer.invoke('cli:login'),
  cliInstall: () => ipcRenderer.invoke('cli:install'),

  listFiles: (path) => ipcRenderer.invoke('workspace:list', path),
  readFile: (path) => ipcRenderer.invoke('workspace:read', path),
  saveFile: (path, text, version) => ipcRenderer.invoke('workspace:save', path, text, version),
  createEntry: (path, isDir) => ipcRenderer.invoke('workspace:create', path, isDir),
  renameEntry: (fromPath, toPath) => ipcRenderer.invoke('workspace:rename', fromPath, toPath),
  removeEntry: (path) => ipcRenderer.invoke('workspace:remove', path),
  diffFile: (path) => ipcRenderer.invoke('workspace:diff', path),
  gitStatus: () => ipcRenderer.invoke('workspace:gitStatus'),
  searchFiles: (query) => ipcRenderer.invoke('workspace:searchFiles', query),
  searchText: (query) => ipcRenderer.invoke('workspace:searchText', query),
  pickContextFiles: () => ipcRenderer.invoke('context:pickFiles'),
  pickContextFolder: () => ipcRenderer.invoke('context:pickFolder'),

  runCommand: (command) => ipcRenderer.invoke('terminal:run', command),
  killCommand: () => ipcRenderer.invoke('terminal:kill'),
  subscribeTerminal: (handler) => ipcRenderer.on('terminal:event', (_event, payload) => handler(payload)),

  exportChat: (title, markdown) => ipcRenderer.invoke('chat:export', title, markdown),

  importTheme: () => ipcRenderer.invoke('theme:import'),
  exportTheme: (theme) => ipcRenderer.invoke('theme:export', theme),

  getEcosystem: () => ipcRenderer.invoke('eco:get'),
  saveCli: (cli) => ipcRenderer.invoke('eco:saveCli', cli),
  saveMcp: (servers) => ipcRenderer.invoke('eco:saveMcp', servers),
  saveSkills: (skills) => ipcRenderer.invoke('eco:saveSkills', skills),
  saveRegistries: (urls) => ipcRenderer.invoke('eco:saveRegistries', urls),
  communityCatalog: () => ipcRenderer.invoke('community:catalog'),
  communityInstall: (specOrPkg) => ipcRenderer.invoke('community:install', specOrPkg),
  importJson: (title) => ipcRenderer.invoke('eco:importJson', title),
  exportJson: (defaultName, payload) => ipcRenderer.invoke('eco:exportJson', defaultName, payload),
  importCharacterPack: () => ipcRenderer.invoke('eco:importCharacterPack'),
  removeCharacterPack: (id) => ipcRenderer.invoke('eco:removeCharacterPack', id),

  readHistory: (sessionId) => ipcRenderer.invoke('acp:readHistory', sessionId),
  usageStats: (force) => ipcRenderer.invoke('acp:usageStats', force),
  listSessions: () => ipcRenderer.invoke('acp:listSessions'),
  connect: (session, directory, mode, skipReplay) => ipcRenderer.invoke('acp:connect', session, directory, mode, skipReplay),
  disconnect: (sessionId) => ipcRenderer.invoke('acp:disconnect', sessionId),
  configure: (id, value, sessionId) => ipcRenderer.invoke('acp:config', id, value, sessionId),
  send: (text, images, sessionId) => ipcRenderer.invoke('acp:send', text, images, sessionId),
  cancel: (sessionId) => ipcRenderer.invoke('acp:cancel', sessionId),
  decide: (id, option, sessionId) => ipcRenderer.invoke('acp:permission', id, option, sessionId),
  subscribe: (handler) => ipcRenderer.on('acp:event', (_event, payload) => handler(payload))
});
