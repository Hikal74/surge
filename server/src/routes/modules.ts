import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { canEdit, isMember, log, notify, ownedBy } from '../access';
import { crud } from '../crud';
import { day, getId, HttpError, notFound, optionalDay, ref, text, title } from '../http';

const score = z.number().int().min(0).max(5);
const money = z.number().finite().min(0).max(1e13);

const blocks = z.record(z.string().max(30), z.string().max(4000)).transform((b) => JSON.stringify(b));

const when = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Use date and time');

export const contactFields = z.object({
  name: title(120),
  company: text(120),
  title: text(120),
  email: z.email().max(200).nullish().or(z.literal('')).transform((v) => v || null),
  phone: text(40),
  segment: text(80),
  stage: z.enum(['lead', 'interviewed', 'pilot', 'customer', 'lost']).default('lead'),
  notes: text(4000),
});

export const hypothesisFields = z.object({
  statement: title(500),
  kind: z.enum(['problem', 'solution', 'pricing', 'channel', 'other']).default('problem'),
  status: z.enum(['untested', 'testing', 'validated', 'invalidated']).default('untested'),
});

export const interviewFields = z.object({
  contact_id: ref,
  held_on: day,
  channel: z.enum(['call', 'in_person', 'video', 'chat']).default('call'),
  summary: text(8000),
  pains: text(4000),
  quotes: text(4000),
  signal: z.enum(['strong', 'weak', 'none']).default('none'),
});

export const experimentFields = z.object({
  hypothesis_id: ref,
  title: title(),
  method: text(2000),
  metric: text(120),
  target: z.number().finite().nullish().transform((v) => v ?? null),
  result: z.number().finite().nullish().transform((v) => v ?? null),
  status: z.enum(['planned', 'running', 'done']).default('planned'),
  outcome: z.enum(['win', 'loss', 'inconclusive']).nullish().transform((v) => v ?? null),
  starts_on: optionalDay,
  ends_on: optionalDay,
  learnings: text(4000),
});

export const milestoneFields = z.object({
  title: title(),
  description: text(4000),
  due_on: optionalDay,
  status: z.enum(['planned', 'active', 'done']).default('planned'),
});

export const taskFields = z.object({
  title: title(300),
  notes: text(8000),
  status: z.enum(['todo', 'doing', 'done']).default('todo'),
  priority: z.number().int().min(0).max(3).default(0),
  due_on: optionalDay,
  milestone_id: ref,
  assignee_id: ref,
  position: z.number().finite().default(() => Date.now()),
});

export const eventFields = z.object({
  title: title(),
  kind: z.enum(['meeting', 'deadline', 'launch', 'other']).default('meeting'),
  starts_at: when,
  ends_at: when.nullish().transform((v) => v ?? null),
  location: text(200),
  notes: text(4000),
});

export const metricFields = z.object({
  name: title(80),
  unit: z.enum(['count', 'currency', 'percent']).default('count'),
  goal: z.number().finite().nullish().transform((v) => v ?? null),
  direction: z.enum(['up', 'down']).default('up'),
});

export const transactionFields = z.object({
  on_date: day,
  kind: z.enum(['income', 'expense']),
  amount: money.positive('Must be above zero'),
  category: title(60),
  note: text(500),
  recurring: z.boolean().default(false).transform((v) => (v ? 1 : 0)),
});

export const investorFields = z.object({
  name: title(120),
  firm: text(120),
  kind: z.enum(['angel', 'vc', 'accelerator', 'grant', 'other']).default('angel'),
  stage: z.enum(['target', 'contacted', 'meeting', 'diligence', 'committed', 'passed']).default('target'),
  amount: money.nullish().transform((v) => v ?? null),
  email: z.email().max(200).nullish().or(z.literal('')).transform((v) => v || null),
  link: z.url({ protocol: /^https?$/ }).max(500).nullish().or(z.literal('')).transform((v) => v || null),
  next_step: text(300),
  next_on: optionalDay,
  notes: text(4000),
});

