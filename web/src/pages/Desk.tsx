import { tr } from '../lib/i18n';
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPE, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowSquareIn,
  ArrowSquareOut,
  CalendarBlank,
  ChartLineUp,
  ChatsCircle,
  CornersIn,
  CornersOut,
  FileText,
  Flask,
  HandCoins,
  House,
  Kanban,
  Lightbulb,
  ListChecks,
  Minus,
  NoteBlank,
  Plus,
  PresentationChart,
  Pulse,
  SquaresFour,
  Timer,
  Wallet,
  X,
  GridFour,
} from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { desktop } from '../lib/sync';
import { canNotify } from '../lib/reminders';
import { Skeleton, spring } from '../ui';

type App = 'home' | 'ideas' | 'canvas' | 'discovery' | 'experiments' | 'roadmap' | 'calendar' | 'metrics' | 'finance' | 'investors' | 'pitch' | 'playbooks' | 'docs' | 'activity' | 'note' | 'timer';
type Color = 'volt' | 'blue' | 'violet' | 'amber' | 'rose';
type Win = { id: string; app: App; path: string | null; x: number; y: number; w: number; h: number; z: number; min: boolean; max: boolean; note: string | null; color: Color | null };
type Space = { id: string; name: string; windows: Win[] };
type Layout = { active: number; spaces: Space[] };
type Snap = 'left' | 'right' | 'max' | null;

const APPS: Record<App, { label: string; icon: typeof House; w: number; h: number }> = {
  home: { label: tr('Home'), icon: House, w: 760, h: 560 },
  ideas: { label: tr('Ideas'), icon: Lightbulb, w: 720, h: 520 },
  canvas: { label: tr('Canvas'), icon: SquaresFour, w: 900, h: 560 },
  discovery: { label: tr('Discovery'), icon: ChatsCircle, w: 760, h: 560 },
  experiments: { label: tr('Experiments'), icon: Flask, w: 700, h: 520 },
  roadmap: { label: tr('Roadmap'), icon: Kanban, w: 900, h: 580 },
  calendar: { label: tr('Calendar'), icon: CalendarBlank, w: 860, h: 600 },
  metrics: { label: tr('Metrics'), icon: ChartLineUp, w: 720, h: 520 },
  finance: { label: tr('Finance'), icon: Wallet, w: 760, h: 560 },
  investors: { label: tr('Investors'), icon: HandCoins, w: 860, h: 560 },
  pitch: { label: tr('Pitch'), icon: PresentationChart, w: 880, h: 560 },
  playbooks: { label: tr('Playbooks'), icon: ListChecks, w: 760, h: 560 },
  docs: { label: tr('Docs'), icon: FileText, w: 760, h: 600 },
  activity: { label: tr('Activity'), icon: Pulse, w: 520, h: 560 },
  note: { label: tr('Note'), icon: NoteBlank, w: 300, h: 260 },
  timer: { label: tr('Focus'), icon: Timer, w: 280, h: 300 },
};
const DOCK: App[] = ['home', 'ideas', 'canvas', 'discovery', 'experiments', 'roadmap', 'calendar', 'metrics', 'finance', 'investors', 'pitch', 'playbooks', 'docs', 'activity'];
const TINT: Record<Color, string> = { volt: '#c48cb3', blue: '#6aa8ff', violet: '#b190ff', amber: '#ffb84d', rose: '#ff7aa2' };
const PATH = /^[a-z]+(\/\d{1,9})?(\?[\w=&-]{0,80})?$/;

const uid = () => Math.random().toString(36).slice(2, 10);
const topZ = (ws: Win[]) => ws.reduce((m, w) => Math.max(m, w.z), 0);

