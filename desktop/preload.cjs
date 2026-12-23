const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('surgeDesktop', {
  platform: process.platform,
  popout: (path) => ipcRenderer.send('surge:popout', String(path)),
  capture: () => ipcRenderer.send('surge:capture'),
  float: (items) => ipcRenderer.invoke('surge:float', Array.isArray(items) ? items.slice(0, 24).map((i) => ({ route: String(i?.route ?? ''), x: Number(i?.x), y: Number(i?.y), w: Number(i?.w), h: Number(i?.h), onTop: i?.onTop === true })) : []),
  gather: (ws) => ipcRenderer.invoke('surge:gather', Number(ws)),
  floating: (ws) => ipcRenderer.invoke('surge:floating', Number(ws)),
  pin: (on) => ipcRenderer.invoke('surge:pin', on === true),
  pinned: () => ipcRenderer.invoke('surge:pinned'),
  setServer: (url, devices) => ipcRenderer.invoke('surge:server', url === null ? null : String(url), devices === true),
  server: () => ipcRenderer.invoke('surge:server-get'),
});

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.dataset.desktop = process.platform;
  if (new URLSearchParams(location.search).has('float')) sessionStorage.setItem('float', '1');
  if (sessionStorage.getItem('float') === '1') document.documentElement.dataset.float = '1';
});
