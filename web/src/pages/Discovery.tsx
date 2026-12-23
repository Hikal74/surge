import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ChatsCircle, Plus, Quotes, Target, UsersThree } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useInvalidate, useList, useSave } from '../lib/data';
import { useWs } from '../lib/session';
import { date, today } from '../lib/format';
import { CHANNEL, CONTACT_STAGE, HYP_KIND, HYP_STATUS, opts, SIGNAL } from '../lib/meta';
import { Board } from '../board';
import { CsvButtons } from '../csv';
import { EntitySheet, useSheet, type F } from '../entity';
import { Badge, Empty, Page, SearchBox, Seg, Skeleton, SortTh, StatusBadge, Tabs, stagger, useToast } from '../ui';

type Contact = { id: number; name: string; company: string | null; title: string | null; email: string | null; segment: string | null; stage: string; interviews: number; last_interview: string | null };
type Hyp = { id: number; statement: string; kind: string; status: string; supports: number; refutes: number; experiments: number };
type Interview = {
  id: number;
  contact_id: number | null;
  contact_name: string | null;
  contact_company: string | null;
  held_on: string;
  channel: string;
  summary: string | null;
  pains: string | null;
  quotes: string | null;
  signal: string;
  evidence: { hypothesis_id: number; verdict: 'supports' | 'refutes'; statement: string }[];
};

const CONTACT_FIELDS: F[] = [
  { name: 'name', label: tr('Name') },
  { name: 'company', label: tr('Company'), half: true },
  { name: 'title', label: tr('Role'), half: true },
  { name: 'email', label: tr('Email'), type: 'email', half: true },
  { name: 'phone', label: tr('Phone'), half: true },
  { name: 'segment', label: tr('Segment'), half: true, placeholder: tr('e.g. Cafe') },
  { name: 'stage', label: tr('Stage'), type: 'select', options: opts(CONTACT_STAGE), half: true },
  { name: 'notes', label: tr('Notes'), type: 'textarea' },
];

const HYP_FIELDS: F[] = [
  { name: 'statement', label: tr('We believe that…'), type: 'textarea', rows: 3, hint: tr('Write it so it can be proven wrong.') },
  { name: 'kind', label: tr('Type'), type: 'select', options: opts(HYP_KIND), half: true },
  { name: 'status', label: tr('Status'), type: 'select', options: opts(HYP_STATUS), half: true },
];

