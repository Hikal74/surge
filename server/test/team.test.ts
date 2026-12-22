import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let server: Server | undefined;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

const id = (name: string) => (t.db.prepare('SELECT id FROM users WHERE name = ?').get(name) as { id: number }).id;
const join = async (role: 'editor' | 'viewer') => {
  const inv = await t.ana.post(t.w('/invites')).send({ role });
  await t.ben.post('/api/workspaces/join').send({ token: inv.body.token });
};
const key = async (scope: 'read' | 'write') => (await t.ana.post(t.w('/keys')).send({ name: scope, scope })).body.key as string;
const as = (k: string) => ({ Authorization: `Bearer ${k}` });

async function listen() {
  server = t.app.listen(0, '127.0.0.1');
  await new Promise((r) => server!.once('listening', r));
  const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const login = async (name: string) => {
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${name.toLowerCase()}@test.kz`, password: `${name}-password-1` }) });
    return r.headers.get('set-cookie')!.split(';')[0];
  };
  const stream = async (cookie: string) => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/workspaces/${t.ws}/stream`, { headers: { cookie }, signal: ctrl.signal });
    const reader = res.body!.getReader();
    const events: { event: string; data: any }[] = [];
    let buf = '';
    let ended = false;
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += new TextDecoder().decode(value);
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (.+)$/m.exec(chunk)?.[1];
            const data = /^data: (.+)$/m.exec(chunk)?.[1];
            if (ev && data) events.push({ event: ev, data: JSON.parse(data) });
          }
        }
      } catch {}
      ended = true;
    })();
    const wait = async (fn: () => boolean) => {
      for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 20));
      return fn();
    };
    return { res, events, wait, close: () => ctrl.abort(), ended: () => ended };
  };
  return { base, login, stream };
}

