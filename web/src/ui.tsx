import { locale, tr } from './lib/i18n';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { animate, AnimatePresence, motion, useInView, useMotionValue } from 'motion/react';
import { CaretDown, CaretUp, Check, MagnifyingGlass, Trash, Warning, X } from '@phosphor-icons/react';
import { ApiError } from './lib/api';
import { hue, initials } from './lib/format';

export const spring = { type: 'spring', stiffness: 520, damping: 42, mass: 0.8 } as const;
export const soft = { type: 'spring', stiffness: 260, damping: 30 } as const;
export const ease = [0.2, 0, 0, 1] as const;

const rise = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.32, ease } },
  exit: { opacity: 0, y: -4, transition: { duration: 0.15 } },
};

export const stagger = (i: number) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: { delay: Math.min(i, 12) * 0.035, duration: 0.36, ease } },
});

export function Page({ title, sub, actions, children, wide }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <motion.div className={`page${wide ? ' page-wide' : ''}`} {...rise}>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </div>
        {actions && <div className="row wrap">{actions}</div>}
      </div>
      {children}
    </motion.div>
  );
}

export type Tone = 'volt' | 'green' | 'red' | 'amber' | 'blue' | 'violet' | 'grey';

export function Badge({ tone = 'grey', children, plain }: { tone?: Tone; children: ReactNode; plain?: boolean }) {
  return <span className={`badge${plain ? ' plain' : ''}${tone === 'grey' ? '' : ` t-${tone}`}`}>{children}</span>;
}

export function StatusBadge({ map, value }: { map: Record<string, [string, Tone]>; value: string }) {
  const [label, tone] = map[value] ?? [value, 'grey'];
  return <Badge tone={tone}>{label}</Badge>;
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="seg" role="tablist">
      {options.map(([v, label]) => (
        <button key={v} role="tab" aria-selected={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {v === value && <motion.div layoutId={`seg-${id}`} className="pill" transition={spring} />}
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="tabs" role="tablist">
      {options.map(([v, label]) => (
        <button key={v} role="tab" aria-selected={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
          {v === value && <motion.div layoutId={`tab-${id}`} className="bar" transition={spring} />}
        </button>
      ))}
    </div>
  );
}

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
}

export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  useEscape(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
          <motion.aside
            className="sheet"
            role="dialog"
            aria-modal="true"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1, transition: soft }}
            exit={{ x: 30, opacity: 0, transition: { duration: 0.16 } }}
          >
            <div className="sheet-head">
              <h2 className="grow truncate">{title}</h2>
              <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label={tr('Close')}>
                <X size={16} />
              </button>
            </div>
            <div className="sheet-body">{children}</div>
            {footer && <div className="sheet-foot">{footer}</div>}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

export function Dialog({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  useEscape(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
          <motion.div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            initial={{ opacity: 0, scale: 0.97, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: spring }}
            exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
          >
            {children}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

type Toast = { id: number; text: string; bad?: boolean };
const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, bad?: boolean) => {
    const id = Date.now() + Math.random();
    setItems((t) => [...t.slice(-2), { id, text, bad }]);
    setTimeout(() => setItems((t) => t.filter((x) => x.id !== id)), 2800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        <AnimatePresence>
          {items.map((t) => (
            <motion.div key={t.id} layout className={`toast${t.bad ? ' bad' : ''}`} initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1, transition: spring }} exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}>
              {t.bad ? <Warning size={16} weight="bold" /> : <Check size={16} weight="bold" />}
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

export function ConfirmButton({ onConfirm, label = 'Delete', busy }: { onConfirm: () => void; label?: string; busy?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className={`btn btn-danger${armed ? ' armed' : ''}`} disabled={busy} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      <Trash size={14} />
      <motion.span key={String(armed)} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}>
        {armed ? tr('Click again to confirm') : label}
      </motion.span>
    </button>
  );
}

export function Field({ label, error, hint, children, htmlFor }: { label: string; error?: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className={`field${error ? ' bad' : ''}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      <AnimatePresence initial={false}>
        {error ? (
          <motion.span className="err" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            {error}
          </motion.span>
        ) : hint ? (
          <span className="hint">{hint}</span>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function fieldErrors(error: unknown) {
  const map: Record<string, string> = {};
  if (error instanceof ApiError) for (const f of error.fields) map[f.path.split('.')[0]] ??= f.message;
  return map;
}

export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <motion.div className="row small" style={{ color: 'var(--red)' }} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}>
      <Warning size={14} weight="bold" />
      {(error as Error).message}
    </motion.div>
  );
}

export function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <motion.div className="empty" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }}>
      <div className="art">{icon}</div>
      <h3>{title}</h3>
      {text && <p className="small" style={{ maxWidth: 360 }}>{text}</p>}
      {action}
    </motion.div>
  );
}

export function Skeleton({ rows = 5, h = 38 }: { rows?: number; h?: number }) {
  return (
    <div className="col">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: h, opacity: 1 - i * 0.13 }} />
      ))}
    </div>
  );
}

export function Avatar({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <span className="avatar" title={name} style={{ background: hue(name), width: size, height: size, fontSize: size * 0.42 }}>
      {initials(name)}
    </span>
  );
}

export function SearchBox({ value, onChange, placeholder = tr('Search') }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => {
    setV(value);
  }, [value]);
  useEffect(() => {
    const t = setTimeout(() => v !== value && onChange(v), 220);
    return () => clearTimeout(t);
  }, [v]);
  return (
    <div className="search">
      <MagnifyingGlass size={14} />
      <input className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
}

export function SortTh({ label, k, sort, onSort, right }: { label: string; k: string; sort: string; onSort: (s: string) => void; right?: boolean }) {
  const on = sort.replace(/^-/, '') === k;
  const desc = sort.startsWith('-');
  return (
    <th className={right ? 'r' : ''} aria-sort={on ? (desc ? 'descending' : 'ascending') : 'none'}>
      <button onClick={() => onSort(on && !desc ? `-${k}` : k)}>
        {label}
        {on && (desc ? <CaretDown size={11} weight="bold" /> : <CaretUp size={11} weight="bold" />)}
      </button>
    </th>
  );
}

export function Counter({ value, format = (n: number) => Math.round(n).toLocaleString(locale) }: { value: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const mv = useMotionValue(0);
  const inView = useInView(ref, { once: true });
  useEffect(() => {
    if (!inView) return;
    const c = animate(mv, value, { duration: 0.9, ease });
    return c.stop;
  }, [value, inView, mv]);
  useEffect(() => mv.on('change', (v) => ref.current && (ref.current.textContent = format(v))), [mv, format]);
  return <span ref={ref}>{format(0)}</span>;
}

export function Sparkline({ values, w = 120, h = 34, color = 'var(--accent)', fill = true }: { values: number[]; w?: number; h?: number; color?: string; fill?: boolean }) {
  const id = useId();
  if (values.length < 2) return <svg width={w} height={h} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)]);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <motion.path d={`${d} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.4 } }} />}
      <motion.path d={d} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1, transition: { duration: 0.9, ease } }} />
      <motion.circle cx={pts.at(-1)![0]} cy={pts.at(-1)![1]} r={2.8} fill={color} initial={{ scale: 0 }} animate={{ scale: 1, transition: { delay: 0.85, ...spring } }} />
    </svg>
  );
}

