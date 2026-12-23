import { locale, tr } from '../lib/i18n';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { AppIcon, type Color } from '../lib/apps';
import { Counter, Page, Skeleton, stagger } from '../ui';

type Insights = {
  days: { day: string; n: number; auto: number }[];
  areas: { area: string; n: number }[];
  people: { name: string; n: number }[];
  sources: { source: string; n: number }[];
  runs: { total: number; ok: number; failed: number };
  apps: { id: number; name: string; icon: string; color: Color; records: number; week: number | null }[];
  totals: { links: number; comments: number; records: number; events: number; automations: number };
};

const AREA: Record<string, string> = {
  idea: tr('Ideas'),
  task: tr('Tasks'),
  contact: tr('People'),
  interview: tr('Interviews'),
  hypothesis: tr('Hypotheses'),
  experiment: tr('Experiments'),
  milestone: tr('Milestones'),
  event: tr('Calendar'),
  metric: tr('Metrics'),
  transaction: tr('Finance'),
  investor: tr('Investors'),
  doc: tr('Docs'),
  canvas: tr('Canvas'),
  record: tr('App records'),
  app: tr('Apps'),
  automation: tr('Automations'),
  channel: tr('Channels'),
  workspace: tr('Workspace'),
  member: tr('Team'),
  invite: tr('Invites'),
  key: tr('Keys'),
};
const SOURCE: Record<string, string> = { user: tr('People'), automation: tr('Automations'), key: tr('Connected tools') };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function Heatmap({ days }: { days: Insights['days'] }) {
  const map = new Map(days.map((d) => [d.day, d]));
  const max = Math.max(1, ...days.map((d) => d.n));
  const end = new Date();
  const start = new Date(end);
  start.setDate(end.getDate() - 83);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const cells: { day: string; n: number }[] = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = iso(d);
    cells.push({ day: k, n: map.get(k)?.n ?? 0 });
  }
  return (
    <div className="heat" role="img" aria-label={tr('Changes per day over the last twelve weeks')}>
      {cells.map((c) => (
        <span key={c.day} title={`${c.day}: ${c.n} ${c.n === 1 ? 'change' : 'changes'}`} className="heat-cell" data-l={c.n === 0 ? 0 : Math.min(4, Math.ceil((c.n / max) * 4))} />
      ))}
    </div>
  );
}

function BarList({ rows }: { rows: { label: string; n: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <p className="small faint">{tr('Nothing in the last 30 days.')}</p>;
  return (
    <div className="col gap-8">
      {rows.map((r, i) => (
        <div key={r.label} className="bar-row">
          <span className="small truncate">{r.label}</span>
          <span className="bar-track">
            <motion.span className="bar-fill" initial={{ width: 0 }} animate={{ width: `${(r.n / max) * 100}%`, transition: { delay: i * 0.04, duration: 0.5 } }} />
          </span>
          <span className="mono tiny">{r.n}</span>
        </div>
      ))}
    </div>
  );
}

export function Insights() {
  const { ws, base } = useWs();
  const q = useQuery({ queryKey: [ws.id, 'insights'], queryFn: () => api.get<Insights>(`${base}/insights`) });
  if (q.isLoading || !q.data) return <Skeleton rows={6} h={70} />;
  const d = q.data;
  const month = d.days.filter((x) => x.day >= iso(new Date(Date.now() - 30 * 86_400_000))).reduce((s, x) => s + x.n, 0);
  return (
    <Page wide title={tr('Insights')} sub={tr('What your team actually did, taken from the record of every change.')}>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        {(
          [
            [tr('Changes in 30 days'), month],
            [tr('Records in your apps'), d.totals.records],
            [tr('Links between things'), d.totals.links],
            [tr('Automations on'), d.totals.automations],
          ] as [string, number][]
        ).map(([k, v], i) => (
          <motion.div key={k} className="card" {...stagger(i)}>
            <div className="small muted">{k}</div>
            <div className="stat-sm" style={{ marginTop: 6 }}>
              <Counter value={v} />
            </div>
          </motion.div>
        ))}
      </div>
      <motion.div className="card" style={{ marginBottom: 16 }} {...stagger(4)}>
        <div className="row between" style={{ marginBottom: 12 }}>
          <b>{tr('Twelve weeks of work')}</b>
          <span className="tiny faint">{d.totals.events.toLocaleString(locale)}{' '}{tr('changes recorded since the start')}</span>
        </div>
        <Heatmap days={d.days} />
      </motion.div>
      <div className="grid g3">
        <motion.div className="card" {...stagger(5)}>
          <b className="block-title">{tr('Where the work went')}</b>
          <BarList rows={d.areas.map((a) => ({ label: AREA[a.area] ?? a.area, n: a.n }))} />
        </motion.div>
        <motion.div className="card" {...stagger(6)}>
          <b className="block-title">{tr('Who did it')}</b>
          <BarList rows={[...d.people.map((p) => ({ label: p.name, n: p.n })), ...d.sources.filter((s) => s.source !== 'user').map((s) => ({ label: SOURCE[s.source] ?? s.source, n: s.n }))]} />
        </motion.div>
        <motion.div className="card" {...stagger(7)}>
          <b className="block-title">{tr('Automations, last 30 days')}</b>
          <div className="row" style={{ gap: 18, margin: '6px 0 14px' }}>
            <div>
              <div className="stat-sm">{d.runs.total}</div>
              <div className="tiny faint">{tr('runs')}</div>
            </div>
            <div>
              <div className="stat-sm up">{d.runs.ok}</div>
              <div className="tiny faint">{tr('worked')}</div>
            </div>
            <div>
              <div className={`stat-sm${d.runs.failed ? ' down' : ''}`}>{d.runs.failed}</div>
              <div className="tiny faint">{tr('failed')}</div>
            </div>
          </div>
          <Link className="btn btn-sm" to={`/w/${ws.id}/automations`}>{tr('Open automations')}</Link>
        </motion.div>
      </div>
      {!!d.apps.length && (
        <motion.div className="card" style={{ marginTop: 16 }} {...stagger(8)}>
          <b className="block-title">{tr('Your apps')}</b>
          <div className="grid g3">
            {d.apps.map((a) => (
              <Link key={a.id} to={`/w/${ws.id}/apps/${a.id}`} className="app-card insight-app">
                <AppIcon icon={a.icon} color={a.color} box={34} size={18} />
                <span className="col grow" style={{ gap: 1 }}>
                  <b className="small">{a.name}</b>
                  <span className="tiny faint">
                    {a.records}{' '}{tr('records ·')}{' '}{a.week ?? 0}{' '}{tr('new this week')}</span>
                </span>
              </Link>
            ))}
          </div>
        </motion.div>
      )}
    </Page>
  );
}
