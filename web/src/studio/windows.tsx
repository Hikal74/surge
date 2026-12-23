import { tr } from '../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowClockwise, ArrowSquareOut, CalendarCheck, Check, Copy, PaperPlaneRight, Sparkle } from '@phosphor-icons/react';
import { api, qs } from '../lib/api';
import { useWs } from '../lib/session';
import { ago, compact } from '../lib/format';
import { ErrorLine, Sparkline, useToast } from '../ui';
import { EMPTY, steps, toContext, type Bundle, type Series, type TableData, type Win } from './model';

export type Conn = { id: number; provider: string; kind: 'data' | 'ai' | 'image' | 'message' | 'tool'; name: string; actions?: number | null; demo: boolean; status: string; last_sync_at: string | null; last_error: string | null; app_id: number | null };
export type Sources = { metrics: { id: number; name: string; unit: string }[]; kinds: { key: string; label: string }[]; connections: Conn[] };
type WinProps = { win: Win; input: Bundle; publish: (b: Bundle) => void; set: (p: Record<string, any>) => void; chain: () => { up: Win[]; down: Win[] }; space: string };

export const useSources = () => {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'studio', 'sources'], queryFn: () => api.get<Sources>(`${base}/data/sources`), staleTime: 15_000 });
};

const last = (s: Series) => s.points.at(-1)?.value ?? 0;
const change = (s: Series) => {
  const p = s.points;
  if (p.length < 14) return null;
  const a = p.slice(-7).reduce((t, x) => t + x.value, 0);
  const b = p.slice(-14, -7).reduce((t, x) => t + x.value, 0);
  return b ? (a - b) / Math.abs(b) : null;
};

function SeriesList({ series }: { series: Series[] }) {
  if (!series.length) return <p className="tiny faint">{tr('No numbers yet.')}</p>;
  return (
    <div className="s-series">
      {series.map((s) => {
        const ch = change(s);
        return (
          <div key={s.name} className="s-serie">
            <div className="col grow" style={{ minWidth: 0, gap: 1 }}>
              <span className="tiny muted truncate">{s.name}</span>
              <b className="mono">{s.unit === 'currency' ? compact(last(s)) : compact(last(s))}</b>
            </div>
            {ch != null && <span className={`tiny mono ${ch >= 0 ? 'up' : 'down'}`}>{`${ch >= 0 ? '+' : ''}${Math.round(ch * 100)}%`}</span>}
            <Sparkline values={s.points.slice(-45).map((p) => p.value)} w={90} h={28} />
          </div>
        );
      })}
    </div>
  );
}

