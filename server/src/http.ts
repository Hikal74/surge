import type { ErrorRequestHandler, Request } from 'express';
import { z, ZodError } from 'zod';

z.config({ customError: (iss) => (iss.code === 'invalid_type' && (iss.input === undefined || iss.input === null) ? 'Required' : undefined) });

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const notFound = (what = 'Not found') => new HttpError(404, what);

const id = z.coerce.number().int().positive();

export function getId(req: Request, name = 'id') {
  const r = id.safeParse(req.params[name]);
  if (!r.success) throw new HttpError(400, 'Invalid id');
  return r.data;
}

export const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const title = (max = 200) => z.string().trim().min(1, 'Required').max(max);
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const optionalDay = day.nullish().transform((v) => v ?? null);
export const ref = z.number().int().positive().nullish().transform((v) => v ?? null);

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(100).optional(),
  sort: z.string().max(40).optional(),
});

export function sortClause(sort: string | undefined, allowed: Record<string, string>, fallback: string) {
  const desc = !!sort?.startsWith('-');
  const key = sort ? sort.replace(/^-/, '') : fallback.replace(/^-/, '');
  const col = allowed[key];
  if (!col) throw new HttpError(400, `Cannot sort by ${key}`);
  return `${col} ${(sort ? desc : fallback.startsWith('-')) ? 'DESC' : 'ASC'}`;
}

export const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;

export class Where {
  parts: string[] = [];
  params: unknown[] = [];
  add(sql: string, ...params: unknown[]) {
    this.parts.push(sql);
    this.params.push(...params);
    return this;
  }
  toString() {
    return this.parts.length ? `WHERE ${this.parts.join(' AND ')}` : '';
  }
}

const sqliteErrors: Record<string, [number, string]> = {
  SQLITE_CONSTRAINT_UNIQUE: [409, 'That already exists'],
  SQLITE_CONSTRAINT_PRIMARYKEY: [409, 'That already exists'],
  SQLITE_CONSTRAINT_FOREIGNKEY: [400, 'A linked record does not exist'],
  SQLITE_CONSTRAINT_TRIGGER: [409, 'Other records depend on this one'],
  SQLITE_CONSTRAINT_CHECK: [400, 'Values break a data rule'],
  SQLITE_CONSTRAINT_NOTNULL: [400, 'A required value is missing'],
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Check the highlighted fields',
      fields: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  if (err instanceof HttpError) return res.status(err.status).json((err as any).fields ? { error: err.message, fields: (err as any).fields } : { error: err.message });
  const known = sqliteErrors[err?.code];
  if (known) return res.status(known[0]).json({ error: known[1] });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Too large' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
};
