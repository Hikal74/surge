import { locale, tr } from '../lib/i18n';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CaretLeft, CaretRight, Plus } from '@phosphor-icons/react';
import { useList } from '../lib/data';
import { useWs } from '../lib/session';
import { time, today } from '../lib/format';
import { EVENT_KIND, opts } from '../lib/meta';
import { EntitySheet, useSheet, type F } from '../entity';
import { Page, Seg, ease } from '../ui';

type Event = { id: number; title: string; kind: string; starts_at: string; ends_at: string | null; location: string | null; notes: string | null };
type Item = { key: string; day: string; title: string; tone: string; at?: string; open: () => void };

const FIELDS: F[] = [
  { name: 'title', label: tr('Title') },
  { name: 'kind', label: tr('Type'), type: 'select', options: opts(EVENT_KIND) },
  { name: 'starts_at', label: tr('Starts'), type: 'datetime', half: true },
  { name: 'ends_at', label: tr('Ends'), type: 'datetime', half: true },
  { name: 'location', label: tr('Where'), placeholder: tr('Address or video link') },
  { name: 'notes', label: tr('Notes'), type: 'textarea' },
];

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TONE: Record<string, string> = { volt: 'var(--accent)', blue: 'var(--blue)', red: 'var(--red)', amber: 'var(--amber)', violet: 'var(--violet)', green: 'var(--green)', grey: 'var(--text-3)' };

