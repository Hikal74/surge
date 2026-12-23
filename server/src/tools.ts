import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Fetcher } from './outbound';

export type ToolDef = { name: string; title: string | null; description: string | null; input: Record<string, ToolField> };
export type ToolField = { type: 'string' | 'number' | 'boolean' | 'json'; description: string | null; required: boolean; options: string[] | null };
export type ToolResult = { text: string; data: unknown; table: { columns: string[]; rows: (string | number | null)[][] } | null; isError: boolean };
export type Shortcuts = { list: () => Promise<string[]>; run: (name: string, input: string) => Promise<string> };
export type LocalTools = { spawn: boolean; shortcuts: Shortcuts | null };

const PROTOCOL = '2025-06-18';
const MAX_OUT = 2_000_000;
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.slice(0, n) : null);

export const toolsFrom = (raw: unknown): ToolDef[] => {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).flatMap((t: any) => {
    const name = clip(t?.name, 128);
    if (!name || !/^[\w.\-/ ]{1,128}$/.test(name)) return [];
    const props = t?.inputSchema?.properties && typeof t.inputSchema.properties === 'object' ? t.inputSchema.properties : {};
    const req: string[] = Array.isArray(t?.inputSchema?.required) ? t.inputSchema.required.filter((x: unknown) => typeof x === 'string') : [];
    const input: Record<string, ToolField> = {};
    for (const [k, v] of Object.entries(props).slice(0, 40) as [string, any][]) {
      if (!/^[\w.-]{1,64}$/.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const ty = v?.type;
      const options = Array.isArray(v?.enum) ? v.enum.filter((x: unknown) => typeof x === 'string').slice(0, 50).map((x: string) => x.slice(0, 100)) : null;
      input[k] = { type: ty === 'string' ? 'string' : ty === 'number' || ty === 'integer' ? 'number' : ty === 'boolean' ? 'boolean' : 'json', description: clip(v?.description, 300), required: req.includes(k), options: options?.length ? options : null };
    }
    return [{ name, title: clip(t?.title ?? t?.annotations?.title, 120), description: clip(t?.description, 600), input }];
  });
};

const tableOf = (v: unknown): ToolResult['table'] => {
  let rows: unknown = v;
  if (v && typeof v === 'object' && !Array.isArray(v)) rows = Object.values(v).find((x) => Array.isArray(x) && x.length && typeof x[0] === 'object');
  if (!Array.isArray(rows) || !rows.length || typeof rows[0] !== 'object' || rows[0] === null) return null;
  const columns = [...new Set(rows.slice(0, 50).flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : [])))].filter((k) => k !== '__proto__').slice(0, 20);
  const cell = (x: unknown) => (x == null ? null : typeof x === 'number' ? x : typeof x === 'string' ? x.slice(0, 500) : JSON.stringify(x).slice(0, 500));
  return { columns, rows: rows.slice(0, 300).map((r: any) => columns.map((c) => cell(Object.prototype.hasOwnProperty.call(r, c) ? r[c] : null))) };
};

export const resultFrom = (raw: any): ToolResult => {
  const parts = Array.isArray(raw?.content) ? raw.content : [];
  const text = parts
    .map((p: any) => (p?.type === 'text' && typeof p.text === 'string' ? p.text : p?.type === 'resource' && typeof p.resource?.text === 'string' ? p.resource.text : p?.type === 'image' ? '[image]' : ''))
    .filter(Boolean)
    .join('\n')
    .slice(0, 20_000);
  let data: unknown = raw?.structuredContent ?? null;
  if (data == null && text.trim().startsWith('[') || data == null && text.trim().startsWith('{')) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  const json = data == null ? '' : JSON.stringify(data);
  return { text: text || json.slice(0, 20_000), data: json.length <= 200_000 ? data : null, table: tableOf(data), isError: raw?.isError === true };
};

type Rpc = (method: string, params?: object) => Promise<any>;

const readSse = (body: string, id: number) => {
  for (const block of body.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      const m = JSON.parse(data);
      if (m && m.id === id) return m;
    } catch {}
  }
  return null;
};

