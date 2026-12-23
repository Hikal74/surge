import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { canEdit, createWorkspace, log } from '../access';
import { parseCsv, toCsv } from '../csv';
import { getId, HttpError, notFound } from '../http';
import { fieldList, validate, type Field } from '../fields';
import { BUILTIN } from '../registry';
import {
  canvasFields,
  contactFields,
  docFields,
  eventFields,
  experimentFields,
  hypothesisFields,
  ideaFields,
  interviewFields,
  investorFields,
  metricFields,
  milestoneFields,
  taskFields,
  transactionFields,
} from './modules';

const TABLES = {
  ideas: { fields: ideaFields, refs: {} },
  milestones: { fields: milestoneFields, refs: {} },
  contacts: { fields: contactFields, refs: {} },
  hypotheses: { fields: hypothesisFields, refs: {} },
  canvases: { fields: canvasFields, refs: {} },
  interviews: { fields: interviewFields, refs: { contact_id: 'contacts' } },
  experiments: { fields: experimentFields, refs: { hypothesis_id: 'hypotheses' } },
  tasks: { fields: taskFields, refs: { milestone_id: 'milestones' } },
  events: { fields: eventFields, refs: {} },
  metrics: { fields: metricFields, refs: {} },
  transactions: { fields: transactionFields, refs: {} },
  investors: { fields: investorFields, refs: {} },
  docs: { fields: docFields, refs: { parent_id: 'docs' } },
} as const;

type Table = keyof typeof TABLES;

const CSV: Partial<Record<Table, string[]>> = {
  ideas: ['title', 'status', 'problem', 'solution', 'audience', 'pain', 'market', 'edge', 'feasibility', 'passion'],
  contacts: ['name', 'company', 'title', 'email', 'phone', 'segment', 'stage', 'notes'],
  interviews: ['held_on', 'contact_name', 'channel', 'signal', 'summary', 'pains', 'quotes'],
  hypotheses: ['statement', 'kind', 'status'],
  experiments: ['title', 'status', 'outcome', 'metric', 'target', 'result', 'starts_on', 'ends_on', 'learnings'],
  tasks: ['title', 'status', 'priority', 'due_on', 'notes'],
  transactions: ['on_date', 'kind', 'amount', 'category', 'note', 'recurring'],
  investors: ['name', 'firm', 'kind', 'stage', 'amount', 'email', 'link', 'next_step', 'next_on', 'notes'],
};

const IMPORTABLE = ['contacts', 'tasks', 'transactions', 'investors', 'ideas', 'hypotheses'] as const;
const NUMERIC = new Set(['amount', 'priority', 'pain', 'market', 'edge', 'feasibility', 'passion']);

function coerce(row: Record<string, string>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === '') continue;
    if (NUMERIC.has(k)) out[k] = Number(v.replace(/[\s,]/g, ''));
    else if (k === 'recurring') out[k] = /^(1|true|yes)$/i.test(v);
    else out[k] = v;
  }
  return out;
}

function insert(db: DB, table: string, ws: number, body: Record<string, unknown>) {
  const cols = Object.keys(body).filter((k) => body[k] !== undefined);
  return Number(
    db.prepare(`INSERT INTO ${table} (workspace_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`).run(ws, ...cols.map((c) => body[c])).lastInsertRowid,
  );
}

