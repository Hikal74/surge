import { tr } from '../lib/i18n';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowSquareIn, ArrowSquareOut, ArrowsOut, CaretDown, CaretUp, FlowArrow, MagnifyingGlassMinus, MagnifyingGlassPlus, Plus, Sparkle, X } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { ConfirmButton, Empty, ErrorLine, Skeleton, useToast } from '../ui';
import { createsLoop, describe, EMPTY, flavour, GROUPS, KINDS, merge, sig, uid, type Bundle, type Kind, type Layout, type Space, type Win, type Wire } from '../studio/model';
import { BODY, useSources, type Sources } from '../studio/windows';
import { desktop } from '../lib/sync';

type Drag = { kind: 'move' | 'size' | 'pan'; id?: string; sx: number; sy: number; ox: number; oy: number; ow?: number; oh?: number } | null;
type Pending = { from: string; x: number; y: number } | null;

const GRID = 10;
const snap = (n: number) => Math.round(n / GRID) * GRID;
const portY = (w: Win) => w.y + (w.min ? 20 : Math.min(w.h / 2, 120));

const studioChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('surge-studio');

export function Studio() {
  const [params] = useSearchParams();
  const solo = params.get('win');
  const sid = Number(params.get('space'));
  if (solo && /^[a-z0-9]{4,16}$/.test(solo) && sid) return <SoloWin spaceId={sid} winId={solo} />;
  return <Board />;
}

