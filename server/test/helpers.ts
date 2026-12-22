import request from 'supertest';
import { openDb } from '../src/db';
import { createApp } from '../src/app';

export async function setup(opts: Parameters<typeof createApp>[1] = {}) {
  const db = openDb(':memory:');
  const app = createApp(db, opts);
  const user = async (name: string) => {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/register').send({ name, email: `${name.toLowerCase()}@test.kz`, password: `${name}-password-1`, consent: true });
    if (res.status !== 201) throw new Error(`register ${res.status} ${JSON.stringify(res.body)}`);
    return agent;
  };
  const ana = await user('Ana');
  const ben = await user('Ben');
  const ws = (await ana.post('/api/workspaces').send({ name: 'Rocket', currency: 'KZT', cash: 1_000_000, cash_on: '2026-01-01' })).body.id as number;
  return { db, app, anon: request(app), ana, ben, ws, w: (p = '') => `/api/workspaces/${ws}${p}` };
}
