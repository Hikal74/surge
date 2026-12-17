const toDate = (s: string) => new Date(s.length === 10 ? `${s}T00:00:00` : s.includes('T') ? s : s.replace(' ', 'T') + 'Z');

const dFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const dyFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const tFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

export const date = (s?: string | null) => {
  if (!s) return '—';
  const d = toDate(s);
  return d.getFullYear() === new Date().getFullYear() ? dFmt.format(d) : dyFmt.format(d);
};
export const time = (s: string) => tFmt.format(toDate(s));
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const addDays = (s: string, n: number) => {
  const d = toDate(s);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function ago(s: string) {
  const mins = Math.max(0, Math.round((Date.now() - toDate(s).getTime()) / 60000));
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d}d` : date(s);
}

export function relDay(s?: string | null) {
  if (!s) return null;
  const diff = Math.round((toDate(s.slice(0, 10)).getTime() - toDate(today()).getTime()) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff < 0) return `${-diff}d late`;
  if (diff < 7) return `In ${diff}d`;
  return date(s);
}

export const isLate = (s?: string | null) => !!s && s.slice(0, 10) < today();

export function num(n: number | null | undefined, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function compact(n: number | null | undefined) {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(0)}K`;
  return num(n, 1);
}

const SYMBOL: Record<string, string> = { KZT: '₸', USD: '$', EUR: '€', RUB: '₽', GBP: '£' };
export const money = (n: number | null | undefined, cur = 'KZT', short = false) =>
  n === null || n === undefined ? '—' : `${short ? compact(n) : num(n)} ${SYMBOL[cur] ?? cur}`;

export function metricValue(v: number | null | undefined, unit: string, cur = 'KZT') {
  if (v === null || v === undefined) return '—';
  if (unit === 'percent') return `${num(v, 1)}%`;
  if (unit === 'currency') return money(v, cur, true);
  return compact(v);
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

const HUES = ['#d4ee3a', '#8fb8ff', '#ffb547', '#b18cff', '#4ade80', '#ff8a7a', '#5ee7df'];
export const hue = (s: string) => HUES[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
