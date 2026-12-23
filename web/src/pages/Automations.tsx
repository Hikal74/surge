import { lang, tr } from '../lib/i18n';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDown, ArrowUp, CheckCircle, ClockCounterClockwise, Copy, Lightning, Pause, Play, Plus, Trash, WarningCircle, XCircle } from '@phosphor-icons/react';
import { api, qs, getKinds } from '../lib/api';
import { useWs } from '../lib/session';
import { ago } from '../lib/format';
import { useApps, useMembers } from '../lib/apps';
import { ConfirmButton, Dialog, Empty, ErrorLine, Field, fieldErrors, Page, Sheet, Skeleton, stagger, useToast } from '../ui';

type Trigger =
  | { type: 'change'; kind: string; action: 'create' | 'update' | 'delete' | 'any'; field?: string }
  | { type: 'schedule'; every: 'hour' | 'day' | 'week'; at: string; weekday: number }
  | { type: 'metric'; metric_id: number; op: 'above' | 'below'; value: number }
  | { type: 'webhook' }
  | { type: 'manual' };
type Condition = { field: string; op: string; value?: string | number };
type Step = { type: string; [k: string]: any };
type Draft = { name: string; enabled: boolean; trigger: Trigger; conditions: Condition[]; steps: Step[] };
type Auto = Draft & { id: number; hook_hint: string | null; paused_reason: string | null; next_at: string | null; created_by: string | null; last: { status: string; cause: string; created_at: string } | null; runs: number; failed: number };
type Run = { id: number; status: 'ok' | 'failed' | 'skipped'; cause: string; steps: { type: string; ok: boolean; note: string }[]; ms: number; created_at: string };
type Kind = { key: string; label: string; plural: string; app?: string };
type FieldInfo = { key: string; name: string; type: string; options?: { value: string }[] };

const DAYS = [tr('Sunday'), tr('Monday'), tr('Tuesday'), tr('Wednesday'), tr('Thursday'), tr('Friday'), tr('Saturday')];
const ACTION = { create: tr('is added'), update: tr('is changed'), delete: tr('is deleted'), any: tr('is added, changed or deleted') };
const OPS: [string, string][] = [
  ['is', 'is'],
  ['is_not', tr('is not')],
  ['became', tr('just became')],
  ['contains', 'contains'],
  ['above', tr('is above')],
  ['below', tr('is below')],
  ['filled', tr('is filled in')],
  ['empty', tr('is empty')],
];
const STEP_LABEL: Record<string, string> = {
  create_task: tr('Create a task'),
  create_record: tr('Add a record to an app'),
  update_record: tr('Change the record'),
  notify: tr('Notify people'),
  post_message: tr('Post in a channel'),
  add_metric: tr('Record a metric'),
  webhook: tr('Send to another service'),
};

const MORE_LABEL: Record<string, string> = {
  sync: tr('Sync a connected tool'),
  ask: tr('Ask an assistant'),
  tasks_from_answer: tr('Turn the answer into tasks'),
  send_telegram: tr('Send to Telegram'),
  call_tool: tr('Run an app action'),
};
const stepLabel = (t: string) => STEP_LABEL[t] ?? MORE_LABEL[t] ?? t;

const blank: Draft = { name: '', enabled: true, trigger: { type: 'change', kind: 'task', action: 'create' }, conditions: [], steps: [{ type: 'notify', to: ['owners'], message: '' }] };

