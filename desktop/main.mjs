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

const WORDS = {
  ru: {
    File: 'Файл',
    View: 'Вид',
    'New window': 'Новое окно',
    'Quick capture': 'Быстрая запись',
    'Data and devices…': 'Данные и устройства…',
    'Data and devices': 'Данные и устройства',
    'Open Surge': 'Открыть Surge',
    'Quit Surge': 'Выйти из Surge',
    'Use an https:// address': 'Укажите адрес https://',
    'Surge cannot reach your server': 'Surge не может связаться с вашим сервером',
    'Check the internet connection. Your data on that server is safe, and Surge opens it again as soon as the server answers.': 'Проверьте подключение к интернету. Данные на сервере в безопасности, Surge откроет их, как только сервер ответит.',
    'Try again': 'Повторить',
    'Use this computer instead': 'Работать на этом компьютере',
    Quit: 'Выйти',
    'Show floating windows': 'Показывать плавающие окна',
    'Look through them': 'Смотреть сквозь них',
    'Over full-screen apps': 'Поверх полноэкранных приложений',
  },
  kk: {
    File: 'Файл',
    View: 'Көрініс',
    'New window': 'Жаңа терезе',
    'Quick capture': 'Жылдам жазба',
    'Data and devices…': 'Деректер және құрылғылар…',
    'Data and devices': 'Деректер және құрылғылар',
    'Open Surge': 'Surge ашу',
    'Quit Surge': 'Surge-тен шығу',
    'Use an https:// address': 'https:// мекенжайын көрсетіңіз',
    'Surge cannot reach your server': 'Surge серверіңізге қосыла алмайды',
    'Check the internet connection. Your data on that server is safe, and Surge opens it again as soon as the server answers.': 'Интернет байланысын тексеріңіз. Сервердегі деректеріңіз қауіпсіз, сервер жауап бергенде Surge оларды қайта ашады.',
    'Try again': 'Қайталау',
    'Use this computer instead': 'Осы компьютерде жұмыс істеу',
    Quit: 'Шығу',
    'Show floating windows': 'Қалқымалы терезелерді көрсету',
    'Look through them': 'Олар арқылы көру',
    'Over full-screen apps': 'Толық экранды қосымшалардың үстінде',
  },
};
const lang = () => {
  const l = readSettings().lang;
  if (l === 'en' || l === 'kk' || l === 'ru') return l;
  const sys = app.getLocale().slice(0, 2);
  return sys === 'kk' || sys === 'ru' ? sys : 'en';
};
const T = (s) => WORDS[lang()]?.[s] ?? s;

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
    localTools: true,
    inviteOnly: true,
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
  main.webContents.on('did-fail-load', async (_e, code, _d, url, isMain) => {
    if (!isMain || code > -100 || code <= -200 || !readSettings().server) return;
    const { response } = await dialog.showMessageBox(main, {
      type: 'warning',
      message: T('Surge cannot reach your server'),
      detail: T('Check the internet connection. Your data on that server is safe, and Surge opens it again as soon as the server answers.'),
      buttons: [T('Try again'), T('Use this computer instead'), T('Quit')],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 0) main?.loadURL(url);
    else if (response === 1) {
      writeSettings({ ...readSettings(), server: null });
      app.relaunch();
      app.quit();
    } else app.quit();
  });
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

const boards = new Map();
const overlays = new Map();
let overlayT = null;
let surgeActive = true;
const WID = /^[a-z0-9]{4,16}$/;
const BOARD = /^\d{1,9}:\d{1,9}$/;

const saveFloating = () => {
  clearTimeout(floatSave);
  floatSave = setTimeout(() => {
    if (quitting) return;
    const list = [...floating.values()].filter((f) => !f.win.isDestroyed()).map((f) => ({ route: f.route, group: f.group, wid: f.wid, ...f.win.getBounds(), onTop: f.win.isAlwaysOnTop() }));
    writeSettings({ ...readSettings(), floating: list.slice(0, 64), boards: Object.fromEntries(boards) });
  }, 400);
};

const anchor = (b, side) => ({ x: side === 'out' ? b.x + b.width : b.x, y: b.y + Math.min(b.height / 2, 140) });

function paintOverlays() {
  overlayT = null;
  const segs = [];
  for (const [key, wires] of boards) {
    const wins = new Map([...floating.values()].filter((f) => f.group === `board:${key}` && !f.win.isDestroyed() && f.win.isVisible() && !f.win.isMinimized()).map((f) => [f.wid, f.win]));
    for (const w of wires) {
      const a = wins.get(w.from);
      const b = wins.get(w.to);
      if (!a || !b) continue;
      const p = anchor(a.getBounds(), 'out');
      const q = anchor(b.getBounds(), 'in');
      segs.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y });
    }
  }
  if (!segs.length) {
    for (const o of overlays.values()) o.destroy();
    overlays.clear();
    return;
  }
  const displays = screen.getAllDisplays();
  for (const [id, o] of overlays) if (!displays.some((d) => d.id === id)) (o.destroy(), overlays.delete(id));
  for (const d of displays) {
    let o = overlays.get(d.id);
    if (!o || o.isDestroyed()) {
      o = new BrowserWindow({
        ...d.bounds,
        transparent: true,
        frame: false,
        hasShadow: false,
        focusable: false,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: { preload: path.join(here, 'overlay.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: false },
      });
      o.setIgnoreMouseEvents(true);
      o.setAlwaysOnTop(true, 'floating');
      o.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
      o.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      o.webContents.on('will-navigate', (e) => e.preventDefault());
      o.loadFile(path.join(here, 'overlay.html'));
      o.once('ready-to-show', () => surgeActive && o.showInactive());
      overlays.set(d.id, o);
    }
    const send = () => o.webContents.send('surge:wires', { origin: { x: d.bounds.x, y: d.bounds.y }, segs });
    if (o.webContents.isLoading()) o.webContents.once('did-finish-load', send);
    else send();
    if (surgeActive && !o.isVisible()) o.showInactive();
  }
}
const repaint = () => {
  if (!overlayT) overlayT = setTimeout(paintOverlays, 16);
};
const showWires = (on) => {
  surgeActive = on;
  for (const o of overlays.values()) if (!o.isDestroyed()) on ? o.showInactive() : o.hide();
};

const widget = { hidden: false, ghost: false, over: true };
const widgetWins = () => [...floating.values()].filter((f) => f.group.startsWith('board:') && !f.win.isDestroyed());
function applyWidget(win) {
  win.setAlwaysOnTop(true, widget.over ? 'screen-saver' : 'floating');
  if (mac) win.setVisibleOnAllWorkspaces(widget.over, { visibleOnFullScreen: widget.over, skipTransformProcessType: true });
  win.setIgnoreMouseEvents(widget.ghost, { forward: true });
  win.setOpacity(widget.ghost ? 0.45 : 1);
}
function setWidget(next) {
  Object.assign(widget, next);
  if (next.over !== undefined) writeSettings({ ...readSettings(), widgetOver: widget.over });
  for (const f of widgetWins()) {
    applyWidget(f.win);
    if (widget.hidden) f.win.hide();
    else if (!f.win.isVisible()) f.win.showInactive();
  }
  repaint();
  if (tray) tray.destroy(), makeTray();
  main?.webContents.send('surge:widget-changed');
}
const widgetState = (key) => ({ open: widgetWins().filter((f) => f.group === `board:${key}`).map((f) => f.wid), ...widget });

function float(route, bounds, onTop = false, group = 'desk', wid = null) {
  if (floating.size >= 64 || (group === 'desk' && [...floating.values()].filter((f) => f.group === 'desk').length >= 24)) return null;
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
  if (group.startsWith('board:')) applyWidget(win);
  const id = win.id;
  floating.set(id, { win, route, group, wid });
  win.once('ready-to-show', () => (group.startsWith('board:') && widget.hidden ? null : win.showInactive(), repaint()));
  win.on('moved', saveFloating);
  win.on('resized', saveFloating);
  for (const ev of ['move', 'resize', 'minimize', 'restore', 'show', 'hide']) win.on(ev, repaint);
  win.on('closed', () => {
    floating.delete(id);
    repaint();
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
  prefs = harden(new BrowserWindow({ width: 460, height: 520, resizable: false, title: T('Data and devices'), backgroundColor: '#eef0f6', webPreferences: webPreferences() }));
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
      label: T('File'),
      submenu: [
        { label: T('New window'), accelerator: 'CmdOrCtrl+N', click: () => popout('/w') },
        { label: T('Quick capture'), accelerator: 'Alt+Space', registerAccelerator: false, click: toggleQuick },
        { type: 'separator' },
        { label: T('Data and devices…'), click: openPrefs },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: T('View'),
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
      { label: T('Open Surge'), click: () => show() },
      { label: T('Quick capture'), accelerator: 'Alt+Space', click: toggleQuick },
      { type: 'separator' },
      { type: 'separator' },
      { label: T('Show floating windows'), type: 'checkbox', checked: !widget.hidden, accelerator: 'Alt+Shift+H', click: () => setWidget({ hidden: !widget.hidden }) },
      { label: T('Look through them'), type: 'checkbox', checked: widget.ghost, accelerator: 'Alt+Shift+G', click: () => setWidget({ ghost: !widget.ghost }) },
      { label: T('Over full-screen apps'), type: 'checkbox', checked: widget.over, click: () => setWidget({ over: !widget.over }) },
      { type: 'separator' },
      { label: T('Data and devices…'), click: openPrefs },
      { type: 'separator' },
      { label: T('Quit Surge'), role: 'quit' },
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
  const picked = [...floating.values()].filter((f) => !f.win.isDestroyed() && f.group === 'desk' && mine(f.route));
  const out = picked.map((f) => {
    const b = f.win.getBounds();
    return { route: f.route, w: b.width, h: b.height };
  });
  for (const f of picked) f.win.destroy();
  saveFloating();
  main.focus();
  return out;
});
ipcMain.handle('surge:floating', (e, ws) => (fromMain(e) && Number.isInteger(ws) ? [...floating.values()].filter((f) => f.group === 'desk' && (f.route === `/w/${ws}` || f.route.startsWith(`/w/${ws}/`))).length : 0));
const cleanWires = (wires) => (Array.isArray(wires) ? wires.slice(0, 80).filter((w) => WID.test(String(w?.from)) && WID.test(String(w?.to))).map((w) => ({ from: String(w.from), to: String(w.to) })) : []);
ipcMain.handle('surge:float-board', (e, key, wires, items) => {
  if (!fromMain(e) || !BOARD.test(String(key)) || !Array.isArray(items)) return 0;
  const [ws, space] = String(key).split(':');
  for (const f of [...floating.values()]) if (f.group === `board:${key}`) f.win.destroy();
  boards.set(String(key), cleanWires(wires));
  let n = 0;
  for (const it of items.slice(0, 40)) {
    const wid = String(it?.win ?? '');
    if (!WID.test(wid)) continue;
    const r = routeFrom(`${origin}/w/${ws}/studio?space=${space}&win=${wid}`);
    if (!r) continue;
    if (float(r, { x: Number(it.x), y: Number(it.y), w: Number(it.w), h: Number(it.h) }, false, `board:${key}`, wid)) n++;
  }
  saveFloating();
  repaint();
  return n;
});
ipcMain.handle('surge:gather-board', (e, key) => {
  if (!fromMain(e) || !BOARD.test(String(key))) return 0;
  let n = 0;
  for (const f of [...floating.values()]) if (f.group === `board:${key}`) (f.win.destroy(), n++);
  boards.delete(String(key));
  saveFloating();
  repaint();
  main.focus();
  return n;
});
ipcMain.handle('surge:widget-open', (e, key, wid, size) => {
  if (!fromMain(e) || !BOARD.test(String(key)) || !WID.test(String(wid))) return widgetState(key);
  const have = widgetWins().find((f) => f.group === `board:${key}` && f.wid === wid);
  if (have) {
    have.win.showInactive();
    return widgetState(key);
  }
  const [ws, space] = String(key).split(':');
  const r = routeFrom(`${origin}/w/${ws}/studio?space=${space}&win=${wid}`);
  if (!r) return widgetState(key);
  if (!boards.has(String(key))) boards.set(String(key), []);
  const w = Math.min(Math.max(Number(size?.w) || 360, 260), 900);
  const h = Math.min(Math.max(Number(size?.h) || 320, 200), 900);
  const wa = screen.getPrimaryDisplay().workArea;
  const n = widgetWins().length;
  if (widget.hidden) setWidget({ hidden: false });
  float(r, { x: wa.x + wa.width - w - 24 - (n % 4) * 28, y: wa.y + 24 + (n % 8) * 34, w, h }, true, `board:${key}`, String(wid));
  return widgetState(key);
});
ipcMain.handle('surge:widget-close', (e, key, wid) => {
  if (!fromMain(e) || !BOARD.test(String(key))) return null;
  for (const f of widgetWins()) if (f.group === `board:${key}` && (wid == null || f.wid === wid)) f.win.destroy();
  saveFloating();
  return widgetState(key);
});
ipcMain.handle('surge:widget-state', (e, key) => (fromMain(e) && BOARD.test(String(key)) ? widgetState(key) : null));
ipcMain.handle('surge:widget-mode', (e, key, m) => {
  if (!fromMain(e) || !BOARD.test(String(key))) return null;
  const next = {};
  for (const k of ['hidden', 'ghost', 'over']) if (typeof m?.[k] === 'boolean') next[k] = m[k];
  setWidget(next);
  return widgetState(key);
});
ipcMain.handle('surge:board-count', (e, key) => (fromMain(e) && BOARD.test(String(key)) ? [...floating.values()].filter((f) => f.group === `board:${key}`).length : 0));
ipcMain.handle('surge:board-wires', (e, key, wires) => {
  if (!fromMain(e) || !BOARD.test(String(key)) || !boards.has(String(key))) return false;
  boards.set(String(key), cleanWires(wires));
  saveFloating();
  repaint();
  return true;
});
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
ipcMain.on('surge:lang', (e, l) => {
  if (!ours(e.senderFrame?.url ?? '') || !['en', 'kk', 'ru'].includes(l) || readSettings().lang === l) return;
  writeSettings({ ...readSettings(), lang: l });
  menu();
  if (tray) tray.destroy(), makeTray();
});
ipcMain.on('surge:capture', (e) => ours(e.senderFrame?.url ?? '') && toggleQuick());
ipcMain.handle('surge:server-get', (e) => (e.sender === prefs?.webContents ? { server: readSettings().server ?? null, devices: readSettings().devices === true, lang: lang() } : null));
ipcMain.handle('surge:server', (e, raw, devices) => {
  if (e.sender !== prefs?.webContents) return 'Not allowed';
  if (raw === null) writeSettings({ ...readSettings(), server: null, devices: devices === true });
  else {
    const o = serverOrigin(raw);
    if (!o) return T('Use an https:// address');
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
  if (process.platform === 'darwin' && !app.isPackaged) app.dock.setIcon(path.join(here, 'icon.png'));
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
  globalShortcut.register('Alt+Shift+G', () => setWidget({ ghost: !widget.ghost }));
  globalShortcut.register('Alt+Shift+H', () => setWidget({ hidden: !widget.hidden }));
  const arg = process.argv.find((a) => a.startsWith('surge://'));
  if (arg) pendingRoute = routeFrom(arg);
  createMain();
  const st = readSettings();
  widget.over = st.widgetOver !== false;
  if (st.boards && typeof st.boards === 'object') for (const [k, w] of Object.entries(st.boards).slice(0, 20)) if (BOARD.test(k)) boards.set(k, cleanWires(w));
  if (Array.isArray(st.floating))
    for (const f of st.floating.slice(0, 64)) {
      const r = routeFrom(`${origin}${String(f?.route ?? '')}`);
      if (!r || !r.startsWith('/w/')) continue;
      const g = typeof f.group === 'string' && /^board:\d{1,9}:\d{1,9}$/.test(f.group) && WID.test(String(f.wid)) ? f.group : 'desk';
      float(r, { x: f.x, y: f.y, w: f.width, h: f.height }, f.onTop === true, g, g === 'desk' ? null : String(f.wid));
    }
  app.on('browser-window-focus', () => showWires(true));
  app.on('browser-window-blur', () => setTimeout(() => !BrowserWindow.getFocusedWindow() && showWires(false), 120));
  screen.on('display-added', repaint);
  screen.on('display-removed', repaint);
  screen.on('display-metrics-changed', repaint);
});