function starter(W: number, H: number): Layout {
  const g = 14;
  const lw = Math.round(W * 0.58);
  return {
    active: 0,
    spaces: [
      {
        id: 'build',
        name: tr('Build'),
        windows: [
          { id: uid(), app: 'roadmap', path: 'roadmap', x: g, y: g, w: lw, h: H - g * 2 - 90, z: 2, min: false, max: false, note: null, color: null },
          { id: uid(), app: 'metrics', path: 'metrics', x: lw + g * 2, y: g, w: W - lw - g * 3, h: Math.round((H - 90) * 0.55), z: 1, min: false, max: false, note: null, color: null },
          {
            id: uid(),
            app: 'note',
            path: null,
            x: lw + g * 2,
            y: Math.round((H - 90) * 0.55) + g * 2,
            w: W - lw - g * 3,
            h: Math.round((H - 90) * 0.45) - g * 3,
            z: 3,
            min: false,
            max: false,
            note: tr('Today\n- Talk to 2 customers\n- Ship one thing\n- Update the numbers'),
            color: 'volt',
          },
        ],
      },
      { id: 'raise', name: tr('Raise'), windows: [] },
    ],
  };
}

function Note({ win, onChange }: { win: Win; onChange: (p: Partial<Win>) => void }) {
  const tint = TINT[win.color ?? 'volt'];
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: `color-mix(in oklab, ${tint} 9%, var(--surface))` }}>
      <textarea
        aria-label={tr('Note')}
        value={win.note ?? ''}
        maxLength={4000}
        onChange={(e) => onChange({ note: e.target.value })}
        placeholder={tr('Write anything…')}
        style={{ flex: 1, border: 0, outline: 0, resize: 'none', background: 'none', padding: '12px 14px', font: '450 14px/1.6 var(--font-ui)', color: 'var(--text)' }}
      />
      <div className="row" style={{ padding: '6px 10px', gap: 6 }}>
        {(Object.keys(TINT) as Color[]).map((c) => (
          <button
            key={c}
            aria-label={tr('{0} note', c)}
            onClick={() => onChange({ color: c })}
            style={{ width: 14, height: 14, borderRadius: 14, border: 0, cursor: 'pointer', background: TINT[c], boxShadow: (win.color ?? 'volt') === c ? '0 0 0 2px var(--surface), 0 0 0 3.5px var(--text-3)' : undefined }}
          />
        ))}
      </div>
    </div>
  );
}