function MiniTable({ t, max = 40 }: { t: TableData; max?: number }) {
  const cols = t.columns.slice(0, 5);
  return (
    <div className="s-table">
      <table>
        <thead>
          <tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {t.rows.slice(0, max).map((r, i) => (
            <tr key={i}>{cols.map((_, j) => <td key={j}>{r[j] == null ? '' : typeof r[j] === 'number' ? compact(r[j] as number) : String(r[j]).slice(0, 60)}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {t.rows.length > max && <p className="tiny faint" style={{ margin: '6px 0 0' }}>{tr('and')}{' '}{t.rows.length - max}{' '}{tr('more')}</p>}
    </div>
  );
}

function useSend(publish: (b: Bundle) => void, b: Bundle | null) {
  const key = JSON.stringify(b ? [b.series.map((s) => [s.name, s.points.length, s.points.at(-1)]), b.table?.rows.length, b.table?.rows[0], b.text, b.image] : null);
  useEffect(() => {
    if (b) publish(b);
  }, [key]);
}

function MetricsWin({ win, publish, set }: WinProps) {
  const { ws, base } = useWs();
  const src = useSources().data;
  const ids: number[] = win.props.metric_ids ?? [];
  const [pick, setPick] = useState(!ids.length);
  const q = useQuery({ queryKey: [ws.id, 'studio', 'series', ids.join(',')], queryFn: () => api.get<Series[]>(`${base}/data/series${qs({ ids: ids.join(','), days: 120 })}`), enabled: ids.length > 0 });
  useSend(publish, q.data ? { ...EMPTY, series: q.data } : null);
  if (pick || !ids.length)
    return (
      <div className="s-pick">
        <p className="tiny muted">{tr('Pick up to 8 metrics to send on.')}</p>
        {src?.metrics.map((m) => (
          <label key={m.id} className="s-check">
            <input type="checkbox" checked={ids.includes(m.id)} onChange={(e) => set({ metric_ids: e.target.checked ? [...ids, m.id].slice(0, 8) : ids.filter((x) => x !== m.id) })} /> {m.name}
          </label>
        ))}
        {!src?.metrics.length && <p className="tiny faint">{tr('No metrics yet. Connect a tool or add one in Metrics.')}</p>}
        {!!ids.length && (
          <button className="btn btn-sm" onClick={() => setPick(false)}>{tr('Done')}</button>
        )}
      </div>
    );
  return (
    <>
      <SeriesList series={q.data ?? []} />
      <button className="link-btn tiny" onClick={() => setPick(true)}>{tr('Change metrics')}</button>
    </>
  );
}

function ConnectionWin({ win, publish, set }: WinProps) {
  const { ws, base, canEdit } = useWs();
  const qc = useQueryClient();
  const src = useSources().data;
  const id: number | undefined = win.props.connection_id ?? undefined;
  const conn = src?.connections.find((c) => c.id === id);
  const q = useQuery({ queryKey: [ws.id, 'studio', 'conn', id], queryFn: () => api.get<{ series: Series[]; table: (TableData & { name: string }) | null }>(`${base}/connections/${id}/data`), enabled: !!id && !!conn });
  const sync = useMutation({
    mutationFn: () => api.post(`${base}/connections/${id}/sync`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: [ws.id] }),
  });
  useSend(publish, q.data ? { ...EMPTY, series: q.data.series, table: q.data.table } : null);
  const data = src?.connections.filter((c) => c.kind === 'data' || c.kind === 'message') ?? [];
  if (!conn)
    return (
      <div className="s-pick">
        <p className="tiny muted">{tr('Which tool should this window bring in?')}</p>
        {data.map((c) => (
          <button key={c.id} className="s-option" onClick={() => set({ connection_id: c.id })}>
            <ProviderDot p={c.provider} /> {c.name}
          </button>
        ))}
        <Link className="btn btn-sm" to={`/w/${ws.id}/connect`}>{tr('Connect a tool')}</Link>
      </div>
    );
  return (
    <>
      <div className="row between" style={{ marginBottom: 8 }}>
        <span className="tiny muted row gap-4">
          <span className={`dot ${conn.status === 'failed' ? 'bad' : 'good'}`} />
          {conn.status === 'failed' ? conn.last_error : conn.last_sync_at ? tr('Synced {0}', ago(conn.last_sync_at)) : tr('Not synced yet')}
          {conn.demo && <span className="badge plain tiny">{tr('sample')}</span>}
        </span>
        {canEdit && (
          <button className="btn btn-ghost btn-icon btn-sm" onClick={() => sync.mutate()} disabled={sync.isPending} aria-label={tr('Sync now')} title={tr('Sync now')}>
            <ArrowClockwise size={13} className={sync.isPending ? 'spin' : ''} />
          </button>
        )}
      </div>
      <SeriesList series={q.data?.series ?? []} />
      {q.data?.table && (
        <Link className="tiny link-btn" to={`/w/${ws.id}/apps/${conn.app_id}`} style={{ display: 'inline-block', marginTop: 8 }}>
          {q.data.table.rows.length}{' '}{tr('rows in')}{' '}{q.data.table.name} <ArrowSquareOut size={10} />
        </Link>
      )}
      <ErrorLine error={sync.error} />
    </>
  );
}

function ListWin({ win, publish, set }: WinProps) {
  const { ws, base } = useWs();
  const src = useSources().data;
  const kind: string | undefined = win.props.kind ?? undefined;
  const q = useQuery({
    queryKey: [ws.id, 'studio', 'table', kind],
    queryFn: () => api.get<TableData & { name: string; perDay: { on: string; value: number }[] }>(`${base}/data/table${qs({ kind })}`),
    enabled: !!kind,
  });
  useSend(publish, q.data ? { ...EMPTY, table: { name: q.data.name, columns: q.data.columns, rows: q.data.rows }, series: q.data.perDay.length ? [{ name: tr('{0} added', q.data.name), points: q.data.perDay }] : [] } : null);
  if (!kind)
    return (
      <div className="s-pick">
        <p className="tiny muted">{tr('Which records?')}</p>
        <select className="select" defaultValue="" onChange={(e) => set({ kind: e.target.value })} aria-label={tr('Kind of records')}>
          <option value="" disabled>{tr('Choose…')}</option>
          {src?.kinds.map((k) => (
            <option key={k.key} value={k.key}>
              {k.label}
            </option>
          ))}
        </select>
      </div>
    );
  return q.data ? <MiniTable t={q.data} max={25} /> : <p className="tiny faint">{tr('Loading…')}</p>;
}

const PALETTE = ['var(--hi)', 'var(--accent)', '#1f8a4c', '#a86708', '#4f7fb5', '#c2352e', '#26415e', '#9c4f86'];

function ChartWin({ win, input, publish, set }: WinProps) {
  useSend(publish, input);
  const norm = win.props.shared !== true;
  const series = input.series.filter((s) => s.points.length > 1).slice(0, 8);
  const days = useMemo(() => [...new Set(series.flatMap((s) => s.points.map((p) => p.on)))].sort().slice(-90), [series]);
  if (!series.length) return <p className="tiny faint">{tr('Wire numbers into this window to chart them.')}</p>;
  const W = 600;
  const H = 220;
  const x = (d: string) => (days.indexOf(d) / Math.max(1, days.length - 1)) * W;
  const lines = series.map((s, i) => {
    const pts = s.points.filter((p) => days.includes(p.on));
    const vals = pts.map((p) => p.value);
    const lo = norm ? Math.min(...vals) : Math.min(0, ...series.flatMap((z) => z.points.map((p) => p.value)));
    const hi = norm ? Math.max(...vals) : Math.max(...series.flatMap((z) => z.points.map((p) => p.value)));
    const y = (v: number) => H - ((v - lo) / Math.max(1e-9, hi - lo)) * (H - 10) - 5;
    return { s, color: PALETTE[i % PALETTE.length], d: pts.map((p, j) => `${j ? 'L' : 'M'}${x(p.on).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ') };
  });
  return (
    <div className="col" style={{ gap: 8, height: '100%' }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="s-chart" preserveAspectRatio="none">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} className="s-grid" />
        ))}
        {lines.map((l) => (
          <path key={l.s.name} d={l.d} stroke={l.color} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <div className="row wrap gap-8">
        {lines.map((l) => (
          <span key={l.s.name} className="tiny row gap-4">
            <i className="s-key" style={{ background: l.color }} /> {l.s.name}
          </span>
        ))}
        <label className="tiny row gap-4" style={{ marginLeft: 'auto' }}>
          <input type="checkbox" checked={!norm} onChange={(e) => set({ shared: e.target.checked })} />{' '}{tr('One shared scale')}</label>
      </div>
    </div>
  );
}

function TableWin({ win, input, publish, set }: WinProps) {
  const q: string = win.props.q ?? '';
  const t = input.table;
  const rows = t ? t.rows.filter((r) => !q || r.some((v) => String(v ?? '').toLowerCase().includes(q.toLowerCase()))) : [];
  useSend(publish, { ...input, table: t ? { ...t, rows } : null });
  if (!t) return <p className="tiny faint">{tr('Wire records or a connected tool into this window.')}</p>;
  return (
    <>
      <input className="input" placeholder={tr('Filter {0} rows', t.rows.length)} value={q} onChange={(e) => set({ q: e.target.value })} style={{ marginBottom: 8 }} aria-label={tr('Filter')} />
      <MiniTable t={{ ...t, rows }} />
    </>
  );
}

function AnalysisWin({ input, publish }: WinProps) {
  const { ws, base } = useWs();
  const ctx = toContext(input);
  const key = JSON.stringify(ctx).length + ':' + input.series.map((s) => s.name + s.points.length + (s.points.at(-1)?.value ?? '')).join('|') + (input.table?.rows.length ?? 0);
  const q = useQuery({ queryKey: [ws.id, 'studio', 'analysis', key], queryFn: () => api.post<{ text: string }>(`${base}/ai/ask`, { question: '', context: ctx }), enabled: input.series.length > 0 || !!input.table, staleTime: 60_000 });
  useSend(publish, q.data ? { ...EMPTY, series: input.series, text: q.data.text } : null);
  if (!input.series.length && !input.table) return <p className="tiny faint">{tr('Wire numbers or records in. Surge looks for trends, outliers and which numbers move first.')}</p>;
  if (!q.data) return <p className="tiny faint">{tr('Looking…')}</p>;
  return <Answer text={q.data.text} />;
}

function Answer({ text }: { text: string }) {
  return (
    <div className="s-answer">
      {text.split('\n').map((l, i) =>
        /^\s*-\s+/.test(l) ? (
          <div key={i} className="s-step">
            <Check size={11} /> {l.replace(/^\s*-\s+/, '')}
          </div>
        ) : l.startsWith('• ') ? (
          <div key={i} className="s-finding">
            {l.slice(2)}
          </div>
        ) : l.trim() ? (
          <p key={i}>{l}</p>
        ) : null,
      )}
    </div>
  );
}

function AiWin({ win, input, publish, set, chain: chainOf, space }: WinProps) {
  const { ws, base, canEdit } = useWs();
  const toast = useToast();
  const qc = useQueryClient();
  const src = useSources().data;
  const ais = src?.connections.filter((c) => c.kind === 'ai') ?? [];
  const cid: number | null = win.props.connection_id ?? null;
  const conn = ais.find((c) => c.id === cid);
  const log: { q: string; a: string; by: string }[] = (Array.isArray(win.props.log) ? win.props.log : []).flatMap((x: unknown) => {
    try {
      const v = JSON.parse(String(x));
      return v && typeof v.q === 'string' && typeof v.a === 'string' && typeof v.by === 'string' ? [v] : [];
    } catch {
      return [];
    }
  });
  const [q, setQ] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const ask = useMutation({
    mutationFn: (question: string) => api.post<{ by: string; text: string }>(`${base}/ai/ask`, { connection_id: cid, question, context: toContext(input) }),
    onSuccess: (r, question) => {
      set({ log: [...log, { q: question, a: r.text.slice(0, 3800), by: r.by }].slice(-6).map((x) => JSON.stringify(x)) });
      setQ('');
    },
  });
  const answer = log.at(-1)?.a ?? null;
  useSend(publish, { ...EMPTY, text: answer });
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [log.length]);
  const make = useMutation({
    mutationFn: async () => {
      for (const title of steps(answer)) await api.post(`${base}/tasks`, { title, notes: tr('From the {0} space', space) });
    },
    onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id] }), toast(tr('{0} tasks added to the roadmap', steps(answer).length))),
  });
  const schedule = useMutation({
    mutationFn: () => {
      const chain = chainOf();
      const metricIds = [...new Set(input.series.map((s) => s.id).filter((x): x is number => typeof x === 'number'))].slice(0, 8);
      const syncs = chain.up.filter((w) => w.kind === 'connection' && w.props.connection_id).map((w) => ({ type: 'sync', connection_id: w.props.connection_id }));
      const tg = chain.down.find((w) => w.kind === 'telegram' && w.props.connection_id);
      const question = log.at(-1)?.q || tr('What changed this week and what should we do?');
      return api.post(`${base}/automations`, {
        name: `${space}: ${question}`.slice(0, 80),
        trigger: { type: 'schedule', every: 'week', at: '09:00', weekday: 1 },
        steps: [
          ...syncs.slice(0, 5),
          { type: 'ask', connection_id: cid, question, metric_ids: metricIds, days: 30 },
          ...(chain.down.some((w) => w.kind === 'tasks') ? [{ type: 'tasks_from_answer', max: 5 }] : []),
          ...(tg ? [{ type: 'send_telegram', connection_id: tg.props.connection_id, text: tr('{{answer}}') }] : []),
        ],
      });
    },
    onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id] }), toast(tr('This chain now runs every Monday at 09:00. See Automations.'))),
  });
  const n = steps(answer).length;
  return (
    <div className="s-ai">
      <div className="row gap-8" style={{ marginBottom: 8 }}>
        <select className="select select-sm" value={cid ?? ''} onChange={(e) => set({ connection_id: e.target.value ? Number(e.target.value) : null })} aria-label={tr('Assistant')}>
          <option value="">{tr('Surge analysis (no AI key)')}</option>
          {ais.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {!ais.length && (
          <Link className="tiny link-btn" to={`/w/${ws.id}/connect`}>{tr('Connect Claude or ChatGPT')}</Link>
        )}
      </div>
      <div className="s-log">
        {!log.length && <p className="tiny faint">{tr('Ask about whatever is wired in:')}{' '}{input.series.length}{' '}{tr('series')}{input.table ? tr(', {0} rows', input.table.rows.length) : ''}{input.text ? tr(', text') : ''}.</p>}
        {log.map((m, i) => (
          <div key={i} className="s-turn">
            <div className="s-q">{m.q || tr('What does the data show?')}</div>
            <div className="tiny faint row gap-4" style={{ margin: '4px 0' }}>
              <Sparkle size={10} /> {m.by}
            </div>
            <Answer text={m.a} />
          </div>
        ))}
        {ask.isPending && <p className="tiny faint">{conn ? tr('{0} is thinking…', conn.name) : tr('Working it out…')}</p>}
        <div ref={end} />
      </div>
      <ErrorLine error={ask.error ?? make.error ?? schedule.error} />
      {answer && canEdit && (
        <div className="row wrap gap-4" style={{ margin: '6px 0' }}>
          {n > 0 && (
            <button className="btn btn-sm" onClick={() => make.mutate()} disabled={make.isPending || make.isSuccess}>
              <Check size={12} /> {make.isSuccess ? tr('Added') : tr('Make {0} task{1}', n, n === 1 ? '' : 's')}
            </button>
          )}
          <button className="btn btn-sm" onClick={() => schedule.mutate()} disabled={schedule.isPending || schedule.isSuccess}>
            <CalendarCheck size={12} /> {schedule.isSuccess ? tr('Scheduled') : tr('Run every Monday')}
          </button>
          <button className="btn btn-ghost btn-sm btn-icon" onClick={() => navigator.clipboard?.writeText(answer)} aria-label={tr('Copy answer')}>
            <Copy size={12} />
          </button>
        </div>
      )}
      <form
        className="row gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          ask.mutate(q.trim());
        }}
      >
        <input className="input grow" placeholder={tr('Ask about the wired data…')} value={q} onChange={(e) => setQ(e.target.value)} maxLength={2000} aria-label={tr('Question')} />
        <button className="btn btn-primary btn-icon" disabled={ask.isPending} aria-label={tr('Ask')}>
          <PaperPlaneRight size={14} />
        </button>
      </form>
    </div>
  );
}

function ImageWin({ win, input, publish, set }: WinProps) {
  const { base, canEdit } = useWs();
  const src = useSources().data;
  const hf = src?.connections.filter((c) => c.kind === 'image') ?? [];
  const cid: number | null = win.props.connection_id ?? null;
  const prompt: string = win.props.prompt ?? '';
  const media: number | null = win.props.media_id ?? null;
  const url = media ? `/api${base}/media/${media}` : null;
  const make = useMutation({
    mutationFn: (p: string) => api.post<{ id: number; by: string }>(`${base}/ai/image`, { connection_id: cid, prompt: p }),
    onSuccess: (r) => set({ media_id: r.id, by: r.by }),
  });
  useSend(publish, { ...EMPTY, image: url, text: prompt || null });
  const wired = input.text?.split('\n').find((l) => l.trim().length > 8)?.replace(/^\s*[-•]\s*/, '').slice(0, 300);
  return (
    <div className="col" style={{ gap: 8, height: '100%' }}>
      <select className="select select-sm" value={cid ?? ''} onChange={(e) => set({ connection_id: e.target.value ? Number(e.target.value) : null })} aria-label={tr('Image maker')}>
        <option value="">{tr('Preview (no key)')}</option>
        {hf.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <textarea className="input" rows={2} placeholder={tr('What should the image show?')} value={prompt} onChange={(e) => set({ prompt: e.target.value })} maxLength={1000} aria-label={tr('Prompt')} />
      <div className="row gap-4">
        {wired && (
          <button className="btn btn-ghost btn-sm" onClick={() => set({ prompt: wired })}>{tr('Use wired text')}</button>
        )}
        {canEdit && (
          <button className="btn btn-sm btn-primary" style={{ marginLeft: 'auto' }} onClick={() => make.mutate(prompt)} disabled={!prompt.trim() || make.isPending}>
            {make.isPending ? tr('Making…') : tr('Make image')}
          </button>
        )}
      </div>
      <ErrorLine error={make.error} />
      {url && (
        <a href={url} target="_blank" rel="noreferrer" className="s-image">
          <img src={url} alt={prompt} />
        </a>
      )}
      {url && <span className="tiny faint">{tr('by')}{' '}{win.props.by ?? tr('Preview')}</span>}
    </div>
  );
}

function TasksWin({ input, set, win, space }: WinProps) {
  const { ws, base, canEdit } = useWs();
  const qc = useQueryClient();
  const list = steps(input.text);
  const done: string[] = Array.isArray(win.props.done) ? win.props.done : [];
  const [off, setOff] = useState<Set<string>>(new Set());
  const make = useMutation({
    mutationFn: async () => {
      const todo = list.filter((t) => !off.has(t) && !done.includes(t));
      for (const title of todo) await api.post(`${base}/tasks`, { title, notes: tr('From the {0} space', space) });
      return todo;
    },
    onSuccess: (todo) => (set({ done: [...done, ...todo].slice(-12) }), qc.invalidateQueries({ queryKey: [ws.id] })),
  });
  if (!list.length) return <p className="tiny faint">{tr('Wire an assistant or analysis in. Its next steps show up here.')}</p>;
  const left = list.filter((t) => !off.has(t) && !done.includes(t)).length;
  return (
    <>
      <div className="col" style={{ gap: 4 }}>
        {list.map((t) => (
          <label key={t} className={`s-check${done.includes(t) ? ' done' : ''}`}>
            <input type="checkbox" disabled={done.includes(t)} checked={done.includes(t) || !off.has(t)} onChange={() => setOff((s) => (s.has(t) ? new Set([...s].filter((x) => x !== t)) : new Set([...s, t])))} /> {t}
          </label>
        ))}
      </div>
      {canEdit && (
        <button className="btn btn-sm btn-primary" style={{ marginTop: 10 }} onClick={() => make.mutate()} disabled={!left || make.isPending}>
          {left ? tr('Add {0} to the roadmap', left) : tr('All added')}
        </button>
      )}
      <ErrorLine error={make.error} />
    </>
  );
}

function TelegramWin({ win, input, set }: WinProps) {
  const { base, canEdit, ws } = useWs();
  const src = useSources().data;
  const tgs = src?.connections.filter((c) => c.provider === 'telegram') ?? [];
  const cid: number | null = win.props.connection_id ?? tgs[0]?.id ?? null;
  const text = input.text?.slice(0, 4000) ?? '';
  const send = useMutation({ mutationFn: () => api.post<{ note: string }>(`${base}/connections/${cid}/send`, { text }) });
  if (!tgs.length)
    return (
      <p className="tiny faint">{tr('Connect a Telegram bot first.')}{' '}<Link to={`/w/${ws.id}/connect`}>{tr('Connect')}</Link>
      </p>
    );
  return (
    <div className="col" style={{ gap: 8 }}>
      <select className="select select-sm" value={cid ?? ''} onChange={(e) => set({ connection_id: Number(e.target.value) })} aria-label={tr('Bot')}>
        {tgs.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <div className="s-preview">{text || <span className="faint">{tr('Wire text in to send it.')}</span>}</div>
      {canEdit && (
        <button className="btn btn-sm btn-primary" disabled={!text || send.isPending} onClick={() => send.mutate()}>
          <PaperPlaneRight size={12} /> {send.isSuccess ? send.data.note : tr('Send')}
        </button>
      )}
      <ErrorLine error={send.error} />
    </div>
  );
}

function NoteWin({ win, publish, set }: WinProps) {
  const text: string = win.props.text ?? '';
  useSend(publish, { ...EMPTY, text: text || null });
  return <textarea className="input s-note" value={text} onChange={(e) => set({ text: e.target.value })} placeholder={tr('Write a prompt, a plan, anything. It flows into whatever you wire it to.')} maxLength={4000} aria-label={tr('Note')} />;
}

type ToolField = { type: 'string' | 'number' | 'boolean' | 'json'; description: string | null; required: boolean; options: string[] | null };
type ToolDef = { name: string; title: string | null; description: string | null; input: Record<string, ToolField> };
type ToolOut = { text: string; table: { columns: string[]; rows: (string | number | null)[][] } | null; isError: boolean };

const parseArgs = (s: unknown): Record<string, string> => {
  try {
    const v = JSON.parse(String(s ?? '{}'));
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Record<string, string> : {};
  } catch {
    return {};
  }
};

function ToolWin({ win, input, publish, set }: WinProps) {
  const { ws, base, canEdit } = useWs();
  const src = useSources().data;
  const apps = src?.connections.filter((c) => c.kind === 'tool') ?? [];
  const cid: number | null = win.props.connection_id ?? null;
  const conn = apps.find((c) => c.id === cid);
  const toolName: string = win.props.tool ?? '';
  const args = parseArgs(win.props.args);
  const auto = win.props.auto === true;
  const tools = useQuery({ queryKey: [ws.id, 'studio', 'tools', cid], queryFn: () => api.get<ToolDef[]>(`${base}/connections/${cid}/tools`), enabled: !!conn && canEdit, staleTime: 5 * 60_000, retry: false });
  const tool = tools.data?.find((t) => t.name === toolName);
  const [out, setOut] = useState<ToolOut | null>(win.props.last ? { text: String(win.props.last), table: null, isError: false } : null);
  const wired = input.text ?? (input.table ? JSON.stringify(input.table.rows.slice(0, 50)) : input.series.length ? input.series.map((s) => `${s.name}: ${s.points.at(-1)?.value ?? ''}`).join('\n') : '');
  const fill = (v: string) => v.split('{{input}}').join(wired);
  const run = useMutation({
    mutationFn: () => {
      const a: Record<string, unknown> = {};
      for (const [k, f] of Object.entries(tool?.input ?? {})) {
        const raw = args[k];
        if (raw == null || raw === '') continue;
        const v = fill(raw);
        if (f.type === 'number') a[k] = Number(v);
        else if (f.type === 'boolean') a[k] = v === 'true';
        else if (f.type === 'json') {
          try {
            a[k] = JSON.parse(v);
          } catch {
            a[k] = v;
          }
        } else a[k] = v;
      }
      return api.post<ToolOut>(`${base}/connections/${cid}/call`, { tool: toolName, arguments: a });
    },
    onSuccess: (r) => {
      setOut(r);
      set({ last: r.text.slice(0, 3900) });
    },
  });
  useSend(publish, out ? { ...EMPTY, text: out.text || null, table: out.table ? { name: toolName, ...out.table } : null } : null);
  const runRef = useRef(run.mutate);
  runRef.current = run.mutate;
  useEffect(() => {
    if (!auto || !wired || !tool) return;
    const t = setTimeout(() => runRef.current(), 1500);
    return () => clearTimeout(t);
  }, [auto, wired, tool?.name]);

  if (!apps.length)
    return (
      <p className="tiny faint">{tr('Connect an app first: any MCP server, a program on this Mac or your Shortcuts.')}{' '}<Link to={`/w/${ws.id}/connect`}>{tr('Connect')}</Link>
      </p>
    );
  return (
    <div className="col" style={{ gap: 8, height: '100%' }}>
      <div className="row gap-4">
        <select className="select select-sm grow" value={cid ?? ''} onChange={(e) => set({ connection_id: e.target.value ? Number(e.target.value) : null, tool: '', args: '{}' })} aria-label={tr('App')}>
          <option value="">{tr('Choose an app…')}</option>
          {apps.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {conn && (
          <select className="select select-sm grow" value={toolName} onChange={(e) => set({ tool: e.target.value, args: '{}' })} aria-label={tr('Action')}>
            <option value="">{tools.isLoading ? tr('Loading…') : tr('Choose an action…')}</option>
            {tools.data?.map((t) => (
              <option key={t.name} value={t.name}>
                {t.title ?? t.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <ErrorLine error={tools.error} />
      {tool && (
        <>
          {tool.description && <p className="tiny muted" style={{ margin: 0 }}>{tool.description}</p>}
          {Object.entries(tool.input).map(([k, f]) => (
            <label key={k} className="col" style={{ gap: 2 }}>
              <span className="tiny muted">
                {k}
                {f.required ? ' *' : ''}
                {f.description ? ` · ${f.description}` : ''}
              </span>
              {f.options ? (
                <select className="select select-sm" value={args[k] ?? ''} onChange={(e) => set({ args: JSON.stringify({ ...args, [k]: e.target.value }) })}>
                  <option value="" />
                  {f.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : f.type === 'boolean' ? (
                <select className="select select-sm" value={args[k] ?? ''} onChange={(e) => set({ args: JSON.stringify({ ...args, [k]: e.target.value }) })}>
                  <option value="" />
                  <option value="true">{tr('Yes')}</option>
                  <option value="false">{tr('No')}</option>
                </select>
              ) : (
                <input className="input" style={{ height: 30 }} value={args[k] ?? ''} placeholder={f.type === 'json' ? tr('JSON') : f.type === 'number' ? '0' : tr('Text, or {{input}} for wired data')} onChange={(e) => set({ args: JSON.stringify({ ...args, [k]: e.target.value }).slice(0, 3900) })} />
              )}
            </label>
          ))}
          <div className="row gap-8">
            {canEdit && (
              <button className="btn btn-primary btn-sm" onClick={() => run.mutate()} disabled={run.isPending}>
                {run.isPending ? tr('Running…') : tr('Run')}
              </button>
            )}
            {Object.values(tool.input).some((f) => f.type === 'string') && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  const k = Object.entries(tool.input).find(([, f]) => f.type === 'string' && !f.options)?.[0];
                  if (k) set({ args: JSON.stringify({ ...args, [k]: '{{input}}' }) });
                }}
              >{tr('Use wired data')}</button>
            )}
            <label className="tiny row gap-4" style={{ marginLeft: 'auto' }} title={tr('Runs again by itself when the wired data changes')}>
              <input type="checkbox" checked={auto} onChange={(e) => set({ auto: e.target.checked })} disabled={!canEdit} />{' '}{tr('Run on new data')}</label>
          </div>
        </>
      )}
      <ErrorLine error={run.error} />
      {out && (
        <div className="s-preview grow" style={{ maxHeight: 'none', overflow: 'auto' }}>
          {out.isError && <b className="down">{tr('The app reported a problem.')}{' '}</b>}
          {out.table ? <MiniTable t={out.table} max={30} /> : out.text || <span className="faint">{tr('Done, nothing came back.')}</span>}
        </div>
      )}
    </div>
  );
}

const PAGES = ['home', 'ideas', 'roadmap', 'metrics', 'finance', 'investors', 'discovery', 'calendar', 'graph', 'insights', 'automations', 'team', 'apps', 'docs'];

function PageWin({ win, set }: WinProps) {
  const { ws } = useWs();
  const path: string = PAGES.includes(win.props.path) ? win.props.path : 'home';
  return (
    <div className="col" style={{ height: '100%', gap: 6 }}>
      <select className="select select-sm" value={path} onChange={(e) => set({ path: e.target.value })} aria-label={tr('Page')}>
        {PAGES.map((p) => (
          <option key={p} value={p}>
            {p[0].toUpperCase() + p.slice(1)}
          </option>
        ))}
      </select>
      <iframe title={path} className="s-frame" src={`/w/${ws.id}/${path === 'home' ? '' : path}`} loading="lazy" />
    </div>
  );
}

const DOTS: Record<string, string> = { mcp: '#007aff', mcp_local: '#1d1d1f', shortcuts: '#af52de', stripe: '#635bff', github: '#24292f', sheets: '#1f8a4c', telegram: '#2aa3dd', api: '#9c4f86', claude: '#d97757', chatgpt: '#10a37f', higgsfield: '#c2352e' };
export const ProviderDot = ({ p }: { p: string }) => <span className="p-dot" style={{ background: DOTS[p] ?? 'var(--hi)' }} />;

export const BODY = { metrics: MetricsWin, connection: ConnectionWin, list: ListWin, chart: ChartWin, table: TableWin, analysis: AnalysisWin, ai: AiWin, image: ImageWin, tasks: TasksWin, telegram: TelegramWin, note: NoteWin, page: PageWin, tool: ToolWin };