export const docFields = z.object({
  title: title(),
  body: z.string().max(200_000).default(''),
  emoji: z.string().max(8).nullish().transform((v) => v || null),
  parent_id: ref,
  position: z.number().finite().default(() => Date.now()),
});

export const canvasFields = z.object({ kind: z.enum(['lean', 'bmc']), title: title(120), blocks: blocks.default('{}') });

export const ideaFields = z.object({
  title: title(),
  problem: text(4000),
  solution: text(4000),
  audience: text(1000),
  status: z.enum(['new', 'exploring', 'validated', 'parked', 'killed']).default('new'),
  pain: score.default(0),
  market: score.default(0),
  edge: score.default(0),
  feasibility: score.default(0),
  passion: score.default(0),
});

export const ideas = (db: DB) =>
  crud(db, {
    table: 'ideas',
    alias: 'i',
    entity: 'idea',
    schema: ideaFields,
    select: 'SELECT i.*, (i.pain + i.market + i.edge + i.feasibility + i.passion) * 4 AS score FROM ideas i',
    sort: { score: 'score', title: 'i.title', updated: 'i.updated_at', created: 'i.created_at' },
    defaultSort: '-score',
    search: ['i.title', 'i.problem', 'i.audience'],
    filters: { status: 'i.status' },
    name: (r) => `idea “${r.title}”`,
  });

export const contacts = (db: DB) =>
  crud(db, {
    table: 'contacts',
    alias: 'c',
    entity: 'contact',
    schema: contactFields,
    select: `SELECT c.*, (SELECT COUNT(*) FROM interviews x WHERE x.contact_id = c.id) AS interviews,
      (SELECT MAX(held_on) FROM interviews x WHERE x.contact_id = c.id) AS last_interview FROM contacts c`,
    sort: { name: 'c.name', company: 'c.company', stage: 'c.stage', updated: 'c.updated_at', interviews: 'interviews' },
    defaultSort: 'name',
    search: ['c.name', 'c.company', 'c.email', 'c.segment'],
    filters: { stage: 'c.stage', segment: 'c.segment' },
    name: (r) => `contact ${r.name}`,
  });

export const hypotheses = (db: DB) =>
  crud(db, {
    table: 'hypotheses',
    alias: 'h',
    entity: 'hypothesis',
    schema: hypothesisFields,
    select: `SELECT h.*,
      (SELECT COUNT(*) FROM evidence e WHERE e.hypothesis_id = h.id AND e.verdict = 'supports') AS supports,
      (SELECT COUNT(*) FROM evidence e WHERE e.hypothesis_id = h.id AND e.verdict = 'refutes') AS refutes,
      (SELECT COUNT(*) FROM experiments x WHERE x.hypothesis_id = h.id) AS experiments FROM hypotheses h`,
    sort: { statement: 'h.statement', status: 'h.status', updated: 'h.updated_at', evidence: 'supports + refutes' },
    defaultSort: '-updated',
    search: ['h.statement'],
    filters: { status: 'h.status', kind: 'h.kind' },
    name: (r) => `hypothesis “${r.statement.slice(0, 60)}”`,
  });

