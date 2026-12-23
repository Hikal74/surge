import { tr } from '../lib/i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Lightning } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { announce } from '../lib/sync';
import type { Workspace } from '../lib/session';
import { ErrorLine, Seg } from '../ui';

type Kind = 'idea' | 'task' | 'doc';
const MODULE: Record<Kind, string> = { idea: 'ideas', task: 'tasks', doc: 'docs' };

export function Quick() {
  const list = useQuery({ queryKey: ['workspaces'], queryFn: () => api.get<Workspace[]>('/workspaces') });
  const [ws, setWs] = useState<number | null>(() => Number(localStorage.getItem('quickWs')) || null);
  const [kind, setKind] = useState<Kind>(() => (localStorage.getItem('quickKind') as Kind) || 'task');
  const [text, setText] = useState('');
  const [done, setDone] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const target = list.data?.find((w) => w.id === ws) ?? list.data?.[0];
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && window.close();
    window.addEventListener('keydown', h);
    window.addEventListener('focus', () => input.current?.focus());
    return () => window.removeEventListener('keydown', h);
  }, []);
  const save = useMutation({
    mutationFn: () => {
      const [first, ...rest] = text.trim().split('\n');
      const body = kind === 'idea' ? { title: first, problem: rest.join('\n') || null } : kind === 'task' ? { title: first, notes: rest.join('\n') || null } : { title: first, body: rest.join('\n') };
      return api.post(`/workspaces/${target!.id}/${MODULE[kind]}`, body);
    },
    onSuccess: () => {
      announce(target!.id, [MODULE[kind], 'home', 'activity', 'search']);
      localStorage.setItem('quickWs', String(target!.id));
      localStorage.setItem('quickKind', kind);
      setText('');
      setDone((d) => d + 1);
      input.current?.focus();
    },
  });
  const submit = (e: FormEvent) => (e.preventDefault(), text.trim() && target && save.mutate());
  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 14, background: 'var(--bg)' }}>
      <motion.form onSubmit={submit} className="card col gap-12" style={{ width: '100%', maxWidth: 560, padding: 16 }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        <div className="row between">
          <span className="row small" style={{ fontWeight: 650 }}>
            <Lightning size={15} weight="fill" style={{ color: 'var(--accent-text)' }} />{' '}{tr('Quick capture')}</span>
          <AnimatePresence>
            {done > 0 && (
              <motion.span key={done} className="row tiny up" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                <Check size={12} weight="bold" />{' '}{tr('Saved')}</motion.span>
            )}
          </AnimatePresence>
        </div>
        <input
          ref={input}
          autoFocus
          className="input"
          style={{ height: 44, fontSize: 16 }}
          value={text.split('\n')[0]}
          onChange={(e) => setText([e.target.value, ...text.split('\n').slice(1)].join('\n'))}
          placeholder={kind === 'idea' ? tr('An idea in one line') : kind === 'task' ? tr('Something to do') : tr('Page title')}
          aria-label={tr('Title')}
          maxLength={300}
        />
        <div className="row between wrap">
          <Seg
            value={kind}
            onChange={setKind}
            options={[
              ['task', tr('Task')],
              ['idea', tr('Idea')],
              ['doc', tr('Note')],
            ]}
          />
          <div className="row">
            {list.data && list.data.length > 1 && (
              <select className="select" style={{ width: 160 }} value={target?.id} onChange={(e) => setWs(Number(e.target.value))} aria-label={tr('Workspace')}>
                {list.data.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
            <button className="btn btn-primary" disabled={!text.trim() || !target || save.isPending}>{tr('Save')}{' '}<kbd>↵</kbd>
            </button>
          </div>
        </div>
        {list.data?.length === 0 && <p className="small muted">{tr('Create a workspace first.')}</p>}
        <ErrorLine error={save.error} />
      </motion.form>
    </div>
  );
}