const RECIPES: { name: string; text: string; draft: (ctx: { general?: number }) => Draft }[] = [
  {
    name: tr('Celebrate finished tasks'),
    text: tr('When a task is marked done, post it in #general.'),
    draft: ({ general }) => ({
      name: tr('Celebrate finished tasks'),
      enabled: true,
      trigger: { type: 'change', kind: 'task', action: 'update', field: 'status' },
      conditions: [{ field: 'status', op: 'became', value: 'done' }],
      steps: [{ type: 'post_message', channel_id: general, message: tr('{{actor}} finished “{{record.title}}”') }],
    }),
  },
  {
    name: tr('Score every new idea'),
    text: tr('When an idea is added, create a task to score it within three days.'),
    draft: () => ({
      name: tr('Score every new idea'),
      enabled: true,
      trigger: { type: 'change', kind: 'idea', action: 'create' },
      conditions: [],
      steps: [{ type: 'create_task', title: tr('Score the idea “{{record.title}}”'), assignee: 'actor', due_days: 3, priority: 1 }],
    }),
  },
  {
    name: tr('Weekly review'),
    text: tr('Every Monday at 9:00, create a review task and remind the team.'),
    draft: ({ general }) => ({
      name: tr('Weekly review'),
      enabled: true,
      trigger: { type: 'schedule', every: 'week', weekday: 1, at: '09:00' },
      conditions: [],
      steps: [
        { type: 'create_task', title: tr('Weekly review {{today}}'), assignee: 'creator', due_days: 0, priority: 2 },
        { type: 'post_message', channel_id: general, message: tr('Weekly review today. Bring your numbers.') },
      ],
    }),
  },
  {
    name: tr('Investor said yes'),
    text: tr('When an investor moves to committed, tell every owner.'),
    draft: () => ({
      name: tr('Investor said yes'),
      enabled: true,
      trigger: { type: 'change', kind: 'investor', action: 'update', field: 'stage' },
      conditions: [{ field: 'stage', op: 'became', value: 'committed' }],
      steps: [{ type: 'notify', to: ['owners'], message: tr('{{record.name}} committed {{record.amount}}') }],
    }),
  },
  {
    name: tr('Strong interview signal'),
    text: tr('When an interview with a strong signal is logged, let everyone know.'),
    draft: ({ general }) => ({
      name: tr('Strong interview signal'),
      enabled: true,
      trigger: { type: 'change', kind: 'interview', action: 'create' },
      conditions: [{ field: 'signal', op: 'is', value: 'strong' }],
      steps: [{ type: 'post_message', channel_id: general, message: tr('Strong signal from an interview: {{record.summary}}') }],
    }),
  },
  {
    name: tr('Orders from your shop'),
    text: tr('When your shop or form calls Surge, add the sale to a metric.'),
    draft: () => ({ name: tr('Orders from your shop'), enabled: true, trigger: { type: 'webhook' }, conditions: [], steps: [{ type: 'add_metric', mode: 'add', value: '{{payload.amount}}' }] }),
  },
];

const useKinds = () => {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'records', 'kinds'], queryFn: () => getKinds<Kind>(base), staleTime: 60_000 }).data ?? [];
};
const useChannels = () => {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'channels'], queryFn: () => api.get<{ id: number; name: string }[]>(`${base}/channels`) }).data ?? [];
};
const useMetrics = () => {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'metrics', 'all'], queryFn: () => api.get<{ items: { id: number; name: string }[] }>(`${base}/metrics${qs({ pageSize: 200 })}`) }).data?.items ?? [];
};
const useFields = (kind?: string) => {
  const { ws, base } = useWs();
  return useQuery({ queryKey: [ws.id, 'automations', 'fields', kind], queryFn: () => api.get<FieldInfo[]>(`${base}/automations/fields${qs({ kind })}`), enabled: !!kind }).data ?? [];
};

function describe(a: Draft, kinds: Kind[], metrics: { id: number; name: string }[]) {
  const t = a.trigger;
  if (t.type === 'change') {
    const k = kinds.find((x) => x.key === t.kind);
    const an = (w: string) => (lang !== 'en' ? w : /^[aeiou]/i.test(w) ? `an ${w}` : `a ${w}`);
    return tr('When {0} {1}', k ? (k.app ? tr('{0} in {1}', an(tr(k.label)), k.app) : an(tr(k.label).toLowerCase())) : tr('a record'), t.field ? tr('changes its {0}', t.field.replace(/_/g, ' ')) : ACTION[t.action]);
  }
  if (t.type === 'schedule') return t.every === 'hour' ? tr('Every hour at :{0}', t.at.slice(3)) : t.every === 'day' ? tr('Every day at {0}', t.at) : tr('Every {0} at {1}', DAYS[t.weekday], t.at);
  if (t.type === 'metric') return tr('When {0} goes {1} {2}', metrics.find((m) => m.id === t.metric_id)?.name ?? tr('a metric'), tr(t.op), t.value);
  if (t.type === 'webhook') return tr('When another tool calls its address');
  return tr('When you press Run');
}