function dump(db: DB, ws: number) {
  const all = (sql: string) => db.prepare(sql).all(ws);
  const data: Record<string, unknown> = {
    format: 'surge/1',
    exported_at: new Date().toISOString(),
    workspace: db.prepare('SELECT name, tagline, stage, currency, cash, cash_on FROM workspaces WHERE id = ?').get(ws),
  };
  for (const t of Object.keys(TABLES)) data[t] = all(`SELECT * FROM ${t} WHERE workspace_id = ? ORDER BY id`);
  data.evidence = all('SELECT e.* FROM evidence e JOIN interviews i ON i.id = e.interview_id WHERE i.workspace_id = ?');
  data.metric_points = all('SELECT p.* FROM metric_points p JOIN metrics k ON k.id = p.metric_id WHERE k.workspace_id = ?');
  data.slides = all('SELECT key, body, position FROM slides WHERE workspace_id = ?');
  data.playbook_steps = all('SELECT playbook, step, done_at FROM playbook_steps WHERE workspace_id = ?');
  data.apps = all('SELECT id, name, icon, color, description, source, template, position FROM apps WHERE workspace_id = ? ORDER BY id');
  data.app_types = all('SELECT id, app_id, name, fields, title_field, views, position FROM app_types WHERE workspace_id = ? ORDER BY id');
  data.app_records = all('SELECT id, type_id, data, position FROM app_records WHERE workspace_id = ? ORDER BY id');
  data.links = all('SELECT a, b, label FROM links WHERE workspace_id = ? ORDER BY id');
  return data;
}

const json = (v: unknown, fallback: unknown) => {
  try {
    return JSON.parse(String(v ?? JSON.stringify(fallback)));
  } catch {
    return fallback;
  }
};

