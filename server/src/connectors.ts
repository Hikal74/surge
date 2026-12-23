import type { DB } from './db';
import { record, type Actor } from './access';
import { bus } from './bus';
import type { Box } from './secrets';
import { Offline, type Fetcher } from './outbound';
import { provider, type Synced, type Table } from './providers';
import { localSession, remoteSession, resultFrom, splitArgs, toolsFrom, type LocalTools, type ToolDef, type ToolResult } from './tools';
import { analystAnswer, askClaude, askOpenAI, higgsfieldImage, previewImage, type Bundle } from './ai';

export type Conn = {
  id: number;
  workspace_id: number;
  provider: string;
  name: string;
  secret: Uint8Array | null;
  hint: string | null;
  config: string;
  demo: number;
  every: 'off' | 'hour' | 'day';
  state: string;
  status: string;
  last_sync_at: string | null;
  last_error: string | null;
  created_by: number | null;
  created_at: string;
};

export const publicConn = (c: Conn) => {
  const p = provider(c.provider);
  return {
    id: c.id,
    provider: c.provider,
    kind: p?.kind ?? 'data',
    name: c.name,
    hint: c.hint,
    config: c.provider === 'mcp' ? (({ url, ...rest }: Record<string, string>) => ({ ...rest, host: url ? new URL(url).hostname : null }))(JSON.parse(c.config)) : JSON.parse(c.config),
    actions: (JSON.parse(c.state) as { tools?: number }).tools ?? null,
    demo: !!c.demo,
    every: c.every,
    status: c.status,
    last_sync_at: c.last_sync_at,
    last_error: c.last_error,
    created_at: c.created_at,
    app_id: (JSON.parse(c.state) as { app_id?: number }).app_id ?? null,
  };
};