export function interviews(db: DB) {
  const r = Router();
  const evidenceOf = (id: number) =>
    db.prepare('SELECT e.hypothesis_id, e.verdict, h.statement FROM evidence e JOIN hypotheses h ON h.id = e.hypothesis_id WHERE e.interview_id = ?').all(id);

  r.put('/:id/evidence', canEdit, (req, res) => {
    const id = getId(req);
    if (!db.prepare('SELECT 1 FROM interviews WHERE id = ? AND workspace_id = ?').get(id, req.ws!.id)) throw notFound();
    const items = z.array(z.object({ hypothesis_id: z.number().int().positive(), verdict: z.enum(['supports', 'refutes']) })).max(50).parse(req.body);
    for (const e of items) ownedBy(db, 'hypotheses', e.hypothesis_id, req.ws!.id);
    db.transaction(() => {
      db.prepare('DELETE FROM evidence WHERE interview_id = ?').run(id);
      const ins = db.prepare('INSERT INTO evidence (interview_id, hypothesis_id, verdict) VALUES (?, ?, ?)');
      for (const e of items) ins.run(id, e.hypothesis_id, e.verdict);
    })();
    log(db, req, 'interview', id, 'update', `Linked ${items.length} hypothesis(es) to an interview`);
    res.json(evidenceOf(id));
  });

  return crud(
    db,
    {
      table: 'interviews',
      alias: 'v',
      entity: 'interview',
      schema: interviewFields,
      select: 'SELECT v.*, c.name AS contact_name, c.company AS contact_company FROM interviews v LEFT JOIN contacts c ON c.id = v.contact_id',
      sort: { held_on: 'v.held_on', signal: 'v.signal', contact: 'c.name' },
      defaultSort: '-held_on',
      search: ['v.summary', 'v.pains', 'v.quotes', 'c.name'],
      filters: { signal: 'v.signal', contact: 'v.contact_id' },
      name: (x) => `interview${x.contact_name ? ` with ${x.contact_name}` : ''} on ${x.held_on}`,
      check: (db, ws, b) => ownedBy(db, 'contacts', b.contact_id, ws),
      shape: (x) => ({ ...x, evidence: evidenceOf(x.id) }),
    },
    r,
  );
}

export const experiments = (db: DB) =>
  crud(db, {
    table: 'experiments',
    alias: 'x',
    entity: 'experiment',
    schema: experimentFields,
    select: 'SELECT x.*, h.statement AS hypothesis FROM experiments x LEFT JOIN hypotheses h ON h.id = x.hypothesis_id',
    sort: { title: 'x.title', status: 'x.status', ends_on: 'x.ends_on', updated: 'x.updated_at' },
    defaultSort: '-updated',
    search: ['x.title', 'x.method', 'x.learnings'],
    filters: { status: 'x.status', outcome: 'x.outcome', hypothesis: 'x.hypothesis_id' },
    name: (x) => `experiment “${x.title}”`,
    check: (db, ws, b) => {
      ownedBy(db, 'hypotheses', b.hypothesis_id, ws);
      if (b.starts_on && b.ends_on && b.ends_on < b.starts_on) throw new HttpError(400, 'End date is before start date');
    },
  });

export const milestones = (db: DB) =>
  crud(db, {
    table: 'milestones',
    alias: 'm',
    entity: 'milestone',
    schema: milestoneFields,
    select: `SELECT m.*, (SELECT COUNT(*) FROM tasks t WHERE t.milestone_id = m.id) AS tasks,
      (SELECT COUNT(*) FROM tasks t WHERE t.milestone_id = m.id AND t.status = 'done') AS done FROM milestones m`,
    sort: { due_on: "COALESCE(m.due_on, '9999')", title: 'm.title', status: 'm.status' },
    defaultSort: 'due_on',
    search: ['m.title', 'm.description'],
    filters: { status: 'm.status' },
    name: (m) => `milestone “${m.title}”`,
  });

export const tasks = (db: DB) =>
  crud(db, {
    table: 'tasks',
    alias: 't',
    entity: 'task',
    schema: taskFields,
    select: 'SELECT t.*, m.title AS milestone, u.name AS assignee FROM tasks t LEFT JOIN milestones m ON m.id = t.milestone_id LEFT JOIN users u ON u.id = t.assignee_id',
    sort: { position: 't.position', due_on: "COALESCE(t.due_on, '9999')", priority: 't.priority', title: 't.title', updated: 't.updated_at' },
    defaultSort: 'position',
    search: ['t.title', 't.notes'],
    filters: { status: 't.status', milestone: 't.milestone_id', assignee: 't.assignee_id', priority: 't.priority' },
    name: (t) => `task “${t.title}”`,
    check: (db, ws, b) => {
      ownedBy(db, 'milestones', b.milestone_id, ws);
      isMember(db, b.assignee_id, ws);
    },
    beforeWrite: (b, old) => (b.status && b.status !== old?.status ? { ...b, done_at: b.status === 'done' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null } : b),
    afterWrite: (req, t, old) => {
      if (t.assignee_id && t.assignee_id !== old?.assignee_id) notify(db, req.ws!.id, req.user!.id, [t.assignee_id], 'assign', `task:${t.id}`, `${req.user!.name} gave you the task “${t.title}”`);
    },
  });