export async function remoteSession(fetch: Fetcher, url: string, token: string): Promise<Rpc> {
  let session: string | null = null;
  let next = 1;
  const post = async (msg: object, expectId: number | null) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL };
    if (token) headers.authorization = `Bearer ${token}`;
    if (session) headers['mcp-session-id'] = session;
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(msg), max: MAX_OUT, timeout: 30_000, redirects: 0 });
    if (r.status === 401 || r.status === 403) throw new Error('The server did not accept the key');
    if (r.status >= 400) throw new Error(`The server answered ${r.status}`);
    const sid = r.headers['mcp-session-id'];
    if (sid && /^[\x21-\x7e]{1,200}$/.test(sid)) session = sid;
    if (expectId == null) return null;
    const body = r.body.toString('utf8');
    const m = (r.headers['content-type'] ?? '').includes('text/event-stream') ? readSse(body, expectId) : JSON.parse(body);
    if (!m || m.id !== expectId) throw new Error('The server sent an answer Surge could not read');
    if (m.error) throw new Error(`The server said: ${String(m.error.message ?? 'error').slice(0, 200)}`);
    return m.result;
  };
  await post({ jsonrpc: '2.0', id: next, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'surge', version: '1.0.0' } } }, next++);
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, null);
  return async (method, params) => {
    const id = next++;
    return post({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }, id);
  };
}

export async function localSession(command: string, args: string[], env: Record<string, string>, use: (rpc: Rpc) => Promise<any>) {
  const child = spawn(command, args, { shell: false, stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: process.env.PATH ?? '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin', HOME: os.homedir(), ...env }, windowsHide: true });
  let buf = '';
  let size = 0;
  const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  let failed: Error | null = null;
  const fail = (e: Error) => {
    failed = failed ?? e;
    for (const w of waiting.values()) w.no(failed);
    waiting.clear();
  };
  child.on('error', (e) => fail(new Error(`Could not start the program: ${(e as NodeJS.ErrnoException).code ?? e.message}`)));
  child.on('exit', () => fail(new Error('The program stopped')));
  child.stdout.on('data', (d: Buffer) => {
    size += d.length;
    if (size > MAX_OUT * 4) {
      child.kill('SIGKILL');
      return fail(new Error('The program sent too much'));
    }
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const m = JSON.parse(line);
        const w = typeof m?.id === 'number' ? waiting.get(m.id) : undefined;
        if (!w) continue;
        waiting.delete(m.id);
        if (m.error) w.no(new Error(`The program said: ${String(m.error.message ?? 'error').slice(0, 200)}`));
        else w.ok(m.result);
      } catch {}
    }
  });
  let next = 1;
  const send = (msg: object) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  const rpc: Rpc = (method, params) =>
    new Promise((ok, no) => {
      if (failed) return no(failed);
      const id = next++;
      const t = setTimeout(() => (waiting.delete(id), no(new Error('The program took too long to answer'))), 60_000);
      waiting.set(id, { ok: (v) => (clearTimeout(t), ok(v)), no: (e) => (clearTimeout(t), no(e)) });
      send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
    });
  try {
    await rpc('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'surge', version: '1.0.0' } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return await use(rpc);
  } finally {
    child.stdin.end();
    child.kill();
  }
}

export const splitArgs = (s: string) => s.split(/\s+/).filter(Boolean);

export const macShortcuts: Shortcuts = {
  list: () =>
    new Promise((ok, no) =>
      execFile('/usr/bin/shortcuts', ['list'], { timeout: 20_000, maxBuffer: 1_000_000 }, (e, out) =>
        e
          ? no(new Error('Could not read your Shortcuts'))
          : ok(
              out
                .split('\n')
                .map((l) => l.trim())
                .filter((l) => l && l.length <= 128)
                .slice(0, 300),
            ),
      ),
    ),
  run: async (name, input) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'surge-sc-'));
    try {
      const inp = path.join(dir, 'in.txt');
      const out = path.join(dir, 'out.txt');
      await writeFile(inp, input.slice(0, 100_000), { mode: 0o600 });
      await new Promise<void>((ok, no) =>
        execFile('/usr/bin/shortcuts', ['run', name, '-i', inp, '-o', out, '--output-type', 'public.plain-text'], { timeout: 120_000, maxBuffer: 1_000_000 }, (e) => (e ? no(new Error('The shortcut did not finish')) : ok())),
      );
      return (await readFile(out, 'utf8').catch(() => '')).slice(0, 20_000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};
