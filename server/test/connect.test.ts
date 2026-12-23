import { beforeEach, describe, expect, it } from 'vitest';
import { setup } from './helpers';
import { Offline, type Fetched, type FetchOptions } from '../src/outbound';
import { analyse } from '../src/ai';
import { PROVIDERS } from '../src/providers';

type Call = { url: string; o: FetchOptions };
let calls: Call[];
let answer: (url: string, o: FetchOptions) => Fetched;
const ok = (body: unknown, status = 200, headers: Record<string, string> = { 'content-type': 'application/json' }): Fetched => ({
  status,
  headers,
  body: Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
});
const fetch = async (url: string, o: FetchOptions = {}) => {
  calls.push({ url, o });
  return answer(url, o);
};

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  calls = [];
  answer = () => ok({}, 404);
  t = await setup({ fetch, wait: async () => {} });
});

const join = async (role: 'editor' | 'viewer') => {
  const inv = await t.ana.post(t.w('/invites')).send({ role });
  await t.ben.post('/api/workspaces/join').send({ token: inv.body.token });
};
const key = async (scope: string) => (await t.ana.post(t.w('/keys')).send({ name: scope, scope })).body.key as string;
const rpc = (k: string, method: string, params?: object, id: number | null = 1) =>
  t.anon.post('/api/mcp').set({ Authorization: `Bearer ${k}`, Accept: 'application/json, text/event-stream' }).send({ jsonrpc: '2.0', method, ...(id === null ? {} : { id }), ...(params ? { params } : {}) });