export const events = (db: DB) =>
  crud(db, {
    table: 'events',
    alias: 'e',
    entity: 'event',
    schema: eventFields,
    sort: { starts_at: 'e.starts_at', title: 'e.title' },
    defaultSort: 'starts_at',
    search: ['e.title', 'e.location', 'e.notes'],
    filters: { kind: 'e.kind' },
    name: (e) => `event “${e.title}”`,
    check: (_db, _ws, b) => {
      if (b.starts_at && b.ends_at && b.ends_at < b.starts_at) throw new HttpError(400, 'Ends before it starts');
    },
  });

export function metrics(db: DB) {
  const r = Router();
  const owned = (req: any) => {
    const id = getId(req);
    if (!db.prepare('SELECT 1 FROM metrics WHERE id = ? AND workspace_id = ?').get(id, req.ws.id)) throw notFound();
    return id;
  };

  r.get('/:id/points', (req, res) => {
    res.json(db.prepare('SELECT id, on_date, value FROM metric_points WHERE metric_id = ? ORDER BY on_date').all(owned(req)));
  });

  r.put('/:id/points', canEdit, (req, res) => {
    const id = owned(req);
    const b = z.object({ on_date: day, value: z.number().finite() }).parse(req.body);
    db.prepare('INSERT INTO metric_points (metric_id, on_date, value) VALUES (?, ?, ?) ON CONFLICT (metric_id, on_date) DO UPDATE SET value = excluded.value').run(id, b.on_date, b.value);
    db.prepare("UPDATE metrics SET updated_at = datetime('now') WHERE id = ?").run(id);
    log(db, req, 'metric', id, 'update', `Recorded ${b.value} for ${b.on_date}`);
    res.json(db.prepare('SELECT id, on_date, value FROM metric_points WHERE metric_id = ? ORDER BY on_date').all(id));
  });

  r.delete('/:id/points/:pid', canEdit, (req, res) => {
    const id = owned(req);
    if (!db.prepare('DELETE FROM metric_points WHERE id = ? AND metric_id = ?').run(getId(req, 'pid'), id).changes) throw notFound();
    res.status(204).end();
  });

  return crud(
    db,
    {
      table: 'metrics',
      alias: 'k',
      entity: 'metric',
      schema: metricFields,
      select: `SELECT k.*,
        (SELECT value FROM metric_points p WHERE p.metric_id = k.id ORDER BY on_date DESC LIMIT 1) AS latest,
        (SELECT value FROM metric_points p WHERE p.metric_id = k.id ORDER BY on_date DESC LIMIT 1 OFFSET 1) AS previous,
        (SELECT json_group_array(json_array(on_date, value)) FROM (SELECT on_date, value FROM metric_points p WHERE p.metric_id = k.id ORDER BY on_date DESC LIMIT 24)) AS spark
        FROM metrics k`,
      sort: { name: 'k.name', updated: 'k.updated_at' },
      defaultSort: 'name',
      search: ['k.name'],
      name: (k) => `metric ${k.name}`,
      shape: (k) => ({ ...k, spark: (JSON.parse(k.spark ?? '[]') as [string, number][]).reverse() }),
    },
    r,
  );
}

export const transactions = (db: DB) =>
  crud(db, {
    table: 'transactions',
    alias: 'x',
    entity: 'transaction',
    schema: transactionFields,
    sort: { on_date: 'x.on_date', amount: 'x.amount', category: 'x.category' },
    defaultSort: '-on_date',
    search: ['x.category', 'x.note'],
    filters: { kind: 'x.kind', category: 'x.category' },
    name: (x) => `${x.kind} ${x.amount} (${x.category})`,
    shape: (x) => ({ ...x, recurring: !!x.recurring }),
  });

