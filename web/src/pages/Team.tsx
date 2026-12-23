import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { Hash, Plus, Trash, UserPlus } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useMe, useWs } from '../lib/session';
import { ago } from '../lib/format';
import { ROLE } from '../lib/meta';
import { useMembers } from '../lib/apps';
import { useOnline, usePresence } from '../lib/live';
import { Composer, Message, useComments } from '../comments';
import { Avatar, Dialog, ErrorLine, Field, fieldErrors, Page, Skeleton, useToast } from '../ui';

type Channel = { id: number; name: string; topic: string | null; created_by: number | null; last_at: string | null };
type Person = { id: number; name: string; role: string; joined_at: string; last_active: string | null; week: number; open_tasks: number; messages: number; online: boolean };

const where = (path: string) => {
  const p = path.split(/[/?]/)[0];
  if (!p) return 'Home';
  if (p === 'apps' && path.includes('/')) return tr('an app');
  return tr(p.charAt(0).toUpperCase() + p.slice(1));
};

export function Team() {
  const { ws, base, canEdit } = useWs();
  const [params, setParams] = useSearchParams();
  const channels = useQuery({ queryKey: [ws.id, 'channels'], queryFn: () => api.get<Channel[]>(`${base}/channels`) });
  const people = useQuery({ queryKey: [ws.id, 'people'], queryFn: () => api.get<Person[]>(`${base}/people`), refetchInterval: 60_000 });
  const here = usePresence();
  const live = useOnline();
  const current = channels.data?.find((c) => c.id === Number(params.get('c'))) ?? channels.data?.[0];
  const [making, setMaking] = useState(false);
  const onlineIds = new Set(here.map((h) => h.id));
  return (
    <Page wide title={tr('Team')} sub={tr('Talk in channels, see who is around, and what everyone is working on.')}>
      <div className="team-grid">
        <aside className="card team-col">
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="eyebrow">{tr('Channels')}</span>
            {canEdit && (
              <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setMaking(true)} aria-label={tr('New channel')}>
                <Plus size={13} />
              </button>
            )}
          </div>
          {channels.isLoading ? (
            <Skeleton rows={3} h={28} />
          ) : (
            channels.data?.map((c) => (
              <button key={c.id} className={`chan${c.id === current?.id ? ' on' : ''}`} onClick={() => setParams({ c: String(c.id) })}>
                <Hash size={13} /> <span className="truncate grow">{c.name}</span>
                {c.last_at && <span className="tiny faint">{ago(c.last_at)}</span>}
              </button>
            ))
          )}
        </aside>
        <section className="card team-chat">{current ? <Chat c={current} /> : <Skeleton rows={4} />}</section>
        <aside className="card team-col">
          <div className="row between" style={{ marginBottom: 8 }}>
            <span className="eyebrow">{tr('People')}</span>
            <span className="row gap-4 tiny faint">
              <span className={`live-dot${live ? '' : ' off'}`} /> {live ? tr('Live') : tr('Offline')}
            </span>
          </div>
          {people.data?.map((p, i) => {
            const h = here.find((x) => x.id === p.id);
            return (
              <motion.div key={p.id} className="person" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: { delay: i * 0.04 } }}>
                <span className="avatar-wrap">
                  <Avatar name={p.name} size={30} />
                  {onlineIds.has(p.id) && <span className="online-dot" aria-label={tr('Online')} />}
                </span>
                <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
                  <span className="row gap-4">
                    <b className="small truncate">{p.name}</b>
                    <span className="tiny faint">{ROLE[p.role]}</span>
                  </span>
                  <span className="tiny muted truncate">
                    {h ? (
                      <Link to={`/w/${ws.id}/${h.path}`}>{tr('In')}{' '}{where(h.path)}</Link>
                    ) : p.last_active ? (
                      tr('Active {0}', ago(p.last_active))
                    ) : (
                      tr('No activity yet')
                    )}
                  </span>
                  <span className="tiny faint">
                    {p.week}{' '}{tr('changes this week ·')}{' '}{p.open_tasks}{' '}{tr('open')}{' '}{p.open_tasks === 1 ? tr('task') : tr('tasks')}
                  </span>
                </div>
              </motion.div>
            );
          })}
          <Link to={`/w/${ws.id}/settings`} className="btn btn-sm" style={{ marginTop: 10 }}>
            <UserPlus size={13} />{' '}{tr('Invite people')}</Link>
        </aside>
      </div>
      {making && <NewChannel onClose={() => setMaking(false)} onMade={(id) => setParams({ c: String(id) })} />}
    </Page>
  );
}