function Focus() {
  const [mode, setMode] = useState<'focus' | 'break'>('focus');
  const total = mode === 'focus' ? 25 * 60 : 5 * 60;
  const [left, setLeft] = useState(total);
  const [run, setRun] = useState(false);
  useEffect(() => {
    setLeft(total);
  }, [total]);
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => clearInterval(t);
  }, [run]);
  useEffect(() => {
    if (left > 0 || !run) return;
    setRun(false);
    if (canNotify()) new Notification(mode === 'focus' ? tr('Focus block done') : tr('Break over'), { body: mode === 'focus' ? tr('Take five.') : tr('Back to it.'), icon: '/icon-192.png' });
    setMode(mode === 'focus' ? 'break' : 'focus');
  }, [left, run, mode]);
  const r = 62;
  const c = 2 * Math.PI * r;
  return (
    <div className="col" style={{ height: '100%', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <div style={{ position: 'relative', width: 150, height: 150 }}>
        <svg width="150" height="150" viewBox="0 0 150 150" style={{ transform: 'rotate(-90deg)' }}>
          <circle cx="75" cy="75" r={r} fill="none" stroke="var(--active)" strokeWidth="7" />
          <motion.circle cx="75" cy="75" r={r} fill="none" stroke={mode === 'focus' ? 'var(--accent)' : 'var(--blue)'} strokeWidth="7" strokeLinecap="round" strokeDasharray={c} animate={{ strokeDashoffset: c * (1 - left / total) }} transition={{ duration: 0.4 }} />
        </svg>
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
          <div style={{ textAlign: 'center' }}>
            <div className="mono" style={{ fontSize: 30, fontWeight: 600 }}>
              {String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}
            </div>
            <div className="tiny faint">{mode === 'focus' ? tr('Focus') : tr('Break')}</div>
          </div>
        </div>
      </div>
      <div className="row">
        <button className="btn btn-primary btn-sm" onClick={() => setRun(!run)}>
          {run ? tr('Pause') : left < total ? tr('Resume') : tr('Start')}
        </button>
        <button className="btn btn-sm" onClick={() => (setRun(false), setLeft(total))}>{tr('Reset')}</button>
      </div>
    </div>
  );
}

function Window({
  win,
  wsId,
  focused,
  busy,
  area,
  onChange,
  onFocus,
  onClose,
  onBusy,
  onSnap,
  onDrop,
  onOpenPage,
}: {
  win: Win;
  wsId: number;
  focused: boolean;
  busy: boolean;
  area: { w: number; h: number };
  onChange: (p: Partial<Win>) => void;
  onFocus: () => void;
  onClose: () => void;
  onBusy: (b: boolean) => void;
  onSnap: (s: Snap) => void;
  onDrop: () => void;
  onOpenPage: () => void;
}) {
  const meta = APPS[win.app];
  const Icon = meta.icon;
  const start = useRef<{ px: number; py: number; x: number; y: number; w: number; h: number; mode: string } | null>(null);
  const [live, setLive] = useState(false);
  const box = win.max ? { x: 0, y: 0, w: area.w, h: area.h - 78 } : { x: win.x, y: win.y, w: win.w, h: win.h };

  const down = (mode: string) => (e: RPE) => {
    if (e.button !== 0 || (mode === 'move' && (e.target as HTMLElement).closest('button'))) return;
    e.preventDefault();
    onFocus();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const b = win.max ? { x: e.clientX - win.w / 2, y: 0, w: win.w, h: win.h } : box;
    if (win.max && mode === 'move') onChange({ max: false, x: b.x, y: 0 });
    start.current = { px: e.clientX, py: e.clientY, ...b, mode };
    setLive(true);
    onBusy(true);
  };
  const move = (e: RPE) => {
    const s = start.current;
    if (!s) return;
    const dx = e.clientX - s.px;
    const dy = e.clientY - s.py;
    if (s.mode === 'move') {
      const parent = (e.currentTarget as HTMLElement).closest('.desk-area')!.getBoundingClientRect();
      const rx = e.clientX - parent.left;
      const ry = e.clientY - parent.top;
      onSnap(ry < 6 ? 'max' : rx < 10 ? 'left' : rx > parent.width - 10 ? 'right' : null);
      onChange({ x: Math.min(area.w - 80, Math.max(-s.w + 120, s.x + dx)), y: Math.min(area.h - 120, Math.max(0, s.y + dy)) });
    } else {
      const p: Partial<Win> = {};
      if (s.mode.includes('e')) p.w = Math.max(240, Math.min(area.w - s.x, s.w + dx));
      if (s.mode.includes('s')) p.h = Math.max(160, Math.min(area.h - s.y, s.h + dy));
      onChange(p);
    }
  };
  const up = () => {
    if (!start.current) return;
    start.current = null;
    setLive(false);
    onBusy(false);
    onDrop();
  };

  const pop = () => {
    const path = `/w/${wsId}/${win.path ?? win.app}`;
    if (desktop) desktop.popout(path);
    else window.open(`${path}${path.includes('?') ? '&' : '?'}solo=1`, `surge-${win.id}`, `popup,width=${Math.round(box.w)},height=${Math.round(box.h)}`);
    onClose();
  };

  return (
    <motion.div
      className={`win${focused ? ' focused' : ''}`}
      style={{ zIndex: win.z }}
      initial={{ opacity: 0, scale: 0.94, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0, left: box.x, top: box.y, width: box.w, height: box.h }}
      exit={{ opacity: 0, scale: 0.9, y: 30, transition: { duration: 0.18 } }}
      transition={live ? { duration: 0 } : { ...spring, opacity: { duration: 0.15 } }}
      onPointerDown={onFocus}
      role="dialog"
      aria-label={meta.label}
    >
      <div className="win-bar" onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} onDoubleClick={(e) => !(e.target as HTMLElement).closest('button') && onChange({ max: !win.max })}>
        <Icon size={14} weight={focused ? 'fill' : 'regular'} />
        <span className="truncate grow">{meta.label}</span>
        {win.path && win.app !== 'note' && win.app !== 'timer' && (
          <>
            <button className="win-btn" onClick={pop} aria-label={tr('Pop out')} title={tr('Pop out into its own window')}>
              <ArrowSquareOut size={13} />
            </button>
            <button className="win-btn" onClick={onOpenPage} aria-label={tr('Open as page')} title={tr('Open as full page')}>
              <SquaresFour size={13} />
            </button>
          </>
        )}
        <button className="win-btn" onClick={() => onChange({ min: true })} aria-label={tr('Minimize')}>
          <Minus size={13} />
        </button>
        <button className="win-btn" onClick={() => onChange({ max: !win.max })} aria-label={win.max ? tr('Restore') : tr('Maximize')}>
          {win.max ? <CornersIn size={13} /> : <CornersOut size={13} />}
        </button>
        <button className="win-btn close" onClick={onClose} aria-label={tr('Close')}>
          <X size={13} />
        </button>
      </div>
      <div className="win-body" style={{ pointerEvents: busy ? 'none' : undefined }}>
        {win.app === 'note' ? (
          <Note win={win} onChange={onChange} />
        ) : win.app === 'timer' ? (
          <Focus />
        ) : (
          <iframe title={meta.label} data-win={win.id} src={`/w/${wsId}/${win.path === 'home' ? '' : (win.path ?? win.app)}`} loading="lazy" />
        )}
      </div>
      {!win.max && (
        <>
          <div className="win-rz e" onPointerDown={down('e')} onPointerMove={move} onPointerUp={up} />
          <div className="win-rz s" onPointerDown={down('s')} onPointerMove={move} onPointerUp={up} />
          <div className="win-rz se" onPointerDown={down('se')} onPointerMove={move} onPointerUp={up} />
        </>
      )}
    </motion.div>
  );
}

