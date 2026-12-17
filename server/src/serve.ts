import type { AddressInfo } from 'node:net';
import { openDb, type Vault } from './db';
import { createApp } from './app';

export type ServeOptions = { port: number; fallbackPort?: boolean; host?: string; dbPath: string; staticDir: string; secure?: boolean; log?: boolean; migrations?: string; lockHost?: boolean; vault?: Vault };

export function start(o: ServeOptions) {
  const db = openDb(o.dbPath, o.migrations, o.vault);
  let allowed: string[] = [];
  const app = createApp(db, { secureCookies: o.secure, staticDir: o.staticDir, log: o.log, hosts: o.lockHost ? () => allowed : undefined });
  const host = o.host ?? '0.0.0.0';
  return new Promise<{ url: string; flush: () => void; stop: () => void }>((resolve, reject) => {
    const listen = (port: number) => {
      const server = app.listen(port, host);
      server.once('error', (e: NodeJS.ErrnoException) => {
        if (e.code === 'EADDRINUSE' && o.fallbackPort && port !== 0) return listen(0);
        db.close();
        reject(e);
      });
      server.once('listening', () => {
        const { port: real } = server.address() as AddressInfo;
        allowed = [`127.0.0.1:${real}`, `localhost:${real}`];
        let stopped = false;
        resolve({
          url: `http://${host === '127.0.0.1' ? '127.0.0.1' : 'localhost'}:${real}`,
          flush: () => db.flush(),
          stop: () => {
            if (stopped) return;
            stopped = true;
            server.close();
            server.closeAllConnections();
            db.close();
          },
        });
      });
    };
    listen(o.port);
  });
}
