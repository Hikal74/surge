import { DatabaseSync, type StatementSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CODES: Record<number, string> = {
  2067: 'SQLITE_CONSTRAINT_UNIQUE',
  1555: 'SQLITE_CONSTRAINT_PRIMARYKEY',
  787: 'SQLITE_CONSTRAINT_FOREIGNKEY',
  1811: 'SQLITE_CONSTRAINT_TRIGGER',
  275: 'SQLITE_CONSTRAINT_CHECK',
  1299: 'SQLITE_CONSTRAINT_NOTNULL',
  5: 'SQLITE_BUSY',
};

type Param = string | number | bigint | null | Uint8Array;

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e: any) {
    if (typeof e?.errcode === 'number') e.code = CODES[e.errcode] ?? 'SQLITE_ERROR';
    throw e;
  }
}

class Statement {
  constructor(private s: StatementSync) {}
  run(...p: unknown[]) {
    return wrap(() => this.s.run(...(p as Param[])));
  }
  get(...p: unknown[]): unknown {
    return wrap(() => this.s.get(...(p as Param[])));
  }
  all(...p: unknown[]): unknown[] {
    return wrap(() => this.s.all(...(p as Param[])));
  }
}

export class DB {
  private depth = 0;
  constructor(private raw: DatabaseSync) {}
  prepare(sql: string) {
    return new Statement(wrap(() => this.raw.prepare(sql)));
  }
  exec(sql: string) {
    wrap(() => this.raw.exec(sql));
  }
  pragma(p: string) {
    this.exec(`PRAGMA ${p}`);
  }
  transaction<A extends unknown[], R>(fn: (...a: A) => R) {
    return (...a: A): R => {
      const sp = `t${this.depth++}`;
      this.raw.exec(`SAVEPOINT ${sp}`);
      try {
        const out = fn(...a);
        this.raw.exec(`RELEASE ${sp}`);
        return out;
      } catch (e) {
        this.raw.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
      } finally {
        this.depth--;
      }
    };
  }
  close() {
    this.raw.close();
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));

export function openDb(file: string, migrationsDir = process.env.SURGE_MIGRATIONS ?? path.resolve(here, '../migrations')): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DB(new DatabaseSync(file));
  if (file !== ':memory:') db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db, migrationsDir);
  return db;
}

function migrate(db: DB, dir: string) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r: any) => r.name as string));
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(f);
    })();
  }
}
