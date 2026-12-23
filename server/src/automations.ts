import { z } from 'zod';
import type { DB } from './db';
import { bus, type Change } from './bus';
import { isMember, notify, record, type Actor } from './access';
import { validate, type Field } from './fields';
import { BUILTIN, kinds } from './registry';
import { checkUrl, send as realSend, type Sender } from './outbound';
import { HttpError } from './http';
import { taskFields } from './routes/modules';
import type { Hub } from './connectors';

const kindKey = z.string().max(30).regex(/^(record:\d{1,12}|[a-z]{2,20})$/);
const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const id = z.number().int().positive();

export const triggerSpec = z.discriminatedUnion('type', [
  z.object({ type: z.literal('change'), kind: kindKey, action: z.enum(['create', 'update', 'delete', 'any']).default('any'), field: fieldKey.optional() }),
  z.object({
    type: z.literal('schedule'),
    every: z.enum(['hour', 'day', 'week']),
    at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('09:00'),
    weekday: z.number().int().min(0).max(6).default(1),
  }),
  z.object({ type: z.literal('metric'), metric_id: id, op: z.enum(['above', 'below']), value: z.number().finite() }),
  z.object({ type: z.literal('webhook') }),
  z.object({ type: z.literal('manual') }),
]);

export const conditionSpec = z.object({
  field: z.string().regex(/^[a-z][a-z0-9_]{0,31}(\.[a-z0-9_]{1,32}){0,3}$/i),
  op: z.enum(['is', 'is_not', 'contains', 'above', 'below', 'empty', 'filled', 'became']),
  value: z.union([z.string().max(200), z.number().finite()]).optional(),
});

const tmpl = (n: number) => z.string().max(n);
const data = z.record(fieldKey, tmpl(2000)).refine((d) => Object.keys(d).length <= 40, 'Too many fields');

export const stepSpec = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create_task'),
    title: tmpl(300).min(1, 'Required'),
    notes: tmpl(2000).optional(),
    assignee: z.union([id, z.literal('actor'), z.literal('creator')]).optional(),
    due_days: z.number().int().min(0).max(365).optional(),
    priority: z.number().int().min(0).max(3).default(0),
  }),
  z.object({ type: z.literal('create_record'), type_id: id, data }),
  z.object({ type: z.literal('update_record'), data }),
  z.object({ type: z.literal('notify'), to: z.array(z.union([id, z.enum(['actor', 'owners', 'everyone'])])).min(1).max(20), message: tmpl(300).min(1, 'Required') }),
  z.object({ type: z.literal('post_message'), channel_id: id, message: tmpl(2000).min(1, 'Required') }),
  z.object({ type: z.literal('add_metric'), metric_id: id, mode: z.enum(['add', 'set']).default('add'), value: tmpl(60).min(1) }),
  z.object({ type: z.literal('webhook'), url: z.string().max(2000), body: tmpl(8000).optional() }),
  z.object({ type: z.literal('sync'), connection_id: id }),
  z.object({ type: z.literal('ask'), connection_id: id.nullable().default(null), question: tmpl(2000).min(1, 'Required'), metric_ids: z.array(id).max(8).default([]), days: z.number().int().min(7).max(120).default(30) }),
  z.object({ type: z.literal('tasks_from_answer'), max: z.number().int().min(1).max(10).default(5) }),
  z.object({ type: z.literal('send_telegram'), connection_id: id, text: tmpl(4000).min(1, 'Required') }),
  z.object({ type: z.literal('call_tool'), connection_id: id, tool: z.string().min(1, 'Required').max(128), arguments: z.record(z.string().regex(/^[\w.-]{1,64}$/), tmpl(4000)).refine((a) => Object.keys(a).length <= 20 && !Object.keys(a).some((k) => ['__proto__', 'constructor', 'prototype'].includes(k)), 'Too many inputs').default({}) }),
]);

