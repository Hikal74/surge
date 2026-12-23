import { trActivity } from '../lib/activity';
import { tr } from '../lib/i18n';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { At, ChatCircle, Checks, Lightning, Tray, UserFocus } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { ago } from '../lib/format';
import { useInbox, type Note } from '../lib/live';
import { Empty, Page, Skeleton, stagger } from '../ui';

const ICON = { mention: At, reply: ChatCircle, assign: UserFocus, automation: Lightning };
const LABEL = { mention: tr('Mentioned you'), reply: tr('Replied'), assign: tr('Gave you work'), automation: tr('Automation') };

export function Inbox() {
  const { ws, base } = useWs();
  const nav = useNavigate();
  const qc = useQueryClient();
  const inbox = useInbox();
  const read = useMutation({
    mutationFn: (ids?: number[]) => api.post(`${base}/inbox/read`, ids ? { ids } : {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: [ws.id, 'inbox'] }),
  });
  const open = (n: Note) => {
    if (!n.read_at) read.mutate([n.id]);
    if (n.path) nav(`/w/${ws.id}/${n.path}`);
  };
  const items = inbox.data?.items ?? [];
  return (
    <Page
      title={tr('Inbox')}
      sub={tr('Mentions, replies, work given to you, and messages from automations.')}
      actions={
        !!inbox.data?.unread && (
          <button className="btn" onClick={() => read.mutate(undefined)}>
            <Checks size={14} />{' '}{tr('Mark all read')}</button>
        )
      }
    >
      {inbox.isLoading ? (
        <Skeleton rows={4} h={56} />
      ) : !items.length ? (
        <Empty icon={<Tray size={26} />} title={tr('Nothing here yet')} text={tr('When someone mentions you, replies to you or gives you a task, it shows up here.')} />
      ) : (
        <div className="card" style={{ padding: 4 }}>
          {items.map((n, i) => {
            const I = ICON[n.kind];
            return (
              <motion.button key={n.id} className={`inbox-row${n.read_at ? '' : ' unread'}`} onClick={() => open(n)} {...stagger(i)} disabled={!n.path && !!n.read_at}>
                <span className="inbox-icon">
                  <I size={15} weight="bold" />
                </span>
                <span className="grow col" style={{ gap: 2, minWidth: 0, textAlign: 'left' }}>
                  <span className="small">{trActivity(n.summary)}</span>
                  <span className="tiny faint">
                    {LABEL[n.kind]} · {ago(n.created_at)}
                    {!n.path ? tr(' · no longer exists') : ''}
                  </span>
                </span>
                {!n.read_at && <span className="unread-dot" aria-label={tr('Unread')} />}
              </motion.button>
            );
          })}
        </div>
      )}
    </Page>
  );
}
