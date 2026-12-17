import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const secure = process.env.SECURE_COOKIES === '1' || (process.env.NODE_ENV === 'production' && process.env.SECURE_COOKIES !== '0');

const { url, stop } = await start({
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST,
  dbPath: process.env.DB_PATH ?? path.join(root, 'data/surge.db'),
  staticDir: path.resolve(root, '../web/dist'),
  secure,
  log: true,
});
console.log(`Surge on ${url}`);

const quit = () => stop().then(() => process.exit(0));
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
