import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import { openDb, type Vault } from './db';
import { createApp, deviceApp } from './app';
import { secretKey } from './secrets';
import { macShortcuts } from './tools';
import { BETA_KEYS } from './beta';

type ServeOptions = { port: number; fallbackPort?: boolean; host?: string; dbPath: string; staticDir: string; secure?: boolean; log?: boolean; migrations?: string; lockHost?: boolean; vault?: Vault; devicePort?: number; localTools?: boolean; inviteOnly?: boolean };

const lanIp = () => Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address ?? null;

export function start(o: ServeOptions) {
  const db = openDb(o.dbPath, o.migrations, o.vault);
  let allowed: string[] = [];
  let devices: Server | null = null;
  let devicesOn = false;
  const deviceUrl = () => {
    const ip = devicesOn && lanIp();
    return ip ? `http://${ip}:${o.devicePort}/api/push` : null;
  };
  const app = createApp(db, { beta: o.inviteOnly ? BETA_KEYS : undefined, secureCookies: o.secure, staticDir: o.staticDir, log: o.log, hosts: o.lockHost ? () => allowed : undefined, devices: o.devicePort ? deviceUrl : undefined, local: o.localTools && o.lockHost ? { spawn: true, shortcuts: process.platform === 'darwin' ? macShortcuts : null } : undefined, secretKey: secretKey({ vaultKey: o.vault?.key, env: process.env.SECRET_KEY, file: o.dbPath === ':memory:' ? undefined : `${o.dbPath.replace(/\.db$/, '')}.key` }) });
  if (o.devicePort) {
    devices = deviceApp(db).listen(o.devicePort, '0.0.0.0');
    devices.once('listening', () => (devicesOn = true));
    devices.on('error', () => (devicesOn = false));
  }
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
            app.locals.automations?.stop();
      app.locals.hub?.stop();
            server.close();
            server.closeAllConnections();
            devices?.close();
            devices?.closeAllConnections();
            db.close();
          },
        });
      });
    };
    listen(o.port);
  });
}
