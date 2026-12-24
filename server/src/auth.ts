import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { DB } from './db';
import { HttpError } from './http';
import { limiter } from './limit';

export type Role = 'owner' | 'editor' | 'viewer';
type User = { id: number; email: string; name: string };

declare global {
  namespace Express {
    interface Request {
      user?: User;
      ws?: { id: number; role: Role };
    }
  }
}

const COOKIE = 'surge_session';
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPassword(password: string) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export const betaHash = (key: string) => sha256(key.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^SURGE/, ''));

function verifySecret(secret: string, row: { password_hash: string; beta_key: string | null }) {
  const pw = verifyPassword(secret, row.password_hash);
  return row.beta_key ? crypto.timingSafeEqual(Buffer.from(betaHash(secret)), Buffer.from(row.beta_key)) || pw : pw;
}

function verifyPassword(password: string, stored: string) {
  const [algo, salt, key] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  return crypto.timingSafeEqual(expected, crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, SCRYPT));
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const token = () => crypto.randomBytes(32).toString('base64url');

export function sessionMiddleware(db: DB) {
  const find = db.prepare(`
    SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND s.expires_at > datetime('now')`);
  return (req: Request, _res: Response, next: NextFunction) => {
    const t = req.cookies?.[COOKIE];
    if (typeof t === 'string' && t.length === 43) req.user = find.get(sha256(t)) as User | undefined;
    next();
  };
}

export const requireAuth = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, 'Sign in required'));
  next();
};

export const password = z.string().min(10, 'At least 10 characters').max(200);
const email = z.email('Enter a valid email').max(200).transform((v) => v.toLowerCase());

