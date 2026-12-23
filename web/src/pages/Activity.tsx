import { trActivity } from '../lib/activity';
import { tr } from '../lib/i18n';
import { useInfiniteQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { Pulse } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { ago, date } from '../lib/format';
import { Avatar, Empty, Page, Skeleton } from '../ui';

type Entry = { id: number; entity: string; entity_id: number | null; action: string; summary: string; created_at: string; user: string | null };

const DOT: Record<string, string> = { create: 'var(--accent)', update: 'var(--blue)', delete: 'var(--red)', import: 'var(--violet)' };

export function Activity() {
  const { base, ws } = useWs();
  const q = useInfiniteQuery({
    queryKey: [ws.id, 'activity', 'feed'],
    queryFn: ({ pageParam }) => api.get<Entry[]>(`${base}/activity?limit=50${pageParam ? `&before=${pageParam}` : ''}`),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === 50 ? last[last.length - 1].id : undefined),
  });
  const rows = q.data?.pages.flat() ?? [];
  const days: [string, Entry[]][] = [];
  for (const r of rows) {
    const d = date(r.created_at);
    if (days.at(-1)?.[0] === d) days.at(-1)![1].push(r);
    else days.push([d, [r]]);
  }
  return (
    <Page title={tr('Activity')} sub={tr('Everything your team changed, newest first.')}>
      {q.isLoading ? (
        <Skeleton rows={8} h={30} />
      ) : rows.length ? (
        <div className="col gap-24">
          {days.map(([d, list]) => (
            <section key={d}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                {d}
              </div>
              <div style={{ borderLeft: '1px solid var(--line-strong)', marginLeft: 11, paddingLeft: 20 }} className="col gap-12">
                {list.map((a, i) => (
                  <motion.div key={a.id} className="row" style={{ position: 'relative' }} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0, transition: { delay: Math.min(i, 12) * 0.02 } }}>
                    <span style={{ position: 'absolute', left: -25, top: 8, width: 9, height: 9, borderRadius: 9, background: DOT[a.action] ?? 'var(--text-3)', boxShadow: '0 0 0 3px var(--bg)' }} />
                    {a.user && <Avatar name={a.user} size={22} />}
                    <span className="grow small">
                      <b style={{ fontWeight: 600 }}>{a.user ?? tr('Someone')}</b> <span className="muted">{((s) => s.charAt(0).toLowerCase() + s.slice(1))(trActivity(a.summary))}</span>
                    </span>
                    <span className="tiny faint mono">{ago(a.created_at)}</span>
                  </motion.div>
                ))}
              </div>
            </section>
          ))}
          {q.hasNextPage && (
            <button className="btn" style={{ alignSelf: 'center' }} onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
              {q.isFetchingNextPage ? tr('Loading…') : tr('Load older')}
            </button>
          )}
        </div>
      ) : (
        <Empty icon={<Pulse size={26} />} title={tr('Quiet so far')} text={tr('Changes made by anyone on the team show up here.')} />
      )}
    </Page>
  );
}
