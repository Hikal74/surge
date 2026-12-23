import { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, safeStorage, screen, session, shell } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.join(here, 'build');
const mac = process.platform === 'darwin';
const ROUTE = /^\/(w(\/\d{1,9}(\/[a-z]+(\/\d{1,9})?)?)?|quick)?(\?[\w=&-]{0,80})?$/;

if (app.isPackaged && process.argv.some((a) => /^--(remote-debugging|inspect|js-flags|remote-allow-origins)/.test(a))) app.exit(1);
if (!app.requestSingleInstanceLock()) app.exit(0);
app.setName('Surge');
app.enableSandbox();

let origin = '';
let main = null;
let quick = null;
let prefs = null;
let tray = null;
let local = null;
let pendingRoute = null;

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const readSettings = () => {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
  } catch {
    return {};
  }
};
const writeSettings = (s) => fs.writeFileSync(settingsPath(), JSON.stringify(s), { mode: 0o600 });

function serverOrigin(raw) {
  try {
    const u = new URL(raw);
    const local = ['localhost', '127.0.0.1'].includes(u.hostname);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return u.origin;
  } catch {}
  return null;
}

const ours = (url) => {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
};

function routeFrom(url) {
  try {
    const u = new URL(url);
    const p = u.protocol === 'surge:' ? `/${u.host}${u.pathname}`.replace(/\/+$/, '') : u.pathname;
    const r = `${p || '/'}${u.search}`;
    return ROUTE.test(r) ? r : null;
  } catch {
    return null;
  }
}

function vaultKey(dir) {
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw new Error('This computer has no secure key store, so Surge cannot encrypt your data.');
  const file = path.join(dir, 'vault.key');
  if (fs.existsSync(file)) return Buffer.from(safeStorage.decryptString(fs.readFileSync(file)), 'base64');
  if (fs.existsSync(path.join(dir, 'surge.vault'))) throw new Error('The key for your data is missing.');
  const key = randomBytes(32);
  fs.writeFileSync(file, safeStorage.encryptString(key.toString('base64')), { mode: 0o600 });
  return key;
}

async function boot() {
  const remote = serverOrigin(readSettings().server ?? '');
  if (remote) {
    origin = remote;
    return;
  }
  const dir = app.getPath('userData');
  fs.chmodSync(dir, 0o700);
  const { start } = await import(pathToFileURL(path.join(build, 'server.mjs')).href);
  local = await start({
    host: '127.0.0.1',
    port: 47219,
    fallbackPort: true,
    dbPath: ':memory:',
    vault: { file: path.join(dir, 'surge.vault'), key: vaultKey(dir), legacy: path.join(dir, 'surge.db') },
    staticDir: path.join(build, 'web'),
    migrations: path.join(build, 'migrations'),
    secure: false,
    lockHost: true,
    devicePort: readSettings().devices === true ? 47220 : undefined,
  });
  origin = local.url;
}

const webPreferences = () => ({
  preload: path.join(here, 'preload.cjs'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webviewTag: false,
  spellcheck: true,
  devTools: !app.isPackaged,
});

function harden(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ours(url)) {
      const r = routeFrom(url);
      if (r) popout(r);
    } else if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (ours(url) || url.startsWith('file:')) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  return win;
}

function createMain() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  main = harden(
    new BrowserWindow({
      width: Math.min(1480, width),
      height: Math.min(940, height),
      minWidth: 900,
      minHeight: 600,
      show: false,
      backgroundColor: '#eef0f6',
      title: 'Surge',
      titleBarStyle: mac ? 'hiddenInset' : 'default',
      trafficLightPosition: { x: 14, y: 14 },
      webPreferences: webPreferences(),
    }),
  );
  main.once('ready-to-show', () => main.show());
  main.on('closed', () => (main = null));
  main.loadURL(`${origin}${pendingRoute ?? '/'}`);
  pendingRoute = null;
}

const floating = new Map();
let quitting = false;
let floatSave = null;

const clampBounds = (b) => {
  const n = (v, d) => (Number.isFinite(v) ? Math.round(v) : d);
  const want = { x: n(b?.x, 120), y: n(b?.y, 120), width: Math.min(2400, Math.max(320, n(b?.w, 760))), height: Math.min(1600, Math.max(240, n(b?.h, 560))) };
  const area = screen.getDisplayMatching(want).workArea;
  const width = Math.min(want.width, area.width);
  const height = Math.min(want.height, area.height);
  return { width, height, x: Math.min(Math.max(want.x, area.x), area.x + area.width - width), y: Math.min(Math.max(want.y, area.y), area.y + area.height - height) };
};

