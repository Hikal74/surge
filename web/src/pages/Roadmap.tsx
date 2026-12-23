import { tr } from '../lib/i18n';
import { useState } from 'react';
import { motion } from 'motion/react';
import { Flag, Kanban, Plus } from '@phosphor-icons/react';
import { useGet, useList, useSave } from '../lib/data';
import { useWs } from '../lib/session';
import { date, isLate, relDay } from '../lib/format';
import { MILESTONE, opts, PRIORITY, TASK_STATUS } from '../lib/meta';
import { Board, positionBetween } from '../board';
import { CsvButtons } from '../csv';
import { EntitySheet, useSheet, type F } from '../entity';
import { Avatar, Badge, Empty, Page, Progress, SearchBox, Seg, Skeleton, SortTh, StatusBadge, stagger } from '../ui';

type Task = { id: number; title: string; notes: string | null; status: string; priority: number; due_on: string | null; milestone_id: number | null; milestone: string | null; assignee_id: number | null; assignee: string | null; position: number };
type Milestone = { id: number; title: string; description: string | null; due_on: string | null; status: string; tasks: number; done: number };
export type Member = { id: number; name: string; email: string; role: string };

const MS_FIELDS: F[] = [
  { name: 'title', label: tr('Milestone') },
  { name: 'description', label: tr('What does done look like?'), type: 'textarea', rows: 3 },
  { name: 'due_on', label: tr('Due'), type: 'date', half: true },
  { name: 'status', label: tr('Status'), type: 'select', options: opts(MILESTONE), half: true },
];

