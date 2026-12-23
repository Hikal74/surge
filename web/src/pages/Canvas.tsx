import { locale, tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowCounterClockwise, ArrowLeft, ClockCounterClockwise, Plus, SquaresFour } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useInvalidate, useList, useRemove } from '../lib/data';
import { useWs } from '../lib/session';
import { ago } from '../lib/format';
import { ConfirmButton, Dialog, Empty, ErrorLine, Page, Sheet, Skeleton, stagger, useToast } from '../ui';

type Kind = 'lean' | 'bmc';
type CanvasRow = { id: number; kind: Kind; title: string; blocks: Record<string, string>; updated_at: string };

const BLOCKS: Record<Kind, { areas: string; cells: [string, string, string][] }> = {
  lean: {
    areas: `"problem problem solution solution uvp uvp advantage advantage segments segments" "problem problem metrics metrics uvp uvp channels channels segments segments" "costs costs costs costs costs revenue revenue revenue revenue revenue"`,
    cells: [
      ['problem', tr('Problem'), tr('Top 3 problems. How do people solve them today?')],
      ['solution', tr('Solution'), tr('Top 3 features that solve them')],
      ['metrics', tr('Key metrics'), tr('The numbers that show it works')],
      ['uvp', tr('Unique value proposition'), tr('One clear message: why you are different and worth it')],
      ['advantage', tr('Unfair advantage'), tr('What cannot be copied or bought')],
      ['channels', tr('Channels'), tr('How you reach customers')],
      ['segments', tr('Customer segments'), tr('Target customers and early adopters')],
      ['costs', tr('Cost structure'), tr('Acquisition, hosting, people…')],
      ['revenue', tr('Revenue streams'), tr('Pricing, lifetime value, margin')],
    ],
  },
  bmc: {
    areas: `"partners partners activities activities value value relationships relationships segments segments" "partners partners resources resources value value channels channels segments segments" "costs costs costs costs costs revenue revenue revenue revenue revenue"`,
    cells: [
      ['partners', tr('Key partners'), tr('Who helps you deliver?')],
      ['activities', tr('Key activities'), tr('What must you do well?')],
      ['resources', tr('Key resources'), tr('What do you need?')],
      ['value', tr('Value propositions'), tr('What value do you deliver?')],
      ['relationships', tr('Customer relationships'), tr('How do you keep customers?')],
      ['channels', tr('Channels'), tr('How do you reach them?')],
      ['segments', tr('Customer segments'), tr('For whom do you create value?')],
      ['costs', tr('Cost structure'), tr('Biggest costs')],
      ['revenue', tr('Revenue streams'), tr('What do customers pay for?')],
    ],
  },
};

function NewCanvas({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { base } = useWs();
  const nav = useNavigate();
  const invalidate = useInvalidate();
  const [kind, setKind] = useState<Kind>('lean');
  const [title, setTitle] = useState('');
  const m = useMutation({
    mutationFn: () => api.post<CanvasRow>(`${base}/canvases`, { kind, title: title || (kind === 'lean' ? tr('Lean Canvas') : tr('Business Model Canvas')), blocks: {} }),
    onSuccess: (c) => (invalidate('canvases'), onClose(), nav(String(c.id))),
  });
  return (
    <Dialog open={open} onClose={onClose} label={tr('New canvas')}>
      <form className="col gap-16" style={{ padding: 22 }} onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <h2>{tr('New canvas')}</h2>
        <div className="grid g2">
          {(['lean', 'bmc'] as Kind[]).map((k) => (
            <motion.button
              type="button"
              key={k}
              whileTap={{ scale: 0.98 }}
              className="card"
              onClick={() => setKind(k)}
              style={{ textAlign: 'left', border: 0, cursor: 'pointer', boxShadow: kind === k ? '0 0 0 2px var(--accent)' : undefined }}
            >
              <h3 style={{ margin: 0 }}>{k === 'lean' ? tr('Lean Canvas') : tr('Business Model Canvas')}</h3>
              <p className="small muted" style={{ marginTop: 6 }}>
                {k === 'lean' ? tr('For early ideas: problem, solution, unfair advantage.') : tr('For running businesses: partners, resources, relationships.')}
              </p>
            </motion.button>
          ))}
        </div>
        <input className="input" placeholder={tr('Title (optional)')} value={title} onChange={(e) => setTitle(e.target.value)} aria-label={tr('Title')} />
        <ErrorLine error={m.error} />
        <div className="row">
          <button className="btn btn-primary" disabled={m.isPending}>{tr('Create')}</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Dialog>
  );
}

function Cell({ label, hint, value, area, onSave, readOnly, i }: { label: string; hint: string; value: string; area: string; onSave: (v: string) => void; readOnly: boolean; i: number }) {
  const [v, setV] = useState(value);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setV(value);
  }, [value, focus]);
  return (
    <motion.div
      {...stagger(i)}
      className="card col"
      style={{ gridArea: area, gap: 6, padding: 14, minHeight: 150, boxShadow: focus ? '0 0 0 1.5px var(--accent), var(--shadow)' : undefined, transition: 'box-shadow 160ms' }}
    >
      <div className="row between">
        <span className="eyebrow" style={{ color: focus ? 'var(--accent-text)' : undefined }}>
          {label}
        </span>
        {v.trim() && <span className="tiny faint mono">{v.trim().split('\n').filter(Boolean).length}</span>}
      </div>
      <textarea
        aria-label={label}
        value={v}
        readOnly={readOnly}
        placeholder={hint}
        onFocus={() => setFocus(true)}
        onBlur={() => {
          setFocus(false);
          if (v !== value) onSave(v);
        }}
        onChange={(e) => setV(e.target.value)}
        style={{ flex: 1, border: 0, outline: 0, background: 'none', resize: 'none', lineHeight: 1.6, fontSize: 13.5, minHeight: 100, fieldSizing: 'content' } as React.CSSProperties}
      />
    </motion.div>
  );
}

