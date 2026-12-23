import { tr } from './i18n';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  Briefcase,
  Camera,
  Check,
  Code,
  Globe,
  Heart,
  Lifebuoy,
  Lightning,
  LinkSimple,
  Megaphone,
  MusicNotes,
  Package,
  Rocket,
  ShoppingCart,
  SquaresFour,
  Star,
  Target,
  Trophy,
  Truck,
  UserPlus,
  Users,
  Wrench,
  X,
  CreditCard,
  PaperPlaneTilt,
  Table as TableIcon,
  Plugs,
} from '@phosphor-icons/react';
import { api, qs, getKinds } from './api';
import { useWs } from './session';
import { date, money, num } from './format';
import { Avatar } from '../ui';

export type FieldType = 'text' | 'long' | 'number' | 'money' | 'percent' | 'rating' | 'date' | 'datetime' | 'select' | 'multi' | 'check' | 'person' | 'link' | 'url' | 'email' | 'phone';
export type Color = 'grey' | 'sky' | 'orchid' | 'blush' | 'navy' | 'green' | 'amber' | 'red';
export type Option = { value: string; color: Color };
export type AppField = { key: string; name: string; type: FieldType; required?: boolean; options?: Option[]; target?: string; hint?: string };
export type View = { kind: 'table' | 'board' | 'calendar' | 'gallery'; group?: string; date?: string };
export type AppType = { id: number; app_id: number; name: string; fields: AppField[]; title_field: string | null; views: View[]; count?: number };
export type AppT = { id: number; name: string; icon: string; color: Color; description: string | null; source: string; template: string | null; position: number; types: AppType[] };
export type Rec = { id: number; type_id: number; data: Record<string, any>; position: number; created_at: string; updated_at: string };
type Ref = { ref: string; kind: string; label: string; title: string; path: string; icon: string };
export type Member = { id: number; name: string; email: string; role: string };

export const ICONS = {
  squares: SquaresFour,
  'user-plus': UserPlus,
  truck: Truck,
  megaphone: Megaphone,
  trophy: Trophy,
  target: Target,
  lifebuoy: Lifebuoy,
  rocket: Rocket,
  briefcase: Briefcase,
  heart: Heart,
  star: Star,
  package: Package,
  globe: Globe,
  book: BookOpen,
  code: Code,
  camera: Camera,
  music: MusicNotes,
  cart: ShoppingCart,
  users: Users,
  wrench: Wrench,
  lightning: Lightning,
  'credit-card': CreditCard,
  'paper-plane': PaperPlaneTilt,
  table: TableIcon,
  plug: Plugs,
} as const;

export const COLORS: Color[] = ['sky', 'orchid', 'blush', 'navy', 'green', 'amber', 'red', 'grey'];

export const TYPE_LABEL: Record<FieldType, string> = {
  text: tr('Short text'),
  long: tr('Long text'),
  number: tr('Number'),
  money: tr('Money'),
  percent: tr('Percent'),
  rating: tr('Rating 0–5'),
  date: tr('Date'),
  datetime: tr('Date and time'),
  select: tr('Single choice'),
  multi: tr('Multiple choice'),
  check: tr('Checkbox'),
  person: tr('Team member'),
  link: tr('Link to records'),
  url: tr('Web link'),
  email: tr('Email'),
  phone: tr('Phone'),
};

export function AppIcon({ icon, color, size = 18, box = 30 }: { icon: string; color: Color; size?: number; box?: number }) {
  const I = ICONS[icon as keyof typeof ICONS] ?? SquaresFour;
  return (
    <span className={`app-icon c-${color}`} style={{ width: box, height: box }}>
      <I size={size} weight="fill" />
    </span>
  );
}

export const useApps = () => {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'apps'], queryFn: () => api.get<AppT[]>(`${base}/apps`) });
};

export const useMembers = () => {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'members'], queryFn: () => api.get<Member[]>(`${base}/members`), staleTime: 60_000 });
};

function useRefs(refs: string[]) {
  const { ws, base } = useWs();
  const key = [...new Set(refs)].sort().join(',');
  return useQuery({
    queryKey: [ws.id, 'records', 'resolve', key],
    queryFn: () => api.get<Record<string, Ref | null>>(`${base}/resolve${qs({ refs: key })}`),
    enabled: !!key,
    staleTime: 30_000,
  }).data ?? {};
}

