import { tr } from '../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowsOut, Graph as GraphIcon, MagnifyingGlassMinus, MagnifyingGlassPlus } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { Empty, Page, SearchBox, Skeleton } from '../ui';

type Node = { ref: string; kind: string; label: string; title: string; path: string; degree: number };
type Edge = { a: string; b: string; label: string | null; source: string };
type P = { x: number; y: number; vx: number; vy: number; fixed?: boolean };

const PALETTE = ['#4f7fb5', '#9c4f86', '#1f8a4c', '#a86708', '#c2352e', '#26415e', '#c48cb3', '#6aa8ff', '#b18cff', '#4ade80', '#ffb547', '#83a6ce'];

function layout(nodes: Node[], edges: Edge[], w: number, h: number) {
  const pos = new Map<string, P>();
  nodes.forEach((n, i) => {
    const a = (i / Math.max(1, nodes.length)) * Math.PI * 2 * 7.3;
    const r = 40 + 8 * Math.sqrt(i) * 6;
    pos.set(n.ref, { x: w / 2 + Math.cos(a) * r, y: h / 2 + Math.sin(a) * r, vx: 0, vy: 0 });
  });
  const list = nodes.map((n) => pos.get(n.ref)!);
  const links = edges.map((e) => [pos.get(e.a)!, pos.get(e.b)!] as const).filter(([a, b]) => a && b);
  const k = Math.sqrt((w * h) / Math.max(1, nodes.length)) * 0.55;
  for (let step = 0; step < 260; step++) {
    const t = 1 - step / 260;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) (dx = Math.random()), (dy = Math.random()), (d2 = 1);
        if (d2 > 250_000) continue;
        const f = (k * k) / d2;
        a.vx += dx * f * 0.02;
        a.vy += dy * f * 0.02;
        b.vx -= dx * f * 0.02;
        b.vy -= dy * f * 0.02;
      }
    for (const [a, b] of links) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - k) / d) * 0.05;
      a.vx += dx * f;
      a.vy += dy * f;
      b.vx -= dx * f;
      b.vy -= dy * f;
    }
    for (const p of list) {
      p.vx += (w / 2 - p.x) * 0.004;
      p.vy += (h / 2 - p.y) * 0.004;
      const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const cap = 30 * t + 1;
      if (sp > cap) (p.vx *= cap / sp), (p.vy *= cap / sp);
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.6;
      p.vy *= 0.6;
    }
  }
  if (list.length) {
    const xs = list.map((p) => p.x);
    const ys = list.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pad = 60;
    const s = Math.min((w - pad * 2) / Math.max(1, x1 - x0), (h - pad * 2) / Math.max(1, y1 - y0), 1.6);
    const ox = (w - (x1 - x0) * s) / 2;
    const oy = (h - (y1 - y0) * s) / 2;
    for (const p of list) (p.x = ox + (p.x - x0) * s), (p.y = oy + (p.y - y0) * s);
  }
  return pos;
}

