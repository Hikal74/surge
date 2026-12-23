import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { DB } from './db';
import { log } from './access';
import { sha256, token } from './auth';
import { day, getId, HttpError, notFound, title } from './http';
import { bus } from './bus';
import { limiter } from './limit';

export type Scope = 'push' | 'read' | 'write';

declare global {
  namespace Express {
    interface Request {
      key?: { id: number; ws: number; scope: Scope };
    }
  }
}

const shape = /^srg_[\w-]{43}$/;
const denied = () => new HttpError(403, 'This key cannot do that');

export function bearer(db: DB) {
  const find = db.prepare(`
    SELECT k.id, k.workspace_id AS ws, k.scope, u.id AS uid, u.email, u.name FROM api_keys k JOIN users u ON u.id = k.user_id
    WHERE k.hash = ? AND (k.expires_at IS NULL OR k.expires_at > datetime('now'))`);
  const touch = db.prepare("UPDATE api_keys SET last_used_at = datetime('now') WHERE id = ? AND (last_used_at IS NULL OR last_used_at < datetime('now', '-1 minute'))");
  const fails = limiter(db, 'key-fail', 20, 15 * 60_000, 'Too many wrong keys. Try again later.');
  return (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header) return next();
    const ip = req.ip ?? '?';
    fails.check(ip);
    const m = /^Bearer (\S+)$/.exec(header);
    const row = m && shape.test(m[1]) ? (find.get(sha256(m[1])) as any) : undefined;
    if (!row) {
      fails.hit(ip);
      return next(new HttpError(401, 'Invalid or expired key'));
    }
    touch.run(row.id);
    req.user = { id: row.uid, email: row.email, name: row.name };
    req.key = { id: row.id, ws: row.ws, scope: row.scope };
    next();
  };
}

export const keyGuard = (req: Request, _res: Response, next: NextFunction) => {
  const k = req.key;
  if (!k) return next();
  const m = /^\/(\d+)(\/.*)?$/.exec(req.path);
  if (k.scope === 'push' || !m || Number(m[1]) !== k.ws) return next(denied());
  const rest = m[2] ?? '/';
  if (/^\/(members|invites|tokens|keys|stream|presence|inbox|channels|people|automations|insights|connectors|connections|spaces|ai|media|data)(\/|$)/.test(rest) || ((rest === '/' || rest === '') && req.method !== 'GET')) return next(denied());
  next();
};

const today = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};

const name = z.string().trim().min(1).max(80);
const pushBody = z
  .object({
    metric: name.optional(),
    value: z.number().finite().optional(),
    values: z.record(name, z.number().finite()).optional(),
    mode: z.enum(['set', 'add']).default('set'),
    on: day.optional(),
  })
  .refine((b) => (b.metric !== undefined && b.value !== undefined) !== (b.values !== undefined), 'Send metric and value, or values');

export function pushRouter(db: DB, opts: { pushOnly?: boolean } = {}) {
  const r = Router();
  const auth = bearer(db);
  const perKey = limiter(db, 'push', 1200, 60 * 60_000, 'Too many readings. Slow down.');
  const member = db.prepare("SELECT 1 FROM members WHERE workspace_id = ? AND user_id = ? AND role IN ('owner', 'editor')");
  const metric = db.prepare('SELECT id, name FROM metrics WHERE workspace_id = ? AND lower(name) = lower(?)');
  const upsert = db.prepare(`
    INSERT INTO metric_points (metric_id, on_date, value) VALUES (?, ?, ?)
    ON CONFLICT (metric_id, on_date) DO UPDATE SET value = CASE WHEN ? THEN metric_points.value + excluded.value ELSE excluded.value END
    RETURNING value`);
  const touched = db.prepare("UPDATE metrics SET updated_at = datetime('now') WHERE id = ?");

  r.post('/', auth, (req, res) => {
    const k = req.key;
    if (!k) throw new HttpError(401, 'Send a key: Authorization: Bearer srg_…');
    if (k.scope === 'read' || (opts.pushOnly && k.scope !== 'push')) throw denied();
    perKey.check(String(k.id));
    perKey.hit(String(k.id));
    if (!member.get(k.ws, req.user!.id)) throw denied();
    const b = pushBody.parse(req.body);
    const entries = b.values ? Object.entries(b.values) : [[b.metric!, b.value!] as [string, number]];
    if (entries.length > 20) throw new HttpError(400, 'At most 20 metrics at once');
    const on = b.on ?? today();
    const found = entries.map(([n, v]) => {
      const row = metric.get(k.ws, n) as { id: number; name: string } | undefined;
      if (!row) throw new HttpError(404, `No metric called “${n}”. Add it in Metrics first.`);
      return { row, v };
    });
    const saved = db.transaction(() =>
      found.map(({ row, v }) => {
        const { value } = upsert.get(row.id, on, v, b.mode === 'add' ? 1 : 0) as { value: number };
        touched.run(row.id);
        return { metric: row.name, on, value };
      }),
    )();
    for (const { row } of found) bus.emit(db, { id: 0, ws: k.ws, user: req.user!.id, entity: 'metric', entityId: row.id, action: 'push', summary: '', source: 'key', at: new Date().toISOString() });
    res.json({ saved });
  });

  return r;
}

const create = z.object({
  name: title(60),
  scope: z.enum(['push', 'read', 'write']),
  days: z.union([z.literal(30), z.literal(90), z.literal(365)]).nullish(),
});

export function keysRouter(db: DB, devices?: () => string | null) {
  const r = Router();
  const list = db.prepare(`
    SELECT k.id, k.name, k.scope, k.hint, k.expires_at, k.last_used_at, k.created_at, u.name AS made_by FROM api_keys k JOIN users u ON u.id = k.user_id
    WHERE k.workspace_id = ? ORDER BY k.created_at DESC, k.id DESC`);

  r.get('/', (req, res) => res.json({ keys: list.all(req.ws!.id), devices: devices?.() ?? null }));

  r.post('/', (req, res) => {
    const b = create.parse(req.body);
    if ((db.prepare('SELECT COUNT(*) n FROM api_keys WHERE workspace_id = ?').get(req.ws!.id) as any).n >= 20) throw new HttpError(400, 'At most 20 keys per workspace');
    const key = `srg_${token()}`;
    const id = Number(
      db
        .prepare(`INSERT INTO api_keys (workspace_id, user_id, name, scope, hash, hint, expires_at) VALUES (?, ?, ?, ?, ?, ?, ${b.days ? `datetime('now', '+${b.days} days')` : 'NULL'})`)
        .run(req.ws!.id, req.user!.id, b.name, b.scope, sha256(key), key.slice(-4)).lastInsertRowid,
    );
    log(db, req, 'key', id, 'create', `Created the key “${b.name}”`);
    res.status(201).json({ key, ...(db.prepare('SELECT id, name, scope, hint, expires_at, last_used_at, created_at FROM api_keys WHERE id = ?').get(id) as object) });
  });

  r.delete('/:id', (req, res) => {
    const id = getId(req);
    const row = db.prepare('SELECT name FROM api_keys WHERE id = ? AND workspace_id = ?').get(id, req.ws!.id) as { name: string } | undefined;
    if (!row) throw notFound();
    db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    log(db, req, 'key', id, 'delete', `Revoked the key “${row.name}”`);
    res.status(204).end();
  });

  return r;
}
