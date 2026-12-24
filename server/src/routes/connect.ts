import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { canEdit, log, ownerOnly } from '../access';
import { getId, HttpError, notFound } from '../http';
import { limiter } from '../limit';
import { PROVIDERS, provider } from '../providers';
import { bundleSpec } from '../ai';
import { kinds } from '../registry';
import { bus } from '../bus';
import { fieldsOf } from '../automations';
import { publicConn, type Conn, type Hub } from '../connectors';

const id = z.number().int().positive();
const name = z.string().trim().min(1, 'Required').max(60);
const settings = z.record(z.string().regex(/^[a-z]{1,20}$/), z.string().trim().max(2000));

const win = z.object({
  id: z.string().regex(/^[a-z0-9]{4,16}$/),
  kind: z.enum(['metrics', 'connection', 'list', 'chart', 'table', 'analysis', 'ai', 'image', 'telegram', 'tasks', 'note', 'page', 'tool', 'timer']),
  title: z.string().max(80).optional(),
  x: z.number().finite().min(-20_000).max(20_000),
  y: z.number().finite().min(-20_000).max(20_000),
  w: z.number().finite().min(180).max(2400),
  h: z.number().finite().min(80).max(1800),
  min: z.boolean().optional(),
  props: z.record(z.string().regex(/^[a-z_]{1,20}$/), z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null(), z.array(z.union([z.string().max(4500), z.number().finite()])).max(12)])).default({}),
});
const layout = z
  .object({
    windows: z.array(win).max(40),
    wires: z.array(z.object({ id: z.string().regex(/^[a-z0-9]{4,16}$/), from: z.string().regex(/^[a-z0-9]{4,16}$/), to: z.string().regex(/^[a-z0-9]{4,16}$/) })).max(80),
    view: z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite().min(0.2).max(3) }).optional(),
  })
  .refine((l) => l.wires.every((w) => w.from !== w.to && l.windows.some((x) => x.id === w.from) && l.windows.some((x) => x.id === w.to)), 'A wire points to a window that is not there');

