import { locale, tr } from '../lib/i18n';
import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowDownRight, ArrowUpRight, Plus, Repeat, Wallet } from '@phosphor-icons/react';
import { useGet, useList } from '../lib/data';
import { useWs } from '../lib/session';
import { date, money, num, today } from '../lib/format';
import { CsvButtons } from '../csv';
import { EntitySheet, useSheet, type F } from '../entity';
import { Bars, Counter, Empty, Page, SearchBox, Seg, Skeleton, SortTh, Tabs, stagger } from '../ui';

type Fin = { currency: string; cash: number; burn: number; runway: number | null; recurring: number; months: { month: string; income: number; expense: number }[]; categories: { category: string; total: number }[] };
type Tx = { id: number; on_date: string; kind: 'income' | 'expense'; amount: number; category: string; note: string | null; recurring: number };

const FIELDS: F[] = [
  { name: 'kind', label: tr('Type'), type: 'select', options: [['expense', tr('Expense')], ['income', tr('Income')]], half: true },
  { name: 'on_date', label: tr('Date'), type: 'date', half: true },
  { name: 'amount', label: tr('Amount'), type: 'number', half: true },
  { name: 'category', label: tr('Category'), half: true, placeholder: tr('Hosting, salaries, sales…') },
  { name: 'note', label: tr('Note') },
  { name: 'recurring', label: tr('Repeats every month'), type: 'checkbox' },
];

function Calculator() {
  const { ws } = useWs();
  const [v, setV] = useState({ price: 5000, cost: 1500, cac: 8000, churn: 6, fixed: 900000 });
  const margin = v.price - v.cost;
  const life = v.churn > 0 ? 100 / v.churn : Infinity;
  const ltv = margin * life;
  const ratio = v.cac > 0 ? ltv / v.cac : Infinity;
  const payback = margin > 0 ? v.cac / margin : Infinity;
  const breakeven = margin > 0 ? Math.ceil(v.fixed / margin) : Infinity;
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: Number(e.target.value) || 0 });
  const rows: [string, string, string, boolean | null][] = [
    [tr('Contribution margin'), money(margin, ws.currency), tr('per customer per month'), margin > 0],
    [tr('Customer lifetime'), Number.isFinite(life) ? `${num(life, 1)} mo` : '∞', tr('1 ÷ monthly churn'), null],
    [tr('Lifetime value'), Number.isFinite(ltv) ? money(ltv, ws.currency, true) : '∞', 'margin × lifetime', null],
    ['LTV : CAC', Number.isFinite(ratio) ? `${num(ratio, 1)}×` : '∞', tr('healthy above 3×'), ratio >= 3],
    [tr('CAC payback'), Number.isFinite(payback) ? `${num(payback, 1)} mo` : 'never', tr('healthy under 12 months'), payback <= 12],
    [tr('Break-even'), Number.isFinite(breakeven) ? `${num(breakeven)} customers` : 'never', tr('to cover fixed costs'), null],
  ];
  return (
    <div className="grid g2">
      <div className="card">
        <h3>{tr('Your assumptions')}</h3>
        <div className="form">
          {(
            [
              ['price', tr('Price per month ({0})', ws.currency)],
              ['cost', tr('Cost to serve per month ({0})', ws.currency)],
              ['cac', tr('Cost to acquire a customer ({0})', ws.currency)],
              ['churn', tr('Monthly churn (%)')],
              ['fixed', tr('Fixed costs per month ({0})', ws.currency)],
            ] as [keyof typeof v, string][]
          ).map(([k, label]) => (
            <label key={k} className="field">
              <span className="label">{label}</span>
              <input className="input mono" type="number" min={0} step="any" value={v[k]} onChange={set(k)} />
            </label>
          ))}
        </div>
      </div>
      <div className="card">
        <h3>{tr('Unit economics')}</h3>
        <div className="col" style={{ gap: 2 }}>
          {rows.map(([k, val, hint, ok]) => (
            <div key={k} className="row between" style={{ padding: '11px 0', borderBottom: '1px solid var(--line)' }}>
              <div>
                <div style={{ fontWeight: 550 }}>{k}</div>
                <div className="tiny faint">{hint}</div>
              </div>
              <motion.span key={val} initial={{ opacity: 0.3, y: -3 }} animate={{ opacity: 1, y: 0 }} className={`mono ${ok === null ? '' : ok ? 'up' : 'down'}`} style={{ fontWeight: 600, fontSize: 16 }}>
                {val}
              </motion.span>
            </div>
          ))}
        </div>
        <p className="tiny faint" style={{ marginTop: 12 }}>{tr('Nothing here is saved. Change numbers freely.')}</p>
      </div>
    </div>
  );
}

