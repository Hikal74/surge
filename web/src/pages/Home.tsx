import { trActivity } from '../lib/activity';
import { tr } from '../lib/i18n';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, CalendarBlank, CheckCircle, Circle, Flask, HandCoins, Target, Wallet } from '@phosphor-icons/react';
import { useGet, useSave } from '../lib/data';
import { useMe, useWs } from '../lib/session';
import { ago, compact, date, isLate, metricValue, money, relDay, time } from '../lib/format';
import { EVENT_KIND, INVESTOR_STAGE, MILESTONE, PRIORITY, STAGE } from '../lib/meta';
import { Avatar, Badge, Counter, Empty, Page, Progress, Ring, Skeleton, Sparkline, spring, stagger } from '../ui';

type HomeData = {
  counts: Record<string, number>;
  tasks: { id: number; title: string; status: string; priority: number; due_on: string | null; assignee: string | null }[];
  agenda: { type: string; id: number; title: string; at: string; kind: string }[];
  metrics: { id: number; name: string; unit: string; goal: number | null; latest: number | null; previous: number | null; spark: number[] }[];
  finance: { cash: number; burn: number; runway: number | null; currency: string };
  playbook: { key: string; title: string; done: number; total: number; steps: { key: string; title: string; done: unknown }[] } | null;
  activity: { id: number; summary: string; created_at: string; user: string | null }[];
};

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? tr('Late night') : h < 12 ? tr('Good morning') : h < 18 ? tr('Good afternoon') : tr('Good evening');
};

function Kpi({ i, icon, label, children, foot, to }: { i: number; icon: React.ReactNode; label: string; children: React.ReactNode; foot: React.ReactNode; to: string }) {
  return (
    <motion.div {...stagger(i)}>
      <Link to={to} className="card card-link col" style={{ gap: 12, height: '100%', display: 'flex' }}>
        <div className="row muted small">
          {icon}
          {label}
        </div>
        <div className="row between">{children}</div>
        <div className="small faint">{foot}</div>
      </Link>
    </motion.div>
  );
}

