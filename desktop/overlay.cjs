const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('surgeWires', {
  onWires: (cb) => {
    ipcRenderer.removeAllListeners('surge:wires');
    ipcRenderer.on('surge:wires', (_e, data) => {
      const segs = Array.isArray(data?.segs) ? data.segs.slice(0, 200).filter((s) => [s?.x1, s?.y1, s?.x2, s?.y2].every(Number.isFinite)) : [];
      const origin = { x: Number(data?.origin?.x) || 0, y: Number(data?.origin?.y) || 0 };
      cb({ origin, segs: segs.map((s) => ({ x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 })) });
    });
  },
});
