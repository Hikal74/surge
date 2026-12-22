import { beforeEach, describe, expect, it } from 'vitest';
import { setup } from './helpers';
import { checkUrl, isPublic, send } from '../src/outbound';
import { nextAt, render } from '../src/automations';

let sent: { url: string; body: string }[] = [];
let answer = 200;
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  sent = [];
  answer = 200;
  t = await setup({ send: async (url, body) => (sent.push({ url, body }), { status: answer, body: '' }) });
});

const idle = () => t.app.locals.automations.idle();
const uid = (name: string) => (t.db.prepare('SELECT id FROM users WHERE name = ?').get(name) as { id: number }).id;
const join = async (role: 'editor' | 'viewer') => {
  const inv = await t.ana.post(t.w('/invites')).send({ role });
  await t.ben.post('/api/workspaces/join').send({ token: inv.body.token });
};
const general = async () => (await t.ana.get(t.w('/channels'))).body[0].id as number;
const make = (agent = t.ana, body: object) => agent.post(t.w('/automations')).send(body);
const runs = async (id: number) => (await t.ana.get(t.w(`/automations/${id}/runs`))).body;

describe('automations', () => {
  it('reacts to a change, fills in templates and keeps a history', async () => {
    await join('editor');
    const ch = await general();
    const a = await make(t.ana, {
      name: 'Celebrate',
      trigger: { type: 'change', kind: 'task', action: 'update', field: 'status' },
      conditions: [{ field: 'status', op: 'became', value: 'done' }],
      steps: [
        { type: 'post_message', channel_id: ch, message: '{{actor}} finished {{record.title}} ({{record.missing}})' },
        { type: 'create_task', title: 'Follow up on {{record.title}}', assignee: 'actor', due_days: 2 },
      ],
    });
    expect(a.status).toBe(201);
    const task = (await t.ben.post(t.w('/tasks')).send({ title: 'Ship v2' })).body.id;
    await t.ben.patch(t.w(`/tasks/${task}`)).send({ priority: 2 });
    await idle();
    expect(await runs(a.body.id)).toHaveLength(0);
    await t.ben.patch(t.w(`/tasks/${task}`)).send({ status: 'done' });
    await idle();
    const r = await runs(a.body.id);
    expect(r).toHaveLength(1);
    expect(r[0].status).toBe('ok');
    const msgs = (await t.ana.get(t.w(`/comments?ref=channel:${ch}`))).body.items;
    expect(msgs[0]).toMatchObject({ body: 'Ben finished Ship v2 ()', automation: 'Celebrate' });
    const follow = t.db.prepare("SELECT * FROM tasks WHERE title = 'Follow up on Ship v2'").get() as any;
    expect(follow.assignee_id).toBe(uid('Ben'));
    expect((await t.ben.get(t.w('/inbox'))).body.items[0].summary).toContain('“Celebrate” gave you the task');
    const act = t.db.prepare("SELECT source, data FROM activity WHERE entity = 'task' AND summary LIKE '%Follow up%'").get() as any;
    expect(act.source).toBe('automation');
    expect(JSON.parse(act.data).automation).toBe(a.body.id);
  });

  it('updates app records when a field becomes a value', async () => {
    const app = (await t.ana.post(t.w('/apps')).send({ name: 'Hiring', template: 'hiring' })).body;
    const tid = app.types[0].id;
    const a = await make(t.ana, {
      name: 'Offer prep',
      trigger: { type: 'change', kind: `record:${tid}`, action: 'update', field: 'stage' },
      conditions: [{ field: 'stage', op: 'became', value: 'Offer' }],
      steps: [
        { type: 'update_record', data: { notes: 'Offer sent on {{today}}', rating: '5' } },
        { type: 'notify', to: ['owners'], message: '{{record.name}} reached the offer stage' },
      ],
    });
    expect(a.status).toBe(201);
    const rec = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Dana', stage: 'Applied' } })).body.id;
    await t.ana.patch(t.w(`/records/${rec}`)).send({ data: { stage: 'Offer' } });
    await idle();
    const data = (await t.ana.get(t.w(`/records/${rec}`))).body.data;
    expect(data.notes).toMatch(/^Offer sent on \d{4}-\d{2}-\d{2}$/);
    expect(data.rating).toBe(5);
    expect((await t.ana.get(t.w('/inbox'))).body.items[0]).toMatchObject({ kind: 'automation', summary: 'Offer prep: Dana reached the offer stage' });
  });

  it('cannot loop forever', async () => {
    await make(t.ana, { name: 'Self', trigger: { type: 'change', kind: 'task', action: 'create' }, steps: [{ type: 'create_task', title: 'again' }] });
    await make(t.ana, { name: 'Ping', trigger: { type: 'change', kind: 'idea', action: 'create' }, steps: [{ type: 'create_task', title: 'from idea' }] });
    await make(t.ana, { name: 'Pong', trigger: { type: 'change', kind: 'task', action: 'create' }, steps: [{ type: 'create_record', type_id: 999999, data: {} }] }).then((r) => expect(r.status).toBe(400));
    await t.ana.post(t.w('/tasks')).send({ title: 'start' });
    await t.ana.post(t.w('/ideas')).send({ title: 'idea' });
    await idle();
    const n = (t.db.prepare('SELECT COUNT(*) n FROM tasks').get() as any).n;
    expect(n).toBeLessThanOrEqual(5);
  });

  it('pauses itself when it runs too often', async () => {
    const a = (await make(t.ana, { name: 'Busy', trigger: { type: 'manual' }, steps: [{ type: 'notify', to: ['owners'], message: 'hi' }] })).body;
    for (let i = 0; i < 32; i++) await t.ana.post(t.w(`/automations/${a.id}/run`));
    await idle();
    const now = (await t.ana.get(t.w(`/automations/${a.id}`))).body;
    expect(now.enabled).toBe(false);
    expect(now.paused_reason).toMatch(/30 times/);
  });

  it('runs with the rights of whoever set it up', async () => {
    await join('viewer');
    expect((await make(t.ben, { name: 'x', trigger: { type: 'manual' }, steps: [{ type: 'notify', to: ['owners'], message: 'x' }] })).status).toBe(403);
    await t.ana.patch(t.w(`/members/${uid('Ben')}`)).send({ role: 'editor' });
    const hook = { type: 'webhook', url: 'https://hooks.example.com/x' };
    expect((await make(t.ben, { name: 'leak', trigger: { type: 'manual' }, steps: [hook] })).status).toBe(403);
    const owners = (await make(t.ana, { name: 'Owner hook', trigger: { type: 'manual' }, steps: [hook] })).body;
    const body = { name: 'Owner hook', trigger: { type: 'manual' }, steps: [hook] };
    expect((await t.ben.put(t.w(`/automations/${owners.id}`)).send(body)).status).toBe(403);
    const benAuto = (await make(t.ben, { name: 'Ben', trigger: { type: 'manual' }, steps: [{ type: 'create_task', title: 'by ben' }] })).body;
    await t.ana.patch(t.w(`/members/${uid('Ben')}`)).send({ role: 'viewer' });
    await t.ana.post(t.w(`/automations/${benAuto.id}/run`));
    await idle();
    const after = (await t.ana.get(t.w(`/automations/${benAuto.id}`))).body;
    expect([after.enabled, (await runs(benAuto.id))[0].status]).toEqual([false, 'skipped']);
    expect(t.db.prepare("SELECT COUNT(*) n FROM tasks WHERE title = 'by ben'").get()).toEqual({ n: 0 });
    await t.ana.patch(t.w(`/members/${uid('Ben')}`)).send({ role: 'editor' });
    const again = (await make(t.ben, { name: 'Ben 2', trigger: { type: 'manual' }, steps: [{ type: 'create_task', title: 'x' }] })).body;
    await t.ana.delete(t.w(`/members/${uid('Ben')}`));
    expect((await t.ana.get(t.w(`/automations/${again.id}`))).body.paused_reason).toMatch(/left/);
    const k = (await t.ana.post(t.w('/keys')).send({ name: 'w', scope: 'write' })).body.key;
    expect((await t.anon.get(t.w('/automations')).set({ Authorization: `Bearer ${k}` })).status).toBe(403);
  });

  it('only accepts things from its own workspace', async () => {
    const other = (await t.ben.post('/api/workspaces').send({ name: 'Other' })).body.id;
    const theirChannel = (await t.ben.get(`/api/workspaces/${other}/channels`)).body[0].id;
    const theirMetric = (await t.ben.post(`/api/workspaces/${other}/metrics`).send({ name: 'Sales' })).body.id;
    const theirApp = (await t.ben.post(`/api/workspaces/${other}/apps`).send({ name: 'Secret' })).body;
    const base = { name: 'x', trigger: { type: 'manual' } };
    for (const step of [
      { type: 'post_message', channel_id: theirChannel, message: 'x' },
      { type: 'add_metric', metric_id: theirMetric, value: '1' },
      { type: 'create_record', type_id: theirApp.types[0].id, data: {} },
      { type: 'notify', to: [uid('Ben')], message: 'x' },
      { type: 'create_task', title: 'x', assignee: uid('Ben') },
    ])
      expect((await make(t.ana, { ...base, steps: [step] })).status).toBe(400);
    expect((await make(t.ana, { ...base, trigger: { type: 'change', kind: `record:${theirApp.types[0].id}` }, steps: [{ type: 'notify', to: ['owners'], message: 'x' }] })).status).toBe(400);
    expect((await make(t.ana, { ...base, trigger: { type: 'change', kind: 'users' }, steps: [{ type: 'notify', to: ['owners'], message: 'x' }] })).status).toBe(400);
    expect((await make(t.ana, { ...base, trigger: { type: 'change', kind: 'task', field: 'password_hash' }, steps: [{ type: 'notify', to: ['owners'], message: 'x' }] })).status).toBe(400);
    expect((await make(t.ana, { ...base, trigger: { type: 'metric', metric_id: theirMetric, op: 'above', value: 1 }, steps: [{ type: 'notify', to: ['owners'], message: 'x' }] })).status).toBe(400);
  });

  it('templates cannot reach outside the data they are given', () => {
    const ctx = { record: { title: 'A', tags: ['x', 'y'] } };
    expect(render('{{record.title}} {{record.tags}} {{constructor.name}} {{record.__proto__}} {{record.title.length}} {{ record.toString }}', ctx)).toBe('A x, y    ');
    expect(render('{{process.env.DATA_KEY}}{{global}}', ctx)).toBe('');
  });

  it('refuses private and local addresses for outgoing calls', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.70', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1', '64:ff9b::7f00:1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::127.0.0.1'])
      expect(isPublic(ip)).toBe(false);
    for (const ip of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) expect(isPublic(ip)).toBe(true);
    for (const url of ['http://example.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://169.254.169.254/latest', 'https://user:pw@example.com/', 'https://example.com:8443/', 'https://router.lan/', 'https://intranet/', 'file:///etc/passwd'])
      expect(() => checkUrl(url)).toThrow();
    await expect(send('https://10.0.0.1/hook', '{}')).rejects.toThrow();
    expect(() => checkUrl('https://hooks.example.com/abc?x=1')).not.toThrow();
  });

  it('sends to other services and records failures', async () => {
    const a = (await make(t.ana, { name: 'Tell Make', trigger: { type: 'change', kind: 'idea', action: 'create' }, steps: [{ type: 'webhook', url: 'https://hook.example.com/abc' }] })).body;
    await t.ana.post(t.w('/ideas')).send({ title: 'Bags' });
    await idle();
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0].body)).toMatchObject({ automation: 'Tell Make', actor: 'Ana', record: { title: 'Bags' } });
    answer = 500;
    await t.ana.post(t.w('/ideas')).send({ title: 'More' });
    await idle();
    const r = await runs(a.id);
    expect(r[0]).toMatchObject({ status: 'failed' });
    expect(r[0].steps[0].note).toMatch(/500/);
  });

  it('can be started from outside with a secret address', async () => {
    const a = (await make(t.ana, {
      name: 'Orders',
      trigger: { type: 'webhook' },
      conditions: [{ field: 'payload.order.amount', op: 'above', value: 3 }],
      steps: [{ type: 'create_task', title: 'Pack order {{payload.order.id}} for {{payload.order.amount}}' }],
    })).body;
    const h = await t.ana.post(t.w(`/automations/${a.id}/hook`));
    expect(h.body.token).toMatch(/^srh_/);
    expect(JSON.stringify(t.db.prepare('SELECT * FROM automations').all())).not.toContain(h.body.token);
    expect((await t.anon.post(`/api/hooks/${h.body.token}`).send({ order: { id: 'A1', amount: 5 } })).status).toBe(202);
    expect((await t.anon.post(`/api/hooks/${h.body.token}`).send({ order: { id: 'A2', amount: 1 } })).status).toBe(202);
    await idle();
    expect((t.db.prepare("SELECT title FROM tasks WHERE title LIKE 'Pack%'").all() as any[]).map((x) => x.title)).toEqual(['Pack order A1 for 5']);
    expect((await t.anon.post('/api/hooks/srh_' + 'x'.repeat(43)).send({})).status).toBe(404);
    expect((await t.anon.post(`/api/hooks/${h.body.token}`).send({ big: 'x'.repeat(20_000) })).status).toBe(413);
    await t.ana.patch(t.w(`/automations/${a.id}`)).send({ enabled: false });
    expect((await t.anon.post(`/api/hooks/${h.body.token}`).send({})).status).toBe(409);
    for (let i = 0; i < 20; i++) await t.anon.post('/api/hooks/nope').send({});
    expect((await t.anon.post(`/api/hooks/${h.body.token}`).send({})).status).toBe(429);
  });

  it('runs on a schedule and when a metric crosses a line', async () => {
    const a = (await make(t.ana, { name: 'Weekly', trigger: { type: 'schedule', every: 'week', weekday: 1, at: '09:00' }, steps: [{ type: 'create_task', title: 'Weekly review {{today}}' }] })).body;
    expect(new Date(a.next_at).getDay()).toBe(1);
    t.app.locals.automations.tick(new Date(Date.parse(a.next_at) + 1000));
    await idle();
    const later = (await t.ana.get(t.w(`/automations/${a.id}`))).body;
    expect(Date.parse(later.next_at) - Date.parse(a.next_at)).toBe(7 * 86_400_000);
    expect(t.db.prepare("SELECT COUNT(*) n FROM tasks WHERE title LIKE 'Weekly review%'").get()).toEqual({ n: 1 });
    const d = new Date(2027, 0, 5, 10, 30);
    expect(new Date(nextAt({ type: 'schedule', every: 'day', at: '09:00', weekday: 1 }, d)!).getDate()).toBe(6);

    const m = (await t.ana.post(t.w('/metrics')).send({ name: 'Signups' })).body.id;
    const alert = (await make(t.ana, { name: 'Goal', trigger: { type: 'metric', metric_id: m, op: 'above', value: 100 }, steps: [{ type: 'notify', to: ['owners'], message: '{{record.name}} hit {{record.value}}' }] })).body;
    for (const [on_date, value] of [['2027-01-01', 50], ['2027-01-02', 120], ['2027-01-03', 130], ['2027-01-04', 80], ['2027-01-05', 150]] as const) {
      await t.ana.put(t.w(`/metrics/${m}/points`)).send({ on_date, value });
      await idle();
    }
    expect((await runs(alert.id)).length).toBe(2);
  });

  it('a whole workspace cannot be flooded by chains of automations', async () => {
    for (let i = 0; i < 12; i++) await make(t.ana, { name: `Fan ${i}`, trigger: { type: 'change', kind: 'task', action: 'create' }, steps: [{ type: 'create_task', title: 'more' }] });
    await t.ana.post(t.w('/tasks')).send({ title: 'start' });
    await idle();
    expect((t.db.prepare('SELECT COUNT(*) n FROM automation_runs').get() as any).n).toBeLessThanOrEqual(200);
  });
});
