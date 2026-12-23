import { locale, tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ArrowDown, ArrowUp, CalendarBlank, CaretLeft, CaretRight, Columns, GearSix, Kanban, Plus, SquaresFour, Table, Trash } from '@phosphor-icons/react';
import { api, qs, getKinds } from '../lib/api';
import { useWs } from '../lib/session';
import { useInvalidate } from '../lib/data';
import { today } from '../lib/format';
import { Board, positionBetween } from '../board';
import { Comments } from '../comments';
import { Connections } from '../connections';
import { ConfirmButton, Dialog, Empty, ErrorLine, Field, fieldErrors, Page, SearchBox, Sheet, Skeleton, spring, stagger, type Tone, useToast } from '../ui';
import {
  AppIcon,
  Cell,
  COLORS,
  FieldInput,
  ICONS,
  titleOf,
  TYPE_LABEL,
  useApps,
  useDebounced,
  useLinkedRefs,
  useMembers,
  type AppField,
  type AppT,
  type AppType,
  type Color,
  type FieldType,
  type Rec,
  type View,
} from '../lib/apps';

const TONE: Record<Color, Tone> = { grey: 'grey', sky: 'blue', orchid: 'violet', blush: 'violet', navy: 'blue', green: 'green', amber: 'amber', red: 'red' };
const VIEW_ICON = { table: Table, board: Kanban, calendar: CalendarBlank, gallery: SquaresFour };
const VIEW_LABEL = { table: tr('Table'), board: tr('Board'), calendar: tr('Calendar'), gallery: tr('Gallery') };

function useRecords(t: AppType | undefined, q: string, sort: string) {
  const { ws, base } = useWs();
  return useQuery({
    queryKey: [ws.id, 'records', t?.id, q, sort],
    queryFn: () => api.get<{ items: Rec[]; total: number }>(`${base}/types/${t!.id}/records${qs({ q, sort, pageSize: 500 })}`),
    enabled: !!t,
  });
}

