import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import fs from 'node:fs';

export type Box = { seal: (ws: number, plain: string) => Buffer; open: (ws: number, data: Uint8Array) => string };

export function box(key: Buffer): Box {
  if (key.length !== 32) throw new Error('Secret key must be 32 bytes');
  const aad = (ws: number) => Buffer.from(`surge-secret:${ws}`);
  return {
    seal: (ws, plain) => {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(aad(ws));
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    },
    open: (ws, raw) => {
      const data = Buffer.from(raw);
      if (data.length < 29) throw new Error('Damaged secret');
      const d = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      d.setAAD(aad(ws));
      d.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([d.update(data.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

export function secretKey(o: { vaultKey?: Buffer; env?: string; file?: string }): Buffer {
  if (o.vaultKey) return Buffer.from(hkdfSync('sha256', o.vaultKey, Buffer.alloc(0), 'surge-connection-secrets', 32));
  if (o.env) {
    if (!/^[0-9a-f]{64}$/i.test(o.env)) throw new Error('SECRET_KEY must be 64 hex characters');
    return Buffer.from(o.env, 'hex');
  }
  if (!o.file) return randomBytes(32);
  try {
    const k = fs.readFileSync(o.file);
    if (k.length === 32) return k;
  } catch {}
  const k = randomBytes(32);
  fs.writeFileSync(o.file, k, { mode: 0o600 });
  return k;
}
