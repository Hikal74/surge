import type { DB } from './db';

type Builtin = { key: string; label: string; plural: string; table: string; title: string; path: string; icon: string };

export const BUILTIN: Builtin[] = [
  { key: 'idea', label: 'Idea', plural: 'Ideas', table: 'ideas', title: 'x.title', path: 'ideas', icon: 'lightbulb' },
  { key: 'contact', label: 'Person', plural: 'People', table: 'contacts', title: 'x.name', path: 'discovery?tab=people', icon: 'user' },
  { key: 'hypothesis', label: 'Hypothesis', plural: 'Hypotheses', table: 'hypotheses', title: 'x.statement', path: 'discovery?tab=hypotheses', icon: 'flask' },
  {
    key: 'interview',
    label: 'Interview',
    plural: 'Interviews',
    table: 'interviews',
    title: "COALESCE((SELECT c.name FROM contacts c WHERE c.id = x.contact_id), 'Interview') || ' · ' || x.held_on",
    path: 'discovery',
    icon: 'chats',
  },
  { key: 'experiment', label: 'Experiment', plural: 'Experiments', table: 'experiments', title: 'x.title', path: 'experiments', icon: 'test-tube' },
  { key: 'milestone', label: 'Milestone', plural: 'Milestones', table: 'milestones', title: 'x.title', path: 'roadmap', icon: 'flag' },
  { key: 'task', label: 'Task', plural: 'Tasks', table: 'tasks', title: 'x.title', path: 'roadmap', icon: 'check-square' },
  { key: 'event', label: 'Event', plural: 'Events', table: 'events', title: 'x.title', path: 'calendar', icon: 'calendar' },
  { key: 'metric', label: 'Metric', plural: 'Metrics', table: 'metrics', title: 'x.name', path: 'metrics', icon: 'chart-line' },
  { key: 'transaction', label: 'Transaction', plural: 'Transactions', table: 'transactions', title: "x.kind || ' ' || x.amount || ' · ' || x.on_date", path: 'finance', icon: 'coins' },
  { key: 'investor', label: 'Investor', plural: 'Investors', table: 'investors', title: 'x.name', path: 'investors', icon: 'handshake' },
  { key: 'doc', label: 'Doc', plural: 'Docs', table: 'docs', title: 'x.title', path: 'docs', icon: 'file-text' },
  { key: 'canvas', label: 'Canvas', plural: 'Canvases', table: 'canvases', title: 'x.title', path: 'canvas', icon: 'squares' },
];

const byKey = new Map(BUILTIN.map((b) => [b.key, b]));

export type Resolved = { ref: string; kind: string; label: string; title: string; path: string; icon: string };

const parse = (ref: string) => {
  const m = /^([a-z]+):(\d+)$/.exec(ref);
  return m ? { key: m[1], id: Number(m[2]) } : null;
};

export function resolve(db: DB, ws: number, ref: string): Resolved | null {
  const p = parse(ref);
  if (!p) return null;
  if (p.key === 'record') {
    const r = db
      .prepare(
        `SELECT r.id, r.data, t.id AS tid, t.name AS tname, t.title_field, a.id AS aid, a.icon FROM app_records r
         JOIN app_types t ON t.id = r.type_id JOIN apps a ON a.id = t.app_id WHERE r.id = ? AND r.workspace_id = ?`,
      )
      .get(p.id, ws) as any;
    if (!r) return null;
    const data = JSON.parse(r.data);
    const title = (r.title_field && data[r.title_field] != null ? String(data[r.title_field]) : '') || `${r.tname} #${r.id}`;
    return { ref, kind: `record:${r.tid}`, label: r.tname, title, path: `apps/${r.aid}?type=${r.tid}&open=${r.id}`, icon: r.icon };
  }
  const b = byKey.get(p.key);
  if (!b) return null;
  const row = db.prepare(`SELECT ${b.title} AS title FROM ${b.table} x WHERE x.id = ? AND x.workspace_id = ?`).get(p.id, ws) as { title: string } | undefined;
  if (!row) return null;
  const sep = b.path.includes('?') ? '&' : '?';
  return { ref, kind: b.key, label: b.label, title: String(row.title ?? ''), path: `${b.path}${sep}open=${p.id}`, icon: b.icon };
}

export function exists(db: DB, ws: number, ref: string) {
  return resolve(db, ws, ref) !== null;
}

export function kinds(db: DB, ws: number) {
  const custom = db
    .prepare('SELECT t.id, t.name, a.name AS app, a.icon FROM app_types t JOIN apps a ON a.id = t.app_id WHERE t.workspace_id = ? ORDER BY a.position, a.id, t.position, t.id')
    .all(ws) as { id: number; name: string; app: string; icon: string }[];
  return [
    ...BUILTIN.map((b) => ({ key: b.key, label: b.label, plural: b.plural, icon: b.icon, app: undefined as string | undefined, builtin: true })),
    ...custom.map((t) => ({ key: `record:${t.id}`, label: t.name, plural: t.name, icon: t.icon, app: t.app, builtin: false })),
  ];
}

export function find(db: DB, ws: number, kind: string, q: string, limit = 20) {
  const pattern = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  if (kind.startsWith('record:')) {
    const tid = Number(kind.slice(7));
    const t = db.prepare('SELECT title_field FROM app_types WHERE id = ? AND workspace_id = ?').get(tid, ws) as { title_field: string | null } | undefined;
    if (!t) return [];
    const ids = db
      .prepare(
        `SELECT id FROM app_records WHERE workspace_id = ? AND type_id = ? ${q ? `AND ${t.title_field ? 'json_extract(data, ?)' : 'data'} LIKE ? ESCAPE '\\'` : ''} ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(...[ws, tid, ...(q ? (t.title_field ? [`$.${t.title_field}`, pattern] : [pattern]) : []), limit]) as { id: number }[];
    return ids.map((r) => resolve(db, ws, `record:${r.id}`)!).filter(Boolean);
  }
  const b = byKey.get(kind);
  if (!b) return [];
  const ids = db
    .prepare(`SELECT x.id FROM ${b.table} x WHERE x.workspace_id = ? ${q ? `AND (${b.title}) LIKE ? ESCAPE '\\'` : ''} ORDER BY x.id DESC LIMIT ?`)
    .all(...[ws, ...(q ? [pattern] : []), limit]) as { id: number }[];
  return ids.map((r) => resolve(db, ws, `${kind}:${r.id}`)!).filter(Boolean);
}