export const investors = (db: DB) =>
  crud(db, {
    table: 'investors',
    alias: 'n',
    entity: 'investor',
    schema: investorFields,
    sort: { name: 'n.name', stage: 'n.stage', amount: 'n.amount', next_on: "COALESCE(n.next_on, '9999')", updated: 'n.updated_at' },
    defaultSort: '-updated',
    search: ['n.name', 'n.firm', 'n.notes'],
    filters: { stage: 'n.stage', kind: 'n.kind' },
    name: (n) => `investor ${n.name}`,
  });

export function docs(db: DB) {
  const r = Router();
  r.get('/tree', (req, res) => {
    res.json(db.prepare('SELECT id, parent_id, title, emoji, position, updated_at FROM docs WHERE workspace_id = ? ORDER BY position, id').all(req.ws!.id));
  });
  return crud(
    db,
    {
      table: 'docs',
      alias: 'd',
      entity: 'doc',
      schema: docFields,
      select: 'SELECT d.*, u.name AS editor FROM docs d LEFT JOIN users u ON u.id = d.updated_by',
      sort: { position: 'd.position', title: 'd.title', updated: 'd.updated_at' },
      defaultSort: 'position',
      search: ['d.title', 'd.body'],
      filters: { parent: 'd.parent_id' },
      name: (d) => `doc “${d.title}”`,
      check: (db, ws, b) => ownedBy(db, 'docs', b.parent_id, ws),
    },
    r,
  );
}

export function canvases(db: DB) {
  const r = Router();
  const owned = (req: any) => {
    const c = db.prepare('SELECT * FROM canvases WHERE id = ? AND workspace_id = ?').get(getId(req), req.ws.id) as any;
    if (!c) throw notFound();
    return c;
  };

  r.get('/:id/versions', (req, res) => {
    res.json(
      db
        .prepare('SELECT v.id, v.label, v.created_at, u.name AS author FROM canvas_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.canvas_id = ? ORDER BY v.id DESC')
        .all(owned(req).id),
    );
  });

  r.post('/:id/versions', canEdit, (req, res) => {
    const c = owned(req);
    const { label } = z.object({ label: title(80) }).parse(req.body);
    const id = Number(db.prepare('INSERT INTO canvas_versions (canvas_id, label, blocks, created_by) VALUES (?, ?, ?, ?)').run(c.id, label, c.blocks, req.user!.id).lastInsertRowid);
    log(db, req, 'canvas', c.id, 'update', `Saved version “${label}” of ${c.title}`);
    res.status(201).json({ id, label });
  });

  r.post('/:id/versions/:vid/restore', canEdit, (req, res) => {
    const c = owned(req);
    const v = db.prepare('SELECT * FROM canvas_versions WHERE id = ? AND canvas_id = ?').get(getId(req, 'vid'), c.id) as any;
    if (!v) throw notFound();
    db.prepare("UPDATE canvases SET blocks = ?, updated_at = datetime('now') WHERE id = ?").run(v.blocks, c.id);
    log(db, req, 'canvas', c.id, 'update', `Restored “${v.label}” on ${c.title}`);
    res.json({ ...c, blocks: JSON.parse(v.blocks) });
  });

  return crud(
    db,
    {
      table: 'canvases',
      alias: 'c',
      entity: 'canvas',
      schema: canvasFields,
      sort: { title: 'c.title', updated: 'c.updated_at' },
      defaultSort: '-updated',
      search: ['c.title'],
      filters: { kind: 'c.kind' },
      name: (c) => `canvas “${c.title}”`,
      beforeWrite: (b, old) => (old && b.kind && b.kind !== old.kind ? { ...b, kind: old.kind } : b),
      shape: (c) => ({ ...c, blocks: JSON.parse(c.blocks) }),
    },
    r,
  );
}