export function connectRouter(db: DB, h: Hub) {
  const r = Router();
  const syncs = limiter(db, 'sync', 60, 60 * 60_000, 'Too many syncs this hour. Try again later.');
  const asks = limiter(db, 'ask', 120, 60 * 60_000, 'Too many questions this hour. Try again later.');
  const images = limiter(db, 'image', 30, 60 * 60_000, 'Too many images this hour. Try again later.');
  const sends = limiter(db, 'send', 60, 60 * 60_000, 'Too many messages this hour. Try again later.');
  const own = (req: any) => {
    const c = db.prepare('SELECT * FROM connections WHERE id = ? AND workspace_id = ?').get(getId(req), req.ws!.id) as Conn | undefined;
    if (!c) throw notFound();
    return c;
  };
  const check = (p: NonNullable<ReturnType<typeof provider>>, config: Record<string, string>, demo = false) => {
    const out: Record<string, string> = {};
    for (const s of p.settings) {
      const v = (config[s.key] ?? s.default ?? '').trim();
      if (!v) {
        if (s.required && !demo) throw new HttpError(400, `${s.label} is required`);
        continue;
      }
      if (s.options && !s.options.includes(v)) throw new HttpError(400, `Pick one of the listed values for ${s.label}`);
      if (s.pattern && !s.pattern.test(v)) throw new HttpError(400, `${s.label} does not look right`);
      out[s.key] = v;
    }
    return out;
  };
  const checkSecret = (p: NonNullable<ReturnType<typeof provider>>, secret: string | undefined, demo: boolean) => {
    if (demo || !p.secret) return null;
    if (!secret) {
      if (p.secret.optional) return null;
      throw new HttpError(400, `${p.secret.label} is required`);
    }
    if (!p.secret.pattern.test(secret)) throw new HttpError(400, `${p.secret.label} does not look right`);
    return secret;
  };

  const available = (p: NonNullable<ReturnType<typeof provider>>) => !p.local || (p.local === 'spawn' ? !!h.local?.spawn : !!h.local?.shortcuts);
  const tooling = limiter(db, 'tool', 300, 60 * 60_000, 'Too many app actions this hour. Try again later.');

  r.get('/connectors', (_req, res) => {
    res.json(
      PROVIDERS.filter(available).map((p) => ({
        key: p.key,
        name: p.name,
        blurb: p.blurb,
        icon: p.icon,
        color: p.color,
        kind: p.kind,
        demo: !!p.demo || p.kind === 'ai' || p.kind === 'image' || p.kind === 'message',
        secret: p.secret ? { label: p.secret.label, placeholder: p.secret.placeholder, help: p.secret.help, optional: !!p.secret.optional } : null,
        settings: p.settings.map((s) => ({ key: s.key, label: s.label, placeholder: s.placeholder ?? null, required: !!s.required, help: s.help ?? null, default: s.default ?? null, options: s.options ?? null })),
      })),
    );
  });

  r.get('/connections', (req, res) => {
    res.json((db.prepare('SELECT * FROM connections WHERE workspace_id = ? ORDER BY id').all(req.ws!.id) as Conn[]).map(publicConn));
  });

  r.post('/connections', ownerOnly, async (req, res) => {
    const b = z.object({ provider: z.string().max(20), name: name.optional(), demo: z.boolean().default(false), secret: z.string().trim().max(600).optional(), config: settings.default({}), every: z.enum(['off', 'hour', 'day']).default('off') }).parse(req.body);
    const p = provider(b.provider);
    if (!p || !available(p)) throw new HttpError(400, 'Unknown connector');
    if (p.kind === 'tool' && b.demo) throw new HttpError(400, 'This connector has no sample data');
    const ws = req.ws!.id;
    if ((db.prepare('SELECT COUNT(*) n FROM connections WHERE workspace_id = ?').get(ws) as any).n >= 50) throw new HttpError(400, 'At most 50 connections per workspace');
    const config = check(p, b.config, b.demo);
    const secret = checkSecret(p, b.secret, b.demo);
    const label = b.name ?? (b.demo ? `${p.name} (sample)` : p.kind === 'tool' && config.name ? config.name : p.kind === 'tool' && config.url ? new URL(config.url).hostname.slice(0, 60) : p.name);
    const row = db
      .prepare('INSERT INTO connections (workspace_id, provider, name, secret, hint, config, demo, every, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .get(ws, p.key, label, secret ? h.box.seal(ws, secret) : null, secret ? `…${secret.slice(-4)}` : null, JSON.stringify(config), b.demo ? 1 : 0, p.kind === 'data' || p.kind === 'message' ? b.every : 'off', req.user!.id) as { id: number };
    log(db, req, 'connection', row.id, 'create', `Connected ${label}`);
    let synced: unknown = null;
    let error: string | null = null;
    if (p.kind === 'data' || p.kind === 'message') {
      try {
        synced = await h.sync(row.id, { ws, user: req.user!.id, source: 'user' });
      } catch (e) {
        error = (e as Error).message;
      }
    }
    if (p.kind === 'tool') {
      try {
        const list = await h.tools(ws, row.id);
        synced = { note: `${list.length} action${list.length === 1 ? '' : 's'} available` };
      } catch (e) {
        error = (e as Error).message;
      }
    }
    res.status(201).json({ ...publicConn(h.get(row.id)!), synced, error });
  });

  r.patch('/connections/:id', ownerOnly, (req, res) => {
    const c = own(req);
    const p = provider(c.provider)!;
    const b = z.object({ name: name.optional(), secret: z.string().trim().max(600).optional(), config: settings.optional(), every: z.enum(['off', 'hour', 'day']).optional() }).parse(req.body);
    const ws = req.ws!.id;
    const config = b.config ? check(p, b.config) : JSON.parse(c.config);
    const secret = b.secret ? checkSecret(p, b.secret, false) : null;
    db.prepare(
      "UPDATE connections SET name = ?, config = ?, every = ?, secret = COALESCE(?, secret), hint = COALESCE(?, hint), demo = CASE WHEN ? IS NULL THEN demo ELSE 0 END, status = CASE WHEN ? IS NULL THEN status ELSE 'new' END, updated_at = datetime('now') WHERE id = ?",
    ).run(b.name ?? c.name, JSON.stringify(config), b.every ?? c.every, secret ? h.box.seal(ws, secret) : null, secret ? `…${secret.slice(-4)}` : null, secret, secret, c.id);
    log(db, req, 'connection', c.id, 'update', `Changed the ${b.name ?? c.name} connection`);
    res.json(publicConn(h.get(c.id)!));
  });

  r.delete('/connections/:id', ownerOnly, (req, res) => {
    const c = own(req);
    db.prepare('DELETE FROM connections WHERE id = ?').run(c.id);
    log(db, req, 'connection', c.id, 'delete', `Disconnected ${c.name}`);
    res.status(204).end();
  });

  r.post('/connections/:id/sync', canEdit, async (req, res) => {
    const c = own(req);
    syncs.check(String(req.ws!.id));
    syncs.hit(String(req.ws!.id));
    try {
      res.json(await h.sync(c.id, { ws: req.ws!.id, user: req.user!.id, source: 'user' }));
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  });

  r.get('/connections/:id/tools', canEdit, async (req, res) => {
    const c = own(req);
    tooling.check(String(req.ws!.id));
    tooling.hit(String(req.ws!.id));
    if (provider(c.provider)?.kind !== 'tool') throw new HttpError(400, 'This connection has no actions');
    try {
      res.json(await h.tools(req.ws!.id, c.id));
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  });

  r.post('/connections/:id/call', canEdit, async (req, res) => {
    const c = own(req);
    tooling.check(String(req.ws!.id));
    tooling.hit(String(req.ws!.id));
    const p = provider(c.provider);
    if (p?.kind !== 'tool') throw new HttpError(400, 'This connection has no actions');
    if (p.local && req.ws!.role !== 'owner') throw new HttpError(403, 'Only the owner can run programs on this computer');
    const b = z.object({ tool: z.string().min(1).max(128), arguments: z.record(z.string().regex(/^[\w.-]{1,64}$/), z.unknown()).default({}) }).parse(req.body);
    if (JSON.stringify(b.arguments).length > 20_000) throw new HttpError(400, 'Those inputs are too large');
    const args = Object.fromEntries(Object.entries(b.arguments).filter(([k]) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype'));
    let out;
    try {
      out = await h.call(req.ws!.id, c.id, b.tool, args);
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
    log(db, req, 'connection', c.id, 'run', `Ran ${b.tool.slice(0, 60)} in ${c.name}`);
    res.json(out);
  });

  r.get('/connections/:id/data', (req, res) => {
    const c = own(req);
    const state = JSON.parse(c.state) as { type_id?: number; metric_ids?: number[] };
    res.json({ series: series(req.ws!.id, (state.metric_ids ?? []).slice(0, 12), 120), table: state.type_id ? table(req.ws!.id, `record:${state.type_id}`) : null });
  });

  r.post('/connections/:id/send', canEdit, async (req, res) => {
    const c = own(req);
    const b = z.object({ text: z.string().trim().min(1).max(4000) }).parse(req.body);
    sends.check(String(req.user!.id));
    sends.hit(String(req.user!.id));
    try {
      const note = await h.message(req.ws!.id, c.id, b.text);
      log(db, req, 'connection', c.id, 'send', `Sent a message through ${c.name}`);
      res.json({ note });
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  });

  r.post('/ai/ask', async (req, res) => {
    const b = z.object({ connection_id: id.nullish(), question: z.string().trim().max(2000).default(''), context: bundleSpec }).parse(req.body);
    if (b.connection_id != null && req.ws!.role === 'viewer') throw new HttpError(403, 'Viewers can use the built-in analysis only');
    if (b.connection_id != null) {
      asks.check(String(req.user!.id));
      asks.hit(String(req.user!.id));
    }
    try {
      res.json(await h.ask(req.ws!.id, b.connection_id ?? null, b.question, b.context));
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  });

  r.post('/ai/image', canEdit, async (req, res) => {
    const b = z.object({ connection_id: id.nullish(), prompt: z.string().trim().min(1, 'Write what the image should show').max(1000) }).parse(req.body);
    images.check(String(req.user!.id));
    images.hit(String(req.user!.id));
    db.prepare('DELETE FROM media WHERE workspace_id = ? AND id NOT IN (SELECT id FROM media WHERE workspace_id = ? ORDER BY id DESC LIMIT 39)').run(req.ws!.id, req.ws!.id);
    try {
      res.json(await h.image(req.ws!.id, b.connection_id ?? null, b.prompt, req.user!.id));
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
  });

  r.get('/media/:id', (req, res) => {
    const m = db.prepare('SELECT mime, data FROM media WHERE id = ? AND workspace_id = ?').get(getId(req), req.ws!.id) as { mime: string; data: Uint8Array } | undefined;
    if (!m) throw notFound();
    res.setHeader('Content-Type', m.mime);
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Content-Disposition', 'inline');
    res.end(Buffer.from(m.data));
  });

  const series = (ws: number, ids: number[], days: number) => {
    if (!ids.length) return [];
    const ms = db.prepare(`SELECT id, name, unit FROM metrics WHERE workspace_id = ? AND id IN (${ids.map(() => '?').join(',')})`).all(ws, ...ids) as { id: number; name: string; unit: string }[];
    const pts = db.prepare("SELECT on_date AS \"on\", value FROM metric_points WHERE metric_id = ? AND on_date >= date('now', ?) ORDER BY on_date");
    return ms.map((m) => ({ id: m.id, name: m.name, unit: m.unit, points: pts.all(m.id, `-${days} days`) as { on: string; value: number }[] }));
  };

  const table = (ws: number, kind: string) => {
    const fields = fieldsOf(db, ws, kind).filter((f) => !['id'].includes(f.key)).slice(0, 12);
    if (!fields.length) return null;
    const label = kinds(db, ws).find((k) => k.key === kind);
    let rows: Record<string, unknown>[];
    let days: { on: string; n: number }[];
    if (kind.startsWith('record:')) {
      const tid = Number(kind.slice(7));
      rows = (db.prepare('SELECT id, data, created_at FROM app_records WHERE workspace_id = ? AND type_id = ? ORDER BY position DESC LIMIT 300').all(ws, tid) as { id: number; data: string }[]).map((x) => ({ id: x.id, ...JSON.parse(x.data) }));
      days = db.prepare("SELECT date(created_at) AS \"on\", COUNT(*) AS n FROM app_records WHERE workspace_id = ? AND type_id = ? AND created_at >= date('now', '-120 days') GROUP BY 1 ORDER BY 1").all(ws, tid) as typeof days;
    } else {
      const t = { idea: 'ideas', task: 'tasks', contact: 'contacts', hypothesis: 'hypotheses', interview: 'interviews', experiment: 'experiments', milestone: 'milestones', event: 'events', investor: 'investors', transaction: 'transactions', doc: 'docs', metric: 'metrics', canvas: 'canvases' }[kind];
      if (!t) return null;
      rows = db.prepare(`SELECT * FROM ${t} WHERE workspace_id = ? ORDER BY id DESC LIMIT 300`).all(ws) as Record<string, unknown>[];
      days = db.prepare(`SELECT date(created_at) AS "on", COUNT(*) AS n FROM ${t} WHERE workspace_id = ? AND created_at >= date('now', '-120 days') GROUP BY 1 ORDER BY 1`).all(ws) as typeof days;
    }
    const cellOf = (v: unknown) => (v == null ? null : typeof v === 'number' ? v : Array.isArray(v) ? v.join(', ').slice(0, 500) : String(v).slice(0, 500));
    return {
      kind,
      name: label ? (label.app ? `${label.app} · ${label.plural}` : label.plural) : kind,
      columns: fields.map((f) => f.name),
      keys: fields.map((f) => f.key),
      ids: rows.map((x) => Number(x.id)),
      rows: rows.map((x) => fields.map((f) => cellOf(x[f.key]))),
      perDay: days.map((d) => ({ on: d.on, value: d.n })),
    };
  };

  r.get('/data/sources', (req, res) => {
    const ws = req.ws!.id;
    res.json({
      metrics: db.prepare('SELECT id, name, unit FROM metrics WHERE workspace_id = ? ORDER BY name').all(ws),
      kinds: kinds(db, ws).map((k) => ({ key: k.key, label: k.app ? `${k.app} · ${k.plural}` : k.plural })),
      connections: (db.prepare('SELECT * FROM connections WHERE workspace_id = ? ORDER BY id').all(ws) as Conn[]).map(publicConn),
    });
  });

  r.get('/data/series', (req, res) => {
    const q = z.object({ ids: z.string().regex(/^\d{1,9}(,\d{1,9}){0,11}$/), days: z.coerce.number().int().min(7).max(400).default(90) }).parse(req.query);
    res.json(series(req.ws!.id, q.ids.split(',').map(Number), q.days));
  });

  r.get('/data/table', (req, res) => {
    const q = z.object({ kind: z.string().regex(/^[a-z]+(:\d{1,9})?$/) }).parse(req.query);
    const t = table(req.ws!.id, q.kind);
    if (!t) throw notFound();
    res.json(t);
  });

  r.get('/spaces', (req, res) => {
    res.json(
      (db.prepare('SELECT id, name, layout, updated_at FROM spaces WHERE workspace_id = ? ORDER BY position, id').all(req.ws!.id) as { id: number; name: string; layout: string; updated_at: string }[]).map((s) => ({
        ...s,
        layout: JSON.parse(s.layout),
      })),
    );
  });

  r.post('/spaces', canEdit, (req, res) => {
    const b = z.object({ name, layout: layout.optional() }).parse(req.body);
    const ws = req.ws!.id;
    if ((db.prepare('SELECT COUNT(*) n FROM spaces WHERE workspace_id = ?').get(ws) as any).n >= 30) throw new HttpError(400, 'At most 30 spaces');
    const pos = (db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM spaces WHERE workspace_id = ?').get(ws) as { p: number }).p;
    const row = db.prepare('INSERT INTO spaces (workspace_id, name, layout, position, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id').get(ws, b.name, JSON.stringify(b.layout ?? { windows: [], wires: [] }), pos, req.user!.id) as { id: number };
    log(db, req, 'space', row.id, 'create', `Made the space “${b.name}”`);
    res.status(201).json({ id: row.id });
  });

  r.put('/spaces/:id', canEdit, (req, res) => {
    const b = z.object({ name: name.optional(), layout: layout.optional() }).parse(req.body);
    const s = db.prepare('SELECT id, name FROM spaces WHERE id = ? AND workspace_id = ?').get(getId(req), req.ws!.id) as { id: number; name: string } | undefined;
    if (!s) throw notFound();
    const text = b.layout ? JSON.stringify(b.layout) : null;
    if (text && text.length > 300_000) throw new HttpError(400, 'This space is too large');
    db.prepare("UPDATE spaces SET name = COALESCE(?, name), layout = COALESCE(?, layout), updated_at = datetime('now') WHERE id = ?").run(b.name ?? null, text, s.id);
    bus.emit(db, { id: 0, ws: req.ws!.id, user: req.user!.id, entity: 'space', entityId: s.id, action: 'update', summary: '', source: 'user', at: new Date().toISOString() });
    if (b.name && b.name !== s.name) log(db, req, 'space', s.id, 'update', `Renamed a space to “${b.name}”`);
    res.json({ ok: true });
  });

  r.delete('/spaces/:id', canEdit, (req, res) => {
    const s = db.prepare('SELECT id, name FROM spaces WHERE id = ? AND workspace_id = ?').get(getId(req), req.ws!.id) as { id: number; name: string } | undefined;
    if (!s) throw notFound();
    db.prepare('DELETE FROM spaces WHERE id = ?').run(s.id);
    log(db, req, 'space', s.id, 'delete', `Deleted the space “${s.name}”`);
    res.status(204).end();
  });

  return r;
}
