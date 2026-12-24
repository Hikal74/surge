import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const secure = process.env.SECURE_COOKIES === '1' || (process.env.NODE_ENV === 'production' && process.env.SECURE_COOKIES !== '0');

const dbPath = process.env.DB_PATH ?? path.join(root, 'data/surge.db');
const dataKey = process.env.DATA_KEY;
if (dataKey !== undefined && !/^[0-9a-f]{64}$/i.test(dataKey)) throw new Error('DATA_KEY must be 64 hex characters');

const { url, stop } = await start({
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST,
  dbPath,
  vault: dataKey ? { file: dbPath.replace(/\.db$/, '') + '.vault', key: Buffer.from(dataKey, 'hex'), legacy: dbPath } : undefined,
  staticDir: path.resolve(root, '../web/dist'),
  secure,
  log: true,
  inviteOnly: process.env.OPEN_SIGNUP !== '1',
});
console.log(`Surge on ${url}`);

const quit = () => {
  stop();
  process.exit(0);
};
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
