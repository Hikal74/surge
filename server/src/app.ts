import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './db';
import { authRouter, requireAuth, sessionMiddleware } from './auth';
import { errorHandler, HttpError } from './http';
import { workspacesRouter } from './routes/workspaces';
import { exchangeRouter } from './routes/exchange';
import { publicRouter } from './routes/public';
import { deskRouter } from './routes/desk';
import { appsRouter } from './routes/apps';
import { teamRouter } from './routes/team';
import { linksRouter } from './routes/links';
import { automationsRouter, hooksRouter } from './routes/automations';
import { engine } from './automations';
import { fetchSafe, type Fetcher, type Sender } from './outbound';
import { hub } from './connectors';
import { box, secretKey } from './secrets';
import { connectRouter } from './routes/connect';
import type { LocalTools } from './tools';
import { mcpRouter } from './routes/mcp';
import { bearer, keyGuard, keysRouter, pushRouter } from './keys';
import { ownerOnly } from './access';
import { canvases, contacts, docs, events, experiments, hypotheses, ideas, interviews, investors, metrics, milestones, tasks, transactions } from './routes/modules';

type Options = { secureCookies?: boolean; staticDir?: string; log?: boolean; hosts?: () => string[]; devices?: () => string | null; send?: Sender; fetch?: Fetcher; secretKey?: Buffer; wait?: (ms: number) => Promise<void>; local?: LocalTools; beta?: Set<string> };

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'self'",
  "frame-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

export function createApp(db: DB, opts: Options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  if (opts.hosts) {
    app.use((req, res, next) => {
      if (!opts.hosts!().includes(String(req.headers.host ?? '').toLowerCase())) return res.status(421).type('text/plain').send('Wrong host');
      next();
    });
  }

  app.use((_req, res, next) => {
    if (opts.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', CSP);
    next();
  });

  if (opts.log) {
    app.use((req, res, next) => {
      const t = performance.now();
      res.on('finish', () => req.path.startsWith('/api') && console.log(`${req.method} ${req.path.replace(/srh_[\w-]+/, 'srh_…')} ${res.statusCode} ${(performance.now() - t).toFixed(1)}ms`));
      next();
    });
  }

  const h = hub(db, { fetch: opts.fetch ?? fetchSafe, box: box(opts.secretKey ?? secretKey({})), wait: opts.wait, local: opts.local });
  app.locals.hub = h;
  const eng = engine(db, { send: opts.send, hub: h });
  app.locals.automations = eng;
  app.use('/api/hooks', express.json({ limit: '16kb' }), hooksRouter(db, eng));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(sessionMiddleware(db));

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const hasBody = (req.headers['content-length'] ?? '0') !== '0' || !!req.headers['transfer-encoding'];
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && hasBody && !req.is('application/json')) return next(new HttpError(415, 'Send JSON'));
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter(db, !!opts.secureCookies, opts.beta));
  app.use('/api/public', publicRouter(db));
  app.use('/api/push', pushRouter(db));
  app.use('/api/mcp', mcpRouter(db));
  app.use('/api/workspaces', bearer(db), keyGuard);

  app.use('/api', requireAuth);
  const { router, scoped } = workspacesRouter(db);
  app.use('/api/workspaces', router);

  const modules = { ideas, contacts, hypotheses, interviews, experiments, milestones, tasks, events, metrics, transactions, investors, docs, canvases };
  for (const [name, make] of Object.entries(modules)) scoped.use(`/${name}`, make(db));
  scoped.use(exchangeRouter(db));
  scoped.use(deskRouter(db));
  scoped.use(appsRouter(db));
  scoped.use(teamRouter(db));
  scoped.use(linksRouter(db));
  scoped.use(connectRouter(db, h));
  scoped.use(automationsRouter(db, eng));
  scoped.use('/keys', ownerOnly, keysRouter(db, opts.devices));

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  if (opts.staticDir && fs.existsSync(opts.staticDir)) {
    app.use(
      express.static(opts.staticDir, {
        index: false,
        setHeaders: (res, file) => res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
      }),
    );
    app.get(/^(?!\/api).*/, (_req, res) => res.setHeader('Cache-Control', 'no-cache').sendFile(path.join(opts.staticDir!, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}

export function deviceApp(db: DB) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST' || req.path !== '/api/push') return next(new HttpError(404, 'Not found'));
    if (!req.is('application/json')) return next(new HttpError(415, 'Send JSON'));
    next();
  });
  app.use(express.json({ limit: '8kb' }));
  app.use('/api/push', pushRouter(db, { pushOnly: true }));
  app.use(errorHandler);
  return app;
}
