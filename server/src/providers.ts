import type { Fetcher } from './outbound';
import { parseCsv } from './csv';

export type Point = { on: string; value: number };
export type FieldDef = { key: string; name: string; type: 'text' | 'long' | 'number' | 'money' | 'date' | 'url' | 'select'; options?: { value: string; color: string }[] };
export type Table = { app: string; icon: string; color: string; type: string; title: string; fields: FieldDef[]; rows: { ext: string; data: Record<string, string | number | null> }[] };
export type Synced = { metrics: { name: string; unit: 'count' | 'currency' | 'percent'; points: Point[] }[]; table?: Table; state?: Record<string, unknown>; note: string };
export type SyncCtx = { fetch: Fetcher; secret: string; config: Record<string, string>; state: Record<string, any> };
export type Setting = { key: string; label: string; placeholder?: string; required?: boolean; pattern?: RegExp; help?: string; default?: string; options?: string[] };

export type Provider = {
  key: string;
  name: string;
  blurb: string;
  icon: string;
  color: string;
  kind: 'data' | 'ai' | 'image' | 'message' | 'tool';
  local?: 'spawn' | 'shortcuts';
  secret?: { label: string; placeholder: string; pattern: RegExp; help: string; optional?: boolean };
  settings: Setting[];
  demo?: (id: number, config: Record<string, string>) => Synced;
  sync?: (c: SyncCtx) => Promise<Synced>;
};

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const today = () => iso(Date.now());
const daysBack = (n: number) => Array.from({ length: n }, (_, i) => iso(Date.now() - (n - 1 - i) * DAY));

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100_000) / 100_000;
  };
}

const dayIndex = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY);
export const buzz = (d: string) => {
  const i = dayIndex(d);
  return 1 + 0.45 * Math.sin(i / 4.3) + 0.25 * Math.sin(i / 1.7 + 1) + ((i % 60) / 60) * 0.6;
};
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

const perDay = (pairs: [string, number][], days = 90) => {
  const m = new Map<string, number>();
  const from = iso(Date.now() - days * DAY);
  for (const [d, v] of pairs) if (d >= from) m.set(d, (m.get(d) ?? 0) + v);
  return [...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([on, value]) => ({ on, value: Math.round(value * 100) / 100 }));
};

async function json(c: SyncCtx, url: string, headers: Record<string, string>, what: string) {
  const r = await c.fetch(url, { headers: { accept: 'application/json', ...headers }, max: 4_000_000, timeout: 20_000 });
  if (r.status === 401 || r.status === 403) throw new Error(`${what} did not accept the key`);
  if (r.status === 404) throw new Error(`${what} could not find that`);
  if (r.status === 429) throw new Error(`${what} asked us to slow down. Try again in a minute`);
  if (r.status >= 400) throw new Error(`${what} answered ${r.status}`);
  try {
    return JSON.parse(r.body.toString('utf8'));
  } catch {
    throw new Error(`${what} sent something that is not JSON`);
  }
}

const clip = (v: unknown, n = 500) => (v == null ? null : String(v).slice(0, n));
const slug = (s: string, used: Set<string>) => {
  let k = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  if (!/^[a-z]/.test(k)) k = `f_${k}`.slice(0, 28);
  let out = k || 'field';
  for (let i = 2; used.has(out); i++) out = `${k}_${i}`.slice(0, 32);
  used.add(out);
  return out;
};

