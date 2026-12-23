import type { NextFunction, Request, Response } from 'express';
import type { DB } from './db';
import { getId, HttpError } from './http';
import { bus } from './bus';

const RANK = { viewer: 0, editor: 1, owner: 2 } as const;

export function workspaceAccess(db: DB) {
  const find = db.prepare('SELECT role FROM members WHERE workspace_id = ? AND user_id = ?');
  return (req: Request, _res: Response, next: NextFunction) => {
    const id = getId(req, 'wid');
    const m = find.get(id, req.user!.id) as { role: 'owner' | 'editor' | 'viewer' } | undefined;
    if (!m) return next(new HttpError(404, 'Workspace not found'));
    const cap = req.key ? (req.key.scope === 'write' ? 'editor' : 'viewer') : 'owner';
    req.ws = { id, role: RANK[m.role] > RANK[cap] ? cap : m.role };
    next();
  };
}

export const canEdit = (req: Request, _res: Response, next: NextFunction) => {
  if (req.ws?.role === 'viewer') return next(new HttpError(403, 'Viewers cannot change things'));
  next();
};

export const ownerOnly = (req: Request, _res: Response, next: NextFunction) => {
  if (req.ws?.role !== 'owner') return next(new HttpError(403, 'Only the owner can do this'));
  next();
};

export type Actor = { ws: number; user: number | null; source: 'user' | 'key' | 'automation' | 'connector'; depth?: number; automation?: number };

export function log(db: DB, req: Request, entity: string, entityId: number | null, action: string, summary: string, data?: unknown) {
  record(db, { ws: req.ws!.id, user: req.user?.id ?? null, source: req.key ? 'key' : 'user' }, entity, entityId, action, summary, data);
}

export function record(db: DB, a: Actor, entity: string, entityId: number | null, action: string, summary: string, data?: unknown) {
  const stored = a.automation ? { ...(data as object | undefined), automation: a.automation } : data;
  const row = db
    .prepare('INSERT INTO activity (workspace_id, user_id, entity, entity_id, action, summary, source, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, created_at')
    .get(a.ws, a.user, entity, entityId, action, summary, a.source, stored === undefined ? null : JSON.stringify(stored)) as { id: number; created_at: string };
  if (action === 'delete' && entityId != null) forget(db, a.ws, entity === 'app' ? null : `${entity}:${entityId}`);
  bus.emit(db, { id: row.id, ws: a.ws, user: a.user, entity, entityId, action, summary, source: a.source, at: row.created_at, data: stored, depth: a.depth ?? 0, automation: a.automation });
}

export function forget(db: DB, ws: number, ref: string | null) {
  if (ref) {
    db.prepare('DELETE FROM comments WHERE workspace_id = ? AND ref = ?').run(ws, ref);
    db.prepare('DELETE FROM notifications WHERE workspace_id = ? AND ref = ?').run(ws, ref);
    db.prepare('DELETE FROM links WHERE workspace_id = ? AND (a = ? OR b = ?)').run(ws, ref, ref);
    return;
  }
  const gone = "ref LIKE 'record:%' AND CAST(substr(ref, 8) AS INTEGER) NOT IN (SELECT id FROM app_records WHERE workspace_id = ?)";
  db.prepare(`DELETE FROM comments WHERE workspace_id = ? AND ${gone}`).run(ws, ws);
  db.prepare(`DELETE FROM notifications WHERE workspace_id = ? AND ${gone}`).run(ws, ws);
  for (const col of ['a', 'b']) db.prepare(`DELETE FROM links WHERE workspace_id = ? AND ${col} LIKE 'record:%' AND CAST(substr(${col}, 8) AS INTEGER) NOT IN (SELECT id FROM app_records WHERE workspace_id = ?)`).run(ws, ws);
}

export function notify(db: DB, ws: number, actor: number | null, users: Iterable<number>, kind: 'mention' | 'reply' | 'assign' | 'automation', ref: string | null, summary: string) {
  const member = db.prepare('SELECT 1 FROM members WHERE workspace_id = ? AND user_id = ?');
  const add = db.prepare('INSERT INTO notifications (workspace_id, user_id, actor_id, kind, ref, summary) VALUES (?, ?, ?, ?, ?, ?) RETURNING id, created_at');
  for (const u of new Set(users)) {
    if (u === actor || !member.get(ws, u)) continue;
    const row = add.get(ws, u, actor, kind, ref, summary.slice(0, 300)) as { id: number; created_at: string };
    bus.emit(db, { id: row.id, ws, user: actor, entity: 'inbox', entityId: row.id, action: kind, summary, source: 'user', at: row.created_at, to: u, ref: ref ?? undefined });
  }
}

export function ownedBy(db: DB, table: string, id: number | null | undefined, ws: number) {
  if (id == null) return;
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND workspace_id = ?`).get(id, ws)) throw new HttpError(400, `Unknown ${table.replace(/s$/, '')}`);
}

export function isMember(db: DB, userId: number | null | undefined, ws: number) {
  if (userId == null) return;
  if (!db.prepare('SELECT 1 FROM members WHERE user_id = ? AND workspace_id = ?').get(userId, ws)) throw new HttpError(400, 'Assignee is not in this workspace');
}

export function createWorkspace(db: DB, userId: number, b: { name: string; tagline: string | null; stage: string; currency: string; cash: number; cash_on: string | null }) {
  return db.transaction(() => {
    const id = Number(
      db.prepare('INSERT INTO workspaces (name, tagline, stage, currency, cash, cash_on) VALUES (?, ?, ?, ?, ?, ?)').run(b.name, b.tagline, b.stage, b.currency, b.cash, b.cash_on).lastInsertRowid,
    );
    db.prepare("INSERT INTO members (workspace_id, user_id, role) VALUES (?, ?, 'owner')").run(id, userId);
    db.prepare("INSERT INTO activity (workspace_id, user_id, entity, entity_id, action, summary) VALUES (?, ?, 'workspace', ?, 'create', ?)").run(id, userId, id, `Created ${b.name}`);
    return id;
  })();
}
