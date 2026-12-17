import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'surge-vault-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe('encrypted vault', () => {
  it('stores nothing readable and reopens with the right key', () => {
    const dir = tmp();
    const key = randomBytes(32);
    const file = path.join(dir, 'surge.vault');
    const db = openDb(':memory:', undefined, { file, key });
    db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)').run('secret-founder@x.kz', 'Top Secret Name', 'h');
    db.close();
    const bytes = fs.readFileSync(file);
    for (const needle of ['secret-founder', 'Top Secret', 'SQLite format', 'CREATE TABLE']) expect(bytes.includes(Buffer.from(needle))).toBe(false);
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o077).toBe(0);
    const again = openDb(':memory:', undefined, { file, key });
    expect((again.prepare('SELECT name FROM users').get() as { name: string }).name).toBe('Top Secret Name');
    again.close();
  });

  it('refuses a wrong key and a tampered file', () => {
    const dir = tmp();
    const key = randomBytes(32);
    const file = path.join(dir, 'surge.vault');
    openDb(':memory:', undefined, { file, key }).close();
    expect(() => openDb(':memory:', undefined, { file, key: randomBytes(32) })).toThrow();
    const bytes = fs.readFileSync(file);
    bytes[bytes.length - 5] ^= 1;
    fs.writeFileSync(file, bytes);
    expect(() => openDb(':memory:', undefined, { file, key })).toThrow();
  });

  it('moves an old plain database into the vault and deletes it', () => {
    const dir = tmp();
    const legacy = path.join(dir, 'surge.db');
    const plain = openDb(legacy);
    plain.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)').run('old@x.kz', 'Old', 'h');
    plain.close();
    const key = randomBytes(32);
    const db = openDb(':memory:', undefined, { file: path.join(dir, 'surge.vault'), key, legacy });
    expect((db.prepare('SELECT email FROM users').get() as { email: string }).email).toBe('old@x.kz');
    expect(fs.existsSync(legacy)).toBe(false);
    db.close();
    expect(() => new DatabaseSync(path.join(dir, 'surge.vault')).prepare('SELECT 1 FROM users').get()).toThrow();
  });
});
