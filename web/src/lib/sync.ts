import type { QueryClient } from '@tanstack/react-query';

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('surge');

export const announce = (ws: number, modules: string[]) => channel?.postMessage({ ws, modules });

export function listen(qc: QueryClient) {
  channel?.addEventListener('message', (e: MessageEvent) => {
    const { ws, modules } = (e.data ?? {}) as { ws?: unknown; modules?: unknown };
    if (typeof ws !== 'number' || !Array.isArray(modules)) return;
    for (const m of modules) if (m === '*') qc.invalidateQueries({ queryKey: [ws] });
    else if (typeof m === 'string' && m.length < 40) qc.invalidateQueries({ queryKey: [ws, m] });
  });
}

const solo = (() => {
  try {
    if (new URLSearchParams(location.search).has('solo')) sessionStorage.setItem('solo', '1');
    return sessionStorage.getItem('solo') === '1';
  } catch {
    return false;
  }
})();

export const embedded = window.self !== window.top || solo;
export const framed = window.self !== window.top;

export function tellParent(msg: Record<string, unknown>) {
  if (framed) window.parent.postMessage({ surge: true, ...msg }, location.origin);
}

export const desktop = (window as unknown as { surgeDesktop?: { platform: string; popout: (path: string) => void; capture: () => void } }).surgeDesktop ?? null;
