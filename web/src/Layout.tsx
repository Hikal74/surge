import { LANGS, lang, setLang, type Lang, tr } from './lib/i18n';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { AnimatePresence, motion } from 'motion/react';
import {
  AppWindow,
  CalendarBlank,
  CaretUpDown,
  ChartPieSlice,
  FlowArrow,
  Plugs,
  Graph,
  Cube,
  ChartLineUp,
  ChatsCircle,
  FileText,
  Flask,
  GearSix,
  HandCoins,
  House,
  Cards,
  Kanban,
  Lightbulb,
  Lightning,
  List,
  ListChecks,
  MagnifyingGlass,
  Moon,
  Plus,
  PresentationChart,
  Pulse,
  SignOut,
  SquaresFour,
  Sun,
  Tray,
  UsersThree,
  Wallet,
  PushPin, WifiSlash } from '@phosphor-icons/react';
import { api, wipeOffline } from './lib/api';
import { useMe, WsProvider, type Workspace } from './lib/session';
import { Avatar, Dialog, Skeleton, spring } from './ui';
import { desktop, embedded, floatWindow, tellParent, useOnline } from './lib/sync';
import { useReminders } from './lib/reminders';
import { AppIcon, useApps } from './lib/apps';
import { useInbox, useLive, usePresence } from './lib/live';

type Nav = { to: string; label: string; icon: typeof House; key?: string };

const NAV: [string | null, Nav[]][] = [
  [
    null,
    [
      ...(desktop?.widgetOpen ? [{ to: 'hub', label: tr('Hub'), icon: Cards, key: 'l' }] : []),
      { to: '', label: tr('Home'), icon: House, key: 'h' },
      { to: 'inbox', label: tr('Inbox'), icon: Tray, key: 'u' },
      { to: 'team', label: tr('Team'), icon: UsersThree, key: 't' },
      { to: 'studio', label: tr('Studio'), icon: FlowArrow, key: 'g' },
      { to: 'desk', label: tr('Desk'), icon: AppWindow, key: 'k' },
      { to: 'apps', label: tr('Apps'), icon: Cube, key: 'x' },
      { to: 'automations', label: tr('Automations'), icon: Lightning, key: 'z' },
      { to: 'connect', label: tr('Connect'), icon: Plugs, key: 'j' },
      { to: 'graph', label: tr('Graph'), icon: Graph, key: 'y' },
      { to: 'insights', label: tr('Insights'), icon: ChartPieSlice, key: 'w' },
    ],
  ],
  [
    tr('Build'),
    [
      { to: 'ideas', label: tr('Ideas'), icon: Lightbulb, key: 'i' },
      { to: 'canvas', label: tr('Canvas'), icon: SquaresFour, key: 'v' },
      { to: 'discovery', label: tr('Discovery'), icon: ChatsCircle, key: 'd' },
      { to: 'experiments', label: tr('Experiments'), icon: Flask, key: 'e' },
      { to: 'roadmap', label: tr('Roadmap'), icon: Kanban, key: 'r' },
      { to: 'calendar', label: tr('Calendar'), icon: CalendarBlank, key: 'c' },
    ],
  ],
  [
    tr('Grow'),
    [
      { to: 'metrics', label: tr('Metrics'), icon: ChartLineUp, key: 'm' },
      { to: 'finance', label: tr('Finance'), icon: Wallet, key: 'f' },
      { to: 'investors', label: tr('Investors'), icon: HandCoins, key: 'n' },
      { to: 'pitch', label: tr('Pitch'), icon: PresentationChart, key: 'p' },
    ],
  ],
  [
    tr('Library'),
    [
      { to: 'playbooks', label: tr('Playbooks'), icon: ListChecks, key: 'b' },
      { to: 'docs', label: tr('Docs'), icon: FileText, key: 'o' },
    ],
  ],
  [
    null,
    [
      { to: 'activity', label: tr('Activity'), icon: Pulse, key: 'a' },
      { to: 'settings', label: tr('Team & settings'), icon: GearSix, key: 's' },
    ],
  ],
];

const ALL = NAV.flatMap(([, items]) => items);