export const chip = (o?: Option) => (o ? <span className={`chip c-${o.color}`}>{o.value}</span> : null);

export function Stars({ value, onChange, disabled }: { value: number; onChange?: (n: number) => void; disabled?: boolean }) {
  return (
    <span className="stars" role={onChange ? 'radiogroup' : undefined}>
      {[1, 2, 3, 4, 5].map((n) =>
        onChange ? (
          <button key={n} type="button" disabled={disabled} aria-label={`${n}`} className={n <= value ? 'on' : ''} onClick={() => onChange(n === value ? 0 : n)}>
            <Star size={15} weight={n <= value ? 'fill' : 'regular'} />
          </button>
        ) : (
          <Star key={n} size={13} weight={n <= value ? 'fill' : 'regular'} className={n <= value ? 'on' : ''} />
        ),
      )}
    </span>
  );
}

function RefChip({ r, fallback }: { r?: Ref | null; fallback: string }) {
  const { ws } = useWs();
  if (!r) return <span className="chip c-grey">{fallback}</span>;
  return (
    <Link className="chip c-grey ref-chip" to={`/w/${ws.id}/${r.path}`} onClick={(e) => e.stopPropagation()} title={`${r.label}: ${r.title}`}>
      <LinkSimple size={11} /> {r.title}
    </Link>
  );
}

