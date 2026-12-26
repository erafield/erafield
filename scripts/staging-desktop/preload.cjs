const { contextBridge, ipcRenderer } = require('electron');

function sendString(channel, value) {
  if (typeof value !== 'string') throw new TypeError('Expected a string.');
  return ipcRenderer.invoke(channel, value);
}

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('erafieldStage', {
    status: () => ipcRenderer.invoke('ef-stage:status'),
    open: () => ipcRenderer.invoke('ef-stage:open'),
    connect: (code) => sendString('ef-stage:connect', code),
    list: () => ipcRenderer.invoke('ef-stage:list'),
    seed: () => ipcRenderer.invoke('ef-stage:seed'),
    save: (id) => sendString('ef-stage:save', id),
    restore: (id) => sendString('ef-stage:restore', id),
    logout: () => ipcRenderer.invoke('ef-stage:logout'),
  });
}
