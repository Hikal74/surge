import { tr } from './lib/i18n';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { useWs } from './lib/session';
import { useRemove, useSave } from './lib/data';
import { ConfirmButton, ErrorLine, Field, fieldErrors, Sheet, spring } from './ui';
import { Comments } from './comments';
import { Connections } from './connections';

const KIND: Record<string, string> = {
  ideas: 'idea',
  tasks: 'task',
  contacts: 'contact',
  hypotheses: 'hypothesis',
  experiments: 'experiment',
  interviews: 'interview',
  events: 'event',
  milestones: 'milestone',
  metrics: 'metric',
  transactions: 'transaction',
  investors: 'investor',
  docs: 'doc',
  canvases: 'canvas',
};

export type F = {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'select' | 'number' | 'date' | 'datetime' | 'email' | 'url' | 'checkbox' | 'score';
  options?: [string | number, string][];
  half?: boolean;
  hint?: string;
  placeholder?: string;
  rows?: number;
  nullable?: boolean;
};

type Row = Record<string, any>;

const INPUT_TYPE: Record<string, string> = { number: 'number', date: 'date', datetime: 'datetime-local', email: 'email', url: 'url' };

const initial = (fields: F[], row: Row) =>
  Object.fromEntries(fields.map((f) => [f.name, row[f.name] ?? (f.type === 'checkbox' ? false : f.type === 'score' ? 0 : '')]));

function out(fields: F[], v: Row) {
  const body: Row = {};
  for (const f of fields) {
    const x = v[f.name];
    if (f.type === 'number' || f.type === 'score') body[f.name] = x === '' || x === null ? null : Number(x);
    else if (f.type === 'checkbox') body[f.name] = !!x;
    else if (f.type === 'select' && f.nullable) body[f.name] = x === '' || x === null ? null : typeof f.options?.[0]?.[0] === 'number' || /^\d+$/.test(String(x)) ? Number(x) : x;
    else body[f.name] = x === '' ? null : x;
  }
  return body;
}

function Score({ value, onChange, disabled }: { value: number; onChange: (n: number) => void; disabled?: boolean }) {
  return (
    <div className="row gap-4" role="radiogroup">
      {[0, 1, 2, 3, 4, 5].map((n) => (
        <motion.button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          disabled={disabled}
          whileTap={{ scale: 0.85 }}
          onClick={() => onChange(n)}
          className="mono"
          style={{
            width: 34,
            height: 30,
            borderRadius: 8,
            cursor: 'pointer',
            border: '1px solid var(--line-strong)',
            background: n <= value && n > 0 ? 'var(--accent)' : 'var(--bg)',
            color: n <= value && n > 0 ? 'var(--on-accent)' : 'var(--text-2)',
            fontWeight: 600,
            transition: 'background 140ms, color 140ms',
          }}
        >
          {n}
        </motion.button>
      ))}
    </div>
  );
}