export function Automations() {
  const { ws, base, canEdit } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: [ws.id, 'automations'], queryFn: () => api.get<Auto[]>(`${base}/automations`) });
  const kinds = useKinds();
  const metrics = useMetrics();
  const channels = useChannels();
  const [editing, setEditing] = useState<{ id?: number; draft: Draft } | null>(null);
  const [history, setHistory] = useState<Auto | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: [ws.id, 'automations'] });
  const toggle = useMutation({ mutationFn: (a: Auto) => api.patch(`${base}/automations/${a.id}`, { enabled: !a.enabled }), onSuccess: refresh });
  const run = useMutation({ mutationFn: (a: Auto) => api.post(`${base}/automations/${a.id}/run`, {}), onSuccess: () => (toast(tr('Started')), setTimeout(refresh, 600)) });
  const items = list.data ?? [];
  const general = channels.find((c) => c.name === 'general')?.id ?? channels[0]?.id;
  return (
    <Page
      wide
      title={tr('Automations')}
      sub={tr('Let Surge do the routine work. Pick what starts it, add conditions if you need them, then the steps to take. Every run is recorded.')}
      actions={
        canEdit && (
          <button className="btn btn-primary" onClick={() => setEditing({ draft: { ...blank, steps: [{ ...blank.steps[0] }] } })}>
            <Plus size={14} weight="bold" />{' '}{tr('New automation')}</button>
        )
      }
    >
      {list.isLoading ? (
        <Skeleton rows={3} h={70} />
      ) : items.length ? (
        <div className="col gap-8" style={{ marginBottom: 30 }}>
          {items.map((a, i) => (
            <motion.div key={a.id} className={`card auto-row${a.enabled ? '' : ' off'}`} {...stagger(i)}>
              <span className={`auto-icon${a.enabled ? ' on' : ''}`}>
                <Lightning size={17} weight="fill" />
              </span>
              <button className="grow col auto-main" onClick={() => canEdit && setEditing({ id: a.id, draft: a })} disabled={!canEdit}>
                <b>{a.name}</b>
                <span className="small muted">
                  {describe(a, kinds, metrics)} → {a.steps.map((s) => stepLabel(s.type).toLowerCase()).join(', then ')}
                </span>
                {a.paused_reason && (
                  <span className="tiny down row gap-4">
                    <WarningCircle size={12} /> {a.paused_reason}
                  </span>
                )}
              </button>
              <button className="btn btn-ghost btn-sm auto-last" onClick={() => setHistory(a)}>
                {a.last ? (
                  <>
                    {a.last.status === 'ok' ? <CheckCircle size={14} className="up" weight="fill" /> : <XCircle size={14} className="down" weight="fill" />}
                    <span className="tiny">{ago(a.last.created_at)}</span>
                  </>
                ) : (
                  <span className="tiny faint">{tr('Never ran')}</span>
                )}
                <ClockCounterClockwise size={13} />
              </button>
              {canEdit && (a.trigger.type === 'manual' || a.trigger.type === 'schedule' || a.trigger.type === 'webhook') && a.enabled && (
                <button className="btn btn-sm" onClick={() => run.mutate(a)}>
                  <Play size={12} weight="fill" />{' '}{tr('Run')}</button>
              )}
              {canEdit && (
                <button className="btn btn-ghost btn-icon btn-sm" onClick={() => toggle.mutate(a)} aria-label={a.enabled ? tr('Pause') : tr('Turn on')} title={a.enabled ? tr('Pause') : tr('Turn on')}>
                  {a.enabled ? <Pause size={14} /> : <Play size={14} />}
                </button>
              )}
            </motion.div>
          ))}
          <ErrorLine error={toggle.error ?? run.error} />
        </div>
      ) : (
        <Empty icon={<Lightning size={26} />} title={tr('No automations yet')} text={tr('Start from a recipe below, or build your own from scratch.')} />
      )}
      {canEdit && (
        <>
          <h2 className="eyebrow" style={{ margin: '0 0 12px' }}>{tr('Recipes')}</h2>
          <div className="grid g3">
            {RECIPES.map((r, i) => (
              <motion.button key={r.name} className="card card-hover recipe" {...stagger(i)} onClick={() => setEditing({ draft: r.draft({ general }) })}>
                <Lightning size={16} weight="fill" className="hi" />
                <b>{r.name}</b>
                <span className="small muted">{r.text}</span>
              </motion.button>
            ))}
          </div>
        </>
      )}
      {editing && <Builder key={editing.id ?? 'new'} id={editing.id} initial={editing.draft} onClose={() => setEditing(null)} existing={items.find((x) => x.id === editing.id)} />}
      {history && <History a={history} onClose={() => setHistory(null)} />}
    </Page>
  );
}