export function Roadmap() {
  const { canEdit } = useWs();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [q, setQ] = useState('');
  const [ms, setMs] = useState('all');
  const [sort, setSort] = useState('position');
  const tasks = useList<Task>('tasks', { q, milestone: ms === 'all' ? undefined : ms, sort: view === 'board' ? 'position' : sort });
  const milestones = useList<Milestone>('milestones');
  const members = useGet<Member[]>('/members');
  const sheet = useSheet(tasks.data?.items, { status: 'todo', priority: 0, milestone_id: ms !== 'all' && ms !== 'none' ? Number(ms) : null });
  const [msRow, setMsRow] = useState<Milestone | null | 'new'>(null);
  const move = useSave('tasks', { quiet: true, also: ['milestones'] });
  const items = tasks.data?.items ?? [];
  const fields: F[] = [
    { name: 'title', label: tr('Task') },
    { name: 'status', label: tr('Status'), type: 'select', options: opts(TASK_STATUS), half: true },
    { name: 'priority', label: tr('Priority'), type: 'select', options: PRIORITY.map(([l], i) => [i, l]), half: true },
    { name: 'due_on', label: tr('Due'), type: 'date', half: true },
    { name: 'assignee_id', label: tr('Owner'), type: 'select', nullable: true, options: members.data?.filter((m) => m.role !== 'viewer').map((m) => [m.id, m.name]) ?? [], half: true },
    { name: 'milestone_id', label: tr('Milestone'), type: 'select', nullable: true, options: milestones.data?.items.map((m) => [m.id, m.title]) ?? [] },
    { name: 'notes', label: tr('Notes'), type: 'textarea', rows: 5 },
  ];
  return (
    <Page
      wide
      title={tr('Roadmap')}
      sub={tr('Milestones keep you honest about dates. Tasks get them done.')}
      actions={
        <>
          <CsvButtons module="tasks" columns="title, status, priority, due_on, notes" />
          {canEdit && (
            <button className="btn btn-primary" onClick={() => sheet.create()}>
              <Plus size={14} weight="bold" />{' '}{tr('Task')}</button>
          )}
        </>
      }
    >
      <div className="row" style={{ gap: 12, overflowX: 'auto', paddingBottom: 6, marginBottom: 18 }}>
        {milestones.data?.items.map((m, i) => (
          <motion.button
            key={m.id}
            {...stagger(i)}
            className="card card-link col"
            style={{ border: 0, textAlign: 'left', minWidth: 230, gap: 10, display: 'flex', boxShadow: ms === String(m.id) ? '0 0 0 1.5px var(--accent), var(--shadow)' : undefined }}
            onClick={() => setMs(ms === String(m.id) ? 'all' : String(m.id))}
            onDoubleClick={() => canEdit && setMsRow(m)}
          >
            <div className="row between">
              <StatusBadge map={MILESTONE} value={m.status} />
              {m.due_on && <span className={`tiny mono ${isLate(m.due_on) && m.status !== 'done' ? 'down' : 'faint'}`}>{m.status === 'done' ? date(m.due_on) : relDay(m.due_on)}</span>}
            </div>
            <div style={{ fontWeight: 600 }} className="truncate">
              {m.title}
            </div>
            <Progress value={m.tasks ? (m.done / m.tasks) * 100 : 0} />
            <div className="row between tiny faint">
              <span>
                {m.done}/{m.tasks}{' '}{tr('tasks')}</span>
              {canEdit && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => (e.stopPropagation(), setMsRow(m))}
                  onKeyDown={(e) => e.key === 'Enter' && (e.stopPropagation(), setMsRow(m))}
                  style={{ textDecoration: 'underline' }}
                >{tr('Edit')}</span>
              )}
            </div>
          </motion.button>
        ))}
        {canEdit && (
          <button className="card card-link col" style={{ border: '1px dashed var(--line-strong)', boxShadow: 'none', minWidth: 170, display: 'grid', placeItems: 'center', color: 'var(--text-2)', cursor: 'pointer' }} onClick={() => setMsRow('new')}>
            <span className="row small">
              <Flag size={14} />{' '}{tr('New milestone')}</span>
          </button>
        )}
      </div>

      <div className="row wrap between" style={{ marginBottom: 14 }}>
        <Seg
          value={view}
          onChange={setView}
          options={[
            ['board', tr('Board')],
            ['list', tr('List')],
          ]}
        />
        <div className="row wrap">
          {ms !== 'all' && (
            <button className="btn btn-sm" onClick={() => setMs('all')}>{tr('Clear milestone filter ✕')}</button>
          )}
          <SearchBox value={q} onChange={setQ} placeholder={tr('Search tasks')} />
        </div>
      </div>

      {tasks.isLoading ? (
        <Skeleton rows={4} h={60} />
      ) : view === 'board' ? (
        <Board
          lanes={Object.entries(TASK_STATUS).map(([key, [label, tone]]) => ({ key, label, tone }))}
          items={items}
          laneOf={(t) => t.status}
          disabled={!canEdit}
          onOpen={(t) => sheet.edit(t.id)}
          onAdd={(status) => sheet.create({ status })}
          onMove={(t, status, before) => {
            const lane = items.filter((x) => x.status === status && x.id !== t.id);
            move.mutate({ id: t.id, status, position: positionBetween(lane, before) });
          }}
          render={(t) => (
            <div className="col" style={{ gap: 8 }}>
              <span style={{ fontWeight: 500, textDecoration: t.status === 'done' ? 'line-through' : undefined, color: t.status === 'done' ? 'var(--text-3)' : undefined }}>{t.title}</span>
              <div className="row wrap gap-4">
                {t.priority > 0 && <Badge tone={PRIORITY[t.priority][1]}>{PRIORITY[t.priority][0]}</Badge>}
                {t.milestone && <Badge plain>{t.milestone}</Badge>}
                <span className="grow" />
                {t.due_on && <span className={`tiny mono ${isLate(t.due_on) && t.status !== 'done' ? 'down' : 'faint'}`}>{t.status === 'done' ? date(t.due_on) : relDay(t.due_on)}</span>}
                {t.assignee && <Avatar name={t.assignee} size={20} />}
              </div>
            </div>
          )}
        />
      ) : items.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <SortTh label={tr('Task')} k="title" sort={sort} onSort={setSort} />
                <th>{tr('Status')}</th>
                <SortTh label={tr('Priority')} k="-priority" sort={sort} onSort={setSort} />
                <th>{tr('Milestone')}</th>
                <th>{tr('Owner')}</th>
                <SortTh label={tr('Due')} k="due_on" sort={sort} onSort={setSort} right />
              </tr>
            </thead>
            <tbody>
              {items.map((t, i) => (
                <motion.tr key={t.id} {...stagger(i)} onClick={() => sheet.edit(t.id)}>
                  <td style={{ fontWeight: 500 }}>{t.title}</td>
                  <td>
                    <StatusBadge map={TASK_STATUS} value={t.status} />
                  </td>
                  <td>{t.priority > 0 ? <Badge tone={PRIORITY[t.priority][1]}>{PRIORITY[t.priority][0]}</Badge> : <span className="faint">—</span>}</td>
                  <td className="muted">{t.milestone ?? '—'}</td>
                  <td>{t.assignee ? <span className="row small"><Avatar name={t.assignee} size={20} />{t.assignee}</span> : <span className="faint">—</span>}</td>
                  <td className={`r mono small ${isLate(t.due_on) && t.status !== 'done' ? 'down' : 'muted'}`}>{date(t.due_on)}</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {!tasks.isLoading && items.length === 0 && view === 'list' && <Empty icon={<Kanban size={26} />} title={tr('No tasks')} text={tr('Break the next milestone into tasks you can finish in a day.')} />}

      <EntitySheet module="tasks" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={fields} title={[tr('New task'), tr('Task')]} also={['milestones']} />
      <EntitySheet
        module="milestones"
        open={msRow !== null}
        onClose={() => setMsRow(null)}
        row={msRow === 'new' ? { status: 'planned' } : msRow}
        fields={MS_FIELDS}
        title={[tr('New milestone'), tr('Milestone')]}
        also={['tasks']}
      />
    </Page>
  );
}
