import { tr } from '../lib/i18n';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { Plus } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { AppIcon, useApps, type AppT, type Color } from '../lib/apps';
import { Dialog, Empty, ErrorLine, Field, fieldErrors, Page, Skeleton, stagger, useToast } from '../ui';
import { IconPicker } from './AppView';

type Template = { key: string; name: string; icon: string; color: Color; description: string; types: string[] };

export function Apps() {
  const { ws, base, canEdit } = useWs();
  const apps = useApps();
  const templates = useQuery({ queryKey: [ws.id, 'apps', 'templates'], queryFn: () => api.get<Template[]>(`${base}/templates`), staleTime: Infinity });
  const [making, setMaking] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const install = useMutation({
    mutationFn: (t: Template) => api.post<AppT>(`${base}/apps`, { name: t.name, template: t.key }),
    onSuccess: (a) => (qc.invalidateQueries({ queryKey: [ws.id, 'apps'] }), toast(tr('{0} added', a.name)), nav(`/w/${ws.id}/apps/${a.id}`)),
  });
  const mine = apps.data ?? [];
  const taken = new Set(mine.map((a) => a.template).filter(Boolean));
  return (
    <Page
      wide
      title={tr('Apps')}
      sub={tr('Build your own tools on top of Surge. Every record can link to anything else in the workspace, and every change is recorded.')}
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => setMaking(true)}>
            <Plus size={14} weight="bold" />{' '}{tr('New app')}</button>
        )
      }
    >
      {apps.isLoading ? (
        <Skeleton rows={2} h={90} />
      ) : mine.length ? (
        <div className="grid g3" style={{ marginBottom: 32 }}>
          {mine.map((a, i) => {
            const count = a.types.reduce((s, t) => s + (t.count ?? 0), 0);
            return (
              <motion.div key={a.id} {...stagger(i)}>
                <Link to={`/w/${ws.id}/apps/${a.id}`} className="card card-hover app-card">
                  <AppIcon icon={a.icon} color={a.color} box={40} size={22} />
                  <div className="col" style={{ gap: 2, minWidth: 0 }}>
                    <b className="truncate">{a.name}</b>
                    <span className="tiny faint">
                      {count} {count === 1 ? tr('record') : tr('records')}
                      {a.types.length > 1 ? tr(' · {0} tables', a.types.length) : ''}
                    </span>
                  </div>
                </Link>
              </motion.div>
            );
          })}
        </div>
      ) : (
        <Empty icon={<AppIcon icon="squares" color="sky" />} title={tr('No apps yet')} text={tr('Start from a template below or make one from scratch. You can change every field later.')} />
      )}

      <h2 className="eyebrow" style={{ margin: '0 0 12px' }}>{tr('Templates')}</h2>
      <div className="grid g3">
        {templates.data?.map((t, i) => (
          <motion.div key={t.key} className="card app-tpl" {...stagger(i)}>
            <div className="row" style={{ gap: 12 }}>
              <AppIcon icon={t.icon} color={t.color} box={36} size={20} />
              <b>{tr(t.name)}</b>
            </div>
            <p className="small muted" style={{ margin: '10px 0 14px' }}>
              {tr(t.description)}
            </p>
            {canEdit && (
              <button className="btn btn-sm" disabled={install.isPending} onClick={() => install.mutate(t)}>
                {taken.has(t.key) ? tr('Add another') : tr('Add')}
              </button>
            )}
          </motion.div>
        ))}
      </div>
      <ErrorLine error={install.error} />
      {making && <NewApp onClose={() => setMaking(false)} />}
    </Page>
  );
}

function NewApp({ onClose }: { onClose: () => void }) {
  const { ws, base } = useWs();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [v, setV] = useState({ name: '', icon: 'rocket', color: 'sky' as Color, description: '' });
  const make = useMutation({
    mutationFn: () => api.post<AppT>(`${base}/apps`, { ...v, description: v.description || null }),
    onSuccess: (a) => (qc.invalidateQueries({ queryKey: [ws.id, 'apps'] }), nav(`/w/${ws.id}/apps/${a.id}`)),
  });
  const errs = fieldErrors(make.error);
  return (
    <Dialog open onClose={onClose} label={tr('New app')}>
      <form className="col gap-12" style={{ padding: 20, width: 420, maxWidth: '100%' }} onSubmit={(e) => (e.preventDefault(), make.mutate())}>
        <h3 style={{ margin: 0 }}>{tr('New app')}</h3>
        <Field label={tr('Name')} htmlFor="n-name" error={errs.name}>
          <input id="n-name" className="input" autoFocus placeholder={tr('Partners, Orders, Bugs…')} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
        <Field label={tr('What it\'s for')} htmlFor="n-desc">
          <input id="n-desc" className="input" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </Field>
        <IconPicker icon={v.icon} color={v.color} set={(p) => setV({ ...v, ...p })} />
        <ErrorLine error={Object.keys(errs).length ? null : make.error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancel')}</button>
          <button className="btn btn-primary" disabled={!v.name.trim() || make.isPending}>{tr('Create')}</button>
        </div>
      </form>
    </Dialog>
  );
}
