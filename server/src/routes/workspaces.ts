import { Router } from 'express';
import { z } from 'zod';
import { resolve } from '../registry';
import type { DB } from '../db';
import { canEdit, createWorkspace, log, ownerOnly, workspaceAccess } from '../access';
import { importWorkspace } from './exchange';
import { sha256, token } from '../auth';
import { getId, HttpError, like, notFound, optionalDay, text, title } from '../http';
import { limiter } from '../limit';
import { PLAYBOOKS, SLIDES } from '../playbooks';

const settings = z.object({
  name: title(80),
  tagline: text(160),
  stage: z.enum(['idea', 'validation', 'mvp', 'launch', 'growth']).default('idea'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Three-letter code, e.g. KZT').default('KZT'),
  cash: z.number().finite().min(0).max(1e13).default(0),
  cash_on: optionalDay,
});

const wsColumns = 'w.id, w.name, w.tagline, w.stage, w.currency, w.cash, w.cash_on, w.created_at';

export function workspacesRouter(db: DB) {
  const r = Router();
  const access = workspaceAccess(db);
  const accepts = limiter(db, 'invite', 20, 60 * 60_000, 'Too many invite attempts. Try later.');

  r.get('/', (req, res) => {
    res.json(
      db
        .prepare(
          `SELECT ${wsColumns}, m.role, (SELECT COUNT(*) FROM members x WHERE x.workspace_id = w.id) AS members
           FROM workspaces w JOIN members m ON m.workspace_id = w.id WHERE m.user_id = ? ORDER BY w.name`,
        )
        .all(req.user!.id),
    );
  });

  r.post('/', (req, res) => {
    if ((db.prepare("SELECT COUNT(*) n FROM members WHERE user_id = ? AND role = 'owner'").get(req.user!.id) as any).n >= 20) throw new HttpError(400, 'Workspace limit reached');
    const id = createWorkspace(db, req.user!.id, settings.parse(req.body));
    res.status(201).json(db.prepare(`SELECT ${wsColumns}, 'owner' AS role FROM workspaces w WHERE w.id = ?`).get(id));
  });

  r.post('/import', (req, res) => res.status(201).json({ id: importWorkspace(db, req.user!.id, req.body) }));

  r.post('/join', (req, res) => {
    const ip = req.ip ?? '?';
    accepts.check(ip);
    accepts.hit(ip);
    const { token: t } = z.object({ token: z.string().min(20).max(100) }).parse(req.body);
    const inv = db.prepare("SELECT * FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')").get(sha256(t)) as any;
    if (!inv) throw new HttpError(400, 'This invite link is invalid or expired');
    const exists = db.prepare('SELECT 1 FROM members WHERE workspace_id = ? AND user_id = ?').get(inv.workspace_id, req.user!.id);
    db.transaction(() => {
      if (!exists) db.prepare('INSERT INTO members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(inv.workspace_id, req.user!.id, inv.role);
      db.prepare("UPDATE invites SET used_by = ?, used_at = datetime('now') WHERE id = ?").run(req.user!.id, inv.id);
      db.prepare("INSERT INTO activity (workspace_id, user_id, entity, action, summary) VALUES (?, ?, 'member', 'create', ?)").run(inv.workspace_id, req.user!.id, `${req.user!.name} joined`);
    })();
    res.json({ id: inv.workspace_id });
  });

  const w = Router({ mergeParams: true });
  r.use('/:wid', access, w);

  w.get('/', (req, res) => {
    res.json({
      ...(db.prepare(`SELECT ${wsColumns}, w.share_token IS NOT NULL AS shared, w.ics_token IS NOT NULL AS ics FROM workspaces w WHERE w.id = ?`).get(req.ws!.id) as object),
      role: req.ws!.role,
    });
  });

  w.patch('/', canEdit, (req, res) => {
    const b = settings.partial().parse(req.body);
    const cols = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
    if (cols.length) db.prepare(`UPDATE workspaces SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => (b as any)[c]), req.ws!.id);
    log(db, req, 'workspace', req.ws!.id, 'update', 'Updated workspace settings');
    res.json(db.prepare(`SELECT ${wsColumns} FROM workspaces w WHERE w.id = ?`).get(req.ws!.id));
  });

  w.delete('/', ownerOnly, (req, res) => {
    const { confirm } = z.object({ confirm: z.string() }).parse(req.body ?? {});
    const ws = db.prepare('SELECT name FROM workspaces WHERE id = ?').get(req.ws!.id) as any;
    if (confirm !== ws.name) throw new HttpError(400, 'Type the workspace name to confirm');
    db.prepare('DELETE FROM workspaces WHERE id = ?').run(req.ws!.id);
    res.status(204).end();
  });

  w.post('/tokens/:kind', ownerOnly, (req, res) => {
    const col = { share: 'share_token', ics: 'ics_token' }[String(req.params.kind)];
    if (!col) throw notFound();
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const t = enabled ? token() : null;
    db.prepare(`UPDATE workspaces SET ${col} = ? WHERE id = ?`).run(t, req.ws!.id);
    log(db, req, 'workspace', req.ws!.id, 'update', enabled ? `Turned on the ${req.params.kind} link` : `Turned off the ${req.params.kind} link`);
    res.json({ token: t });
  });

  w.get('/tokens', ownerOnly, (req, res) => {
    res.json(db.prepare('SELECT share_token AS share, ics_token AS ics FROM workspaces WHERE id = ?').get(req.ws!.id));
  });

  w.get('/members', (req, res) => {
    res.json(
      db
        .prepare('SELECT u.id, u.name, u.email, m.role, m.joined_at FROM members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY m.joined_at')
        .all(req.ws!.id),
    );
  });

  w.patch('/members/:uid', ownerOnly, (req, res) => {
    const uid = getId(req, 'uid');
    const { role } = z.object({ role: z.enum(['owner', 'editor', 'viewer']) }).parse(req.body);
    if (uid === req.user!.id) throw new HttpError(400, 'Ask another owner to change your role');
    if (!db.prepare('UPDATE members SET role = ? WHERE workspace_id = ? AND user_id = ?').run(role, req.ws!.id, uid).changes) throw notFound();
    log(db, req, 'member', uid, 'update', `Changed a member role to ${role}`);
    res.json({ id: uid, role });
  });

  w.delete('/members/:uid', (req, res) => {
    const uid = getId(req, 'uid');
    const self = uid === req.user!.id;
    if (!self && req.ws!.role !== 'owner') throw new HttpError(403, 'Only the owner can remove people');
    const owners = (db.prepare("SELECT COUNT(*) n FROM members WHERE workspace_id = ? AND role = 'owner'").get(req.ws!.id) as any).n;
    const target = db.prepare('SELECT role FROM members WHERE workspace_id = ? AND user_id = ?').get(req.ws!.id, uid) as any;
    if (!target) throw notFound();
    if (target.role === 'owner' && owners === 1) throw new HttpError(400, 'A workspace needs at least one owner');
    db.transaction(() => {
      db.prepare('DELETE FROM members WHERE workspace_id = ? AND user_id = ?').run(req.ws!.id, uid);
      db.prepare('UPDATE tasks SET assignee_id = NULL WHERE workspace_id = ? AND assignee_id = ?').run(req.ws!.id, uid);
    })();
    log(db, req, 'member', uid, 'delete', self ? `${req.user!.name} left` : 'Removed a member');
    res.status(204).end();
  });

  w.get('/invites', ownerOnly, (req, res) => {
    res.json(
      db
        .prepare("SELECT id, role, expires_at, created_at FROM invites WHERE workspace_id = ? AND used_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC")
        .all(req.ws!.id),
    );
  });

  w.post('/invites', ownerOnly, (req, res) => {
    const { role } = z.object({ role: z.enum(['editor', 'viewer']) }).parse(req.body);
    const t = token();
    const id = Number(
      db
        .prepare("INSERT INTO invites (workspace_id, token_hash, role, created_by, expires_at) VALUES (?, ?, ?, ?, datetime('now', '+7 days'))")
        .run(req.ws!.id, sha256(t), role, req.user!.id).lastInsertRowid,
    );
    log(db, req, 'invite', id, 'create', `Created an ${role} invite link`);
    res.status(201).json({ id, role, token: t });
  });

  w.delete('/invites/:id', ownerOnly, (req, res) => {
    if (!db.prepare('DELETE FROM invites WHERE id = ? AND workspace_id = ?').run(getId(req), req.ws!.id).changes) throw notFound();
    res.status(204).end();
  });

  w.get('/slides', (req, res) => {
    const saved = new Map((db.prepare('SELECT key, body, updated_at FROM slides WHERE workspace_id = ?').all(req.ws!.id) as any[]).map((s) => [s.key, s]));
    res.json(SLIDES.map(([key, label], i) => ({ key, label, position: i, body: saved.get(key)?.body ?? '', updated_at: saved.get(key)?.updated_at ?? null })));
  });

  w.put('/slides/:key', canEdit, (req, res) => {
    const i = SLIDES.findIndex(([k]) => k === req.params.key);
    if (i < 0) throw notFound();
    const { body } = z.object({ body: z.string().max(8000) }).parse(req.body);
    db.prepare("INSERT INTO slides (workspace_id, key, body, position) VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id, key) DO UPDATE SET body = excluded.body, updated_at = datetime('now')").run(
      req.ws!.id,
      SLIDES[i][0],
      body,
      i,
    );
    log(db, req, 'slide', null, 'update', `Edited the ${SLIDES[i][1]} slide`);
    res.json({ key: SLIDES[i][0], body });
  });

  const progress = (ws: number) => {
    const done = db.prepare('SELECT s.playbook, s.step, s.done_at, u.name AS by FROM playbook_steps s LEFT JOIN users u ON u.id = s.done_by WHERE s.workspace_id = ?').all(ws) as any[];
    const map = new Map(done.map((d) => [`${d.playbook}/${d.step}`, d]));
    return PLAYBOOKS.map((p) => {
      const steps = p.steps.map((s) => ({ ...s, done: map.get(`${p.key}/${s.key}`) ?? null }));
      return { ...p, steps, done: steps.filter((s) => s.done).length, total: steps.length };
    });
  };

  w.get('/playbooks', (req, res) => res.json(progress(req.ws!.id)));

  w.put('/playbooks/:pb/:step', canEdit, (req, res) => {
    const pb = PLAYBOOKS.find((p) => p.key === req.params.pb);
    const step = pb?.steps.find((s) => s.key === req.params.step);
    if (!pb || !step) throw notFound();
    const { done } = z.object({ done: z.boolean() }).parse(req.body);
    if (done) db.prepare('INSERT OR IGNORE INTO playbook_steps (workspace_id, playbook, step, done_by) VALUES (?, ?, ?, ?)').run(req.ws!.id, pb.key, step.key, req.user!.id);
    else db.prepare('DELETE FROM playbook_steps WHERE workspace_id = ? AND playbook = ? AND step = ?').run(req.ws!.id, pb.key, step.key);
    log(db, req, 'playbook', null, 'update', `${done ? 'Completed' : 'Reopened'} “${step.title}”`);
    res.json(progress(req.ws!.id).find((p) => p.key === pb.key));
  });

  w.get('/activity', (req, res) => {
    const { before, limit } = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(100).default(40) }).parse(req.query);
    res.json(
      db
        .prepare(
          `SELECT a.id, a.entity, a.entity_id, a.action, a.summary, a.created_at, u.name AS user FROM activity a LEFT JOIN users u ON u.id = a.user_id
           WHERE a.workspace_id = ? ${before ? 'AND a.id < ?' : ''} ORDER BY a.id DESC LIMIT ?`,
        )
        .all(...(before ? [req.ws!.id, before, limit] : [req.ws!.id, limit])),
    );
  });

  w.get('/finance', (req, res) => res.json(finance(db, req.ws!.id)));

  w.get('/home', (req, res) => {
    const ws = req.ws!.id;
    const one = (sql: string, ...p: unknown[]) => db.prepare(sql).get(ws, ...p) as any;
    const all = (sql: string, ...p: unknown[]) => db.prepare(sql).all(ws, ...p);
    const books = progress(ws);
    res.json({
      counts: {
        ideas: one('SELECT COUNT(*) n FROM ideas WHERE workspace_id = ?').n,
        contacts: one('SELECT COUNT(*) n FROM contacts WHERE workspace_id = ?').n,
        interviews: one('SELECT COUNT(*) n FROM interviews WHERE workspace_id = ?').n,
        hypotheses: one('SELECT COUNT(*) n FROM hypotheses WHERE workspace_id = ?').n,
        validated: one("SELECT COUNT(*) n FROM hypotheses WHERE workspace_id = ? AND status = 'validated'").n,
        invalidated: one("SELECT COUNT(*) n FROM hypotheses WHERE workspace_id = ? AND status = 'invalidated'").n,
        running: one("SELECT COUNT(*) n FROM experiments WHERE workspace_id = ? AND status = 'running'").n,
        open: one("SELECT COUNT(*) n FROM tasks WHERE workspace_id = ? AND status != 'done'").n,
        overdue: one("SELECT COUNT(*) n FROM tasks WHERE workspace_id = ? AND status != 'done' AND due_on < date('now')").n,
        doneWeek: one("SELECT COUNT(*) n FROM tasks WHERE workspace_id = ? AND done_at >= datetime('now', '-7 days')").n,
        pipeline: one("SELECT COUNT(*) n FROM investors WHERE workspace_id = ? AND stage NOT IN ('target', 'passed')").n,
        committed: one("SELECT COALESCE(SUM(amount), 0) n FROM investors WHERE workspace_id = ? AND stage = 'committed'").n,
      },
      tasks: all(
        `SELECT t.id, t.title, t.status, t.priority, t.due_on, u.name AS assignee FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
         WHERE t.workspace_id = ? AND t.status != 'done' AND (t.due_on IS NULL OR t.due_on <= date('now', '+7 days'))
         ORDER BY t.assignee_id = ? DESC, COALESCE(t.due_on, '9999'), t.priority DESC LIMIT 8`,
        req.user!.id,
      ),
      agenda: all(
        `SELECT 'event' AS type, id, title, starts_at AS at, kind FROM events WHERE workspace_id = ? AND starts_at >= date('now') AND starts_at < date('now', '+14 days')
         UNION ALL SELECT 'investor', id, name || ': ' || COALESCE(next_step, 'follow up'), next_on, stage FROM investors WHERE workspace_id = ? AND next_on >= date('now') AND next_on < date('now', '+14 days')
         UNION ALL SELECT 'milestone', id, title, due_on, status FROM milestones WHERE workspace_id = ? AND status != 'done' AND due_on >= date('now') AND due_on < date('now', '+14 days')
         ORDER BY at LIMIT 8`,
        ws,
        ws,
      ),
      metrics: all(
        `SELECT k.id, k.name, k.unit, k.goal, k.direction,
          (SELECT value FROM metric_points p WHERE p.metric_id = k.id ORDER BY on_date DESC LIMIT 1) AS latest,
          (SELECT value FROM metric_points p WHERE p.metric_id = k.id ORDER BY on_date DESC LIMIT 1 OFFSET 1) AS previous,
          (SELECT json_group_array(value) FROM (SELECT value FROM metric_points p WHERE p.metric_id = k.id ORDER BY on_date DESC LIMIT 16)) AS spark
         FROM metrics k WHERE k.workspace_id = ? ORDER BY k.updated_at DESC LIMIT 4`,
      ).map((m: any) => ({ ...m, spark: (JSON.parse(m.spark) as number[]).reverse() })),
      finance: finance(db, ws),
      playbook: books.find((b) => b.done > 0 && b.done < b.total) ?? books.find((b) => b.done < b.total) ?? null,
      activity: all('SELECT a.id, a.summary, a.created_at, a.entity, a.entity_id, u.name AS user FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.workspace_id = ? ORDER BY a.id DESC LIMIT 10'),
    });
  });

  w.get('/search', (req, res) => {
    const { q } = z.object({ q: z.string().trim().min(1).max(100) }).parse(req.query);
    const p = like(q);
    const find = (type: string, sql: string, n: number) => (db.prepare(sql).all(req.ws!.id, ...Array(n).fill(p)) as any[]).map((x) => ({ type, ...x }));
    res.json([
      ...find('idea', "SELECT id, title, status AS meta FROM ideas WHERE workspace_id = ? AND (title LIKE ? ESCAPE '\\' OR problem LIKE ? ESCAPE '\\') LIMIT 5", 2),
      ...find('task', "SELECT id, title, status AS meta FROM tasks WHERE workspace_id = ? AND title LIKE ? ESCAPE '\\' LIMIT 5", 1),
      ...find('contact', "SELECT id, name AS title, company AS meta FROM contacts WHERE workspace_id = ? AND (name LIKE ? ESCAPE '\\' OR company LIKE ? ESCAPE '\\') LIMIT 5", 2),
      ...find('hypothesis', "SELECT id, statement AS title, status AS meta FROM hypotheses WHERE workspace_id = ? AND statement LIKE ? ESCAPE '\\' LIMIT 5", 1),
      ...find('milestone', "SELECT id, title, status AS meta FROM milestones WHERE workspace_id = ? AND title LIKE ? ESCAPE '\\' LIMIT 5", 1),
      ...find('experiment', "SELECT id, title, status AS meta FROM experiments WHERE workspace_id = ? AND title LIKE ? ESCAPE '\\' LIMIT 5", 1),
      ...find('investor', "SELECT id, name AS title, firm AS meta FROM investors WHERE workspace_id = ? AND (name LIKE ? ESCAPE '\\' OR firm LIKE ? ESCAPE '\\') LIMIT 5", 2),
      ...find('doc', "SELECT id, title, NULL AS meta FROM docs WHERE workspace_id = ? AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\') LIMIT 5", 2),
      ...(db.prepare("SELECT id FROM app_records WHERE workspace_id = ? AND data LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 8").all(req.ws!.id, p) as { id: number }[]).flatMap((r) => {
        const x = resolve(db, req.ws!.id, `record:${r.id}`);
        return x ? [{ type: 'record', id: r.id, title: x.title, meta: x.label, path: x.path }] : [];
      }),
    ]);
  });

  return { router: r, scoped: w };
}

export function finance(db: DB, ws: number) {
  const w = db.prepare('SELECT cash, cash_on, currency FROM workspaces WHERE id = ?').get(ws) as any;
  const since = db
    .prepare("SELECT COALESCE(SUM(CASE kind WHEN 'income' THEN amount ELSE -amount END), 0) n FROM transactions WHERE workspace_id = ? AND (? IS NULL OR on_date > ?)")
    .get(ws, w.cash_on, w.cash_on) as any;
  const months = db
    .prepare(
      `SELECT strftime('%Y-%m', on_date) AS month,
         SUM(CASE kind WHEN 'income' THEN amount ELSE 0 END) AS income,
         SUM(CASE kind WHEN 'expense' THEN amount ELSE 0 END) AS expense
       FROM transactions WHERE workspace_id = ? AND on_date >= date('now', 'start of month', '-11 months')
       GROUP BY month ORDER BY month`,
    )
    .all(ws) as { month: string; income: number; expense: number }[];
  const current = new Date().toISOString().slice(0, 7);
  const full = months.filter((m) => m.month < current).slice(-3);
  const burn = full.length ? full.reduce((s, m) => s + m.expense - m.income, 0) / full.length : 0;
  const cash = w.cash + since.n;
  const categories = db
    .prepare(
      "SELECT category, SUM(amount) AS total FROM transactions WHERE workspace_id = ? AND kind = 'expense' AND on_date >= date('now', '-90 days') GROUP BY category ORDER BY total DESC LIMIT 8",
    )
    .all(ws);
  const recurring = db.prepare("SELECT COALESCE(SUM(CASE kind WHEN 'income' THEN amount ELSE -amount END), 0) n FROM transactions WHERE workspace_id = ? AND recurring = 1 AND on_date >= date('now', '-31 days')").get(ws) as any;
  return {
    currency: w.currency,
    cash: Math.round(cash * 100) / 100,
    burn: Math.round(burn * 100) / 100,
    runway: burn > 0 ? Math.round((cash / burn) * 10) / 10 : null,
    recurring: recurring.n,
    months,
    categories,
  };
}