function DockItem({ app, open, onClick }: { app: App; open: number; onClick: (e: React.MouseEvent) => void }) {
  const m = APPS[app];
  const Icon = m.icon;
  return (
    <motion.button className="dock-item" onClick={onClick} whileHover={{ y: -6, scale: 1.14 }} whileTap={{ scale: 0.92 }} transition={spring} aria-label={tr('Open {0}', m.label)}>
      <Icon size={20} weight={open ? 'fill' : 'regular'} />
      <span className="dock-tip">{m.label}</span>
      {open > 0 && <span className="dock-dot" />}
    </motion.button>
  );
}

export function Desk() {
  const { ws, base } = useWs();
  const nav = useNavigate();
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const [layout, setLayout] = useState<Layout | null>(null);
  const [busy, setBusy] = useState(false);
  const [snap, setSnap] = useState<{ id: string; s: Snap } | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const saved = useQuery({ queryKey: [ws.id, 'desk'], queryFn: () => api.get<Layout | null>(`${base}/desk`), staleTime: Infinity, refetchOnWindowFocus: false });
  const save = useMutation({ mutationFn: (l: Layout) => api.put(`${base}/desk`, l) });
  const { mutate } = save;
  const dirty = useRef(false);

  useEffect(() => {
    if (!area.current) return;
    const el = area.current;
    setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!layout]);

  useEffect(() => {
    if (saved.isSuccess && !layout) setLayout(saved.data ? { active: saved.data.active, spaces: saved.data.spaces } : starter(size.w, size.h));
  }, [saved.isSuccess, saved.data, layout, size]);

  useEffect(() => {
    if (!layout || !dirty.current || busy) return;
    const t = setTimeout(() => mutate(layout), 700);
    return () => clearTimeout(t);
  }, [layout, busy, mutate]);

  const update = useCallback((fn: (l: Layout) => Layout) => {
    dirty.current = true;
    setLayout((l) => (l ? fn(l) : l));
  }, []);
  const space = layout?.spaces[layout.active];
  const setWins = useCallback((fn: (w: Win[]) => Win[]) => update((l) => ({ ...l, spaces: l.spaces.map((s, i) => (i === l.active ? { ...s, windows: fn(s.windows) } : s)) })), [update]);
  const patch = (id: string, p: Partial<Win>) => setWins((ws) => ws.map((w) => (w.id === id ? { ...w, ...p } : w)));
  const focus = (id: string) => {
    setFocused(id);
    setWins((ws) => {
      const z = topZ(ws);
      return ws.map((w) => (w.id === id ? (w.z === z ? w : { ...w, z: z + 1 }) : w));
    });
  };

  const open = (app: App, extra: Partial<Win> = {}) => {
    const m = APPS[app];
    const n = space?.windows.length ?? 0;
    const id = uid();
    setWins((ws) => [
      ...ws,
      {
        id,
        app,
        path: app === 'note' || app === 'timer' ? null : app,
        x: Math.max(10, Math.min(size.w - m.w - 10, 60 + (n % 6) * 34)),
        y: Math.max(10, Math.min(size.h - m.h - 90, 30 + (n % 6) * 30)),
        w: Math.min(m.w, size.w - 20),
        h: Math.min(m.h, size.h - 100),
        z: topZ(ws) + 1,
        min: false,
        max: false,
        note: app === 'note' ? '' : null,
        color: app === 'note' ? 'volt' : null,
        ...extra,
      },
    ]);
    setFocused(id);
  };

  const dockClick = (app: App) => (e: React.MouseEvent) => {
    const mine = space?.windows.filter((w) => w.app === app) ?? [];
    if (!mine.length || e.shiftKey) return open(app);
    const top = mine.reduce((a, b) => (b.z > a.z ? b : a));
    if (top.min) {
      patch(top.id, { min: false });
      focus(top.id);
    } else if (focused === top.id) patch(top.id, { min: true });
    else focus(top.id);
  };

  const tile = () =>
    setWins((ws) => {
      const vis = ws.filter((w) => !w.min);
      const cols = Math.ceil(Math.sqrt(vis.length));
      const rows = Math.ceil(vis.length / cols) || 1;
      const g = 10;
      const cw = (size.w - g * (cols + 1)) / cols;
      const ch = (size.h - 90 - g * (rows + 1)) / rows;
      return ws.map((w) => {
        const i = vis.indexOf(w);
        if (i < 0) return w;
        return { ...w, max: false, x: g + (i % cols) * (cw + g), y: g + Math.floor(i / cols) * (ch + g), w: cw, h: ch };
      });
    });

  const [out, setOut] = useState(0);
  useEffect(() => {
    if (!desktop?.floating) return;
    const check = () => desktop?.floating?.(ws.id).then(setOut);
    check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [ws.id]);
  const routeOf = (w: Win) => {
    const p = w.path ?? w.app;
    return p === 'home' ? `/w/${ws.id}` : `/w/${ws.id}/${p}`;
  };
  const toDesktop = async () => {
    if (!desktop?.float || !space || !area.current) return;
    const r = area.current.getBoundingClientRect();
    const top = window.screenY + (window.outerHeight - window.innerHeight) + r.top;
    const left = window.screenX + r.left;
    const go = space.windows.filter((w) => w.app !== 'note' && w.app !== 'timer' && !w.min);
    if (!go.length) return;
    const n = await desktop.float(go.map((w) => ({ route: routeOf(w), x: left + (w.max ? 0 : w.x), y: top + (w.max ? 0 : w.y), w: w.max ? size.w : w.w, h: w.max ? size.h - 78 : w.h })));
    const ids = new Set(go.slice(0, n).map((w) => w.id));
    setWins((ws) => ws.filter((w) => !ids.has(w.id)));
    setOut((o) => o + n);
  };
  const fromDesktop = async () => {
    if (!desktop?.gather) return;
    const back = await desktop.gather(ws.id);
    setWins((cur) => {
      let z = topZ(cur);
      return [
        ...cur,
        ...back.map((b, i) => {
          const rest = b.route.replace(new RegExp(`^/w/${ws.id}/?`), '') || 'home';
          const seg = rest.split(/[/?]/)[0] as App;
          const app: App = seg in APPS && seg !== 'note' && seg !== 'timer' ? seg : 'home';
          return { id: uid(), app, path: PATH.test(rest) ? rest : app, x: 30 + (i % 6) * 34, y: 24 + (i % 6) * 30, w: Math.min(b.w, size.w - 40), h: Math.min(b.h, size.h - 110), z: ++z, min: false, max: false, note: null, color: null };
        }),
      ];
    });
    setOut(0);
  };

  const liveSnap = (id: string, s: Snap) => setSnap((cur) => (s ? (cur?.id === id && cur.s === s ? cur : { id, s }) : cur ? null : cur));
  const applySnap = (id: string) => {
    const cur = snap?.id === id ? snap.s : null;
    setSnap(null);
    if (!cur) return;
    const half = size.w / 2;
    if (cur === 'max') patch(id, { max: true });
    else patch(id, { x: cur === 'left' ? 0 : half, y: 0, w: half, h: size.h - 78, max: false });
  };

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== location.origin || !e.data?.surge || e.data.type !== 'path') return;
      const frame = [...document.querySelectorAll<HTMLIFrameElement>('.desk iframe')].find((f) => f.contentWindow === e.source);
      const id = frame?.dataset.win;
      const p = String(e.data.path);
      if (id && PATH.test(p)) patch(id, { path: p });
    };
    const onBlur = () =>
      setTimeout(() => {
        const el = document.activeElement as HTMLIFrameElement | null;
        if (el?.tagName === 'IFRAME' && el.dataset.win) focus(el.dataset.win);
      });
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select') || !e.altKey) return;
      const n = Number(e.code.replace('Digit', ''));
      if (n >= 1 && n <= 8 && layout && n <= layout.spaces.length) {
        e.preventDefault();
        update((l) => ({ ...l, active: n - 1 }));
      }
    };
    window.addEventListener('message', onMsg);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('message', onMsg);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey);
    };
  });

  if (!layout || !space)
    return (
      <div className="desk">
        <div className="desk-top" />
        <div className="desk-area" ref={area}>
          <div style={{ padding: 30 }}>
            <Skeleton rows={4} h={60} />
          </div>
        </div>
      </div>
    );

  const minimized = space.windows.filter((w) => w.min);
  const ghost = snap?.s
    ? snap.s === 'max'
      ? { left: 0, top: 0, width: size.w, height: size.h - 78 }
      : { left: snap.s === 'left' ? 0 : size.w / 2, top: 0, width: size.w / 2, height: size.h - 78 }
    : null;

  return (
    <div className="desk">
      <div className="desk-top">
        <div className="seg" role="tablist" aria-label={tr('Spaces')}>
          {layout.spaces.map((s, i) =>
            renaming === i ? (
              <input
                key={s.id}
                autoFocus
                className="input"
                defaultValue={s.name}
                maxLength={40}
                style={{ height: 26, width: 120 }}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name) update((l) => ({ ...l, spaces: l.spaces.map((x, j) => (j === i ? { ...x, name } : x)) }));
                  setRenaming(null);
                }}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && (e.target as HTMLInputElement).blur()}
                aria-label={tr('Space name')}
              />
            ) : (
              <button
                key={s.id}
                role="tab"
                aria-selected={i === layout.active}
                className={i === layout.active ? 'on' : undefined}
                onClick={() => update((l) => ({ ...l, active: i }))}
                onDoubleClick={() => setRenaming(i)}
                title={tr('{0} · Alt+{1} · double-click to rename', s.name, i + 1)}
              >
                {i === layout.active && <motion.span layoutId="space-pill" className="pill" transition={spring} />}
                <span>
                  {s.name}
                  {s.windows.length > 0 && <span className="faint mono" style={{ marginLeft: 6, fontSize: 11 }}>{s.windows.length}</span>}
                </span>
              </button>
            ),
          )}
        </div>
        {layout.spaces.length < 8 && (
          <button className="btn btn-ghost btn-sm btn-icon" aria-label={tr('New space')} onClick={() => update((l) => ({ active: l.spaces.length, spaces: [...l.spaces, { id: uid(), name: tr('Space {0}', l.spaces.length + 1), windows: [] }] }))}>
            <Plus size={14} />
          </button>
        )}
        <span className="grow" />
        <span className="tiny faint" style={{ marginRight: 8 }}>
          {save.isPending ? tr('Saving…') : tr('Synced')}
        </span>
        <button className="btn btn-sm" onClick={tile} disabled={!space.windows.length}>
          <GridFour size={13} />{' '}{tr('Tile')}</button>
        {desktop?.float && (
          <>
            <button className="btn btn-sm" onClick={toDesktop} disabled={!space.windows.some((w) => w.app !== 'note' && w.app !== 'timer' && !w.min)} title={tr('Open these windows as real windows on your computer, right where they are now')}>
              <ArrowSquareOut size={13} />{' '}{tr('Put on desktop')}</button>
            {out > 0 && (
              <button className="btn btn-sm" onClick={fromDesktop} title={tr('Close the desktop windows and bring them back onto the Desk')}>
                <ArrowSquareIn size={13} />{' '}{tr('Bring back')}{' '}{out}
              </button>
            )}
          </>
        )}
        {layout.spaces.length > 1 && (
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => update((l) => ({ active: Math.max(0, l.active - 1), spaces: l.spaces.filter((_, i) => i !== l.active) }))}
            title={tr('Remove this space')}
          >{tr('Remove space')}</button>
        )}
      </div>

      <div className="desk-area" ref={area}>
        <AnimatePresence>
          {ghost && <motion.div className="desk-ghost" initial={{ opacity: 0 }} animate={{ opacity: 1, ...ghost }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }} />}
        </AnimatePresence>
        <AnimatePresence mode="popLayout">
          {space.windows.length === 0 && (
            <motion.div key="empty" className="desk-empty" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 650, color: 'var(--text)' }}>{space.name}</div>
              <p>{tr('Open apps from the dock. Drag windows by their bar, snap to the edges, Shift-click to open another copy.')}</p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn btn-sm" onClick={() => open('note')}>
                  <NoteBlank size={13} />{' '}{tr('Note')}</button>
                <button className="btn btn-sm" onClick={() => open('investors')}>
                  <HandCoins size={13} />{' '}{tr('Investors')}</button>
                <button className="btn btn-sm" onClick={() => open('pitch')}>
                  <PresentationChart size={13} />{' '}{tr('Pitch')}</button>
              </div>
            </motion.div>
          )}
          {space.windows
            .filter((w) => !w.min)
            .map((w) => (
              <Window
                key={w.id}
                win={w}
                wsId={ws.id}
                area={size}
                focused={focused === w.id}
                busy={busy}
                onChange={(p) => patch(w.id, p)}
                onFocus={() => focused !== w.id && focus(w.id)}
                onClose={() => setWins((ws) => ws.filter((x) => x.id !== w.id))}
                onBusy={setBusy}
                onSnap={(s) => liveSnap(w.id, s)}
                onDrop={() => applySnap(w.id)}
                onOpenPage={() => nav(`/w/${ws.id}/${w.path === 'home' ? '' : (w.path ?? w.app)}`)}
              />
            ))}
        </AnimatePresence>

        <div className="dock" role="toolbar" aria-label={tr('Dock')}>
          {DOCK.map((a) => (
            <DockItem key={a} app={a} open={space.windows.filter((w) => w.app === a).length} onClick={dockClick(a)} />
          ))}
          <span className="dock-sep" />
          <DockItem app="note" open={space.windows.filter((w) => w.app === 'note').length} onClick={() => open('note')} />
          <DockItem app="timer" open={space.windows.filter((w) => w.app === 'timer').length} onClick={dockClick('timer')} />
          {minimized.length > 0 && <span className="dock-sep" />}
          <AnimatePresence>
            {minimized.map((w) => (
              <motion.button
                key={w.id}
                className="dock-min"
                initial={{ opacity: 0, scale: 0.4 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.4 }}
                onClick={() => (patch(w.id, { min: false }), focus(w.id))}
                aria-label={tr('Restore {0}', APPS[w.app].label)}
              >
                {APPS[w.app].label}
              </motion.button>
            ))}
          </AnimatePresence>
        </div>
      </div>
      <Narrow />
    </div>
  );
}

function Narrow(): ReactNode {
  return (
    <div className="desk-narrow">
      <p>{tr('The Desk needs a wider screen. Open Surge on a laptop or the desktop app to arrange windows.')}</p>
    </div>
  );
}