function tableFrom(rows: Record<string, unknown>[], app: string, type: string, extKey?: string): { table: Table; metrics: Synced['metrics'] } {
  const cols = [...new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r)))].slice(0, 30);
  const used = new Set<string>();
  const keys = new Map(cols.map((c) => [c, slug(c, used)]));
  const numeric = cols.filter((c) => {
    const vals = rows.map((r) => r[c]).filter((v) => v !== '' && v != null);
    return vals.length > 0 && vals.every((v) => typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v).replace(/[\s,]/g, '')));
  });
  const dateCol = cols.find((c) => rows.slice(0, 20).every((r) => /^\d{4}-\d{2}-\d{2}/.test(String(r[c] ?? ''))));
  const fields: FieldDef[] = cols.map((c) => ({ key: keys.get(c)!, name: c.slice(0, 60) || 'Column', type: numeric.includes(c) ? 'number' : c === dateCol ? 'date' : 'text' }));
  const num = (v: unknown) => (v === '' || v == null ? null : Number(String(v).replace(/[\s,]/g, '')));
  const data = rows.slice(0, 500).map((r, i) => ({
    ext: String(extKey && r[extKey] != null ? r[extKey] : i),
    data: Object.fromEntries(cols.map((c) => [keys.get(c)!, numeric.includes(c) ? num(r[c]) : c === dateCol ? String(r[c]).slice(0, 10) : clip(r[c])])),
  }));
  const metrics = dateCol
    ? numeric.slice(0, 6).map((c) => ({ name: `${app} · ${c}`.slice(0, 80), unit: 'count' as const, points: perDay(rows.map((r) => [String(r[dateCol]).slice(0, 10), num(r[c]) ?? 0]), 400) }))
    : [];
  return { table: { app, icon: 'table', color: 'green', type, title: fields[0]?.key ?? 'field', fields, rows: data }, metrics };
}

const stripe: Provider = {
  key: 'stripe',
  name: 'Stripe',
  blurb: 'Payments, revenue and new customers, day by day.',
  icon: 'credit-card',
  color: 'sky',
  kind: 'data',
  secret: { label: 'Restricted key', placeholder: 'rk_live_…', pattern: /^(rk|sk)_(live|test)_[A-Za-z0-9]{10,200}$/, help: 'In Stripe go to Developers → API keys → Create restricted key, and give it read access to Balance, Charges and Customers only.' },
  settings: [],
  demo: (id) => {
    const r = rng(id * 7919);
    const days = daysBack(60);
    const revenue = days.map((on) => ({ on, value: Math.round((buzz(iso(Date.parse(on) - 2 * DAY)) * 52_000 + r() * 9_000) * (weekday(on) === 0 ? 0.6 : 1)) }));
    const customers = days.map((on) => ({ on, value: Math.round(buzz(iso(Date.parse(on) - 2 * DAY)) * 4 + r() * 2) }));
    const names = ['Office lunch box', 'Bakery bag x10', 'Weekly bread plan', 'Catering for 30', 'Croissant set', 'Bakery bag x5'];
    const rows = days.slice(-25).flatMap((on, i) =>
      Array.from({ length: 1 + (i % 3) }, (_, j) => ({
        ext: `demo_${id}_${on}_${j}`,
        data: { description: names[(i + j) % names.length], amount: Math.round(4_000 + r() * 30_000), currency: 'KZT', paid_on: on, status: r() > 0.07 ? 'Paid' : 'Refunded' },
      })),
    );
    return {
      metrics: [
        { name: 'Stripe · Revenue', unit: 'currency', points: revenue },
        { name: 'Stripe · New customers', unit: 'count', points: customers },
      ],
      table: paymentsTable(rows),
      note: `${rows.length} payments and 60 days of revenue`,
    };
  },
  sync: async (c) => {
    const auth = { authorization: `Bearer ${c.secret}` };
    const since = Math.floor((Date.now() - 90 * DAY) / 1000);
    const txs: any[] = [];
    let after = '';
    for (let page = 0; page < 10; page++) {
      const j = await json(c, `https://api.stripe.com/v1/balance_transactions?limit=100&created[gte]=${since}${after ? `&starting_after=${after}` : ''}`, auth, 'Stripe');
      txs.push(...(j.data ?? []));
      if (!j.has_more || !j.data?.length) break;
      after = j.data.at(-1).id;
    }
    const custs: any[] = [];
    after = '';
    for (let page = 0; page < 5; page++) {
      const j = await json(c, `https://api.stripe.com/v1/customers?limit=100&created[gte]=${since}${after ? `&starting_after=${after}` : ''}`, auth, 'Stripe');
      custs.push(...(j.data ?? []));
      if (!j.has_more || !j.data?.length) break;
      after = j.data.at(-1).id;
    }
    const pays = txs.filter((t) => ['charge', 'payment'].includes(t.type));
    const day = (s: number) => iso(s * 1000);
    const rows = pays.slice(0, 300).map((t) => ({
      ext: String(t.id),
      data: { description: clip(t.description, 200) ?? 'Payment', amount: Number(t.amount) / 100, currency: String(t.currency ?? '').toUpperCase().slice(0, 3), paid_on: day(t.created), status: t.status === 'available' || t.status === 'pending' ? 'Paid' : 'Refunded' },
    }));
    return {
      metrics: [
        { name: 'Stripe · Revenue', unit: 'currency', points: perDay(pays.map((t) => [day(t.created), Number(t.amount) / 100])) },
        { name: 'Stripe · New customers', unit: 'count', points: perDay(custs.map((x) => [day(x.created), 1])) },
      ],
      table: paymentsTable(rows),
      note: `${pays.length} payments and ${custs.length} new customers in the last 90 days`,
    };
  },
};

