import { trActivity } from './activity';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { announce } from './sync';
import { useWs } from './session';
import { canNotify } from './reminders';
import { useToast } from '../ui';

type Here = { id: number; name: string; path: string; at: number };
export type Note = { id: number; kind: 'mention' | 'reply' | 'assign' | 'automation'; ref: string | null; summary: string; read_at: string | null; created_at: string; actor: string | null; path: string | null };

let here: Here[] = [];
let online = false;
const subs = new Set<() => void>();
const set = (h: Here[], on = online) => {
  here = h;
  online = on;
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => (subs.add(f), () => subs.delete(f));

export const usePresence = () => useSyncExternalStore(subscribe, () => here);
export const useOnline = () => useSyncExternalStore(subscribe, () => online);

export function useInbox() {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'inbox'], queryFn: () => api.get<{ items: Note[]; unread: number }>(`${base}/inbox`), refetchInterval: 120_000 });
}

export function useLive(me: number | undefined) {
  const { ws, base } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const loc = useLocation();
  const conn = useRef<string | null>(null);
  const path = `${loc.pathname.replace(`/w/${ws.id}`, '').replace(/^\//, '')}${loc.search}`.slice(0, 200);
  const pathRef = useRef(path);
  pathRef.current = path;

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const src = new EventSource(`/api${base}/stream`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        qc.invalidateQueries({ queryKey: [ws.id] });
        announce(ws.id, ['*']);
      }, 300);
    };
    src.addEventListener('hello', (e) => {
      conn.current = JSON.parse((e as MessageEvent).data).conn;
      set(here, true);
      report(pathRef.current);
      refresh();
    });
    src.addEventListener('presence', (e) => set(JSON.parse((e as MessageEvent).data)));
    src.addEventListener('change', (e) => {
      const c = JSON.parse((e as MessageEvent).data) as { user: number | null; entity: string; summary: string; source: string };
      if (c.entity === 'inbox') {
        qc.invalidateQueries({ queryKey: [ws.id, 'inbox'] });
        const text = trActivity(c.summary);
        toast(text.length > 90 ? `${text.slice(0, 88)}…` : text);
        if (canNotify() && document.hidden) new Notification('Surge', { body: text, tag: `inbox-${ws.id}` });
        return;
      }
      if (c.user !== me || c.source === 'key') refresh();
    });
    src.onerror = () => set([], false);
    return () => {
      clearTimeout(timer);
      src.close();
      conn.current = null;
      set([], false);
    };
  }, [base, ws.id, me]);

  const report = (p: string) => {
    if (conn.current && /^[a-z0-9]?[\w\-/?=&%.]*$/.test(p)) api.post(`${base}/presence`, { conn: conn.current, path: p }).catch(() => {});
  };
  useEffect(() => {
    report(path);
  }, [path]);
}
