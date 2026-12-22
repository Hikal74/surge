import { Router, type Request } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { canEdit, log } from '../access';
import { sha256, token } from '../auth';
import { limiter } from '../limit';
import { automationBody, check, fieldsOf, nextAt, type Engine, type Trigger } from '../automations';
import { getId, HttpError, notFound } from '../http';

type Row = { id: number; workspace_id: number; name: string; enabled: number; trigger: string; conditions: string; steps: string; state: string; created_by: number | null; hook_hint: string | null; paused_reason: string | null; next_at: string | null };

const HOOK = /^srh_[A-Za-z0-9_-]{43}$/;

export function automationsRouter(db: DB, eng: Engine) {
  const r = Router();
  const get = (ws: number, id: number) => db.prepare('SELECT * FROM automations WHERE id = ? AND workspace_id = ?').get(id, ws) as Row | undefined;
  const shape = (a: Row) => {
    const last = db.prepare('SELECT status, cause, created_at FROM automation_runs WHERE automation_id = ? ORDER BY id DESC LIMIT 1').get(a.id);
    const counts = db.prepare("SELECT COUNT(*) total, SUM(status = 'failed') failed FROM automation_runs WHERE automation_id = ?").get(a.id) as any;
    const by = a.created_by ? (db.prepare('SELECT name FROM users WHERE id = ?').get(a.created_by) as { name: string } | undefined)?.name : null;
    return {
      id: a.id,
      name: a.name,
      enabled: !!a.enabled,
      trigger: JSON.parse(a.trigger),
      conditions: JSON.parse(a.conditions),
      steps: JSON.parse(a.steps),
      hook_hint: a.hook_hint,
      paused_reason: a.paused_reason,
      next_at: a.next_at,
      created_by: by ?? null,
      last: last ?? null,
      runs: counts.total ?? 0,
      failed: counts.failed ?? 0,
    };
  };

  r.get('/automations', (req, res) => {
    res.json((db.prepare('SELECT * FROM automations WHERE workspace_id = ? ORDER BY id').all(req.ws!.id) as Row[]).map(shape));
  });

  r.get('/automations/fields', (req, res) => {
    const kind = z.string().max(30).parse(req.query.kind);
    res.json(fieldsOf(db, req.ws!.id, kind));
  });

  r.get('/automations/:id', (req, res) => {
    const a = get(req.ws!.id, getId(req));
    if (!a) throw notFound();
    res.json(shape(a));
  });

  r.get('/automations/:id/runs', (req, res) => {
    const a = get(req.ws!.id, getId(req));
    if (!a) throw notFound();
    const rows = db.prepare('SELECT id, status, cause, steps, ms, created_at FROM automation_runs WHERE automation_id = ? ORDER BY id DESC LIMIT 100').all(a.id) as any[];
    res.json(rows.map((x) => ({ ...x, steps: JSON.parse(x.steps) })));
  });

  const save = (req: Request) => {
    const b = automationBody.parse(req.body);
    check(db, req.ws!.id, b, req.ws!.role);
    const next = nextAt(b.trigger as Trigger, new Date());
    return { b, next };
  };

  r.post('/automations', canEdit, (req, res) => {
    if ((db.prepare('SELECT COUNT(*) n FROM automations WHERE workspace_id = ?').get(req.ws!.id) as any).n >= 100) throw new HttpError(400, 'At most 100 automations per workspace');
    const { b, next } = save(req);
    const id = Number(
      db
        .prepare('INSERT INTO automations (workspace_id, name, enabled, trigger, conditions, steps, next_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(req.ws!.id, b.name, b.enabled ? 1 : 0, JSON.stringify(b.trigger), JSON.stringify(b.conditions), JSON.stringify(b.steps), next, req.user!.id).lastInsertRowid,
    );
    log(db, req, 'automation', id, 'create', `Set up the automation “${b.name}”`);
    res.status(201).json(shape(get(req.ws!.id, id)!));
  });

  r.put('/automations/:id', canEdit, (req, res) => {
    const a = get(req.ws!.id, getId(req));
    if (!a) throw notFound();
    const { b, next } = save(req);
    const hookKept = b.trigger.type === 'webhook';
    db.prepare(
      `UPDATE automations SET name = ?, enabled = ?, trigger = ?, conditions = ?, steps = ?, next_at = ?, created_by = ?, paused_reason = NULL, state = '{}',
       hook_hash = CASE WHEN ? THEN hook_hash END, hook_hint = CASE WHEN ? THEN hook_hint END, updated_at = datetime('now') WHERE id = ?`,
    ).run(b.name, b.enabled ? 1 : 0, JSON.stringify(b.trigger), JSON.stringify(b.conditions), JSON.stringify(b.steps), next, req.user!.id, hookKept ? 1 : 0, hookKept ? 1 : 0, a.id);
    log(db, req, 'automation', a.id, 'update', `Changed the automation “${b.name}”`);
    res.json(shape(get(req.ws!.id, a.id)!));
  });

  r.patch('/automations/:id', canEdit, (req, res) => {
    const a = get(req.ws!.id, getId(req));
    if (!a) throw notFound();
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    if (enabled) check(db, req.ws!.id, automationBody.parse({ name: a.name, trigger: JSON.parse(a.trigger), conditions: JSON.parse(a.conditions), steps: JSON.parse(a.steps) }), req.ws!.role);
    db.prepare("UPDATE automations SET enabled = ?, created_by = CASE WHEN ? THEN ? ELSE created_by END, paused_reason = NULL, next_at = ?, updated_at = datetime('now') WHERE id = ?").run(
      enabled ? 1 : 0,
      enabled ? 1 : 0,
      req.user!.id,
      enabled ? nextAt(JSON.parse(a.trigger), new Date()) : null,
      a.id,
    );
    log(db, req, 'automation', a.id, 'update', `${enabled ? 'Turned on' : 'Paused'} the automation “${a.name}”`);
    res.json(shape(get(req.ws!.id, a.id)!));
  });

  r.delete('/automations/:id', canEdit, (req, res) => {
    const a = get(req.ws!.id, getId(req));
    if (!a) throw notFound();
    db.prepare('DELETE FROM automations WHERE id = ?').run(a.id);
    log(db, req, 'automation', a.id, 'delete', `Removed the automation “${a.name}”`);
    res.status(204).end();
  });

  r.post('/automations/:id/run', canEdit, (req, res) => {
    const a = get(req.ws!.id, getId(req));
    if (!a) throw notFound();
    const t = JSON.parse(a.trigger) as Trigger;
    if (t.type === 'change' || t.type === 'metric') throw new HttpError(400, 'This automation runs when something changes, not by hand');
    eng.start(a, `Run by ${req.user!.name}`, { actor: req.user!.name, actorId: req.user!.id });
    res.status(202).json({ ok: true });
  });

  r.post('/automations/:id/hook', canEdit, (req, res) => {
    const a = get(req.ws!.id, getId(req));
    if (!a) throw notFound();
    if ((JSON.parse(a.trigger) as Trigger).type !== 'webhook') throw new HttpError(400, 'Only webhook automations have an address');
    const secret = `srh_${token()}`;
    db.prepare('UPDATE automations SET hook_hash = ?, hook_hint = ? WHERE id = ?').run(sha256(secret), secret.slice(-4), a.id);
    log(db, req, 'automation', a.id, 'update', `Made a new webhook address for “${a.name}”`);
    res.status(201).json({ token: secret, path: `/api/hooks/${secret}` });
  });

  return r;
}

export function hooksRouter(db: DB, eng: Engine) {
  const r = Router();
  const wrong = limiter(db, 'hook-fail', 20, 15 * 60_000, 'Too many wrong addresses. Try again later.');
  const perHook = limiter(db, 'hook', 60, 60_000, 'Too many calls. Slow down.');
  const find = db.prepare("SELECT * FROM automations WHERE hook_hash = ? AND json_extract(trigger, '$.type') = 'webhook'");
  r.post('/:token', (req, res) => {
    const ip = req.ip ?? '?';
    wrong.check(ip);
    const a = HOOK.test(req.params.token) ? (find.get(sha256(req.params.token)) as Row | undefined) : undefined;
    if (!a) {
      wrong.hit(ip);
      throw notFound();
    }
    if (Number(req.headers['content-length'] ?? 0) > 16_384) throw new HttpError(413, 'Send at most 16 KB');
    perHook.check(String(a.id));
    perHook.hit(String(a.id));
    if (!a.enabled) throw new HttpError(409, 'This automation is paused');
    const payload = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    eng.start(a, 'Called from outside', { payload, kind: 'webhook' });
    res.status(202).json({ ok: true });
  });
  return r;
}