export function hub(db: DB, opts: { fetch: Fetcher; box: Box; wait?: (ms: number) => Promise<void>; local?: LocalTools }) {
  const running = new Set<number>();
  const get = (id: number) => db.prepare('SELECT * FROM connections WHERE id = ?').get(id) as Conn | undefined;
  const secretOf = (c: Conn) => (c.secret ? opts.box.open(c.workspace_id, c.secret) : '');

  const ensureTable = (c: Conn, t: Table, state: Record<string, any>) => {
    const ws = c.workspace_id;
    let typeId = state.type_id as number | undefined;
    const type = typeId ? (db.prepare('SELECT t.id, t.fields FROM app_types t WHERE t.id = ? AND t.workspace_id = ?').get(typeId, ws) as { id: number; fields: string } | undefined) : undefined;
    if (!type) {
      let name = t.app;
      for (let i = 2; db.prepare('SELECT 1 FROM apps WHERE workspace_id = ? AND name = ?').get(ws, name); i++) name = `${t.app} ${i}`;
      const pos = (db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM apps WHERE workspace_id = ?').get(ws) as { p: number }).p;
      const appId = Number(
        db.prepare("INSERT INTO apps (workspace_id, name, icon, color, description, source, position, created_by) VALUES (?, ?, ?, ?, ?, 'mod', ?, ?)").run(ws, name, t.icon, t.color, `Kept up to date by the ${c.name} connection`, pos, c.created_by)
          .lastInsertRowid,
      );
      const fields = t.fields.map((f) => ({ ...f, required: false }));
      typeId = Number(
        db.prepare('INSERT INTO app_types (workspace_id, app_id, name, fields, title_field, views) VALUES (?, ?, ?, ?, ?, ?)').run(ws, appId, t.type, JSON.stringify(fields), t.title, JSON.stringify([{ kind: 'table' }])).lastInsertRowid,
      );
      state.app_id = appId;
      state.type_id = typeId;
      db.prepare('DELETE FROM connection_items WHERE connection_id = ?').run(c.id);
      return { typeId, keys: new Set(fields.map((f) => f.key)) };
    }
    const fields = JSON.parse(type.fields) as { key: string }[];
    const have = new Set(fields.map((f) => f.key));
    const extra = t.fields.filter((f) => !have.has(f.key)).slice(0, Math.max(0, 40 - fields.length));
    if (extra.length) db.prepare("UPDATE app_types SET fields = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify([...fields, ...extra.map((f) => ({ ...f, required: false }))]), type.id);
    for (const f of extra) have.add(f.key);
    return { typeId: type.id, keys: have };
  };

  const write = (c: Conn, out: Synced, actor: Actor) => {
    const ws = c.workspace_id;
    const state = { ...JSON.parse(c.state), ...(out.state ?? {}) };
    const touched: { id: number; name: string }[] = [];
    const created: { id: number; title: string }[] = [];
    db.transaction(() => {
      for (const m of out.metrics.slice(0, 12)) {
        if (!m.points.length) continue;
        const row = db
          .prepare("INSERT INTO metrics (workspace_id, name, unit) VALUES (?, ?, ?) ON CONFLICT (workspace_id, name) DO UPDATE SET updated_at = datetime('now') RETURNING id")
          .get(ws, m.name.slice(0, 80), m.unit) as { id: number };
        const put = db.prepare('INSERT INTO metric_points (metric_id, on_date, value) VALUES (?, ?, ?) ON CONFLICT (metric_id, on_date) DO UPDATE SET value = excluded.value');
        for (const p of m.points.slice(-400)) if (Number.isFinite(p.value) && /^\d{4}-\d{2}-\d{2}$/.test(p.on)) put.run(row.id, p.on, p.value);
        touched.push({ id: row.id, name: m.name });
      }
      if (out.table?.rows.length) {
        const { typeId, keys } = ensureTable(c, out.table, state);
        const find = db.prepare('SELECT record_id FROM connection_items WHERE connection_id = ? AND ext = ?');
        const upd = db.prepare("UPDATE app_records SET data = ?, updated_at = datetime('now') WHERE id = ? AND type_id = ?");
        const add = db.prepare('INSERT INTO app_records (workspace_id, type_id, data, position, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id');
        const link = db.prepare('INSERT OR REPLACE INTO connection_items (connection_id, ext, record_id) VALUES (?, ?, ?)');
        let pos = (db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM app_records WHERE type_id = ?').get(typeId) as { p: number }).p;
        for (const r of out.table.rows.slice(0, 500)) {
          const data = Object.fromEntries(Object.entries(r.data).filter(([k, v]) => keys.has(k) && v !== null && v !== ''));
          const ext = r.ext.slice(0, 200);
          const had = find.get(c.id, ext) as { record_id: number } | undefined;
          if (had && upd.run(JSON.stringify(data), had.record_id, typeId).changes) continue;
          const id = (add.get(ws, typeId, JSON.stringify(data), ++pos, c.created_by) as { id: number }).id;
          link.run(c.id, ext, id);
          created.push({ id, title: String(data[out.table.title] ?? `${out.table.type} #${id}`).slice(0, 120) });
        }
      }
      state.metric_ids = [...new Set([...((state.metric_ids as number[]) ?? []), ...touched.map((m) => m.id)])].slice(0, 12);
      db.prepare("UPDATE connections SET state = ?, status = 'ok', last_error = NULL, last_sync_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(state), c.id);
    })();
    for (const r of created.slice(0, 30)) record(db, actor, 'record', r.id, 'create', `${c.name} added “${r.title}”`);
    for (const m of touched) bus.emit(db, { id: 0, ws, user: actor.user, entity: 'metric', entityId: m.id, action: 'push', summary: '', source: 'key', at: new Date().toISOString(), depth: actor.depth });
    record(db, actor, 'connection', c.id, 'sync', `Synced ${c.name}: ${out.note}${created.length ? `, ${created.length} new` : ''}`);
    return { note: out.note, metrics: touched.length, created: created.length };
  };

  const sync = async (id: number, actor: Actor) => {
    const c = get(id);
    if (!c) throw new Error('That connection is gone');
    const p = provider(c.provider);
    if (!p || p.kind === 'ai' || p.kind === 'image') throw new Error('This connection has nothing to sync');
    if (running.has(id)) throw new Error('It is already syncing');
    running.add(id);
    try {
      const config = JSON.parse(c.config) as Record<string, string>;
      const out = c.demo ? p.demo!(c.id, config) : await p.sync!({ fetch: opts.fetch, secret: secretOf(c), config, state: JSON.parse(c.state) });
      return write(get(id) ?? c, out, actor);
    } catch (e) {
      if (e instanceof Offline) throw e;
      const msg = (e as Error).message.slice(0, 300) || 'Something went wrong';
      db.prepare("UPDATE connections SET status = 'failed', last_error = ?, last_sync_at = datetime('now') WHERE id = ?").run(msg, id);
      throw new Error(msg);
    } finally {
      running.delete(id);
    }
  };

  const ask = async (ws: number, connId: number | null, question: string, b: Bundle) => {
    if (connId == null) return { by: 'Surge analysis', text: analystAnswer(question, b) };
    const c = db.prepare('SELECT * FROM connections WHERE id = ? AND workspace_id = ?').get(connId, ws) as Conn | undefined;
    if (!c || !['claude', 'chatgpt'].includes(c.provider)) throw new Error('That assistant is not connected');
    if (c.demo) return { by: `${c.name} (sample)`, text: analystAnswer(question, b) };
    const model = (JSON.parse(c.config) as { model?: string }).model ?? (c.provider === 'claude' ? 'claude-opus-5-5' : 'gpt-5-mini');
    const text = c.provider === 'claude' ? await askClaude(opts.fetch, secretOf(c), model, question, b) : await askOpenAI(opts.fetch, secretOf(c), model, question, b);
    return { by: c.name, text: text.slice(0, 20_000) };
  };

  const image = async (ws: number, connId: number | null, prompt: string, user: number) => {
    let out: { mime: string; data: Buffer } = previewImage(prompt);
    let by = 'Preview';
    if (connId != null) {
      const c = db.prepare("SELECT * FROM connections WHERE id = ? AND workspace_id = ? AND provider = 'higgsfield'").get(connId, ws) as Conn | undefined;
      if (!c) throw new Error('Higgsfield is not connected');
      if (!c.demo) {
        out = await higgsfieldImage(opts.fetch, secretOf(c), (JSON.parse(c.config) as { model?: string }).model ?? 'higgsfield-ai/soul/v2/standard', prompt, opts.wait);
        by = c.name;
      }
    }
    const id = Number(db.prepare('INSERT INTO media (workspace_id, mime, data, prompt, created_by) VALUES (?, ?, ?, ?, ?)').run(ws, out.mime, out.data, prompt.slice(0, 1000), user).lastInsertRowid);
    return { id, by };
  };

  const message = async (ws: number, connId: number, text: string) => {
    const c = db.prepare("SELECT * FROM connections WHERE id = ? AND workspace_id = ? AND provider = 'telegram'").get(connId, ws) as Conn | undefined;
    if (!c) throw new Error('Telegram is not connected');
    if (c.demo) return 'Sample connection: the message was not sent anywhere';
    const chat = (JSON.parse(c.config) as { chat?: string }).chat || (JSON.parse(c.state) as { chat?: string }).chat;
    if (!chat) throw new Error('Write to your bot once in Telegram, sync, then try again');
    const r = await opts.fetch(`https://api.telegram.org/bot${secretOf(c)}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: text.slice(0, 4000) }),
      max: 100_000,
    });
    if (r.status >= 400) throw new Error(r.status === 401 || r.status === 404 ? 'Telegram did not accept the token' : `Telegram answered ${r.status}`);
    return 'Sent';
  };

  const toolConn = (ws: number, connId: number) => {
    const c = db.prepare("SELECT * FROM connections WHERE id = ? AND workspace_id = ? AND provider IN ('mcp', 'mcp_local', 'shortcuts')").get(connId, ws) as Conn | undefined;
    if (!c) throw new Error('That app is not connected');
    const p = provider(c.provider)!;
    if (p.local === 'spawn' && !opts.local?.spawn) throw new Error('Programs on this computer only run in the desktop app');
    if (p.local === 'shortcuts' && !opts.local?.shortcuts) throw new Error('Shortcuts only work in the Mac app');
    return c;
  };
  const session = async <T>(c: Conn, use: (rpc: (method: string, params?: object) => Promise<any>) => Promise<T>): Promise<T> => {
    const cfg = JSON.parse(c.config) as Record<string, string>;
    if (c.provider === 'mcp') return use(await remoteSession(opts.fetch, cfg.url, secretOf(c)));
    return localSession(cfg.command, splitArgs(cfg.args ?? ''), cfg.envname && c.secret ? { [cfg.envname]: secretOf(c) } : {}, use);
  };
  const markTools = (c: Conn, list: ToolDef[] | null, err: string | null) => {
    const state = JSON.parse(c.state) as Record<string, unknown>;
    if (list) state.tools = list.length;
    db.prepare("UPDATE connections SET state = ?, status = ?, last_error = ?, last_sync_at = CASE WHEN ? THEN datetime('now') ELSE last_sync_at END, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(state), err ? 'failed' : 'ok', err, err ? 0 : 1, c.id);
  };
  const SHORTCUT_INPUT: ToolDef['input'] = { input: { type: 'string', description: 'Text passed to the shortcut', required: false, options: null } };
  const tools = async (ws: number, connId: number): Promise<ToolDef[]> => {
    const c = toolConn(ws, connId);
    try {
      const list: ToolDef[] =
        c.provider === 'shortcuts'
          ? (await opts.local!.shortcuts!.list()).map((name) => ({ name, title: null, description: 'Runs this shortcut', input: SHORTCUT_INPUT }))
          : await session(c, async (rpc) => {
              const out: ToolDef[] = [];
              let cursor: string | undefined;
              for (let i = 0; i < 5; i++) {
                const r = await rpc('tools/list', cursor ? { cursor } : undefined);
                out.push(...toolsFrom(r?.tools));
                cursor = typeof r?.nextCursor === 'string' && r.nextCursor.length < 500 ? r.nextCursor : undefined;
                if (!cursor || out.length >= 200) break;
              }
              return out.slice(0, 200);
            });
      markTools(c, list, null);
      return list;
    } catch (e) {
      markTools(c, null, (e as Error).message.slice(0, 300) || 'Something went wrong');
      throw e;
    }
  };
  const call = async (ws: number, connId: number, name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const c = toolConn(ws, connId);
    if (c.provider === 'shortcuts') {
      const names = await opts.local!.shortcuts!.list();
      if (!names.includes(name)) throw new Error('That shortcut is not on this Mac');
      return resultFrom({ content: [{ type: 'text', text: await opts.local!.shortcuts!.run(name, typeof args.input === 'string' ? args.input : '') }] });
    }
    return session(c, async (rpc) => resultFrom(await rpc('tools/call', { name, arguments: args })));
  };

  const due = db.prepare(
    "SELECT id, workspace_id, created_by FROM connections WHERE every != 'off' AND (status != 'failed' OR last_sync_at < datetime('now', '-6 hours')) AND (last_sync_at IS NULL OR (every = 'hour' AND last_sync_at < datetime('now', '-1 hour')) OR (every = 'day' AND last_sync_at < datetime('now', '-1 day'))) LIMIT 20",
  );
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    let rows: { id: number; workspace_id: number; created_by: number | null }[];
    try {
      rows = due.all() as typeof rows;
    } catch {
      return;
    }
    for (const r of rows) {
      const e = await sync(r.id, { ws: r.workspace_id, user: r.created_by, source: 'connector' }).then(
        () => null,
        (x) => x,
      );
      if (e instanceof Offline) return;
    }
  };
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();

  return { sync, ask, image, message, tools, call, local: opts.local ?? null, tick, secretOf, get, box: opts.box, stop: () => ((stopped = true), clearInterval(timer)) };
}

export type Hub = ReturnType<typeof hub>;