function paymentsTable(rows: Table['rows']): Table {
  return {
    app: 'Stripe',
    icon: 'credit-card',
    color: 'sky',
    type: 'Payments',
    title: 'description',
    fields: [
      { key: 'description', name: 'Description', type: 'text' },
      { key: 'amount', name: 'Amount', type: 'money' },
      { key: 'currency', name: 'Currency', type: 'text' },
      { key: 'paid_on', name: 'Paid on', type: 'date' },
      { key: 'status', name: 'Status', type: 'select', options: [{ value: 'Paid', color: 'green' }, { value: 'Refunded', color: 'red' }] },
    ],
    rows,
  };
}

const github: Provider = {
  key: 'github',
  name: 'GitHub',
  blurb: 'Commits, stars, issues and pull requests from a repository.',
  icon: 'code',
  color: 'navy',
  kind: 'data',
  secret: { label: 'Token (only for private repositories)', placeholder: 'github_pat_…', pattern: /^(github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{30,255})$/, help: 'Create a fine-grained token with read-only access to Contents, Issues and Pull requests. Public repositories work without one.', optional: true },
  settings: [{ key: 'repo', label: 'Repository', placeholder: 'owner/name', required: true, pattern: /^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/ }],
  demo: (id) => {
    const r = rng(id * 104_729);
    const days = daysBack(60);
    const commits = days.map((on) => ({ on, value: [0, 6].includes(weekday(on)) ? Math.round(r() * 3) : Math.round(4 + r() * 9) }));
    const stars = days.map((on, i) => ({ on, value: 40 + Math.round(i * 1.6 + r() * 3) }));
    const titles = ['Checkout fails on Safari', 'Add Kazakh translation', 'Courier map is slow', 'Order export to CSV', 'Login with phone number', 'Bakery dashboard', 'Fix rounding in totals', 'Push notifications for orders'];
    const rows = titles.map((t, i) => ({ ext: `demo_${id}_${i}`, data: { title: t, number: 40 + i, kind: i % 3 === 0 ? 'Pull request' : 'Issue', state: i < 3 ? 'Closed' : 'Open', opened_on: days[days.length - 1 - i * 4], url: null } }));
    return {
      metrics: [
        { name: 'GitHub · Commits', unit: 'count', points: commits },
        { name: 'GitHub · Stars', unit: 'count', points: stars },
      ],
      table: issuesTable('surge-demo/app', rows),
      note: '60 days of commits and 8 issues',
    };
  },
  sync: async (c) => {
    const repo = c.config.repo;
    const h: Record<string, string> = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(c.secret ? { authorization: `Bearer ${c.secret}` } : {}) };
    const base = `https://api.github.com/repos/${repo}`;
    const info = await json(c, base, h, 'GitHub');
    const since = new Date(Date.now() - 90 * DAY).toISOString();
    const commits: any[] = [];
    for (let page = 1; page <= 5; page++) {
      const j = await json(c, `${base}/commits?since=${since}&per_page=100&page=${page}`, h, 'GitHub');
      commits.push(...j);
      if (j.length < 100) break;
    }
    const issues = await json(c, `${base}/issues?state=all&per_page=100&sort=updated`, h, 'GitHub');
    const rows = (issues as any[]).slice(0, 100).map((x) => ({
      ext: String(x.id),
      data: { title: clip(x.title, 300), number: x.number, kind: x.pull_request ? 'Pull request' : 'Issue', state: x.state === 'open' ? 'Open' : 'Closed', opened_on: String(x.created_at).slice(0, 10), url: typeof x.html_url === 'string' && x.html_url.startsWith('https://github.com/') ? x.html_url : null },
    }));
    return {
      metrics: [
        { name: 'GitHub · Commits', unit: 'count', points: perDay(commits.map((x) => [String(x.commit?.author?.date ?? x.commit?.committer?.date ?? '').slice(0, 10), 1])) },
        { name: 'GitHub · Stars', unit: 'count', points: [{ on: today(), value: Number(info.stargazers_count) || 0 }] },
        { name: 'GitHub · Open issues', unit: 'count', points: [{ on: today(), value: Number(info.open_issues_count) || 0 }] },
      ],
      table: issuesTable(repo, rows),
      note: `${commits.length} commits and ${rows.length} issues from ${repo}`,
    };
  },
};

