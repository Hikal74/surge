import { tr } from './i18n';
import { useEffect } from 'react';
import { api } from './api';

type Agenda = { agenda: { type: string; id: number; title: string; at: string }[] };

export const canNotify = () => typeof Notification !== 'undefined' && Notification.permission === 'granted';

export function useReminders(ws: number) {
  useEffect(() => {
    if (typeof Notification === 'undefined') return;
    const seen = new Set<string>(JSON.parse(sessionStorage.getItem('reminded') ?? '[]'));
    const tick = async () => {
      if (!canNotify()) return;
      const home = await api.get<Agenda>(`/workspaces/${ws}/home`).catch(() => null);
      const now = Date.now();
      for (const a of home?.agenda ?? []) {
        if (a.type !== 'event' || a.at.length < 16) continue;
        const at = new Date(a.at.replace(' ', 'T')).getTime();
        const key = `${ws}:${a.id}:${a.at}`;
        if (at - now > 0 && at - now <= 10 * 60_000 && !seen.has(key)) {
          seen.add(key);
          sessionStorage.setItem('reminded', JSON.stringify([...seen].slice(-200)));
          new Notification(a.title, { body: tr('Starts at {0}', a.at.slice(11, 16)), tag: key, icon: '/icon-192.png' });
        }
      }
    };
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [ws]);
}