export const automationBody = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  enabled: z.boolean().default(true),
  trigger: triggerSpec,
  conditions: z.array(conditionSpec).max(10).default([]),
  steps: z.array(stepSpec).min(1, 'Add at least one step').max(10),
});

export type Trigger = z.infer<typeof triggerSpec>;
export type Step = z.infer<typeof stepSpec>;
export type Condition = z.infer<typeof conditionSpec>;
export type Automation = z.infer<typeof automationBody>;
type Row = { id: number; workspace_id: number; name: string; enabled: number; trigger: string; conditions: string; steps: string; state: string; created_by: number | null };

const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const builtin = new Map(BUILTIN.map((b) => [b.key, b]));
const INTERNAL = new Set(['workspace_id', 'position', 'body', 'blocks']);

export function fieldsOf(db: DB, ws: number, kind: string): { key: string; name: string; type: string; options?: { value: string }[] }[] {
  const m = /^record:(\d+)$/.exec(kind);
  if (m) {
    const t = db.prepare('SELECT fields FROM app_types WHERE id = ? AND workspace_id = ?').get(Number(m[1]), ws) as { fields: string } | undefined;
    return t ? JSON.parse(t.fields) : [];
  }
  const b = builtin.get(kind);
  if (!b) return [];
  return (db.prepare(`PRAGMA table_info(${b.table})`).all() as { name: string; type: string }[])
    .filter((c) => !INTERNAL.has(c.name))
    .map((c) => ({ key: c.name, name: c.name.replace(/_/g, ' '), type: /INT|REAL/i.test(c.type) ? 'number' : 'text' }));
}

export function lookupPath(obj: unknown, path: string) {
  let cur: any = obj;
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object' || BAD_KEYS.has(part) || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

const show = (v: unknown): string => (v == null ? '' : Array.isArray(v) ? v.map(show).join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));

export const render = (t: string, ctx: object) => t.replace(/\{\{\s*([a-z_][\w.]{0,80})\s*\}\}/gi, (_m, p: string) => show(lookupPath(ctx, p))).slice(0, 8000);

export function passes(conds: Condition[], ctx: { record?: any; payload?: any; changes?: any }) {
  return conds.every((c) => {
    const v = c.field.startsWith('payload.') ? lookupPath(ctx.payload, c.field.slice(8)) : lookupPath(ctx.record, c.field);
    const s = show(v).toLowerCase();
    const want = show(c.value).toLowerCase();
    switch (c.op) {
      case 'is':
        return Array.isArray(v) ? v.some((x) => show(x).toLowerCase() === want) : s === want;
      case 'is_not':
        return Array.isArray(v) ? !v.some((x) => show(x).toLowerCase() === want) : s !== want;
      case 'contains':
        return s.includes(want);
      case 'above':
        return v != null && v !== '' && Number(v) > Number(c.value);
      case 'below':
        return v != null && v !== '' && Number(v) < Number(c.value);
      case 'empty':
        return s === '';
      case 'filled':
        return s !== '';
      case 'became':
        return !!ctx.changes && Object.prototype.hasOwnProperty.call(ctx.changes, c.field) && s === want;
    }
  });
}

export function nextAt(t: Trigger, from: Date) {
  if (t.type !== 'schedule') return null;
  const d = new Date(from);
  if (t.every === 'hour') {
    d.setMinutes(Number(t.at.slice(3)), 0, 0);
    if (d <= from) d.setHours(d.getHours() + 1);
    return d.toISOString();
  }
  d.setHours(Number(t.at.slice(0, 2)), Number(t.at.slice(3)), 0, 0);
  if (t.every === 'day') {
    if (d <= from) d.setDate(d.getDate() + 1);
  } else {
    d.setDate(d.getDate() + ((t.weekday - d.getDay() + 7) % 7));
    if (d <= from) d.setDate(d.getDate() + 7);
  }
  return d.toISOString();
}