function Contacts() {
  const { canEdit } = useWs();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('name');
  const [stage, setStage] = useState('all');
  const list = useList<Contact>('contacts', { q, sort, stage: stage === 'all' ? undefined : stage });
  const sheet = useSheet(list.data?.items, { stage: 'lead' });
  return (
    <>
      <div className="row wrap between" style={{ marginBottom: 14 }}>
        <Seg value={stage} onChange={setStage} options={[['all', tr('All')], ...opts(CONTACT_STAGE)] as [string, string][]} />
        <div className="row wrap">
          <SearchBox value={q} onChange={setQ} placeholder={tr('Search people')} />
          <CsvButtons module="contacts" columns="name, company, title, email, phone, segment, stage, notes" />
          {canEdit && (
            <button className="btn btn-primary" onClick={() => sheet.create()}>
              <Plus size={14} weight="bold" />{' '}{tr('Contact')}</button>
          )}
        </div>
      </div>
      {list.isLoading ? (
        <Skeleton />
      ) : list.data?.items.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <SortTh label={tr('Name')} k="name" sort={sort} onSort={setSort} />
                <SortTh label={tr('Company')} k="company" sort={sort} onSort={setSort} />
                <th>{tr('Segment')}</th>
                <SortTh label={tr('Stage')} k="stage" sort={sort} onSort={setSort} />
                <SortTh label={tr('Interviews')} k="interviews" sort={sort} onSort={setSort} right />
                <th className="r">{tr('Last talk')}</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((c, i) => (
                <motion.tr key={c.id} {...stagger(i)} onClick={() => sheet.edit(c.id)}>
                  <td style={{ fontWeight: 550 }}>{c.name}</td>
                  <td className="muted">{[c.title, c.company].filter(Boolean).join(' · ') || '—'}</td>
                  <td>{c.segment ? <Badge plain>{c.segment}</Badge> : <span className="faint">—</span>}</td>
                  <td>
                    <StatusBadge map={CONTACT_STAGE} value={c.stage} />
                  </td>
                  <td className="r mono">{c.interviews}</td>
                  <td className="r small muted">{date(c.last_interview)}</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty icon={<UsersThree size={26} />} title={tr('No contacts yet')} text={tr('Add the people you want to learn from: potential customers, experts, partners.')} />
      )}
      <EntitySheet module="contacts" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={CONTACT_FIELDS} title={[tr('New contact'), tr('Contact')]} />
    </>
  );
}

function EvidencePicker({ interview }: { interview: Interview }) {
  const { base, canEdit } = useWs();
  const hyps = useList<Hyp>('hypotheses');
  const invalidate = useInvalidate();
  const toast = useToast();
  const [ev, setEv] = useState<Record<number, 'supports' | 'refutes'>>({});
  useEffect(() => {
    setEv(Object.fromEntries(interview.evidence.map((e) => [e.hypothesis_id, e.verdict])));
  }, [interview]);
  const save = useMutation({
    mutationFn: (next: typeof ev) => api.put(`${base}/interviews/${interview.id}/evidence`, Object.entries(next).map(([h, verdict]) => ({ hypothesis_id: Number(h), verdict }))),
    onSuccess: () => (invalidate('interviews', 'hypotheses'), toast(tr('Evidence linked'))),
  });
  const set = (id: number, v: 'supports' | 'refutes' | null) => {
    const next = { ...ev };
    if (v) next[id] = v;
    else delete next[id];
    setEv(next);
    save.mutate(next);
  };
  return (
    <div style={{ marginTop: 26 }}>
      <div className="eyebrow">{tr('What did this interview prove?')}</div>
      <div className="col" style={{ marginTop: 10 }}>
        {hyps.data?.items.map((h) => (
          <div key={h.id} className="row" style={{ alignItems: 'flex-start', padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <span className="grow small">{h.statement}</span>
            <Seg
              value={ev[h.id] ?? 'none'}
              onChange={(v) => canEdit && set(h.id, v === 'none' ? null : (v as 'supports'))}
              options={[
                ['refutes', '✕'],
                ['none', '–'],
                ['supports', '✓'],
              ]}
            />
          </div>
        ))}
        {hyps.data?.items.length === 0 && <p className="small muted">{tr('Add hypotheses first, then link interviews to them.')}</p>}
      </div>
    </div>
  );
}

function Interviews() {
  const { canEdit } = useWs();
  const [q, setQ] = useState('');
  const [signal, setSignal] = useState('all');
  const list = useList<Interview>('interviews', { q, signal: signal === 'all' ? undefined : signal });
  const contacts = useList<Contact>('contacts', { sort: 'name' });
  const sheet = useSheet(list.data?.items, { held_on: today(), channel: 'call', signal: 'none' });
  const fields: F[] = [
    { name: 'contact_id', label: tr('With'), type: 'select', nullable: true, options: contacts.data?.items.map((c) => [c.id, `${c.name}${c.company ? ` · ${c.company}` : ''}`]) ?? [] },
    { name: 'held_on', label: tr('Date'), type: 'date', half: true },
    { name: 'channel', label: tr('Channel'), type: 'select', options: opts(CHANNEL), half: true },
    { name: 'signal', label: tr('Signal'), type: 'select', options: opts(SIGNAL) },
    { name: 'summary', label: tr('What you learned'), type: 'textarea', rows: 4 },
    { name: 'pains', label: tr('Pains they mentioned'), type: 'textarea', rows: 2 },
    { name: 'quotes', label: tr('Exact quotes'), type: 'textarea', rows: 2, hint: tr('Their words, not yours. Gold for the pitch.') },
  ];
  return (
    <>
      <div className="row wrap between" style={{ marginBottom: 14 }}>
        <Seg value={signal} onChange={setSignal} options={[['all', tr('All')], ...opts(SIGNAL)] as [string, string][]} />
        <div className="row wrap">
          <SearchBox value={q} onChange={setQ} placeholder={tr('Search notes')} />
          <CsvButtons module="interviews" />
          {canEdit && (
            <button className="btn btn-primary" onClick={() => sheet.create()}>
              <Plus size={14} weight="bold" />{' '}{tr('Log interview')}</button>
          )}
        </div>
      </div>
      {list.isLoading ? (
        <Skeleton rows={3} h={110} />
      ) : list.data?.items.length ? (
        <div className="col gap-12">
          {list.data.items.map((v, i) => (
            <motion.button key={v.id} {...stagger(i)} className="card card-link" style={{ textAlign: 'left', border: 0, display: 'grid', gridTemplateColumns: '92px 1fr', gap: 16 }} onClick={() => sheet.edit(v.id)}>
              <div>
                <div className="mono small">{date(v.held_on)}</div>
                <div className="tiny faint">{CHANNEL[v.channel]}</div>
              </div>
              <div className="col" style={{ gap: 8 }}>
                <div className="row wrap">
                  <h3 style={{ margin: 0 }}>{v.contact_name ?? tr('Unknown person')}</h3>
                  {v.contact_company && <span className="muted small">{v.contact_company}</span>}
                  <span className="grow" />
                  <StatusBadge map={SIGNAL} value={v.signal} />
                </div>
                {v.summary && <p className="small muted clamp-2">{v.summary}</p>}
                {v.quotes && (
                  <p className="small row" style={{ alignItems: 'flex-start', color: 'var(--text)' }}>
                    <Quotes size={14} weight="fill" style={{ color: 'var(--accent-text)', flex: 'none', marginTop: 2 }} />
                    <span className="clamp-2" style={{ fontStyle: 'italic' }}>
                      {v.quotes}
                    </span>
                  </p>
                )}
                {v.evidence.length > 0 && (
                  <div className="row wrap gap-4">
                    {v.evidence.map((e) => (
                      <Badge key={e.hypothesis_id} tone={e.verdict === 'supports' ? 'volt' : 'red'}>
                        {e.verdict === 'supports' ? '✓' : '✕'} {e.statement.slice(0, 38)}
                        {e.statement.length > 38 ? '…' : ''}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </motion.button>
          ))}
        </div>
      ) : (
        <Empty icon={<ChatsCircle size={26} />} title={tr('No interviews yet')} text={tr('Talk to 10 people before you build anything. Ask about their past, not your idea.')} />
      )}
      <EntitySheet module="interviews" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={fields} title={[tr('Log interview'), tr('Interview')]} also={['contacts', 'hypotheses']} onSaved={(r) => !sheet.row?.id && sheet.edit(r.id)}>
        {sheet.row?.id && <EvidencePicker interview={sheet.row as Interview} />}
      </EntitySheet>
    </>
  );
}

function Hypotheses() {
  const { canEdit } = useWs();
  const list = useList<Hyp>('hypotheses');
  const sheet = useSheet(list.data?.items, { status: 'untested', kind: 'problem' });
  const move = useSave('hypotheses', { quiet: true });
  return (
    <>
      <div className="row between" style={{ marginBottom: 14 }}>
        <p className="small muted">{tr('Drag cards as you learn. Evidence bars come from linked interviews.')}</p>
        {canEdit && (
          <button className="btn btn-primary" onClick={() => sheet.create()}>
            <Plus size={14} weight="bold" />{' '}{tr('Hypothesis')}</button>
        )}
      </div>
      {list.isLoading ? (
        <Skeleton rows={3} h={90} />
      ) : (
        <Board
          lanes={Object.entries(HYP_STATUS).map(([key, [label, tone]]) => ({ key, label, tone }))}
          items={list.data?.items ?? []}
          laneOf={(h) => h.status}
          disabled={!canEdit}
          onMove={(h, status) => move.mutate({ id: h.id, status })}
          onOpen={(h) => sheet.edit(h.id)}
          onAdd={(status) => sheet.create({ status })}
          render={(h) => {
            const total = h.supports + h.refutes;
            return (
              <div className="col" style={{ gap: 8 }}>
                <span className="tiny faint">{HYP_KIND[h.kind]}</span>
                <span className="small" style={{ fontWeight: 500 }}>
                  {h.statement}
                </span>
                {total > 0 && (
                  <div>
                    <div style={{ display: 'flex', height: 5, borderRadius: 5, overflow: 'hidden', background: 'var(--active)' }}>
                      <motion.div style={{ background: 'var(--accent)' }} initial={{ width: 0 }} animate={{ width: `${(h.supports / total) * 100}%` }} />
                      <motion.div style={{ background: 'var(--red)' }} initial={{ width: 0 }} animate={{ width: `${(h.refutes / total) * 100}%` }} />
                    </div>
                    <div className="tiny faint" style={{ marginTop: 4 }}>
                      {h.supports}{' '}{tr('for ·')}{' '}{h.refutes}{' '}{tr('against')}{h.experiments ? tr(' · {0} experiment{1}', h.experiments, h.experiments > 1 ? 's' : '') : ''}
                    </div>
                  </div>
                )}
              </div>
            );
          }}
        />
      )}
      {list.data?.items.length === 0 && <Empty icon={<Target size={26} />} title={tr('What must be true?')} text={tr('List the beliefs your startup depends on. Then go prove or kill each one.')} />}
      <EntitySheet module="hypotheses" open={sheet.open} onClose={sheet.close} row={sheet.row} fields={HYP_FIELDS} title={[tr('New hypothesis'), tr('Hypothesis')]} />
    </>
  );
}

export function Discovery() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'interviews';
  return (
    <Page title={tr('Discovery')} sub={tr('Talk to customers, write down what you believe, and let the evidence decide.')}>
      <Tabs
        value={tab}
        onChange={(t) => setParams({ tab: t })}
        options={[
          ['interviews', tr('Interviews')],
          ['hypotheses', tr('Hypotheses')],
          ['contacts', tr('People')],
        ]}
      />
      {tab === 'contacts' ? <Contacts /> : tab === 'hypotheses' ? <Hypotheses /> : <Interviews />}
    </Page>
  );
}
