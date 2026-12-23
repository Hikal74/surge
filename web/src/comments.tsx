import { tr } from './lib/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Lightning, PaperPlaneRight, PencilSimple, Trash } from '@phosphor-icons/react';
import { api, qs } from './lib/api';
import { useMe, useWs } from './lib/session';
import { ago } from './lib/format';
import { useMembers, type Member } from './lib/apps';
import { usePresence } from './lib/live';
import { Avatar, ErrorLine } from './ui';

type Comment = { id: number; ref: string; user_id: number | null; user_name: string | null; automation?: string | null; body: string; created_at: string; edited_at: string | null };

export function useComments(ref: string) {
  const { ws, base } = useWs();
  const qc = useQueryClient();
  const [older, setOlder] = useState<Comment[]>([]);
  const q = useQuery({ queryKey: [ws.id, 'comments', ref], queryFn: () => api.get<{ items: Comment[]; more: boolean }>(`${base}/comments${qs({ ref })}`) });
  useEffect(() => {
    setOlder([]);
  }, [ref]);
  const items = [...older.filter((o) => !q.data?.items.some((x) => x.id === o.id)), ...(q.data?.items ?? [])];
  const [more, setMore] = useState<boolean | null>(null);
  const loadMore = async () => {
    const r = await api.get<{ items: Comment[]; more: boolean }>(`${base}/comments${qs({ ref, before: items[0]?.id })}`);
    setOlder((o) => [...r.items, ...o]);
    setMore(r.more);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: [ws.id, 'comments', ref] });
  return { items, loading: q.isLoading, more: more ?? q.data?.more ?? false, loadMore, refresh };
}

function renderBody(body: string, members: Member[]) {
  const names = members.map((m) => m.name).sort((a, b) => b.length - a.length);
  if (!names.length) return body;
  const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = body.split(new RegExp(`(@(?:${esc.join('|')}))`, 'g'));
  return parts.map((p, i) => (i % 2 ? <span key={i} className="mention">{p}</span> : p));
}