const saveFloating = () => {
  clearTimeout(floatSave);
  floatSave = setTimeout(() => {
    if (quitting) return;
    const list = [...floating.values()].filter((f) => !f.win.isDestroyed()).map((f) => ({ route: f.route, ...f.win.getBounds(), onTop: f.win.isAlwaysOnTop() }));
    writeSettings({ ...readSettings(), floating: list.slice(0, 24) });
  }, 400);
};

function float(route, bounds, onTop = false) {
  if (floating.size >= 24) return null;
  const b = clampBounds(bounds);
  const win = harden(
    new BrowserWindow({
      ...b,
      minWidth: 320,
      minHeight: 240,
      show: false,
      title: 'Surge',
      backgroundColor: mac ? '#00000000' : '#eef0f6',
      ...(mac ? { vibrancy: 'under-window', visualEffectState: 'active', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 12, y: 12 } } : {}),
      alwaysOnTop: !!onTop,
      webPreferences: webPreferences(),
    }),
  );
  if (onTop) win.setAlwaysOnTop(true, 'floating');
  const id = win.id;
  floating.set(id, { win, route });
  win.once('ready-to-show', () => win.showInactive());
  win.on('moved', saveFloating);
  win.on('resized', saveFloating);
  win.on('closed', () => {
    floating.delete(id);
    if (!quitting) saveFloating();
  });
  const sep = route.includes('?') ? '&' : '?';
  win.loadURL(`${origin}${route}${sep}solo=1&float=1`);
  saveFloating();
  return win;
}

function popout(route) {
  const c = screen.getCursorScreenPoint();
  float(route, { x: c.x - 380, y: c.y - 60, w: 760, h: 560 }, false)?.focus();
}

const floatOf = (e) => [...floating.values()].find((f) => !f.win.isDestroyed() && f.win.webContents === e.sender);
const fromMain = (e) => !!main && e.sender === main.webContents && ours(e.senderFrame?.url ?? '');

function toggleQuick() {
  if (quick && quick.isVisible()) return quick.hide();
  if (!quick) {
    quick = harden(
      new BrowserWindow({
        width: 640,
        height: 220,
        frame: false,
        resizable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        show: false,
        transparent: false,
        backgroundColor: '#eef0f6',
        fullscreenable: false,
        webPreferences: webPreferences(),
      }),
    );
    quick.on('blur', () => quick?.hide());
    quick.on('closed', () => (quick = null));
    quick.webContents.on('before-input-event', (_e, input) => input.key === 'Escape' && quick.hide());
    quick.loadURL(`${origin}/quick`);
  }
  const { x, y, width } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  quick.setPosition(Math.round(x + width / 2 - 320), Math.round(y + 140));
  quick.show();
  quick.focus();
}

function openPrefs() {
  if (prefs) return prefs.focus();
  prefs = harden(new BrowserWindow({ width: 460, height: 520, resizable: false, title: 'Data and devices', backgroundColor: '#eef0f6', webPreferences: webPreferences() }));
  prefs.on('closed', () => (prefs = null));
  prefs.loadFile(path.join(here, 'settings.html'));
}

function show(route) {
  if (!main) {
    pendingRoute = route;
    return createMain();
  }
  if (route) main.loadURL(`${origin}${route}`);
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
}

function menu() {
  const template = [
    ...(mac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New window', accelerator: 'CmdOrCtrl+N', click: () => popout('/w') },
        { label: 'Quick capture', accelerator: 'Alt+Space', registerAccelerator: false, click: toggleQuick },
        { type: 'separator' },
        { label: 'Data and devices…', click: openPrefs },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]), { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function makeTray() {
  const icon = nativeImage.createFromPath(path.join(build, 'web', 'icon-192.png')).resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('Surge');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Surge', click: () => show() },
      { label: 'Quick capture', accelerator: 'Alt+Space', click: toggleQuick },
      { type: 'separator' },
      { label: 'Data and devices…', click: openPrefs },
      { type: 'separator' },
      { label: 'Quit Surge', role: 'quit' },
    ]),
  );
}