describe('connectors', () => {
  it('lists connectors without secrets, and only owners can connect', async () => {
    const list = (await t.ana.get(t.w('/connectors'))).body;
    expect(list.map((p: any) => p.key)).toEqual(PROVIDERS.filter((p) => !p.local).map((p) => p.key));
    expect(JSON.stringify(list)).not.toMatch(/pattern/);
    await join('editor');
    expect((await t.ben.post(t.w('/connections')).send({ provider: 'stripe', demo: true })).status).toBe(403);
    expect((await t.ana.post(t.w('/connections')).send({ provider: 'nope', demo: true })).status).toBe(400);
  });

  it('a sample Stripe connection fills an app and metrics, and syncing again adds no duplicates', async () => {
    const c = (await t.ana.post(t.w('/connections')).send({ provider: 'stripe', demo: true })).body;
    expect(c).toMatchObject({ name: 'Stripe (sample)', status: 'ok', demo: true });
    expect(c.synced.metrics).toBe(2);
    const records = () => (t.db.prepare('SELECT COUNT(*) n FROM app_records').get() as { n: number }).n;
    const before = records();
    expect(before).toBeGreaterThan(20);
    expect((await t.ana.post(t.w(`/connections/${c.id}/sync`))).status).toBe(200);
    expect(records()).toBe(before);
    const data = (await t.ana.get(t.w(`/connections/${c.id}/data`))).body;
    expect(data.series.map((s: any) => s.name).sort()).toEqual(['Stripe · New customers', 'Stripe · Revenue']);
    expect(data.series[0].points.length).toBeGreaterThan(50);
    expect(data.table.columns).toEqual(['Description', 'Amount', 'Currency', 'Paid on', 'Status']);
    expect((await t.ana.get(t.w('/apps'))).body.map((a: any) => a.name)).toContain('Stripe');
    expect(calls).toHaveLength(0);
  });

  it('a real GitHub connection keeps its token encrypted and never sends it back', async () => {
    const token = 'github_pat_' + 'A1b2C3d4E5'.repeat(4);
    answer = (url) =>
      url.endsWith('/repos/qalqan/app')
        ? ok({ stargazers_count: 120, open_issues_count: 4 })
        : url.includes('/commits')
          ? ok([{ commit: { author: { date: '2026-12-20T10:00:00Z' } } }, { commit: { author: { date: '2026-12-20T12:00:00Z' } } }])
          : url.includes('/issues')
            ? ok([{ id: 9, number: 3, title: 'Checkout bug', state: 'open', created_at: '2026-12-01T00:00:00Z', html_url: 'https://github.com/qalqan/app/issues/3' }, { id: 10, number: 4, title: 'x', state: 'open', created_at: '2026-12-01', html_url: 'javascript:alert(1)' }])
            : ok({}, 404);
    const c = await t.ana.post(t.w('/connections')).send({ provider: 'github', secret: token, config: { repo: 'qalqan/app' }, every: 'hour' });
    expect(c.status).toBe(201);
    expect(c.body.error).toBeNull();
    expect(c.body.hint).toBe(`…${token.slice(-4)}`);
    expect(calls.every((x) => x.url.startsWith('https://api.github.com/repos/qalqan/app') && x.o.headers?.authorization === `Bearer ${token}`)).toBe(true);
    expect(JSON.stringify((await t.ana.get(t.w('/connections'))).body)).not.toContain(token);
    expect(JSON.stringify(t.db.prepare('SELECT * FROM connections').all())).not.toContain(token);
    expect(JSON.stringify((await t.ana.get(t.w('/export.json'))).body)).not.toContain(token);
    const urls = (t.db.prepare('SELECT data FROM app_records').all() as { data: string }[]).map((r) => JSON.parse(r.data).url);
    expect(urls).toEqual(['https://github.com/qalqan/app/issues/3', undefined]);
    const commits = t.db.prepare("SELECT p.value FROM metric_points p JOIN metrics m ON m.id = p.metric_id WHERE m.name = 'GitHub · Commits'").get() as { value: number };
    expect(commits.value).toBe(2);
  });

  it('refuses keys and settings that do not look right, and records failures', async () => {
    expect((await t.ana.post(t.w('/connections')).send({ provider: 'stripe', secret: 'hello' })).status).toBe(400);
    expect((await t.ana.post(t.w('/connections')).send({ provider: 'stripe' })).status).toBe(400);
    expect((await t.ana.post(t.w('/connections')).send({ provider: 'github', config: { repo: '../../etc' } })).status).toBe(400);
    expect((await t.ana.post(t.w('/connections')).send({ provider: 'sheets', config: { url: 'https://evil.example/x' } })).status).toBe(400);
    expect((await t.ana.post(t.w('/connections')).send({ provider: 'claude', secret: 'sk-ant-x', config: { model: 'gpt-1' } })).status).toBe(400);
    answer = () => ok({ error: 'bad' }, 401);
    const c = await t.ana.post(t.w('/connections')).send({ provider: 'stripe', secret: 'rk_test_' + 'a'.repeat(24) });
    expect(c.body).toMatchObject({ status: 'failed', last_error: 'Stripe did not accept the key' });
    expect((await t.ana.post(t.w(`/connections/${c.body.id}/sync`))).status).toBe(502);
  });

  it('waits for the internet instead of failing when offline', async () => {
    answer = () => ok({ data: [], has_more: false });
    const c = (await t.ana.post(t.w('/connections')).send({ provider: 'stripe', secret: 'rk_test_' + 'a'.repeat(24) })).body;
    expect(c.status).not.toBe('failed');
    answer = () => {
      throw new Offline();
    };
    const r = await t.ana.post(t.w(`/connections/${c.id}/sync`));
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/No internet connection/);
    const after = (await t.ana.get(t.w('/connections'))).body.find((x: any) => x.id === c.id);
    expect(after.status).toBe(c.status);
    expect(after.last_sync_at).toBe(c.last_sync_at);
  });

  it('a Google Sheet becomes a table and dated number columns become metrics', async () => {
    answer = (url) => (url.startsWith('https://docs.google.com/spreadsheets/d/') && url.includes('/export?format=csv') ? ok('Date,Orders,City\n2026-12-01,12,Astana\n2026-12-02,15,Almaty\n', 200, { 'content-type': 'text/csv' }) : ok('', 404));
    const c = await t.ana.post(t.w('/connections')).send({ provider: 'sheets', config: { url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0', name: 'Orders' } });
    expect(c.body.error).toBeNull();
    expect(calls[0].o.redirects).toBe(3);
    const data = (await t.ana.get(t.w(`/connections/${c.body.id}/data`))).body;
    expect(data.table.rows).toHaveLength(2);
    expect(data.series.map((s: any) => s.name)).toEqual(['Orders · orders']);
  });

  it('only shares a connection with its own workspace', async () => {
    const c = (await t.ana.post(t.w('/connections')).send({ provider: 'telegram', demo: true })).body;
    const other = (await t.ben.post('/api/workspaces').send({ name: 'Other' })).body.id;
    for (const p of [`/connections/${c.id}/data`, `/connections/${c.id}/sync`]) expect([403, 404]).toContain((await t.ben[p.endsWith('sync') ? 'post' : 'get'](`/api/workspaces/${other}${p}`)).status);
    expect((await t.ben.post(`/api/workspaces/${other}/ai/ask`).send({ connection_id: c.id, question: 'hi', context: {} })).status).toBe(502);
    const k = await key('write');
    expect((await t.anon.get(t.w('/connections')).set({ Authorization: `Bearer ${k}` })).status).toBe(403);
  });
});

describe('asking and making', () => {
  it('the built-in analysis finds that Telegram buzz leads Stripe revenue', async () => {
    const s = (await t.ana.post(t.w('/connections')).send({ provider: 'stripe', demo: true })).body;
    const g = (await t.ana.post(t.w('/connections')).send({ provider: 'telegram', demo: true })).body;
    const series = [...(await t.ana.get(t.w(`/connections/${s.id}/data`))).body.series, ...(await t.ana.get(t.w(`/connections/${g.id}/data`))).body.series].map(({ name, unit, points }: any) => ({ name, unit, points }));
    const a = await t.ana.post(t.w('/ai/ask')).send({ question: 'What drives revenue?', context: { series } });
    expect(a.status).toBe(200);
    expect(a.body.by).toBe('Surge analysis');
    expect(a.body.text).toMatch(/Telegram · Messages rises and falls with Stripe · Revenue 2 days later/);
    expect(a.body.text).toMatch(/\n- /);
    expect(analyse({ series: [], table: null, text: null }).findings).toEqual([]);
  });

  it('asks Claude with the stored key and only the wired data', async () => {
    answer = (url, o) => {
      expect(url.split('?')[0]).toBe('https://api.anthropic.com/v1/messages');
      const body = JSON.parse(o.body!);
      expect(body.model).toBe('claude-opus-5-5');
      expect(body.fallbacks).toBe('default');
      expect(o.headers!['x-api-key'] ?? o.headers!.authorization).toMatch('sk-ant-' + 'k'.repeat(30));
      expect(body.messages[0].content).toContain('Revenue');
      return ok({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Revenue grew.\n- Call the bakeries' }], usage: { input_tokens: 1, output_tokens: 1 } });
    };
    const c = (await t.ana.post(t.w('/connections')).send({ provider: 'claude', secret: 'sk-ant-' + 'k'.repeat(30) })).body;
    const r = await t.ana.post(t.w('/ai/ask')).send({ connection_id: c.id, question: 'How is revenue?', context: { series: [{ name: 'Revenue', points: [{ on: '2026-12-01', value: 5 }] }] } });
    expect(r.body).toEqual({ by: 'Claude', text: 'Revenue grew.\n- Call the bakeries' });
    await join('viewer');
    expect((await t.ben.post(t.w('/ai/ask')).send({ connection_id: c.id, question: 'x', context: {} })).status).toBe(403);
    expect((await t.ben.post(t.w('/ai/ask')).send({ question: 'x', context: {} })).status).toBe(200);
    expect((await t.ana.post(t.w('/ai/ask')).send({ question: 'x', context: { series: Array(13).fill({ name: 'a', points: [] }) } })).status).toBe(400);
  });

  it('makes images safely: previews without a key, real ones only if they really are images', async () => {
    const p = await t.ana.post(t.w('/ai/image')).send({ prompt: 'Fresh bread <script>alert(1)</script>' });
    expect(p.body.by).toBe('Preview');
    const img = await t.ana.get(t.w(`/media/${p.body.id}`));
    expect(img.headers['content-type']).toBe('image/svg+xml');
    expect(img.headers['content-security-policy']).toContain('sandbox');
    expect(img.body.toString()).not.toContain('<script>');
    const other = (await t.ben.post('/api/workspaces').send({ name: 'Other' })).body.id;
    expect((await t.ben.get(`/api/workspaces/${other}/media/${p.body.id}`)).status).toBe(404);

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    let polled = 0;
    let image = png;
    answer = (url, o) => {
      if (url === 'https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard') {
        expect(o.headers!.authorization).toBe('Key keyid1234:secret5678');
        return ok({ status: 'queued', request_id: 'abcd1234', status_url: 'https://api.higgsfield.ai/requests/abcd1234/status' });
      }
      if (url.endsWith('/status')) return ok(++polled < 2 ? { status: 'in_progress' } : { status: 'completed', images: [{ url: 'https://cdn.higgsfield.ai/x.png' }] });
      if (url === 'https://cdn.higgsfield.ai/x.png') return ok(image, 200, { 'content-type': 'image/png' });
      return ok({}, 404);
    };
    const hf = (await t.ana.post(t.w('/connections')).send({ provider: 'higgsfield', secret: 'keyid1234:secret5678' })).body;
    const real = await t.ana.post(t.w('/ai/image')).send({ connection_id: hf.id, prompt: 'Bread' });
    expect(real.body.by).toBe('Higgsfield');
    expect((await t.ana.get(t.w(`/media/${real.body.id}`))).headers['content-type']).toBe('image/png');
    polled = 0;
    image = Buffer.from('<svg onload=alert(1)>');
    expect((await t.ana.post(t.w('/ai/image')).send({ connection_id: hf.id, prompt: 'Bread' })).body.error).toMatch(/not an image/);
  });

  it('sends Telegram messages to the chat it learned', async () => {
    const tok = '123456789:' + 'A'.repeat(35);
    answer = (url, o) => {
      if (url.includes('/getUpdates')) return ok({ ok: true, result: [{ update_id: 5, message: { text: 'hi', date: 1766000000, chat: { id: 777 }, from: { first_name: 'Aigerim' } } }] });
      if (url.endsWith('/sendMessage')) return ok({ ok: true, echo: JSON.parse(o.body!) });
      return ok({}, 404);
    };
    const c = (await t.ana.post(t.w('/connections')).send({ provider: 'telegram', secret: tok })).body;
    expect((await t.ana.post(t.w(`/connections/${c.id}/send`)).send({ text: 'Revenue is up' })).body.note).toBe('Sent');
    expect(JSON.parse(calls.at(-1)!.o.body!)).toEqual({ chat_id: '777', text: 'Revenue is up' });
    expect(JSON.stringify(t.db.prepare('SELECT * FROM activity').all())).not.toContain(tok);
  });

  it('automations can sync, ask and turn the answer into tasks', async () => {
    const s = (await t.ana.post(t.w('/connections')).send({ provider: 'stripe', demo: true })).body;
    const m = (await t.ana.get(t.w('/data/sources'))).body.metrics.find((x: any) => x.name === 'Stripe · Revenue');
    const a = await t.ana.post(t.w('/automations')).send({
      name: 'Monday numbers',
      trigger: { type: 'manual' },
      steps: [{ type: 'sync', connection_id: s.id }, { type: 'ask', question: 'How did we do?', metric_ids: [m.id] }, { type: 'tasks_from_answer', max: 3 }],
    });
    expect(a.status).toBe(201);
    await t.ana.post(t.w(`/automations/${a.body.id}/run`));
    await (t.app.locals.automations as any).idle();
    const run = (await t.ana.get(t.w(`/automations/${a.body.id}/runs`))).body[0];
    expect(run.status).toBe('ok');
    expect(run.steps.map((x: any) => x.type)).toEqual(['sync', 'ask', 'tasks_from_answer']);
    await join('editor');
    const tg = (await t.ana.post(t.w('/connections')).send({ provider: 'telegram', demo: true })).body;
    expect((await t.ben.post(t.w('/automations')).send({ name: 'x', trigger: { type: 'manual' }, steps: [{ type: 'send_telegram', connection_id: tg.id, text: 'hi' }] })).status).toBe(403);
    expect((await t.ana.post(t.w('/automations')).send({ name: 'x', trigger: { type: 'manual' }, steps: [{ type: 'tasks_from_answer' }] })).status).toBe(400);
  });
});

describe('spaces', () => {
  const layout = {
    windows: [
      { id: 'aaaa1', kind: 'metrics', x: 0, y: 0, w: 300, h: 200, props: { metric_ids: [1] } },
      { id: 'bbbb2', kind: 'chart', x: 400, y: 0, w: 300, h: 200, props: {} },
    ],
    wires: [{ id: 'cccc3', from: 'aaaa1', to: 'bbbb2' }],
  };
  it('saves windows and wires, and refuses broken ones', async () => {
    const s = await t.ana.post(t.w('/spaces')).send({ name: 'Weekly review', layout });
    expect(s.status).toBe(201);
    expect((await t.ana.get(t.w('/spaces'))).body[0].layout.wires).toHaveLength(1);
    expect((await t.ana.put(t.w(`/spaces/${s.body.id}`)).send({ layout: { ...layout, wires: [{ id: 'dddd4', from: 'aaaa1', to: 'zzzz9' }] } })).status).toBe(400);
    expect((await t.ana.put(t.w(`/spaces/${s.body.id}`)).send({ layout: { ...layout, windows: [{ ...layout.windows[0], kind: 'iframe' }] } })).status).toBe(400);
    await join('viewer');
    expect((await t.ben.put(t.w(`/spaces/${s.body.id}`)).send({ name: 'Mine' })).status).toBe(403);
    expect((await t.ben.get(t.w('/spaces'))).status).toBe(200);
  });

  it('keeps API keys and viewers away from tools, keys and spending', async () => {
    const c = (await t.ana.post(t.w('/connections')).send({ provider: 'stripe', demo: true })).body;
    const k = await key('write');
    for (const [m, path] of [['get', '/connections'], ['post', `/connections/${c.id}/sync`], ['post', '/ai/ask'], ['post', '/ai/image'], ['get', '/spaces'], ['get', '/media/1'], ['get', '/data/sources']] as const) {
      const r = await (t.anon as any)[m](t.w(path)).set('Authorization', `Bearer ${k}`).send({});
      expect([401, 403]).toContain(r.status);
    }
    await join('viewer');
    expect((await t.ben.post(t.w(`/connections/${c.id}/sync`))).status).toBe(403);
    expect((await t.ben.post(t.w(`/connections/${c.id}/send`)).send({ text: 'hi' })).status).toBe(403);
    expect((await t.ben.post(t.w('/ai/image')).send({ prompt: 'x' })).status).toBe(403);
    expect((await t.ben.delete(t.w(`/connections/${c.id}`))).status).toBe(403);
    expect((await t.ben.post(t.w('/spaces')).send({ name: 'x' })).status).toBe(403);
    expect((await t.ben.get(t.w('/connections'))).body.every((x: any) => !('secret' in x))).toBe(true);
  });
});

describe('connecting assistants', () => {
  it('speaks the protocol and only offers what the key may do', async () => {
    const read = await key('read');
    const init = await rpc(read, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.body.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'surge' }, capabilities: { tools: {} } });
    expect((await rpc(read, 'notifications/initialized', undefined, null)).status).toBe(202);
    const readTools = (await rpc(read, 'tools/list')).body.result.tools.map((x: any) => x.name);
    expect(readTools).toContain('search');
    expect(readTools).not.toContain('create_task');
    expect((await rpc(read, 'tools/call', { name: 'create_task', arguments: { title: 'x' } })).body.error.code).toBe(-32602);
    const write = await key('write');
    const made = (await rpc(write, 'tools/call', { name: 'create_task', arguments: { title: 'Call Aliya' } })).body.result;
    expect(made.structuredContent.ref).toMatch(/^task:\d+$/);
    const idea = (await rpc(write, 'tools/call', { name: 'create_idea', arguments: { title: 'Bread subscriptions' } })).body.result.structuredContent.ref;
    expect((await rpc(write, 'tools/call', { name: 'link', arguments: { a: made.structuredContent.ref, b: idea, label: 'For' } })).body.result.isError).toBeUndefined();
    const rec = (await rpc(read, 'tools/call', { name: 'get_record', arguments: { ref: idea } })).body.result.structuredContent;
    expect(rec.connections).toEqual([{ ref: made.structuredContent.ref, title: 'Call Aliya', kind: 'Task', label: 'For' }]);
    expect((await rpc(read, 'tools/call', { name: 'search', arguments: { query: 'aliya' } })).body.result.structuredContent.items[0].title).toBe('Call Aliya');
    const bad = (await rpc(write, 'tools/call', { name: 'create_task', arguments: { title: '' } })).body.result;
    expect(bad.isError).toBe(true);
    expect(t.db.prepare("SELECT source FROM activity WHERE summary = 'Added task “Call Aliya”'").get()).toEqual({ source: 'key' });
    const push = await key('push');
    expect((await rpc(push, 'tools/list')).body.result.tools.map((x: any) => x.name)).toEqual(['record_metric']);
  });

  it('keeps out browsers, strangers, other workspaces and removed members', async () => {
    const k = await key('write');
    expect((await t.anon.post('/api/mcp').send({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
    expect((await t.anon.post('/api/mcp').set({ Authorization: `Bearer ${k}`, Origin: 'https://evil.example' }).send({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(403);
    expect((await t.anon.get('/api/mcp').set({ Authorization: `Bearer ${k}` })).status).toBe(405);
    expect((await t.anon.post('/api/mcp').set({ Authorization: `Bearer ${k}` }).send([{ jsonrpc: '2.0', id: 1, method: 'ping' }])).status).toBe(400);
    expect((await t.anon.post('/api/mcp').set({ Authorization: `Bearer ${k}`, 'MCP-Protocol-Version': '1999-01-01' }).send({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(400);
    const other = (await t.ben.post('/api/workspaces').send({ name: 'Other' })).body.id;
    const secret = (await t.ben.post(`/api/workspaces/${other}/tasks`).send({ title: 'Secret plan' })).body.id;
    expect((await rpc(k, 'tools/call', { name: 'get_record', arguments: { ref: `task:${secret}` } })).body.result.isError).toBe(true);
    expect(JSON.stringify((await rpc(k, 'tools/call', { name: 'search', arguments: { query: 'Secret' } })).body)).not.toContain('Secret plan');
    expect((await rpc(k, 'tools/call', { name: 'update_task', arguments: { id: secret, status: 'done' } })).body.result.isError).toBe(true);
    expect((await rpc(k, 'tools/call', { name: 'list_records', arguments: { kind: 'users' } })).body.result.isError).toBe(true);
    await join('editor');
    const mine = (await t.ana.post(t.w('/keys')).send({ name: 'b', scope: 'write' })).body.key;
    expect((await rpc(mine, 'ping')).body.result).toEqual({});
    const uid = (t.db.prepare("SELECT id FROM users WHERE name = 'Ana'").get() as { id: number }).id;
    t.db.prepare('DELETE FROM members WHERE user_id = ? AND workspace_id = ?').run(uid, t.ws);
    expect([401, 403]).toContain((await rpc(mine, 'ping')).status);
  });
});