export function Calendar() {
  const { canEdit, ws } = useWs();
  const nav = useNavigate();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [dir, setDir] = useState(0);
  const [show, setShow] = useState<'all' | 'events'>('all');
  const events = useList<Event>('events', { sort: 'starts_at' });
  const tasks = useList<{ id: number; title: string; due_on: string | null; status: string }>('tasks', { status: 'todo,doing' });
  const milestones = useList<{ id: number; title: string; due_on: string | null }>('milestones');
  const investors = useList<{ id: number; name: string; next_on: string | null; next_step: string | null }>('investors');
  const sheet = useSheet(events.data?.items, { kind: 'meeting', starts_at: `${today()}T10:00` });

  const items = (() => {
    const all: Item[] = [];
    for (const e of events.data?.items ?? []) all.push({ key: `e${e.id}`, day: e.starts_at.slice(0, 10), at: e.starts_at, title: e.title, tone: EVENT_KIND[e.kind]?.[1] ?? 'grey', open: () => sheet.edit(e.id) });
    if (show === 'all') {
      for (const t of tasks.data?.items ?? []) if (t.due_on) all.push({ key: `t${t.id}`, day: t.due_on, title: t.title, tone: 'grey', open: () => nav(`../roadmap?open=${t.id}`, { relative: 'path' }) });
      for (const m of milestones.data?.items ?? []) if (m.due_on) all.push({ key: `m${m.id}`, day: m.due_on, title: `◆ ${m.title}`, tone: 'violet', open: () => nav('../roadmap', { relative: 'path' }) });
      for (const i of investors.data?.items ?? []) if (i.next_on) all.push({ key: `i${i.id}`, day: i.next_on, title: `${i.name}${i.next_step ? `: ${i.next_step}` : ''}`, tone: 'amber', open: () => nav(`../investors?open=${i.id}`, { relative: 'path' }) });
    }
    const map = new Map<string, Item[]>();
    for (const it of all) map.set(it.day, [...(map.get(it.day) ?? []), it]);
    return map;
  })();

  const start = new Date(cursor);
  start.setDate(1 - ((cursor.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
  const shift = (n: number) => {
    setDir(n);
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + n, 1));
  };
  const t = today();
  const title = cursor.toLocaleDateString(locale, { month: 'long', year: 'numeric' });

  return (
    <Page
      wide
      title={tr('Calendar')}
      sub={
        <span>{tr('Meetings, deadlines, follow-ups and due dates together. Subscribe from Google or Apple Calendar in')}{' '}<a href={`/w/${ws.id}/settings`}>{tr('settings')}</a>.
        </span>
      }
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => sheet.create()}>
            <Plus size={14} weight="bold" />{' '}{tr('Event')}</button>
        )
      }
    >
      <div className="row between wrap" style={{ marginBottom: 14 }}>
        <div className="row">
          <button className="btn btn-icon" onClick={() => shift(-1)} aria-label={tr('Previous month')}>
            <CaretLeft size={14} />
          </button>
          <button className="btn btn-icon" onClick={() => shift(1)} aria-label={tr('Next month')}>
            <CaretRight size={14} />
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => (setDir(0), setCursor(new Date(new Date().getFullYear(), new Date().getMonth(), 1)))}>{tr('Today')}</button>
          <h2 style={{ margin: '0 0 0 6px', minWidth: 200 }}>{title}</h2>
        </div>
        <Seg
          value={show}
          onChange={setShow}
          options={[
            ['all', tr('Everything')],
            ['events', tr('Events only')],
          ]}
        />
      </div>
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: '1px solid var(--line)' }}>
          {[tr('Mon'), tr('Tue'), tr('Wed'), tr('Thu'), tr('Fri'), tr('Sat'), tr('Sun')].map((d) => (
            <div key={d} className="eyebrow" style={{ padding: '10px 12px' }}>
              {d}
            </div>
          ))}
        </div>
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <motion.div
            key={title}
            custom={dir}
            initial={{ opacity: 0, x: dir * 30 }}
            animate={{ opacity: 1, x: 0, transition: { duration: 0.28, ease } }}
            exit={{ opacity: 0, x: dir * -30, transition: { duration: 0.16 } }}
            style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gridAutoRows: 'minmax(108px, 1fr)' }}
          >
            {days.map((d, i) => {
              const key = iso(d);
              const list = items.get(key) ?? [];
              const out = d.getMonth() !== cursor.getMonth();
              return (
                <div
                  key={key}
                  onDoubleClick={() => canEdit && sheet.create({ starts_at: `${key}T10:00` })}
                  style={{ borderRight: i % 7 < 6 ? '1px solid var(--line)' : undefined, borderBottom: i < 35 ? '1px solid var(--line)' : undefined, padding: 6, minWidth: 0, background: out ? 'var(--bg)' : undefined }}
                >
                  <div className="row between" style={{ marginBottom: 4 }}>
                    <span
                      className="mono small"
                      style={{
                        width: 24,
                        height: 24,
                        display: 'grid',
                        placeItems: 'center',
                        borderRadius: 7,
                        color: key === t ? 'var(--on-accent)' : out ? 'var(--text-3)' : 'var(--text-2)',
                        background: key === t ? 'var(--accent)' : undefined,
                        fontWeight: key === t ? 700 : 400,
                      }}
                    >
                      {d.getDate()}
                    </span>
                  </div>
                  <div className="col" style={{ gap: 3 }}>
                    {list.slice(0, 3).map((it) => (
                      <button
                        key={it.key}
                        onClick={it.open}
                        className="truncate"
                        title={it.title}
                        style={{ textAlign: 'left', border: 0, cursor: 'pointer', borderRadius: 6, padding: '2px 6px', fontSize: 12, background: 'var(--active)', color: 'var(--text)', borderLeft: `2.5px solid ${TONE[it.tone]}` }}
                      >
                        {it.at && <span className="mono faint">{time(it.at)} </span>}
                        {it.title}
                      </button>
                    ))}
                    {list.length > 3 && <span className="tiny faint" style={{ paddingLeft: 6 }}>+{list.length - 3}{' '}{tr('more')}</span>}
                  </div>
                </div>
              );
            })}
          </motion.div>
        </AnimatePresence>
      </div>
      <p className="tiny faint" style={{ marginTop: 10 }}>{tr('Double-click a day to add an event.')}</p>
      <EntitySheet module="events" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={FIELDS} title={[tr('New event'), tr('Event')]} />
    </Page>
  );
}
