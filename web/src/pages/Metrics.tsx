import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ChartLineUp, Plus, Trash } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useInvalidate, useList } from '../lib/data';
import { useWs } from '../lib/session';
import { date, metricValue, today } from '../lib/format';
import { EntitySheet, useSheet, type F } from '../entity';
import { Empty, ErrorLine, Page, Progress, Skeleton, Sparkline, stagger } from '../ui';

type Metric = { id: number; name: string; unit: string; goal: number | null; direction: 'up' | 'down'; latest: number | null; previous: number | null; spark: [string, number][] };
type Point = { id: number; on_date: string; value: number };

const FIELDS: F[] = [
  { name: 'name', label: tr('Metric'), placeholder: tr('Weekly active users') },
  { name: 'unit', label: tr('Unit'), type: 'select', options: [['count', tr('Number')], ['currency', tr('Money')], ['percent', tr('Percent')]], half: true },
  { name: 'direction', label: tr('Good when it goes'), type: 'select', options: [['up', tr('Up')], ['down', tr('Down')]], half: true },
  { name: 'goal', label: tr('Goal'), type: 'number' },
];

function Chart({ points, unit, goal }: { points: Point[]; unit: string; goal: number | null }) {
  const { ws } = useWs();
  const [hover, setHover] = useState<number | null>(null);
  const [W, setW] = useState(640);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const H = 240;
  const P = { l: 8, r: 8, t: 16, b: 24 };
  if (points.length < 2) return <p ref={box} className="small muted" style={{ padding: '30px 0' }}>{tr('Add at least two data points to see the chart.')}</p>;
  const vals = points.map((p) => p.value);
  const max = Math.max(...vals, goal ?? -Infinity);
  const min = Math.min(0, ...vals);
  const x = (i: number) => P.l + (i / (points.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - (v - min) / (max - min || 1)) * (H - P.t - P.b);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const area = `${line}L${x(points.length - 1)},${H - P.b}L${x(0)},${H - P.b}Z`;
  const h = hover !== null ? points[hover] : null;
  return (
    <div style={{ position: 'relative' }} ref={box}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        style={{ display: 'block', overflow: 'visible' }}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const rel = ((e.clientX - r.left) / r.width) * W;
          setHover(Math.max(0, Math.min(points.length - 1, Math.round(((rel - P.l) / (W - P.l - P.r)) * (points.length - 1)))));
        }}
        onMouseLeave={() => setHover(null)}
        role="img"
        aria-label={tr('Metric chart')}
      >
        <defs>
          <linearGradient id="mfill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={P.l} x2={W - P.r} y1={P.t + f * (H - P.t - P.b)} y2={P.t + f * (H - P.t - P.b)} stroke="var(--line)" />
        ))}
        {goal !== null && (
          <g>
            <line x1={P.l} x2={W - P.r} y1={y(goal)} y2={y(goal)} stroke="var(--text-3)" strokeDasharray="4 4" />
            <text x={W - P.r} y={y(goal) - 6} textAnchor="end" fontSize="11" fill="var(--text-3)">{tr('goal')}{' '}{metricValue(goal, unit, ws.currency)}
            </text>
          </g>
        )}
        <motion.path d={area} fill="url(#mfill)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: 0.3 }} />
        <motion.path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: [0.2, 0, 0, 1] }} />
        {points.map((p, i) => (
          <text key={p.id} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10.5" fill="var(--text-3)" opacity={points.length > 12 && i % Math.ceil(points.length / 8) ? 0 : 1}>
            {p.on_date.slice(5)}
          </text>
        ))}
        {h && (
          <g>
            <line x1={x(hover!)} x2={x(hover!)} y1={P.t} y2={H - P.b} stroke="var(--line-strong)" />
            <circle cx={x(hover!)} cy={y(h.value)} r={5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && (
        <div className="card" style={{ position: 'absolute', top: 0, left: `${(x(hover!) / W) * 100}%`, transform: 'translate(-50%, -110%)', padding: '6px 10px', pointerEvents: 'none', whiteSpace: 'nowrap' }}>
          <div className="mono" style={{ fontWeight: 600 }}>
            {metricValue(h.value, unit, ws.currency)}
          </div>
          <div className="tiny faint">{date(h.on_date)}</div>
        </div>
      )}
    </div>
  );
}

