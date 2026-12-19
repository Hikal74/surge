import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { deviceApp } from '../src/app';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
  expect((await t.ana.post(t.w('/metrics')).send({ name: 'Visitors', unit: 'count' })).status).toBe(201);
});

const key = async (scope: 'push' | 'read' | 'write', extra: object = {}) => {
  const r = await t.ana.post(t.w('/keys')).send({ name: `${scope} key`, scope, ...extra });
  expect(r.status).toBe(201);
  expect(r.body.key).toMatch(/^srg_[\w-]{43}$/);
  return r.body.key as string;
};
const as = (k: string) => ({ Authorization: `Bearer ${k}` });

describe('api keys', () => {
  it('shows a key once and stores only a hash', async () => {
    const k = await key('read');
    const list = await t.ana.get(t.w('/keys'));
    expect(list.body.keys).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(k);
    expect(list.body.keys[0].hint).toBe(k.slice(-4));
    expect(JSON.stringify(t.db.prepare('SELECT * FROM api_keys').all())).not.toContain(k);
  });

  it('only owners manage keys, and keys cannot manage keys', async () => {
    const inv = await t.ana.post(t.w('/invites')).send({ role: 'editor' });
    await t.ben.post('/api/workspaces/join').send({ token: inv.body.token });
    expect((await t.ben.post(t.w('/keys')).send({ name: 'x', scope: 'write' })).status).toBe(403);
    const k = await key('write');
    expect((await t.anon.get(t.w('/keys')).set(as(k))).status).toBe(403);
    expect((await t.anon.post(t.w('/keys')).set(as(k)).send({ name: 'x', scope: 'write' })).status).toBe(403);
  });

  it('read keys read, write keys write, neither reach admin or other workspaces', async () => {
    const r = await key('read');
    const w = await key('write');
    expect((await t.anon.get(t.w('/ideas')).set(as(r))).status).toBe(200);
    expect((await t.anon.post(t.w('/ideas')).set(as(r)).send({ title: 'No' })).status).toBe(403);
    expect((await t.anon.post(t.w('/ideas')).set(as(w)).send({ title: 'Yes' })).status).toBe(201);
    for (const p of ['/members', '/invites', '/tokens']) expect((await t.anon.get(t.w(p)).set(as(w))).status).toBe(403);
    expect((await t.anon.delete(t.w()).set(as(w)).send({ confirm: 'Rocket' })).status).toBe(403);
    expect((await t.anon.get('/api/workspaces').set(as(w))).status).toBe(403);
    const other = (await t.ana.post('/api/workspaces').send({ name: 'Other' })).body.id;
    expect((await t.anon.get(`/api/workspaces/${other}/ideas`).set(as(w))).status).toBe(403);
    expect((await t.anon.get('/api/auth/me').set(as(w))).status).toBe(401);
  });

  it('push keys only push', async () => {
    const p = await key('push');
    expect((await t.anon.get(t.w('/ideas')).set(as(p))).status).toBe(403);
    const ok = await t.anon.post('/api/push').set(as(p)).send({ metric: 'visitors', value: 5, on: '2026-12-01' });
    expect(ok.status).toBe(200);
    expect(ok.body.saved[0]).toEqual({ metric: 'Visitors', on: '2026-12-01', value: 5 });
    const add = await t.anon.post('/api/push').set(as(p)).send({ values: { Visitors: 3 }, mode: 'add', on: '2026-12-01' });
    expect(add.body.saved[0].value).toBe(8);
    expect((await t.anon.post('/api/push').set(as(p)).send({ metric: 'Nope', value: 1 })).status).toBe(404);
    expect((await t.anon.post('/api/push').set(as(await key('read'))).send({ metric: 'Visitors', value: 1 })).status).toBe(403);
    expect((await t.ana.post('/api/push').send({ metric: 'Visitors', value: 1 })).status).toBe(401);
  });

  it('the device port takes push keys only', async () => {
    const dev = request(deviceApp(t.db));
    expect((await dev.post('/api/push').set(as(await key('push'))).send({ metric: 'Visitors', value: 2 })).status).toBe(200);
    expect((await dev.post('/api/push').set(as(await key('write'))).send({ metric: 'Visitors', value: 2 })).status).toBe(403);
    expect((await dev.get('/api/workspaces')).status).toBe(404);
    expect((await dev.post('/api/push').set(as(await key('push'))).set('Content-Type', 'text/plain').send('x')).status).toBe(415);
  });

  it('stops working when revoked, expired, or the maker leaves', async () => {
    const k = await key('read');
    const id = (await t.ana.get(t.w('/keys'))).body.keys[0].id;
    expect((await t.ana.delete(t.w(`/keys/${id}`))).status).toBe(204);
    expect((await t.anon.get(t.w('/ideas')).set(as(k))).status).toBe(401);

    const e = await key('read', { days: 30 });
    t.db.prepare("UPDATE api_keys SET expires_at = datetime('now', '-1 minute')").run();
    expect((await t.anon.get(t.w('/ideas')).set(as(e))).status).toBe(401);

    const inv = await t.ana.post(t.w('/invites')).send({ role: 'editor' });
    await t.ben.post('/api/workspaces/join').send({ token: inv.body.token });
    await t.ana.patch(t.w('/members/2')).send({ role: 'owner' });
    const b = (await t.ben.post(t.w('/keys')).send({ name: 'ben', scope: 'write' })).body.key;
    expect((await t.anon.get(t.w('/ideas')).set(as(b))).status).toBe(200);
    expect((await t.ben.delete(t.w('/members/2'))).status).toBe(204);
    expect((await t.anon.get(t.w('/ideas')).set(as(b))).status).toBe(401);
  });

  it('slows down people guessing keys', async () => {
    const fake = `srg_${'a'.repeat(43)}`;
    for (let i = 0; i < 20; i++) expect((await t.anon.get(t.w('/ideas')).set(as(fake))).status).toBe(401);
    expect((await t.anon.get(t.w('/ideas')).set(as(fake))).status).toBe(429);
  });
});