export function check(db: DB, ws: number, a: Automation, role: string) {
  const bad = (msg: string): never => {
    throw new HttpError(400, msg);
  };
  const t = a.trigger;
  let recordFields: { key: string }[] = [];
  if (t.type === 'change') {
    if (!kinds(db, ws).some((k) => k.key === t.kind)) bad('That kind of record does not exist here');
    recordFields = fieldsOf(db, ws, t.kind);
    if (t.field && !recordFields.some((f) => f.key === t.field)) bad(`There is no field “${t.field}”`);
  }
  if (t.type === 'metric') {
    if (!db.prepare('SELECT 1 FROM metrics WHERE id = ? AND workspace_id = ?').get(t.metric_id, ws)) bad('That metric does not exist');
    recordFields = [{ key: 'value' }, { key: 'name' }];
  }
  for (const c of a.conditions) {
    if (c.field.startsWith('payload.')) {
      if (t.type !== 'webhook') bad('Only webhook automations can check the payload');
    } else if (!recordFields.some((f) => f.key === c.field)) bad(`There is no field “${c.field}” to check`);
    if (!['empty', 'filled'].includes(c.op) && c.value === undefined) bad('A condition is missing its value');
  }
  for (const s of a.steps) {
    if (s.type === 'create_record') {
      const fields = fieldsOf(db, ws, `record:${s.type_id}`);
      if (!fields.length) bad('That table does not exist');
      for (const k of Object.keys(s.data)) if (!fields.some((f) => f.key === k)) bad(`The table has no field “${k}”`);
    }
    if (s.type === 'update_record') {
      if (t.type !== 'change' || !t.kind.startsWith('record:') || t.action === 'delete') bad('Updating the record only works when an app record is added or changed');
      for (const k of Object.keys(s.data)) if (!recordFields.some((f) => f.key === k)) bad(`The table has no field “${k}”`);
    }
    if (s.type === 'create_task' && typeof s.assignee === 'number') isMember(db, s.assignee, ws);
    if (s.type === 'notify') for (const u of s.to) if (typeof u === 'number') isMember(db, u, ws);
    const conn = (cid: number, ok: string[]) => {
      const c = db.prepare('SELECT provider FROM connections WHERE id = ? AND workspace_id = ?').get(cid, ws) as { provider: string } | undefined;
      if (!c || !ok.includes(c.provider)) bad('That connection does not exist here');
    };
    if (s.type === 'sync') conn(s.connection_id, ['stripe', 'github', 'sheets', 'telegram', 'api']);
    if (s.type === 'ask') {
      if (s.connection_id != null) conn(s.connection_id, ['claude', 'chatgpt']);
      for (const m of s.metric_ids) if (!db.prepare('SELECT 1 FROM metrics WHERE id = ? AND workspace_id = ?').get(m, ws)) bad('That metric does not exist');
    }
    if (s.type === 'send_telegram') conn(s.connection_id, ['telegram']);
    if (s.type === 'call_tool') conn(s.connection_id, ['mcp', 'mcp_local', 'shortcuts']);
    if (s.type === 'tasks_from_answer' && !a.steps.some((x) => x.type === 'ask')) bad('Add an “Ask” step before turning the answer into tasks');
    if ((s.type === 'send_telegram' || s.type === 'call_tool' || (s.type === 'ask' && s.connection_id != null)) && role !== 'owner') throw new HttpError(403, 'Only the owner can use connected AI or messages in automations');
    if (s.type === 'post_message' && !db.prepare('SELECT 1 FROM channels WHERE id = ? AND workspace_id = ?').get(s.channel_id, ws)) bad('That channel does not exist');
    if (s.type === 'add_metric' && !db.prepare('SELECT 1 FROM metrics WHERE id = ? AND workspace_id = ?').get(s.metric_id, ws)) bad('That metric does not exist');
    if (s.type === 'webhook') {
      if (role !== 'owner') throw new HttpError(403, 'Only the owner can send data to other services');
      try {
        checkUrl(s.url);
      } catch (e) {
        bad((e as Error).message);
      }
    }
  }
}