ipcMain.on('surge:popout', (e, route) => {
  if (!ours(e.senderFrame?.url ?? '')) return;
  const r = routeFrom(`${origin}${route}`);
  if (r && r.startsWith('/w/')) popout(r);
});
ipcMain.handle('surge:float', (e, items) => {
  if (!fromMain(e) || !Array.isArray(items)) return 0;
  let n = 0;
  for (const it of items.slice(0, 24)) {
    const r = routeFrom(`${origin}${String(it?.route ?? '')}`);
    if (!r || !r.startsWith('/w/')) continue;
    if (float(r, { x: Number(it.x), y: Number(it.y), w: Number(it.w), h: Number(it.h) }, it.onTop === true)) n++;
  }
  return n;
});
ipcMain.handle('surge:gather', (e, ws) => {
  if (!fromMain(e) || !Number.isInteger(ws)) return [];
  const mine = (r) => r === `/w/${ws}` || r.startsWith(`/w/${ws}/`) || r.startsWith(`/w/${ws}?`);
  const picked = [...floating.values()].filter((f) => !f.win.isDestroyed() && mine(f.route));
  const out = picked.map((f) => {
    const b = f.win.getBounds();
    return { route: f.route, w: b.width, h: b.height };
  });
  for (const f of picked) f.win.destroy();
  saveFloating();
  main.focus();
  return out;
});
ipcMain.handle('surge:floating', (e, ws) => (fromMain(e) && Number.isInteger(ws) ? [...floating.values()].filter((f) => f.route === `/w/${ws}` || f.route.startsWith(`/w/${ws}/`)).length : 0));
ipcMain.handle('surge:pin', (e, on) => {
  const f = floatOf(e);
  if (!f) return null;
  f.win.setAlwaysOnTop(on === true, 'floating');
  saveFloating();
  return f.win.isAlwaysOnTop();
});
ipcMain.handle('surge:pinned', (e) => {
  const f = floatOf(e);
  return f ? f.win.isAlwaysOnTop() : null;
});
ipcMain.on('surge:capture', (e) => ours(e.senderFrame?.url ?? '') && toggleQuick());
ipcMain.handle('surge:server-get', (e) => (e.sender === prefs?.webContents ? { server: readSettings().server ?? null, devices: readSettings().devices === true } : null));
ipcMain.handle('surge:server', (e, raw, devices) => {
  if (e.sender !== prefs?.webContents) return 'Not allowed';
  if (raw === null) writeSettings({ ...readSettings(), server: null, devices: devices === true });
  else {
    const o = serverOrigin(raw);
    if (!o) return 'Use an https:// address';
    writeSettings({ ...readSettings(), server: o, devices: false });
  }
  app.relaunch();
  app.quit();
  return true;
});

app.on('second-instance', (_e, argv) => show(routeFrom(argv.find((a) => a.startsWith('surge://')) ?? '') ?? undefined));
app.on('open-url', (e, url) => {
  e.preventDefault();
  const r = routeFrom(url);
  if (app.isReady() && origin) show(r ?? undefined);
  else pendingRoute = r;
});
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (ev) => ev.preventDefault()));
app.on('window-all-closed', () => !mac && app.quit());
app.on('activate', () => !main && origin && createMain());
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', () => {
  quitting = true;
  local?.flush();
});
app.on('quit', () => local?.stop());

app.whenReady().then(async () => {
  app.setAsDefaultProtocolClient('surge');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ours(wc.getURL()) && ['notifications', 'fullscreen', 'clipboard-sanitized-write'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => !!wc && ours(wc.getURL()) && ['notifications', 'fullscreen', 'clipboard-sanitized-write'].includes(perm));
  try {
    await boot();
  } catch (e) {
    dialog.showErrorBox('Surge could not open your data', String(e?.message ?? e));
    return app.exit(1);
  }
  await session.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] });
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['*://*/sw.js', '*://*/registerSW.js', '*://*/workbox-*.js'] }, (_d, cb) => cb({ cancel: true }));
  menu();
  makeTray();
  if (!globalShortcut.register('Alt+Space', toggleQuick)) globalShortcut.register('CmdOrCtrl+Shift+Space', toggleQuick);
  const arg = process.argv.find((a) => a.startsWith('surge://'));
  if (arg) pendingRoute = routeFrom(arg);
  createMain();
  const saved = readSettings().floating;
  if (Array.isArray(saved))
    for (const f of saved.slice(0, 24)) {
      const r = routeFrom(`${origin}${String(f?.route ?? '')}`);
      if (r && r.startsWith('/w/')) float(r, { x: f.x, y: f.y, w: f.width, h: f.height }, f.onTop === true);
    }
});