export function Finance() {
  const { canEdit, ws } = useWs();
  const [tab, setTab] = useState<'money' | 'calc'>('money');
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('-on_date');
  const fin = useGet<Fin>('/finance');
  const list = useList<Tx>('transactions', { kind: kind === 'all' ? undefined : kind, q, sort });
  const sheet = useSheet(list.data?.items, { kind: 'expense', on_date: today(), recurring: false });
  const f = fin.data;
  const cur = f?.currency ?? ws.currency;
  const maxCat = Math.max(1, ...(f?.categories.map((c) => c.total) ?? []));
  return (
    <Page
      title={tr('Finance')}
      sub={tr('Know your cash, burn and runway without a spreadsheet.')}
      actions={
        <>
          <CsvButtons module="transactions" columns="on_date, kind, amount, category, note, recurring" />
          {canEdit && (
            <button className="btn btn-primary" onClick={() => sheet.create()}>
              <Plus size={14} weight="bold" />{' '}{tr('Transaction')}</button>
          )}
        </>
      }
    >
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          ['money', tr('Cash & runway')],
          ['calc', tr('Unit economics')],
        ]}
      />
      {tab === 'calc' ? (
        <Calculator />
      ) : !f ? (
        <Skeleton rows={4} h={100} />
      ) : (
        <div className="col gap-16">
          <div className="grid g4">
            {(
              [
                [tr('Cash now'), <Counter value={f.cash} format={(n) => money(n, cur, true)} />, tr('Starting balance {0}{1}', money(ws.cash, cur, true), ws.cash_on ? ` on ${date(ws.cash_on)}` : '')],
                [tr('Monthly burn'), <Counter value={f.burn} format={(n) => money(n, cur, true)} />, tr('Average of the last 3 full months')],
                [tr('Runway'), f.runway === null ? '∞' : <><Counter value={f.runway} format={(n) => n.toFixed(1)} /> <span className="muted" style={{ fontSize: 15 }}>{tr('months')}</span></>, f.runway === null ? tr('Not burning cash') : f.runway < 6 ? tr('Start raising now') : tr('Cash ÷ burn')],
                [tr('Recurring'), money(f.recurring, cur, true), tr('Net repeating items, last 31 days')],
              ] as [string, React.ReactNode, string][]
            ).map(([k, v, foot], i) => (
              <motion.div key={k} className="card col" style={{ gap: 10 }} {...stagger(i)}>
                <span className="small muted">{k}</span>
                <span className={`stat ${k === tr('Runway') && f.runway !== null && f.runway < 6 ? 'down' : ''}`}>{v}</span>
                <span className="tiny faint">{foot}</span>
              </motion.div>
            ))}
          </div>
          <div className="grid g3">
            <motion.section className="card span-2" {...stagger(4)}>
              <div className="row between">
                <h3 style={{ margin: 0 }}>{tr('Last 12 months')}</h3>
                <span className="row small muted">
                  <span className="row gap-4">
                    <i style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--accent)', display: 'inline-block' }} />{' '}{tr('Income')}</span>
                  <span className="row gap-4">
                    <i style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--text-3)', display: 'inline-block' }} />{' '}{tr('Spending')}</span>
                </span>
              </div>
              <div style={{ marginTop: 14 }}>
                {f.months.length ? (
                  <Bars data={f.months.map((m) => ({ label: new Date(`${m.month}-01`).toLocaleDateString(locale, { month: 'short' }), a: m.income, b: m.expense }))} format={(n) => money(n, cur, true)} />
                ) : (
                  <p className="muted small">{tr('No transactions yet.')}</p>
                )}
              </div>
            </motion.section>
            <motion.section className="card" {...stagger(5)}>
              <h3>{tr('Where money goes')}</h3>
              <p className="tiny faint" style={{ marginTop: -6, marginBottom: 12 }}>{tr('Last 90 days')}</p>
              <div className="col" style={{ gap: 10 }}>
                {f.categories.map((c, i) => (
                  <div key={c.category}>
                    <div className="row between small">
                      <span className="truncate">{c.category}</span>
                      <span className="mono muted">{money(c.total, cur, true)}</span>
                    </div>
                    <div className="bar-track" style={{ marginTop: 5 }}>
                      <motion.div className="bar-fill" initial={{ width: 0 }} animate={{ width: `${(c.total / maxCat) * 100}%` }} transition={{ duration: 0.6, delay: 0.2 + i * 0.05 }} />
                    </div>
                  </div>
                ))}
                {!f.categories.length && <p className="muted small">{tr('No spending recorded.')}</p>}
              </div>
            </motion.section>
          </div>

          <section>
            <div className="row wrap between" style={{ marginBottom: 12 }}>
              <Seg
                value={kind}
                onChange={setKind}
                options={[
                  ['all', tr('All')],
                  ['income', tr('Income')],
                  ['expense', tr('Spending')],
                ]}
              />
              <SearchBox value={q} onChange={setQ} placeholder={tr('Search category or note')} />
            </div>
            {list.data?.items.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <SortTh label={tr('Date')} k="-on_date" sort={sort} onSort={setSort} />
                      <SortTh label={tr('Category')} k="category" sort={sort} onSort={setSort} />
                      <th>{tr('Note')}</th>
                      <SortTh label={tr('Amount')} k="-amount" sort={sort} onSort={setSort} right />
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.items.map((t) => (
                      <tr key={t.id} onClick={() => sheet.edit(t.id)}>
                        <td className="mono small muted">{date(t.on_date)}</td>
                        <td>
                          <span className="row">
                            {t.kind === 'income' ? <ArrowUpRight size={14} className="up" /> : <ArrowDownRight size={14} className="faint" />}
                            {t.category}
                            {t.recurring ? <Repeat size={12} className="faint" aria-label={tr('recurring')} /> : null}
                          </span>
                        </td>
                        <td className="muted small truncate" style={{ maxWidth: 280 }}>
                          {t.note}
                        </td>
                        <td className={`r mono ${t.kind === 'income' ? 'up' : ''}`}>
                          {t.kind === 'income' ? '+' : '−'}
                          {money(t.amount, cur)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty icon={<Wallet size={26} />} title={tr('No transactions')} text={tr('Add what came in and what went out. Import from your bank export as CSV.')} />
            )}
          </section>
        </div>
      )}
      <EntitySheet module="transactions" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={FIELDS} title={[tr('New transaction'), tr('Transaction')]} also={['finance']} />
    </Page>
  );
}