export function Composer({ onSend, placeholder = tr('Write a comment… use @ to mention someone'), busy, autoFocus, initial = '', onCancel }: { onSend: (body: string, mentions: number[]) => void; placeholder?: string; busy?: boolean; autoFocus?: boolean; initial?: string; onCancel?: () => void }) {
  const members = useMembers().data ?? [];
  const me = useMe().data;
  const [body, setBody] = useState(initial);
  const [pick, setPick] = useState<{ q: string; at: number } | null>(null);
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const matches = pick ? members.filter((m) => m.id !== me?.id && m.name.toLowerCase().includes(pick.q.toLowerCase())).slice(0, 6) : [];
  const watch = (v: string, caret: number) => {
    setBody(v);
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(v.slice(0, caret));
    setPick(m ? { q: m[2], at: caret - m[2].length - 1 } : null);
    setHi(0);
  };
  const choose = (m: Member) => {
    if (!pick) return;
    const caret = ref.current?.selectionStart ?? body.length;
    const next = `${body.slice(0, pick.at)}@${m.name} ${body.slice(caret)}`;
    setBody(next);
    setPick(null);
    requestAnimationFrame(() => {
      const pos = pick.at + m.name.length + 2;
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  };
  const send = () => {
    const text = body.trim();
    if (!text || busy) return;
    onSend(text, members.filter((m) => text.includes(`@${m.name}`)).map((m) => m.id));
    if (!initial) setBody('');
  };
  return (
    <div className="composer">
      <textarea
        ref={ref}
        className="textarea"
        rows={2}
        value={body}
        autoFocus={autoFocus}
        placeholder={placeholder}
        maxLength={4000}
        aria-label={placeholder}
        onChange={(e) => watch(e.target.value, e.target.selectionStart)}
        onKeyDown={(e) => {
          if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
          } else if (matches.length && (e.key === 'Enter' || e.key === 'Tab')) {
            e.preventDefault();
            choose(matches[hi]);
          } else if (e.key === 'Escape' && pick) {
            e.stopPropagation();
            setPick(null);
          } else if (e.key === 'Escape' && onCancel) {
            e.stopPropagation();
            onCancel();
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      <button className="btn btn-primary btn-icon" onClick={send} disabled={!body.trim() || busy} aria-label={tr('Send')}>
        <PaperPlaneRight size={15} weight="fill" />
      </button>
      <AnimatePresence>
        {!!matches.length && (
          <motion.div className="pick-menu mention-menu" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {matches.map((m, i) => (
              <button key={m.id} type="button" className={i === hi ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(m)}>
                <Avatar name={m.name} size={18} /> {m.name}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Message({ c, members, compact, onChanged }: { c: Comment; members: Member[]; compact?: boolean; onChanged: () => void }) {
  const { base, isOwner } = useWs();
  const me = useMe().data;
  const [editing, setEditing] = useState(false);
  const edit = useMutation({ mutationFn: (body: string) => api.patch(`${base}/comments/${c.id}`, { body }), onSuccess: () => (setEditing(false), onChanged()) });
  const del = useMutation({ mutationFn: () => api.del(`${base}/comments/${c.id}`), onSuccess: onChanged });
  const mine = me?.id === c.user_id && !c.automation;
  return (
    <motion.div layout="position" className={`msg${compact ? ' compact' : ''}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
      {compact ? (
        <span className="msg-gutter" />
      ) : c.automation ? (
        <span className="bot-avatar">
          <Lightning size={15} weight="fill" />
        </span>
      ) : (
        <Avatar name={c.user_name ?? '?'} size={28} />
      )}
      <div className="grow" style={{ minWidth: 0 }}>
        {!compact && (
          <div className="row gap-8">
            <b className="small">{c.automation ?? c.user_name ?? tr('Former member')}</b>
            {c.automation && <span className="tiny faint">{tr('automation')}</span>}
            <span className="tiny faint" title={c.created_at}>
              {ago(c.created_at)}
              {c.edited_at ? tr(' · edited') : ''}
            </span>
          </div>
        )}
        {editing ? (
          <Composer initial={c.body} autoFocus busy={edit.isPending} onSend={(b) => edit.mutate(b)} onCancel={() => setEditing(false)} placeholder={tr('Edit your message')} />
        ) : (
          <div className="msg-body">{renderBody(c.body, members)}</div>
        )}
        <ErrorLine error={edit.error ?? del.error} />
      </div>
      {!editing && (mine || isOwner) && (
        <div className="msg-tools">
          {mine && (
            <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setEditing(true)} aria-label={tr('Edit message')}>
              <PencilSimple size={12} />
            </button>
          )}
          <button className="btn btn-ghost btn-icon btn-sm" onClick={() => del.mutate()} aria-label={tr('Delete message')}>
            <Trash size={12} />
          </button>
        </div>
      )}
    </motion.div>
  );
}

function HereToo() {
  const loc = useLocation();
  const { ws } = useWs();
  const me = useMe().data;
  const path = `${loc.pathname.replace(`/w/${ws.id}`, '').replace(/^\//, '')}${loc.search}`;
  const others = usePresence().filter((p) => p.id !== me?.id && p.path === path);
  if (!others.length) return null;
  return (
    <div className="row gap-4 tiny muted here-too">
      <span className="live-dot" />
      {others.map((o) => (
        <Avatar key={o.id} name={o.name} size={18} />
      ))}
      {others.map((o) => o.name).join(', ')} {others.length === 1 ? 'is' : 'are'}{' '}{tr('looking at this too')}</div>
  );
}

export function Comments({ refKey, title = tr('Discussion'), children }: { refKey: string; title?: string; children?: ReactNode }) {
  const { base } = useWs();
  const members = useMembers().data ?? [];
  const c = useComments(refKey);
  const post = useMutation({ mutationFn: (v: { body: string; mentions: number[] }) => api.post(`${base}/comments`, { ref: refKey, ...v }), onSuccess: c.refresh });
  return (
    <section className="comments">
      <div className="row between" style={{ marginBottom: 8 }}>
        <h3 className="eyebrow" style={{ margin: 0 }}>
          {title} {c.items.length ? <span className="faint">· {c.items.length}</span> : null}
        </h3>
        {children}
      </div>
      <HereToo />
      {c.more && (
        <button className="btn btn-ghost btn-sm" onClick={c.loadMore}>{tr('Show earlier')}</button>
      )}
      <div className="col gap-4">
        {c.items.map((m) => (
          <Message key={m.id} c={m} members={members} onChanged={c.refresh} />
        ))}
      </div>
      <Composer onSend={(body, mentions) => post.mutate({ body, mentions })} busy={post.isPending} />
      <ErrorLine error={post.error} />
    </section>
  );
}