export function importWorkspace(db: DB, userId: number, raw: unknown) {
  const data = z
    .object({
      format: z.literal('surge/1'),
      workspace: z.object({ name: z.string(), tagline: z.string().nullish(), stage: z.string(), currency: z.string(), cash: z.number(), cash_on: z.string().nullish() }),
    })
    .loose()
    .parse(raw) as any;
  const rows = (k: string) => z.array(z.record(z.string(), z.unknown())).max(20_000).parse(data[k] ?? []);
  return db.transaction(() => {
    const ws = createWorkspace(db, userId, z.object({
      name: z.string().trim().min(1).max(80),
      tagline: z.string().max(160).nullish().transform((v) => v || null),
      stage: z.enum(['idea', 'validation', 'mvp', 'launch', 'growth']),
      currency: z.string().regex(/^[A-Z]{3}$/),
      cash: z.number().finite().min(0),
      cash_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v ?? null),
    }).parse(data.workspace));
    const ids: Record<string, Map<number, number>> = {};
    for (const [table, spec] of Object.entries(TABLES) as [Table, (typeof TABLES)[Table]][]) {
      const map = (ids[table] = new Map());
      let pending = rows(table);
      for (let pass = 0; pending.length && pass < 50; pass++) {
        const next: typeof pending = [];
        for (const row of pending) {
          const body: Record<string, unknown> = { ...spec.fields.parse(table === 'canvases' ? { ...row, blocks: JSON.parse(String(row.blocks ?? '{}')) } : { ...row, recurring: row.recurring === undefined ? undefined : !!row.recurring }) };
          if (table === 'tasks') body.assignee_id = null;
          let ready = true;
          for (const [col, target] of Object.entries(spec.refs) as [string, string][]) {
            if (body[col] == null) continue;
            const mapped = ids[target]?.get(Number(body[col]));
            if (mapped) body[col] = mapped;
            else if (target === table) ready = false;
            else body[col] = null;
          }
          if (!ready) {
            next.push(row);
            continue;
          }
          map.set(Number(row.id), insert(db, table, ws, body));
        }
        pending = next;
      }
    }
    for (const e of rows('evidence')) {
      const i = ids.interviews.get(Number(e.interview_id));
      const h = ids.hypotheses.get(Number(e.hypothesis_id));
      if (i && h && (e.verdict === 'supports' || e.verdict === 'refutes')) db.prepare('INSERT OR IGNORE INTO evidence (interview_id, hypothesis_id, verdict) VALUES (?, ?, ?)').run(i, h, e.verdict);
    }
    for (const p of rows('metric_points')) {
      const m = ids.metrics.get(Number(p.metric_id));
      const v = z.object({ on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), value: z.number().finite() }).safeParse(p);
      if (m && v.success) db.prepare('INSERT OR IGNORE INTO metric_points (metric_id, on_date, value) VALUES (?, ?, ?)').run(m, v.data.on_date, v.data.value);
    }
    for (const s of rows('slides')) {
      const v = z.object({ key: z.string().max(30), body: z.string().max(8000), position: z.number().int() }).safeParse(s);
      if (v.success) db.prepare('INSERT OR IGNORE INTO slides (workspace_id, key, body, position) VALUES (?, ?, ?, ?)').run(ws, v.data.key, v.data.body, v.data.position);
    }
    for (const s of rows('playbook_steps')) {
      const v = z.object({ playbook: z.string().max(30), step: z.string().max(30) }).safeParse(s);
      if (v.success) db.prepare('INSERT OR IGNORE INTO playbook_steps (workspace_id, playbook, step, done_by) VALUES (?, ?, ?, ?)').run(ws, v.data.playbook, v.data.step, userId);
    }
    const appIds = new Map<number, number>();
    for (const a of rows('apps').slice(0, 30)) {
      const v = z
        .object({
          id: z.number(),
          name: z.string().trim().min(1).max(60),
          icon: z.string().regex(/^[a-z][a-z-]{1,30}$/),
          color: z.enum(['grey', 'sky', 'orchid', 'blush', 'navy', 'green', 'amber', 'red']),
          description: z.string().max(300).nullish(),
          template: z.string().max(40).nullish(),
          position: z.number().finite(),
        })
        .safeParse(a);
      if (!v.success || appIds.has(v.data.id)) continue;
      const d = v.data;
      let name = d.name;
      for (let n = 2; db.prepare('SELECT 1 FROM apps WHERE workspace_id = ? AND name = ?').get(ws, name); n++) name = `${d.name.slice(0, 55)} ${n}`;
      const row = db
        .prepare('INSERT INTO apps (workspace_id, name, icon, color, description, source, template, position, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
        .get(ws, name, d.icon, d.color, d.description ?? null, d.template ? 'template' : 'custom', d.template ?? null, d.position, userId) as { id: number };
      appIds.set(d.id, row.id);
    }
    const typeIds = new Map<number, number>();
    const typeFields = new Map<number, Field[]>();
    for (const t of rows('app_types')) {
      const app = appIds.get(Number(t.app_id));
      const fields = fieldList.safeParse(json(t.fields, []));
      const name = z.string().trim().min(1).max(60).safeParse(t.name);
      if (!app || !fields.success || !name.success) continue;
      const titleField = fields.data.some((f) => f.key === t.title_field && f.type === 'text') ? String(t.title_field) : null;
      if (typeIds.has(Number(t.id))) continue;
      if ((db.prepare('SELECT COUNT(*) n FROM app_types WHERE app_id = ?').get(app) as { n: number }).n >= 10) continue;
      if (db.prepare('SELECT 1 FROM app_types WHERE app_id = ? AND name = ?').get(app, name.data)) continue;
      const id = (
        db
          .prepare('INSERT INTO app_types (workspace_id, app_id, name, fields, title_field, views, position) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
          .get(ws, app, name.data, JSON.stringify(fields.data), titleField, '[{"kind":"table"}]', Number(t.position) || 0) as { id: number }
      ).id;
      typeIds.set(Number(t.id), id);
      typeFields.set(id, fields.data);
    }
    const recordIds = new Map<number, number>();
    const pendingLinks: [number, Field[], Record<string, unknown>][] = [];
    for (const r of rows('app_records')) {
      const type = typeIds.get(Number(r.type_id));
      if (!type) continue;
      const fields = typeFields.get(type)!;
      const raw = json(r.data, {}) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const plain = fields.filter((f) => f.type !== 'link' && f.type !== 'person').map((f) => ({ ...f, required: false }));
      let data: Record<string, unknown>;
      try {
        data = validate(db, ws, plain, Object.fromEntries(plain.filter((f) => f.key in raw).map((f) => [f.key, raw[f.key]])), true);
      } catch {
        continue;
      }
      for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
      const id = Number(db.prepare('INSERT INTO app_records (workspace_id, type_id, data, position, created_by) VALUES (?, ?, ?, ?, ?)').run(ws, type, JSON.stringify(data), Number(r.position) || 0, userId).lastInsertRowid);
      recordIds.set(Number(r.id), id);
      pendingLinks.push([id, fields, raw]);
    }
    const tableOf = new Map(BUILTIN.map((b) => [b.key, b.table]));
    const remap = (ref: unknown) => {
      const m = /^([a-z]+):(\d+)$/.exec(String(ref));
      if (!m) return null;
      const id = m[1] === 'record' ? recordIds.get(Number(m[2])) : ids[tableOf.get(m[1]) ?? '']?.get(Number(m[2]));
      return id ? `${m[1]}:${id}` : null;
    };
    for (const [id, fields, raw] of pendingLinks) {
      const links = fields.filter((f) => f.type === 'link' && Array.isArray(raw[f.key]));
      if (!links.length) continue;
      const row = db.prepare('SELECT data FROM app_records WHERE id = ?').get(id) as { data: string };
      const data = JSON.parse(row.data);
      for (const f of links) {
        const refs = (raw[f.key] as unknown[]).slice(0, 50).map(remap).filter((x): x is string => !!x);
        if (refs.length) data[f.key] = refs;
      }
      db.prepare('UPDATE app_records SET data = ? WHERE id = ?').run(JSON.stringify(data), id);
    }
    const addLink = db.prepare('INSERT OR IGNORE INTO links (workspace_id, a, b, label, created_by) VALUES (?, ?, ?, ?, ?)');
    for (const l of rows('links').slice(0, 50_000)) {
      const a = remap(l.a);
      const b = remap(l.b);
      if (!a || !b || a === b) continue;
      const label = typeof l.label === 'string' ? l.label.slice(0, 60) : null;
      addLink.run(ws, a < b ? a : b, a < b ? b : a, label, userId);
    }
    return ws;
  })();
}

