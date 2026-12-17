import { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, screen, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.join(here, 'build');
const mac = process.platform === 'darwin';
const ROUTE = /^\/(w(\/\d{1,9}(\/[a-z]+(\/\d{1,9})?)?)?|quick)?(\?[\w=&-]{0,80})?$/;

if (!app.requestSingleInstanceLock()) app.exit(0);
app.setName('Surge');

let origin = '';
let main = null;
let quick = null;
let prefs = null;
let tray = null;
let stopServer = null;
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

async function boot() {
  const remote = serverOrigin(readSettings().server ?? '');
  if (remote) {
    origin = remote;
    return;
  }
  const { start } = await import(pathToFileURL(path.join(build, 'server.mjs')).href);
  const opts = {
    host: '127.0.0.1',
    dbPath: path.join(app.getPath('userData'), 'surge.db'),
    staticDir: path.join(build, 'web'),
    migrations: path.join(build, 'migrations'),
    secure: false,
    lockHost: true,
  };
  const srv = await start({ ...opts, port: 47219 }).catch(() => start({ ...opts, port: 0 }));
  origin = srv.url;
  stopServer = srv.stop;
}

const webPreferences = () => ({
  preload: path.join(here, 'preload.cjs'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webviewTag: false,
  spellcheck: true,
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
      backgroundColor: '#08090a',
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

function popout(route) {
  const sep = route.includes('?') ? '&' : '?';
  const win = harden(
    new BrowserWindow({
      width: 960,
      height: 680,
      minWidth: 360,
      minHeight: 260,
      backgroundColor: '#08090a',
      title: 'Surge',
      webPreferences: webPreferences(),
    }),
  );
  win.loadURL(`${origin}${route}${sep}solo=1`);
}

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
        backgroundColor: '#08090a',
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
  prefs = harden(new BrowserWindow({ width: 460, height: 420, resizable: false, title: 'Server', backgroundColor: '#08090a', webPreferences: webPreferences() }));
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
        { label: 'Where data lives…', click: openPrefs },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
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
      { label: 'Where data lives…', click: openPrefs },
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
ipcMain.on('surge:capture', (e) => ours(e.senderFrame?.url ?? '') && toggleQuick());
ipcMain.handle('surge:server-get', (e) => (e.sender === prefs?.webContents ? (readSettings().server ?? null) : null));
ipcMain.handle('surge:server', (e, raw) => {
  if (e.sender !== prefs?.webContents) return 'Not allowed';
  if (raw === null) writeSettings({ ...readSettings(), server: null });
  else {
    const o = serverOrigin(raw);
    if (!o) return 'Use an https:// address';
    writeSettings({ ...readSettings(), server: o });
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
app.on('before-quit', () => stopServer?.());

app.whenReady().then(async () => {
  app.setAsDefaultProtocolClient('surge');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ours(wc.getURL()) && ['notifications', 'fullscreen', 'clipboard-sanitized-write'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => !!wc && ours(wc.getURL()) && ['notifications', 'fullscreen', 'clipboard-sanitized-write'].includes(perm));
  await boot();
  menu();
  makeTray();
  if (!globalShortcut.register('Alt+Space', toggleQuick)) globalShortcut.register('CmdOrCtrl+Shift+Space', toggleQuick);
  const arg = process.argv.find((a) => a.startsWith('surge://'));
  if (arg) pendingRoute = routeFrom(arg);
  createMain();
});