function History({ a, onClose }: { a: Auto; onClose: () => void }) {
  const { ws, base } = useWs();
  const runs = useQuery({ queryKey: [ws.id, 'automations', 'runs', a.id], queryFn: () => api.get<Run[]>(`${base}/automations/${a.id}/runs`) });
  return (
    <Sheet open onClose={onClose} title={tr('History · {0}', a.name)}>
      {runs.isLoading ? (
        <Skeleton rows={4} />
      ) : !runs.data?.length ? (
        <p className="small muted">{tr('It hasn\'t run yet.')}</p>
      ) : (
        <div className="col gap-8">
          {runs.data.map((r) => (
            <div key={r.id} className="card-flat run">
              <div className="row between">
                <span className="row gap-4 small">
                  {r.status === 'ok' ? <CheckCircle size={15} weight="fill" className="up" /> : r.status === 'failed' ? <XCircle size={15} weight="fill" className="down" /> : <WarningCircle size={15} weight="fill" className="faint" />}
                  <b>{r.cause}</b>
                </span>
                <span className="tiny faint">
                  {ago(r.created_at)} · {r.ms}{' '}{tr('ms')}</span>
              </div>
              {r.steps.map((s, i) => (
                <div key={i} className={`tiny run-step${s.ok ? '' : ' bad'}`}>
                  {stepLabel(s.type)}: {s.note}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

function Builder({ id, initial, existing, onClose }: { id?: number; initial: Draft; existing?: Auto; onClose: () => void }) {
  const { ws, base, isOwner } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const kinds = useKinds();
  const metrics = useMetrics();
  const [d, setD] = useState<Draft>(() => JSON.parse(JSON.stringify(initial)));
  const [hook, setHook] = useState<string | null>(null);
  const t = d.trigger;
  const fields = useFields(t.type === 'change' ? t.kind : undefined);
  const setT = (x: Trigger) => setD({ ...d, trigger: x, conditions: [], steps: d.steps.filter((s) => s.type !== 'update_record' || (x.type === 'change' && x.kind.startsWith('record:'))) });
  const save = useMutation({
    mutationFn: () => (id ? api.put<Auto>(`${base}/automations/${id}`, d) : api.post<Auto>(`${base}/automations`, d)),
    onSuccess: (a) => {
      qc.invalidateQueries({ queryKey: [ws.id, 'automations'] });
      toast(id ? tr('Saved') : tr('Automation is on'));
      if (!id && a.trigger.type === 'webhook') makeHook.mutate(a.id);
      else onClose();
    },
  });
  const makeHook = useMutation({ mutationFn: (aid: number) => api.post<{ path: string }>(`${base}/automations/${aid}/hook`, {}), onSuccess: (r) => setHook(`${location.origin}${r.path}`) });
  const del = useMutation({ mutationFn: () => api.del(`${base}/automations/${id}`), onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id, 'automations'] }), toast(tr('Removed')), onClose()) });
  const errs = fieldErrors(save.error);
  const condFields: FieldInfo[] = t.type === 'metric' ? [{ key: 'value', name: 'value', type: 'number' }] : fields;
  const setStep = (i: number, s: Step) => setD({ ...d, steps: d.steps.map((x, j) => (j === i ? s : x)) });
  const moveStep = (i: number, by: number) => {
    const s = [...d.steps];
    const [x] = s.splice(i, 1);
    s.splice(Math.max(0, Math.min(s.length, i + by)), 0, x);
    setD({ ...d, steps: s });
  };
  if (hook)
    return (
      <Dialog open onClose={onClose} label={tr('Webhook address')}>
        <div className="col gap-12" style={{ padding: 20, width: 520, maxWidth: '100%' }}>
          <h3 style={{ margin: 0 }}>{tr('Your secret address')}</h3>
          <p className="small muted" style={{ margin: 0 }}>{tr('Other tools send a POST with JSON to this address to start the automation. It is shown only once. Anyone who has it can start the automation, so treat it like a password.')}</p>
          <div className="row gap-4">
            <input className="input mono grow" readOnly value={hook} onFocus={(e) => e.target.select()} aria-label={tr('Webhook address')} />
            <button className="btn btn-icon" onClick={() => navigator.clipboard?.writeText(hook).then(() => toast(tr('Copied')))} aria-label={tr('Copy')}>
              <Copy size={14} />
            </button>
          </div>
          <p className="tiny faint" style={{ margin: 0 }}>{tr('Values you send are available as')}{' '}{tr('{{payload.name}}')}{tr('. At most 60 calls a minute and 16 KB each.')}</p>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-primary" onClick={onClose}>{tr('Done')}</button>
          </div>
        </div>
      </Dialog>
    );
  return (
    <Sheet
      open
      onClose={onClose}
      title={id ? tr('Edit automation') : tr('New automation')}
      footer={
        <div className="row between" style={{ width: '100%' }}>
          {id ? <ConfirmButton onConfirm={() => del.mutate()} busy={del.isPending} /> : <span />}
          <button className="btn btn-primary" onClick={() => save.mutate()} disabled={save.isPending || !d.name.trim()}>
            {id ? tr('Save') : tr('Turn it on')}
          </button>
        </div>
      }
    >
      <div className="col gap-16">
        <Field label={tr('Name')} htmlFor="au-name" error={errs.name}>
          <input id="au-name" className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={tr('What it does, in a few words')} />
        </Field>

        <section className="builder-block">
          <div className="eyebrow">{tr('1 · When')}</div>
          <select
            className="select"
            value={t.type}
            aria-label={tr('What starts it')}
            onChange={(e) => {
              const v = e.target.value;
              setT(
                v === 'change'
                  ? { type: 'change', kind: 'task', action: 'create' }
                  : v === 'schedule'
                    ? { type: 'schedule', every: 'day', at: '09:00', weekday: 1 }
                    : v === 'metric'
                      ? { type: 'metric', metric_id: metrics[0]?.id ?? 0, op: 'above', value: 0 }
                      : { type: v as 'webhook' | 'manual' },
              );
            }}
          >
            <option value="change">{tr('Something is added or changed')}</option>
            <option value="schedule">{tr('On a schedule')}</option>
            <option value="metric">{tr('A metric crosses a line')}</option>
            <option value="webhook">{tr('Another tool calls Surge')}</option>
            <option value="manual">{tr('Only when I press Run')}</option>
          </select>
          {t.type === 'change' && (
            <div className="row wrap gap-8">
              <select className="select grow" value={t.kind} onChange={(e) => setT({ ...t, kind: e.target.value, field: undefined })} aria-label={tr('Kind of record')}>
                {kinds.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.app ? `${k.app} · ${k.plural}` : k.plural}
                  </option>
                ))}
              </select>
              <select className="select grow" value={t.field ? 'field' : t.action} onChange={(e) => setD({ ...d, trigger: e.target.value === 'field' ? { ...t, action: 'update', field: fields[0]?.key } : { ...t, action: e.target.value as any, field: undefined } })} aria-label={tr('What happens')}>
                <option value="create">{tr('is added')}</option>
                <option value="update">{tr('is changed')}</option>
                <option value="field">{tr('a field changes')}</option>
                <option value="delete">{tr('is deleted')}</option>
                <option value="any">{tr('anything happens to it')}</option>
              </select>
              {t.field !== undefined && (
                <select className="select grow" value={t.field} onChange={(e) => setD({ ...d, trigger: { ...t, field: e.target.value } })} aria-label={tr('Field')}>
                  {fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {t.type === 'schedule' && (
            <div className="row wrap gap-8">
              <select className="select" value={t.every} onChange={(e) => setD({ ...d, trigger: { ...t, every: e.target.value as any } })} aria-label={tr('How often')}>
                <option value="hour">{tr('Every hour')}</option>
                <option value="day">{tr('Every day')}</option>
                <option value="week">{tr('Every week')}</option>
              </select>
              {t.every === 'week' && (
                <select className="select" value={t.weekday} onChange={(e) => setD({ ...d, trigger: { ...t, weekday: Number(e.target.value) } })} aria-label={tr('Day')}>
                  {DAYS.map((x, i) => (
                    <option key={x} value={i}>{tr('on')}{' '}{x}
                    </option>
                  ))}
                </select>
              )}
              <input className="input" type="time" style={{ width: 120 }} value={t.at} onChange={(e) => setD({ ...d, trigger: { ...t, at: e.target.value || '09:00' } })} aria-label={tr('Time')} />
            </div>
          )}
          {t.type === 'metric' && (
            <div className="row wrap gap-8">
              <select className="select grow" value={t.metric_id} onChange={(e) => setD({ ...d, trigger: { ...t, metric_id: Number(e.target.value) } })} aria-label={tr('Metric')}>
                {!metrics.length && <option value={0}>{tr('Add a metric first')}</option>}
                {metrics.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <select className="select" value={t.op} onChange={(e) => setD({ ...d, trigger: { ...t, op: e.target.value as any } })} aria-label={tr('Direction')}>
                <option value="above">{tr('goes above')}</option>
                <option value="below">{tr('drops below')}</option>
              </select>
              <input className="input" type="number" style={{ width: 120 }} value={t.value} onChange={(e) => setD({ ...d, trigger: { ...t, value: Number(e.target.value) } })} aria-label={tr('Line')} />
            </div>
          )}
          {t.type === 'webhook' && (
            <p className="tiny muted" style={{ margin: 0 }}>
              {existing?.hook_hint ? tr('Its address ends in …{0}. ', existing.hook_hint) : tr('You get a secret address after saving. ')}{tr('Make, Zapier, a shop, a form or your own script can call it.')}{id && (
                <>
                  {' '}
                  <button className="link-btn" onClick={() => makeHook.mutate(id)}>{tr('Make a new address')}</button>
                </>
              )}
            </p>
          )}
        </section>

        {t.type !== 'schedule' && t.type !== 'manual' && (
          <section className="builder-block">
            <div className="eyebrow">{tr('2 · Only if (optional)')}</div>
            {d.conditions.map((c, i) => (
              <div key={i} className="row wrap gap-4">
                {t.type === 'webhook' ? (
                  <input className="input grow" value={c.field} placeholder={tr('payload.amount')} onChange={(e) => setD({ ...d, conditions: d.conditions.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)) })} aria-label={tr('Value from the call')} />
                ) : (
                  <select className="select grow" value={c.field} onChange={(e) => setD({ ...d, conditions: d.conditions.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)) })} aria-label={tr('Field')}>
                    {condFields.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                )}
                <select className="select" style={{ width: 140 }} value={c.op} onChange={(e) => setD({ ...d, conditions: d.conditions.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)) })} aria-label={tr('Check')}>
                  {OPS.filter(([k]) => k !== 'became' || t.type === 'change').map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
                {c.op !== 'empty' && c.op !== 'filled' && (
                  <ValueInput field={condFields.find((f) => f.key === c.field)} value={c.value} set={(v) => setD({ ...d, conditions: d.conditions.map((x, j) => (j === i ? { ...x, value: v } : x)) })} />
                )}
                <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setD({ ...d, conditions: d.conditions.filter((_, j) => j !== i) })} aria-label={tr('Remove condition')}>
                  <Trash size={13} />
                </button>
              </div>
            ))}
            {d.conditions.length < 10 && (
              <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setD({ ...d, conditions: [...d.conditions, { field: t.type === 'webhook' ? 'payload.' : (condFields[0]?.key ?? ''), op: 'is', value: '' }] })}>
                <Plus size={12} />{' '}{tr('Condition')}</button>
            )}
          </section>
        )}

        <section className="builder-block">
          <div className="eyebrow">{t.type === 'schedule' || t.type === 'manual' ? '2' : '3'}{' '}{tr('· Then')}</div>
          <AnimatePresence initial={false}>
            {d.steps.map((s, i) => (
              <motion.div key={i} layout className="card-flat step" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <div className="row gap-4">
                  <span className="step-n">{i + 1}</span>
                  <select className="select grow" value={s.type} onChange={(e) => setStep(i, defaults(e.target.value))} aria-label={tr('Step')}>
                    {Object.entries(STEP_LABEL)
                      .filter(([k]) => (k !== 'update_record' || (t.type === 'change' && t.kind.startsWith('record:'))) && (k !== 'webhook' || isOwner || s.type === 'webhook'))
                      .map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                  </select>
                  <button className="btn btn-ghost btn-icon btn-sm" onClick={() => moveStep(i, -1)} disabled={!i} aria-label={tr('Move up')}>
                    <ArrowUp size={12} />
                  </button>
                  <button className="btn btn-ghost btn-icon btn-sm" onClick={() => moveStep(i, 1)} disabled={i === d.steps.length - 1} aria-label={tr('Move down')}>
                    <ArrowDown size={12} />
                  </button>
                  <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setD({ ...d, steps: d.steps.filter((_, j) => j !== i) })} disabled={d.steps.length === 1} aria-label={tr('Remove step')}>
                    <Trash size={12} />
                  </button>
                </div>
                <StepForm s={s} set={(x) => setStep(i, x)} kind={t.type === 'change' ? t.kind : undefined} />
              </motion.div>
            ))}
          </AnimatePresence>
          {d.steps.length < 10 && (
            <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setD({ ...d, steps: [...d.steps, defaults('create_task')] })}>
              <Plus size={12} />{' '}{tr('Step')}</button>
          )}
          <p className="tiny faint" style={{ margin: 0 }}>{tr('In any text you can use')}{' '}{tr('{{record.title}}')}{' '}{tr('or any other field,')}{' '}{tr('{{actor}}')}{' '}{tr('for whoever made the change,')}{' '}{tr('{{today}}')}
            {t.type === 'webhook' ? tr(', and {{payload.name}} for values sent to it') : ''}.
          </p>
        </section>
        <ErrorLine error={save.error ?? del.error ?? makeHook.error} />
        <p className="tiny faint" style={{ margin: 0 }}>{tr('It runs with your permissions. If you lose edit access, it pauses. Saving makes you its owner.')}</p>
      </div>
    </Sheet>
  );
}

function defaults(type: string): Step {
  switch (type) {
    case 'create_task':
      return { type, title: '', priority: 0 };
    case 'create_record':
      return { type, type_id: 0, data: {} };
    case 'update_record':
      return { type, data: {} };
    case 'notify':
      return { type, to: ['owners'], message: '' };
    case 'post_message':
      return { type, channel_id: 0, message: '' };
    case 'add_metric':
      return { type, metric_id: 0, mode: 'add', value: '1' };
    default:
      return { type, url: 'https://' };
  }
}

function ValueInput({ field, value, set }: { field?: FieldInfo; value: unknown; set: (v: string | number) => void }) {
  if (field?.options?.length)
    return (
      <select className="select" style={{ width: 160 }} value={String(value ?? '')} onChange={(e) => set(e.target.value)} aria-label={tr('Value')}>
        <option value="">—</option>
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.value}
          </option>
        ))}
      </select>
    );
  const num = field && ['number', 'money', 'percent', 'rating'].includes(field.type);
  return <input className="input" style={{ width: 160 }} type={num ? 'number' : 'text'} value={String(value ?? '')} onChange={(e) => set(num && e.target.value !== '' ? Number(e.target.value) : e.target.value)} aria-label={tr('Value')} />;
}

