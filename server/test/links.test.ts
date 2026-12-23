import { beforeEach, describe, expect, it } from 'vitest';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

const appWithLinks = async () => {
  const app = (await t.ana.post(t.w('/apps')).send({ name: 'Partners' })).body;
  const tid = app.types[0].id;
  await t.ana.patch(t.w(`/types/${tid}`)).send({
    fields: [
      { key: 'name', name: 'Name', type: 'text', required: true },
      { key: 'about', name: 'Works on', type: 'link' },
    ],
  });
  return tid as number;
};

describe('links and the graph', () => {
  it('links any two records and shows every kind of connection from both sides', async () => {
    const tid = await appWithLinks();
    const idea = (await t.ana.post(t.w('/ideas')).send({ title: 'Bakery bags' })).body.id;
    const ms = (await t.ana.post(t.w('/milestones')).send({ title: 'Pilot' })).body.id;
    const task = (await t.ana.post(t.w('/tasks')).send({ title: 'Call bakeries', milestone_id: ms })).body.id;
    const rec = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Astana Bakers', about: [`idea:${idea}`] } })).body.id;

    const l = await t.ana.post(t.w('/links')).send({ a: `task:${task}`, b: `idea:${idea}`, label: 'Next step' });
    expect(l.status).toBe(201);
    expect((await t.ana.post(t.w('/links')).send({ a: `idea:${idea}`, b: `task:${task}` })).status).toBe(409);
    expect((await t.ana.post(t.w('/links')).send({ a: `idea:${idea}`, b: `idea:${idea}` })).status).toBe(400);

    const fromIdea = (await t.ana.get(t.w(`/links?ref=idea:${idea}`))).body;
    expect(fromIdea.map((x: any) => [x.title, x.label, x.source]).sort()).toEqual([
      ['Astana Bakers', 'Works on', 'field'],
      ['Call bakeries', 'Next step', 'link'],
    ]);
    const fromTask = (await t.ana.get(t.w(`/links?ref=task:${task}`))).body;
    expect(fromTask.map((x: any) => [x.title, x.source]).sort()).toEqual([
      ['Bakery bags', 'link'],
      ['Pilot', 'built'],
    ]);
    expect((await t.ana.get(t.w(`/links?ref=milestone:${ms}`))).body[0]).toMatchObject({ title: 'Call bakeries', path: `roadmap?open=${task}` });
    expect((await t.ana.get(t.w(`/links?ref=record:${rec}`))).body[0]).toMatchObject({ title: 'Bakery bags', out: true });

    const g = (await t.ana.get(t.w('/graph'))).body;
    expect(g.nodes.map((n: any) => n.title).sort()).toEqual(['Astana Bakers', 'Bakery bags', 'Call bakeries', 'Pilot']);
    expect(g.edges).toHaveLength(3);

    await t.ana.delete(t.w(`/ideas/${idea}`));
    expect(t.db.prepare('SELECT COUNT(*) n FROM links').get()).toEqual({ n: 0 });
    expect((await t.ana.get(t.w(`/links?ref=record:${rec}`))).body).toEqual([]);
  });

  it('keeps other workspaces, viewers and bad references out', async () => {
    const mine = (await t.ana.post(t.w('/ideas')).send({ title: 'Mine' })).body.id;
    const other = (await t.ben.post('/api/workspaces').send({ name: 'Other' })).body.id;
    const theirs = (await t.ben.post(`/api/workspaces/${other}/ideas`).send({ title: 'Secret' })).body.id;
    expect((await t.ana.post(t.w('/links')).send({ a: `idea:${mine}`, b: `idea:${theirs}` })).status).toBe(404);
    expect((await t.ana.get(t.w(`/links?ref=idea:${theirs}`))).status).toBe(404);
    expect((await t.ana.post(t.w('/links')).send({ a: `idea:${mine}`, b: "x' OR 1=1" })).status).toBe(400);
    expect((await t.ana.post(t.w('/links')).send({ a: `idea:${mine}`, b: 'users:1' })).status).toBe(404);
    const inv = await t.ana.post(t.w('/invites')).send({ role: 'viewer' });
    await t.ben.post('/api/workspaces/join').send({ token: inv.body.token });
    const task = (await t.ana.post(t.w('/tasks')).send({ title: 'T' })).body.id;
    expect((await t.ben.post(t.w('/links')).send({ a: `idea:${mine}`, b: `task:${task}` })).status).toBe(403);
    expect((await t.ben.get(t.w(`/links?ref=idea:${mine}`))).status).toBe(200);
    expect(JSON.stringify((await t.ben.get(t.w('/graph'))).body)).not.toContain('Secret');
  });

  it('search finds app records, and backups keep the links', async () => {
    const tid = await appWithLinks();
    const idea = (await t.ana.post(t.w('/ideas')).send({ title: 'Oven sharing' })).body.id;
    const rec = (await t.ana.post(t.w(`/types/${tid}/records`)).send({ data: { name: 'Kitchen Hub Almaty' } })).body.id;
    await t.ana.post(t.w('/links')).send({ a: `record:${rec}`, b: `idea:${idea}`, label: 'Partner for' });
    const found = (await t.ana.get(t.w('/search?q=kitchen hub'))).body;
    expect(found).toContainEqual(expect.objectContaining({ type: 'record', title: 'Kitchen Hub Almaty', meta: 'Partners' }));
    const dump = (await t.ana.get(t.w('/export.json'))).body;
    dump.links.push({ a: 'idea:99999', b: `idea:${idea}` });
    const ws2 = (await t.ana.post('/api/workspaces/import').send(dump)).body.id;
    const idea2 = (await t.ana.get(`/api/workspaces/${ws2}/ideas`)).body.items[0].id;
    const linked = (await t.ana.get(`/api/workspaces/${ws2}/links?ref=idea:${idea2}`)).body;
    expect(linked.map((x: any) => [x.title, x.label])).toEqual([['Kitchen Hub Almaty', 'Partner for']]);
    expect(t.db.prepare('SELECT COUNT(*) n FROM links WHERE workspace_id = ?').get(ws2)).toEqual({ n: 1 });
  });

  it('builds insights from the recorded history', async () => {
    await t.ana.post(t.w('/ideas')).send({ title: 'a' });
    await t.ana.post(t.w('/tasks')).send({ title: 'b' });
    const i = (await t.ana.get(t.w('/insights'))).body;
    expect(i.days.at(-1).n).toBeGreaterThanOrEqual(2);
    expect(i.areas.map((a: any) => a.area)).toEqual(expect.arrayContaining(['idea', 'task']));
    expect(i.people[0]).toMatchObject({ name: 'Ana' });
    expect(i.totals).toMatchObject({ links: 0, records: 0 });
    expect(JSON.stringify(i)).not.toContain('@');
    const k = (await t.ana.post(t.w('/keys')).send({ name: 'r', scope: 'read' })).body.key;
    expect((await t.anon.get(t.w('/insights')).set({ Authorization: `Bearer ${k}` })).status).toBe(403);
    expect((await t.anon.get(t.w('/graph')).set({ Authorization: `Bearer ${k}` })).status).toBe(200);
    expect((await t.anon.post(t.w('/links')).set({ Authorization: `Bearer ${k}` }).send({ a: 'idea:1', b: 'task:1' })).status).toBe(403);
  });
});
