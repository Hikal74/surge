import { tr } from '../lib/i18n';
import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowSquareOut, HandCoins, Plus } from '@phosphor-icons/react';
import { useList, useSave } from '../lib/data';
import { useWs } from '../lib/session';
import { compact, date, isLate, money, relDay } from '../lib/format';
import { INVESTOR_KIND, INVESTOR_STAGE, opts } from '../lib/meta';
import { Board } from '../board';
import { CsvButtons } from '../csv';
import { EntitySheet, useSheet, type F } from '../entity';
import { Badge, Empty, Page, SearchBox, Seg, Skeleton, SortTh, StatusBadge, stagger } from '../ui';

type Investor = { id: number; name: string; firm: string | null; kind: string; stage: string; amount: number | null; email: string | null; link: string | null; next_step: string | null; next_on: string | null; notes: string | null };

const FIELDS: F[] = [
  { name: 'name', label: tr('Name') },
  { name: 'firm', label: tr('Fund or company'), half: true },
  { name: 'kind', label: tr('Type'), type: 'select', options: opts(INVESTOR_KIND), half: true },
  { name: 'stage', label: tr('Stage'), type: 'select', options: opts(INVESTOR_STAGE), half: true },
  { name: 'amount', label: tr('Amount'), type: 'number', half: true },
  { name: 'email', label: tr('Email'), type: 'email', half: true },
  { name: 'link', label: tr('Website or profile'), type: 'url', half: true, placeholder: 'https://' },
  { name: 'next_step', label: tr('Next step'), half: true },
  { name: 'next_on', label: tr('By'), type: 'date', half: true },
  { name: 'notes', label: tr('Notes'), type: 'textarea' },
];

export function Investors() {
  const { canEdit, ws } = useWs();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('next_on');
  const list = useList<Investor>('investors', { q, sort });
  const sheet = useSheet(list.data?.items, { stage: 'target', kind: 'angel' });
  const move = useSave('investors', { quiet: true });
  const items = list.data?.items ?? [];
  const sum = (s: string[]) => items.filter((i) => s.includes(i.stage)).reduce((a, i) => a + (i.amount ?? 0), 0);
  const committed = sum(['committed']);
  const active = sum(['contacted', 'meeting', 'diligence']);
  return (
    <Page
      wide
      title={tr('Investors')}
      sub={tr('Your fundraising pipeline: angels, funds, accelerators and grants.')}
      actions={
        <>
          <CsvButtons module="investors" columns="name, firm, kind, stage, amount, email, link, next_step, next_on, notes" />
          {canEdit && (
            <button className="btn btn-primary" onClick={() => sheet.create()}>
              <Plus size={14} weight="bold" />{' '}{tr('Investor')}</button>
          )}
        </>
      }
    >
      <div className="grid g4" style={{ marginBottom: 18 }}>
        {(
          [
            [tr('Committed'), money(committed, ws.currency, true)],
            [tr('In active talks'), money(active, ws.currency, true)],
            [tr('In pipeline'), String(items.filter((i) => i.stage !== 'passed').length)],
            [tr('Follow-ups due'), String(items.filter((i) => isLate(i.next_on) || i.next_on === new Date().toISOString().slice(0, 10)).length)],
          ] as [string, string][]
        ).map(([k, v], i) => (
          <motion.div key={k} className="card" {...stagger(i)}>
            <div className="small muted">{k}</div>
            <div className="stat-sm" style={{ marginTop: 6 }}>
              {v}
            </div>
          </motion.div>
        ))}
      </div>
      <div className="row wrap between" style={{ marginBottom: 14 }}>
        <Seg
          value={view}
          onChange={setView}
          options={[
            ['board', tr('Pipeline')],
            ['list', tr('List')],
          ]}
        />
        <SearchBox value={q} onChange={setQ} placeholder={tr('Search investors')} />
      </div>
      {list.isLoading ? (
        <Skeleton rows={3} h={80} />
      ) : !items.length && !q ? (
        <Empty icon={<HandCoins size={26} />} title={tr('Start your investor list')} text={tr('Add 30 targets before you send the first email. Warm intros first.')} />
      ) : view === 'board' ? (
        <Board
          lanes={Object.entries(INVESTOR_STAGE).map(([key, [label, tone]]) => ({ key, label, tone }))}
          items={items}
          laneOf={(i) => i.stage}
          disabled={!canEdit}
          onOpen={(i) => sheet.edit(i.id)}
          onAdd={(stage) => sheet.create({ stage })}
          onMove={(i, stage) => move.mutate({ id: i.id, stage })}
          footer={(_, rows) => {
            const total = rows.reduce((a, r) => a + (r.amount ?? 0), 0);
            return total ? <div className="tiny faint mono" style={{ padding: '4px 6px' }}>Σ {compact(total)} {ws.currency}</div> : null;
          }}
          render={(i) => (
            <div className="col" style={{ gap: 6 }}>
              <div className="row between">
                <span style={{ fontWeight: 600 }} className="truncate">
                  {i.name}
                </span>
                {i.amount ? <span className="mono tiny">{compact(i.amount)}</span> : null}
              </div>
              <span className="tiny faint">{[INVESTOR_KIND[i.kind], i.firm].filter(Boolean).join(' · ')}</span>
              {i.next_step && (
                <span className={`tiny ${isLate(i.next_on) ? 'down' : 'muted'}`}>
                  → {i.next_step}
                  {i.next_on ? ` · ${relDay(i.next_on)}` : ''}
                </span>
              )}
            </div>
          )}
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <SortTh label={tr('Name')} k="name" sort={sort} onSort={setSort} />
                <th>{tr('Type')}</th>
                <SortTh label={tr('Stage')} k="stage" sort={sort} onSort={setSort} />
                <SortTh label={tr('Amount')} k="-amount" sort={sort} onSort={setSort} right />
                <th>{tr('Next step')}</th>
                <SortTh label={tr('By')} k="next_on" sort={sort} onSort={setSort} right />
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} onClick={() => sheet.edit(i.id)}>
                  <td>
                    <span className="row">
                      <span style={{ fontWeight: 550 }}>{i.name}</span>
                      {i.link && (
                        <a href={i.link} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} aria-label={tr('Open link')}>
                          <ArrowSquareOut size={13} className="faint" />
                        </a>
                      )}
                    </span>
                    {i.firm && <span className="tiny faint">{i.firm}</span>}
                  </td>
                  <td>
                    <Badge plain>{INVESTOR_KIND[i.kind]}</Badge>
                  </td>
                  <td>
                    <StatusBadge map={INVESTOR_STAGE} value={i.stage} />
                  </td>
                  <td className="r mono">{i.amount ? money(i.amount, ws.currency, true) : '—'}</td>
                  <td className="small muted truncate" style={{ maxWidth: 240 }}>
                    {i.next_step ?? '—'}
                  </td>
                  <td className={`r small mono ${isLate(i.next_on) ? 'down' : 'muted'}`}>{date(i.next_on)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <EntitySheet module="investors" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={FIELDS} title={[tr('New investor'), tr('Investor')]} />
    </Page>
  );
}
