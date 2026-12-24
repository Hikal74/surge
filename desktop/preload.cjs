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
  setLang: (l) => ipcRenderer.send('surge:lang', String(l)),
  widgetOpen: (key, wid, size) => ipcRenderer.invoke('surge:widget-open', String(key), String(wid), { w: Number(size?.w), h: Number(size?.h) }),
  widgetClose: (key, wid) => ipcRenderer.invoke('surge:widget-close', String(key), wid == null ? null : String(wid)),
  widgetState: (key) => ipcRenderer.invoke('surge:widget-state', String(key)),
  widgetMode: (key, m) => ipcRenderer.invoke('surge:widget-mode', String(key), { hidden: m?.hidden, ghost: m?.ghost, over: m?.over }),
  onWidgetChange: (cb) => {
    ipcRenderer.removeAllListeners('surge:widget-changed');
    ipcRenderer.on('surge:widget-changed', () => cb());
  },
  floatBoard: (key, wires, items) => ipcRenderer.invoke('surge:float-board', String(key), Array.isArray(wires) ? wires.slice(0, 80).map((w) => ({ from: String(w?.from ?? ''), to: String(w?.to ?? '') })) : [], Array.isArray(items) ? items.slice(0, 40).map((i) => ({ win: String(i?.win ?? ''), x: Number(i?.x), y: Number(i?.y), w: Number(i?.w), h: Number(i?.h) })) : []),
  gatherBoard: (key) => ipcRenderer.invoke('surge:gather-board', String(key)),
  boardCount: (key) => ipcRenderer.invoke('surge:board-count', String(key)),
  boardWires: (key, wires) => ipcRenderer.invoke('surge:board-wires', String(key), Array.isArray(wires) ? wires.slice(0, 80).map((w) => ({ from: String(w?.from ?? ''), to: String(w?.to ?? '') })) : []),
  setServer: (url, devices) => ipcRenderer.invoke('surge:server', url === null ? null : String(url), devices === true),
  server: () => ipcRenderer.invoke('surge:server-get'),
});

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.dataset.desktop = process.platform;
  if (new URLSearchParams(location.search).has('float')) sessionStorage.setItem('float', '1');
  if (sessionStorage.getItem('float') === '1') document.documentElement.dataset.float = '1';
});
