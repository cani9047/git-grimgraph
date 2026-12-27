'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('grim', {
  app: (name, ...args) => ipcRenderer.invoke('app', name, args),
  repo: (name, ...args) => ipcRenderer.invoke('repo', name, args),
  on: fn => ipcRenderer.on('event', (_e, name, data) => fn(name, data)),
  pathOf: file => webUtils.getPathForFile(file),
});
