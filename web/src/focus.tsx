import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { canNotify } from './lib/reminders';
import { tr } from './lib/i18n';

export function Focus() {
  const [mode, setMode] = useState<'focus' | 'break'>('focus');
  const total = mode === 'focus' ? 25 * 60 : 5 * 60;
  const [left, setLeft] = useState(total);
  const [run, setRun] = useState(false);
  useEffect(() => {
    setLeft(total);
  }, [total]);
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => clearInterval(t);
  }, [run]);
  useEffect(() => {
    if (left > 0 || !run) return;
    setRun(false);
    if (canNotify()) new Notification(mode === 'focus' ? tr('Focus block done') : tr('Break over'), { body: mode === 'focus' ? tr('Take five.') : tr('Back to it.'), icon: '/icon-192.png' });
    setMode(mode === 'focus' ? 'break' : 'focus');
  }, [left, run, mode]);
  const r = 62;
  const c = 2 * Math.PI * r;
  return (
    <div className="col" style={{ height: '100%', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <div style={{ position: 'relative', width: 150, height: 150 }}>
        <svg width="150" height="150" viewBox="0 0 150 150" style={{ transform: 'rotate(-90deg)' }}>
          <circle cx="75" cy="75" r={r} fill="none" stroke="var(--active)" strokeWidth="7" />
          <motion.circle cx="75" cy="75" r={r} fill="none" stroke={mode === 'focus' ? 'var(--accent)' : 'var(--blue)'} strokeWidth="7" strokeLinecap="round" strokeDasharray={c} animate={{ strokeDashoffset: c * (1 - left / total) }} transition={{ duration: 0.4 }} />
        </svg>
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
          <div style={{ textAlign: 'center' }}>
            <div className="mono" style={{ fontSize: 30, fontWeight: 600 }}>
              {String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}
            </div>
            <div className="tiny faint">{mode === 'focus' ? tr('Focus') : tr('Break')}</div>
          </div>
        </div>
      </div>
      <div className="row">
        <button className="btn btn-primary btn-sm" onClick={() => setRun(!run)}>
          {run ? tr('Pause') : left < total ? tr('Resume') : tr('Start')}
        </button>
        <button className="btn btn-sm" onClick={() => (setRun(false), setLeft(total))}>{tr('Reset')}</button>
      </div>
    </div>
  );
}
