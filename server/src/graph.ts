import type { DB } from './db';
import { resolve, type Resolved } from './registry';

export type Edge = { a: string; b: string; label: string | null; source: 'link' | 'field' | 'built'; id?: number };

const BUILT: [string, string, string, string][] = [
  ['task', 'tasks', 'milestone_id', 'milestone'],
  ['interview', 'interviews', 'contact_id', 'contact'],
  ['experiment', 'experiments', 'hypothesis_id', 'hypothesis'],
  ['doc', 'docs', 'parent_id', 'doc'],
];
const LABEL: Record<string, string> = { milestone_id: 'Milestone', contact_id: 'Person', hypothesis_id: 'Tests', parent_id: 'Inside' };
const REF = /^([a-z]+):(\d+)$/;

const linkFields = (fields: string) => (JSON.parse(fields) as { key: string; name: string; type: string }[]).filter((f) => f.type === 'link');

export function edges(db: DB, ws: number, max = 5000): Edge[] {
  const out: Edge[] = [];
  for (const l of db.prepare('SELECT id, a, b, label FROM links WHERE workspace_id = ? ORDER BY id DESC LIMIT ?').all(ws, max) as any[]) out.push({ a: l.a, b: l.b, label: l.label, source: 'link', id: l.id });
  for (const [kind, table, col, target] of BUILT)
    for (const r of db.prepare(`SELECT id, ${col} AS t FROM ${table} WHERE workspace_id = ? AND ${col} IS NOT NULL LIMIT ?`).all(ws, max) as any[])
      out.push({ a: `${kind}:${r.id}`, b: `${target}:${r.t}`, label: LABEL[col], source: 'built' });
  for (const e of db.prepare('SELECT e.interview_id, e.hypothesis_id, e.verdict FROM evidence e JOIN interviews i ON i.id = e.interview_id WHERE i.workspace_id = ? LIMIT ?').all(ws, max) as any[])
    out.push({ a: `interview:${e.interview_id}`, b: `hypothesis:${e.hypothesis_id}`, label: e.verdict === 'supports' ? 'Supports' : 'Refutes', source: 'built' });
  const types = db.prepare('SELECT id, fields FROM app_types WHERE workspace_id = ?').all(ws) as { id: number; fields: string }[];
  for (const t of types) {
    const lf = linkFields(t.fields);
    if (!lf.length) continue;
    for (const r of db.prepare('SELECT id, data FROM app_records WHERE type_id = ? LIMIT ?').all(t.id, max) as { id: number; data: string }[]) {
      const d = JSON.parse(r.data);
      for (const f of lf) for (const ref of Array.isArray(d[f.key]) ? d[f.key] : []) if (typeof ref === 'string' && REF.test(ref)) out.push({ a: `record:${r.id}`, b: ref, label: f.name, source: 'field' });
    }
  }
  return out.slice(0, max);
}

export function neighbours(db: DB, ws: number, ref: string) {
  const m = REF.exec(ref);
  if (!m) return [];
  const [, kind, raw] = m;
  const id = Number(raw);
  const found: (Edge & { other: string; out: boolean })[] = [];
  const add = (e: Edge) => {
    if (e.a === ref) found.push({ ...e, other: e.b, out: true });
    else if (e.b === ref) found.push({ ...e, other: e.a, out: false });
  };
  for (const l of db.prepare('SELECT id, a, b, label FROM links WHERE workspace_id = ? AND (a = ? OR b = ?)').all(ws, ref, ref) as any[]) add({ a: l.a, b: l.b, label: l.label, source: 'link', id: l.id });
  for (const [k, table, col, target] of BUILT) {
    if (k === kind) {
      const r = db.prepare(`SELECT ${col} AS t FROM ${table} WHERE id = ? AND workspace_id = ?`).get(id, ws) as { t: number | null } | undefined;
      if (r?.t) add({ a: ref, b: `${target}:${r.t}`, label: LABEL[col], source: 'built' });
    }
    if (target === kind)
      for (const r of db.prepare(`SELECT id FROM ${table} WHERE workspace_id = ? AND ${col} = ? LIMIT 200`).all(ws, id) as { id: number }[]) add({ a: `${k}:${r.id}`, b: ref, label: LABEL[col], source: 'built' });
  }
  if (kind === 'interview' || kind === 'hypothesis')
    for (const e of db.prepare(`SELECT e.interview_id, e.hypothesis_id, e.verdict FROM evidence e JOIN interviews i ON i.id = e.interview_id WHERE i.workspace_id = ? AND e.${kind}_id = ?`).all(ws, id) as any[])
      add({ a: `interview:${e.interview_id}`, b: `hypothesis:${e.hypothesis_id}`, label: e.verdict === 'supports' ? 'Supports' : 'Refutes', source: 'built' });
  if (kind === 'record') {
    const r = db.prepare('SELECT r.data, t.fields FROM app_records r JOIN app_types t ON t.id = r.type_id WHERE r.id = ? AND r.workspace_id = ?').get(id, ws) as { data: string; fields: string } | undefined;
    if (r) {
      const d = JSON.parse(r.data);
      for (const f of linkFields(r.fields)) for (const x of Array.isArray(d[f.key]) ? d[f.key] : []) add({ a: ref, b: String(x), label: f.name, source: 'field' });
    }
  }
  const pattern = `%"${ref}"%`;
  for (const r of db
    .prepare('SELECT r.id, r.data, t.fields FROM app_records r JOIN app_types t ON t.id = r.type_id WHERE r.workspace_id = ? AND r.data LIKE ? LIMIT 200')
    .all(ws, pattern) as { id: number; data: string; fields: string }[]) {
    const d = JSON.parse(r.data);
    for (const f of linkFields(r.fields)) if (Array.isArray(d[f.key]) && d[f.key].includes(ref)) add({ a: `record:${r.id}`, b: ref, label: f.name, source: 'field' });
  }
  const seen = new Set<string>();
  return found.filter((e) => {
    const k = `${e.source}|${e.other}|${e.label}|${e.out}`;
    if (seen.has(k) || e.other === ref) return false;
    seen.add(k);
    return true;
  });
}

export function resolveMany(db: DB, ws: number, refs: Iterable<string>) {
  const map = new Map<string, Resolved>();
  for (const r of refs) {
    if (map.has(r)) continue;
    const x = resolve(db, ws, r);
    if (x) map.set(r, x);
  }
  return map;
}
