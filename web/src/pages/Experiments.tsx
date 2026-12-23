import { tr } from '../lib/i18n';
import { motion } from 'motion/react';
import { Flask, Plus } from '@phosphor-icons/react';
import { useList } from '../lib/data';
import { useWs } from '../lib/session';
import { date, num, relDay } from '../lib/format';
import { EXP_STATUS, opts, OUTCOME } from '../lib/meta';
import { EntitySheet, useSheet, type F } from '../entity';
import { Badge, Empty, Page, Progress, Skeleton, StatusBadge, stagger } from '../ui';

type Exp = {
  id: number;
  title: string;
  hypothesis_id: number | null;
  hypothesis: string | null;
  method: string | null;
  metric: string | null;
  target: number | null;
  result: number | null;
  status: string;
  outcome: string | null;
  starts_on: string | null;
  ends_on: string | null;
  learnings: string | null;
};

export function Experiments() {
  const { canEdit } = useWs();
  const list = useList<Exp>('experiments');
  const hyps = useList<{ id: number; statement: string }>('hypotheses');
  const sheet = useSheet(list.data?.items, { status: 'planned' });
  const fields: F[] = [
    { name: 'title', label: tr('Experiment') },
    { name: 'hypothesis_id', label: tr('Tests hypothesis'), type: 'select', nullable: true, options: hyps.data?.items.map((h) => [h.id, h.statement.slice(0, 80)]) ?? [] },
    { name: 'method', label: tr('How'), type: 'textarea', rows: 3, placeholder: tr('Landing page, concierge MVP, pre-orders…') },
    { name: 'metric', label: tr('Success metric'), half: true, placeholder: tr('Sign-ups') },
    { name: 'target', label: tr('Target'), type: 'number', half: true },
    { name: 'starts_on', label: tr('Starts'), type: 'date', half: true },
    { name: 'ends_on', label: tr('Ends'), type: 'date', half: true },
    { name: 'status', label: tr('Status'), type: 'select', options: opts(EXP_STATUS), half: true },
    { name: 'result', label: tr('Result'), type: 'number', half: true },
    { name: 'outcome', label: tr('Outcome'), type: 'select', nullable: true, options: opts(OUTCOME) },
    { name: 'learnings', label: tr('What we learned'), type: 'textarea', rows: 3 },
  ];
  const items = list.data?.items ?? [];
  const wins = items.filter((x) => x.outcome === 'win').length;
  const done = items.filter((x) => x.status === 'done').length;
  return (
    <Page
      title={tr('Experiments')}
      sub={tr('Cheap, fast tests that turn opinions into numbers.')}
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => sheet.create()}>
            <Plus size={14} weight="bold" />{' '}{tr('New experiment')}</button>
        )
      }
    >
      {items.length > 0 && (
        <div className="grid g3" style={{ marginBottom: 18 }}>
          {[
            [tr('Running'), items.filter((x) => x.status === 'running').length],
            [tr('Finished'), done],
            [tr('Win rate'), done ? `${Math.round((wins / done) * 100)}%` : '—'],
          ].map(([k, v], i) => (
            <motion.div key={k} className="card" {...stagger(i)}>
              <div className="small muted">{k}</div>
              <div className="stat" style={{ marginTop: 8 }}>
                {v}
              </div>
            </motion.div>
          ))}
        </div>
      )}
      {list.isLoading ? (
        <Skeleton rows={3} h={100} />
      ) : items.length ? (
        (['running', 'planned', 'done'] as const).map((s) => {
          const group = items.filter((x) => x.status === s);
          if (!group.length) return null;
          return (
            <section key={s} style={{ marginBottom: 22 }}>
              <div className="row" style={{ marginBottom: 10 }}>
                <StatusBadge map={EXP_STATUS} value={s} />
                <span className="faint mono small">{group.length}</span>
              </div>
              <div className="grid g2">
                {group.map((x, i) => (
                  <motion.button key={x.id} {...stagger(i)} className="card card-link col" style={{ textAlign: 'left', border: 0, gap: 10, display: 'flex' }} onClick={() => sheet.edit(x.id)}>
                    <div className="row between" style={{ alignItems: 'flex-start' }}>
                      <h3 style={{ margin: 0 }}>{x.title}</h3>
                      {x.outcome && <StatusBadge map={OUTCOME} value={x.outcome} />}
                    </div>
                    {x.hypothesis && <p className="small muted clamp-2">{tr('Tests:')}{' '}{x.hypothesis}</p>}
                    {x.metric && x.target !== null && (
                      <div>
                        <div className="row between small" style={{ marginBottom: 6 }}>
                          <span className="muted">{x.metric}</span>
                          <span className="mono">
                            {num(x.result)} / {num(x.target)}
                          </span>
                        </div>
                        <Progress value={((x.result ?? 0) / (x.target || 1)) * 100} />
                      </div>
                    )}
                    <div className="row small faint">
                      {x.starts_on && <span>{date(x.starts_on)}</span>}
                      {x.ends_on && <span>→ {date(x.ends_on)}</span>}
                      {x.status === 'running' && x.ends_on && <Badge tone="blue">{relDay(x.ends_on)}</Badge>}
                    </div>
                    {x.learnings && <p className="small clamp-2">{x.learnings}</p>}
                  </motion.button>
                ))}
              </div>
            </section>
          );
        })
      ) : (
        <Empty icon={<Flask size={26} />} title={tr('No experiments yet')} text={tr('Pick your riskiest hypothesis and design the cheapest test that could kill it.')} />
      )}
      <EntitySheet module="experiments" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={fields} title={[tr('New experiment'), tr('Experiment')]} also={['hypotheses']} />
    </Page>
  );
}
