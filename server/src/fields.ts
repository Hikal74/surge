import { z } from 'zod';
import type { DB } from './db';
import { HttpError } from './http';
import { resolve } from './registry';

export const FIELD_TYPES = ['text', 'long', 'number', 'money', 'percent', 'rating', 'date', 'datetime', 'select', 'multi', 'check', 'person', 'link', 'url', 'email', 'phone'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

const COLORS = ['grey', 'sky', 'orchid', 'blush', 'navy', 'green', 'amber', 'red'] as const;

const option = z.object({ value: z.string().trim().min(1).max(60), color: z.enum(COLORS).default('grey') });

export const fieldSpec = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'Lowercase letters, digits and _'),
    name: z.string().trim().min(1, 'Required').max(60),
    type: z.enum(FIELD_TYPES),
    required: z.boolean().default(false),
    options: z.array(option).max(50).optional(),
    target: z.string().regex(/^[a-z]+(:\d+)?$/).optional(),
    hint: z.string().trim().max(160).optional(),
  })
  .refine((f) => !['select', 'multi'].includes(f.type) || (f.options?.length ?? 0) > 0, { message: 'Add at least one option', path: ['options'] })
  .refine((f) => !f.options || new Set(f.options.map((o) => o.value)).size === f.options.length, { message: 'Options must be different', path: ['options'] });

export type Field = z.infer<typeof fieldSpec>;

export const fieldList = z
  .array(fieldSpec)
  .max(40, 'At most 40 fields')
  .refine((fs) => new Set(fs.map((f) => f.key)).size === fs.length, 'Field keys must be different');

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const stamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Use date and time');
const refValue = z.string().regex(/^[a-z]+:\d+$/, 'Pick a record');

function base(f: Field): z.ZodType {
  switch (f.type) {
    case 'text':
      return z.string().trim().max(500);
    case 'long':
      return z.string().max(20000);
    case 'number':
    case 'money':
    case 'percent':
      return z.number().finite().min(-1e13).max(1e13);
    case 'rating':
      return z.number().int().min(0).max(5);
    case 'date':
      return day;
    case 'datetime':
      return stamp;
    case 'select':
      return z.enum(f.options!.map((o) => o.value) as [string, ...string[]]);
    case 'multi':
      return z.array(z.enum(f.options!.map((o) => o.value) as [string, ...string[]])).max(50);
    case 'check':
      return z.boolean();
    case 'person':
      return z.number().int().positive();
    case 'link':
      return z.array(refValue).max(50);
    case 'url':
      return z.url({ protocol: /^https?$/ }).max(2000);
    case 'email':
      return z.email().max(200);
    case 'phone':
      return z.string().trim().regex(/^[+\d\s()-]{3,40}$/, 'Enter a phone number');
  }
}

const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export function validate(db: DB, ws: number, fields: Field[], input: unknown, partial: boolean) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new HttpError(400, 'Send an object');
  const raw = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const issues: { path: string; message: string }[] = [];
  for (const f of fields) {
    if (!(f.key in raw)) {
      if (!partial && f.required) issues.push({ path: f.key, message: 'Required' });
      continue;
    }
    const v = raw[f.key];
    if (empty(v)) {
      if (f.required) issues.push({ path: f.key, message: 'Required' });
      else out[f.key] = null;
      continue;
    }
    const r = base(f).safeParse(v);
    if (!r.success) {
      issues.push({ path: f.key, message: r.error.issues[0]?.message ?? 'Invalid' });
      continue;
    }
    if (f.type === 'person' && !db.prepare('SELECT 1 FROM members WHERE workspace_id = ? AND user_id = ?').get(ws, r.data)) {
      issues.push({ path: f.key, message: 'Not in this workspace' });
      continue;
    }
    if (f.type === 'link') {
      const refs = [...new Set(r.data as string[])];
      const bad = refs.find((ref) => {
        const hit = resolve(db, ws, ref);
        return !hit || (f.target !== undefined && hit.kind !== f.target);
      });
      if (bad) {
        issues.push({ path: f.key, message: 'Linked record not found' });
        continue;
      }
      out[f.key] = refs;
      continue;
    }
    out[f.key] = r.data;
  }
  if (issues.length) {
    const e = new HttpError(400, 'Check the highlighted fields') as HttpError & { fields?: typeof issues };
    e.fields = issues;
    throw e;
  }
  return out;
}
