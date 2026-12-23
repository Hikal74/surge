import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

const v4 = new BlockList();
const v6 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  v4.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  v6.addSubnet(net, bits, 'ipv6');

export const isPublic = (ip: string): boolean => {
  const v = isIP(ip);
  if (v === 4) return !v4.check(ip, 'ipv4');
  if (v !== 6) return false;
  const lower = ip.toLowerCase();
  const mapped = /^(?:0{0,4}:){0,5}(?:0{0,4}:)?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower) ?? /^::(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return false;
  if (/^(?:0{0,4}:){0,5}(?:0{0,4}:)?ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(lower) || /^::ffff:/.test(lower)) return false;
  return !v6.check(ip, 'ipv6');
};

export function checkUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('Not a valid address');
  }
  if (u.protocol !== 'https:') throw new Error('Only https:// addresses are allowed');
  if (u.username || u.password) throw new Error('Addresses with passwords are not allowed');
  if (u.port && u.port !== '443') throw new Error('Only the standard https port is allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublic(host)) throw new Error('Private and local addresses are not allowed');
  if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/i.test(host) || !host.includes('.')) throw new Error('Private and local addresses are not allowed');
  return u;
}

export type Sent = { status: number; body: string };
export type Sender = (url: string, body: string) => Promise<Sent>;

const NET = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN']);

export class Offline extends Error {
  constructor() {
    super('No internet connection. Surge tries again by itself once you are back online.');
  }
}

const internet = () => lookup('one.one.one.one').then(
  () => true,
  () => false,
);

const netError = async (e: unknown) => {
  const code = (e as { code?: string }).code;
  if (code && NET.has(code) && !(await internet())) return new Offline();
  if (code === 'ENOTFOUND') return new Error('That address could not be found');
  return e;
};

async function pinned(u: URL) {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true, verbatim: true }).catch(async (e) => Promise.reject(await netError(e)));
  if (!addrs.length || addrs.some((a) => !isPublic(a.address))) throw new Error('That address points to a private network');
  return { host, pin: addrs[0] };
}

export type Fetched = { status: number; headers: Record<string, string>; body: Buffer };
export type FetchOptions = { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; max?: number; timeout?: number; redirects?: number };
export type Fetcher = (url: string, o?: FetchOptions) => Promise<Fetched>;

const once = async (u: URL, o: FetchOptions): Promise<Fetched> => {
  const { host, pin } = await pinned(u);
  const max = o.max ?? 1_000_000;
  const timeout = o.timeout ?? 15_000;
  return new Promise<Fetched>((resolve, reject) => {
    const req = request(
      {
        protocol: 'https:',
        hostname: host,
        servername: isIP(host) ? undefined : host,
        port: 443,
        path: `${u.pathname}${u.search}`,
        method: o.method ?? 'GET',
        headers: { 'user-agent': 'Surge', ...(o.body !== undefined ? { 'content-length': String(Buffer.byteLength(o.body)) } : {}), ...o.headers },
        lookup: (_h, _o, cb) => (cb as any)(null, pin.address, pin.family),
        timeout,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > max) {
            res.destroy();
            reject(new Error('The answer was too large'));
          } else chunks.push(c);
        });
        res.on('end', () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v;
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error(`No answer within ${Math.round(timeout / 1000)} seconds`)));
    req.on('error', (e) => void netError(e).then(reject));
    req.end(o.body);
  });
};

export const fetchSafe: Fetcher = async (raw, o = {}) => {
  let u = checkUrl(raw);
  let opts = o;
  for (let hop = 0; ; hop++) {
    const r = await once(u, opts);
    if (![301, 302, 303, 307, 308].includes(r.status) || !r.headers.location || (o.method ?? 'GET') !== 'GET') return r;
    if (hop >= (o.redirects ?? 0)) throw new Error('Too many redirects');
    const next = checkUrl(new URL(r.headers.location, u).toString());
    if (next.host !== u.host) opts = { ...opts, headers: {} };
    u = next;
  }
};

export const send: Sender = async (raw, body) => {
  const u = checkUrl(raw);
  const { host, pin } = await pinned(u);
  return new Promise<Sent>((resolve, reject) => {
    const req = request(
      {
        protocol: 'https:',
        hostname: host,
        servername: isIP(host) ? undefined : host,
        port: 443,
        path: `${u.pathname}${u.search}`,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': 'Surge-Automations' },
        lookup: (_h, _o, cb) => (cb as any)(null, pin.address, pin.family),
        timeout: 5000,
        agent: false,
      },
      (res) => {
        let got = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => {
          if (got.length < 2000) got += c.slice(0, 2000 - got.length);
          else res.destroy();
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: got }));
        res.on('close', () => resolve({ status: res.statusCode ?? 0, body: got }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('No answer within 5 seconds')));
    req.on('error', (e) => void netError(e).then(reject));
    req.end(body);
  });
};