export function Ring({ value, size = 44, stroke = 4, children }: { value: number; size?: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  const color = v >= 70 ? 'var(--accent)' : v >= 45 ? 'var(--amber)' : 'var(--text-3)';
  return (
    <div style={{ position: 'relative', width: size, height: size, flex: 'none' }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--active)" strokeWidth={stroke} fill="none" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - v / 100), transition: { duration: 0.9, ease } }} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', font: '600 12px var(--font-mono)' }}>{children}</div>
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="bar-track">
      <motion.div className="bar-fill" initial={{ width: 0 }} animate={{ width: `${Math.max(0, Math.min(100, value))}%`, transition: { duration: 0.8, ease } }} />
    </div>
  );
}

export function Bars({ data, h = 160, format }: { data: { label: string; a: number; b?: number }[]; h?: number; format: (n: number) => string }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b ?? 0]));
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${data.length}, 1fr)`, gap: 6, height: h + 22, alignItems: 'end' }}>
      {data.map((d, i) => (
        <div key={d.label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, position: 'relative' }} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
          <AnimatePresence>
            {hover === i && (
              <motion.div className="tiny mono" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} style={{ position: 'absolute', bottom: h + 26, whiteSpace: 'nowrap', background: 'var(--text)', color: 'var(--bg)', padding: '3px 7px', borderRadius: 6, zIndex: 2 }}>
                {format(d.a)}
                {d.b !== undefined && ` / ${format(d.b)}`}
              </motion.div>
            )}
          </AnimatePresence>
          <div style={{ display: 'flex', gap: 3, alignItems: 'flex-end', height: h, width: '100%', justifyContent: 'center' }}>
            {[d.a, d.b].map((v, j) =>
              v === undefined ? null : (
                <motion.div
                  key={j}
                  style={{ width: d.b === undefined ? '62%' : '38%', borderRadius: 5, background: j ? 'var(--line-strong)' : 'var(--accent)', originY: 1, opacity: hover === null || hover === i ? 1 : 0.45 }}
                  initial={{ height: 0 }}
                  animate={{ height: Math.max(2, (v / max) * h), transition: { delay: i * 0.03, ...soft } }}
                />
              ),
            )}
          </div>
          <span className="tiny faint">{d.label}</span>
        </div>
      ))}
    </div>
  );
}