function Detail({ m, onEdit }: { m: Metric; onEdit: () => void }) {
  const { base, canEdit, ws } = useWs();
  const invalidate = useInvalidate();
  const [v, setV] = useState({ on_date: today(), value: '' });
  const points = useQuery({ queryKey: [ws.id, 'metrics', m.id, 'points'], queryFn: () => api.get<Point[]>(`${base}/metrics/${m.id}/points`) });
  const add = useMutation({
    mutationFn: () => api.put<Point[]>(`${base}/metrics/${m.id}/points`, { on_date: v.on_date, value: Number(v.value) }),
    onSuccess: () => (setV({ ...v, value: '' }), invalidate('metrics')),
  });
  const del = useMutation({ mutationFn: (pid: number) => api.del(`${base}/metrics/${m.id}/points/${pid}`), onSuccess: () => invalidate('metrics') });
  return (
    <motion.section key={m.id} className="card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="row between" style={{ marginBottom: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>{m.name}</h2>
          <div className="small muted">
            {m.goal !== null ? tr('Goal {0}', metricValue(m.goal, m.unit, ws.currency)) : tr('No goal set')}{' '}{tr('· better when')}{' '}{m.direction}
          </div>
        </div>
        {canEdit && (
          <button className="btn btn-sm" onClick={onEdit}>{tr('Edit metric')}</button>
        )}
      </div>
      {points.data ? <Chart points={points.data} unit={m.unit} goal={m.goal} /> : <Skeleton rows={1} h={200} />}
      {canEdit && (
        <form className="row wrap" style={{ marginTop: 16 }} onSubmit={(e) => (e.preventDefault(), v.value !== '' && add.mutate())}>
          <input className="input" type="date" value={v.on_date} onChange={(e) => setV({ ...v, on_date: e.target.value })} style={{ width: 160 }} aria-label={tr('Date')} />
          <input className="input mono" type="number" step="any" placeholder={tr('Value')} value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} style={{ width: 160 }} aria-label={tr('Value')} />
          <button className="btn btn-primary" disabled={v.value === '' || add.isPending}>{tr('Add point')}</button>
          <span className="tiny faint">{tr('Same date overwrites.')}</span>
        </form>
      )}
      <ErrorLine error={add.error ?? del.error} />
      <div style={{ maxHeight: 220, overflow: 'auto', marginTop: 12 }}>
        <AnimatePresence initial={false}>
          {[...(points.data ?? [])].reverse().map((p) => (
            <motion.div key={p.id} layout exit={{ opacity: 0, height: 0 }} className="row small" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
              <span className="muted" style={{ width: 110 }}>
                {date(p.on_date)}
              </span>
              <span className="mono grow">{metricValue(p.value, m.unit, ws.currency)}</span>
              {canEdit && (
                <button className="btn btn-ghost btn-sm btn-icon" onClick={() => del.mutate(p.id)} aria-label={tr('Delete point')}>
                  <Trash size={13} />
                </button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </motion.section>
  );
}

export function Metrics() {
  const { canEdit, ws } = useWs();
  const list = useList<Metric>('metrics', { sort: 'name' });
  const sheet = useSheet(list.data?.items, { unit: 'count', direction: 'up' });
  const [sel, setSel] = useState<number | null>(null);
  const items = list.data?.items ?? [];
  const current = items.find((m) => m.id === sel) ?? items[0];
  return (
    <Page
      title={tr('Metrics')}
      sub={tr('Pick a few numbers that prove progress. Update them weekly.')}
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => sheet.create()}>
            <Plus size={14} weight="bold" />{' '}{tr('Metric')}</button>
        )
      }
    >
      {list.isLoading ? (
        <Skeleton rows={2} h={100} />
      ) : items.length ? (
        <div className="col gap-16">
          <div className="grid g4">
            {items.map((m, i) => {
              const delta = m.latest !== null && m.previous ? ((m.latest - m.previous) / Math.abs(m.previous)) * 100 : null;
              const good = delta !== null && (m.direction === 'up' ? delta >= 0 : delta <= 0);
              return (
                <motion.button
                  key={m.id}
                  {...stagger(i)}
                  className="card card-link col"
                  onClick={() => setSel(m.id)}
                  style={{ border: 0, textAlign: 'left', gap: 8, display: 'flex', boxShadow: current?.id === m.id ? '0 0 0 1.5px var(--accent), var(--shadow)' : undefined }}
                >
                  <span className="small muted truncate">{m.name}</span>
                  <div className="row between" style={{ alignItems: 'flex-end' }}>
                    <div>
                      <div className="stat-sm">{metricValue(m.latest, m.unit, ws.currency)}</div>
                      {delta !== null && <span className={`delta ${good ? 'up' : 'down'}`}>{`${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)}%`}</span>}
                    </div>
                    <Sparkline values={m.spark.map(([, v]) => v)} w={90} h={36} />
                  </div>
                  {m.goal !== null && m.latest !== null && <Progress value={(m.latest / m.goal) * 100} />}
                </motion.button>
              );
            })}
          </div>
          {current && <Detail m={current} onEdit={() => sheet.edit(current.id)} />}
        </div>
      ) : (
        <Empty icon={<ChartLineUp size={26} />} title={tr('What will you measure?')} text={tr('Revenue, active users, retention, conversion: start with one number you check every week.')} />
      )}
      <EntitySheet module="metrics" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={FIELDS} title={[tr('New metric'), tr('Metric')]} />
    </Page>
  );
}
