const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('meowluncher', {
  list: () => ipcRenderer.invoke('apps:list'),
  launch: (id) => ipcRenderer.invoke('apps:launch', id),
  reveal: (id) => ipcRenderer.invoke('apps:reveal', id),
  pick: () => ipcRenderer.invoke('apps:pick'),
  inspect: (filePath) => ipcRenderer.invoke('apps:inspect', filePath),
  add: (app) => ipcRenderer.invoke('apps:add', app),
  remove: (id) => ipcRenderer.invoke('apps:remove', id),
  minimize: () => ipcRenderer.send('win:minimize'),
  close: () => ipcRenderer.send('win:close'),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
  onRefreshStatus: (cb) => ipcRenderer.on('refresh-status', () => cb()),
});
