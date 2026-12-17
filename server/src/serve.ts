import type { AddressInfo } from 'node:net';
import { openDb } from './db';
import { createApp } from './app';

export type ServeOptions = { port: number; host?: string; dbPath: string; staticDir: string; secure?: boolean; log?: boolean; migrations?: string; lockHost?: boolean };

export function start(o: ServeOptions) {
  const db = openDb(o.dbPath, o.migrations);
  let allowed: string[] = [];
  const app = createApp(db, { secureCookies: o.secure, staticDir: o.staticDir, log: o.log, hosts: o.lockHost ? () => allowed : undefined });
  return new Promise<{ url: string; stop: () => Promise<void> }>((resolve, reject) => {
    const server = app.listen(o.port, o.host ?? '0.0.0.0', () => {
      const { port } = server.address() as AddressInfo;
      allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
      resolve({
        url: `http://${o.host === '127.0.0.1' ? '127.0.0.1' : 'localhost'}:${port}`,
        stop: () => new Promise((done) => server.close(() => (db.close(), done()))),
      });
    });
    server.on('error', reject);
  });
}
