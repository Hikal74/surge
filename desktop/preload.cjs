const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('surgeDesktop', {
  platform: process.platform,
  popout: (path) => ipcRenderer.send('surge:popout', String(path)),
  capture: () => ipcRenderer.send('surge:capture'),
  setServer: (url) => ipcRenderer.invoke('surge:server', url === null ? null : String(url)),
  server: () => ipcRenderer.invoke('surge:server-get'),
});

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.dataset.desktop = process.platform;
});