export function authRouter(db: DB, secure: boolean, beta?: Set<string>) {
  const r = Router();
  const failures = limiter(db, 'login', 5, 5 * 60_000, 'Too many attempts. Try again in a few minutes.');
  const perIp = limiter(db, 'login-ip', 30, 15 * 60_000, 'Too many attempts. Try again in a few minutes.');
  const perAccount = limiter(db, 'login-account', 20, 60 * 60_000, 'This account is temporarily locked. Try again later.');
  const signups = limiter(db, 'signup', 10, 60 * 60_000, 'Too many sign-ups from this device. Try later.');
  const keyTries = limiter(db, 'beta-key', 10, 15 * 60_000, 'Too many attempts. Try again in a few minutes.');
  const recheck = limiter(db, 'password', 5, 15 * 60_000, 'Too many wrong passwords. Try again later.');
  const dummy = hashPassword(token());
  const byEmail = db.prepare('SELECT * FROM users WHERE email = ?');

  const startSession = (res: Response, userId: number) => {
    const t = token();
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at <= datetime('now')").run(userId);
    db.prepare(`INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`).run(sha256(t), userId);
    res.cookie(COOKIE, t, { httpOnly: true, sameSite: 'strict', secure, maxAge: SESSION_DAYS * 86_400_000, path: '/' });
  };

  r.get('/mode', (_req, res) => res.json({ inviteOnly: !!beta }));

  r.post('/key', (req, res) => {
    const ip = req.ip ?? '?';
    keyTries.check(ip);
    const b = z.object({ key: z.string().max(80), name: z.string().trim().max(80).optional(), consent: z.boolean().optional() }).parse(req.body);
    const h = betaHash(b.key);
    if (!beta?.has(h)) {
      keyTries.hit(ip);
      throw new HttpError(401, 'That key does not work');
    }
    const user = db.prepare('SELECT id, email, name FROM users WHERE beta_key = ?').get(h) as User | undefined;
    if (user) {
      startSession(res, user.id);
      return res.json(user);
    }
    const first = z.object({ name: z.string({ error: 'Tell us your name' }).trim().min(1, 'Tell us your name'), consent: z.literal(true, { error: 'Please agree to continue' }) }).parse(b);
    const email = `beta-${h.slice(0, 12)}@beta.surge.local`;
    const id = Number(db.prepare("INSERT INTO users (email, name, password_hash, consented_at, beta_key) VALUES (?, ?, ?, datetime('now'), ?)").run(email, first.name, hashPassword(token()), h).lastInsertRowid);
    startSession(res, id);
    res.status(201).json({ id, email, name: first.name });
  });

  r.post('/register', (req, res) => {
    if (beta) throw new HttpError(403, 'New accounts need a beta key');
    const ip = req.ip ?? '?';
    signups.check(ip);
    const b = z.object({ name: z.string().trim().min(1, 'Required').max(80), email, password, consent: z.literal(true, { error: 'Please agree to continue' }) }).parse(req.body);
    signups.hit(ip);
    if (byEmail.get(b.email)) throw new HttpError(409, 'An account with this email exists');
    const id = Number(db.prepare("INSERT INTO users (email, name, password_hash, consented_at) VALUES (?, ?, ?, datetime('now'))").run(b.email, b.name, hashPassword(b.password)).lastInsertRowid);
    startSession(res, id);
    res.status(201).json({ id, email: b.email, name: b.name });
  });

  r.post('/login', (req, res) => {
    const b = z.object({ email, password: z.string().min(1).max(200) }).parse(req.body);
    const ip = req.ip ?? '?';
    const key = `${ip}:${b.email}`;
    failures.check(key);
    perIp.check(ip);
    perAccount.check(b.email);
    const user = byEmail.get(b.email) as any;
    const ok = verifyPassword(b.password, user?.password_hash ?? dummy);
    if (!user || !ok) {
      failures.hit(key);
      perIp.hit(ip);
      perAccount.hit(b.email);
      throw new HttpError(401, 'Wrong email or password');
    }
    failures.clear(key);
    startSession(res, user.id);
    res.json({ id: user.id, email: user.email, name: user.name });
  });

  r.post('/logout', (req, res) => {
    const t = req.cookies?.[COOKIE];
    if (typeof t === 'string') db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(t));
    res.clearCookie(COOKIE, { path: '/' });
    res.status(204).end();
  });

  r.get('/me', requireAuth, (req, res) => res.json(req.user));

  r.patch('/me', requireAuth, (req, res) => {
    const b = z
      .object({ name: z.string().trim().min(1).max(80).optional(), current: z.string().max(200).optional(), password: password.optional() })
      .parse(req.body);
    const me = req.user!;
    if (b.name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(b.name, me.id);
    if (b.password) {
      const row = db.prepare('SELECT password_hash, beta_key FROM users WHERE id = ?').get(me.id) as any;
      recheck.check(String(me.id));
      if (!b.current || !verifySecret(b.current, row)) {
        recheck.hit(String(me.id));
        throw new HttpError(400, 'Current password is wrong');
      }
      recheck.clear(String(me.id));
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.password), me.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(me.id);
      startSession(res, me.id);
    }
    res.json(db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(me.id));
  });

  r.delete('/me', requireAuth, (req, res) => {
    const b = z.object({ password: z.string().min(1, 'Required').max(200) }).parse(req.body);
    const me = req.user!;
    const row = db.prepare('SELECT password_hash, beta_key FROM users WHERE id = ?').get(me.id) as any;
    recheck.check(String(me.id));
    if (!verifySecret(b.password, row)) {
      recheck.hit(String(me.id));
      throw new HttpError(400, 'Password is wrong');
    }
    const shared = db
      .prepare(
        `SELECT w.name FROM members m JOIN workspaces w ON w.id = m.workspace_id
         WHERE m.user_id = ? AND m.role = 'owner'
           AND NOT EXISTS (SELECT 1 FROM members o WHERE o.workspace_id = m.workspace_id AND o.role = 'owner' AND o.user_id <> m.user_id)
           AND EXISTS (SELECT 1 FROM members o WHERE o.workspace_id = m.workspace_id AND o.user_id <> m.user_id)`,
      )
      .all(me.id) as { name: string }[];
    if (shared.length) throw new HttpError(409, `Make someone else owner of ${shared.map((w) => w.name).join(', ')} first`);
    db.transaction(() => {
      db.prepare('DELETE FROM workspaces WHERE id IN (SELECT workspace_id FROM members m WHERE m.user_id = ? AND NOT EXISTS (SELECT 1 FROM members o WHERE o.workspace_id = m.workspace_id AND o.user_id <> m.user_id))').run(me.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(me.id);
    })();
    res.clearCookie(COOKIE, { path: '/' });
    res.status(204).end();
  });

  return r;
}