function Chat({ c }: { c: Channel }) {
  const { ws, base, isOwner } = useWs();
  const me = useMe().data;
  const qc = useQueryClient();
  const toast = useToast();
  const members = useMembers().data ?? [];
  const msgs = useComments(`channel:${c.id}`);
  const end = useRef<HTMLDivElement>(null);
  const post = useMutation({ mutationFn: (v: { body: string; mentions: number[] }) => api.post(`${base}/comments`, { ref: `channel:${c.id}`, ...v }), onSuccess: () => (msgs.refresh(), qc.invalidateQueries({ queryKey: [ws.id, 'channels'] })) });
  const del = useMutation({ mutationFn: () => api.del(`${base}/channels/${c.id}`), onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id, 'channels'] }), toast(tr('#{0} closed', c.name))) });
  const last = msgs.items.at(-1)?.id;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [last, c.id]);
  return (
    <>
      <div className="row between chat-head">
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <b className="row gap-4">
            <Hash size={15} /> {c.name}
          </b>
          {c.topic && <span className="tiny muted truncate">{c.topic}</span>}
        </div>
        {(isOwner || c.created_by === me?.id) && (
          <button className="btn btn-ghost btn-icon btn-sm" onClick={() => del.mutate()} aria-label={tr('Close #{0}', c.name)}>
            <Trash size={13} />
          </button>
        )}
      </div>
      <div className="chat-scroll">
        {msgs.more && (
          <button className="btn btn-ghost btn-sm" onClick={msgs.loadMore}>{tr('Show earlier')}</button>
        )}
        {!msgs.loading && !msgs.items.length && <p className="small muted" style={{ padding: 16 }}>{tr('No messages in #')}{c.name}{' '}{tr('yet. Say hello.')}</p>}
        {msgs.items.map((m, i) => {
          const prev = msgs.items[i - 1];
          const compact = !!prev && prev.user_id === m.user_id && (prev.automation ?? null) === (m.automation ?? null) && new Date(m.created_at.replace(' ', 'T') + 'Z').getTime() - new Date(prev.created_at.replace(' ', 'T') + 'Z').getTime() < 5 * 60_000;
          return <Message key={m.id} c={m} members={members} compact={compact} onChanged={msgs.refresh} />;
        })}
        <div ref={end} />
      </div>
      <div className="chat-foot">
        <Composer key={c.id} placeholder={tr('Message #{0}', c.name)} onSend={(body, mentions) => post.mutate({ body, mentions })} busy={post.isPending} />
        <ErrorLine error={post.error ?? del.error} />
      </div>
    </>
  );
}

function NewChannel({ onClose, onMade }: { onClose: () => void; onMade: (id: number) => void }) {
  const { ws, base } = useWs();
  const qc = useQueryClient();
  const [v, setV] = useState({ name: '', topic: '' });
  const make = useMutation({
    mutationFn: () => api.post<Channel>(`${base}/channels`, { name: v.name, topic: v.topic || null }),
    onSuccess: (c) => (qc.invalidateQueries({ queryKey: [ws.id, 'channels'] }), onMade(c.id), onClose()),
  });
  const errs = fieldErrors(make.error);
  return (
    <Dialog open onClose={onClose} label={tr('New channel')}>
      <form className="col gap-12" style={{ padding: 20, width: 380, maxWidth: '100%' }} onSubmit={(e) => (e.preventDefault(), make.mutate())}>
        <h3 style={{ margin: 0 }}>{tr('New channel')}</h3>
        <Field label={tr('Name')} htmlFor="ch-name" error={errs.name} hint={tr('Lowercase letters, numbers and dashes')}>
          <input id="ch-name" className="input" autoFocus placeholder={tr('marketing')} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value.toLowerCase().replace(/\s+/g, '-') })} />
        </Field>
        <Field label={tr('What it\'s for')} htmlFor="ch-topic">
          <input id="ch-topic" className="input" value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} />
        </Field>
        <ErrorLine error={Object.keys(errs).length ? null : make.error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancel')}</button>
          <button className="btn btn-primary" disabled={!v.name || make.isPending}>{tr('Create')}</button>
        </div>
      </form>
    </Dialog>
  );
}
