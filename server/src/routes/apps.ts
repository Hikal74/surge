import { Router, type Request } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { canEdit, forget, log, notify, ownerOnly } from '../access';
import { fieldList, validate, type Field } from '../fields';
import { find, kinds, resolve } from '../registry';
import { TEMPLATES } from '../templates';
import { getId, HttpError, notFound, text } from '../http';

const ICONS = /^[a-z][a-z-]{1,30}$/;
const COLORS = z.enum(['grey', 'sky', 'orchid', 'blush', 'navy', 'green', 'amber', 'red']);

const appBody = z.object({
  name: z.string().trim().min(1, 'Required').max(60),
  icon: z.string().regex(ICONS).default('squares'),
  color: COLORS.default('sky'),
  description: text(300),
});

const view = z.object({
  kind: z.enum(['table', 'board', 'calendar', 'gallery']),
  group: z.string().max(32).optional(),
  date: z.string().max(32).optional(),
});

const typeBody = z.object({
  name: z.string().trim().min(1, 'Required').max(60),
  fields: fieldList.default([{ key: 'name', name: 'Name', type: 'text', required: true }]),
  title_field: z.string().max(32).nullish(),
  views: z.array(view).max(8).default([{ kind: 'table' }]),
});

const LIMITS = { apps: 30, types: 10, records: 20000, bytes: 64_000 };

type TypeRow = { id: number; app_id: number; name: string; fields: string; title_field: string | null; views: string };

