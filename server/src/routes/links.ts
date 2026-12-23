import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { canEdit, log } from '../access';
import { resolve } from '../registry';
import { edges, neighbours, resolveMany } from '../graph';
import { getId, HttpError, notFound } from '../http';

const ref = z.string().max(40).regex(/^[a-z]+:\d{1,12}$/, 'Not a record');

export function linksRouter(db: DB) {
  const r = Router();

  r.get('/links', (req, res) => {
    const q = z.object({ ref }).parse(req.query);
    const ws = req.ws!.id;
    if (!resolve(db, ws, q.ref)) throw notFound();
    const list = neighbours(db, ws, q.ref);
    const names = resolveMany(db, ws, list.map((e) => e.other));
    res.json(
      list
        .filter((e) => names.has(e.other))
        .map((e) => {
          const x = names.get(e.other)!;
          return { id: e.id ?? null, ref: e.other, label: e.label, source: e.source, out: e.out, title: x.title, type: x.label, kind: x.kind, path: x.path, icon: x.icon };
        }),
    );
  });

  r.post('/links', canEdit, (req, res) => {
    const b = z.object({ a: ref, b: ref, label: z.string().trim().max(60).nullish() }).parse(req.body);
    const ws = req.ws!.id;
    if (b.a === b.b) throw new HttpError(400, 'A record cannot link to itself');
    const x = resolve(db, ws, b.a);
    const y = resolve(db, ws, b.b);
    if (!x || !y) throw notFound();
    if ((db.prepare('SELECT COUNT(*) n FROM links WHERE workspace_id = ?').get(ws) as any).n >= 50_000) throw new HttpError(400, 'This workspace has too many links');
    const [a, c] = b.a < b.b ? [b.a, b.b] : [b.b, b.a];
    if (db.prepare('SELECT 1 FROM links WHERE workspace_id = ? AND a = ? AND b = ?').get(ws, a, c)) throw new HttpError(409, 'These are already linked');
    const id = Number(db.prepare('INSERT INTO links (workspace_id, a, b, label, created_by) VALUES (?, ?, ?, ?, ?)').run(ws, a, c, b.label || null, req.user!.id).lastInsertRowid);
    log(db, req, 'link', id, 'create', `Linked “${x.title}” and “${y.title}”`, { a: b.a, b: b.b });
    res.status(201).json({ id });
  });

  r.delete('/links/:id', canEdit, (req, res) => {
    const l = db.prepare('SELECT * FROM links WHERE id = ? AND workspace_id = ?').get(getId(req), req.ws!.id) as { id: number; a: string; b: string } | undefined;
    if (!l) throw notFound();
    db.prepare('DELETE FROM links WHERE id = ?').run(l.id);
    const names = resolveMany(db, req.ws!.id, [l.a, l.b]);
    log(db, req, 'link', l.id, 'delete', `Unlinked “${names.get(l.a)?.title ?? l.a}” and “${names.get(l.b)?.title ?? l.b}”`);
    res.status(204).end();
  });

  r.get('/graph', (req, res) => {
    const ws = req.ws!.id;
    const all = edges(db, ws, 4000);
    const degree = new Map<string, number>();
    for (const e of all) for (const x of [e.a, e.b]) degree.set(x, (degree.get(x) ?? 0) + 1);
    const top = [...degree.entries()].sort((p, q) => q[1] - p[1]).slice(0, 500).map(([k]) => k);
    const names = resolveMany(db, ws, top);
    const nodes = top.filter((k) => names.has(k)).map((k) => ({ ...names.get(k)!, degree: degree.get(k)! }));
    const keep = new Set(nodes.map((n) => n.ref));
    const seen = new Set<string>();
    const list = all.filter((e) => {
      const k = e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`;
      if (!keep.has(e.a) || !keep.has(e.b) || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    res.json({ nodes, edges: list.map((e) => ({ a: e.a, b: e.b, label: e.label, source: e.source })) });
  });

  r.get('/insights', (req, res) => {
    const ws = req.ws!.id;
    const all = (sql: string, ...p: unknown[]) => db.prepare(sql).all(ws, ...(p as any[])) as any[];
    const one = (sql: string) => db.prepare(sql).get(ws) as any;
    res.json({
      days: all("SELECT date(created_at) AS day, COUNT(*) AS n, SUM(source = 'automation') AS auto FROM activity WHERE workspace_id = ? AND created_at >= date('now', '-83 days') GROUP BY day ORDER BY day"),
      areas: all("SELECT entity AS area, COUNT(*) AS n FROM activity WHERE workspace_id = ? AND created_at >= date('now', '-30 days') AND entity NOT IN ('key', 'link', 'comment') GROUP BY entity ORDER BY n DESC LIMIT 12"),
      people: all(
        "SELECT u.name, COUNT(*) AS n FROM activity a JOIN users u ON u.id = a.user_id JOIN members m ON m.user_id = u.id AND m.workspace_id = a.workspace_id WHERE a.workspace_id = ? AND a.created_at >= date('now', '-30 days') AND a.source = 'user' GROUP BY u.id ORDER BY n DESC LIMIT 12",
      ),
      sources: all("SELECT source, COUNT(*) AS n FROM activity WHERE workspace_id = ? AND created_at >= date('now', '-30 days') GROUP BY source"),
      runs: one("SELECT COUNT(*) AS total, COALESCE(SUM(status = 'ok'), 0) AS ok, COALESCE(SUM(status = 'failed'), 0) AS failed FROM automation_runs WHERE workspace_id = ? AND created_at >= date('now', '-30 days')"),
      apps: all(
        `SELECT a.id, a.name, a.icon, a.color, COUNT(r.id) AS records,
           SUM(r.created_at >= date('now', '-7 days')) AS week
         FROM apps a LEFT JOIN app_types t ON t.app_id = a.id LEFT JOIN app_records r ON r.type_id = t.id
         WHERE a.workspace_id = ? GROUP BY a.id ORDER BY records DESC`,
      ),
      totals: one(
        `SELECT (SELECT COUNT(*) FROM links WHERE workspace_id = w.id) AS links,
                (SELECT COUNT(*) FROM comments WHERE workspace_id = w.id) AS comments,
                (SELECT COUNT(*) FROM app_records WHERE workspace_id = w.id) AS records,
                (SELECT COUNT(*) FROM activity WHERE workspace_id = w.id) AS events,
                (SELECT COUNT(*) FROM automations WHERE workspace_id = w.id AND enabled = 1) AS automations
         FROM workspaces w WHERE w.id = ?`,
      ),
    });
  });

  return r;
}