export function Home() {
  const { ws } = useWs();
  const me = useMe();
  const q = useGet<HomeData>('/home');
  const done = useSave('tasks', { quiet: true });
  const d = q.data;
  const c = d?.counts;
  const tested = c ? c.validated + c.invalidated : 0;
  return (
    <Page
      title={`${greeting()}, ${me.data?.name.split(' ')[0] ?? ''}`}
      sub={
        <span className="row wrap">
          <Badge tone={STAGE[ws.stage]?.[1]}>{tr('{0} stage', STAGE[ws.stage]?.[0] ?? '')}</Badge>
          {ws.tagline && <span>{ws.tagline}</span>}
        </span>
      }
    >
      {!d || !c ? (
        <Skeleton rows={5} h={110} />
      ) : (
        <div className="col gap-16">
          <div className="grid g4">
            <Kpi i={0} to="finance" icon={<Wallet size={15} />} label={tr('Runway')} foot={tr('{0} cash · {1}/mo burn', money(d.finance.cash, d.finance.currency, true), money(d.finance.burn, d.finance.currency, true))}>
              <span className="stat">
                {d.finance.runway === null ? '∞' : <Counter value={d.finance.runway} format={(n) => n.toFixed(1)} />}
                <span className="muted" style={{ fontSize: 15, marginLeft: 4 }}>{tr('mo')}</span>
              </span>
              {d.finance.runway !== null && d.finance.runway < 6 && <Badge tone="amber">{tr('Raise soon')}</Badge>}
            </Kpi>
            <Kpi i={1} to="discovery?tab=hypotheses" icon={<Target size={15} />} label={tr('Hypotheses tested')} foot={tr('{0} validated · {1} killed · {2} interviews', c.validated, c.invalidated, c.interviews)}>
              <span className="stat">
                <Counter value={tested} />
                <span className="muted" style={{ fontSize: 15 }}>/{c.hypotheses}</span>
              </span>
              <Ring value={c.hypotheses ? (tested / c.hypotheses) * 100 : 0} size={40}>
                {c.hypotheses ? Math.round((tested / c.hypotheses) * 100) : 0}
              </Ring>
            </Kpi>
            <Kpi i={2} to="roadmap" icon={<CheckCircle size={15} />} label={tr('Open tasks')} foot={tr('{0} done this week', c.doneWeek)}>
              <span className="stat">
                <Counter value={c.open} />
              </span>
              {c.overdue > 0 && <Badge tone="red">{c.overdue}{' '}{tr('late')}</Badge>}
            </Kpi>
            <Kpi i={3} to="investors" icon={<HandCoins size={15} />} label={tr('Committed')} foot={tr('{0} investors in active talks', c.pipeline)}>
              <span className="stat">{compact(c.committed)}</span>
              <span className="muted mono small">{ws.currency}</span>
            </Kpi>
          </div>

          <div className="grid g3">
            <motion.section className="card span-2" {...stagger(4)}>
              <div className="row between" style={{ marginBottom: 10 }}>
                <h3 style={{ margin: 0 }}>{tr('This week')}</h3>
                <Link to="roadmap" className="btn btn-ghost btn-sm">{tr('Roadmap')}{' '}<ArrowRight size={12} />
                </Link>
              </div>
              {d.tasks.length ? (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  <AnimatePresence initial={false}>
                    {d.tasks.map((t) => (
                      <motion.li key={t.id} layout exit={{ opacity: 0, x: 20, transition: { duration: 0.2 } }} className="row" style={{ padding: '8px 2px', borderBottom: '1px solid var(--line)' }}>
                        <motion.button whileTap={{ scale: 0.8 }} transition={spring} className="btn btn-ghost btn-sm btn-icon" aria-label={tr('Complete {0}', t.title)} onClick={() => done.mutate({ id: t.id, status: 'done' })}>
                          <Circle size={17} />
                        </motion.button>
                        <span className="grow truncate">{t.title}</span>
                        {t.priority > 1 && <Badge tone={PRIORITY[t.priority][1]}>{PRIORITY[t.priority][0]}</Badge>}
                        {t.due_on && <span className={`small mono ${isLate(t.due_on) ? 'down' : 'faint'}`}>{relDay(t.due_on)}</span>}
                        {t.assignee && <Avatar name={t.assignee} size={20} />}
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              ) : (
                <Empty icon={<CheckCircle size={24} />} title={tr('Nothing due this week')} text={tr('Plan the next milestone on the roadmap.')} />
              )}
            </motion.section>

            <motion.section className="card" {...stagger(5)}>
              <h3>{tr('Next two weeks')}</h3>
              {d.agenda.length ? (
                <div className="col" style={{ gap: 10 }}>
                  {d.agenda.map((a) => (
                    <div key={`${a.type}${a.id}`} className="row" style={{ alignItems: 'flex-start' }}>
                      <div className="mono tiny" style={{ width: 52, flex: 'none', paddingTop: 2 }}>
                        <div style={{ color: 'var(--text)' }}>{relDay(a.at)}</div>
                        {a.at.length > 10 && <div className="faint">{time(a.at)}</div>}
                      </div>
                      <div className="grow">
                        <div className="small" style={{ fontWeight: 550 }}>
                          {a.title}
                        </div>
                        <div style={{ marginTop: 3 }}>
                          {a.type === 'event' ? (
                            <Badge tone={EVENT_KIND[a.kind]?.[1]}>{EVENT_KIND[a.kind]?.[0]}</Badge>
                          ) : a.type === 'investor' ? (
                            <Badge tone={INVESTOR_STAGE[a.kind]?.[1]}>{tr('Investor')}</Badge>
                          ) : (
                            <Badge tone={MILESTONE[a.kind]?.[1]}>{tr('Milestone')}</Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty icon={<CalendarBlank size={24} />} title={tr('A clear calendar')} />
              )}
            </motion.section>
          </div>

          {d.metrics.length > 0 && (
            <div className="grid g4">
              {d.metrics.map((m, i) => {
                const delta = m.latest !== null && m.previous ? ((m.latest - m.previous) / Math.abs(m.previous)) * 100 : null;
                return (
                  <motion.div key={m.id} {...stagger(6 + i)}>
                    <Link to="metrics" className="card card-link col" style={{ gap: 10, display: 'flex' }}>
                      <div className="small muted truncate">{m.name}</div>
                      <div className="row between" style={{ alignItems: 'flex-end' }}>
                        <div>
                          <div className="stat-sm">{metricValue(m.latest, m.unit, ws.currency)}</div>
                          {delta !== null && <div className={`delta ${delta >= 0 ? 'up' : 'down'}`}>{`${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(0)}%`}</div>}
                        </div>
                        <Sparkline values={m.spark} w={96} h={38} />
                      </div>
                      {m.goal && m.latest !== null && <Progress value={(m.latest / m.goal) * 100} />}
                    </Link>
                  </motion.div>
                );
              })}
            </div>
          )}

          <div className="grid g3">
            {d.playbook && (
              <motion.section className="card" {...stagger(10)}>
                <div className="eyebrow">{tr('Next playbook')}</div>
                <h3 style={{ margin: '6px 0 12px' }}>{tr(d.playbook.title)}</h3>
                <Progress value={(d.playbook.done / d.playbook.total) * 100} />
                <div className="small muted" style={{ margin: '8px 0 12px' }}>
                  {d.playbook.done}{' '}{tr('of')}{' '}{d.playbook.total}{' '}{tr('steps')}</div>
                <div className="row small">
                  <Flask size={14} className="faint" />
                  <span className="grow truncate">{tr('Next:')}{' '}{tr(d.playbook.steps.find((s) => !s.done)?.title ?? '')}</span>
                </div>
                <Link to="playbooks" className="btn btn-sm" style={{ marginTop: 14 }}>{tr('Continue')}{' '}<ArrowRight size={12} />
                </Link>
              </motion.section>
            )}
            <motion.section className={`card ${d.playbook ? 'span-2' : ''}`} style={d.playbook ? undefined : { gridColumn: '1 / -1' }} {...stagger(11)}>
              <div className="row between" style={{ marginBottom: 10 }}>
                <h3 style={{ margin: 0 }}>{tr('Recent activity')}</h3>
                <Link to="activity" className="btn btn-ghost btn-sm">{tr('All')}{' '}<ArrowRight size={12} />
                </Link>
              </div>
              <div className="col" style={{ gap: 9 }}>
                {d.activity.map((a) => (
                  <div key={a.id} className="row small">
                    {a.user ? <Avatar name={a.user} size={20} /> : <span style={{ width: 20 }} />}
                    <span className="grow truncate">
                      <span style={{ fontWeight: 600 }}>{a.user ?? tr('Someone')}</span> <span className="muted">{((s) => s.charAt(0).toLowerCase() + s.slice(1))(trActivity(a.summary))}</span>
                    </span>
                    <span className="faint mono tiny" title={date(a.created_at)}>
                      {ago(a.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </motion.section>
          </div>
        </div>
      )}
    </Page>
  );
}
