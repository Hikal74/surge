import { Router, type Request } from 'express';
import { z } from 'zod';
import type { DB } from './db';
import { canEdit, log } from './access';
import { getId, like, listQuery, notFound, sortClause, Where } from './http';

type Row = Record<string, any>;

export type Spec = {
  table: string;
  alias: string;
  entity: string;
  schema: z.ZodObject;
  select?: string;
  sort: Record<string, string>;
  defaultSort: string;
  search?: string[];
  filters?: Record<string, string>;
  name: (row: Row) => string;
  check?: (db: DB, ws: number, body: Row) => void;
  beforeWrite?: (body: Row, existing?: Row) => Row;
  shape?: (row: Row) => Row;
  afterWrite?: (req: Request, row: Row, existing?: Row) => void;
};

export function crud(db: DB, spec: Spec, r = Router()) {
  const { table, alias: a, entity } = spec;
  const select = spec.select ?? `SELECT ${a}.* FROM ${table} ${a}`;
  const shape = spec.shape ?? ((x: Row) => x);
  const get = (ws: number, id: number) => {
    const row = db.prepare(`${select} WHERE ${a}.workspace_id = ? AND ${a}.id = ?`).get(ws, id) as Row | undefined;
    return row && shape(row);
  };
  const filterQuery = z.record(z.string(), z.string().max(200));

  r.get('/', (req, res) => {
    const q = listQuery.parse(req.query);
    const extra = filterQuery.parse(req.query);
    const w = new Where().add(`${a}.workspace_id = ?`, req.ws!.id);
    if (q.q && spec.search?.length) w.add(`(${spec.search.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`, ...spec.search.map(() => like(q.q!)));
    for (const [key, col] of Object.entries(spec.filters ?? {})) {
      const v = extra[key];
      if (v === undefined || v === '') continue;
      if (v === 'none') w.add(`${col} IS NULL`);
      else {
        const vals = v.split(',').slice(0, 20);
        w.add(`${col} IN (${vals.map(() => '?').join(',')})`, ...vals);
      }
    }
    const order = sortClause(q.sort, spec.sort, spec.defaultSort);
    const total = (db.prepare(`SELECT COUNT(*) n FROM (${select} ${w})`).get(...w.params) as { n: number }).n;
    const items = db
      .prepare(`${select} ${w} ORDER BY ${order}, ${a}.id DESC LIMIT ? OFFSET ?`)
      .all(...w.params, q.pageSize, (q.page - 1) * q.pageSize) as Row[];
    res.json({ items: items.map(shape), total, page: q.page, pageSize: q.pageSize });
  });

  r.get('/:id', (req, res) => {
    const row = get(req.ws!.id, getId(req));
    if (!row) throw notFound();
    res.json(row);
  });

  const write = (req: Request, body: Row, existing?: Row) => {
    spec.check?.(db, req.ws!.id, body);
    return spec.beforeWrite ? spec.beforeWrite(body, existing) : body;
  };

  r.post('/', canEdit, (req, res) => {
    const body = write(req, spec.schema.parse(req.body));
    const cols = Object.keys(body);
    const id = Number(
      db
        .prepare(`INSERT INTO ${table} (workspace_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`)
        .run(req.ws!.id, ...cols.map((c) => body[c])).lastInsertRowid,
    );
    const row = get(req.ws!.id, id)!;
    log(db, req, entity, id, 'create', `Added ${spec.name(row)}`);
    spec.afterWrite?.(req, row);
    res.status(201).json(row);
  });

  r.patch('/:id', canEdit, (req, res) => {
    const id = getId(req);
    const existing = get(req.ws!.id, id);
    if (!existing) throw notFound();
    const body = write(req, spec.schema.partial().parse(req.body), existing);
    const cols = Object.keys(body).filter((c) => body[c] !== undefined);
    if (cols.length) {
      db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?`).run(
        ...cols.map((c) => body[c]),
        id,
        req.ws!.id,
      );
    }
    const row = get(req.ws!.id, id)!;
    const changed: Row = {};
    for (const c of cols) {
      if (JSON.stringify(existing[c]) === JSON.stringify(row[c])) continue;
      const short = (v: unknown) => (typeof v === 'string' && v.length > 300 ? `${v.slice(0, 300)}…` : v ?? null);
      changed[c] = { from: short(existing[c]), to: short(row[c]) };
    }
    log(db, req, entity, id, 'update', `Updated ${spec.name(row)}`, Object.keys(changed).length ? { changed } : undefined);
    spec.afterWrite?.(req, row, existing);
    res.json(row);
  });

  r.delete('/:id', canEdit, (req, res) => {
    const id = getId(req);
    const existing = get(req.ws!.id, id);
    if (!existing) throw notFound();
    db.prepare(`DELETE FROM ${table} WHERE id = ? AND workspace_id = ?`).run(id, req.ws!.id);
    log(db, req, entity, id, 'delete', `Deleted ${spec.name(existing)}`);
    res.status(204).end();
  });

  return r;
}