export function exchangeRouter(db: DB) {
  const r = Router();

  r.get('/export.json', (req, res) => {
    const data = dump(db, req.ws!.id);
    const name = String((data.workspace as any).name).replace(/[^\w-]+/g, '-').toLowerCase() || 'workspace';
    res.setHeader('Content-Disposition', `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.surge.json"`);
    res.json(data);
  });

  r.get('/export/:table.csv', (req, res) => {
    const table = req.params.table as Table;
    const cols = CSV[table];
    if (!cols) throw notFound();
    const sql =
      table === 'interviews'
        ? 'SELECT v.*, c.name AS contact_name FROM interviews v LEFT JOIN contacts c ON c.id = v.contact_id WHERE v.workspace_id = ? ORDER BY v.id'
        : `SELECT * FROM ${table} WHERE workspace_id = ? ORDER BY id`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${table}.csv"`);
    res.send(toCsv(db.prepare(sql).all(req.ws!.id) as any[], cols));
  });

  r.get('/export/docs/:id.md', (req, res) => {
    const d = db.prepare('SELECT title, body FROM docs WHERE id = ? AND workspace_id = ?').get(getId(req), req.ws!.id) as any;
    if (!d) throw notFound();
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${d.title.replace(/[^\w-]+/g, '-').toLowerCase() || 'doc'}.md"`);
    res.send(`# ${d.title}\n\n${d.body}`);
  });

  r.post('/import/:table', canEdit, (req, res) => {
    const table = req.params.table as (typeof IMPORTABLE)[number];
    if (!IMPORTABLE.includes(table)) throw notFound();
    const { csv } = z.object({ csv: z.string().min(1).max(900_000) }).parse(req.body);
    const rows = parseCsv(csv);
    if (rows.length > 5000) throw new HttpError(400, 'Up to 5000 rows at a time');
    const errors: { row: number; message: string }[] = [];
    let imported = 0;
    db.transaction(() => {
      rows.forEach((row, i) => {
        const r = TABLES[table].fields.safeParse(coerce(row));
        if (!r.success) {
          if (errors.length < 50) errors.push({ row: i + 2, message: r.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
          return;
        }
        insert(db, table, req.ws!.id, r.data);
        imported++;
      });
    })();
    log(db, req, table, null, 'import', `Imported ${imported} ${table} from CSV`);
    res.json({ imported, skipped: rows.length - imported, errors });
  });

  return r;
}
