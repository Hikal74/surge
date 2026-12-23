import { tr } from '../lib/i18n';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import { metricValue } from '../lib/format';
import { STAGE } from '../lib/meta';
import { Markdown } from '../md';
import { Logo } from './Auth';
import { Avatar, Badge, Skeleton, Sparkline, stagger } from '../ui';

type Share = {
  name: string;
  tagline: string | null;
  stage: string;
  currency: string;
  slides: { key: string; label: string; body: string }[];
  metrics: { name: string; unit: string; goal: number | null; spark: number[] }[];
  team: { name: string; role: string }[];
  evidence: { interviews: number; validated: number; experiments: number };
};

export function Shared() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['share', token], queryFn: () => api.get<Share>(`/public/share/${token}`), retry: false });
  const d = q.data;
  return (
    <div style={{ minHeight: '100%', padding: '6vh 20px 10vh' }}>
      <div style={{ width: 'min(860px, 100%)', margin: '0 auto' }} className="col gap-24">
        <a href="/" className="faint small" style={{ alignSelf: 'flex-start' }}>
          <Logo size={20} />
        </a>
        {q.isError ? (
          <div className="card">
            <h2>{tr('This link is off')}</h2>
            <p className="muted">{tr('The team turned off sharing or the link is wrong.')}</p>
          </div>
        ) : !d ? (
          <Skeleton rows={6} h={60} />
        ) : (
          <>
            <motion.header initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
              <Badge tone={STAGE[d.stage]?.[1]}>{tr('{0} stage', STAGE[d.stage]?.[0] ?? '')}</Badge>
              <h1 style={{ fontSize: 'clamp(38px, 6vw, 64px)', margin: '14px 0 8px', lineHeight: 1.02 }}>{d.name}</h1>
              {d.tagline && <p style={{ fontSize: 20 }} className="muted">{d.tagline}</p>}
            </motion.header>
            <div className="grid g3">
              {(
                [
                  [tr('Customer interviews'), d.evidence.interviews],
                  [tr('Validated hypotheses'), d.evidence.validated],
                  [tr('Finished experiments'), d.evidence.experiments],
                ] as [string, number][]
              ).map(([k, v], i) => (
                <motion.div key={k} className="card" {...stagger(i)}>
                  <div className="stat">{v}</div>
                  <div className="small muted">{k}</div>
                </motion.div>
              ))}
            </div>
            {d.metrics.some((m) => m.spark.length) && (
              <div className="grid g2">
                {d.metrics
                  .filter((m) => m.spark.length)
                  .map((m, i) => (
                    <motion.div key={m.name} className="card row between" {...stagger(3 + i)}>
                      <div>
                        <div className="small muted">{m.name}</div>
                        <div className="stat-sm">{metricValue(m.spark.at(-1), m.unit, d.currency)}</div>
                      </div>
                      <Sparkline values={m.spark} w={140} h={44} />
                    </motion.div>
                  ))}
              </div>
            )}
            {d.slides.map((s, i) => (
              <motion.section key={s.key} className="card" initial={{ opacity: 0, y: 14 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-40px' }}>
                <div className="eyebrow" style={{ color: 'var(--accent-text)', marginBottom: 8 }}>
                  {String(i + 1).padStart(2, '0')} · {s.label}
                </div>
                <Markdown text={s.body} />
              </motion.section>
            ))}
            {d.team.length > 0 && (
              <section>
                <div className="eyebrow" style={{ marginBottom: 10 }}>{tr('Team')}</div>
                <div className="row wrap" style={{ gap: 16 }}>
                  {d.team.map((t) => (
                    <span key={t.name} className="row">
                      <Avatar name={t.name} size={30} />
                      {t.name}
                    </span>
                  ))}
                </div>
              </section>
            )}
            <p className="tiny faint">{tr('Shared from Surge. Read-only.')}</p>
          </>
        )}
      </div>
    </div>
  );
}
