import { tr } from './lib/i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, LinkSimple, Plus, X } from '@phosphor-icons/react';
import { api, qs, getKinds } from './lib/api';
import { useWs } from './lib/session';
import { useDebounced } from './lib/apps';
import { ErrorLine } from './ui';

type Linked = { id: number | null; ref: string; label: string | null; source: 'link' | 'field' | 'built'; out: boolean; title: string; type: string; kind: string; path: string };
type Found = { ref: string; title: string; label: string };
type Kind = { key: string; label: string; plural: string; app?: string };

export function Connections({ refKey }: { refKey: string }) {
  const { ws, base, canEdit } = useWs();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: [ws.id, 'links', refKey], queryFn: () => api.get<Linked[]>(`${base}/links${qs({ ref: refKey })}`) });
  const [adding, setAdding] = useState(false);
  const refresh = () => (qc.invalidateQueries({ queryKey: [ws.id, 'links'] }), qc.invalidateQueries({ queryKey: [ws.id, 'graph'] }));
  const remove = useMutation({ mutationFn: (id: number) => api.del(`${base}/links/${id}`), onSuccess: refresh });
  const items = list.data ?? [];
  return (
    <section className="connections">
      <div className="row between" style={{ marginBottom: 8 }}>
        <h3 className="eyebrow" style={{ margin: 0 }}>{tr('Connections')}{' '}{items.length ? <span className="faint">· {items.length}</span> : null}
        </h3>
        {canEdit && !adding && (
          <button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}>
            <Plus size={12} />{' '}{tr('Link')}</button>
        )}
      </div>
      {!items.length && !adding && !list.isLoading && <p className="tiny faint" style={{ margin: 0 }}>{tr('Not linked to anything yet. Link it to an idea, a task, a person or a record in any app.')}</p>}
      <div className="col" style={{ gap: 2 }}>
        <AnimatePresence initial={false}>
          {items.map((l) => (
            <motion.div key={`${l.source}${l.ref}${l.label}`} className="conn" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
              <span className="tiny faint conn-label">{l.label ?? (l.source === 'link' ? tr('Linked') : '')}</span>
              <Link to={`/w/${ws.id}/${l.path}`} className="grow row gap-4 conn-target">
                <span className="badge plain tiny">{l.type}</span>
                <span className="truncate">{l.title}</span>
                <ArrowRight size={11} className="faint" />
              </Link>
              {canEdit && l.source === 'link' && l.id && (
                <button className="btn btn-ghost btn-icon btn-sm" onClick={() => remove.mutate(l.id!)} aria-label={tr('Unlink {0}', l.title)}>
                  <X size={11} />
                </button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      {adding && <AddLink from={refKey} onDone={() => (setAdding(false), refresh())} />}
      <ErrorLine error={remove.error} />
    </section>
  );
}

function AddLink({ from, onDone }: { from: string; onDone: () => void }) {
  const { ws, base } = useWs();
  const kinds = useQuery({ queryKey: [ws.id, 'records', 'kinds'], queryFn: () => getKinds<Kind>(base), staleTime: 60_000 }).data ?? [];
  const [kind, setKind] = useState('idea');
  const [q, setQ] = useState('');
  const [label, setLabel] = useState('');
  const dq = useDebounced(q, 200);
  const found = useQuery({ queryKey: [ws.id, 'records', 'find', kind, dq], queryFn: () => api.get<Found[]>(`${base}/find${qs({ kind, q: dq })}`) });
  const add = useMutation({ mutationFn: (to: string) => api.post(`${base}/links`, { a: from, b: to, label: label.trim() || null }), onSuccess: onDone });
  return (
    <motion.div className="add-link" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}>
      <div className="row wrap gap-4">
        <select className="select" style={{ width: 170 }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label={tr('Kind of record')}>
          {kinds.map((k) => (
            <option key={k.key} value={k.key}>
              {k.app ? `${k.app} · ${k.plural}` : k.plural}
            </option>
          ))}
        </select>
        <input className="input grow" autoFocus placeholder={tr('Search…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr('Search records')} />
        <input className="input" style={{ width: 130 }} placeholder={tr('Label (optional)')} maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} aria-label={tr('Label')} />
        <button className="btn btn-ghost btn-icon" onClick={onDone} aria-label={tr('Cancel')}>
          <X size={13} />
        </button>
      </div>
      <div className="add-link-list">
        {found.data
          ?.filter((r) => r.ref !== from)
          .map((r) => (
            <button key={r.ref} onClick={() => add.mutate(r.ref)} disabled={add.isPending}>
              <LinkSimple size={12} /> <span className="truncate">{r.title}</span>
            </button>
          ))}
        {found.data && !found.data.length && <span className="tiny faint" style={{ padding: 8 }}>{tr('Nothing found')}</span>}
      </div>
      <ErrorLine error={add.error} />
    </motion.div>
  );
}