const CREATE: [string, string][] = [
  [tr('New idea'), 'ideas?new=1'],
  [tr('New task'), 'roadmap?new=1'],
  [tr('Log an interview'), 'discovery?tab=interviews&new=1'],
  [tr('New hypothesis'), 'discovery?tab=hypotheses&new=1'],
  [tr('New experiment'), 'experiments?new=1'],
  [tr('New event'), 'calendar?new=1'],
  [tr('Add transaction'), 'finance?new=1'],
  [tr('Add investor'), 'investors?new=1'],
  [tr('New doc'), 'docs?new=1'],
  [tr('New app'), 'apps'],
];

const TYPE_PATH: Record<string, (id: number) => string> = {
  idea: (id) => `ideas?open=${id}`,
  task: (id) => `roadmap?open=${id}`,
  contact: (id) => `discovery?tab=contacts&open=${id}`,
  hypothesis: (id) => `discovery?tab=hypotheses&open=${id}`,
  experiment: (id) => `experiments?open=${id}`,
  investor: (id) => `investors?open=${id}`,
  doc: (id) => `docs/${id}`,
  milestone: () => 'roadmap',
};

function useTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('theme') ?? 'light';
    } catch {
      return 'light';
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0b1b32' : '#f6f0f4');
    try {
      localStorage.setItem('theme', theme);
    } catch {}
  }, [theme]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))] as const;
}

function Palette({ open, onClose, ws }: { open: boolean; onClose: () => void; ws: Workspace }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 160);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);
  const found = useQuery({
    queryKey: [ws.id, 'search', debounced],
    queryFn: () => api.get<{ type: string; id: number; title: string; meta: string | null; path?: string }[]>(`/workspaces/${ws.id}/search?q=${encodeURIComponent(debounced)}`),
    enabled: open && debounced.length > 0,
  });
  const go = (path: string) => {
    onClose();
    nav(`/w/${ws.id}/${path}`);
  };
  return (
    <Dialog open={open} onClose={onClose} label={tr('Command menu')}>
      <Command label={tr('Command menu')} shouldFilter={!debounced}>
        <Command.Input autoFocus value={q} onValueChange={setQ} placeholder={tr('Search or jump to…')} />
        <Command.List>
          <Command.Empty>{found.isFetching ? tr('Searching…') : tr('Nothing found')}</Command.Empty>
          {debounced && !!found.data?.length && (
            <Command.Group heading={tr('Results')}>
              {found.data.map((r) => (
                <Command.Item key={`${r.type}${r.id}`} value={`${r.type}-${r.id}-${r.title}`} onSelect={() => go(r.path ?? TYPE_PATH[r.type]?.(r.id) ?? '')}>
                  <span className="badge plain tiny">{r.type === 'record' ? r.meta : r.type}</span>
                  <span className="grow truncate">{r.title}</span>
                  {r.meta && r.type !== 'record' && <span className="faint small">{r.meta}</span>}
                </Command.Item>
              ))}
            </Command.Group>
          )}
          {!debounced && (
            <>
              <Command.Group heading={tr('Create')}>
                {CREATE.map(([label, path]) => (
                  <Command.Item key={path} onSelect={() => go(path)}>
                    <Plus size={15} />
                    {label}
                  </Command.Item>
                ))}
              </Command.Group>
              <Command.Group heading={tr('Go to')}>
                {ALL.map((n) => (
                  <Command.Item key={n.to} onSelect={() => go(n.to)}>
                    <n.icon size={15} />
                    <span className="grow">{n.label}</span>
                    {n.key && (
                      <span className="row gap-4">
                        <kbd>G</kbd>
                        <kbd>{n.key.toUpperCase()}</kbd>
                      </span>
                    )}
                  </Command.Item>
                ))}
              </Command.Group>
            </>
          )}
        </Command.List>
      </Command>
    </Dialog>
  );
}

