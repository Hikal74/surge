import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { CaretLeft, CaretRight, Play, X } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useInvalidate } from '../lib/data';
import { useWs } from '../lib/session';
import { Markdown } from '../md';
import { Logo } from './Auth';
import { Page, Skeleton, ease } from '../ui';

type Slide = { key: string; label: string; position: number; body: string; updated_at: string | null };

const HINTS: Record<string, string> = {
  problem: tr('Who has the problem, how often, and what it costs them. Use a real quote.'),
  solution: tr('What you do, in one sentence. Show, do not tell.'),
  why_now: tr('What changed that makes this possible or urgent today?'),
  market: tr('How many customers could pay, and how much. Bottom-up beats top-down.'),
  product: tr('Screens, a demo link, or how it works in 3 steps.'),
  model: tr('Who pays, how much, how often. Unit economics if you have them.'),
  traction: tr('Numbers with dates: users, revenue, pilots, growth rate.'),
  competition: tr('Alternatives customers use today and why you win.'),
  team: tr('Why this team will win. Relevant experience only.'),
  ask: tr('How much, what it buys, which milestones it gets you to.'),
};

function Present({ slides, start, onClose }: { slides: Slide[]; start: number; onClose: () => void }) {
  const { ws } = useWs();
  const [i, setI] = useState(start);
  const [dir, setDir] = useState(1);
  const go = (n: number) => {
    const next = Math.max(0, Math.min(slides.length - 1, i + n));
    setDir(n);
    setI(next);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (['ArrowRight', ' ', 'PageDown'].includes(e.key)) (e.preventDefault(), go(1));
      if (['ArrowLeft', 'PageUp'].includes(e.key)) (e.preventDefault(), go(-1));
    };
    window.addEventListener('keydown', h);
    document.documentElement.requestFullscreen?.().catch(() => {});
    return () => {
      window.removeEventListener('keydown', h);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  });
  const s = slides[i];
  return (
    <motion.div
      role="dialog"
      aria-label={tr('Presentation')}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      style={{ position: 'fixed', inset: 0, zIndex: 100, background: '#0d1e4c', color: '#f4ebf1', display: 'grid', gridTemplateRows: 'auto 1fr auto' }}
    >
      <div className="row between" style={{ padding: '18px 28px' }}>
        <span style={{ color: '#f4ebf1' }}>
          <Logo size={22} />
        </span>
        <span style={{ color: '#a9b6cb', fontSize: 14 }}>{ws.name}</span>
        <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label={tr('Close')} style={{ color: '#f4ebf1' }}>
          <X size={18} />
        </button>
      </div>
      <div style={{ overflow: 'hidden', display: 'grid', placeItems: 'center', padding: '0 8vw' }} onClick={() => go(1)}>
        <AnimatePresence mode="wait" custom={dir}>
          <motion.div
            key={s.key}
            initial={{ opacity: 0, x: dir * 60, filter: 'blur(6px)' }}
            animate={{ opacity: 1, x: 0, filter: 'blur(0px)', transition: { duration: 0.42, ease } }}
            exit={{ opacity: 0, x: dir * -60, filter: 'blur(6px)', transition: { duration: 0.2 } }}
            style={{ width: 'min(1100px, 100%)' }}
          >
            <div style={{ color: '#e5c9d7', font: '600 15px var(--font-mono)', letterSpacing: '.1em', textTransform: 'uppercase', marginBottom: 22 }}>
              {String(i + 1).padStart(2, '0')} · {s.label}
            </div>
            {s.key === slides[0].key && !s.body.trim() ? (
              <h1 style={{ fontSize: 'clamp(40px, 7vw, 96px)', lineHeight: 1, color: '#fff' }}>{ws.name}</h1>
            ) : (
              <div className="present-body" style={{ fontSize: 'clamp(20px, 2.4vw, 34px)', lineHeight: 1.4 }}>
                <Markdown text={s.body || '—'} />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="row" style={{ padding: '18px 28px', gap: 16 }}>
        <button className="btn btn-ghost btn-icon" onClick={() => go(-1)} disabled={i === 0} aria-label={tr('Previous')} style={{ color: '#f4ebf1' }}>
          <CaretLeft size={18} />
        </button>
        <div style={{ flex: 1, height: 3, background: 'rgba(255,255,255,0.1)', borderRadius: 3, overflow: 'hidden' }}>
          <motion.div style={{ height: '100%', background: '#e5c9d7' }} animate={{ width: `${((i + 1) / slides.length) * 100}%` }} transition={{ duration: 0.35, ease }} />
        </div>
        <span className="mono" style={{ color: '#a9b6cb', fontSize: 13 }}>
          {i + 1}/{slides.length}
        </span>
        <button className="btn btn-ghost btn-icon" onClick={() => go(1)} disabled={i === slides.length - 1} aria-label={tr('Next')} style={{ color: '#f4ebf1' }}>
          <CaretRight size={18} />
        </button>
      </div>
      <style>{`.present-body .md h1,.present-body .md h2,.present-body .md h3{color:#f4ebf1;font-size:1.6em;margin:0 0 .4em}.present-body .md p,.present-body .md li{color:#dfe4ee;font-size:1em}.present-body .md strong{color:#e5c9d7}`}</style>
    </motion.div>
  );
}

export function Pitch() {
  const { base, canEdit, ws } = useWs();
  const invalidate = useInvalidate();
  const slides = useQuery({ queryKey: [ws.id, 'slides'], queryFn: () => api.get<Slide[]>(`${base}/slides`) });
  const [sel, setSel] = useState('problem');
  const [draft, setDraft] = useState('');
  const [presenting, setPresenting] = useState<number | null>(null);
  const current = slides.data?.find((s) => s.key === sel);
  useEffect(() => {
    setDraft(current?.body ?? '');
  }, [current?.key, current?.body]);
  const save = useMutation({ mutationFn: (v: { key: string; body: string }) => api.put(`${base}/slides/${v.key}`, { body: v.body }), onSuccess: () => invalidate('slides') });
  const { mutate } = save;
  const savedBody = current?.body;
  useEffect(() => {
    if (savedBody === undefined || draft === savedBody || !canEdit) return;
    const t = setTimeout(() => mutate({ key: sel, body: draft }), 700);
    return () => clearTimeout(t);
  }, [draft, savedBody, canEdit, mutate, sel]);
  const pick = (key: string) => {
    if (current && canEdit && draft !== current.body) mutate({ key: current.key, body: draft });
    setSel(key);
  };
  if (!slides.data) return <div className="page"><Skeleton rows={5} h={60} /></div>;
  const filled = slides.data.filter((s) => s.body.trim()).length;
  const deck = slides.data.filter((s) => s.body.trim());
  return (
    <Page
      wide
      title={tr('Pitch')}
      sub={tr('The classic 10-slide story. {0} of 10 written. Investors read it in under 3 minutes, so keep every slide short.', filled)}
      actions={
        <button className="btn btn-primary" onClick={() => setPresenting(0)} disabled={!deck.length}>
          <Play size={14} weight="fill" />{' '}{tr('Present')}</button>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 260px) 1fr', gap: 16 }} className="pitch-grid">
        <div className="col" style={{ gap: 4 }}>
          {slides.data.map((s, i) => (
            <button key={s.key} onClick={() => pick(s.key)} className="nav-item" style={{ border: 0, background: 'none', width: '100%', textAlign: 'left', position: 'relative' }}>
              {sel === s.key && <motion.div layoutId="slide-pill" className="nav-pill" />}
              <span className="mono tiny faint" style={{ width: 18 }}>
                {String(i + 1).padStart(2, '0')}
              </span>
              <span className="grow">{s.label}</span>
              <span style={{ width: 7, height: 7, borderRadius: 7, background: s.body.trim() ? 'var(--accent)' : 'var(--line-strong)' }} />
            </button>
          ))}
        </div>
        {current && (
          <div className="grid g2" style={{ alignItems: 'start' }}>
            <div className="card col" style={{ gap: 10 }}>
              <div className="row between">
                <h3 style={{ margin: 0 }}>{current.label}</h3>
                <span className="tiny faint">{save.isPending ? tr('Saving…') : draft === current.body ? tr('Saved') : tr('Editing')}</span>
              </div>
              <p className="small muted">{HINTS[current.key]}</p>
              <textarea
                className="textarea"
                rows={14}
                value={draft}
                readOnly={!canEdit}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={tr('# Headline\n\n- Point one\n- Point two\n\n**Bold** for the number that matters')}
                aria-label={tr('{0} slide', current.label)}
                style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}
              />
              <span className="tiny faint">{tr('Markdown: # heading, - list, **bold**, [link](https://…)')}</span>
            </div>
            <div className="col" style={{ gap: 10 }}>
              <div className="eyebrow">{tr('Preview')}</div>
              <motion.div
                key={current.key}
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                style={{ aspectRatio: '16 / 9', background: '#0d1e4c', color: '#f4ebf1', borderRadius: 14, padding: '7% 8%', overflow: 'hidden', boxShadow: 'var(--shadow-lg)', cursor: 'pointer' }}
                onClick={() => deck.length && setPresenting(Math.max(0, deck.findIndex((d) => d.key === current.key)))}
              >
                <div style={{ color: '#e5c9d7', font: '600 10px var(--font-mono)', letterSpacing: '.1em', textTransform: 'uppercase', marginBottom: 10 }}>{current.label}</div>
                <div className="present-mini" style={{ fontSize: 12 }}>
                  <Markdown text={draft || '—'} />
                </div>
              </motion.div>
            </div>
          </div>
        )}
      </div>
      <AnimatePresence>{presenting !== null && <Present slides={deck} start={presenting} onClose={() => setPresenting(null)} />}</AnimatePresence>
      <style>{`.present-mini .md h1,.present-mini .md h2{color:#f4ebf1;font-size:20px;margin:0 0 8px}.present-mini .md p,.present-mini .md li{color:#d6dcea;font-size:12.5px;margin:4px 0}.present-mini .md strong{color:#e5c9d7}@media (max-width: 900px){.pitch-grid{grid-template-columns:1fr !important}}`}</style>
    </Page>
  );
}
