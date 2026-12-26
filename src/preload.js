const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('meowluncher', {
  list: () => ipcRenderer.invoke('apps:list'),
  launch: (id) => ipcRenderer.invoke('apps:launch', id),
  reveal: (id) => ipcRenderer.invoke('apps:reveal', id),
  pick: () => ipcRenderer.invoke('apps:pick'),
  inspect: (filePath) => ipcRenderer.invoke('apps:inspect', filePath),
  add: (app) => ipcRenderer.invoke('apps:add', app),
  remove: (id) => ipcRenderer.invoke('apps:remove', id),
  // Install meows: catalog + availability + install into a folder the user picks
  installCatalog: () => ipcRenderer.invoke('install:catalog'),
  installCheck: () => ipcRenderer.invoke('install:check'),
  installChooseFolder: (id) => ipcRenderer.invoke('install:choose-folder', id),
  installRun: (id, parentDir) => ipcRenderer.invoke('install:run', id, parentDir),
  installCancel: () => ipcRenderer.invoke('install:cancel'),
  minimize: () => ipcRenderer.send('win:minimize'),
  close: () => ipcRenderer.send('win:close'),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
  onRefreshStatus: (cb) => ipcRenderer.on('refresh-status', () => cb()),
  onInstallProgress: (cb) => ipcRenderer.on('install:progress', (_e, p) => cb(p)),
  onView: (cb) => ipcRenderer.on('view', (_e, v) => cb(v)),
});