function Board() {
  const { ws, base, canEdit, isOwner } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const spaces = useQuery({ queryKey: [ws.id, 'studio', 'spaces'], queryFn: () => api.get<Space[]>(`${base}/spaces`) });
  const list = spaces.data ?? [];
  const activeId = Number(params.get('space')) || list[0]?.id;
  const active = list.find((s) => s.id === activeId) ?? list[0];

  const [layout, setLayout] = useState<Layout>({ windows: [], wires: [] });
  const [loadedFor, setLoadedFor] = useState<string>('');
  const [outputs, setOutputs] = useState<Record<string, Bundle>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const drag = useRef<Drag>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const stateView = layout.view ?? { x: 0, y: 0, z: 1 };
  const viewRef = useRef(stateView);
  const liveView = useRef(false);
  const wheelT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const worldEl = useRef<HTMLDivElement>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  if (!liveView.current) viewRef.current = stateView;
  const view = viewRef.current;
  const paint = (v: { x: number; y: number; z: number }) => {
    viewRef.current = v;
    if (worldEl.current) worldEl.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
    if (stage.current) {
      stage.current.style.backgroundPosition = `${v.x}px ${v.y}px`;
      stage.current.style.backgroundSize = `${24 * v.z}px ${24 * v.z}px`;
    }
  };
  const commitView = () => {
    liveView.current = false;
    dirty.current = true;
    const v = viewRef.current;
    setLayout((l) => ({ ...l, view: v }));
  };
  const src = useSources().data;
  const titleOf = (w: Win) => {
    if (w.title) return w.title;
    const c = src?.connections.find((x) => x.id === w.props.connection_id);
    if (w.kind === 'connection' && c) return c.name;
    if (w.kind === 'ai') return c ? c.name : tr('Surge analysis');
    if (w.kind === 'image' && c) return tr('Image · {0}', c.name);
    if (w.kind === 'list' && w.props.kind) return src?.kinds.find((k) => k.key === w.props.kind)?.label ?? KINDS.list.label;
    return KINDS[w.kind].label;
  };

  useEffect(() => {
    if (!active) return;
    const stamp = `${active.id}:${active.updated_at}`;
    if (stamp === loadedFor) return;
    if (loadedFor.startsWith(`${active.id}:`) && (dirty.current || busy)) return;
    setLayout(active.layout);
    if (!loadedFor.startsWith(`${active.id}:`)) setOutputs({});
    setLoadedFor(stamp);
  }, [active?.id, active?.updated_at]);

  useEffect(() => {
    if (!dirty.current || !active || !canEdit) return;
    const t = setTimeout(() => {
      dirty.current = false;
      api
        .put(`${base}/spaces/${active.id}`, { layout })
        .then(() => setLoadedFor(`${active.id}:saved`))
        .catch((e) => toast(e.message ?? tr('Could not save the space')));
    }, 700);
    return () => clearTimeout(t);
  }, [layout]);

  const change = useCallback((fn: (l: Layout) => Layout) => {
    dirty.current = true;
    setLayout((l) => fn(l));
  }, []);
  const setWin = useCallback((id: string, patch: Partial<Win>) => change((l) => ({ ...l, windows: l.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)) })), [change]);
  const setProps = useCallback((id: string, p: Record<string, any>) => change((l) => ({ ...l, windows: l.windows.map((w) => (w.id === id ? { ...w, props: { ...w.props, ...p } } : w)) })), [change]);
  const front = useCallback((id: string) => setLayout((l) => (l.windows.at(-1)?.id === id ? l : { ...l, windows: [...l.windows.filter((w) => w.id !== id), l.windows.find((w) => w.id === id)!] })), []);
  const publish = useCallback((id: string, b: Bundle) => setOutputs((o) => (o[id] && sig(o[id]) === sig(b) ? o : { ...o, [id]: b })), []);
  const boardKey = active ? `${ws.id}:${active.id}` : '';
  const [onDesktop, setOnDesktop] = useState(0);
  useEffect(() => {
    if (!desktop?.boardCount || !boardKey) return;
    const check = () => desktop?.boardCount?.(boardKey).then(setOnDesktop);
    check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [boardKey]);
  useEffect(() => {
    if (onDesktop && boardKey) desktop?.boardWires?.(boardKey, layout.wires.map((w) => ({ from: w.from, to: w.to })));
  }, [layout.wires, onDesktop, boardKey]);
  useEffect(() => {
    if (!studioChannel || !boardKey) return;
    const h = (e: MessageEvent) => {
      const m = e.data;
      if (m?.key !== boardKey) return;
      if (m.t === 'out' && typeof m.from === 'string' && m.b) publish(m.from, m.b as Bundle);
    };
    studioChannel.addEventListener('message', h);
    return () => studioChannel.removeEventListener('message', h);
  }, [boardKey, publish]);
  const toDesktop = async () => {
    if (!desktop?.floatBoard || !stage.current || !layout.windows.length) return;
    const r = stage.current.getBoundingClientRect();
    const x0 = Math.min(...layout.windows.map((w) => w.x));
    const y0 = Math.min(...layout.windows.map((w) => w.y));
    const x1 = Math.max(...layout.windows.map((w) => w.x + w.w));
    const y1 = Math.max(...layout.windows.map((w) => w.y + w.h));
    const k = Math.min(1, (window.screen.availWidth - 80) / (x1 - x0), (window.screen.availHeight - 120) / (y1 - y0));
    const left = Math.max(window.screenX + r.left, 20);
    const top = window.screenY + (window.outerHeight - window.innerHeight) + r.top;
    const n = await desktop.floatBoard(
      boardKey,
      layout.wires.map((w) => ({ from: w.from, to: w.to })),
      layout.windows.map((w) => ({ win: w.id, x: left + (w.x - x0) * k, y: top + (w.y - y0) * k, w: Math.max(320, w.w * Math.max(k, 0.8)), h: Math.max(240, (w.min ? 220 : w.h) * Math.max(k, 0.8)) })),
    );
    setOnDesktop(n);
    if (n) toast(tr('{0} windows are on your desktop. The wires show while Surge is in front.', n));
  };
  const fromDesktop = async () => {
    await desktop?.gatherBoard?.(boardKey);
    setOnDesktop(0);
  };

  const idsKey = layout.windows.map((w) => w.id).join(',');
  const inputs = useMemo(() => {
    const m: Record<string, Bundle> = {};
    for (const id of idsKey ? idsKey.split(',') : []) {
      const from = layout.wires.filter((x) => x.to === id).map((x) => outputs[x.from]).filter(Boolean);
      m[id] = from.length ? merge(from) : EMPTY;
    }
    return m;
  }, [idsKey, layout.wires, outputs]);

  const chain = useCallback((id: string) => {
    const l = layoutRef.current;
    const walk = (start: string, dir: 'up' | 'down') => {
      const seen = new Set<string>();
      const stack = [start];
      while (stack.length) {
        const n = stack.pop()!;
        for (const w of l.wires) {
          const next = dir === 'up' ? (w.to === n ? w.from : null) : w.from === n ? w.to : null;
          if (next && !seen.has(next)) seen.add(next), stack.push(next);
        }
      }
      return l.windows.filter((w) => seen.has(w.id));
    };
    return { up: walk(id, 'up'), down: walk(id, 'down') };
  }, []);

  const world = useCallback((cx: number, cy: number) => {
    const r = stage.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z };
  }, []);

  const add = (kind: Kind, props: Record<string, any> = {}) => {
    const r = stage.current!.getBoundingClientRect();
    const k = KINDS[kind];
    const c = world(r.left + r.width / 2, r.top + r.height / 2);
    const n = layout.windows.length;
    const w: Win = { id: uid(), kind, x: snap(c.x - k.w / 2 + (n % 5) * 20), y: snap(c.y - k.h / 2 + (n % 5) * 20), w: k.w, h: k.h, props };
    change((l) => ({ ...l, windows: [...l.windows, w] }));
    setAdding(false);
  };
  const close = useCallback((id: string) => change((l) => ({ ...l, windows: l.windows.filter((w) => w.id !== id), wires: l.wires.filter((x) => x.from !== id && x.to !== id) })), [change]);
  const connect = (from: string, to: string) => {
    const t = layout.windows.find((w) => w.id === to);
    if (!t || from === to || !KINDS[t.kind].input) return;
    if (layout.wires.some((x) => x.from === from && x.to === to)) return;
    if (createsLoop(layout.wires, from, to)) return toast(tr('That wire would make a loop'));
    change((l) => ({ ...l, wires: [...l.wires, { id: uid(), from, to }] }));
  };
  const cut = (id: string) => change((l) => ({ ...l, wires: l.wires.filter((x) => x.id !== id) }));
  const zoom = (f: number, cx?: number, cy?: number) => {
    const r = stage.current!.getBoundingClientRect();
    const px = (cx ?? r.left + r.width / 2) - r.left;
    const py = (cy ?? r.top + r.height / 2) - r.top;
    const v = viewRef.current;
    const z = Math.min(2, Math.max(0.3, v.z * f));
    liveView.current = true;
    paint({ z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z });
    if (wheelT.current) clearTimeout(wheelT.current);
    wheelT.current = setTimeout(() => {
      wheelT.current = null;
      commitView();
    }, 250);
  };
  const fit = () => {
    if (!layout.windows.length) return;
    const r = stage.current!.getBoundingClientRect();
    const x0 = Math.min(...layout.windows.map((w) => w.x));
    const y0 = Math.min(...layout.windows.map((w) => w.y));
    const x1 = Math.max(...layout.windows.map((w) => w.x + w.w));
    const y1 = Math.max(...layout.windows.map((w) => w.y + (w.min ? 40 : w.h)));
    const z = Math.min(1.2, Math.max(0.3, Math.min((r.width - 60) / (x1 - x0), (r.height - 60) / (y1 - y0))));
    change((l) => ({ ...l, view: { z, x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z } }));
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !(e.target as HTMLElement).closest('input, textarea, select')) {
        cut(selected);
        setSelected(null);
      }
      if (e.key === 'Escape') (setPending(null), setAdding(false), setSelected(null));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [selected]);

  const down = useCallback((e: RPE, d: Drag) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = d;
    if (d?.kind === 'pan') liveView.current = true;
    setBusy(true);
  }, []);
  const startWire = useCallback((id: string, e: RPE) => {
    e.stopPropagation();
    const p = world(e.clientX, e.clientY);
    setPending({ from: id, x: p.x, y: p.y });
  }, [world]);
  const move = (e: RPE) => {
    if (pending) {
      const p = world(e.clientX, e.clientY);
      setPending({ ...pending, x: p.x, y: p.y });
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (d.kind === 'pan') paint({ ...viewRef.current, x: d.ox + dx, y: d.oy + dy });
    else if (d.kind === 'move') setLayout((l) => ({ ...l, windows: l.windows.map((w) => (w.id === d.id ? { ...w, x: snap(d.ox + dx / view.z), y: snap(d.oy + dy / view.z) } : w)) }));
    else setLayout((l) => ({ ...l, windows: l.windows.map((w) => (w.id === d.id ? { ...w, w: Math.max(200, snap(d.ow! + dx / view.z)), h: Math.max(120, snap(d.oh! + dy / view.z)) } : w)) }));
  };
  const up = (e: RPE) => {
    if (pending) {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-win]');
      if (el?.dataset.win) connect(pending.from, el.dataset.win);
      setPending(null);
    }
    if (drag.current) {
      const wasPan = drag.current.kind === 'pan';
      if (!wasPan) dirty.current = true;
      drag.current = null;
      setBusy(false);
      if (wasPan) commitView();
      else setLayout((l) => ({ ...l }));
    }
  };

  const createSpace = useMutation({
    mutationFn: (b: { name: string; layout?: Layout }) => api.post<{ id: number }>(`${base}/spaces`, b),
    onSuccess: (r) => (qc.invalidateQueries({ queryKey: [ws.id, 'studio', 'spaces'] }), setParams({ space: String(r.id) })),
  });
  const removeSpace = useMutation({
    mutationFn: (id: number) => api.del(`${base}/spaces/${id}`),
    onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id, 'studio', 'spaces'] }), setParams({})),
  });
  const [renaming, setRenaming] = useState<number | null>(null);
  const rename = (s: Space, name: string) => {
    setRenaming(null);
    const n = name.trim().slice(0, 60);
    if (n && n !== s.name) api.put(`${base}/spaces/${s.id}`, { name: n }).then(() => qc.invalidateQueries({ queryKey: [ws.id, 'studio', 'spaces'] }));
  };
  const demo = useMutation({
    mutationFn: async () => {
      const src = await api.get<Sources>(`${base}/data/sources`);
      const ensure = async (provider: string) => src.connections.find((c) => c.provider === provider)?.id ?? (await api.post<{ id: number }>(`${base}/connections`, { provider, demo: true })).id;
      const stripe = await ensure('stripe');
      const telegram = await ensure('telegram');
      const github = await ensure('github');
      const claude = src.connections.find((c) => c.provider === 'claude' && !c.demo)?.id ?? null;
      const L: Layout = {
        windows: [
          { id: 'stripe01', kind: 'connection', x: 40, y: 40, w: 340, h: 280, props: { connection_id: stripe } },
          { id: 'tgram002', kind: 'connection', x: 40, y: 380, w: 340, h: 230, props: { connection_id: telegram } },
          { id: 'github03', kind: 'connection', x: 40, y: 670, w: 340, h: 250, props: { connection_id: github } },
          { id: 'chart004', kind: 'chart', x: 490, y: 40, w: 500, h: 310, props: {} },
          { id: 'analys05', kind: 'analysis', x: 490, y: 410, w: 500, h: 400, props: {} },
          { id: 'assist06', kind: 'ai', x: 1100, y: 40, w: 460, h: 540, props: { connection_id: claude } },
          { id: 'tasks007', kind: 'tasks', x: 1670, y: 40, w: 360, h: 320, props: {} },
          { id: 'tgsend08', kind: 'telegram', x: 1670, y: 420, w: 360, h: 270, props: { connection_id: telegram } },
          { id: 'image009', kind: 'image', x: 1100, y: 640, w: 460, h: 420, props: { prompt: tr('Warm morning light on fresh bakery bags, Astana street, poster for a weekend sale') } },
        ],
        wires: [
          { id: 'w1aaaa', from: 'stripe01', to: 'chart004' },
          { id: 'w2aaaa', from: 'tgram002', to: 'chart004' },
          { id: 'w3aaaa', from: 'stripe01', to: 'analys05' },
          { id: 'w4aaaa', from: 'tgram002', to: 'analys05' },
          { id: 'w5aaaa', from: 'github03', to: 'analys05' },
          { id: 'w6aaaa', from: 'analys05', to: 'assist06' },
          { id: 'w7aaaa', from: 'assist06', to: 'tasks007' },
          { id: 'w8aaaa', from: 'assist06', to: 'tgsend08' },
          { id: 'w9aaaa', from: 'assist06', to: 'image009' },
        ],
        view: { x: 20, y: 20, z: 0.62 },
      };
      return api.post<{ id: number }>(`${base}/spaces`, { name: tr('Revenue radar'), layout: L });
    },
    onSuccess: (r) => (qc.invalidateQueries({ queryKey: [ws.id] }), setParams({ space: String(r.id) })),
  });

  if (spaces.isLoading) return <Skeleton rows={4} h={80} />;

  if (!list.length)
    return (
      <div className="page">
        <Empty
          icon={<FlowArrow size={28} />}
          title={tr('Studio: all your tools on one board')}
          text={tr('Open your tools, numbers and assistants as windows, then wire them together. Data flows along the wires, so a Stripe window can feed a chart, an analysis, an assistant and your roadmap at once.')}
          action={
            <div className="row wrap gap-8" style={{ justifyContent: 'center' }}>
              {isOwner && (
                <button className="btn btn-primary" onClick={() => demo.mutate()} disabled={demo.isPending}>
                  <Sparkle size={14} /> {demo.isPending ? tr('Building…') : tr('Build a demo with sample data')}
                </button>
              )}
              {canEdit && (
                <button className="btn" onClick={() => createSpace.mutate({ name: tr('My space') })}>{tr('Start empty')}</button>
              )}
              <ErrorLine error={demo.error ?? createSpace.error} />
            </div>
          }
        />
      </div>
    );

  const byId = new Map(layout.windows.map((w) => [w.id, w]));
  return (
    <div className={`studio${busy || pending ? ' busy' : ''}`}>
      <div className="studio-bar">
        <div className="studio-tabs">
          {list.map((s) =>
            renaming === s.id ? (
              <input
                key={s.id}
                className="input studio-rename"
                autoFocus
                defaultValue={s.name}
                maxLength={60}
                aria-label={tr('Space name')}
                onBlur={(e) => rename(s, e.target.value)}
                onKeyDown={(e) => (e.key === 'Enter' ? rename(s, e.currentTarget.value) : e.key === 'Escape' ? setRenaming(null) : undefined)}
              />
            ) : (
              <button key={s.id} className={`studio-tab${s.id === active?.id ? ' on' : ''}`} onClick={() => setParams({ space: String(s.id) })} onDoubleClick={() => canEdit && setRenaming(s.id)} title={tr('Double-click to rename')}>
                {s.name}
              </button>
            ),
          )}
          {canEdit && (
            <button className="btn btn-ghost btn-icon btn-sm" onClick={() => createSpace.mutate({ name: tr('Space {0}', list.length + 1) })} aria-label={tr('New space')}>
              <Plus size={13} />
            </button>
          )}
        </div>
        <div className="row gap-4">
          {canEdit && (
            <div style={{ position: 'relative' }}>
              <button className="btn btn-primary btn-sm" onClick={() => setAdding((a) => !a)}>
                <Plus size={13} />{' '}{tr('Window')}</button>
              <AnimatePresence>{adding && <AddMenu onPick={add} onClose={() => setAdding(false)} />}</AnimatePresence>
            </div>
          )}
          <button className="btn btn-icon btn-sm" onClick={() => zoom(1.2)} aria-label={tr('Zoom in')}>
            <MagnifyingGlassPlus size={13} />
          </button>
          <button className="btn btn-icon btn-sm" onClick={() => zoom(1 / 1.2)} aria-label={tr('Zoom out')}>
            <MagnifyingGlassMinus size={13} />
          </button>
          <button className="btn btn-icon btn-sm" onClick={fit} aria-label={tr('Fit everything')}>
            <ArrowsOut size={13} />
          </button>
          {desktop?.floatBoard && (onDesktop ? (
            <button className="btn btn-sm" onClick={fromDesktop} title={tr('Close the desktop windows of this board')}>
              <ArrowSquareIn size={13} />{' '}{tr('Bring back')}{' '}{onDesktop}
            </button>
          ) : (
            <button className="btn btn-sm" onClick={toDesktop} disabled={!layout.windows.length} title={tr('Open every window of this board on your real desktop, wired together')}>
              <ArrowSquareOut size={13} />{' '}{tr('Put on desktop')}</button>
          ))}
          <Link className="btn btn-sm" to={`/w/${ws.id}/connect`}>{tr('Connect tools')}</Link>
          {canEdit && active && <ConfirmButton label={tr('Delete space')} onConfirm={() => removeSpace.mutate(active.id)} />}
        </div>
      </div>
      <div
        ref={stage}
        className="studio-stage"
        style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.z}px ${24 * view.z}px` }}
        onPointerDown={(e) => {
          setSelected(null);
          down(e, { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y });
        }}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
        onWheel={(e) => {
          if ((e.target as HTMLElement).closest('.s-body')) return;
          if (e.ctrlKey || e.metaKey) zoom(e.deltaY < 0 ? 1.08 : 1 / 1.08, e.clientX, e.clientY);
          else {
            liveView.current = true;
            paint({ ...viewRef.current, x: viewRef.current.x - e.deltaX, y: viewRef.current.y - e.deltaY });
            if (wheelT.current) clearTimeout(wheelT.current);
            wheelT.current = setTimeout(() => {
              wheelT.current = null;
              commitView();
            }, 250);
          }
        }}
      >
        {onDesktop > 0 && (
          <div className="studio-hint" style={{ pointerEvents: 'auto' }}>
            <ArrowSquareOut size={22} />
            <p>{tr('This board is on your desktop:')}{' '}{onDesktop}{' '}{tr('windows, wired together. The wires show while Surge is in front.')}</p>
            <button className="btn btn-sm" onClick={fromDesktop}>
              <ArrowSquareIn size={13} />{' '}{tr('Bring it back here')}</button>
          </div>
        )}
        {!layout.windows.length && (
          <div className="studio-hint">
            <FlowArrow size={22} />
            <p>{tr('Add a window, then drag from its right edge to another window to wire them together.')}</p>
          </div>
        )}
        <div ref={worldEl} className="studio-world" hidden={onDesktop > 0} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          <svg className="studio-wires">
            {layout.wires.map((x) => {
              const a = byId.get(x.from);
              const b = byId.get(x.to);
              if (!a || !b) return null;
              return <WirePath key={x.id} wire={x} a={a} b={b} data={outputs[x.from]} on={selected === x.id} pick={() => setSelected(x.id)} cut={() => cut(x.id)} />;
            })}
            {pending &&
              (() => {
                const a = byId.get(pending.from)!;
                const x1 = a.x + a.w;
                const y1 = portY(a);
                const dx = Math.max(60, Math.abs(pending.x - x1) / 2);
                return <path className="wire pending" d={`M${x1},${y1} C${x1 + dx},${y1} ${pending.x - dx},${pending.y} ${pending.x},${pending.y}`} />;
              })()}
          </svg>
          {!onDesktop && layout.windows.map((w) => (
            <WinBox
              key={w.id}
              w={w}
              title={titleOf(w)}
              input={inputs[w.id] ?? EMPTY}
              wired={layout.wires.some((x) => x.to === w.id)}
              out={flavour(outputs[w.id])}
              target={!!pending && !!KINDS[w.kind].input && pending.from !== w.id}
              canEdit={canEdit}
              space={active?.name ?? tr('Studio')}
              front={front}
              down={down}
              startWire={startWire}
              setWin={setWin}
              setProps={setProps}
              close={close}
              publish={publish}
              chain={chain}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

type BoxProps = {
  w: Win;
  title: string;
  input: Bundle;
  wired: boolean;
  out: string;
  target: boolean;
  canEdit: boolean;
  space: string;
  front: (id: string) => void;
  down: (e: RPE, d: Drag) => void;
  startWire: (id: string, e: RPE) => void;
  setWin: (id: string, p: Partial<Win>) => void;
  setProps: (id: string, p: Record<string, any>) => void;
  close: (id: string) => void;
  publish: (id: string, b: Bundle) => void;
  chain: (id: string) => { up: Win[]; down: Win[] };
};

const WinBox = memo(function WinBox({ w, title, input, wired, out, target, canEdit, space, front, down, startWire, setWin, setProps, close, publish, chain }: BoxProps) {
  const K = KINDS[w.kind];
  const Body = BODY[w.kind];
  const pub = useCallback((b: Bundle) => publish(w.id, b), [publish, w.id]);
  const set = useCallback((p: Record<string, any>) => (canEdit ? setProps(w.id, p) : undefined), [canEdit, setProps, w.id]);
  const getChain = useCallback(() => chain(w.id), [chain, w.id]);
  return (
    <div
      data-win={w.id}
      className={`s-win k-${w.kind}${w.min ? ' min' : ''}${target ? ' target' : ''}`}
      style={{ left: w.x, top: w.y, width: w.w, height: w.min ? 40 : w.h }}
      onPointerDown={(e) => (e.stopPropagation(), front(w.id))}
    >
      <div className="s-head" onPointerDown={(e) => canEdit && down(e, { kind: 'move', id: w.id, sx: e.clientX, sy: e.clientY, ox: w.x, oy: w.y })}>
        <span className="s-icon">
          <K.icon size={13} weight="bold" />
        </span>
        <span className="s-title truncate">{title}</span>
        {wired && K.input && <span className="s-in tiny faint truncate">{describe(input) || tr('waiting for data')}</span>}
        <button className="s-btn" onPointerDown={(e) => e.stopPropagation()} onClick={() => setWin(w.id, { min: !w.min })} aria-label={w.min ? tr('Open') : tr('Fold')}>
          {w.min ? <CaretDown size={11} /> : <CaretUp size={11} />}
        </button>
        {canEdit && (
          <button className="s-btn" onPointerDown={(e) => e.stopPropagation()} onClick={() => close(w.id)} aria-label={tr('Close window')}>
            <X size={11} />
          </button>
        )}
      </div>
      {!w.min && <MemoBody Body={Body} win={w} input={input} publish={pub} set={set} chain={getChain} space={space} />}
      {K.input && <span className="s-port in" style={{ top: portY(w) - w.y }} />}
      {K.output && canEdit && <span className={`s-port out f-${out}`} style={{ top: portY(w) - w.y }} title={tr('Drag to another window')} onPointerDown={(e) => startWire(w.id, e)} />}
      {canEdit && !w.min && <span className="s-size" onPointerDown={(e) => down(e, { kind: 'size', id: w.id, sx: e.clientX, sy: e.clientY, ox: w.x, oy: w.y, ow: w.w, oh: w.h })} />}
    </div>
  );
});

const MemoBody = memo(
  function MemoBody({ Body, ...p }: { Body: (typeof BODY)[keyof typeof BODY] } & Parameters<(typeof BODY)['note']>[0]) {
    return (
      <div className="s-body" onWheel={(e) => e.stopPropagation()}>
        <Body {...p} />
      </div>
    );
  },
  (a, b) => a.Body === b.Body && a.input === b.input && a.publish === b.publish && a.set === b.set && a.chain === b.chain && a.space === b.space && a.win.props === b.win.props && a.win.kind === b.win.kind && a.win.id === b.win.id,
);

function WirePath({ wire, a, b, data, on, pick, cut }: { wire: Wire; a: Win; b: Win; data?: Bundle; on: boolean; pick: () => void; cut: () => void }) {
  const x1 = a.x + a.w;
  const y1 = portY(a);
  const x2 = b.x;
  const y2 = portY(b);
  const dx = Math.max(60, Math.abs(x2 - x1) / 2);
  const d = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
  const f = flavour(data);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  return (
    <g className={`wire-g${on ? ' on' : ''}`} key={wire.id}>
      <path d={d} className="wire-hit" onPointerDown={(e) => (e.stopPropagation(), pick())} />
      <path d={d} className={`wire f-${f}${f !== 'none' ? ' live' : ''}`} />
      {on && (
        <g transform={`translate(${mx} ${my})`} className="wire-cut" onPointerDown={(e) => (e.stopPropagation(), cut())}>
          <circle r={11} />
          <path d="M-4,-4 L4,4 M4,-4 L-4,4" />
        </g>
      )}
    </g>
  );
}

function AddMenu({ onPick, onClose }: { onPick: (k: Kind) => void; onClose: () => void }) {
  const src = useSources().data;
  useEffect(() => {
    const h = (e: PointerEvent) => !(e.target as HTMLElement).closest('.add-menu, .btn-primary') && onClose();
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, []);
  return (
    <motion.div className="add-menu" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }}>
      {GROUPS.map((g) => (
        <div key={g} className="add-group">
          <div className="eyebrow">{tr(g)}</div>
          {(Object.keys(KINDS) as Kind[])
            .filter((k) => KINDS[k].group === g)
            .map((k) => {
              const K = KINDS[k];
              return (
                <button key={k} className="add-item" onClick={() => onPick(k)}>
                  <span className="s-icon">
                    <K.icon size={14} weight="bold" />
                  </span>
                  <span className="col" style={{ gap: 0, minWidth: 0 }}>
                    <b className="small">{K.label}</b>
                    <span className="tiny faint truncate">{k === 'connection' && src ? tr('{0} connected', src.connections.filter((c) => c.kind === 'data' || c.kind === 'message').length) : K.hint}</span>
                  </span>
                </button>
              );
            })}
        </div>
      ))}
    </motion.div>
  );
}


function SoloWin({ spaceId, winId }: { spaceId: number; winId: string }) {
  const { ws, base, canEdit } = useWs();
  const qc = useQueryClient();
  const key = `${ws.id}:${spaceId}`;
  const spaces = useQuery({ queryKey: [ws.id, 'studio', 'spaces'], queryFn: () => api.get<Space[]>(`${base}/spaces`) });
  const space = spaces.data?.find((x) => x.id === spaceId);
  const [local, setLocal] = useState<Layout | null>(null);
  const layout = local ?? space?.layout ?? null;
  const w = layout?.windows.find((x) => x.id === winId);
  const up = useMemo(() => new Set(layout?.wires.filter((x) => x.to === winId).map((x) => x.from) ?? []), [layout?.wires, winId]);
  const [outs, setOuts] = useState<Record<string, Bundle>>({});
  const mine = useRef<Bundle | null>(null);
  const save = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!studioChannel) return;
    const h = (e: MessageEvent) => {
      const m = e.data;
      if (m?.key !== key) return;
      if (m.t === 'hello' && mine.current) studioChannel.postMessage({ t: 'out', key, from: winId, b: mine.current });
      if (m.t === 'out' && typeof m.from === 'string' && m.from !== winId && m.b) setOuts((o) => (o[m.from] && sig(o[m.from]) === sig(m.b) ? o : { ...o, [m.from]: m.b }));
    };
    studioChannel.addEventListener('message', h);
    studioChannel.postMessage({ t: 'hello', key });
    return () => studioChannel.removeEventListener('message', h);
  }, [key, winId]);
  useEffect(() => {
    if (w) document.title = `${w.title ?? KINDS[w.kind].label} · Surge`;
  }, [w?.kind, w?.title]);
  const input = useMemo(() => {
    const from = [...up].map((id) => outs[id]).filter(Boolean);
    return from.length ? merge(from) : EMPTY;
  }, [up, outs]);
  const publish = useCallback(
    (b: Bundle) => {
      if (mine.current && sig(mine.current) === sig(b)) return;
      mine.current = b;
      studioChannel?.postMessage({ t: 'out', key, from: winId, b });
    },
    [key, winId],
  );
  const set = useCallback(
    (p: Record<string, any>) => {
      if (!canEdit || !layout) return;
      const next = { ...layout, windows: layout.windows.map((x) => (x.id === winId ? { ...x, props: { ...x.props, ...p } } : x)) };
      setLocal(next);
      if (save.current) clearTimeout(save.current);
      save.current = setTimeout(async () => {
        const fresh = (await api.get<Space[]>(`${base}/spaces`)).find((x) => x.id === spaceId);
        if (!fresh) return;
        const merged = { ...fresh.layout, windows: fresh.layout.windows.map((x) => (x.id === winId ? { ...x, props: next.windows.find((y) => y.id === winId)!.props } : x)) };
        await api.put(`${base}/spaces/${spaceId}`, { layout: merged }).catch(() => {});
        qc.invalidateQueries({ queryKey: [ws.id, 'studio', 'spaces'] });
      }, 700);
    },
    [canEdit, layout, winId, base, spaceId, qc, ws.id],
  );
  const chain = useCallback(() => {
    const l = layout ?? { windows: [], wires: [] };
    const walk = (dir: 'up' | 'down') => {
      const seen = new Set<string>();
      const stack = [winId];
      while (stack.length) {
        const n = stack.pop()!;
        for (const x of l.wires) {
          const next = dir === 'up' ? (x.to === n ? x.from : null) : x.from === n ? x.to : null;
          if (next && !seen.has(next)) seen.add(next), stack.push(next);
        }
      }
      return l.windows.filter((x) => seen.has(x.id));
    };
    return { up: walk('up'), down: walk('down') };
  }, [layout, winId]);
  if (spaces.isLoading) return <Skeleton rows={3} h={50} />;
  if (!w) return <div className="page small muted">{tr('This window was removed from the board.')}</div>;
  const K = KINDS[w.kind];
  const Body = BODY[w.kind];
  return (
    <div className={`solo-win k-${w.kind}`}>
      <div className="solo-head">
        <span className="s-icon">
          <K.icon size={13} weight="bold" />
        </span>
        <b className="small truncate">{w.title ?? K.label}</b>
        {K.input && up.size > 0 && <span className="tiny faint truncate" style={{ marginLeft: 'auto' }}>{describe(input) || tr('waiting for data')}</span>}
      </div>
      <div className="solo-body">
        <Body win={w} input={input} publish={publish} set={set} chain={chain} space={space?.name ?? tr('Studio')} />
      </div>
    </div>
  );
}
