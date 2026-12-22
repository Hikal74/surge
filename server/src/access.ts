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

export function log(db: DB, req: Request, entity: string, entityId: number | null, action: string, summary: string, data?: unknown) {
  const source = req.key ? 'key' : 'user';
  const row = db
    .prepare('INSERT INTO activity (workspace_id, user_id, entity, entity_id, action, summary, source, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, created_at')
    .get(req.ws!.id, req.user?.id ?? null, entity, entityId, action, summary, source, data === undefined ? null : JSON.stringify(data)) as { id: number; created_at: string };
  bus.emit({ id: row.id, ws: req.ws!.id, user: req.user?.id ?? null, entity, entityId, action, summary, source, at: row.created_at });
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
