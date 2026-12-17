import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db';
import { createApp } from './app';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT ?? 4000);
const db = openDb(process.env.DB_PATH ?? path.join(root, 'data/surge.db'));
const app = createApp(db, { secureCookies: process.env.SECURE_COOKIES === '1' || (process.env.NODE_ENV === 'production' && process.env.SECURE_COOKIES !== '0'), staticDir: path.resolve(root, '../web/dist'), log: true });
const server = app.listen(port, () => console.log(`Surge on http://localhost:${port}`));

const stop = () => server.close(() => (db.close(), process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