export function Graph() {
  const { ws, base } = useWs();
  const nav = useNavigate();
  const data = useQuery({ queryKey: [ws.id, 'graph'], queryFn: () => api.get<{ nodes: Node[]; edges: Edge[] }>(`${base}/graph`) });
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, s: 1 });
  const [, force] = useState(0);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ ref?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const W = 1200;
  const H = 760;

  const kinds = useMemo(() => {
    const m = new Map<string, { label: string; n: number; color: string }>();
    for (const n of data.data?.nodes ?? []) {
      const e = m.get(n.kind);
      if (e) e.n++;
      else m.set(n.kind, { label: n.label, n: 1, color: PALETTE[m.size % PALETTE.length] });
    }
    return m;
  }, [data.data]);

  const nodes = useMemo(() => (data.data?.nodes ?? []).filter((n) => !hidden.has(n.kind)), [data.data, hidden]);
  const edges = useMemo(() => {
    const keep = new Set(nodes.map((n) => n.ref));
    return (data.data?.edges ?? []).filter((e) => keep.has(e.a) && keep.has(e.b));
  }, [data.data, nodes]);
  const pos = useMemo(() => layout(nodes, edges, W, H), [nodes, edges]);
  const near = useMemo(() => {
    if (!hover) return null;
    const s = new Set([hover]);
    for (const e of edges) if (e.a === hover) s.add(e.b);
    else if (e.b === hover) s.add(e.a);
    return s;
  }, [hover, edges]);
  const match = q.trim().toLowerCase();

  useEffect(() => {
    setView({ x: 0, y: 0, s: 1 });
  }, [data.data]);

  const toSvg = (cx: number, cy: number) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((cx - r.left) / r.width) * W, y: ((cy - r.top) / r.height) * H };
  };
  const zoom = (f: number) => setView((v) => ({ x: W / 2 - (W / 2 - v.x) * f, y: H / 2 - (H / 2 - v.y) * f, s: Math.min(4, Math.max(0.3, v.s * f)) }));

  if (data.isLoading) return <Skeleton rows={6} h={60} />;
  return (
    <Page wide title={tr('Graph')} sub={tr('Everything in the workspace and how it connects: links you made, link fields in your apps, and the connections Surge keeps itself.')}>
      {!data.data?.nodes.length ? (
        <Empty icon={<GraphIcon size={26} />} title={tr('Nothing is connected yet')} text={tr('Open any record and use Link under Connections, or add a link field to one of your apps.')} />
      ) : (
        <>
          <div className="row wrap between" style={{ marginBottom: 12, gap: 10 }}>
            <div className="chips">
              {[...kinds.entries()].map(([k, v]) => (
                <button
                  key={k}
                  className={`chip graph-kind${hidden.has(k) ? '' : ' on'}`}
                  style={{ ['--k' as string]: v.color }}
                  onClick={() => setHidden((h) => (h.has(k) ? new Set([...h].filter((x) => x !== k)) : new Set([...h, k])))}
                >
                  <span className="dot" /> {tr(v.label)} <span className="faint">{v.n}</span>
                </button>
              ))}
            </div>
            <div className="row gap-4">
              <SearchBox value={q} onChange={setQ} placeholder={tr('Find in the graph')} />
              <button className="btn btn-icon" onClick={() => zoom(1.25)} aria-label={tr('Zoom in')}>
                <MagnifyingGlassPlus size={14} />
              </button>
              <button className="btn btn-icon" onClick={() => zoom(0.8)} aria-label={tr('Zoom out')}>
                <MagnifyingGlassMinus size={14} />
              </button>
              <button className="btn btn-icon" onClick={() => setView({ x: 0, y: 0, s: 1 })} aria-label={tr('Fit')}>
                <ArrowsOut size={14} />
              </button>
            </div>
          </div>
          <div className="card graph-card">
            <svg
              ref={svg}
              viewBox={`0 0 ${W} ${H}`}
              className="graph"
              role="img"
              aria-label={tr('Graph of connected records')}
              onWheel={(e) => zoom(e.deltaY < 0 ? 1.1 : 0.9)}
              onPointerDown={(e) => {
                const p = toSvg(e.clientX, e.clientY);
                drag.current = { sx: p.x, sy: p.y, ox: view.x, oy: view.y, moved: false };
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d) return;
                const p = toSvg(e.clientX, e.clientY);
                if (Math.abs(p.x - d.sx) + Math.abs(p.y - d.sy) > 3) d.moved = true;
                if (d.ref) {
                  const n = pos.get(d.ref)!;
                  n.x = (p.x - view.x) / view.s;
                  n.y = (p.y - view.y) / view.s;
                  force((x) => x + 1);
                } else setView((v) => ({ ...v, x: d.ox + p.x - d.sx, y: d.oy + p.y - d.sy }));
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerLeave={() => (drag.current = null)}
            >
              <g transform={`translate(${view.x} ${view.y}) scale(${view.s})`}>
                {edges.map((e, i) => {
                  const a = pos.get(e.a)!;
                  const b = pos.get(e.b)!;
                  const lit = near && near.has(e.a) && near.has(e.b);
                  return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`g-edge s-${e.source}${lit ? ' lit' : near ? ' dim' : ''}`} />;
                })}
                {nodes.map((n) => {
                  const p = pos.get(n.ref)!;
                  const r = 5 + Math.min(14, Math.sqrt(n.degree) * 3);
                  const hit = match && n.title.toLowerCase().includes(match);
                  const dim = (near && !near.has(n.ref)) || (match && !hit);
                  return (
                    <g
                      key={n.ref}
                      transform={`translate(${p.x} ${p.y})`}
                      className={`g-node${dim ? ' dim' : ''}${hit ? ' hit' : ''}`}
                      onPointerEnter={() => setHover(n.ref)}
                      onPointerLeave={() => setHover(null)}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        const q = toSvg(e.clientX, e.clientY);
                        drag.current = { ref: n.ref, sx: q.x, sy: q.y, ox: 0, oy: 0, moved: false };
                      }}
                      onPointerUp={() => {
                        if (drag.current?.ref === n.ref && !drag.current.moved) nav(`/w/${ws.id}/${n.path}`);
                      }}
                      role="link"
                      tabIndex={0}
                      aria-label={`${tr(n.label)}: ${n.title}`}
                      onKeyDown={(e) => e.key === 'Enter' && nav(`/w/${ws.id}/${n.path}`)}
                    >
                      <circle r={r} fill={kinds.get(n.kind)?.color} />
                      {(n.degree > 2 || hover === n.ref || hit || nodes.length < 60) && (
                        <text y={r + 13} textAnchor="middle">
                          {n.title.length > 28 ? `${n.title.slice(0, 26)}…` : n.title}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
            <div className="graph-legend tiny faint">
              <span>
                <i className="l-link" />{' '}{tr('your links')}</span>
              <span>
                <i className="l-field" />{' '}{tr('app link fields')}</span>
              <span>
                <i className="l-built" />{' '}{tr('built in')}</span>
              <span>{tr('Drag to move · scroll to zoom · click to open')}</span>
            </div>
          </div>
        </>
      )}
    </Page>
  );
}