function Editor({ id }: { id: number }) {
  const { base, canEdit, ws } = useWs();
  const nav = useNavigate();
  const toast = useToast();
  const invalidate = useInvalidate();
  const [history, setHistory] = useState(false);
  const [label, setLabel] = useState('');
  const c = useQuery({ queryKey: [ws.id, 'canvases', id], queryFn: () => api.get<CanvasRow>(`${base}/canvases/${id}`) });
  const versions = useQuery({ queryKey: [ws.id, 'canvases', id, 'versions'], queryFn: () => api.get<{ id: number; label: string; created_at: string; author: string | null }[]>(`${base}/canvases/${id}/versions`), enabled: history });
  const latest = useRef<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (blocks: Record<string, string>) => api.patch<CanvasRow>(`${base}/canvases/${id}`, { blocks }),
    onSuccess: () => invalidate('canvases'),
  });
  const rename = useMutation({ mutationFn: (title: string) => api.patch(`${base}/canvases/${id}`, { title }), onSuccess: () => invalidate('canvases') });
  const snap = useMutation({
    mutationFn: () => api.post(`${base}/canvases/${id}/versions`, { label: label || tr('Version {0}', new Date().toLocaleDateString(locale)) }),
    onSuccess: () => (setLabel(''), versions.refetch(), toast(tr('Version saved'))),
  });
  const restore = useMutation({ mutationFn: (vid: number) => api.post(`${base}/canvases/${id}/versions/${vid}/restore`), onSuccess: () => (invalidate('canvases'), toast(tr('Restored'))) });
  const remove = useRemove('canvases', { onDone: () => nav('..', { relative: 'path' }) });
  if (!c.data) return <div className="page"><Skeleton rows={4} h={140} /></div>;
  latest.current = { ...c.data.blocks, ...latest.current };
  const spec = BLOCKS[c.data.kind];
  return (
    <Page
      wide
      title={
        <input
          aria-label={tr('Canvas title')}
          defaultValue={c.data.title}
          readOnly={!canEdit}
          onBlur={(e) => e.target.value.trim() && e.target.value !== c.data!.title && rename.mutate(e.target.value.trim())}
          style={{ font: 'inherit', letterSpacing: 'inherit', border: 0, background: 'none', outline: 0, width: '100%', padding: 0 }}
        />
      }
      sub={
        <span className="row">
          <Link to=".." relative="path" className="row small muted">
            <ArrowLeft size={13} />{' '}{tr('All canvases')}</Link>
          <span className="faint small">· {save.isPending ? tr('Saving…') : tr('Saved {0} ago', ago(c.data.updated_at))}</span>
        </span>
      }
      actions={
        <button className="btn" onClick={() => setHistory(true)}>
          <ClockCounterClockwise size={14} />{' '}{tr('Versions')}</button>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, minmax(0, 1fr))', gridTemplateAreas: spec.areas, gap: 10 }} className="canvas-grid">
        {spec.cells.map(([key, label, hint], i) => (
          <Cell
            key={key}
            i={i}
            area={key}
            label={label}
            hint={hint}
            readOnly={!canEdit}
            value={c.data!.blocks[key] ?? ''}
            onSave={(v) => {
              latest.current = { ...latest.current, [key]: v };
              save.mutate(latest.current);
            }}
          />
        ))}
      </div>
      <Sheet open={history} onClose={() => setHistory(false)} title={tr('Versions')}>
        {canEdit && (
          <form className="row" style={{ marginBottom: 18 }} onSubmit={(e) => (e.preventDefault(), snap.mutate())}>
            <input className="input grow" placeholder={tr('Name this version, e.g. After 10 interviews')} value={label} onChange={(e) => setLabel(e.target.value)} aria-label={tr('Version name')} />
            <button className="btn btn-primary">{tr('Save')}</button>
          </form>
        )}
        <AnimatePresence initial={false}>
          {versions.data?.map((v) => (
            <motion.div key={v.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="row" style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
              <div className="grow">
                <div style={{ fontWeight: 550 }}>{v.label}</div>
                <div className="tiny faint">
                  {v.author} · {ago(v.created_at)}{' '}{tr('ago')}</div>
              </div>
              {canEdit && (
                <button className="btn btn-sm" onClick={() => restore.mutate(v.id)}>
                  <ArrowCounterClockwise size={12} />{' '}{tr('Restore')}</button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
        {versions.data?.length === 0 && <p className="muted small">{tr('No versions yet. Save one before big changes.')}</p>}
        {canEdit && (
          <div style={{ marginTop: 28 }}>
            <ConfirmButton label={tr('Delete canvas')} onConfirm={() => remove.mutate(id)} />
          </div>
        )}
      </Sheet>
      <style>{`@media (max-width: 900px) { .canvas-grid { grid-template-columns: 1fr !important; grid-template-areas: none !important; } .canvas-grid > * { grid-area: auto !important; } }`}</style>
    </Page>
  );
}

export function Canvas() {
  const { id } = useParams();
  const { canEdit } = useWs();
  const [open, setOpen] = useState(false);
  const list = useList<CanvasRow>('canvases', { sort: '-updated' });
  if (id) return <Editor id={Number(id)} />;
  return (
    <Page
      title={tr('Canvas')}
      sub={tr('Your business on one page. Save versions as you learn, restore any time.')}
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => setOpen(true)}>
            <Plus size={14} weight="bold" />{' '}{tr('New canvas')}</button>
        )
      }
    >
      {list.isLoading ? (
        <Skeleton rows={2} h={120} />
      ) : list.data?.items.length ? (
        <div className="grid g3">
          {list.data.items.map((c, i) => {
            const filled = BLOCKS[c.kind].cells.filter(([k]) => c.blocks[k]?.trim()).length;
            return (
              <motion.div key={c.id} {...stagger(i)}>
                <Link to={String(c.id)} className="card card-link col" style={{ display: 'flex', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gridTemplateAreas: BLOCKS[c.kind].areas, gap: 3, height: 76 }}>
                    {BLOCKS[c.kind].cells.map(([k]) => (
                      <motion.div key={k} style={{ gridArea: k, borderRadius: 4, background: c.blocks[k]?.trim() ? 'var(--accent)' : 'var(--active)' }} initial={{ opacity: 0 }} animate={{ opacity: c.blocks[k]?.trim() ? 0.85 : 1 }} />
                    ))}
                  </div>
                  <div>
                    <h3 style={{ margin: 0 }}>{c.title}</h3>
                    <div className="small muted" style={{ marginTop: 4 }}>
                      {c.kind === 'lean' ? tr('Lean Canvas') : tr('Business Model Canvas')} · {filled}{tr('/9 blocks ·')}{' '}{ago(c.updated_at)}{' '}{tr('ago')}</div>
                  </div>
                </Link>
              </motion.div>
            );
          })}
        </div>
      ) : (
        <Empty icon={<SquaresFour size={26} />} title={tr('No canvas yet')} text={tr('A Lean Canvas takes 20 minutes and shows the holes in your plan.')} action={canEdit && <button className="btn btn-primary" onClick={() => setOpen(true)}>{tr('Create a canvas')}</button>} />
      )}
      <NewCanvas open={open} onClose={() => setOpen(false)} />
    </Page>
  );
}
