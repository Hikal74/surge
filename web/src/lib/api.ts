import { tr } from './i18n';
type FieldError = { path: string; message: string };

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: FieldError[] = []) {
    super(tr(message));
    this.fields = fields.map((f) => ({ ...f, message: tr(f.message) }));
  }
}

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, navigator.onLine ? 'Surge cannot be reached right now. Try again in a moment.' : 'You are offline and this Surge server is on the internet. It works again once you are back online.');
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, data.fields ?? []);
  return data as T;
}

export const api = {
  get: <T>(url: string) => call<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => call<T>('POST', url, body),
  put: <T>(url: string, body: unknown) => call<T>('PUT', url, body),
  patch: <T>(url: string, body: unknown) => call<T>('PATCH', url, body),
  del: (url: string, body?: unknown) => call<void>('DELETE', url, body),
};

export function qs(params: Record<string, string | number | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export async function wipeOffline() {
  if (typeof caches === 'undefined') return;
  await Promise.all((await caches.keys()).filter((k) => k === 'api').map((k) => caches.delete(k)));
}

export const safeNext = (next: string | null) => (next && /^\/(?![/\\])[\w\-./?=&%]*$/.test(next) ? next : '/w');

export const getKinds = <K extends { label: string; plural: string; app?: string }>(base: string) =>
  api.get<K[]>(`${base}/kinds`).then((l) => l.map((k) => (k.app ? k : { ...k, label: tr(k.label), plural: tr(k.plural) })));
