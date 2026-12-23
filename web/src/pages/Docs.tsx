import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { CaretRight, DownloadSimple, FileText, Plus } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useInvalidate, useRemove } from '../lib/data';
import { useWs } from '../lib/session';
import { ago } from '../lib/format';
import { Markdown } from '../md';
import { ConfirmButton, Empty, Page, Seg, Skeleton } from '../ui';

type Node = { id: number; parent_id: number | null; title: string; emoji: string | null; position: number; updated_at: string };
type Doc = Node & { body: string; editor: string | null };

function Tree({ nodes, parent, depth, active }: { nodes: Node[]; parent: number | null; depth: number; active: number | null }) {
  const wsId = useWs().ws.id;
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const kids = nodes.filter((n) => n.parent_id === parent);
  return (
    <>
      {kids.map((n) => {
        const has = nodes.some((c) => c.parent_id === n.id);
        const isOpen = open[n.id] ?? true;
        return (
          <div key={n.id}>
            <Link to={`/w/${wsId}/docs/${n.id}`} className={`nav-item${active === n.id ? ' active' : ''}`} style={{ paddingLeft: 8 + depth * 14, position: 'relative' }}>
              {active === n.id && <motion.div layoutId="doc-pill" className="nav-pill" />}
              <span
                role="button"
                tabIndex={-1}
                onClick={(e) => (e.preventDefault(), setOpen({ ...open, [n.id]: !isOpen }))}
                style={{ width: 14, display: 'grid', placeItems: 'center', visibility: has ? 'visible' : 'hidden', transform: `rotate(${isOpen ? 90 : 0}deg)`, transition: 'transform 160ms' }}
              >
                <CaretRight size={10} />
              </span>
              <span>{n.emoji ?? '·'}</span>
              <span className="truncate">{n.title}</span>
            </Link>
            {has && isOpen && <Tree nodes={nodes} parent={n.id} depth={depth + 1} active={active} />}
          </div>
        );
      })}
    </>
  );
}

function Editor({ id, nodes }: { id: number; nodes: Node[] }) {
  const { base, canEdit, ws } = useWs();
  const nav = useNavigate();
  const invalidate = useInvalidate();
  const doc = useQuery({ queryKey: [ws.id, 'docs', id], queryFn: () => api.get<Doc>(`${base}/docs/${id}`) });
  const [mode, setMode] = useState<'write' | 'read'>(canEdit ? 'write' : 'read');
  const [v, setV] = useState({ title: '', body: '', emoji: '' });
  const [loaded, setLoaded] = useState(false);
  if (doc.data && !loaded) {
    setLoaded(true);
    setV({ title: doc.data.title, body: doc.data.body, emoji: doc.data.emoji ?? '' });
    setMode(canEdit && !doc.data.body.trim() ? 'write' : 'read');
  }
  const save = useMutation({ mutationFn: (b: typeof v) => api.patch(`${base}/docs/${id}`, { ...b, title: b.title.trim() || tr('Untitled') }), onSuccess: () => invalidate('docs') });
  const { mutate } = save;
  const d = doc.data;
  const dirty = !!d && (v.title !== d.title || v.body !== d.body || v.emoji !== (d.emoji ?? ''));
  useEffect(() => {
    if (!dirty || !canEdit) return;
    const t = setTimeout(() => mutate(v), 800);
    return () => clearTimeout(t);
  }, [v, dirty, canEdit, mutate]);
  const remove = useRemove('docs', { onDone: () => nav(`/w/${ws.id}/docs`) });
  const sub = useMutation({
    mutationFn: () => api.post<Doc>(`${base}/docs`, { title: tr('Untitled'), parent_id: id }),
    onSuccess: (n) => (invalidate('docs'), nav(`/w/${ws.id}/docs/${n.id}`)),
  });
  if (!d) return <Skeleton rows={6} h={30} />;
  const crumbs: Node[] = [];
  for (let p = nodes.find((n) => n.id === d.parent_id); p; p = nodes.find((n) => n.id === p!.parent_id)) crumbs.unshift(p);
  return (
    <motion.div key={id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="col gap-12" style={{ minWidth: 0 }}>
      <div className="row between wrap">
        <div className="row small muted wrap">
          {crumbs.map((c) => (
            <Link key={c.id} to={`/w/${ws.id}/docs/${c.id}`} className="row gap-4">
              {c.title} <CaretRight size={10} />
            </Link>
          ))}
          <span className="faint">
            {save.isPending ? tr('Saving…') : dirty ? tr('Editing') : tr('Saved · {0} {1} ago', d.editor ?? '', ago(d.updated_at))}
          </span>
        </div>
        <div className="row">
          {canEdit && (
            <Seg
              value={mode}
              onChange={setMode}
              options={[
                ['write', tr('Write')],
                ['read', tr('Read')],
              ]}
            />
          )}
          <a className="btn btn-sm" href={`/api${base}/export/docs/${id}.md`} download>
            <DownloadSimple size={13} />{' '}{tr('.md')}</a>
          {canEdit && (
            <button className="btn btn-sm" onClick={() => sub.mutate()}>
              <Plus size={13} />{' '}{tr('Sub-page')}</button>
          )}
        </div>
      </div>
      <div className="row" style={{ alignItems: 'center' }}>
        <input
          aria-label={tr('Emoji')}
          value={v.emoji}
          maxLength={4}
          readOnly={!canEdit}
          placeholder="📄"
          onChange={(e) => setV({ ...v, emoji: e.target.value })}
          style={{ width: 46, fontSize: 30, border: 0, background: 'none', outline: 0, textAlign: 'center' }}
        />
        <input
          aria-label={tr('Title')}
          value={v.title}
          readOnly={!canEdit}
          placeholder={tr('Untitled')}
          onChange={(e) => setV({ ...v, title: e.target.value })}
          style={{ flex: 1, font: '650 32px/1.15 var(--font-display)', letterSpacing: '-0.02em', border: 0, background: 'none', outline: 0, color: 'var(--text)', minWidth: 0 }}
        />
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {mode === 'write' && canEdit ? (
          <motion.textarea
            key="w"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            aria-label={tr('Body')}
            value={v.body}
            onChange={(e) => setV({ ...v, body: e.target.value })}
            placeholder={tr('Write in Markdown.\n\n# Heading\n- list\n- [ ] checkbox\n**bold** *italic* `code` [link](https://…)')}
            style={{ minHeight: '60vh', border: 0, outline: 0, background: 'none', resize: 'vertical', font: '400 14.5px/1.75 var(--font-mono)', color: 'var(--text)' }}
          />
        ) : (
          <motion.div key="r" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} style={{ minHeight: '40vh' }}>
            {v.body.trim() ? <Markdown text={v.body} /> : <p className="muted">{tr('Empty page.')}</p>}
          </motion.div>
        )}
      </AnimatePresence>
      {canEdit && (
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <ConfirmButton label={tr('Delete page and its sub-pages')} onConfirm={() => remove.mutate(id)} busy={remove.isPending} />
        </div>
      )}
    </motion.div>
  );
}

