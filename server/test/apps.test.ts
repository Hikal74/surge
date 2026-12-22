import { beforeEach, describe, expect, it } from 'vitest';
import { bus } from '../src/bus';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const join = async (role: 'editor' | 'viewer') => {
  const inv = await t.ana.post(t.w('/invites')).send({ role });
  await t.ben.post('/api/workspaces/join').send({ token: inv.body.token });
};

const fields = [
  { key: 'name', name: 'Name', type: 'text', required: true },
  { key: 'stage', name: 'Stage', type: 'select', options: [{ value: 'New' }, { value: 'Done', color: 'green' }] },
  { key: 'amount', name: 'Amount', type: 'money' },
  { key: 'owner', name: 'Owner', type: 'person' },
  { key: 'links', name: 'Related', type: 'link' },
  { key: 'site', name: 'Site', type: 'url' },
];

const makeApp = async () => {
  const a = await t.ana.post(t.w('/apps')).send({ name: 'Suppliers', icon: 'truck' });
  expect(a.status).toBe(201);
  const tid = a.body.types[0].id;
  const p = await t.ana.patch(t.w(`/types/${tid}`)).send({ fields, views: [{ kind: 'table' }, { kind: 'board', group: 'stage' }] });
  expect(p.status).toBe(200);
  return { app: a.body, tid };
};