export function Fields({ fields, values, set, errors, disabled }: { fields: F[]; values: Row; set: (k: string, v: unknown) => void; errors: Record<string, string>; disabled?: boolean }) {
  const groups: F[][] = [];
  for (const f of fields) {
    const last = groups.at(-1);
    if (f.half && last?.length === 1 && last[0].half) last.push(f);
    else groups.push([f]);
  }
  return (
    <div className="form">
      {groups.map((g) => (
        <div key={g[0].name} className={g.length > 1 ? 'form-2' : undefined}>
          {g.map((f) => {
            const id = `f-${f.name}`;
            const common = { id, disabled, value: values[f.name] ?? '', onChange: (e: any) => set(f.name, e.target.value) };
            let input: ReactNode;
            if (f.type === 'textarea') input = <textarea className="textarea" rows={f.rows ?? 4} placeholder={f.placeholder} {...common} />;
            else if (f.type === 'select')
              input = (
                <select className="select" {...common}>
                  {f.nullable && <option value="">—</option>}
                  {f.options?.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              );
            else if (f.type === 'checkbox')
              return (
                <label key={f.name} className="check">
                  <input type="checkbox" id={id} disabled={disabled} checked={!!values[f.name]} onChange={(e) => set(f.name, e.target.checked)} />
                  {f.label}
                </label>
              );
            else if (f.type === 'score') input = <Score value={Number(values[f.name] ?? 0)} onChange={(n) => set(f.name, n)} disabled={disabled} />;
            else
              input = (
                <input
                  className="input"
                  type={INPUT_TYPE[f.type ?? ''] ?? 'text'}
                  step={f.type === 'number' ? 'any' : undefined}
                  placeholder={f.placeholder}
                  {...common}
                />
              );
            return (
              <Field key={f.name} label={f.label} htmlFor={id} error={errors[f.name]} hint={f.hint}>
                {input}
              </Field>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function EntitySheet({
  module,
  open,
  onClose,
  row,
  fields,
  title,
  also,
  children,
  onSaved,
}: {
  module: string;
  open: boolean;
  onClose: () => void;
  row: Row | null;
  fields: F[];
  title: [string, string];
  also?: string[];
  children?: ReactNode;
  onSaved?: (row: any) => void;
}) {
  const { canEdit } = useWs();
  const editing = !!row?.id;
  const [values, setValues] = useState<Row>(() => initial(fields, row ?? {}));
  const save = useSave(module, { also, onDone: (r) => (onSaved ? onSaved(r) : onClose()) });
  const remove = useRemove(module, { also, onDone: onClose });
  useEffect(() => {
    if (open) {
      setValues(initial(fields, row ?? {}));
      save.reset();
    }
  }, [open, row]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ id: row?.id, ...out(fields, values) });
  };
  const errors = fieldErrors(save.error);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={editing ? title[1] : title[0]}
      footer={
        canEdit && (
          <>
            <motion.button whileTap={{ scale: 0.97 }} transition={spring} className="btn btn-primary" type="submit" form={`form-${module}`} disabled={save.isPending}>
              {save.isPending ? tr('Saving…') : editing ? tr('Save changes') : tr('Create')}
            </motion.button>
            <button className="btn btn-ghost" type="button" onClick={onClose}>{tr('Cancel')}</button>
            <span className="grow" />
            {editing && <ConfirmButton onConfirm={() => remove.mutate(row!.id)} busy={remove.isPending} />}
          </>
        )
      }
    >
      <form id={`form-${module}`} onSubmit={submit} className="col gap-16" noValidate>
        <Fields fields={fields} values={values} set={(k, v) => setValues((s) => ({ ...s, [k]: v }))} errors={errors} disabled={!canEdit} />
        {Object.keys(errors).length === 0 && <ErrorLine error={save.error ?? remove.error} />}
      </form>
      {children}
      {editing && KIND[module] && <Connections refKey={`${KIND[module]}:${row!.id}`} />}
      {editing && KIND[module] && <Comments refKey={`${KIND[module]}:${row!.id}`} />}
    </Sheet>
  );
}

export function useSheet<T extends { id: number }>(items: T[] | undefined, defaults: Row = {}) {
  const [params, setParams] = useSearchParams();
  const [preset, setPreset] = useState<Row>({});
  const openId = Number(params.get('open')) || null;
  const isNew = params.get('new') === '1';
  const base = useRef(defaults);
  base.current = defaults;
  const row = useMemo(() => (isNew ? { ...base.current, ...preset } : openId ? (items?.find((x) => x.id === openId) ?? null) : null), [isNew, preset, openId, items]);
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('new');
        n.delete('open');
        if (v) n.set(k, v);
        return n;
      },
      { replace: true },
    );
  return {
    open: isNew || (!!openId && !!row),
    row: row as (T & Row) | Row | null,
    create: (d: Row = {}) => (setPreset(d), set('new', '1')),
    edit: (id: number) => set('open', String(id)),
    close: () => set('new', null),
  };
}
