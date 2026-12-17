import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const join = async (role: 'editor' | 'viewer') => {
  const inv = await t.ana.post(t.w('/invites')).send({ role });
  expect(inv.status).toBe(201);
  expect((await t.ben.post('/api/workspaces/join').send({ token: inv.body.token })).status).toBe(200);
  return inv.body.token as string;
};

describe('auth', () => {
  it('blocks anonymous access', async () => {
    expect((await t.anon.get('/api/workspaces')).status).toBe(401);
    expect((await t.anon.get(t.w('/ideas'))).status).toBe(401);
  });

  it('rejects duplicate emails and weak passwords', async () => {
    expect((await t.anon.post('/api/auth/register').send({ name: 'X', email: 'ANA@test.kz', password: 'long-enough-1', consent: true })).status).toBe(409);
    const weak = await t.anon.post('/api/auth/register').send({ name: 'X', email: 'x@test.kz', password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.fields[0].path).toBe('password');
  });

  it('locks login after five failures and keeps the lock after a restart', async () => {
    for (let i = 0; i < 5; i++) expect((await t.anon.post('/api/auth/login').send({ email: 'ana@test.kz', password: 'nope' })).status).toBe(401);
    expect((await request(createApp(t.db)).post('/api/auth/login').send({ email: 'ana@test.kz', password: 'Ana-password-1' })).status).toBe(429);
  });

  it('logs out and changes password only with the current one', async () => {
    expect((await t.ana.patch('/api/auth/me').send({ current: 'wrong', password: 'new-password-123' })).status).toBe(400);
    expect((await t.ana.patch('/api/auth/me').send({ current: 'Ana-password-1', password: 'new-password-123' })).status).toBe(200);
    expect((await t.ana.get('/api/auth/me')).status).toBe(200);
    await t.ana.post('/api/auth/logout');
    expect((await t.ana.get('/api/auth/me')).status).toBe(401);
  });

  it('stops password spraying, sign-up probing and current-password guessing', async () => {
    for (let i = 0; i < 30; i++) await t.anon.post('/api/auth/login').send({ email: `nobody${i}@test.kz`, password: 'wrong-password' });
    expect((await t.anon.post('/api/auth/login').send({ email: 'ben@test.kz', password: 'Ben-password-1' })).status).toBe(429);
    const probes = [];
    for (let i = 0; i < 9; i++) probes.push((await t.anon.post('/api/auth/register').send({ name: 'X', email: 'ana@test.kz', password: 'some-password-1', consent: true })).status);
    expect(probes.slice(-1)[0]).toBe(429);
    for (let i = 0; i < 5; i++) await t.ana.patch('/api/auth/me').send({ current: 'guess', password: 'new-password-123' });
    expect((await t.ana.patch('/api/auth/me').send({ current: 'Ana-password-1', password: 'new-password-123' })).status).toBe(429);
  });

  it('only accepts JSON bodies', async () => {
    expect((await t.ana.post(t.w('/ideas')).type('form').send('title=x')).status).toBe(415);
  });
});

describe('workspace isolation', () => {
  it('hides other workspaces completely', async () => {
    const idea = (await t.ana.post(t.w('/ideas')).send({ title: 'Secret' })).body;
    expect((await t.ben.get(t.w())).status).toBe(404);
    expect((await t.ben.get(t.w(`/ideas/${idea.id}`))).status).toBe(404);
    expect((await t.ben.get(t.w('/export.json'))).status).toBe(404);
    const own = (await t.ben.post('/api/workspaces').send({ name: 'Ben Co' })).body.id;
    expect((await t.ben.get(`/api/workspaces/${own}/ideas/${idea.id}`)).status).toBe(404);
    expect((await t.ben.patch(`/api/workspaces/${own}/ideas/${idea.id}`).send({ title: 'x' })).status).toBe(404);
  });

  it('refuses links to records of another workspace', async () => {
    const other = (await t.ben.post('/api/workspaces').send({ name: 'Ben Co' })).body.id;
    const m = (await t.ben.post(`/api/workspaces/${other}/milestones`).send({ title: 'Theirs' })).body;
    const bad = await t.ana.post(t.w('/tasks')).send({ title: 'x', milestone_id: m.id });
    expect(bad.status).toBe(400);
    expect((await t.ana.post(t.w('/tasks')).send({ title: 'x', assignee_id: 2 })).status).toBe(400);
  });
});

describe('roles and invites', () => {
  it('viewers read but cannot write', async () => {
    await join('viewer');
    expect((await t.ben.get(t.w('/ideas'))).status).toBe(200);
    expect((await t.ben.post(t.w('/ideas')).send({ title: 'x' })).status).toBe(403);
    expect((await t.ben.post(t.w('/invites')).send({ role: 'editor' })).status).toBe(403);
  });

  it('invite links work once', async () => {
    const tok = await join('editor');
    const cara = request.agent(t.app);
    await cara.post('/api/auth/register').send({ name: 'Cara', email: 'cara@test.kz', password: 'Cara-password-1', consent: true });
    expect((await cara.post('/api/workspaces/join').send({ token: tok })).status).toBe(400);
    expect((await t.ben.post(t.w('/ideas')).send({ title: 'From Ben' })).status).toBe(201);
  });

  it('keeps at least one owner and lets members leave', async () => {
    await join('editor');
    expect((await t.ana.delete(t.w('/members/1'))).status).toBe(400);
    expect((await t.ben.delete(t.w('/members/2'))).status).toBe(204);
    expect((await t.ben.get(t.w())).status).toBe(404);
  });

  it('deleting a workspace needs the name typed', async () => {
    expect((await t.ana.delete(t.w()).send({ confirm: 'nope' })).status).toBe(400);
    expect((await t.ana.delete(t.w()).send({ confirm: 'Rocket' })).status).toBe(204);
    expect((await t.ana.get(t.w())).status).toBe(404);
  });
});

describe('modules', () => {
  it('ideas: CRUDL with score, search, filter and sort', async () => {
    const a = (await t.ana.post(t.w('/ideas')).send({ title: 'Laundry app', pain: 5, market: 4, edge: 3, feasibility: 4, passion: 5 })).body;
    expect(a.score).toBe(84);
    await t.ana.post(t.w('/ideas')).send({ title: 'Pet taxi', status: 'parked' });
    expect((await t.ana.get(t.w('/ideas?q=laundry'))).body.items).toHaveLength(1);
    expect((await t.ana.get(t.w('/ideas?status=parked'))).body.items[0].title).toBe('Pet taxi');
    expect((await t.ana.get(t.w('/ideas?sort=-score'))).body.items[0].id).toBe(a.id);
    expect((await t.ana.get(t.w('/ideas?sort=password_hash'))).status).toBe(400);
    expect((await t.ana.patch(t.w(`/ideas/${a.id}`)).send({ pain: 9 })).status).toBe(400);
    expect((await t.ana.patch(t.w(`/ideas/${a.id}`)).send({ status: 'validated' })).body.status).toBe('validated');
    expect((await t.ana.delete(t.w(`/ideas/${a.id}`))).status).toBe(204);
    expect((await t.ana.get(t.w(`/ideas/${a.id}`))).status).toBe(404);
  });

  it('interviews link evidence to hypotheses', async () => {
    const c = (await t.ana.post(t.w('/contacts')).send({ name: 'Dana', company: 'Cafe' })).body;
    const h = (await t.ana.post(t.w('/hypotheses')).send({ statement: 'Cafes lose 10% to waste' })).body;
    const i = (await t.ana.post(t.w('/interviews')).send({ contact_id: c.id, held_on: '2026-12-01', signal: 'strong' })).body;
    const ev = await t.ana.put(t.w(`/interviews/${i.id}/evidence`)).send([{ hypothesis_id: h.id, verdict: 'supports' }]);
    expect(ev.body).toHaveLength(1);
    expect((await t.ana.get(t.w(`/hypotheses/${h.id}`))).body.supports).toBe(1);
    expect((await t.ana.get(t.w(`/contacts/${c.id}`))).body.interviews).toBe(1);
  });

  it('tasks record completion time', async () => {
    const task = (await t.ana.post(t.w('/tasks')).send({ title: 'Ship', due_on: '2026-12-20' })).body;
    expect(task.done_at).toBeNull();
    expect((await t.ana.patch(t.w(`/tasks/${task.id}`)).send({ status: 'done' })).body.done_at).not.toBeNull();
    expect((await t.ana.patch(t.w(`/tasks/${task.id}`)).send({ status: 'todo' })).body.done_at).toBeNull();
  });

  it('metrics keep one point per day and expose a sparkline', async () => {
    const m = (await t.ana.post(t.w('/metrics')).send({ name: 'Users', goal: 100 })).body;
    await t.ana.put(t.w(`/metrics/${m.id}/points`)).send({ on_date: '2026-12-01', value: 10 });
    await t.ana.put(t.w(`/metrics/${m.id}/points`)).send({ on_date: '2026-12-02', value: 15 });
    await t.ana.put(t.w(`/metrics/${m.id}/points`)).send({ on_date: '2026-12-02', value: 18 });
    const got = (await t.ana.get(t.w(`/metrics/${m.id}`))).body;
    expect([got.latest, got.previous, got.spark.length]).toEqual([18, 10, 2]);
  });

  it('finance computes cash, burn and runway', async () => {
    const month = (n: number) => {
      const d = new Date();
      d.setUTCDate(15);
      d.setUTCMonth(d.getUTCMonth() - n);
      return d.toISOString().slice(0, 10);
    };
    for (const n of [1, 2, 3]) await t.ana.post(t.w('/transactions')).send({ on_date: month(n), kind: 'expense', amount: 120_000, category: 'Servers' });
    await t.ana.post(t.w('/transactions')).send({ on_date: month(1), kind: 'income', amount: 30_000, category: 'Sales' });
    const f = (await t.ana.get(t.w('/finance'))).body;
    expect(f.burn).toBe(110_000);
    expect(f.cash).toBe(1_000_000 - 360_000 + 30_000);
    expect(f.runway).toBeCloseTo(6.1, 1);
    expect((await t.ana.post(t.w('/transactions')).send({ on_date: month(0), kind: 'expense', amount: -5, category: 'x' })).status).toBe(400);
  });

  it('canvas versions can be restored', async () => {
    const c = (await t.ana.post(t.w('/canvases')).send({ kind: 'lean', title: 'v1', blocks: { problem: 'A' } })).body;
    await t.ana.post(t.w(`/canvases/${c.id}/versions`)).send({ label: 'First' });
    await t.ana.patch(t.w(`/canvases/${c.id}`)).send({ blocks: { problem: 'B' } });
    const v = (await t.ana.get(t.w(`/canvases/${c.id}/versions`))).body[0];
    expect((await t.ana.post(t.w(`/canvases/${c.id}/versions/${v.id}/restore`))).body.blocks.problem).toBe('A');
  });

  it('playbooks and slides track progress', async () => {
    const pb = (await t.ana.put(t.w('/playbooks/validate/segment')).send({ done: true })).body;
    expect(pb.done).toBe(1);
    expect((await t.ana.put(t.w('/playbooks/validate/nope')).send({ done: true })).status).toBe(404);
    await t.ana.put(t.w('/slides/problem')).send({ body: 'Cafes waste food' });
    expect((await t.ana.get(t.w('/slides'))).body.find((s: any) => s.key === 'problem').body).toBe('Cafes waste food');
  });

  it('home, search and activity respond', async () => {
    await t.ana.post(t.w('/tasks')).send({ title: 'Call Dana' });
    expect((await t.ana.get(t.w('/home'))).body.counts.open).toBe(1);
    expect((await t.ana.get(t.w('/search?q=dana'))).body[0].type).toBe('task');
    expect((await t.ana.get(t.w('/activity'))).body.length).toBeGreaterThan(0);
  });
});

describe('exchange', () => {
  it('exports and re-imports a whole workspace', async () => {
    const c = (await t.ana.post(t.w('/contacts')).send({ name: 'Dana' })).body;
    const h = (await t.ana.post(t.w('/hypotheses')).send({ statement: 'H' })).body;
    const i = (await t.ana.post(t.w('/interviews')).send({ contact_id: c.id, held_on: '2026-12-01' })).body;
    await t.ana.put(t.w(`/interviews/${i.id}/evidence`)).send([{ hypothesis_id: h.id, verdict: 'refutes' }]);
    const parent = (await t.ana.post(t.w('/docs')).send({ title: 'Parent' })).body;
    await t.ana.post(t.w('/docs')).send({ title: 'Child', parent_id: parent.id });
    const dump = (await t.ana.get(t.w('/export.json'))).body;
    const id = (await t.ben.post('/api/workspaces/import').send(dump)).body.id;
    const iv = (await t.ben.get(`/api/workspaces/${id}/interviews`)).body.items[0];
    expect(iv.contact_name).toBe('Dana');
    expect(iv.evidence[0].verdict).toBe('refutes');
    const tree = (await t.ben.get(`/api/workspaces/${id}/docs/tree`)).body;
    expect(tree.find((d: any) => d.title === 'Child').parent_id).toBe(tree.find((d: any) => d.title === 'Parent').id);
  });

  it('imports CSV with per-row errors and exports formula-safe CSV', async () => {
    const r = (await t.ana.post(t.w('/import/contacts')).send({ csv: 'Name,Company,Stage\nDana,Cafe,lead\n,NoName,lead\n=cmd(),Evil,lead' })).body;
    expect([r.imported, r.skipped, r.errors[0].row]).toEqual([2, 1, 3]);
    const csv = (await t.ana.get(t.w('/export/contacts.csv'))).text;
    expect(csv).toContain("'=cmd()");
  });
});

describe('public links', () => {
  it('share page and calendar only work while enabled', async () => {
    await t.ana.put(t.w('/slides/problem')).send({ body: 'Pain' });
    await t.ana.post(t.w('/events')).send({ title: 'Demo, day', starts_at: '2026-12-20T10:00' });
    const share = (await t.ana.post(t.w('/tokens/share')).send({ enabled: true })).body.token;
    const ics = (await t.ana.post(t.w('/tokens/ics')).send({ enabled: true })).body.token;
    const page = (await t.anon.get(`/api/public/share/${share}`)).body;
    expect([page.name, page.slides[0].label]).toEqual(['Rocket', 'Problem']);
    expect(JSON.stringify(page)).not.toContain('@test.kz');
    const cal = await t.anon.get(`/api/public/calendar/${ics}.ics`);
    expect(cal.headers['content-type']).toMatch(/text\/calendar/);
    expect(cal.text).toContain('SUMMARY:Demo\\, day');
    await t.ana.post(t.w('/tokens/share')).send({ enabled: false });
    expect((await t.anon.get(`/api/public/share/${share}`)).status).toBe(404);
  });
});

describe('desk', () => {
  const layout = (path: string | null = 'docs/3') => ({
    active: 0,
    spaces: [{ id: 'main', name: 'Main', windows: [{ id: 'w1', app: 'docs', path, x: 10, y: 10, w: 600, h: 400, z: 1, min: false, max: false, note: null, color: null }] }],
  });

  it('keeps a personal layout per member and hides it from others', async () => {
    expect((await t.ana.get(t.w('/desk'))).body).toBeNull();
    expect((await t.ana.put(t.w('/desk')).send(layout())).status).toBe(200);
    expect((await t.ana.get(t.w('/desk'))).body.spaces[0].windows[0].path).toBe('docs/3');
    expect((await t.ben.get(t.w('/desk'))).status).toBe(404);
    await join('viewer');
    expect((await t.ben.get(t.w('/desk'))).body).toBeNull();
    expect((await t.ben.put(t.w('/desk')).send(layout('ideas'))).status).toBe(200);
    expect((await t.ana.get(t.w('/desk'))).body.spaces[0].windows[0].path).toBe('docs/3');
  });

  it('refuses window paths that leave the app', async () => {
    for (const bad of ['//evil.com', 'javascript:alert(1)', 'https://evil.com', '../api/auth', 'docs/1/../../x', 'docs?x=<script>'])
      expect((await t.ana.put(t.w('/desk')).send(layout(bad))).status).toBe(400);
  });

  it('only lets its own pages frame the app', async () => {
    const res = await t.anon.get('/api/health');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });
});

describe('desktop host lock', () => {
  it('answers only requests addressed to the local server', async () => {
    const { openDb } = await import('../src/db');
    const app = createApp(openDb(':memory:'), { hosts: () => ['127.0.0.1:4777'] });
    expect((await request(app).get('/api/health').set('Host', '127.0.0.1:4777')).status).toBe(200);
    expect((await request(app).get('/api/health').set('Host', 'evil.example:4777')).status).toBe(421);
  });
});

describe('privacy', () => {
  it('needs consent to sign up and records when it was given', async () => {
    const t = await setup();
    const no = await t.anon.post('/api/auth/register').send({ name: 'N', email: 'n@test.kz', password: 'long-enough-1' });
    expect(no.status).toBe(400);
    expect(JSON.stringify(no.body)).toContain('Please agree');
    expect((await t.anon.post('/api/auth/register').send({ name: 'N', email: 'n@test.kz', password: 'long-enough-1', consent: 'yes' })).status).toBe(400);
    expect((await t.anon.post('/api/auth/register').send({ name: 'N', email: 'n@test.kz', password: 'long-enough-1', consent: true })).status).toBe(201);
    expect((t.db.prepare("SELECT consented_at FROM users WHERE email = 'n@test.kz'").get() as any).consented_at).toBeTruthy();
  });

  it('deletes an account and everything only that person owned', async () => {
    const t = await setup();
    const ws = (await t.ana.post('/api/workspaces').send({ name: 'Solo' })).body.id;
    await t.ana.post(`/api/workspaces/${ws}/ideas`).send({ title: 'mine' });
    expect((await t.ana.delete('/api/auth/me').send({ password: 'wrong' })).status).toBe(400);
    expect((await t.ana.delete('/api/auth/me').send({ password: 'Ana-password-1' })).status).toBe(204);
    expect(t.db.prepare("SELECT COUNT(*) n FROM users WHERE email = 'ana@test.kz'").get()).toEqual({ n: 0 });
    expect(t.db.prepare('SELECT COUNT(*) n FROM workspaces WHERE id = ?').get(ws)).toEqual({ n: 0 });
    expect(t.db.prepare('SELECT COUNT(*) n FROM ideas WHERE workspace_id = ?').get(ws)).toEqual({ n: 0 });
    expect((await t.ana.get('/api/auth/me')).status).toBe(401);
  });
});