function issuesTable(repo: string, rows: Table['rows']): Table {
  return {
    app: 'GitHub',
    icon: 'code',
    color: 'navy',
    type: 'Issues',
    title: 'title',
    fields: [
      { key: 'title', name: 'Title', type: 'text' },
      { key: 'number', name: 'Number', type: 'number' },
      { key: 'kind', name: 'Kind', type: 'select', options: [{ value: 'Issue', color: 'amber' }, { value: 'Pull request', color: 'orchid' }] },
      { key: 'state', name: 'State', type: 'select', options: [{ value: 'Open', color: 'green' }, { value: 'Closed', color: 'grey' }] },
      { key: 'opened_on', name: 'Opened', type: 'date' },
      { key: 'url', name: `Link (${repo})`.slice(0, 60), type: 'url' },
    ],
    rows,
  };
}

const sheetUrl = (raw: string) => {
  const m = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(?:\/[^?#]*)?(?:[?#].*?gid=(\d{1,12}))?/.exec(raw);
  if (m) return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${m[2] ? `&gid=${m[2]}` : ''}`;
  const pub = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/e\/[A-Za-z0-9_-]{20,200}\/pub\?[\w=&-]*output=csv[\w=&-]*$/.exec(raw);
  if (pub) return raw;
  throw new Error('Use the link of a Google Sheet that anyone with the link can view');
};

const sheets: Provider = {
  key: 'sheets',
  name: 'Google Sheets',
  blurb: 'Any sheet becomes a table in Surge. Number columns with a date become metrics.',
  icon: 'table',
  color: 'green',
  kind: 'data',
  settings: [
    { key: 'url', label: 'Sheet link', placeholder: 'https://docs.google.com/spreadsheets/d/…', required: true, pattern: /^https:\/\/docs\.google\.com\/spreadsheets\/d\//, help: 'Share the sheet as “Anyone with the link can view”, then paste the link.' },
    { key: 'name', label: 'Name in Surge', placeholder: 'Orders', default: 'Sheet' },
  ],
  demo: (id, cfg) => {
    const r = rng(id * 31337);
    const rows = daysBack(45).map((on) => ({ Date: on, Orders: Math.round(buzz(iso(Date.parse(on) - 1 * DAY)) * 14 + r() * 5), 'Bags sold': Math.round(buzz(on) * 30 + r() * 8), City: r() > 0.3 ? 'Astana' : 'Almaty' }));
    const { table, metrics } = tableFrom(rows, cfg.name || 'Orders sheet', 'Rows', 'Date');
    return { metrics, table, note: `${rows.length} rows` };
  },
  sync: async (c) => {
    const r = await c.fetch(sheetUrl(c.config.url), { max: 3_000_000, timeout: 20_000, redirects: 3 });
    if (r.status >= 400) throw new Error(r.status === 401 || r.status === 403 ? 'The sheet is not shared with “Anyone with the link”' : `Google answered ${r.status}`);
    if (!/text\/csv|text\/plain|application\/octet-stream/.test(r.headers['content-type'] ?? '')) throw new Error('The sheet is not shared with “Anyone with the link”');
    const rows = parseCsv(r.body.toString('utf8')).slice(0, 2000);
    if (!rows.length) throw new Error('The sheet is empty');
    const { table, metrics } = tableFrom(rows, c.config.name || 'Sheet', 'Rows');
    return { metrics, table, note: `${rows.length} rows and ${table.fields.length} columns` };
  },
};

const telegram: Provider = {
  key: 'telegram',
  name: 'Telegram',
  blurb: 'Messages your bot receives come in. Surge can send messages through it.',
  icon: 'paper-plane',
  color: 'sky',
  kind: 'message',
  secret: { label: 'Bot token', placeholder: '123456789:AA…', pattern: /^\d{5,12}:[A-Za-z0-9_-]{30,60}$/, help: 'Talk to @BotFather in Telegram, create a bot and paste the token it gives you. Then write to your bot once so it knows your chat.' },
  settings: [{ key: 'chat', label: 'Chat to send to (optional)', placeholder: 'Filled in after the first message', pattern: /^-?\d{1,20}$/ }],
  demo: (id) => {
    const r = rng(id * 7);
    const days = daysBack(60);
    const counts = days.map((on) => ({ on, value: Math.round(buzz(on) * 18 + r() * 6) }));
    const texts = ['Do you deliver to Esil district?', 'Can I order 20 bags for Friday?', 'Loved the croissants!', 'What time do you open?', 'Is the weekly plan cancellable?', 'Price for office catering?'];
    const rows = texts.map((t, i) => ({ ext: `demo_${id}_${i}`, data: { text: t, from: ['Aigerim', 'Daniyar', 'Olga', 'Timur', 'Saule', 'Nurlan'][i], chat: 'Qalqan Foods bot', sent_on: days[days.length - 1 - i] } }));
    return { metrics: [{ name: 'Telegram · Messages', unit: 'count', points: counts }], table: messagesTable(rows), note: '60 days of messages' };
  },
  sync: async (c) => {
    const base = `https://api.telegram.org/bot${c.secret}`;
    const offset = Number(c.state.offset) || 0;
    const j = await json(c, `${base}/getUpdates?limit=100&timeout=0${offset ? `&offset=${offset}` : ''}`, {}, 'Telegram');
    if (!j.ok) throw new Error('Telegram did not accept the token');
    const ups = (j.result as any[]).filter((u) => u.message?.text);
    const rows = ups.map((u) => ({
      ext: String(u.update_id),
      data: { text: clip(u.message.text, 1000), from: clip([u.message.from?.first_name, u.message.from?.last_name].filter(Boolean).join(' '), 80), chat: clip(u.message.chat?.title ?? u.message.chat?.username ?? u.message.chat?.id, 80), sent_on: iso(u.message.date * 1000) },
    }));
    const last = (j.result as any[]).at(-1);
    const chat = ups.at(-1)?.message?.chat?.id;
    return {
      metrics: [{ name: 'Telegram · Messages', unit: 'count', points: perDay(ups.map((u) => [iso(u.message.date * 1000), 1])) }],
      table: messagesTable(rows),
      state: { offset: last ? last.update_id + 1 : offset, chat: chat != null ? String(chat) : c.state.chat },
      note: `${rows.length} new messages`,
    };
  },
};

function messagesTable(rows: Table['rows']): Table {
  return {
    app: 'Telegram',
    icon: 'paper-plane',
    color: 'sky',
    type: 'Messages',
    title: 'text',
    fields: [
      { key: 'text', name: 'Message', type: 'long' },
      { key: 'from', name: 'From', type: 'text' },
      { key: 'chat', name: 'Chat', type: 'text' },
      { key: 'sent_on', name: 'Sent', type: 'date' },
    ],
    rows,
  };
}

export const pick = (obj: unknown, path: string): unknown => {
  let cur: any = obj;
  for (const p of path.split('.').filter(Boolean)) {
    if (cur == null || typeof cur !== 'object' || ['__proto__', 'prototype', 'constructor'].includes(p) || !Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
};

const api: Provider = {
  key: 'api',
  name: 'Any web API',
  blurb: 'Read JSON from any https address: a list becomes a table, a number becomes a metric.',
  icon: 'plug',
  color: 'orchid',
  kind: 'data',
  secret: { label: 'Header value (optional)', placeholder: 'Bearer …', pattern: /^[\x20-\x7e]{1,500}$/, help: 'Sent in the header below. Leave empty for public addresses.', optional: true },
  settings: [
    { key: 'url', label: 'Address', placeholder: 'https://api.example.com/v1/orders', required: true, pattern: /^https:\/\/[^\s]{4,2000}$/ },
    { key: 'header', label: 'Header name', placeholder: 'Authorization', default: 'Authorization', pattern: /^[A-Za-z0-9-]{1,60}$/ },
    { key: 'path', label: 'Where the data is', placeholder: 'data.items', pattern: /^[A-Za-z0-9_.]{0,120}$/, help: 'Dots between keys. Empty means the whole answer.' },
    { key: 'name', label: 'Name in Surge', placeholder: 'Orders', default: 'API', required: true },
  ],
  demo: (id, cfg) => {
    const r = rng(id * 999);
    const rows = daysBack(30).map((on, i) => ({ id: `ord_${id}_${i}`, date: on, total: Math.round(buzz(on) * 9000 + r() * 2000), items: Math.round(1 + r() * 6) }));
    const { table, metrics } = tableFrom(rows, cfg.name || 'API', 'Items', 'id');
    return { metrics, table, note: `${rows.length} items` };
  },
  sync: async (c) => {
    const headers = c.secret ? { [c.config.header || 'Authorization']: c.secret } : {};
    const j = await json(c, c.config.url, headers, 'The service');
    const v = c.config.path ? pick(j, c.config.path) : j;
    const name = c.config.name || 'API';
    if (typeof v === 'number' && Number.isFinite(v)) return { metrics: [{ name: `${name}`.slice(0, 80), unit: 'count', points: [{ on: today(), value: v }] }], note: `Read ${v}` };
    if (!Array.isArray(v)) throw new Error('There is no list or number at that place in the answer');
    const rows = v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).slice(0, 500) as Record<string, unknown>[];
    const flat = rows.map((x) => Object.fromEntries(Object.entries(x).filter(([, y]) => y == null || ['string', 'number', 'boolean'].includes(typeof y)).map(([k, y]) => [k, typeof y === 'boolean' ? String(y) : y])));
    const idKey = ['id', 'uuid', 'key'].find((k) => flat.every((x) => x[k] != null));
    const { table, metrics } = tableFrom(flat, name, 'Items', idKey);
    return { metrics: [{ name: `${name} · Count`.slice(0, 80), unit: 'count', points: [{ on: today(), value: rows.length }] }, ...metrics], table, note: `${rows.length} items` };
  },
};

const claude: Provider = {
  key: 'claude',
  name: 'Claude',
  blurb: 'Ask about anything wired into the window. Answers can become tasks.',
  icon: 'sparkle',
  color: 'amber',
  kind: 'ai',
  secret: { label: 'API key', placeholder: 'sk-ant-…', pattern: /^sk-ant-[A-Za-z0-9_-]{20,300}$/, help: 'Create a key in the Claude Console under API keys. It is stored encrypted and never shown again.' },
  settings: [{ key: 'model', label: 'Model', default: 'claude-opus-5-5', options: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] }],
};

const chatgpt: Provider = {
  key: 'chatgpt',
  name: 'ChatGPT',
  blurb: 'Use OpenAI models on the data wired into the window.',
  icon: 'chat',
  color: 'green',
  kind: 'ai',
  secret: { label: 'API key', placeholder: 'sk-…', pattern: /^sk-[A-Za-z0-9_-]{20,300}$/, help: 'Create a key on the OpenAI platform under API keys. It is stored encrypted and never shown again.' },
  settings: [{ key: 'model', label: 'Model', default: 'gpt-5-mini', pattern: /^[a-z0-9][a-z0-9.-]{1,60}$/ }],
};

const higgsfield: Provider = {
  key: 'higgsfield',
  name: 'Higgsfield',
  blurb: 'Turn text from any window into images for posts, pitches and ads.',
  icon: 'image',
  color: 'blush',
  kind: 'image',
  secret: { label: 'Key ID and secret', placeholder: 'key-id:key-secret', pattern: /^[A-Za-z0-9_-]{8,200}:[A-Za-z0-9_-]{8,300}$/, help: 'Create credentials in Higgsfield Cloud and paste them as ID:SECRET.' },
  settings: [{ key: 'model', label: 'Model', default: 'higgsfield-ai/soul/v2/standard', pattern: /^[a-z0-9-]+(\/[a-z0-9._-]+){1,4}$/ }],
};

const mcp: Provider = {
  key: 'mcp',
  name: 'Any app with MCP',
  blurb: 'Paste the MCP address of any app (Notion, Slack, Linear, Figma, Spotify and thousands more). Its actions become a window you can wire to everything else.',
  icon: 'plug',
  color: 'sky',
  kind: 'tool',
  secret: { label: 'Access token (if the app gives you one)', placeholder: 'token', pattern: /^[\x21-\x7e]{8,2000}$/, help: 'Sent as a Bearer token. Stored encrypted and never shown again.', optional: true },
  settings: [
    { key: 'url', label: 'MCP server address', placeholder: 'https://…/mcp', required: true, pattern: /^https:\/\/[^\s]{4,2000}$/, help: 'Only https addresses. Find it in the app’s settings or docs under MCP.' },
    { key: 'name', label: 'Name in Surge', placeholder: 'Notion', pattern: /^.{1,60}$/ },
  ],
};

const mcpLocal: Provider = {
  key: 'mcp_local',
  name: 'MCP program on this Mac',
  blurb: 'Run an MCP server that lives on your computer, such as files, Apple Notes or a database. Only in the desktop app.',
  icon: 'terminal',
  color: 'navy',
  kind: 'tool',
  local: 'spawn',
  secret: { label: 'Secret for the program (optional)', placeholder: 'value', pattern: /^[\x20-\x7e]{1,2000}$/, help: 'Passed to the program as the variable you name below. Stored encrypted.', optional: true },
  settings: [
    { key: 'command', label: 'Program', placeholder: 'npx', required: true, pattern: /^[\w./@+-]{1,200}$/, help: 'For example npx, uvx, node or a full path. It runs without a shell.' },
    { key: 'args', label: 'Arguments', placeholder: '-y @modelcontextprotocol/server-filesystem /Users/me/Documents', pattern: /^[^\n\r\0]{0,1500}$/ },
    { key: 'envname', label: 'Name of the secret variable', placeholder: 'API_KEY', pattern: /^[A-Z][A-Z0-9_]{0,60}$/ },
    { key: 'name', label: 'Name in Surge', placeholder: 'My files', pattern: /^.{1,60}$/ },
    { key: 'trust', label: 'I trust this program and want Surge to run it on this computer', required: true, options: ['yes'] },
  ],
};

const shortcuts: Provider = {
  key: 'shortcuts',
  name: 'Mac Shortcuts',
  blurb: 'Run any of your Shortcuts and use what they return. Reaches Music, Notes, Reminders, Mail, Home and most Mac apps.',
  icon: 'lightning',
  color: 'violet',
  kind: 'tool',
  local: 'shortcuts',
  settings: [],
};

export const PROVIDERS: Provider[] = [stripe, github, sheets, telegram, api, mcp, mcpLocal, shortcuts, claude, chatgpt, higgsfield];
export const provider = (key: string) => PROVIDERS.find((p) => p.key === key);