function StepForm({ s, set, kind }: { s: Step; set: (s: Step) => void; kind?: string }) {
  const members = useMembers().data ?? [];
  const channels = useChannels();
  const metrics = useMetrics();
  const apps = useApps().data ?? [];
  const types = apps.flatMap((a) => a.types.map((t) => ({ ...t, app: a.name })));
  const target = s.type === 'create_record' ? types.find((t) => t.id === s.type_id) : s.type === 'update_record' && kind ? types.find((t) => `record:${t.id}` === kind) : undefined;
  const text = (k: string, label: string, ph = '', long = false) => (
    <Field label={label} htmlFor={`st-${k}`}>
      {long ? (
        <textarea id={`st-${k}`} className="textarea" rows={3} value={s[k] ?? ''} placeholder={ph} onChange={(e) => set({ ...s, [k]: e.target.value })} />
      ) : (
        <input id={`st-${k}`} className="input" value={s[k] ?? ''} placeholder={ph} onChange={(e) => set({ ...s, [k]: e.target.value })} />
      )}
    </Field>
  );
  switch (s.type) {
    case 'create_task':
      return (
        <div className="col gap-8">
          {text('title', tr('Title'), 'Call {{record.name}}')}
          <div className="form-2">
            <Field label={tr('Give it to')} htmlFor="st-as">
              <select id="st-as" className="select" value={String(s.assignee ?? '')} onChange={(e) => set({ ...s, assignee: e.target.value === '' ? undefined : /^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value })}>
                <option value="">{tr('Nobody')}</option>
                <option value="actor">{tr('Whoever made the change')}</option>
                <option value="creator">{tr('Me')}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tr('Due in days')} htmlFor="st-due">
              <input id="st-due" className="input" type="number" min={0} max={365} value={s.due_days ?? ''} onChange={(e) => set({ ...s, due_days: e.target.value === '' ? undefined : Number(e.target.value) })} />
            </Field>
          </div>
        </div>
      );
    case 'notify':
      return (
        <div className="col gap-8">
          <div className="chips">
            {(
              [
                ['owners', tr('Owners')],
                ['everyone', tr('Everyone')],
                ['actor', tr('Whoever made the change')],
                ...members.map((m) => [m.id, m.name]),
              ] as [string | number, string][]
            ).map(([v, l]) => {
              const on = (s.to as (string | number)[]).includes(v);
              return (
                <button key={String(v)} type="button" className={`chip c-sky toggle${on ? ' on' : ''}`} onClick={() => set({ ...s, to: on ? s.to.filter((x: string | number) => x !== v) : [...s.to, v] })}>
                  {l}
                </button>
              );
            })}
          </div>
          {text('message', tr('Message'), '{{record.title}} needs a look')}
        </div>
      );
    case 'post_message':
      return (
        <div className="col gap-8">
          <select className="select" value={s.channel_id} onChange={(e) => set({ ...s, channel_id: Number(e.target.value) })} aria-label={tr('Channel')}>
            <option value={0}>{tr('Pick a channel')}</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.name}
              </option>
            ))}
          </select>
          {text('message', tr('Message'), '', true)}
        </div>
      );
    case 'add_metric':
      return (
        <div className="row wrap gap-4">
          <select className="select grow" value={s.metric_id} onChange={(e) => set({ ...s, metric_id: Number(e.target.value) })} aria-label={tr('Metric')}>
            <option value={0}>{tr('Pick a metric')}</option>
            {metrics.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <select className="select" value={s.mode} onChange={(e) => set({ ...s, mode: e.target.value })} aria-label={tr('How')}>
            <option value="add">{tr('add')}</option>
            <option value="set">{tr('set to')}</option>
          </select>
          <input className="input" style={{ width: 160 }} value={s.value} onChange={(e) => set({ ...s, value: e.target.value })} aria-label={tr('Value')} placeholder={tr('1 or {{payload.amount}}')} />
        </div>
      );
    case 'webhook':
      return (
        <div className="col gap-8">
          {text('url', tr('Address'), 'https://hook.example.com/…')}
          {text('body', tr('Message (optional, JSON)'), tr('Leave empty to send the record as JSON'), true)}
          <p className="tiny faint" style={{ margin: 0 }}>{tr('Only https addresses on the public internet. Owners only.')}</p>
        </div>
      );
    case 'create_record':
    case 'update_record':
      return (
        <div className="col gap-8">
          {s.type === 'create_record' && (
            <select className="select" value={s.type_id} onChange={(e) => set({ ...s, type_id: Number(e.target.value), data: {} })} aria-label={tr('Table')}>
              <option value={0}>{tr('Pick an app')}</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.app === t.name ? t.name : `${t.app} · ${t.name}`}
                </option>
              ))}
            </select>
          )}
          {target?.fields
            .filter((f) => f.type !== 'link')
            .map((f) => (
              <div key={f.key} className="row gap-4">
                <span className="small" style={{ width: 120, flex: 'none' }}>
                  {f.name}
                </span>
                {f.options?.length ? (
                  <select className="select grow" value={s.data[f.key] ?? ''} onChange={(e) => set({ ...s, data: clean({ ...s.data, [f.key]: e.target.value }) })} aria-label={f.name}>
                    <option value="">{s.type === 'update_record' ? tr('Leave as is') : '—'}</option>
                    {f.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.value}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input className="input grow" value={s.data[f.key] ?? ''} placeholder={s.type === 'update_record' ? tr('Leave as is') : ''} onChange={(e) => set({ ...s, data: clean({ ...s.data, [f.key]: e.target.value }) })} aria-label={f.name} />
                )}
              </div>
            ))}
        </div>
      );
  }
  return null;
}

const clean = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== ''));
