import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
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

const MAGIC = Buffer.from('SRGV1');

export function seal(key: Buffer, plain: Uint8Array) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(MAGIC);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}

export function open(key: Buffer, data: Buffer) {
  if (data.length < MAGIC.length + 28 || !data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a Surge vault');
  const iv = data.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = data.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAAD(MAGIC);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data.subarray(MAGIC.length + 28)), d.final()]);
}

export type Vault = { file: string; key: Buffer; legacy?: string };

class Statement {
  constructor(
    private s: StatementSync,
    private touch: () => void,
  ) {}
  run(...p: unknown[]) {
    const r = wrap(() => this.s.run(...(p as Param[])));
    this.touch();
    return r;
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
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private raw: DatabaseSync,
    private vault?: Vault,
  ) {}
  private touch = () => {
    if (!this.vault || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 400);
  };
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.vault) return;
    const tmp = `${this.vault.file}.${process.pid}.tmp`;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeSync(fd, seal(this.vault.key, this.raw.serialize()));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.vault.file);
  }
  private cache = new Map<string, Statement>();
  prepare(sql: string) {
    let st = this.cache.get(sql);
    if (!st) {
      if (this.cache.size >= 400) this.cache.clear();
      st = new Statement(
        wrap(() => this.raw.prepare(sql)),
        this.touch,
      );
      this.cache.set(sql, st);
    }
    return st;
  }
  exec(sql: string) {
    wrap(() => this.raw.exec(sql));
    this.touch();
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
    this.flush();
    this.raw.close();
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));

export function openDb(file: string, migrationsDir = process.env.SURGE_MIGRATIONS ?? path.resolve(here, '../migrations'), vault?: Vault): DB {
  if (vault) return openVault(vault, migrationsDir);
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.enableDefensive(true);
  const db = new DB(raw);
  if (file !== ':memory:') db.pragma('journal_mode = WAL'), db.pragma('synchronous = NORMAL');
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

function openVault(vault: Vault, migrationsDir: string) {
  if (vault.key.length !== 32) throw new Error('Vault key must be 32 bytes');
  fs.mkdirSync(path.dirname(vault.file), { recursive: true, mode: 0o700 });
  const raw = new DatabaseSync(':memory:');
  if (fs.existsSync(vault.file)) raw.deserialize(open(vault.key, fs.readFileSync(vault.file)));
  else if (vault.legacy && fs.existsSync(vault.legacy)) {
    const old = new DatabaseSync(vault.legacy);
    old.exec('PRAGMA journal_mode = DELETE');
    raw.deserialize(old.serialize());
    old.close();
  }
  raw.enableDefensive(true);
  const db = new DB(raw, vault);
  db.pragma('foreign_keys = ON');
  migrate(db, migrationsDir);
  db.flush();
  if (vault.legacy) for (const f of [vault.legacy, `${vault.legacy}-wal`, `${vault.legacy}-shm`]) fs.rmSync(f, { force: true });
  return db;
}
