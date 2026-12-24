import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

const onNet = (cb: () => void) => {
  addEventListener('online', cb);
  addEventListener('offline', cb);
  return () => {
    removeEventListener('online', cb);
    removeEventListener('offline', cb);
  };
};
export const useOnline = () => useSyncExternalStore(onNet, () => navigator.onLine);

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
const framed = window.self !== window.top;

export function tellParent(msg: Record<string, unknown>) {
  if (framed) window.parent.postMessage({ surge: true, ...msg }, location.origin);
}

type WidgetState = { open: string[]; hidden: boolean; ghost: boolean; over: boolean };
type FloatItem = { route: string; x: number; y: number; w: number; h: number; onTop?: boolean };
export const desktop =
  (
    window as unknown as {
      surgeDesktop?: {
        platform: string;
        popout: (path: string) => void;
        capture: () => void;
        float?: (items: FloatItem[]) => Promise<number>;
        gather?: (ws: number) => Promise<{ route: string; w: number; h: number }[]>;
        floating?: (ws: number) => Promise<number>;
        pin?: (on: boolean) => Promise<boolean | null>;
        pinned?: () => Promise<boolean | null>;
        floatBoard?: (key: string, wires: { from: string; to: string }[], items: { win: string; x: number; y: number; w: number; h: number }[]) => Promise<number>;
        gatherBoard?: (key: string) => Promise<number>;
        boardCount?: (key: string) => Promise<number>;
        boardWires?: (key: string, wires: { from: string; to: string }[]) => Promise<boolean>;
        setLang?: (l: string) => void;
        widgetOpen?: (key: string, win: string, size: { w: number; h: number }) => Promise<WidgetState>;
        widgetClose?: (key: string, win?: string) => Promise<WidgetState>;
        widgetState?: (key: string) => Promise<WidgetState | null>;
        widgetMode?: (key: string, m: Partial<Omit<WidgetState, 'open'>>) => Promise<WidgetState>;
        onWidgetChange?: (cb: () => void) => void;
      };
    }
  ).surgeDesktop ?? null;
export const floatWindow = (() => {
  try {
    if (!desktop) return false;
    if (new URLSearchParams(location.search).has('float')) sessionStorage.setItem('float', '1');
    const on = sessionStorage.getItem('float') === '1';
    if (on) document.documentElement.dataset.float = '1';
    return on;
  } catch {
    return false;
  }
})();

export const landing = (id: number) => `/w/${id}${desktop?.widgetOpen ? '/hub' : ''}`;