describe('team', () => {
  it('comments, mentions, replies and the inbox', async () => {
    await join('viewer');
    const ben = id('Ben');
    const idea = (await t.ana.post(t.w('/ideas')).send({ title: 'Bags' })).body.id;
    const ref = `idea:${idea}`;
    const c = await t.ana.post(t.w('/comments')).send({ ref, body: 'What do you think @Ben?', mentions: [ben, 9999] });
    expect(c.status).toBe(201);
    expect(c.body.user_name).toBe('Ana');
    const inbox = (await t.ben.get(t.w('/inbox'))).body;
    expect(inbox.unread).toBe(1);
    expect(inbox.items[0]).toMatchObject({ kind: 'mention', actor: 'Ana', path: 'ideas?open=' + idea });
    expect((await t.ana.get(t.w('/inbox'))).body.unread).toBe(0);

    expect((await t.ben.post(t.w('/comments')).send({ ref, body: 'Looks good' })).status).toBe(201);
    const anaInbox = (await t.ana.get(t.w('/inbox'))).body;
    expect(anaInbox.items[0]).toMatchObject({ kind: 'reply', actor: 'Ben' });
    await t.ana.post(t.w('/inbox/read')).send({});
    expect((await t.ana.get(t.w('/inbox'))).body.unread).toBe(0);

    const list = (await t.ana.get(t.w(`/comments?ref=${ref}`))).body;
    expect(list.items.map((x: any) => x.body)).toEqual(['What do you think @Ben?', 'Looks good']);
    expect((await t.ana.get(t.w('/activity'))).body[0].summary).toBe('Commented on “Bags”');

    expect((await t.ben.patch(t.w(`/comments/${c.body.id}`)).send({ body: 'hijack' })).status).toBe(403);
    expect((await t.ana.patch(t.w(`/comments/${c.body.id}`)).send({ body: 'Edited' })).body.edited_at).toBeTruthy();
    expect((await t.ben.delete(t.w(`/comments/${c.body.id}`))).status).toBe(403);
    expect((await t.ana.delete(t.w(`/comments/${list.items[1].id}`))).status).toBe(204);

    await t.ana.delete(t.w(`/ideas/${idea}`));
    expect(t.db.prepare('SELECT COUNT(*) n FROM comments').get()).toEqual({ n: 0 });
    expect(t.db.prepare('SELECT COUNT(*) n FROM notifications').get()).toEqual({ n: 0 });
  });

  it('refuses bad targets, other workspaces and read keys', async () => {
    expect((await t.ana.post(t.w('/comments')).send({ ref: 'idea:999', body: 'x' })).status).toBe(404);
    expect((await t.ana.post(t.w('/comments')).send({ ref: "idea:1' OR 1=1", body: 'x' })).status).toBe(404);
    expect((await t.ana.post(t.w('/comments')).send({ ref: 'users:1', body: 'x' })).status).toBe(404);
    const other = (await t.ben.post('/api/workspaces').send({ name: 'Other' })).body.id;
    const theirs = (await t.ben.post(`/api/workspaces/${other}/ideas`).send({ title: 'Secret' })).body.id;
    expect((await t.ana.get(t.w(`/comments?ref=idea:${theirs}`))).status).toBe(404);
    expect((await t.ana.post(t.w('/comments')).send({ ref: `idea:${theirs}`, body: 'x' })).status).toBe(404);
    const mine = (await t.ana.post(t.w('/ideas')).send({ title: 'Mine' })).body.id;
    const read = await key('read');
    const write = await key('write');
    expect((await t.anon.post(t.w('/comments')).set(as(read)).send({ ref: `idea:${mine}`, body: 'x' })).status).toBe(403);
    expect((await t.anon.post(t.w('/comments')).set(as(write)).send({ ref: `idea:${mine}`, body: 'from a script' })).status).toBe(201);
    for (const p of ['/inbox', '/channels', '/stream', '/presence', '/people']) expect((await t.anon.get(t.w(p)).set(as(write))).status).toBe(403);
    expect((await t.ben.get(t.w('/inbox'))).status).toBe(404);
  });

  it('tells people when they are given work', async () => {
    await join('editor');
    const ben = id('Ben');
    await t.ana.post(t.w('/tasks')).send({ title: 'Call the bakery', assignee_id: ben });
    const app = (await t.ana.post(t.w('/apps')).send({ name: 'Hiring', template: 'hiring' })).body;
    const tid = app.types[0].id;
    const rec = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Dana' } })).body.id;
    await t.ana.patch(t.w(`/records/${rec}`)).send({ data: { owner: ben } });
    await t.ana.patch(t.w(`/records/${rec}`)).send({ data: { stage: 'Screen' } });
    const items = (await t.ben.get(t.w('/inbox'))).body.items;
    expect(items.map((n: any) => n.summary)).toEqual(['Ana put you on “Dana” in Candidates', 'Ana gave you the task “Call the bakery”']);
    await t.ana.delete(t.w(`/apps/${app.id}`));
    expect((await t.ben.get(t.w('/inbox'))).body.items).toHaveLength(1);
  });

  it('channels keep chat out of the activity log', async () => {
    await join('editor');
    const chans = (await t.ana.get(t.w('/channels'))).body;
    expect(chans.map((c: any) => c.name)).toEqual(['general']);
    expect((await t.ana.get(t.w('/channels'))).body).toHaveLength(1);
    expect((await t.ben.post(t.w('/channels')).send({ name: 'Bad Name!' })).status).toBe(400);
    const ops = (await t.ben.post(t.w('/channels')).send({ name: 'Ops', topic: 'Suppliers and kitchen' })).body;
    expect(ops.name).toBe('ops');
    expect((await t.ana.post(t.w('/channels')).send({ name: 'ops' })).status).toBe(409);
    const before = (await t.ana.get(t.w('/activity'))).body.length;
    await t.ben.post(t.w('/comments')).send({ ref: `channel:${ops.id}`, body: 'Flour arrives Monday @Ana', mentions: [id('Ana')] });
    expect((await t.ana.get(t.w('/activity'))).body.length).toBe(before);
    expect((await t.ana.get(t.w('/inbox'))).body.items[0].path).toBe(`team?c=${ops.id}`);
    expect((await t.ben.delete(t.w(`/channels/${chans[0].id}`))).status).toBe(403);
    expect((await t.ben.delete(t.w(`/channels/${ops.id}`))).status).toBe(204);
    expect((await t.ana.delete(t.w(`/channels/${chans[0].id}`))).status).toBe(400);
    expect(t.db.prepare("SELECT COUNT(*) n FROM comments WHERE ref LIKE 'channel:%'").get()).toEqual({ n: 0 });
  });

  it('streams changes, presence and private inbox events live', async () => {
    await join('editor');
    const s = await listen();
    const a = await s.stream(await s.login('Ana'));
    const b = await s.stream(await s.login('Ben'));
    expect(a.res.headers.get('content-type')).toContain('text/event-stream');
    expect(await a.wait(() => a.events.some((e) => e.event === 'presence' && e.data.length === 2))).toBe(true);
    const conn = b.events.find((e) => e.event === 'hello')!.data.conn;
    expect((await t.ben.post(t.w('/presence')).send({ conn, path: 'roadmap' })).status).toBe(204);
    expect(await a.wait(() => a.events.some((e) => e.event === 'presence' && e.data.some((p: any) => p.name === 'Ben' && p.path === 'roadmap')))).toBe(true);
    expect((await t.ana.post(t.w('/presence')).send({ conn, path: 'ideas' })).status).toBe(404);
    expect((await t.ben.post(t.w('/presence')).send({ conn, path: '//evil.example' })).status).toBe(400);

    await t.ben.post(t.w('/ideas')).send({ title: 'Live one' });
    expect(await a.wait(() => a.events.some((e) => e.event === 'change' && e.data.summary.includes('Live one')))).toBe(true);
    await t.ana.post(t.w('/tasks')).send({ title: 'For Ben', assignee_id: id('Ben') });
    expect(await b.wait(() => b.events.some((e) => e.event === 'change' && e.data.entity === 'inbox'))).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(a.events.some((e) => e.data.entity === 'inbox')).toBe(false);

    await t.ana.delete(t.w(`/members/${id('Ben')}`));
    await t.ana.post(t.w('/ideas')).send({ title: 'After Ben left' });
    expect(await b.wait(() => b.ended())).toBe(true);
    expect(b.events.some((e) => e.event === 'change' && e.data.summary?.includes('After Ben left'))).toBe(false);
    expect(await a.wait(() => a.events.at(-1)?.event === 'presence' || a.events.some((e) => e.event === 'presence' && e.data.length === 1))).toBe(true);
    a.close();
  });

  it('shows who is on the team and what they are doing', async () => {
    await join('editor');
    await t.ben.post(t.w('/ideas')).send({ title: 'x' });
    await t.ana.post(t.w('/tasks')).send({ title: 'y', assignee_id: id('Ben') });
    const people = (await t.ana.get(t.w('/people'))).body;
    expect(people.map((p: any) => [p.name, p.role, p.open_tasks, p.week > 0])).toEqual([
      ['Ana', 'owner', 0, true],
      ['Ben', 'editor', 1, true],
    ]);
    expect(people[0]).not.toHaveProperty('email');
  });
});