export function appsRouter(db: DB) {
  const r = Router();

  const app = (ws: number, id: number) => db.prepare('SELECT * FROM apps WHERE id = ? AND workspace_id = ?').get(id, ws) as any;
  const type = (ws: number, id: number) => {
    const t = db.prepare('SELECT * FROM app_types WHERE id = ? AND workspace_id = ?').get(id, ws) as TypeRow | undefined;
    return t ? { ...t, fields: JSON.parse(t.fields) as Field[], views: JSON.parse(t.views) } : undefined;
  };
  const record = (ws: number, id: number) => {
    const x = db.prepare('SELECT * FROM app_records WHERE id = ? AND workspace_id = ?').get(id, ws) as any;
    return x ? { ...x, data: JSON.parse(x.data) } : undefined;
  };
  const titleOf = (t: { name: string; title_field: string | null }, rec: { id: number; data: any }) =>
    (t.title_field && rec.data[t.title_field] != null ? String(rec.data[t.title_field]) : '') || `${t.name} #${rec.id}`;

  const checkType = (fields: Field[], titleField: string | null | undefined, views: z.infer<typeof view>[]) => {
    const keys = new Map(fields.map((f) => [f.key, f]));
    if (titleField && keys.get(titleField)?.type !== 'text') throw new HttpError(400, 'The title must be a text field');
    for (const v of views) {
      if (v.kind === 'board' && (!v.group || !['select'].includes(keys.get(v.group)?.type ?? ''))) throw new HttpError(400, 'A board needs a single-choice field to group by');
      if (v.kind === 'calendar' && (!v.date || !['date', 'datetime'].includes(keys.get(v.date)?.type ?? ''))) throw new HttpError(400, 'A calendar needs a date field');
    }
    return titleField ?? fields.find((f) => f.type === 'text')?.key ?? null;
  };

  const createType = (req: Request, appId: number, b: z.infer<typeof typeBody>, position = 0) => {
    const title = checkType(b.fields, b.title_field, b.views);
    return Number(
      db
        .prepare('INSERT INTO app_types (workspace_id, app_id, name, fields, title_field, views, position) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(req.ws!.id, appId, b.name, JSON.stringify(b.fields), title, JSON.stringify(b.views), position).lastInsertRowid,
    );
  };

  const tellAssigned = (req: Request, t: { name: string; title_field: string | null; fields: Field[] }, rec: { id: number; data: any }, before: Record<string, unknown> = {}) => {
    const people = t.fields.filter((f) => f.type === 'person' && rec.data[f.key] && rec.data[f.key] !== before[f.key]).map((f) => rec.data[f.key] as number);
    if (people.length) notify(db, req.ws!.id, req.user!.id, people, 'assign', `record:${rec.id}`, `${req.user!.name} put you on “${titleOf(t, rec)}” in ${t.name}`);
  };

  const appCount = (ws: number) => (db.prepare('SELECT COUNT(*) n FROM apps WHERE workspace_id = ?').get(ws) as any).n as number;

  const full = (ws: number, id: number) => {
    const a = app(ws, id);
    if (!a) return undefined;
    const types = (db.prepare('SELECT * FROM app_types WHERE app_id = ? ORDER BY position, id').all(id) as TypeRow[]).map((t) => ({
      ...t,
      fields: JSON.parse(t.fields),
      views: JSON.parse(t.views),
      count: (db.prepare('SELECT COUNT(*) n FROM app_records WHERE type_id = ?').get(t.id) as any).n,
    }));
    return { ...a, types };
  };

  r.get('/kinds', (req, res) => res.json(kinds(db, req.ws!.id)));

  r.get('/find', (req, res) => {
    const q = z.object({ kind: z.string().max(40), q: z.string().max(100).default('') }).parse(req.query);
    res.json(find(db, req.ws!.id, q.kind, q.q.trim()));
  });

  r.get('/resolve', (req, res) => {
    const refs = z.string().max(4000).default('').parse(req.query.refs).split(',').filter(Boolean).slice(0, 100);
    res.json(Object.fromEntries(refs.map((ref) => [ref, resolve(db, req.ws!.id, ref)])));
  });

  r.get('/templates', (_req, res) => res.json(TEMPLATES.map(({ key, name, icon, color, description, types }) => ({ key, name, icon, color, description, types: types.map((t) => t.name) }))));

  r.get('/apps', (req, res) => {
    const ids = db.prepare('SELECT id FROM apps WHERE workspace_id = ? ORDER BY position, id').all(req.ws!.id) as { id: number }[];
    res.json(ids.map((a) => full(req.ws!.id, a.id)));
  });

  r.get('/apps/:id', (req, res) => {
    const a = full(req.ws!.id, getId(req));
    if (!a) throw notFound();
    res.json(a);
  });

  r.post('/apps', canEdit, (req, res) => {
    const b = appBody.extend({ template: z.string().max(40).optional() }).parse(req.body);
    if (appCount(req.ws!.id) >= LIMITS.apps) throw new HttpError(400, `At most ${LIMITS.apps} apps per workspace`);
    const tpl = b.template ? TEMPLATES.find((t) => t.key === b.template) : undefined;
    if (b.template && !tpl) throw notFound('Template not found');
    let name = b.name;
    for (let n = 2; tpl && db.prepare('SELECT 1 FROM apps WHERE workspace_id = ? AND name = ?').get(req.ws!.id, name); n++) name = `${b.name.slice(0, 55)} ${n}`;
    const id = db.transaction(() => {
      const top = (db.prepare('SELECT COALESCE(MAX(position), 0) p FROM apps WHERE workspace_id = ?').get(req.ws!.id) as any).p;
      const appId = Number(
        db
          .prepare('INSERT INTO apps (workspace_id, name, icon, color, description, source, template, position, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(req.ws!.id, name, tpl?.icon ?? b.icon, tpl?.color ?? b.color, b.description ?? tpl?.description ?? null, tpl ? 'template' : 'custom', tpl?.key ?? null, top + 1, req.user!.id)
          .lastInsertRowid,
      );
      const types = tpl ? tpl.types.map((t) => typeBody.parse({ name: t.name, fields: t.fields, title_field: t.title, views: t.views })) : [typeBody.parse({ name: b.name })];
      types.forEach((t, i) => createType(req, appId, t, i));
      return appId;
    })();
    log(db, req, 'app', id, 'create', `Added the app “${name}”`);
    res.status(201).json(full(req.ws!.id, id));
  });

  r.patch('/apps/:id', canEdit, (req, res) => {
    const id = getId(req);
    if (!app(req.ws!.id, id)) throw notFound();
    const b = appBody.partial().extend({ position: z.number().finite().optional() }).parse(req.body);
    const cols = Object.entries(b).filter(([, v]) => v !== undefined);
    if (cols.length) db.prepare(`UPDATE apps SET ${cols.map(([k]) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...cols.map(([, v]) => v as any), id);
    const a = full(req.ws!.id, id)!;
    log(db, req, 'app', id, 'update', `Updated the app “${a.name}”`);
    res.json(a);
  });

  r.delete('/apps/:id', ownerOnly, (req, res) => {
    const id = getId(req);
    const a = app(req.ws!.id, id);
    if (!a) throw notFound();
    db.prepare('DELETE FROM apps WHERE id = ?').run(id);
    log(db, req, 'app', id, 'delete', `Removed the app “${a.name}”`);
    res.status(204).end();
  });

  r.post('/apps/:id/types', canEdit, (req, res) => {
    const id = getId(req);
    const a = app(req.ws!.id, id);
    if (!a) throw notFound();
    if ((db.prepare('SELECT COUNT(*) n FROM app_types WHERE app_id = ?').get(id) as any).n >= LIMITS.types) throw new HttpError(400, `At most ${LIMITS.types} tables per app`);
    const tid = createType(req, id, typeBody.parse(req.body), Date.now());
    log(db, req, 'app', id, 'update', `Added the table “${req.body.name}” to ${a.name}`);
    res.status(201).json(type(req.ws!.id, tid));
  });

  r.patch('/types/:tid', canEdit, (req, res) => {
    const tid = getId(req, 'tid');
    const t = type(req.ws!.id, tid);
    if (!t) throw notFound();
    const b = typeBody.partial().parse(req.body);
    const fields = b.fields ?? t.fields;
    const views = b.views ?? t.views;
    const title = checkType(fields, b.title_field === undefined ? (fields.some((f) => f.key === t.title_field) ? t.title_field : null) : b.title_field, views);
    db.transaction(() => {
      db.prepare("UPDATE app_types SET name = ?, fields = ?, title_field = ?, views = ?, updated_at = datetime('now') WHERE id = ?").run(
        b.name ?? t.name,
        JSON.stringify(fields),
        title,
        JSON.stringify(views),
        tid,
      );
      if (b.fields) {
        const before = new Map(t.fields.map((f) => [f.key, JSON.stringify(f)]));
        const changed = fields.filter((f) => before.get(f.key) !== JSON.stringify(f));
        const removed = t.fields.filter((f) => !fields.some((n) => n.key === f.key)).map((f) => f.key);
        if (changed.length || removed.length) {
          const rows = db.prepare('SELECT id, data FROM app_records WHERE type_id = ?').all(tid) as { id: number; data: string }[];
          const save = db.prepare('UPDATE app_records SET data = ? WHERE id = ?');
          for (const row of rows) {
            const data = JSON.parse(row.data);
            for (const k of removed) delete data[k];
            for (const f of changed) {
              if (!(f.key in data)) continue;
              try {
                Object.assign(data, validate(db, req.ws!.id, [{ ...f, required: false }], { [f.key]: data[f.key] }, true));
              } catch {
                delete data[f.key];
              }
            }
            save.run(JSON.stringify(data), row.id);
          }
        }
      }
    })();
    log(db, req, 'app', t.app_id, 'update', `Changed the table “${b.name ?? t.name}”`);
    res.json(type(req.ws!.id, tid));
  });

  r.delete('/types/:tid', ownerOnly, (req, res) => {
    const tid = getId(req, 'tid');
    const t = type(req.ws!.id, tid);
    if (!t) throw notFound();
    if ((db.prepare('SELECT COUNT(*) n FROM app_types WHERE app_id = ?').get(t.app_id) as any).n <= 1) throw new HttpError(400, 'An app needs at least one table');
    db.prepare('DELETE FROM app_types WHERE id = ?').run(tid);
    forget(db, req.ws!.id, null);
    log(db, req, 'app', t.app_id, 'update', `Removed the table “${t.name}”`);
    res.status(204).end();
  });

  r.get('/types/:tid/records', (req, res) => {
    const t = type(req.ws!.id, getId(req, 'tid'));
    if (!t) throw notFound();
    const q = z
      .object({
        q: z.string().trim().max(100).optional(),
        sort: z.string().max(40).optional(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(500).default(200),
      })
      .parse(req.query);
    const keys = new Set(t.fields.map((f) => f.key));
    const where = ['workspace_id = ?', 'type_id = ?'];
    const params: unknown[] = [req.ws!.id, t.id];
    if (q.q) {
      where.push("data LIKE ? ESCAPE '\\'");
      params.push(`%${q.q.replace(/[\\%_]/g, (m) => '\\' + m)}%`);
    }
    for (const [k, v] of Object.entries(req.query)) {
      if (!k.startsWith('f.')) continue;
      const key = k.slice(2);
      if (!keys.has(key) || typeof v !== 'string' || v.length > 200) throw new HttpError(400, `Cannot filter by ${key}`);
      if (v === 'none') where.push(`json_extract(data, '$.${key}') IS NULL`);
      else {
        const vals = v.split(',').slice(0, 20);
        where.push(`CAST(json_extract(data, '$.${key}') AS TEXT) IN (${vals.map(() => '?').join(',')})`);
        params.push(...vals);
      }
    }
    let order = 'position, id';
    if (q.sort) {
      const desc = q.sort.startsWith('-');
      const key = q.sort.replace(/^-/, '');
      if (key === 'created_at' || key === 'updated_at') order = `${key} ${desc ? 'DESC' : 'ASC'}, id`;
      else if (keys.has(key)) order = `json_extract(data, '$.${key}') IS NULL, json_extract(data, '$.${key}') ${desc ? 'DESC' : 'ASC'}, id`;
      else throw new HttpError(400, `Cannot sort by ${key}`);
    }
    const w = where.join(' AND ');
    const total = (db.prepare(`SELECT COUNT(*) n FROM app_records WHERE ${w}`).get(...(params as any[])) as any).n;
    const items = (db.prepare(`SELECT * FROM app_records WHERE ${w} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...(params as any[]), q.pageSize, (q.page - 1) * q.pageSize) as any[]).map(
      (x) => ({ ...x, data: JSON.parse(x.data) }),
    );
    res.json({ items, total, page: q.page, pageSize: q.pageSize });
  });

  r.post('/types/:tid/records', canEdit, (req, res) => {
    const t = type(req.ws!.id, getId(req, 'tid'));
    if (!t) throw notFound();
    if ((db.prepare('SELECT COUNT(*) n FROM app_records WHERE type_id = ?').get(t.id) as any).n >= LIMITS.records) throw new HttpError(400, 'This table is full');
    const data = validate(db, req.ws!.id, t.fields, req.body?.data ?? {}, false);
    const json = JSON.stringify(data);
    if (json.length > LIMITS.bytes) throw new HttpError(413, 'Too large');
    const top = (db.prepare('SELECT COALESCE(MAX(position), 0) p FROM app_records WHERE type_id = ?').get(t.id) as any).p;
    const id = Number(
      db.prepare('INSERT INTO app_records (workspace_id, type_id, data, position, created_by) VALUES (?, ?, ?, ?, ?)').run(req.ws!.id, t.id, json, top + 1, req.user!.id).lastInsertRowid,
    );
    const rec = record(req.ws!.id, id)!;
    log(db, req, 'record', id, 'create', `Added “${titleOf(t, rec)}” to ${t.name}`, { type: t.id });
    tellAssigned(req, t, rec);
    res.status(201).json(rec);
  });

  r.get('/records/:rid', (req, res) => {
    const rec = record(req.ws!.id, getId(req, 'rid'));
    if (!rec) throw notFound();
    res.json(rec);
  });

  r.patch('/records/:rid', canEdit, (req, res) => {
    const rid = getId(req, 'rid');
    const rec = record(req.ws!.id, rid);
    if (!rec) throw notFound();
    const t = type(req.ws!.id, rec.type_id)!;
    const b = z.object({ data: z.record(z.string(), z.unknown()).optional(), position: z.number().finite().optional() }).parse(req.body);
    const patch = b.data ? validate(db, req.ws!.id, t.fields, b.data, true) : {};
    const data = { ...rec.data, ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === null) delete data[k];
    const missing = t.fields.find((f) => f.required && (data[f.key] === undefined || data[f.key] === null));
    if (missing) throw Object.assign(new HttpError(400, 'Check the highlighted fields'), { fields: [{ path: missing.key, message: 'Required' }] });
    const json = JSON.stringify(data);
    if (json.length > LIMITS.bytes) throw new HttpError(413, 'Too large');
    db.prepare("UPDATE app_records SET data = ?, position = COALESCE(?, position), updated_at = datetime('now') WHERE id = ?").run(json, b.position ?? null, rid);
    const next = record(req.ws!.id, rid)!;
    const changed = Object.keys(patch).filter((k) => JSON.stringify(rec.data[k]) !== JSON.stringify(next.data[k]));
    if (changed.length || b.position !== undefined) {
      const names = changed.map((k) => t.fields.find((f) => f.key === k)?.name ?? k);
      log(db, req, 'record', rid, 'update', names.length ? `Changed ${names.join(', ')} on “${titleOf(t, next)}”` : `Moved “${titleOf(t, next)}”`, {
        type: t.id,
        changed: Object.fromEntries(changed.map((k) => [k, { from: rec.data[k] ?? null, to: next.data[k] ?? null }])),
      });
    }
    tellAssigned(req, t, next, rec.data);
    res.json(next);
  });

  r.delete('/records/:rid', canEdit, (req, res) => {
    const rid = getId(req, 'rid');
    const rec = record(req.ws!.id, rid);
    if (!rec) throw notFound();
    const t = type(req.ws!.id, rec.type_id)!;
    db.prepare('DELETE FROM app_records WHERE id = ?').run(rid);
    log(db, req, 'record', rid, 'delete', `Deleted “${titleOf(t, rec)}” from ${t.name}`, { type: t.id });
    res.status(204).end();
  });

  return r;
}