export function Docs() {
  const { id } = useParams();
  const { base, canEdit, ws } = useWs();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const invalidate = useInvalidate();
  const tree = useQuery({ queryKey: [ws.id, 'docs', 'tree'], queryFn: () => api.get<Node[]>(`${base}/docs/tree`) });
  const create = useMutation({
    mutationFn: () => api.post<Doc>(`${base}/docs`, { title: tr('Untitled') }),
    onSuccess: (n) => (invalidate('docs'), nav(`/w/${ws.id}/docs/${n.id}`, { replace: true })),
  });
  const { mutate } = create;
  useEffect(() => {
    if (params.get('new') === '1' && canEdit) {
      setParams({}, { replace: true });
      mutate();
    }
  }, [params, canEdit, mutate, setParams]);
  const nodes = tree.data ?? [];
  const active = id ? Number(id) : null;
  return (
    <Page
      wide
      title={tr('Docs')}
      sub={tr('Notes, plans, meeting minutes, onboarding. Nested pages, Markdown, export any time.')}
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => create.mutate()} disabled={create.isPending}>
            <Plus size={14} weight="bold" />{' '}{tr('Page')}</button>
        )
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 250px) 1fr', gap: 24 }} className="docs-grid">
        <nav aria-label={tr('Pages')} className="col" style={{ gap: 1, alignSelf: 'start', position: 'sticky', top: 20 }}>
          {tree.isLoading ? <Skeleton rows={4} h={26} /> : <Tree nodes={nodes} parent={null} depth={0} active={active} />}
        </nav>
        {active ? (
          <Editor key={active} id={active} nodes={nodes} />
        ) : nodes.length ? (
          <div className="grid g2" style={{ alignContent: 'start' }}>
            {nodes
              .filter((n) => !n.parent_id)
              .map((n) => (
                <Link key={n.id} to={String(n.id)} className="card card-link row">
                  <span style={{ fontSize: 22 }}>{n.emoji ?? '📄'}</span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }} className="truncate">
                      {n.title}
                    </div>
                    <div className="tiny faint">{ago(n.updated_at)}{' '}{tr('ago')}</div>
                  </div>
                </Link>
              ))}
          </div>
        ) : (
          <Empty icon={<FileText size={26} />} title={tr('No pages yet')} text={tr('Start with a one-pager: what you\'re building, for whom, and why now.')} />
        )}
      </div>
      <style>{`@media (max-width: 900px){.docs-grid{grid-template-columns:1fr !important}.docs-grid nav{position:static !important}}`}</style>
    </Page>
  );
}