type Job = { a: Row; cause: string; ctx: Ctx; depth: number };
type Ctx = { answer?: string; actor?: string; actorId?: number | null; record?: any; changes?: any; payload?: any; ref?: string | null; kind?: string };

const coerce = (f: Field, v: string) => {
  if (v === '') return null;
  switch (f.type) {
    case 'number':
    case 'money':
    case 'percent':
    case 'rating':
    case 'person':
      return Number(v);
    case 'check':
      return /^(1|true|yes)$/i.test(v);
    case 'multi':
    case 'link':
      return v.split(',').map((x) => x.trim()).filter(Boolean);
    default:
      return v;
  }
};

export function engine(db: DB, opts: { send?: Sender; hub?: Hub } = {}) {
  const sender = opts.send ?? realSend;
  const queue: Job[] = [];
  const recent = new Map<number, number[]>();
  const perWs = new Map<number, number[]>();
  const enqueue = (job: Job) => {
    if (queue.length >= 500) return;
    const now = Date.now();
    const times = (perWs.get(job.a.workspace_id) ?? []).filter((x) => now - x < 60_000);
    if (times.length >= 200) return;
    times.push(now);
    perWs.set(job.a.workspace_id, times);
    queue.push(job);
  };
  let busy: Promise<void> | null = null;
  let stopped = false;

  const q = {
    forKind: db.prepare("SELECT * FROM automations WHERE workspace_id = ? AND enabled = 1 AND json_extract(trigger, '$.type') IN ('change', 'metric')"),
    role: db.prepare('SELECT role FROM members WHERE workspace_id = ? AND user_id = ?'),
    user: db.prepare('SELECT name FROM users WHERE id = ?'),
    pause: db.prepare("UPDATE automations SET enabled = 0, paused_reason = ?, updated_at = datetime('now') WHERE id = ?"),
    state: db.prepare('UPDATE automations SET state = ? WHERE id = ?'),
    run: db.prepare('INSERT INTO automation_runs (workspace_id, automation_id, status, cause, steps, ms) VALUES (?, ?, ?, ?, ?, ?)'),
    prune: db.prepare('DELETE FROM automation_runs WHERE automation_id = ? AND id <= (SELECT id FROM automation_runs WHERE automation_id = ? ORDER BY id DESC LIMIT 1 OFFSET 200)'),
    due: db.prepare('SELECT * FROM automations WHERE enabled = 1 AND next_at IS NOT NULL AND next_at <= ?'),
    setNext: db.prepare('UPDATE automations SET next_at = ? WHERE id = ?'),
    lastPoint: db.prepare('SELECT p.value, m.name FROM metric_points p JOIN metrics m ON m.id = p.metric_id WHERE p.metric_id = ? ORDER BY p.on_date DESC LIMIT 1'),
  };

  const rowOf = (ws: number, kind: string, entityId: number) => {
    if (kind.startsWith('record:')) {
      const r = db.prepare('SELECT id, data FROM app_records WHERE id = ? AND workspace_id = ?').get(entityId, ws) as { id: number; data: string } | undefined;
      return r ? { id: r.id, ...JSON.parse(r.data) } : undefined;
    }
    const b = builtin.get(kind);
    return b ? (db.prepare(`SELECT * FROM ${b.table} WHERE id = ? AND workspace_id = ?`).get(entityId, ws) as any) : undefined;
  };

  const onChange = (c: Change) => {
    if (stopped || (c.depth ?? 0) >= 3 || c.entity === 'inbox' || c.entity === 'comment') return;
    const kind = c.entity === 'record' ? `record:${c.data?.type}` : c.entity;
    let list: Row[];
    try {
      list = q.forKind.all(c.ws) as Row[];
    } catch {
      return;
    }
    for (const a of list) {
      if (a.id === c.automation) continue;
      const t = JSON.parse(a.trigger) as Trigger;
      const actorName = c.user ? ((q.user.get(c.user) as { name: string } | undefined)?.name ?? '') : '';
      if (t.type === 'change') {
        if (t.kind !== kind || (t.action !== 'any' && t.action !== c.action) || !['create', 'update', 'delete'].includes(c.action)) continue;
        const changes = c.data?.changed;
        if (t.field && !(c.action === 'update' && changes && Object.prototype.hasOwnProperty.call(changes, t.field))) continue;
        const rec = c.entityId != null ? rowOf(c.ws, kind, c.entityId) : undefined;
        enqueue({ a, cause: c.summary || `${c.action} ${kind}`, depth: c.depth ?? 0, ctx: { actor: actorName, actorId: c.user, record: rec ?? { id: c.entityId }, changes, ref: rec ? `${kind.startsWith('record:') ? 'record' : kind}:${c.entityId}` : null, kind } });
      } else if (t.type === 'metric' && c.entity === 'metric' && c.entityId === t.metric_id) {
        const p = q.lastPoint.get(t.metric_id) as { value: number; name: string } | undefined;
        if (!p) continue;
        const now = t.op === 'above' ? p.value > t.value : p.value < t.value;
        const state = JSON.parse(a.state || '{}');
        if (state.beyond !== now) q.state.run(JSON.stringify({ ...state, beyond: now }), a.id);
        if (now && !state.beyond) enqueue({ a, cause: `${p.name} went ${t.op} ${t.value}`, depth: c.depth ?? 0, ctx: { actor: actorName, actorId: c.user, record: { value: p.value, name: p.name }, ref: `metric:${t.metric_id}`, kind: 'metric' } });
      }
    }
    pump();
  };

  const pump = () => {
    if (busy || !queue.length) return;
    busy = (async () => {
      while (queue.length && !stopped) {
        const job = queue.shift()!;
        try {
          await execute(job);
        } catch {}
      }
      busy = null;
    })();
  };

  const execute = async ({ a, cause, ctx, depth }: Job) => {
    const started = Date.now();
    const ws = a.workspace_id;
    const steps = JSON.parse(a.steps) as Step[];
    const conds = JSON.parse(a.conditions) as Condition[];
    if (!passes(conds, ctx)) return;
    const save = (status: 'ok' | 'failed' | 'skipped', log: unknown[]) => {
      q.run.run(ws, a.id, status, cause.slice(0, 300), JSON.stringify(log), Date.now() - started);
      q.prune.run(a.id, a.id);
    };
    const times = (recent.get(a.id) ?? []).filter((x) => started - x < 60_000);
    times.push(started);
    recent.set(a.id, times);
    if (times.length > 30) {
      q.pause.run('It ran more than 30 times in one minute, so it was paused to protect your data', a.id);
      return save('skipped', [{ type: 'limit', ok: false, note: 'Paused: too many runs in one minute' }]);
    }
    const role = a.created_by ? (q.role.get(ws, a.created_by) as { role: string } | undefined)?.role : undefined;
    if (!role || role === 'viewer') {
      q.pause.run('Whoever set it up can no longer edit this workspace', a.id);
      return save('skipped', [{ type: 'access', ok: false, note: 'Paused: its creator lost edit access' }]);
    }
    const actor: Actor = { ws, user: a.created_by, source: 'automation', depth: depth + 1, automation: a.id };
    const full = { ...ctx, today: new Date().toISOString().slice(0, 10), automation: a.name };
    const log: { type: string; ok: boolean; note: string }[] = [];
    let status: 'ok' | 'failed' = 'ok';
    for (const s of steps) {
      try {
        log.push({ type: s.type, ok: true, note: await step(s, a, role, actor, full) });
      } catch (e) {
        log.push({ type: s.type, ok: false, note: (e as Error).message.slice(0, 300) });
        status = 'failed';
        break;
      }
    }
    save(status, log);
  };

  const step = async (s: Step, a: Row, role: string, actor: Actor, ctx: Ctx & { today: string; automation: string }): Promise<string> => {
    const ws = a.workspace_id;
    const r = (t: string) => render(t, ctx);
    switch (s.type) {
      case 'create_task': {
        const assignee = s.assignee === 'actor' ? ctx.actorId : s.assignee === 'creator' ? a.created_by : (s.assignee ?? null);
        if (assignee) isMember(db, assignee, ws);
        const due = s.due_days === undefined ? null : new Date(Date.now() + s.due_days * 86_400_000).toISOString().slice(0, 10);
        const b = taskFields.parse({ title: r(s.title).slice(0, 300) || a.name, notes: s.notes ? r(s.notes) : null, priority: s.priority, due_on: due, assignee_id: assignee ?? null });
        const cols = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
        const id = Number(db.prepare(`INSERT INTO tasks (workspace_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`).run(ws, ...cols.map((k) => (b as any)[k])).lastInsertRowid);
        record(db, actor, 'task', id, 'create', `Added task “${b.title}”`);
        if (assignee) notify(db, ws, null, [assignee], 'assign', `task:${id}`, `“${a.name}” gave you the task “${b.title}”`);
        return `Created the task “${b.title}”`;
      }
      case 'create_record': {
        const t = db.prepare('SELECT id, name, fields, title_field FROM app_types WHERE id = ? AND workspace_id = ?').get(s.type_id, ws) as any;
        if (!t) throw new Error('The table no longer exists');
        if ((db.prepare('SELECT COUNT(*) n FROM app_records WHERE type_id = ?').get(t.id) as any).n >= 20000) throw new Error('The table is full');
        const fields = JSON.parse(t.fields) as Field[];
        const input = Object.fromEntries(Object.entries(s.data).flatMap(([k, v]) => {
          const f = fields.find((x) => x.key === k);
          return f ? [[k, coerce(f, r(v))]] : [];
        }));
        let clean: Record<string, unknown>;
        try {
          clean = validate(db, ws, fields, input, false);
        } catch (e) {
          throw new Error(`Some values did not fit: ${((e as any).fields ?? []).map((f: any) => f.path).join(', ') || (e as Error).message}`);
        }
        for (const k of Object.keys(clean)) if (clean[k] === null) delete clean[k];
        const top = (db.prepare('SELECT COALESCE(MAX(position), 0) p FROM app_records WHERE type_id = ?').get(t.id) as any).p;
        const id = Number(db.prepare('INSERT INTO app_records (workspace_id, type_id, data, position, created_by) VALUES (?, ?, ?, ?, ?)').run(ws, t.id, JSON.stringify(clean), top + 1, a.created_by).lastInsertRowid);
        const title = (t.title_field && clean[t.title_field]) || `${t.name} #${id}`;
        record(db, actor, 'record', id, 'create', `Added “${title}” to ${t.name}`, { type: t.id });
        return `Added “${title}” to ${t.name}`;
      }
      case 'update_record': {
        const rid = ctx.record?.id;
        const rec = rid ? (db.prepare('SELECT r.id, r.data, t.id AS tid, t.name, t.fields, t.title_field FROM app_records r JOIN app_types t ON t.id = r.type_id WHERE r.id = ? AND r.workspace_id = ?').get(rid, ws) as any) : undefined;
        if (!rec) throw new Error('The record no longer exists');
        const fields = JSON.parse(rec.fields) as Field[];
        const input = Object.fromEntries(Object.entries(s.data).flatMap(([k, v]) => {
          const f = fields.find((x) => x.key === k);
          return f ? [[k, coerce(f, r(v))]] : [];
        }));
        const before = JSON.parse(rec.data);
        const patch = validate(db, ws, fields, input, true);
        const next = { ...before, ...patch };
        for (const [k, v] of Object.entries(patch)) if (v === null) delete next[k];
        const missing = fields.find((f) => f.required && next[f.key] == null);
        if (missing) throw new Error(`“${missing.name}” cannot be empty`);
        const changed = Object.fromEntries(Object.keys(patch).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k])).map((k) => [k, { from: before[k] ?? null, to: next[k] ?? null }]));
        if (!Object.keys(changed).length) return 'Nothing to change';
        db.prepare("UPDATE app_records SET data = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(next), rec.id);
        const title = (rec.title_field && next[rec.title_field]) || `${rec.name} #${rec.id}`;
        record(db, actor, 'record', rec.id, 'update', `Changed ${Object.keys(changed).map((k) => fields.find((f) => f.key === k)?.name ?? k).join(', ')} on “${title}”`, { type: rec.tid, changed });
        return `Changed ${Object.keys(changed).join(', ')}`;
      }
      case 'notify': {
        const users = new Set<number>();
        for (const u of s.to) {
          if (typeof u === 'number') users.add(u);
          else if (u === 'actor' && ctx.actorId) users.add(ctx.actorId);
          else {
            const rows = db.prepare(`SELECT user_id FROM members WHERE workspace_id = ? ${u === 'owners' ? "AND role = 'owner'" : ''}`).all(ws) as { user_id: number }[];
            rows.forEach((x) => users.add(x.user_id));
          }
        }
        notify(db, ws, null, users, 'automation', ctx.ref ?? null, `${a.name}: ${r(s.message)}`);
        return `Notified ${users.size} ${users.size === 1 ? 'person' : 'people'}`;
      }
      case 'post_message': {
        const ch = db.prepare('SELECT id, name FROM channels WHERE id = ? AND workspace_id = ?').get(s.channel_id, ws) as { id: number; name: string } | undefined;
        if (!ch) throw new Error('The channel no longer exists');
        const body = r(s.message).trim().slice(0, 4000) || a.name;
        const row = db.prepare('INSERT INTO comments (workspace_id, ref, user_id, body, automation_id) VALUES (?, ?, ?, ?, ?) RETURNING id, created_at').get(ws, `channel:${ch.id}`, a.created_by, body, a.id) as { id: number; created_at: string };
        bus.emit(db, { id: row.id, ws, user: a.created_by, entity: 'comment', entityId: row.id, action: 'create', summary: '', source: 'automation', at: row.created_at, ref: `channel:${ch.id}`, depth: actor.depth, automation: a.id });
        return `Posted in #${ch.name}`;
      }
      case 'add_metric': {
        const m = db.prepare('SELECT id, name FROM metrics WHERE id = ? AND workspace_id = ?').get(s.metric_id, ws) as { id: number; name: string } | undefined;
        if (!m) throw new Error('The metric no longer exists');
        const v = Number(r(s.value).replace(/[\s,]/g, ''));
        if (!Number.isFinite(v)) throw new Error('The value is not a number');
        const d = new Date();
        d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
        const on = d.toISOString().slice(0, 10);
        const { value } = db
          .prepare(
            `INSERT INTO metric_points (metric_id, on_date, value) VALUES (?, ?, ?)
             ON CONFLICT (metric_id, on_date) DO UPDATE SET value = CASE WHEN ? THEN metric_points.value + excluded.value ELSE excluded.value END RETURNING value`,
          )
          .get(m.id, on, v, s.mode === 'add' ? 1 : 0) as { value: number };
        db.prepare("UPDATE metrics SET updated_at = datetime('now') WHERE id = ?").run(m.id);
        record(db, actor, 'metric', m.id, 'update', `Recorded ${value} for ${on}`);
        return `${m.name} is now ${value}`;
      }
      case 'webhook': {
        if (role !== 'owner') throw new Error('Only the owner can send data to other services');
        const body = s.body ? r(s.body) : JSON.stringify({ automation: a.name, cause: ctx.kind ?? null, actor: ctx.actor ?? null, record: ctx.record ?? null, changes: ctx.changes ?? null, payload: ctx.payload ?? null, at: new Date().toISOString() });
        if (Buffer.byteLength(body) > 65_536) throw new Error('The message is too large');
        const res = await sender(s.url, body);
        if (res.status >= 400 || res.status === 0) throw new Error(`The other service answered ${res.status}`);
        return `Sent, answer ${res.status}`;
      }
      case 'sync': {
        if (!opts.hub) throw new Error('Connections are not available');
        const out = await opts.hub.sync(s.connection_id, actor);
        return `Synced: ${out.note}`;
      }
      case 'ask': {
        if (!opts.hub) throw new Error('Connections are not available');
        if (s.connection_id != null && role !== 'owner') throw new Error('Only the owner can use connected AI in automations');
        const pts = db.prepare("SELECT on_date AS \"on\", value FROM metric_points WHERE metric_id = ? AND on_date >= date('now', ?) ORDER BY on_date");
        const series = s.metric_ids.flatMap((m) => {
          const row = db.prepare('SELECT name, unit FROM metrics WHERE id = ? AND workspace_id = ?').get(m, ws) as { name: string; unit: string } | undefined;
          return row ? [{ name: row.name, unit: row.unit, points: pts.all(m, `-${s.days} days`) as { on: string; value: number }[] }] : [];
        });
        const text = ctx.record ? JSON.stringify(ctx.record).slice(0, 8000) : null;
        const out = await opts.hub.ask(ws, s.connection_id, r(s.question), { series, table: null, text });
        ctx.answer = out.text;
        return `${out.by} answered (${out.text.length} characters)`;
      }
      case 'tasks_from_answer': {
        const lines = (ctx.answer ?? '').split('\n').map((l) => /^\s*[-*]\s+(.{3,200})/.exec(l)?.[1]?.trim()).filter((l): l is string => !!l).slice(0, s.max);
        if (!lines.length) return 'The answer had no next steps';
        for (const title of lines) {
          const id = Number(db.prepare('INSERT INTO tasks (workspace_id, title, notes) VALUES (?, ?, ?)').run(ws, title, `From “${a.name}”`).lastInsertRowid);
          record(db, actor, 'task', id, 'create', `Added task “${title}”`);
        }
        return `Created ${lines.length} task${lines.length === 1 ? '' : 's'}`;
      }
      case 'send_telegram': {
        if (!opts.hub) throw new Error('Connections are not available');
        if (role !== 'owner') throw new Error('Only the owner can send messages from automations');
        return await opts.hub.message(ws, s.connection_id, r(s.text));
      }
      case 'call_tool': {
        if (!opts.hub) throw new Error('Connections are not available');
        if (role !== 'owner') throw new Error('Only the owner can run connected apps from automations');
        const out = await opts.hub.call(ws, s.connection_id, s.tool, Object.fromEntries(Object.entries(s.arguments).map(([k, v]) => [k, r(v)])));
        if (out.isError) throw new Error(`The app said: ${out.text.slice(0, 200)}`);
        ctx.answer = out.text;
        return `Ran ${s.tool} (${out.text.length} characters back)`;
      }
    }
  };

  const off = bus.on(db, onChange);

  const tick = (now = new Date()) => {
    if (stopped) return;
    let due: Row[];
    try {
      due = q.due.all(now.toISOString()) as Row[];
    } catch {
      return;
    }
    for (const a of due) {
      q.setNext.run(nextAt(JSON.parse(a.trigger), now), a.id);
      enqueue({ a, cause: 'On schedule', depth: 0, ctx: {} });
    }
    pump();
  };
  const timer = setInterval(tick, 30_000);
  timer.unref();

  return {
    start: (a: Row, cause: string, ctx: Ctx = {}) => {
      enqueue({ a, cause, depth: 0, ctx });
      pump();
    },
    tick,
    idle: async () => {
      for (let i = 0; i < 200 && (busy || queue.length); i++) {
        await busy;
        await new Promise((r) => setImmediate(r));
      }
    },
    stop: () => {
      stopped = true;
      off();
      clearInterval(timer);
    },
  };
}

export type Engine = ReturnType<typeof engine>;
