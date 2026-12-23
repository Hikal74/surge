import { tr } from '../lib/i18n';
import { useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Lightbulb, Plus } from '@phosphor-icons/react';
import { useList } from '../lib/data';
import { useWs } from '../lib/session';
import { ago } from '../lib/format';
import { IDEA_STATUS, opts } from '../lib/meta';
import { EntitySheet, useSheet, type F } from '../entity';
import { Empty, Page, Ring, SearchBox, Seg, Skeleton, StatusBadge, spring } from '../ui';

type Idea = { id: number; title: string; problem: string | null; audience: string | null; status: string; score: number; pain: number; market: number; edge: number; feasibility: number; passion: number; updated_at: string };

const FIELDS: F[] = [
  { name: 'title', label: tr('Idea'), placeholder: tr('One line people understand') },
  { name: 'problem', label: tr('Problem'), type: 'textarea', rows: 3, placeholder: tr('Who hurts, how often, how much') },
  { name: 'solution', label: tr('Solution'), type: 'textarea', rows: 3 },
  { name: 'audience', label: tr('First customers'), placeholder: tr('Be specific: students at NU, cafes in Astana…') },
  { name: 'status', label: tr('Status'), type: 'select', options: opts(IDEA_STATUS) },
  { name: 'pain', label: tr('Pain: how badly do people need this?'), type: 'score' },
  { name: 'market', label: tr('Market: how many would pay?'), type: 'score' },
  { name: 'edge', label: tr('Edge: why you, why now?'), type: 'score' },
  { name: 'feasibility', label: tr('Feasibility: can you build it in months?'), type: 'score' },
  { name: 'passion', label: tr('Passion: will you care in 3 years?'), type: 'score' },
];

const AXES = ['pain', 'market', 'edge', 'feasibility', 'passion'] as const;

export function Ideas() {
  const { canEdit } = useWs();
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('-score');
  const list = useList<Idea>('ideas', { status: status === 'all' ? undefined : status, q, sort });
  const sheet = useSheet(list.data?.items, { status: 'new' });
  const items = list.data?.items ?? [];
  return (
    <Page
      title={tr('Ideas')}
      sub={tr('Score every idea on the same five questions. Work on the highest score, park the rest.')}
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => sheet.create()}>
            <Plus size={14} weight="bold" />{' '}{tr('New idea')}</button>
        )
      }
    >
      <div className="row wrap between" style={{ marginBottom: 16 }}>
        <Seg value={status} onChange={setStatus} options={[['all', tr('All')], ...opts(IDEA_STATUS)] as [string, string][]} />
        <div className="row">
          <select className="select" style={{ width: 150 }} value={sort} onChange={(e) => setSort(e.target.value)} aria-label={tr('Sort')}>
            <option value="-score">{tr('Best score')}</option>
            <option value="-updated">{tr('Recently changed')}</option>
            <option value="title">{tr('Name')}</option>
          </select>
          <SearchBox value={q} onChange={setQ} placeholder={tr('Search ideas')} />
        </div>
      </div>
      {list.isLoading ? (
        <Skeleton rows={3} h={150} />
      ) : items.length ? (
        <LayoutGroup>
          <motion.div layout className="grid g3">
            <AnimatePresence mode="popLayout">
              {items.map((idea, i) => (
                <motion.button
                  layout
                  key={idea.id}
                  className="card card-link col"
                  style={{ textAlign: 'left', border: 0, gap: 12, display: 'flex' }}
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1, transition: { ...spring, delay: Math.min(i, 9) * 0.03 } }}
                  exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
                  whileHover={{ y: -2 }}
                  onClick={() => sheet.edit(idea.id)}
                >
                  <div className="row between" style={{ alignItems: 'flex-start' }}>
                    <div className="grow">
                      <StatusBadge map={IDEA_STATUS} value={idea.status} />
                      <h3 style={{ margin: '10px 0 0' }} className="clamp-2">
                        {idea.title}
                      </h3>
                    </div>
                    <Ring value={idea.score} size={46}>
                      {idea.score}
                    </Ring>
                  </div>
                  {idea.problem && <p className="small muted clamp-2">{idea.problem}</p>}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4, marginTop: 'auto' }}>
                    {AXES.map((a) => (
                      <div key={a} title={`${a}: ${idea[a]}/5`}>
                        <div style={{ height: 4, borderRadius: 4, background: 'var(--active)', overflow: 'hidden' }}>
                          <motion.div style={{ height: '100%', background: 'var(--accent)', borderRadius: 4 }} initial={{ width: 0 }} animate={{ width: `${idea[a] * 20}%` }} transition={{ duration: 0.7, delay: 0.1 }} />
                        </div>
                        <div className="tiny faint" style={{ marginTop: 4, textTransform: 'capitalize' }}>
                          {a.slice(0, 4)}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="tiny faint">{tr('Changed')}{' '}{ago(idea.updated_at)}{' '}{tr('ago')}</div>
                </motion.button>
              ))}
            </AnimatePresence>
          </motion.div>
        </LayoutGroup>
      ) : (
        <Empty
          icon={<Lightbulb size={26} />}
          title={q || status !== 'all' ? tr('No ideas match') : tr('Capture your first idea')}
          text={tr('Write it down in one line, then score it honestly. The best ideas float to the top.')}
          action={canEdit && <button className="btn btn-primary" onClick={() => sheet.create()}>{tr('New idea')}</button>}
        />
      )}
      <EntitySheet module="ideas" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={FIELDS} title={[tr('New idea'), tr('Idea')]} />
    </Page>
  );
}
