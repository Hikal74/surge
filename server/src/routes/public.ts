import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db';
import { notFound } from '../http';
import { limiter } from '../limit';
import { SLIDES } from '../playbooks';

const tokenParam = z.string().regex(/^[\w-]{43}$/);

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fold = (line: string) => {
  const parts: string[] = [];
  for (let i = 0; i < line.length; i += 73) parts.push((i ? ' ' : '') + line.slice(i, i + 73));
  return parts.join('\r\n');
};
const stamp = (s: string) => s.replace(/[-:]/g, '').replace(' ', 'T').slice(0, 15);
const dayStamp = (s: string) => s.replace(/-/g, '').slice(0, 8);
const nextDay = (s: string) => {
  const d = new Date(`${s.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
};

export function publicRouter(db: DB) {
  const r = Router();
  const lookups = limiter(db, 'public', 120, 60 * 60_000, 'Too many requests. Try later.');

  r.use((req, _res, next) => {
    const ip = req.ip ?? '?';
    lookups.check(ip);
    lookups.hit(ip);
    next();
  });

  r.get('/share/:token', (req, res) => {
    const t = tokenParam.safeParse(req.params.token);
    const w = t.success ? (db.prepare('SELECT id, name, tagline, stage, currency FROM workspaces WHERE share_token = ?').get(t.data) as any) : null;
    if (!w) throw notFound();
    const labels = Object.fromEntries(SLIDES);
    res.json({
      name: w.name,
      tagline: w.tagline,
      stage: w.stage,
      currency: w.currency,
      slides: (db.prepare("SELECT key, body FROM slides WHERE workspace_id = ? AND trim(body) != '' ORDER BY position").all(w.id) as any[]).map((s) => ({ ...s, label: labels[s.key] })),
      metrics: (
        db
          .prepare(
            `SELECT k.name, k.unit, k.goal,
              (SELECT json_group_array(value) FROM (SELECT value FROM metric_points p WHERE p.metric_id = k.id ORDER BY on_date DESC LIMIT 16)) AS spark
             FROM metrics k WHERE k.workspace_id = ? ORDER BY k.name`,
          )
          .all(w.id) as any[]
      ).map((m) => ({ ...m, spark: (JSON.parse(m.spark) as number[]).reverse() })),
      team: db.prepare("SELECT u.name, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.role != 'viewer' ORDER BY m.joined_at").all(w.id),
      evidence: db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM interviews WHERE workspace_id = ?) AS interviews,
            (SELECT COUNT(*) FROM hypotheses WHERE workspace_id = ? AND status = 'validated') AS validated,
            (SELECT COUNT(*) FROM experiments WHERE workspace_id = ? AND status = 'done') AS experiments`,
        )
        .get(w.id, w.id, w.id),
    });
  });

  r.get('/calendar/:token.ics', (req, res) => {
    const t = tokenParam.safeParse(req.params.token);
    const w = t.success ? (db.prepare('SELECT id, name FROM workspaces WHERE ics_token = ?').get(t.data) as any) : null;
    if (!w) throw notFound();
    const now = stamp(new Date().toISOString().replace('T', ' '));
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Surge//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(w.name)}`];
    const add = (uid: string, summary: string, start: string, end: string | null, allDay: boolean, description?: string | null) => {
      lines.push('BEGIN:VEVENT', `UID:${uid}@surge`, `DTSTAMP:${now}Z`);
      if (allDay) lines.push(`DTSTART;VALUE=DATE:${dayStamp(start)}`, `DTEND;VALUE=DATE:${nextDay(start)}`);
      else lines.push(`DTSTART:${stamp(start)}00`, ...(end ? [`DTEND:${stamp(end)}00`] : []));
      lines.push(`SUMMARY:${esc(summary)}`);
      if (description) lines.push(`DESCRIPTION:${esc(description)}`);
      lines.push('END:VEVENT');
    };
    for (const e of db.prepare('SELECT * FROM events WHERE workspace_id = ?').all(w.id) as any[]) add(`event-${e.id}`, e.title, e.starts_at, e.ends_at, false, e.notes);
    for (const t of db.prepare("SELECT id, title, due_on FROM tasks WHERE workspace_id = ? AND due_on IS NOT NULL AND status != 'done'").all(w.id) as any[]) add(`task-${t.id}`, `Due: ${t.title}`, t.due_on, null, true);
    for (const m of db.prepare('SELECT id, title, due_on FROM milestones WHERE workspace_id = ? AND due_on IS NOT NULL').all(w.id) as any[]) add(`milestone-${m.id}`, `Milestone: ${m.title}`, m.due_on, null, true);
    for (const n of db.prepare('SELECT id, name, next_step, next_on FROM investors WHERE workspace_id = ? AND next_on IS NOT NULL').all(w.id) as any[]) add(`investor-${n.id}`, `${n.name}: ${n.next_step ?? 'follow up'}`, n.next_on, null, true);
    for (const x of db.prepare('SELECT id, title, ends_on FROM experiments WHERE workspace_id = ? AND ends_on IS NOT NULL').all(w.id) as any[]) add(`experiment-${x.id}`, `Experiment ends: ${x.title}`, x.ends_on, null, true);
    lines.push('END:VCALENDAR');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(lines.map(fold).join('\r\n') + '\r\n');
  });

  return r;
}
