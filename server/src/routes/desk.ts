import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db';

export const APPS = ['home', 'ideas', 'canvas', 'discovery', 'experiments', 'roadmap', 'calendar', 'metrics', 'finance', 'investors', 'pitch', 'playbooks', 'docs', 'activity', 'note', 'timer'] as const;

const n = (min: number, max: number) => z.number().finite().min(min).max(max);

const win = z.object({
  id: z.string().regex(/^[\w-]{1,24}$/),
  app: z.enum(APPS),
  path: z
    .string()
    .regex(/^[a-z]+(\/\d{1,9})?(\?[\w=&-]{0,80})?$/)
    .nullish()
    .transform((v) => v ?? null),
  x: n(-4000, 8000),
  y: n(-200, 8000),
  w: n(200, 6000),
  h: n(140, 6000),
  z: z.number().int().min(0).max(1e6),
  min: z.boolean().default(false),
  max: z.boolean().default(false),
  note: z.string().max(4000).nullish().transform((v) => v ?? null),
  color: z.enum(['volt', 'blue', 'violet', 'amber', 'rose']).nullish().transform((v) => v ?? null),
});

export const layoutSchema = z.object({
  active: z.number().int().min(0).max(7),
  spaces: z
    .array(z.object({ id: z.string().regex(/^[\w-]{1,24}$/), name: z.string().trim().min(1).max(40), windows: z.array(win).max(24) }))
    .min(1)
    .max(8),
});

export function deskRouter(db: DB) {
  const r = Router();
  r.get('/desk', (req, res) => {
    const row = db.prepare('SELECT layout, updated_at FROM desks WHERE workspace_id = ? AND user_id = ?').get(req.ws!.id, req.user!.id) as { layout: string; updated_at: string } | undefined;
    res.json(row ? { ...JSON.parse(row.layout), updated_at: row.updated_at } : null);
  });
  r.put('/desk', (req, res) => {
    const layout = layoutSchema.parse(req.body);
    if (layout.active >= layout.spaces.length) layout.active = 0;
    db.prepare(
      "INSERT INTO desks (workspace_id, user_id, layout) VALUES (?, ?, ?) ON CONFLICT (workspace_id, user_id) DO UPDATE SET layout = excluded.layout, updated_at = datetime('now')",
    ).run(req.ws!.id, req.user!.id, JSON.stringify(layout));
    res.json({ ok: true });
  });
  return r;
}