export function AppView() {
  const { aid } = useParams();
  const { ws, canEdit, isOwner } = useWs();
  const apps = useApps();
  const [params, setParams] = useSearchParams();
  const app = apps.data?.find((a) => a.id === Number(aid));
  const type = app?.types.find((t) => t.id === Number(params.get('type'))) ?? app?.types[0];
  const [viewIdx, setViewIdx] = useState(0);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('');
  const dq = useDebounced(q);
  const records = useRecords(type, dq, sort);
  const members = useMembers().data ?? [];
  const items = records.data?.items ?? [];
  const refs = useLinkedRefs(type?.fields ?? [], items);
  const [editing, setEditing] = useState<Rec | 'new' | null>(null);
  const [preset, setPreset] = useState<Record<string, any>>({});
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addView, setAddView] = useState(false);
  const { base } = useWs();
  const invalidate = useInvalidate();

  useEffect(() => {
    setViewIdx(0);
  }, [type?.id]);
  useEffect(() => {
    const open = params.get('open');
    if (open && items.length) {
      const r = items.find((x) => x.id === Number(open));
      if (r) setEditing(r);
    }
  }, [params, items]);

  const save = useMutation({
    mutationFn: (v: { id: number; data?: Record<string, any>; position?: number }) => api.patch<Rec>(`${base}/records/${v.id}`, { data: v.data, position: v.position }),
    onSuccess: () => invalidate('records'),
  });

  if (apps.isLoading) return <Skeleton rows={4} h={60} />;
  if (!app || !type) return <Navigate to={`/w/${ws.id}/apps`} replace />;
  const view: View = type.views[viewIdx] ?? { kind: 'table' };
  const group = type.fields.find((f) => f.key === view.group);
  const dateField = type.fields.find((f) => f.key === view.date);
  const close = () => {
    setEditing(null);
    if (params.get('open')) {
      params.delete('open');
      setParams(params, { replace: true });
    }
  };
  const create = (p: Record<string, any> = {}) => (setPreset(p), setEditing('new'));

  return (
    <Page
      wide
      title={
        <span className="row" style={{ gap: 12 }}>
          <AppIcon icon={app.icon} color={app.color} box={36} size={20} /> {app.name}
        </span>
      }
      sub={app.description ?? undefined}
      actions={
        <>
          {canEdit && (
            <button className="btn" onClick={() => setFieldsOpen(true)}>
              <Columns size={14} />{' '}{tr('Fields')}</button>
          )}
          {canEdit && (
            <button className="btn btn-icon" onClick={() => setSettingsOpen(true)} aria-label={tr('App settings')}>
              <GearSix size={15} />
            </button>
          )}
          {canEdit && (
            <button className="btn btn-primary" onClick={() => create()}>
              <Plus size={14} weight="bold" />{' '}{tr('New')}</button>
          )}
        </>
      }
    >
      {app.types.length > 1 && (
        <div className="row wrap gap-4" style={{ marginBottom: 12 }}>
          {app.types.map((t) => (
            <button key={t.id} className={`btn btn-sm${t.id === type.id ? ' btn-primary' : ''}`} onClick={() => setParams({ type: String(t.id) })}>
              {t.name} <span className="tiny faint">{t.count}</span>
            </button>
          ))}
        </div>
      )}
      <div className="row wrap between" style={{ marginBottom: 14 }}>
        <div className="seg" role="tablist">
          {type.views.map((v, i) => {
            const I = VIEW_ICON[v.kind];
            return (
              <button key={i} role="tab" aria-selected={i === viewIdx} className={i === viewIdx ? 'on' : ''} onClick={() => setViewIdx(i)}>
                {i === viewIdx && <motion.div layoutId="app-view" className="pill" transition={spring} />}
                <span className="row gap-4">
                  <I size={13} /> {VIEW_LABEL[v.kind]}
                  {v.kind === 'board' && group && i === viewIdx ? ` · ${group.name}` : ''}
                </span>
              </button>
            );
          })}
          {canEdit && (
            <button onClick={() => setAddView(true)} aria-label={tr('Add a view')}>
              <span>
                <Plus size={12} />
              </span>
            </button>
          )}
        </div>
        <SearchBox value={q} onChange={setQ} placeholder={tr('Search {0}', type.name.toLowerCase())} />
      </div>

      {records.isLoading ? (
        <Skeleton rows={4} />
      ) : !items.length && !q ? (
        <Empty icon={<AppIcon icon={app.icon} color={app.color} />} title={tr('No {0} yet', type.name.toLowerCase())} text={tr('Add the first one, or change the fields to fit how you work.')} action={canEdit ? <button className="btn btn-primary" onClick={() => create()}>{tr('Add the first one')}</button> : undefined} />
      ) : view.kind === 'board' && group ? (
        <Board
          lanes={[...(group.options ?? []).map((o) => ({ key: o.value, label: o.value, tone: TONE[o.color] })), { key: '', label: tr('No ') + group.name.toLowerCase(), tone: 'grey' as Tone }]}
          items={items}
          laneOf={(r) => r.data[group.key] ?? ''}
          disabled={!canEdit}
          onOpen={(r) => setEditing(r)}
          onAdd={(lane) => create(lane ? { [group.key]: lane } : {})}
          onMove={(r, lane, before) => {
            const inLane = items.filter((x) => (x.data[group.key] ?? '') === lane && x.id !== r.id);
            save.mutate({ id: r.id, data: { [group.key]: lane || null }, position: positionBetween(inLane, before) });
          }}
          render={(r) => <CardBody t={type} r={r} refs={refs} members={members} skip={group.key} />}
        />
      ) : view.kind === 'calendar' && dateField ? (
        <MonthGrid items={items} field={dateField} title={(r) => titleOf(type, r)} onOpen={setEditing} onAdd={(d) => canEdit && create({ [dateField.key]: dateField.type === 'date' ? d : `${d}T09:00` })} />
      ) : view.kind === 'gallery' ? (
        <div className="grid g3">
          {items.map((r, i) => (
            <motion.button key={r.id} className="card card-hover" style={{ textAlign: 'left' }} {...stagger(i)} onClick={() => setEditing(r)}>
              <CardBody t={type} r={r} refs={refs} members={members} />
            </motion.button>
          ))}
        </div>
      ) : (
        <TableView t={type} items={items} refs={refs} members={members} sort={sort} setSort={setSort} onOpen={setEditing} />
      )}

      <RecordSheet
        key={editing === 'new' ? `new-${JSON.stringify(preset)}` : editing?.id ?? 'none'}
        t={type}
        record={editing === 'new' ? null : editing}
        open={!!editing}
        preset={preset}
        onClose={close}
        members={members}
      />
      {fieldsOpen && <FieldsEditor t={type} app={app} onClose={() => setFieldsOpen(false)} />}
      {settingsOpen && <AppSettings app={app} isOwner={isOwner} onClose={() => setSettingsOpen(false)} />}
      {addView && <AddView t={type} onClose={() => setAddView(false)} onAdded={(i) => setViewIdx(i)} />}
    </Page>
  );
}

