import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { record, type Actor } from '../access';
import { bearer } from '../keys';
import { limiter } from '../limit';
import { find, kinds, resolve } from '../registry';
import { neighbours, resolveMany } from '../graph';
import { validate, type Field } from '../fields';
import { fieldsOf } from '../automations';
import { bus } from '../bus';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const ref = z.string().regex(/^[a-z]+:\d{1,12}$/, 'Use a reference like task:12');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

type Ctx = { db: DB; ws: number; user: number; role: 'owner' | 'editor' | 'viewer'; scope: 'read' | 'write' | 'push' };
type Tool = { name: string; title: string; description: string; need: 'read' | 'write' | 'push'; input: z.ZodType; schema: object; run: (c: Ctx, a: any) => unknown };

const obj = (props: Record<string, object>, required: string[] = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = (description: string, extra: object = {}) => ({ type: 'string', description, ...extra });

const actor = (c: Ctx): Actor => ({ ws: c.ws, user: c.user, source: 'key' });

const rowOf = (c: Ctx, r: string) => {
  const x = resolve(c.db, c.ws, r);
  if (!x) throw new Error(`Nothing called ${r} in this workspace`);
  const [kind, raw] = r.split(':');
  const id = Number(raw);
  let fields: Record<string, unknown> = {};
  if (kind === 'record') {
    const row = c.db.prepare('SELECT r.data, t.fields FROM app_records r JOIN app_types t ON t.id = r.type_id WHERE r.id = ? AND r.workspace_id = ?').get(id, c.ws) as { data: string; fields: string };
    const defs = JSON.parse(row.fields) as Field[];
    const data = JSON.parse(row.data);
    fields = Object.fromEntries(defs.map((f) => [f.name, data[f.key] ?? null]));
  } else {
    const defs = fieldsOf(c.db, c.ws, kind);
    const table = { idea: 'ideas', task: 'tasks', contact: 'contacts', hypothesis: 'hypotheses', interview: 'interviews', experiment: 'experiments', milestone: 'milestones', event: 'events', investor: 'investors', transaction: 'transactions', doc: 'docs', metric: 'metrics', canvas: 'canvases' }[kind]!;
    const row = c.db.prepare(`SELECT * FROM ${table} WHERE id = ? AND workspace_id = ?`).get(id, c.ws) as Record<string, unknown>;
    fields = Object.fromEntries(defs.map((f) => [f.key, row[f.key] ?? null]));
    if (kind === 'doc') fields.body = String(row.body ?? '').slice(0, 20_000);
  }
  return { ...x, fields };
};

const TOOLS: Tool[] = [
  {
    name: 'overview',
    title: 'Workspace overview',
    description: 'What is in this Surge workspace: counts, latest metric values, connected tools and the most recent changes.',
    need: 'read',
    input: z.object({}),
    schema: obj({}),
    run: (c) => {
      const w = c.db.prepare('SELECT name, tagline, stage, currency FROM workspaces WHERE id = ?').get(c.ws);
      const count = (t: string) => (c.db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE workspace_id = ?`).get(c.ws) as { n: number }).n;
      return {
        workspace: w,
        counts: { ideas: count('ideas'), tasks: count('tasks'), contacts: count('contacts'), experiments: count('experiments'), app_records: count('app_records'), links: count('links') },
        open_tasks: (c.db.prepare("SELECT COUNT(*) n FROM tasks WHERE workspace_id = ? AND status != 'done'").get(c.ws) as { n: number }).n,
        metrics: c.db
          .prepare('SELECT m.name, m.unit, (SELECT value FROM metric_points p WHERE p.metric_id = m.id ORDER BY on_date DESC LIMIT 1) AS latest, (SELECT on_date FROM metric_points p WHERE p.metric_id = m.id ORDER BY on_date DESC LIMIT 1) AS on_date FROM metrics m WHERE m.workspace_id = ? ORDER BY m.name LIMIT 50')
          .all(c.ws),
        connected: c.db.prepare('SELECT name, provider, status, last_sync_at FROM connections WHERE workspace_id = ?').all(c.ws),
        recent: c.db.prepare('SELECT summary, source, created_at FROM activity WHERE workspace_id = ? ORDER BY id DESC LIMIT 15').all(c.ws),
      };
    },
  },
  {
    name: 'search',
    title: 'Search everything',
    description: 'Find records of any kind (ideas, tasks, people, investors, docs and records in custom apps) by words in their title. Returns references like task:12.',
    need: 'read',
    input: z.object({ query: z.string().trim().min(1).max(100) }),
    schema: obj({ query: str('Words to look for') }, ['query']),
    run: (c, a) => kinds(c.db, c.ws).flatMap((k) => find(c.db, c.ws, k.key, a.query, 5)).slice(0, 40),
  },
  {
    name: 'get_record',
    title: 'Read a record',
    description: 'Read one record with all of its fields and everything it is connected to.',
    need: 'read',
    input: z.object({ ref }),
    schema: obj({ ref: str('Reference such as task:12 or record:7') }, ['ref']),
    run: (c, a) => {
      const r = rowOf(c, a.ref);
      const links = neighbours(c.db, c.ws, a.ref);
      const names = resolveMany(c.db, c.ws, links.map((l) => l.other));
      return { ...r, connections: links.filter((l) => names.has(l.other)).map((l) => ({ ref: l.other, title: names.get(l.other)!.title, kind: names.get(l.other)!.label, label: l.label })) };
    },
  },
  {
    name: 'list_records',
    title: 'List records of one kind',
    description: 'List the newest records of one kind. Use list_kinds to see which kinds exist, including tables in custom apps (record:TYPE_ID).',
    need: 'read',
    input: z.object({ kind: z.string().regex(/^[a-z]+(:\d{1,9})?$/), limit: z.number().int().min(1).max(100).default(30) }),
    schema: obj({ kind: str('Kind key such as task, idea or record:3'), limit: { type: 'integer', minimum: 1, maximum: 100 } }, ['kind']),
    run: (c, a) => {
      if (!kinds(c.db, c.ws).some((k) => k.key === a.kind)) throw new Error('That kind does not exist here');
      return find(c.db, c.ws, a.kind, '', a.limit).map((x) => rowOf(c, x.ref));
    },
  },
  {
    name: 'list_kinds',
    title: 'List kinds and apps',
    description: 'All kinds of records in this workspace, including the tables of custom apps and their fields.',
    need: 'read',
    input: z.object({}),
    schema: obj({}),
    run: (c) => kinds(c.db, c.ws).map((k) => ({ key: k.key, name: k.app ? `${k.app} · ${k.plural}` : k.plural, fields: fieldsOf(c.db, c.ws, k.key).map((f) => ({ key: f.key, name: f.name, type: f.type })) })),
  },
  {
    name: 'get_metrics',
    title: 'Read metrics',
    description: 'Daily values of metrics, including the ones synced from connected tools such as Stripe or GitHub.',
    need: 'read',
    input: z.object({ names: z.array(z.string().max(80)).max(12).optional(), days: z.number().int().min(1).max(365).default(60) }),
    schema: obj({ names: { type: 'array', items: { type: 'string' }, description: 'Metric names. Leave out for all.' }, days: { type: 'integer', minimum: 1, maximum: 365 } }),
    run: (c, a) => {
      const ms = c.db.prepare('SELECT id, name, unit FROM metrics WHERE workspace_id = ? ORDER BY name LIMIT 40').all(c.ws) as { id: number; name: string; unit: string }[];
      const want = a.names ? ms.filter((m) => a.names.some((n: string) => n.toLowerCase() === m.name.toLowerCase())) : ms;
      const pts = c.db.prepare("SELECT on_date, value FROM metric_points WHERE metric_id = ? AND on_date >= date('now', ?) ORDER BY on_date");
      return want.map((m) => ({ name: m.name, unit: m.unit, points: pts.all(m.id, `-${a.days} days`) }));
    },
  },
  {
    name: 'create_task',
    title: 'Create a task',
    description: 'Add a task to the roadmap.',
    need: 'write',
    input: z.object({ title: z.string().trim().min(1).max(200), notes: z.string().max(5000).optional(), due_on: day.optional(), priority: z.number().int().min(0).max(3).default(0) }),
    schema: obj({ title: str('What needs doing'), notes: str('Details'), due_on: str('YYYY-MM-DD'), priority: { type: 'integer', minimum: 0, maximum: 3 } }, ['title']),
    run: (c, a) => {
      const pos = (c.db.prepare("SELECT COALESCE(MAX(position), 0) + 1 p FROM tasks WHERE workspace_id = ? AND status = 'todo'").get(c.ws) as { p: number }).p;
      const id = Number(c.db.prepare('INSERT INTO tasks (workspace_id, title, notes, due_on, priority, position) VALUES (?, ?, ?, ?, ?, ?)').run(c.ws, a.title, a.notes ?? null, a.due_on ?? null, a.priority, pos).lastInsertRowid);
      record(c.db, actor(c), 'task', id, 'create', `Added task “${a.title}”`);
      return { ref: `task:${id}` };
    },
  },
  {
    name: 'update_task',
    title: 'Update a task',
    description: 'Change the status, title or notes of a task.',
    need: 'write',
    input: z.object({ id: z.number().int().positive(), status: z.enum(['todo', 'doing', 'done']).optional(), title: z.string().trim().min(1).max(200).optional(), notes: z.string().max(5000).optional() }),
    schema: obj({ id: { type: 'integer' }, status: { type: 'string', enum: ['todo', 'doing', 'done'] }, title: str('New title'), notes: str('New notes') }, ['id']),
    run: (c, a) => {
      const t = c.db.prepare('SELECT * FROM tasks WHERE id = ? AND workspace_id = ?').get(a.id, c.ws) as any;
      if (!t) throw new Error('No such task');
      const next = { title: a.title ?? t.title, notes: a.notes ?? t.notes, status: a.status ?? t.status };
      c.db.prepare("UPDATE tasks SET title = ?, notes = ?, status = ?, done_at = CASE WHEN ? = 'done' THEN COALESCE(done_at, datetime('now')) ELSE NULL END, updated_at = datetime('now') WHERE id = ?").run(next.title, next.notes, next.status, next.status, t.id);
      const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== t[k]).map(([k, v]) => [k, { from: t[k], to: v }]));
      record(c.db, actor(c), 'task', t.id, 'update', `Updated task “${next.title}”`, { changed });
      return { ref: `task:${t.id}`, ...next };
    },
  },
  {
    name: 'create_idea',
    title: 'Capture an idea',
    description: 'Add an idea to the ideas list.',
    need: 'write',
    input: z.object({ title: z.string().trim().min(1).max(200), problem: z.string().max(5000).optional() }),
    schema: obj({ title: str('Short name of the idea'), problem: str('The problem it solves') }, ['title']),
    run: (c, a) => {
      const id = Number(c.db.prepare('INSERT INTO ideas (workspace_id, title, problem) VALUES (?, ?, ?)').run(c.ws, a.title, a.problem ?? null).lastInsertRowid);
      record(c.db, actor(c), 'idea', id, 'create', `Added idea “${a.title}”`);
      return { ref: `idea:${id}` };
    },
  },
  {
    name: 'add_record',
    title: 'Add a record to an app',
    description: 'Add a record to a table in a custom app. Use list_kinds to find the table (record:TYPE_ID) and its field keys.',
    need: 'write',
    input: z.object({ table: z.string().regex(/^record:\d{1,9}$/), data: z.record(z.string(), z.unknown()) }),
    schema: obj({ table: str('Table such as record:3'), data: { type: 'object', description: 'Field key to value' } }, ['table', 'data']),
    run: (c, a) => {
      const tid = Number(a.table.slice(7));
      const t = c.db.prepare('SELECT id, fields, title_field FROM app_types WHERE id = ? AND workspace_id = ?').get(tid, c.ws) as { id: number; fields: string; title_field: string | null } | undefined;
      if (!t) throw new Error('No such table');
      const data = validate(c.db, c.ws, JSON.parse(t.fields), a.data, false);
      if ((c.db.prepare('SELECT COUNT(*) n FROM app_records WHERE type_id = ?').get(t.id) as { n: number }).n >= 10_000) throw new Error('This table is full');
      const pos = (c.db.prepare('SELECT COALESCE(MAX(position), 0) + 1 p FROM app_records WHERE type_id = ?').get(t.id) as { p: number }).p;
      const id = Number(c.db.prepare('INSERT INTO app_records (workspace_id, type_id, data, position, created_by) VALUES (?, ?, ?, ?, ?)').run(c.ws, t.id, JSON.stringify(data), pos, c.user).lastInsertRowid);
      record(c.db, actor(c), 'record', id, 'create', `Added “${String((t.title_field && (data as any)[t.title_field]) || `record ${id}`).slice(0, 120)}”`);
      return { ref: `record:${id}` };
    },
  },
  {
    name: 'link',
    title: 'Link two records',
    description: 'Connect any two records, for example a task to the person it is about. They then show up in each other’s connections and in the graph.',
    need: 'write',
    input: z.object({ a: ref, b: ref, label: z.string().trim().max(60).optional() }),
    schema: obj({ a: str('First reference'), b: str('Second reference'), label: str('How they relate') }, ['a', 'b']),
    run: (c, a) => {
      if (a.a === a.b) throw new Error('A record cannot link to itself');
      const x = resolve(c.db, c.ws, a.a);
      const y = resolve(c.db, c.ws, a.b);
      if (!x || !y) throw new Error('One of those records does not exist here');
      const [p, q] = a.a < a.b ? [a.a, a.b] : [a.b, a.a];
      const row = c.db.prepare('INSERT OR IGNORE INTO links (workspace_id, a, b, label, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id').get(c.ws, p, q, a.label ?? null, c.user) as { id: number } | undefined;
      if (row) record(c.db, actor(c), 'link', row.id, 'create', `Linked “${x.title}” and “${y.title}”`, { a: a.a, b: a.b });
      return { linked: true };
    },
  },
  {
    name: 'record_metric',
    title: 'Record a metric value',
    description: 'Set or add to the value of a metric for a day.',
    need: 'push',
    input: z.object({ metric: z.string().trim().min(1).max(80), value: z.number().finite(), mode: z.enum(['set', 'add']).default('set'), on: day.optional() }),
    schema: obj({ metric: str('Metric name'), value: { type: 'number' }, mode: { type: 'string', enum: ['set', 'add'] }, on: str('YYYY-MM-DD, today if left out') }, ['metric', 'value']),
    run: (c, a) => {
      const m = c.db.prepare('SELECT id, name FROM metrics WHERE workspace_id = ? AND lower(name) = lower(?)').get(c.ws, a.metric) as { id: number; name: string } | undefined;
      if (!m) throw new Error(`No metric called “${a.metric}”`);
      const on = a.on ?? new Date().toISOString().slice(0, 10);
      const { value } = c.db
        .prepare('INSERT INTO metric_points (metric_id, on_date, value) VALUES (?, ?, ?) ON CONFLICT (metric_id, on_date) DO UPDATE SET value = CASE WHEN ? THEN metric_points.value + excluded.value ELSE excluded.value END RETURNING value')
        .get(m.id, on, a.value, a.mode === 'add' ? 1 : 0) as { value: number };
      bus.emit(c.db, { id: 0, ws: c.ws, user: c.user, entity: 'metric', entityId: m.id, action: 'push', summary: '', source: 'key', at: new Date().toISOString() });
      return { metric: m.name, on, value };
    },
  },
];

const allowed = (c: Ctx, need: Tool['need']) =>
  need === 'read' ? c.scope !== 'push' : need === 'write' ? c.scope === 'write' && c.role !== 'viewer' : c.scope !== 'read' && c.role !== 'viewer';

const annotations = (t: Tool) => ({ readOnlyHint: t.need === 'read', destructiveHint: false, idempotentHint: t.need === 'read', openWorldHint: false });

export function mcpRouter(db: DB) {
  const r = Router();
  const auth = bearer(db);
  const perKey = limiter(db, 'mcp', 600, 60 * 60_000, 'Too many requests this hour.');
  const roleOf = db.prepare('SELECT role FROM members WHERE workspace_id = ? AND user_id = ?');

  const rpcError = (res: Response, id: unknown, code: number, message: string, status = 200) => res.status(status).json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

  r.post('/', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && origin !== `${req.protocol}://${req.headers.host}`) return rpcError(res, null, -32600, 'Requests from web pages are not allowed', 403);
    next();
  }, auth, (req: Request, res: Response) => {
    const k = req.key;
    if (!k) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="surge"');
      return rpcError(res, null, -32001, 'Send a Surge key: Authorization: Bearer srg_…', 401);
    }
    const v = req.headers['mcp-protocol-version'];
    if (typeof v === 'string' && !VERSIONS.includes(v)) return rpcError(res, null, -32600, 'Unsupported protocol version', 400);
    perKey.check(String(k.id));
    perKey.hit(String(k.id));
    const m = roleOf.get(k.ws, req.user!.id) as { role: Ctx['role'] } | undefined;
    if (!m) return rpcError(res, null, -32001, 'This key no longer has access to the workspace', 403);
    const c: Ctx = { db, ws: k.ws, user: req.user!.id, role: m.role, scope: k.scope };
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') return rpcError(res, body?.id, -32600, 'Invalid request', 400);
    const { id, method, params } = body as { id?: string | number; method: string; params?: any };
    if (id === undefined) return res.status(202).end();
    const ok = (result: unknown) => res.json({ jsonrpc: '2.0', id, result });
    switch (method) {
      case 'initialize': {
        const asked = params?.protocolVersion;
        return ok({
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'surge', title: 'Surge', version: '1.0.0' },
          instructions: 'Surge is the workspace where this founder keeps ideas, tasks, people, metrics, custom apps and data synced from their tools. Start with overview or search. Records are referenced as kind:id.',
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: TOOLS.filter((t) => allowed(c, t.need)).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.schema, annotations: annotations(t) })) });
      case 'tools/call': {
        const t = TOOLS.find((x) => x.name === params?.name);
        if (!t || !allowed(c, t.need)) return rpcError(res, id, -32602, `Unknown tool: ${String(params?.name).slice(0, 60)}`);
        const parsed = t.input.safeParse(params?.arguments ?? {});
        if (!parsed.success) return ok({ content: [{ type: 'text', text: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}` }], isError: true });
        try {
          const result = db.transaction(() => t.run(c, parsed.data))();
          const structured = Array.isArray(result) ? { items: result } : (result as object);
          return ok({ content: [{ type: 'text', text: JSON.stringify(structured, null, 2).slice(0, 200_000) }], structuredContent: structured });
        } catch (e) {
          return ok({ content: [{ type: 'text', text: (e as Error).message.slice(0, 500) }], isError: true });
        }
      }
      default:
        return rpcError(res, id, -32601, 'Method not found');
    }
  });

  r.all('/', (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Use POST' } });
  });

  return r;
}
