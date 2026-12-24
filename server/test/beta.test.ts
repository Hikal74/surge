import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { openDb } from '../src/db';
import { createApp } from '../src/app';
import { betaHash } from '../src/auth';
import { BETA_KEYS } from '../src/beta';

const KEY = 'SURGE-AB3DE-FG7HJ-KM9NP-QR2ST';
const OTHER = 'SURGE-ZZZZZ-YYYYY-XXXXX-WWWWW';
const make = () => {
  const db = openDb(':memory:');
  return { db, app: createApp(db, { beta: new Set([betaHash(KEY), betaHash(OTHER)]) }) };
};

describe('beta keys', () => {
  it('ships thirty distinct key hashes and nothing that looks like a key', () => {
    expect(BETA_KEYS.size).toBe(30);
    for (const h of BETA_KEYS) expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it('closes sign-up and turns a key into one account', async () => {
    const { app, db } = make();
    expect((await request(app).get('/api/auth/mode')).body).toEqual({ inviteOnly: true });
    expect((await request(app).post('/api/auth/register').send({ name: 'X', email: 'x@test.kz', password: 'long-enough-1', consent: true })).status).toBe(403);

    const a = request.agent(app);
    const first = await a.post('/api/auth/key').send({ key: KEY });
    expect(first.status).toBe(400);
    expect((await a.post('/api/auth/key').send({ key: KEY, name: 'Dana' })).status).toBe(400);
    const made = await a.post('/api/auth/key').send({ key: KEY.toLowerCase().replace(/-/g, ' '), name: 'Dana', consent: true });
    expect(made.status).toBe(201);
    expect((await a.get('/api/auth/me')).body.name).toBe('Dana');
    expect(JSON.stringify(db.prepare('SELECT * FROM users').all())).not.toContain('AB3DE');

    const b = request.agent(app);
    const again = await b.post('/api/auth/key').send({ key: KEY, name: 'Someone else', consent: true });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(made.body.id);
    expect(again.body.name).toBe('Dana');
    expect((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBe(1);

    expect((await b.post('/api/auth/login').send({ email: made.body.email, password: KEY })).status).toBe(401);
  });

  it('refuses wrong keys, injection and guessing', async () => {
    const { app } = make();
    for (const key of ['', 'SURGE-AB3DE-FG7HJ-KM9NP-QR2SX', "' OR 1=1 --", 'x'.repeat(81)]) {
      const r = await request(app).post('/api/auth/key').send({ key, name: 'X', consent: true });
      expect([400, 401]).toContain(r.status);
    }
    const tries = [];
    for (let i = 0; i < 8; i++) tries.push((await request(app).post('/api/auth/key').send({ key: `SURGE-AAAAA-AAAAA-AAAAA-AAA${i}A` })).status);
    expect(tries.at(-1)).toBe(429);
    expect((await request(app).post('/api/auth/key').send({ key: OTHER, name: 'Late', consent: true })).status).toBe(429);
  });

  it('lets a key account change its name, set a password and delete itself with the key', async () => {
    const { app } = make();
    const a = request.agent(app);
    await a.post('/api/auth/key').send({ key: OTHER, name: 'Erlan', consent: true });
    expect((await a.patch('/api/auth/me').send({ current: 'wrong-key-1', password: 'erlan-password-1' })).status).toBe(400);
    expect((await a.patch('/api/auth/me').send({ current: OTHER, password: 'erlan-password-1' })).status).toBe(200);
    expect((await a.delete('/api/auth/me').send({ password: OTHER })).status).toBe(204);
    expect((await a.get('/api/auth/me')).status).toBe(401);
  });

  it('keeps sign-up open and keys off when no keys are set', async () => {
    const db = openDb(':memory:');
    const app = createApp(db);
    expect((await request(app).get('/api/auth/mode')).body).toEqual({ inviteOnly: false });
    expect((await request(app).post('/api/auth/key').send({ key: KEY, name: 'X', consent: true })).status).toBe(401);
  });
});