describe('custom apps', () => {
  it('full CRUDL on records with validation, search, filter and sort', async () => {
    const { tid } = await makeApp();
    const bad = await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { stage: 'Nope', amount: 'x', site: 'javascript:alert(1)' } });
    expect(bad.status).toBe(400);
    expect(bad.body.fields.map((f: any) => f.path).sort()).toEqual(['amount', 'name', 'site', 'stage']);

    const a = await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Flour Co', stage: 'New', amount: 500, owner: 1 } });
    const b = await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Box Ltd', stage: 'Done', amount: 900 } });
    expect([a.status, b.status]).toEqual([201, 201]);

    expect((await t.ana.get(t.w(`/types/${tid}/records?q=flour`))).body.total).toBe(1);
    expect((await t.ana.get(t.w(`/types/${tid}/records?f.stage=Done`))).body.items[0].data.name).toBe('Box Ltd');
    expect((await t.ana.get(t.w(`/types/${tid}/records?sort=-amount`))).body.items.map((x: any) => x.data.name)).toEqual(['Box Ltd', 'Flour Co']);
    expect((await t.ana.get(t.w(`/types/${tid}/records?sort=password_hash`))).status).toBe(400);
    expect((await t.ana.get(t.w(`/types/${tid}/records?f.data) OR (1=1`))).status).toBe(400);

    const up = await t.ana.patch(t.w(`/records/${a.body.id}`)).send({ data: { stage: 'Done', amount: null } });
    expect(up.body.data).toEqual({ name: 'Flour Co', stage: 'Done', owner: 1 });
    expect((await t.ana.patch(t.w(`/records/${a.body.id}`)).send({ data: { name: '' } })).status).toBe(400);

    expect((await t.ana.delete(t.w(`/records/${b.body.id}`))).status).toBe(204);
    expect((await t.ana.get(t.w(`/records/${b.body.id}`))).status).toBe(404);
  });

  it('links point at real records of any kind, and people must be members', async () => {
    const { tid } = await makeApp();
    const idea = (await t.ana.post(t.w('/ideas')).send({ title: 'Leftover bags' })).body.id;
    const ok = await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'A', links: [`idea:${idea}`] } });
    expect(ok.status).toBe(201);
    expect((await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'B', links: ['idea:9999'] } })).status).toBe(400);
    expect((await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'C', owner: 2 } })).status).toBe(400);
    const names = await t.ana.get(t.w(`/resolve?refs=idea:${idea},record:${ok.body.id}`));
    expect(names.body[`idea:${idea}`].title).toBe('Leftover bags');
    expect(names.body[`record:${ok.body.id}`].title).toBe('A');
    expect((await t.ana.get(t.w('/find?kind=idea&q=left'))).body).toHaveLength(1);
    expect((await t.ana.get(t.w('/kinds'))).body.some((k: any) => k.key === `record:${tid}`)).toBe(true);
  });

  it('keeps other workspaces and roles out', async () => {
    const { tid } = await makeApp();
    const rec = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Secret' } })).body.id;
    const own = (await t.ben.post('/api/workspaces').send({ name: 'Ben Co' })).body.id;
    expect((await t.ben.get(`/api/workspaces/${own}/records/${rec}`)).status).toBe(404);
    expect((await t.ben.get(`/api/workspaces/${own}/types/${tid}/records`)).status).toBe(404);
    expect((await t.ben.get(`/api/workspaces/${own}/resolve?refs=record:${rec}`)).body[`record:${rec}`]).toBeNull();
    await join('viewer');
    expect((await t.ben.get(t.w(`/types/${tid}/records`))).status).toBe(200);
    expect((await t.ben.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'x' } })).status).toBe(403);
    expect((await t.ben.post(t.w('/apps')).send({ name: 'x' })).status).toBe(403);
  });

  it('changing fields cleans existing data', async () => {
    const { tid } = await makeApp();
    const rec = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Z', stage: 'Done', amount: 7, site: 'https://z.kz' } })).body.id;
    const next = fields
      .filter((f) => f.key !== 'site')
      .map((f) => (f.key === 'stage' ? { ...f, options: [{ value: 'New' }] } : f.key === 'amount' ? { ...f, type: 'rating' } : f));
    expect((await t.ana.patch(t.w(`/types/${tid}`)).send({ fields: next, views: [{ kind: 'table' }] })).status).toBe(200);
    expect((await t.ana.get(t.w(`/records/${rec}`))).body.data).toEqual({ name: 'Z' });
    expect((await t.ana.patch(t.w(`/types/${tid}`)).send({ views: [{ kind: 'board', group: 'name' }] })).status).toBe(400);
  });

  it('installs templates, limits deletes to owners, and records every change', async () => {
    const seen: string[] = [];
    const off = bus.on(t.db, (c) => c.ws === t.ws && ['app', 'record'].includes(c.entity) && seen.push(`${c.entity}:${c.action}`));
    const tpl = await t.ana.post(t.w('/apps')).send({ name: 'Hiring', template: 'hiring' });
    expect(tpl.body.types[0].fields.length).toBeGreaterThan(5);
    const tid = tpl.body.types[0].id;
    const rec = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Dana', stage: 'Applied' } })).body.id;
    await t.ana.patch(t.w(`/records/${rec}`)).send({ data: { stage: 'Interview' } });
    const act = (await t.ana.get(t.w('/activity'))).body;
    expect(act[0].summary).toBe('Changed Stage on “Dana”');
    const row = t.db.prepare("SELECT data FROM activity WHERE entity = 'record' AND action = 'update'").get() as any;
    expect(JSON.parse(row.data).changed.stage).toEqual({ from: 'Applied', to: 'Interview' });
    await join('editor');
    expect((await t.ben.delete(t.w(`/apps/${tpl.body.id}`))).status).toBe(403);
    expect((await t.ana.delete(t.w(`/apps/${tpl.body.id}`))).status).toBe(204);
    expect((await t.ana.get(t.w(`/records/${rec}`))).status).toBe(404);
    off();
    expect(seen).toEqual(['app:create', 'record:create', 'record:update', 'app:delete']);
  });

  it('survives a full backup and import with links remapped', async () => {
    const { tid } = await makeApp();
    const idea = (await t.ana.post(t.w('/ideas')).send({ title: 'Bags' })).body.id;
    const a = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'First', owner: 1, links: [`idea:${idea}`] } })).body.id;
    await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Second', links: [`record:${a}`] } });
    const dump = (await t.ana.get(t.w('/export.json'))).body;
    const ws2 = (await t.ben.post('/api/workspaces/import').send(dump)).body.id;
    const apps = (await t.ben.get(`/api/workspaces/${ws2}/apps`)).body;
    expect(apps[0].name).toBe('Suppliers');
    const tid2 = apps[0].types[0].id;
    const recs = (await t.ben.get(`/api/workspaces/${ws2}/types/${tid2}/records`)).body.items;
    const first = recs.find((r: any) => r.data.name === 'First');
    const second = recs.find((r: any) => r.data.name === 'Second');
    expect(first.data.owner).toBeUndefined();
    const names = (await t.ben.get(`/api/workspaces/${ws2}/resolve?refs=${first.data.links[0]},${second.data.links[0]}`)).body;
    expect(names[first.data.links[0]].title).toBe('Bags');
    expect(names[second.data.links[0]].title).toBe('First');
  });

  it('a crafted backup cannot reach into another workspace', async () => {
    const victim = (await t.ben.post('/api/workspaces').send({ name: 'Victim' })).body.id;
    const vApp = (await t.ben.post(`/api/workspaces/${victim}/apps`).send({ name: 'Private' })).body;
    const dump = (await t.ana.get(t.w('/export.json'))).body;
    dump.apps = [
      { id: 1, name: 'Same', icon: 'squares', color: 'sky', position: 1 },
      { id: 2, name: 'Same', icon: 'squares', color: 'sky', position: 2 },
      { id: 1, name: 'Again', icon: 'squares', color: 'sky', position: 3 },
    ];
    dump.app_types = [
      { id: 10, app_id: 1, name: 'T', fields: '[{"key":"name","name":"Name","type":"text"}]', position: 0 },
      { id: 11, app_id: 1, name: 'T', fields: '[]', position: 1 },
      { id: 12, app_id: 2, name: 'Broken', fields: '{not json', position: 0 },
      { id: 13, app_id: vApp.id + 500, name: 'Sneaky', fields: '[]', position: 0 },
    ];
    dump.app_records = [
      { id: 1, type_id: 10, data: '{"name":"ok"}', position: 0 },
      { id: 2, type_id: 11, data: 'garbage', position: 0 },
      { id: 3, type_id: vApp.types[0].id + 500, data: '{"name":"x"}', position: 0 },
    ];
    const r = await t.ana.post('/api/workspaces/import').send(dump);
    expect(r.status).toBe(201);
    const apps = (await t.ana.get(`/api/workspaces/${r.body.id}/apps`)).body;
    expect(apps.map((a: any) => a.name)).toEqual(['Same', 'Same 2']);
    expect(apps[0].types.map((x: any) => [x.name, x.count])).toEqual([['T', 1]]);
    const theirs = (await t.ben.get(`/api/workspaces/${victim}/apps/${vApp.id}`)).body;
    expect(theirs.types.map((x: any) => x.name)).toEqual(['Private']);
    expect(t.db.prepare('SELECT COUNT(*) n FROM app_types WHERE workspace_id != (SELECT workspace_id FROM apps WHERE id = app_types.app_id)').get()).toEqual({ n: 0 });
  });

  it('installing a template twice gives the second copy its own name', async () => {
    await t.ana.post(t.w('/apps')).send({ name: 'OKRs', template: 'okrs' });
    const b = await t.ana.post(t.w('/apps')).send({ name: 'OKRs', template: 'okrs' });
    expect([b.status, b.body.name]).toEqual([201, 'OKRs 2']);
  });
});
