import { tr } from '../lib/i18n';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowSquareOut, Check } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useInvalidate } from '../lib/data';
import { useWs } from '../lib/session';
import { ago } from '../lib/format';
import { Page, Progress, Ring, Skeleton, spring, stagger } from '../ui';

type Step = { key: string; title: string; detail: string; link?: string; done: { done_at: string; by: string | null } | null };
type Playbook = { key: string; title: string; blurb: string; steps: Step[]; done: number; total: number };

export function Playbooks() {
  const { base, canEdit, ws } = useWs();
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const key = [ws.id, 'playbooks'];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Playbook[]>(`${base}/playbooks`) });
  const [sel, setSel] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: (v: { pb: string; step: string; done: boolean }) => api.put<Playbook>(`${base}/playbooks/${v.pb}/${v.step}`, { done: v.done }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Playbook[]>(key);
      qc.setQueryData<Playbook[]>(key, (old) =>
        old?.map((p) => {
          if (p.key !== v.pb) return p;
          const steps = p.steps.map((s) => (s.key === v.step ? { ...s, done: v.done ? { done_at: new Date().toISOString(), by: null } : null } : s));
          return { ...p, steps, done: steps.filter((s) => s.done).length };
        }),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(key, ctx.prev),
    onSettled: () => invalidate('playbooks'),
  });
  if (!list.data) return <div className="page"><Skeleton rows={4} h={90} /></div>;
  const current = list.data.find((p) => p.key === sel) ?? list.data.find((p) => p.done < p.total) ?? list.data[0];
  return (
    <Page wide title={tr('Playbooks')} sub={tr('Step-by-step guides for the things every founder in Kazakhstan has to do. Tick steps as you go; the whole team sees progress.')}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 320px) 1fr', gap: 18 }} className="pb-grid">
        <div className="col" style={{ gap: 8 }}>
          {list.data.map((p, i) => (
            <motion.button
              key={p.key}
              {...stagger(i)}
              onClick={() => setSel(p.key)}
              className="card card-link row"
              style={{ border: 0, textAlign: 'left', gap: 12, padding: 14, boxShadow: current.key === p.key ? '0 0 0 1.5px var(--accent), var(--shadow)' : undefined }}
            >
              <Ring value={(p.done / p.total) * 100} size={38}>
                {p.done === p.total ? <Check size={14} weight="bold" /> : p.done}
              </Ring>
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }} className="truncate">
                  {tr(p.title)}
                </div>
                <div className="tiny faint">
                  {p.done}/{p.total}{' '}{tr('steps')}</div>
              </div>
            </motion.button>
          ))}
        </div>
        <AnimatePresence mode="wait">
          <motion.section key={current.key} className="card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }}>
            <h2 style={{ margin: 0 }}>{tr(current.title)}</h2>
            <p className="muted" style={{ margin: '6px 0 14px' }}>
              {tr(current.blurb)}
            </p>
            <Progress value={(current.done / current.total) * 100} />
            <ol style={{ listStyle: 'none', padding: 0, margin: '18px 0 0' }}>
              {current.steps.map((s, i) => (
                <li key={s.key} className="row" style={{ alignItems: 'flex-start', gap: 14, padding: '14px 0', borderTop: i ? '1px solid var(--line)' : undefined }}>
                  <motion.button
                    whileTap={{ scale: 0.85 }}
                    transition={spring}
                    disabled={!canEdit}
                    onClick={() => toggle.mutate({ pb: current.key, step: s.key, done: !s.done })}
                    aria-pressed={!!s.done}
                    aria-label={`${s.done ? tr('Reopen') : tr('Complete')} ${tr(s.title)}`}
                    style={{
                      width: 24,
                      height: 24,
                      flex: 'none',
                      borderRadius: 8,
                      cursor: canEdit ? 'pointer' : 'default',
                      display: 'grid',
                      placeItems: 'center',
                      border: s.done ? 0 : '1.5px solid var(--line-strong)',
                      background: s.done ? 'var(--accent)' : 'transparent',
                      color: 'var(--on-accent)',
                      transition: 'background 160ms',
                    }}
                  >
                    <AnimatePresence>
                      {s.done && (
                        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring} style={{ display: 'grid' }}>
                          <Check size={14} weight="bold" />
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </motion.button>
                  <div className="grow">
                    <div style={{ fontWeight: 600, color: s.done ? 'var(--text-3)' : undefined, textDecoration: s.done ? 'line-through' : undefined }}>
                      <span className="mono faint tiny" style={{ marginRight: 8 }}>
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {tr(s.title)}
                    </div>
                    <p className="small muted" style={{ marginTop: 4 }}>
                      {tr(s.detail)}
                    </p>
                    <div className="row small" style={{ marginTop: 6 }}>
                      {s.link && (
                        <a href={s.link} target="_blank" rel="noopener noreferrer" className="row gap-4" style={{ color: 'var(--accent-text)' }}>
                          {new URL(s.link).hostname.replace(/^www\./, '')} <ArrowSquareOut size={12} />
                        </a>
                      )}
                      {s.done?.by && (
                        <span className="tiny faint">{tr('Done by')}{' '}{s.done.by} {ago(s.done.done_at)}{' '}{tr('ago')}</span>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </motion.section>
        </AnimatePresence>
      </div>
      <style>{`@media (max-width: 900px){.pb-grid{grid-template-columns:1fr !important}}`}</style>
    </Page>
  );
}
