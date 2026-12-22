import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { bus } from '../bus';
import { canEdit, log, notify } from '../access';
import { limiter } from '../limit';
import { resolve } from '../registry';
import { getId, HttpError, notFound, text } from '../http';

type Conn = { user: number; name: string; path: string; at: number; send: (event: string, data: unknown) => void };

const REF = /^(?:[a-z]+):\d{1,12}$/;
const PATH = /^[a-z0-9][\w\-/?=&%.]{0,199}$|^$/;
const CHANNEL = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function teamRouter(db: DB) {
  const r = Router();
  const rooms = new Map<number, Map<string, Conn>>();
  const room = (ws: number) => {
    let m = rooms.get(ws);
    if (!m) rooms.set(ws, (m = new Map()));
    return m;
  };
  const member = db.prepare('SELECT role FROM members WHERE workspace_id = ? AND user_id = ?');
  const slow = limiter(db, 'comment', 30, 60_000, 'Slow down a little');

  const presence = (ws: number) => {
    const people = new Map<number, { id: number; name: string; path: string; at: number }>();
    for (const c of room(ws).values()) {
      const p = people.get(c.user);
      if (!p || c.at > p.at) people.set(c.user, { id: c.user, name: c.name, path: c.path, at: c.at });
    }
    return [...people.values()];
  };
  const broadcast = (ws: number) => {
    const list = presence(ws);
    for (const c of room(ws).values()) c.send('presence', list);
  };

  const pending = new Set<number>();
  const soon = (ws: number) => {
    if (pending.has(ws)) return;
    pending.add(ws);
    setTimeout(() => (pending.delete(ws), broadcast(ws)), 200).unref();
  };

  r.get('/stream', (req, res) => {
    const ws = req.ws!.id;
    const user = req.user!;
    const total = [...rooms.values()].reduce((n, m) => n + m.size, 0);
    if (total >= 2000) throw new HttpError(503, 'Too many people connected right now');
    const mine = [...rooms.values()].reduce((n, m) => n + [...m.values()].filter((c) => c.user === user.id).length, 0);
    if (mine >= 8) throw new HttpError(429, 'Too many open windows');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    res.flushHeaders();
    const id = randomUUID();
    let open = true;
    const send = (event: string, data: unknown) => {
      if (open && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const still = () => !!member.get(ws, user.id);
    const end = () => {
      if (!open) return;
      open = false;
      off();
      clearInterval(beat);
      clearTimeout(life);
      room(ws).delete(id);
      broadcast(ws);
      res.end();
    };
    const off = bus.on(db, (c) => {
      if (c.ws !== ws || (c.to !== undefined && c.to !== user.id)) return;
      if (!still()) return end();
      send('change', c);
    });
    const beat = setInterval(() => (still() ? res.write(': ping\n\n') : end()), 25_000);
    const life = setTimeout(end, 30 * 60_000);
    req.on('close', end);
    room(ws).set(id, { user: user.id, name: user.name, path: '', at: Date.now(), send });
    send('hello', { conn: id });
    broadcast(ws);
  });

  r.post('/presence', (req, res) => {
    const b = z.object({ conn: z.uuid(), path: z.string().regex(PATH) }).parse(req.body);
    const c = room(req.ws!.id).get(b.conn);
    if (!c || c.user !== req.user!.id) throw notFound();
    if (c.path === b.path && Date.now() - c.at < 30_000) return res.status(204).end();
    c.path = b.path;
    c.at = Date.now();
    soon(req.ws!.id);
    res.status(204).end();
  });

  r.get('/presence', (req, res) => res.json(presence(req.ws!.id)));

  const channel = (ws: number, id: number) => db.prepare('SELECT * FROM channels WHERE id = ? AND workspace_id = ?').get(id, ws) as { id: number; name: string; created_by: number | null } | undefined;
  const target = (ws: number, ref: string) => {
    if (!REF.test(ref)) return null;
    const m = /^channel:(\d+)$/.exec(ref);
    if (m) {
      const c = channel(ws, Number(m[1]));
      return c ? { title: `#${c.name}`, channel: true } : null;
    }
    const x = resolve(db, ws, ref);
    return x ? { title: x.title, channel: false } : null;
  };
  const comment = (ws: number, id: number) =>
    db.prepare('SELECT c.*, u.name AS user_name FROM comments c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ? AND c.workspace_id = ?').get(id, ws) as
      | { id: number; ref: string; user_id: number | null; body: string; user_name: string | null; created_at: string }
      | undefined;
  const ping = (req: Request, id: number, action: string, ref: string) =>
    bus.emit(db, { id, ws: req.ws!.id, user: req.user!.id, entity: 'comment', entityId: id, action, summary: '', source: 'user', at: new Date().toISOString(), ref });

  const link = (ws: number, ref: string) => {
    const m = /^channel:(\d+)$/.exec(ref);
    if (m) return channel(ws, Number(m[1])) ? `team?c=${m[1]}` : null;
    return resolve(db, ws, ref)?.path ?? null;
  };

  r.get('/comments', (req, res) => {
    const q = z.object({ ref: z.string().max(40), before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    if (!target(req.ws!.id, q.ref)) throw notFound();
    const rows = db
      .prepare(
        `SELECT c.id, c.ref, c.user_id, c.body, c.created_at, c.edited_at, u.name AS user_name, au.name AS automation FROM comments c LEFT JOIN users u ON u.id = c.user_id
         LEFT JOIN automations au ON au.id = c.automation_id WHERE c.workspace_id = ? AND c.ref = ? AND c.id < ? ORDER BY c.id DESC LIMIT ?`,
      )
      .all(req.ws!.id, q.ref, q.before ?? Number.MAX_SAFE_INTEGER, q.limit + 1) as any[];
    res.json({ items: rows.slice(0, q.limit).reverse(), more: rows.length > q.limit });
  });

  r.post('/comments', (req, res) => {
    if (req.key && req.key.scope !== 'write') throw new HttpError(403, 'This key cannot write');
    const b = z.object({ ref: z.string().max(40), body: z.string().trim().min(1, 'Write something').max(4000), mentions: z.array(z.number().int().positive()).max(20).default([]) }).parse(req.body);
    const ws = req.ws!.id;
    const t = target(ws, b.ref);
    if (!t) throw notFound();
    slow.check(String(req.user!.id));
    slow.hit(String(req.user!.id));
    const id = Number(db.prepare('INSERT INTO comments (workspace_id, ref, user_id, body) VALUES (?, ?, ?, ?)').run(ws, b.ref, req.user!.id, b.body).lastInsertRowid);
    const me = req.user!;
    const short = b.body.length > 120 ? `${b.body.slice(0, 117)}…` : b.body;
    notify(db, ws, me.id, b.mentions, 'mention', b.ref, `${me.name} mentioned you in ${t.title}: ${short}`);
    if (!t.channel) {
      const before = db.prepare('SELECT DISTINCT user_id FROM comments WHERE workspace_id = ? AND ref = ? AND user_id IS NOT NULL AND id < ?').all(ws, b.ref, id) as { user_id: number }[];
      notify(db, ws, me.id, before.map((x) => x.user_id).filter((u) => !b.mentions.includes(u)), 'reply', b.ref, `${me.name} replied on “${t.title}”: ${short}`);
      log(db, req, 'comment', id, 'create', `Commented on “${t.title}”`, { ref: b.ref });
    } else ping(req, id, 'create', b.ref);
    res.status(201).json(comment(ws, id));
  });

  r.patch('/comments/:id', (req, res) => {
    const c = comment(req.ws!.id, getId(req));
    if (!c) throw notFound();
    if (c.user_id !== req.user!.id) throw new HttpError(403, 'Only the author can edit this');
    const b = z.object({ body: z.string().trim().min(1, 'Write something').max(4000) }).parse(req.body);
    db.prepare("UPDATE comments SET body = ?, edited_at = datetime('now') WHERE id = ?").run(b.body, c.id);
    ping(req, c.id, 'update', c.ref);
    res.json(comment(req.ws!.id, c.id));
  });

  r.delete('/comments/:id', (req, res) => {
    const c = comment(req.ws!.id, getId(req));
    if (!c) throw notFound();
    if (c.user_id !== req.user!.id && req.ws!.role !== 'owner') throw new HttpError(403, 'Only the author or an owner can delete this');
    db.prepare('DELETE FROM comments WHERE id = ?').run(c.id);
    ping(req, c.id, 'delete', c.ref);
    res.status(204).end();
  });

  r.get('/channels', (req, res) => {
    const ws = req.ws!.id;
    db.prepare("INSERT OR IGNORE INTO channels (workspace_id, name, topic) SELECT ?, 'general', 'Everything that does not fit elsewhere' WHERE NOT EXISTS (SELECT 1 FROM channels WHERE workspace_id = ?)").run(ws, ws);
    res.json(
      db
        .prepare(
          `SELECT ch.*, (SELECT MAX(c.id) FROM comments c WHERE c.workspace_id = ch.workspace_id AND c.ref = 'channel:' || ch.id) AS last_id,
                  (SELECT MAX(c.created_at) FROM comments c WHERE c.workspace_id = ch.workspace_id AND c.ref = 'channel:' || ch.id) AS last_at
           FROM channels ch WHERE ch.workspace_id = ? ORDER BY ch.id`,
        )
        .all(ws),
    );
  });

  const channelBody = z.object({ name: z.string().trim().toLowerCase().regex(CHANNEL, 'Use lowercase letters, numbers and dashes'), topic: text(200) });

  r.post('/channels', canEdit, (req, res) => {
    const b = channelBody.parse(req.body);
    if ((db.prepare('SELECT COUNT(*) n FROM channels WHERE workspace_id = ?').get(req.ws!.id) as any).n >= 50) throw new HttpError(400, 'At most 50 channels');
    if (db.prepare('SELECT 1 FROM channels WHERE workspace_id = ? AND name = ?').get(req.ws!.id, b.name)) throw new HttpError(409, 'That channel already exists');
    const id = Number(db.prepare('INSERT INTO channels (workspace_id, name, topic, created_by) VALUES (?, ?, ?, ?)').run(req.ws!.id, b.name, b.topic ?? null, req.user!.id).lastInsertRowid);
    log(db, req, 'channel', id, 'create', `Opened #${b.name}`);
    res.status(201).json(channel(req.ws!.id, id));
  });

  r.patch('/channels/:id', canEdit, (req, res) => {
    const c = channel(req.ws!.id, getId(req));
    if (!c) throw notFound();
    const b = channelBody.partial().parse(req.body);
    if (b.name && b.name !== c.name && db.prepare('SELECT 1 FROM channels WHERE workspace_id = ? AND name = ?').get(req.ws!.id, b.name)) throw new HttpError(409, 'That channel already exists');
    db.prepare('UPDATE channels SET name = COALESCE(?, name), topic = CASE WHEN ? THEN ? ELSE topic END WHERE id = ?').run(b.name ?? null, b.topic !== undefined ? 1 : 0, b.topic ?? null, c.id);
    log(db, req, 'channel', c.id, 'update', `Changed #${b.name ?? c.name}`);
    res.json(channel(req.ws!.id, c.id));
  });

  r.delete('/channels/:id', (req, res) => {
    const c = channel(req.ws!.id, getId(req));
    if (!c) throw notFound();
    if (req.ws!.role !== 'owner' && !(req.ws!.role === 'editor' && c.created_by === req.user!.id)) throw new HttpError(403, 'Only the owner or whoever opened it can remove this channel');
    if ((db.prepare('SELECT COUNT(*) n FROM channels WHERE workspace_id = ?').get(req.ws!.id) as any).n <= 1) throw new HttpError(400, 'Keep at least one channel');
    db.prepare('DELETE FROM channels WHERE id = ?').run(c.id);
    log(db, req, 'channel', c.id, 'delete', `Closed #${c.name}`);
    res.status(204).end();
  });

  r.get('/inbox', (req, res) => {
    const ws = req.ws!.id;
    const me = req.user!.id;
    const items = db
      .prepare(
        `SELECT n.id, n.kind, n.ref, n.summary, n.read_at, n.created_at, u.name AS actor FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
         WHERE n.workspace_id = ? AND n.user_id = ? ORDER BY n.id DESC LIMIT 100`,
      )
      .all(ws, me) as any[];
    const unread = (db.prepare('SELECT COUNT(*) n FROM notifications WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL').get(ws, me) as any).n;
    res.json({ items: items.map((n) => ({ ...n, path: n.ref ? link(ws, n.ref) : null })), unread });
  });


  r.post('/inbox/read', (req, res) => {
    const b = z.object({ ids: z.array(z.number().int().positive()).max(200).optional() }).parse(req.body ?? {});
    const ws = req.ws!.id;
    const me = req.user!.id;
    if (b.ids?.length) {
      const mark = db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND workspace_id = ? AND user_id = ? AND read_at IS NULL");
      for (const id of b.ids) mark.run(id, ws, me);
    } else db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE workspace_id = ? AND user_id = ? AND read_at IS NULL").run(ws, me);
    res.status(204).end();
  });

  r.get('/people', (req, res) => {
    const ws = req.ws!.id;
    const online = new Set(presence(ws).map((p) => p.id));
    const rows = db
      .prepare(
        `SELECT u.id, u.name, m.role, m.joined_at,
           (SELECT MAX(a.created_at) FROM activity a WHERE a.workspace_id = m.workspace_id AND a.user_id = u.id) AS last_active,
           (SELECT COUNT(*) FROM activity a WHERE a.workspace_id = m.workspace_id AND a.user_id = u.id AND a.created_at > datetime('now', '-7 days')) AS week,
           (SELECT COUNT(*) FROM tasks t WHERE t.workspace_id = m.workspace_id AND t.assignee_id = u.id AND t.status != 'done') AS open_tasks,
           (SELECT COUNT(*) FROM comments c WHERE c.workspace_id = m.workspace_id AND c.user_id = u.id AND c.created_at > datetime('now', '-7 days')) AS messages
         FROM members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY m.joined_at`,
      )
      .all(ws) as any[];
    res.json(rows.map((p) => ({ ...p, online: online.has(p.id) })));
  });

  return r;
}