function CardBody({ t, r, refs, members, skip }: { t: AppType; r: Rec; refs: any; members: any[]; skip?: string }) {
  const rest = t.fields.filter((f) => f.key !== t.title_field && f.key !== skip && r.data[f.key] != null && r.data[f.key] !== '' && f.type !== 'long').slice(0, 4);
  return (
    <div className="col" style={{ gap: 6 }}>
      <span style={{ fontWeight: 600 }} className="truncate">
        {titleOf(t, r)}
      </span>
      {rest.map((f) => (
        <span key={f.key} className="row gap-4 tiny">
          <span className="faint">{f.name}</span>
          <Cell f={f} v={r.data[f.key]} refs={refs} members={members} />
        </span>
      ))}
    </div>
  );
}

function TableView({ t, items, refs, members, sort, setSort, onOpen }: { t: AppType; items: Rec[]; refs: any; members: any[]; sort: string; setSort: (s: string) => void; onOpen: (r: Rec) => void }) {
  const cols = [...t.fields].sort((a, b) => (a.key === t.title_field ? -1 : b.key === t.title_field ? 1 : 0)).slice(0, 9);
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {cols.map((f) => {
              const on = sort.replace(/^-/, '') === f.key;
              return (
                <th key={f.key} className="sortable" onClick={() => setSort(on && !sort.startsWith('-') ? `-${f.key}` : on ? '' : f.key)}>
                  <span className="row gap-4">
                    {f.name}
                    {on && (sort.startsWith('-') ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} onClick={() => onOpen(r)}>
              {cols.map((f) => (
                <td key={f.key} style={f.key === t.title_field ? { fontWeight: 550 } : undefined}>
                  <Cell f={f} v={r.data[f.key]} refs={refs} members={members} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MonthGrid({ items, field, title, onOpen, onAdd }: { items: Rec[]; field: AppField; title: (r: Rec) => string; onOpen: (r: Rec) => void; onAdd: (day: string) => void }) {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const first = new Date(`${month}-01T00:00:00`);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const shift = (n: number) => {
    const d = new Date(first);
    d.setMonth(d.getMonth() + n);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const label = first.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  return (
    <div className="card" style={{ padding: 12 }}>
      <div className="row between" style={{ marginBottom: 10 }}>
        <button className="btn btn-ghost btn-icon" onClick={() => shift(-1)} aria-label={tr('Previous month')}>
          <CaretLeft size={14} />
        </button>
        <b>{label}</b>
        <button className="btn btn-ghost btn-icon" onClick={() => shift(1)} aria-label={tr('Next month')}>
          <CaretRight size={14} />
        </button>
      </div>
      <div className="app-month">
        {[tr('Mon'), tr('Tue'), tr('Wed'), tr('Thu'), tr('Fri'), tr('Sat'), tr('Sun')].map((d) => (
          <div key={d} className="tiny faint" style={{ padding: '0 6px 6px' }}>
            {d}
          </div>
        ))}
        {days.map((d) => (
          <div key={d} className={`app-day${d.slice(0, 7) !== month ? ' out' : ''}${d === today() ? ' now' : ''}`} onDoubleClick={() => onAdd(d)}>
            <span className="tiny">{Number(d.slice(8))}</span>
            {items
              .filter((r) => String(r.data[field.key] ?? '').slice(0, 10) === d)
              .map((r) => (
                <button key={r.id} className="app-ev truncate" onClick={() => onOpen(r)}>
                  {title(r)}
                </button>
              ))}
          </div>
        ))}
      </div>
      <p className="tiny faint" style={{ marginTop: 8 }}>{tr('Double-click a day to add something on it.')}</p>
    </div>
  );
}

function RecordSheet({ t, record, open, preset, onClose, members }: { t: AppType; record: Rec | null; open: boolean; preset: Record<string, any>; onClose: () => void; members: any[] }) {
  const { base, canEdit } = useWs();
  const invalidate = useInvalidate();
  const toast = useToast();
  const [v, setV] = useState<Record<string, any>>(() => ({ ...preset, ...(record?.data ?? {}) }));
  const refs = useLinkedRefs(t.fields, [{ data: v } as Rec]);
  const save = useMutation({
    mutationFn: () => {
      const data = Object.fromEntries(t.fields.map((f) => [f.key, v[f.key] === undefined ? null : v[f.key]]));
      return record ? api.patch<Rec>(`${base}/records/${record.id}`, { data }) : api.post<Rec>(`${base}/types/${t.id}/records`, { data });
    },
    onSuccess: () => (invalidate('records', 'apps'), toast(record ? tr('Saved') : tr('Added')), onClose()),
  });
  const del = useMutation({ mutationFn: () => api.del(`${base}/records/${record!.id}`), onSuccess: () => (invalidate('records', 'apps'), toast(tr('Deleted')), onClose()) });
  const errs = fieldErrors(save.error);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={record ? titleOf(t, record) : tr('New {0}', t.name.replace(/s$/, '').toLowerCase())}
      footer={
        canEdit && (
          <div className="row between" style={{ width: '100%' }}>
            {record ? <ConfirmButton onConfirm={() => del.mutate()} busy={del.isPending} /> : <span />}
            <button className="btn btn-primary" onClick={() => save.mutate()} disabled={save.isPending}>
              {record ? tr('Save') : tr('Add')}
            </button>
          </div>
        )
      }
    >
      <form className="form" onSubmit={(e) => (e.preventDefault(), save.mutate())} noValidate>
        {t.fields.map((f) =>
          f.type === 'check' ? (
            <div key={f.key}>
              <FieldInput f={f} value={v[f.key]} set={(x) => setV((s) => ({ ...s, [f.key]: x }))} refs={refs} members={members} disabled={!canEdit} />
            </div>
          ) : (
            <Field key={f.key} label={f.name + (f.required ? ' *' : '')} htmlFor={`af-${f.key}`} error={errs[f.key]} hint={f.hint}>
              <FieldInput f={f} value={v[f.key]} set={(x) => setV((s) => ({ ...s, [f.key]: x }))} refs={refs} members={members} disabled={!canEdit} />
            </Field>
          ),
        )}
        <ErrorLine error={Object.keys(errs).length ? null : save.error ?? del.error} />
        {record && (
          <p className="tiny faint">{tr('Added')}{' '}{record.created_at.slice(0, 16).replace('T', ' ')}{' '}{tr('· changed')}{' '}{record.updated_at.slice(0, 16).replace('T', ' ')}
          </p>
        )}
        <button hidden />
      </form>
      {record && <Connections refKey={`record:${record.id}`} />}
      {record && <Comments refKey={`record:${record.id}`} />}
    </Sheet>
  );
}

const slug = (name: string, taken: Set<string>) => {
  const base = (name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field').replace(/^(\d)/, 'f_$1').slice(0, 28);
  let k = /^[a-z]/.test(base) ? base : `f_${base}`;
  for (let i = 2; taken.has(k); i++) k = `${base.slice(0, 26)}_${i}`;
  return k;
};

function FieldsEditor({ t, app, onClose }: { t: AppType; app: AppT; onClose: () => void }) {
  const { base, ws } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const [fields, setFields] = useState<AppField[]>(t.fields);
  const [titleField, setTitleField] = useState(t.title_field ?? '');
  const [name, setName] = useState(t.name);
  const kinds = useQuery({ queryKey: [ws.id, 'records', 'kinds'], queryFn: () => getKinds<{ key: string; label: string; plural: string; app?: string }>(base) });
  const save = useMutation({
    mutationFn: () => {
      const views = t.views.filter((v) => (v.kind !== 'board' || fields.some((f) => f.key === v.group && f.type === 'select')) && (v.kind !== 'calendar' || fields.some((f) => f.key === v.date && (f.type === 'date' || f.type === 'datetime'))));
      return api.patch(`${base}/types/${t.id}`, { name, fields, title_field: titleField || null, views: views.length ? views : [{ kind: 'table' }] });
    },
    onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id, 'apps'] }), qc.invalidateQueries({ queryKey: [ws.id, 'records'] }), toast(tr('Fields saved')), onClose()),
  });
  const upd = (i: number, patch: Partial<AppField>) => setFields((fs) => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (i: number, d: number) => setFields((fs) => {
    const n = [...fs];
    const [x] = n.splice(i, 1);
    n.splice(Math.max(0, Math.min(n.length, i + d)), 0, x);
    return n;
  });
  const add = () => setFields((fs) => [...fs, { key: slug(`field ${fs.length + 1}`, new Set(fs.map((f) => f.key))), name: tr('Field {0}', fs.length + 1), type: 'text', required: false }]);
  const errs = fieldErrors(save.error);
  return (
    <Sheet
      open
      onClose={onClose}
      title={tr('Fields · {0}', app.name)}
      footer={
        <div className="row between" style={{ width: '100%' }}>
          <button className="btn" onClick={add} disabled={fields.length >= 40}>
            <Plus size={13} />{' '}{tr('Field')}</button>
          <button className="btn btn-primary" onClick={() => save.mutate()} disabled={save.isPending}>{tr('Save fields')}</button>
        </div>
      }
    >
      <div className="col gap-12">
        <div className="form-2">
          <Field label={tr('Table name')} htmlFor="t-name">
            <input id="t-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={tr('Title of each record')} htmlFor="t-title" hint={tr('Shown on cards and in links')}>
            <select id="t-title" className="select" value={titleField} onChange={(e) => setTitleField(e.target.value)}>
              <option value="">{tr('Number only')}</option>
              {fields.filter((f) => f.type === 'text').map((f) => (
                <option key={f.key} value={f.key}>
                  {f.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {fields.map((f, i) => (
          <motion.div layout key={f.key} className="card-flat col gap-8 field-row">
            <div className="row gap-4">
              <input className="input grow" value={f.name} onChange={(e) => upd(i, { name: e.target.value })} aria-label={tr('Field name')} />
              <select
                className="select"
                style={{ width: 160 }}
                value={f.type}
                onChange={(e) => {
                  const type = e.target.value as FieldType;
                  upd(i, { type, options: type === 'select' || type === 'multi' ? f.options ?? [{ value: tr('Option 1'), color: 'sky' }] : undefined, target: type === 'link' ? f.target : undefined });
                }}
                aria-label={tr('Field type')}
              >
                {Object.entries(TYPE_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              <button className="btn btn-ghost btn-icon btn-sm" onClick={() => move(i, -1)} disabled={!i} aria-label={tr('Move up')}>
                <ArrowUp size={13} />
              </button>
              <button className="btn btn-ghost btn-icon btn-sm" onClick={() => move(i, 1)} disabled={i === fields.length - 1} aria-label={tr('Move down')}>
                <ArrowDown size={13} />
              </button>
              <button className="btn btn-ghost btn-icon btn-sm" onClick={() => setFields((fs) => fs.filter((_, j) => j !== i))} aria-label={tr('Remove {0}', f.name)}>
                <Trash size={13} />
              </button>
            </div>
            <div className="row wrap gap-8">
              <label className="check tiny">
                <input type="checkbox" checked={!!f.required} onChange={(e) => upd(i, { required: e.target.checked })} />{' '}{tr('Required')}</label>
              {f.type === 'link' && (
                <select className="select" style={{ width: 220 }} value={f.target ?? ''} onChange={(e) => upd(i, { target: e.target.value || undefined })} aria-label={tr('Links to')}>
                  <option value="">{tr('Any kind of record')}</option>
                  {kinds.data?.map((k) => (
                    <option key={k.key} value={k.key}>{tr('Only')}{' '}{k.app ? `${k.app} · ${k.plural}` : k.plural}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {(f.type === 'select' || f.type === 'multi') && (
              <div className="chips">
                {f.options?.map((o, oi) => (
                  <span key={oi} className={`chip c-${o.color} opt-edit`}>
                    <input value={o.value} onChange={(e) => upd(i, { options: f.options!.map((x, xi) => (xi === oi ? { ...x, value: e.target.value } : x)) })} aria-label={tr('Option')} size={Math.max(4, o.value.length)} />
                    <button type="button" className="dot" onClick={() => upd(i, { options: f.options!.map((x, xi) => (xi === oi ? { ...x, color: COLORS[(COLORS.indexOf(x.color) + 1) % COLORS.length] } : x)) })} aria-label={tr('Change colour')} />
                    <button type="button" className="chip-x" onClick={() => upd(i, { options: f.options!.filter((_, xi) => xi !== oi) })} aria-label={tr('Remove option')}>
                      ×
                    </button>
                  </span>
                ))}
                <button type="button" className="chip c-grey" onClick={() => upd(i, { options: [...(f.options ?? []), { value: tr('Option {0}', (f.options?.length ?? 0) + 1), color: COLORS[(f.options?.length ?? 0) % COLORS.length] }] })}>{tr('+ Option')}</button>
              </div>
            )}
            {errs[`fields.${i}.options`] && <span className="tiny down">{errs[`fields.${i}.options`]}</span>}
          </motion.div>
        ))}
        <ErrorLine error={save.error} />
        <p className="tiny faint">{tr('Removing a field deletes its values from every record. Changing a type keeps only the values that still fit.')}</p>
      </div>
    </Sheet>
  );
}

function AddView({ t, onClose, onAdded }: { t: AppType; onClose: () => void; onAdded: (i: number) => void }) {
  const { base, ws } = useWs();
  const qc = useQueryClient();
  const selects = t.fields.filter((f) => f.type === 'select');
  const dates = t.fields.filter((f) => f.type === 'date' || f.type === 'datetime');
  const [kind, setKind] = useState<View['kind']>(selects.length ? 'board' : dates.length ? 'calendar' : 'gallery');
  const [group, setGroup] = useState(selects[0]?.key ?? '');
  const [dt, setDt] = useState(dates[0]?.key ?? '');
  const add = useMutation({
    mutationFn: () => api.patch(`${base}/types/${t.id}`, { views: [...t.views, kind === 'board' ? { kind, group } : kind === 'calendar' ? { kind, date: dt } : { kind }] }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id, 'apps'] }), onAdded(t.views.length), onClose()),
  });
  const ok = kind === 'board' ? !!group : kind === 'calendar' ? !!dt : true;
  return (
    <Dialog open onClose={onClose} label={tr('Add a view')}>
      <div className="col gap-12" style={{ padding: 20, minWidth: 340 }}>
        <h3 style={{ margin: 0 }}>{tr('Add a view')}</h3>
        <div className="row wrap gap-4">
          {(['table', 'board', 'calendar', 'gallery'] as const).map((k) => {
            const I = VIEW_ICON[k];
            return (
              <button key={k} className={`btn btn-sm${kind === k ? ' btn-primary' : ''}`} onClick={() => setKind(k)}>
                <I size={13} /> {VIEW_LABEL[k]}
              </button>
            );
          })}
        </div>
        {kind === 'board' &&
          (selects.length ? (
            <Field label={tr('Group cards by')} htmlFor="v-group">
              <select id="v-group" className="select" value={group} onChange={(e) => setGroup(e.target.value)}>
                {selects.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <p className="small muted">{tr('A board needs a single-choice field. Add one under Fields first.')}</p>
          ))}
        {kind === 'calendar' &&
          (dates.length ? (
            <Field label={tr('Place records by')} htmlFor="v-date">
              <select id="v-date" className="select" value={dt} onChange={(e) => setDt(e.target.value)}>
                {dates.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <p className="small muted">{tr('A calendar needs a date field. Add one under Fields first.')}</p>
          ))}
        <ErrorLine error={add.error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>{tr('Cancel')}</button>
          <button className="btn btn-primary" disabled={!ok || add.isPending} onClick={() => add.mutate()}>{tr('Add view')}</button>
        </div>
      </div>
    </Dialog>
  );
}

function AppSettings({ app, isOwner, onClose }: { app: AppT; isOwner: boolean; onClose: () => void }) {
  const { base, ws } = useWs();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const [v, setV] = useState({ name: app.name, icon: app.icon, color: app.color, description: app.description ?? '' });
  const save = useMutation({
    mutationFn: () => api.patch(`${base}/apps/${app.id}`, { ...v, description: v.description || null }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id, 'apps'] }), toast(tr('Saved')), onClose()),
  });
  const del = useMutation({
    mutationFn: () => api.del(`${base}/apps/${app.id}`),
    onSuccess: () => (qc.invalidateQueries({ queryKey: [ws.id, 'apps'] }), nav(`/w/${ws.id}/apps`), toast(tr('App removed'))),
  });
  const addTable = useMutation({
    mutationFn: () => api.post<AppType>(`${base}/apps/${app.id}/types`, { name: tr('Table {0}', app.types.length + 1) }),
    onSuccess: (t) => (qc.invalidateQueries({ queryKey: [ws.id, 'apps'] }), onClose(), nav(`/w/${ws.id}/apps/${app.id}?type=${t.id}`)),
  });
  const errs = fieldErrors(save.error);
  return (
    <Dialog open onClose={onClose} label={tr('App settings')}>
      <form className="col gap-12" style={{ padding: 20, width: 420, maxWidth: '100%' }} onSubmit={(e) => (e.preventDefault(), save.mutate())}>
        <h3 style={{ margin: 0 }}>{tr('App settings')}</h3>
        <Field label={tr('Name')} htmlFor="a-name" error={errs.name}>
          <input id="a-name" className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
        <Field label={tr('What it\'s for')} htmlFor="a-desc">
          <input id="a-desc" className="input" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </Field>
        <IconPicker icon={v.icon} color={v.color} set={(p) => setV({ ...v, ...p })} />
        <ErrorLine error={Object.keys(errs).length ? null : save.error ?? del.error ?? addTable.error} />
        <div className="row between">
          <button type="button" className="btn btn-sm" onClick={() => addTable.mutate()} disabled={app.types.length >= 10}>
            <Plus size={12} />{' '}{tr('Add a table')}</button>
          <button className="btn btn-primary">{tr('Save')}</button>
        </div>
        {isOwner && (
          <div className="row between" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <span className="tiny muted">{tr('Removing the app deletes all its records.')}</span>
            <ConfirmButton label={tr('Remove app')} onConfirm={() => del.mutate()} busy={del.isPending} />
          </div>
        )}
      </form>
    </Dialog>
  );
}

export function IconPicker({ icon, color, set }: { icon: string; color: Color; set: (p: { icon?: string; color?: Color }) => void }) {
  return (
    <div className="col gap-8">
      <div className="icon-grid">
        {Object.keys(ICONS).map((k) => (
          <button type="button" key={k} className={k === icon ? 'on' : ''} onClick={() => set({ icon: k })} aria-label={k}>
            <AppIcon icon={k} color={k === icon ? color : 'grey'} box={30} size={16} />
          </button>
        ))}
      </div>
      <div className="row gap-4">
        {COLORS.map((c) => (
          <button type="button" key={c} className={`swatch c-${c}${c === color ? ' on' : ''}`} onClick={() => set({ color: c })} aria-label={c} />
        ))}
      </div>
    </div>
  );
}