export function Cell({ f, v, refs, members }: { f: AppField; v: any; refs: Record<string, Ref | null>; members: Member[] }) {
  const { ws } = useWs();
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return <span className="faint">—</span>;
  switch (f.type) {
    case 'select':
      return chip(f.options?.find((o) => o.value === v)) ?? <span>{String(v)}</span>;
    case 'multi':
      return <span className="chips">{(v as string[]).map((x) => <span key={x}>{chip(f.options?.find((o) => o.value === x))}</span>)}</span>;
    case 'check':
      return v ? <Check size={15} weight="bold" className="up" /> : <span className="faint">—</span>;
    case 'money':
      return <span className="mono">{money(v, ws.currency)}</span>;
    case 'percent':
      return <span className="mono">{num(v, 1)}%</span>;
    case 'number':
      return <span className="mono">{num(v, 2)}</span>;
    case 'rating':
      return <Stars value={v} />;
    case 'date':
      return <span>{date(v)}</span>;
    case 'datetime':
      return <span>{date(v)} {String(v).slice(11, 16)}</span>;
    case 'person': {
      const m = members.find((x) => x.id === v);
      return m ? (
        <span className="row gap-4">
          <Avatar name={m.name} size={18} /> {m.name}
        </span>
      ) : (
        <span className="faint">{tr('Former member')}</span>
      );
    }
    case 'link':
      return <span className="chips">{(v as string[]).map((r) => <RefChip key={r} r={refs[r]} fallback={r} />)}</span>;
    case 'url':
      return (
        <a href={v} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="truncate">
          {String(v).replace(/^https?:\/\//, '')}
        </a>
      );
    case 'email':
      return <a href={`mailto:${v}`} onClick={(e) => e.stopPropagation()}>{v}</a>;
    case 'long':
      return <span className="truncate muted">{String(v).slice(0, 120)}</span>;
    default:
      return <span>{String(v)}</span>;
  }
}

function LinkPicker({ value, onChange, target, refs, disabled }: { value: string[]; onChange: (v: string[]) => void; target?: string; refs: Record<string, Ref | null>; disabled?: boolean }) {
  const { ws, base } = useWs();
  const kindsQ = useQuery({ queryKey: [ws.id, 'records', 'kinds'], queryFn: () => getKinds<{ key: string; label: string; plural: string; app?: string }>(base), staleTime: 60_000 });
  const [kind, setKind] = useState(target ?? 'task');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const results = useQuery({
    queryKey: [ws.id, 'records', 'find', kind, q],
    queryFn: () => api.get<Ref[]>(`${base}/find${qs({ kind, q })}`),
    enabled: open,
  });
  return (
    <div className="col gap-4">
      <div className="chips">
        {value.map((r) => (
          <span key={r} className="chip c-grey">
            {refs[r]?.title ?? r}
            {!disabled && (
              <button type="button" className="chip-x" onClick={() => onChange(value.filter((x) => x !== r))} aria-label={tr('Remove link')}>
                <X size={10} />
              </button>
            )}
          </span>
        ))}
      </div>
      {!disabled && (
        <div className="row gap-4">
          {!target && (
            <select className="select" style={{ width: 150 }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label={tr('Kind of record')}>
              {kindsQ.data?.map((k) => (
                <option key={k.key} value={k.key}>
                  {k.app ? `${k.app} · ${k.plural}` : k.plural}
                </option>
              ))}
            </select>
          )}
          <div className="grow" style={{ position: 'relative' }}>
            <input className="input" placeholder={tr('Search to link…')} value={q} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => setQ(e.target.value)} />
            {open && !!results.data?.length && (
              <div className="pick-menu">
                {results.data
                  .filter((r) => !value.includes(r.ref))
                  .map((r) => (
                    <button type="button" key={r.ref} onMouseDown={(e) => e.preventDefault()} onClick={() => (onChange([...value, r.ref]), setQ(''))}>
                      <span className="tiny faint">{r.label}</span> {r.title}
                    </button>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function FieldInput({ f, value, set, refs, members, disabled }: { f: AppField; value: any; set: (v: any) => void; refs: Record<string, Ref | null>; members: Member[]; disabled?: boolean }) {
  const id = `af-${f.key}`;
  const common = { id, disabled };
  switch (f.type) {
    case 'long':
      return <textarea className="textarea" rows={4} {...common} value={value ?? ''} onChange={(e) => set(e.target.value)} />;
    case 'number':
    case 'money':
    case 'percent':
      return <input className="input" type="number" step="any" {...common} value={value ?? ''} onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))} />;
    case 'rating':
      return <Stars value={value ?? 0} onChange={(n) => set(n)} disabled={disabled} />;
    case 'date':
      return <input className="input" type="date" {...common} value={value ?? ''} onChange={(e) => set(e.target.value || null)} />;
    case 'datetime':
      return <input className="input" type="datetime-local" {...common} value={value ?? ''} onChange={(e) => set(e.target.value || null)} />;
    case 'select':
      return (
        <select className="select" {...common} value={value ?? ''} onChange={(e) => set(e.target.value || null)}>
          <option value="">—</option>
          {f.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.value}
            </option>
          ))}
        </select>
      );
    case 'multi': {
      const cur: string[] = value ?? [];
      return (
        <div className="chips" id={id}>
          {f.options?.map((o) => (
            <button
              type="button"
              key={o.value}
              disabled={disabled}
              className={`chip c-${o.color} toggle${cur.includes(o.value) ? ' on' : ''}`}
              onClick={() => set(cur.includes(o.value) ? cur.filter((x) => x !== o.value) : [...cur, o.value])}
            >
              {o.value}
            </button>
          ))}
        </div>
      );
    }
    case 'check':
      return (
        <label className="check">
          <input type="checkbox" {...common} checked={!!value} onChange={(e) => set(e.target.checked)} /> {f.name}
        </label>
      );
    case 'person':
      return (
        <select className="select" {...common} value={value ?? ''} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)}>
          <option value="">—</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      );
    case 'link':
      return <LinkPicker value={value ?? []} onChange={set} target={f.target} refs={refs} disabled={disabled} />;
    default:
      return (
        <input
          className="input"
          type={f.type === 'url' ? 'url' : f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text'}
          placeholder={f.type === 'url' ? tr('https://') : undefined}
          {...common}
          value={value ?? ''}
          onChange={(e) => set(e.target.value)}
        />
      );
  }
}

export function useLinkedRefs(fields: AppField[], records: Rec[]) {
  const all = useMemo(() => {
    const out: string[] = [];
    for (const r of records) for (const f of fields) if (f.type === 'link' && Array.isArray(r.data[f.key])) out.push(...r.data[f.key]);
    return out;
  }, [fields, records]);
  return useRefs(all);
}

export function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export const titleOf = (t: AppType, r: Rec) => (t.title_field && r.data[t.title_field]) || `${t.name} #${r.id}`;