function Shell({ ws, all, children }: { ws: Workspace; all: Workspace[]; children: ReactNode }) {
  const online = useOnline();
  const me = useMe();
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const [theme, toggle] = useTheme();
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);
  const [switcher, setSwitcher] = useState(false);

  useEffect(() => {
    setMenu(false);
  }, [loc.pathname]);
  useReminders(ws.id);
  useLive(me.data?.id);
  const unread = useInbox().data?.unread ?? 0;
  const here = usePresence().filter((p) => p.id !== me.data?.id);
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.origin !== location.origin || !e.data?.surge) return;
      if (e.data.type === 'palette') setPalette(true);
    };
    window.addEventListener('message', h);
    return () => window.removeEventListener('message', h);
  }, []);
  useEffect(() => {
    let g = false;
    let timer: ReturnType<typeof setTimeout>;
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (g) {
        const item = ALL.find((n) => n.key === e.key.toLowerCase());
        g = false;
        if (item) nav(`/w/${ws.id}/${item.to}`);
      } else if (e.key === 'g') {
        g = true;
        clearTimeout(timer);
        timer = setTimeout(() => (g = false), 900);
      } else if (e.key === '/') {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [nav, ws.id]);

  const logout = async () => {
    await api.post('/auth/logout').catch(() => {});
    await wipeOffline();
    qc.clear();
    nav('/login');
  };

  return (
    <div className="shell">
      <AnimatePresence>{menu && <motion.div className="scrim" style={{ zIndex: 44 }} onClick={() => setMenu(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />}</AnimatePresence>
      <nav className={`sidebar${menu ? ' open' : ''}`} aria-label={tr('Main')}>
        <div style={{ position: 'relative' }}>
          <button className="ws-switch" onClick={() => setSwitcher((s) => !s)} aria-expanded={switcher}>
            <span className="ws-logo">{ws.name[0]?.toUpperCase()}</span>
            <span className="grow truncate" style={{ fontWeight: 600 }}>
              {ws.name}
            </span>
            <CaretUpDown size={14} className="faint" />
          </button>
          <AnimatePresence>
            {switcher && (
              <motion.div
                className="card"
                style={{ position: 'absolute', left: 0, right: 0, top: 44, zIndex: 20, padding: 6 }}
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1, transition: spring }}
                exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
              >
                {all.map((w) => (
                  <button key={w.id} className="ws-switch" onClick={() => (setSwitcher(false), nav(`/w/${w.id}`))}>
                    <span className="ws-logo" style={{ width: 22, height: 22, fontSize: 11 }}>
                      {w.name[0]?.toUpperCase()}
                    </span>
                    <span className="grow truncate">{w.name}</span>
                    {w.id === ws.id && <span className="faint tiny">{tr('current')}</span>}
                  </button>
                ))}
                <div className="divider" style={{ margin: '6px 0' }} />
                <button className="ws-switch" onClick={() => (setSwitcher(false), nav('/w?new=1'))}>
                  <Plus size={14} />{' '}{tr('New workspace')}</button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <button className="search-trigger" onClick={() => setPalette(true)}>
          <MagnifyingGlass size={14} />
          <span className="grow" style={{ textAlign: 'left' }}>{tr('Search')}</span>
          <kbd>⌘K</kbd>
        </button>
        {!online && (
          <div className="offline-pill" title={tr('Everything you do is saved on this computer. Connected apps and assistants continue when the internet is back.')}>
            <WifiSlash size={13} />{' '}{tr('Offline, working on this computer')}</div>
        )}
        {NAV.map(([group, items], gi) => (
          <div key={gi} style={gi === NAV.length - 1 ? { marginTop: 'auto', paddingTop: 14 } : undefined}>
            {group && <div className="nav-group eyebrow">{group}</div>}
            {items.map((n) => [
              <NavLink key={n.to} to={`/w/${ws.id}/${n.to}`} end={n.to === ''} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                {({ isActive }) => (
                  <>
                    {isActive && <motion.div layoutId="nav-pill" className="nav-pill" transition={spring} />}
                    <n.icon size={16} weight={isActive ? 'fill' : 'regular'} />
                    <span className="grow">{n.label}</span>
                    {n.to === 'inbox' && unread > 0 && <span className="nav-count">{unread > 99 ? '99+' : unread}</span>}
                    {n.to === 'team' && here.length > 0 && (
                      <span className="nav-here" title={here.map((h) => h.name).join(', ')}>
                        {here.slice(0, 3).map((h) => (
                          <Avatar key={h.id} name={h.name} size={16} />
                        ))}
                      </span>
                    )}
                  </>
                )}
              </NavLink>,
              n.to === 'apps' ? <MyApps key="my-apps" ws={ws.id} /> : null,
            ])}
          </div>
        ))}
        <div className="row" style={{ padding: '10px 6px 2px', borderTop: '1px solid var(--line)', marginTop: 10 }}>
          {me.data && <Avatar name={me.data.name} />}
          <span className="grow truncate small">{me.data?.name}</span>
          <select className="lang-pick" value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label={tr('Language')}>
            {LANGS.map(([k]) => (
              <option key={k} value={k}>
                {k === 'kk' ? tr('ҚАЗ') : k === 'ru' ? tr('РУС') : tr('ENG')}
              </option>
            ))}
          </select>
          <button className="btn btn-ghost btn-sm btn-icon" onClick={toggle} aria-label={tr('Toggle theme')}>
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button className="btn btn-ghost btn-sm btn-icon" onClick={logout} aria-label={tr('Sign out')}>
            <SignOut size={14} />
          </button>
        </div>
      </nav>
      <main className="main">
        <button className="btn btn-icon mobile-only" style={{ position: 'fixed', top: 12, right: 12, zIndex: 30 }} onClick={() => setMenu(true)} aria-label={tr('Open menu')}>
          <List size={16} />
        </button>
        {children}
      </main>
      <Palette open={palette} onClose={() => setPalette(false)} ws={ws} />
    </div>
  );
}

function MyApps({ ws }: { ws: number }) {
  const apps = useApps().data ?? [];
  if (!apps.length) return null;
  return (
    <div style={{ paddingLeft: 10 }}>
      {apps.map((a) => (
        <NavLink key={a.id} to={`/w/${ws}/apps/${a.id}`} className={({ isActive }) => `nav-item nav-app${isActive ? ' active' : ''}`}>
          {({ isActive }) => (
            <>
              {isActive && <motion.div layoutId="nav-pill" className="nav-pill" transition={spring} />}
              <AppIcon icon={a.icon} color={a.color} box={18} size={11} />
              <span className="truncate">{a.name}</span>
            </>
          )}
        </NavLink>
      ))}
    </div>
  );
}

function Embedded() {
  const loc = useLocation();
  const { wid } = useParams();
  useEffect(() => {
    const rest = loc.pathname.replace(`/w/${wid}`, '').replace(/^\//, '');
    tellParent({ type: 'path', path: `${rest || 'home'}${loc.search.replace(/[?&]solo=1/, '')}` });
  }, [loc.pathname, loc.search, wid]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        tellParent({ type: 'palette' });
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <main className="main embedded">
      {floatWindow && !new URLSearchParams(loc.search).has('win') && <FloatBar />}
      <Outlet />
    </main>
  );
}

function FloatBar() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    desktop?.pinned?.().then((v) => setOn(v === true));
  }, []);
  return (
    <div className="float-bar">
      <span className="grow" />
      <button className={`float-pin${on ? ' on' : ''}`} onClick={() => desktop?.pin?.(!on).then((v) => setOn(v === true))} title={on ? tr('Stop keeping on top') : tr('Keep on top of other apps')} aria-pressed={on}>
        <PushPin size={13} weight={on ? 'fill' : 'regular'} /> {on ? tr('On top') : tr('Keep on top')}
      </button>
    </div>
  );
}

export function WorkspaceLayout() {
  const { wid } = useParams();
  const loc = useLocation();
  const nav = useNavigate();
  const all = useQuery({ queryKey: ['workspaces'], queryFn: () => api.get<Workspace[]>('/workspaces') });
  const ws = useQuery({ queryKey: [Number(wid), 'workspace'], queryFn: () => api.get<Workspace>(`/workspaces/${wid}`), retry: false });
  const ready = useMemo(() => ws.data && all.data, [ws.data, all.data]);
  useEffect(() => {
    if (ws.isError) nav('/w', { replace: true });
  }, [ws.isError, nav]);
  if (ready && embedded)
    return (
      <WsProvider ws={ws.data!}>
        <Embedded />
      </WsProvider>
    );
  if (!ready)
    return (
      <div className="page">
        <Skeleton rows={6} h={46} />
      </div>
    );
  if (loc.pathname.endsWith('/hub'))
    return (
      <WsProvider ws={ws.data!}>
        <main className="hub-main">
          <Outlet />
        </main>
      </WsProvider>
    );
  return (
    <WsProvider ws={ws.data!}>
      <Shell ws={ws.data!} all={all.data!}>
        <Outlet />
      </Shell>
    </WsProvider>
  );
}
