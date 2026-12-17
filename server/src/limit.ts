import type { DB } from './db';
import { HttpError } from './http';

export function limiter(db: DB, name: string, max: number, windowMs: number, message: string) {
  const count = db.prepare('SELECT COUNT(*) n FROM rate_hits WHERE key = ? AND at > ?');
  const insert = db.prepare('INSERT INTO rate_hits (key, at) VALUES (?, ?)');
  const prune = db.prepare('DELETE FROM rate_hits WHERE key = ? AND at <= ?');
  const clear = db.prepare('DELETE FROM rate_hits WHERE key = ?');
  const k = (id: string) => `${name}:${id}`;
  return {
    check(id: string) {
      if ((count.get(k(id), Date.now() - windowMs) as { n: number }).n >= max) throw new HttpError(429, message);
    },
    hit(id: string) {
      const now = Date.now();
      prune.run(k(id), now - windowMs);
      insert.run(k(id), now);
    },
    clear(id: string) {
      clear.run(k(id));
    },
  };
}
