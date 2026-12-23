import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ArrowClockwise, Copy, FlowArrow, Plugs, ShieldCheck } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { ago } from '../lib/format';
import { ConfirmButton, ErrorLine, Field, Page, Sheet, Skeleton, stagger, useToast } from '../ui';
import { ProviderDot, type Conn } from '../studio/windows';

type Setting = { key: string; label: string; placeholder: string | null; required: boolean; help: string | null; default: string | null; options: string[] | null };
type Connector = { key: string; name: string; blurb: string; kind: 'data' | 'ai' | 'image' | 'message' | 'tool'; demo: boolean; secret: { label: string; placeholder: string; help: string; optional: boolean } | null; settings: Setting[] };
type Full = Conn & { hint: string | null; every: 'off' | 'hour' | 'day'; config: Record<string, string> };

const GROUPS: [string, Connector['kind'][]][] = [
  ['Any software', ['tool']],
  ['Your data', ['data', 'message']],
  ['AI and creation', ['ai', 'image']],
];

export function Connect() {
  const { ws, base, isOwner, canEdit } = useWs();
  const qc = useQueryClient();
  const catalog = useQuery({ queryKey: [ws.id, 'connectors'], queryFn: () => api.get<Connector[]>(`${base}/connectors`), staleTime: Infinity });
  const conns = useQuery({ queryKey: [ws.id, 'connections'], queryFn: () => api.get<Full[]>(`${base}/connections`) });
  const [open, setOpen] = useState<Connector | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: [ws.id] });
  const sync = useMutation({ mutationFn: (id: number) => api.post(`${base}/connections/${id}/sync`, {}), onSettled: refresh });
  const every = useMutation({ mutationFn: (c: { id: number; every: string }) => api.patch(`${base}/connections/${c.id}`, { every: c.every }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: number) => api.del(`${base}/connections/${id}`), onSuccess: refresh });
  if (catalog.isLoading || conns.isLoading) return <Skeleton rows={5} h={70} />;
  const items = conns.data ?? [];
  return (
    <Page
      wide
      title="Connect"
      sub="Bring every tool you use into Surge. Their data lands in your apps and metrics, flows through Studio, and can start automations."
      actions={
        <Link className="btn" to={`/w/${ws.id}/studio`}>
          <FlowArrow size={14} /> Open Studio
        </Link>
      }
    >
      {!!items.length && (
        <section style={{ marginBottom: 28 }}>
          <h3 className="eyebrow">Connected</h3>
          <div className="card" style={{ padding: 4 }}>
            {items.map((c) => (
              <div key={c.id} className="conn-row">
                <ProviderDot p={c.provider} />
                <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
                  <b className="small row gap-4">
                    {c.name} {c.demo && <span className="badge plain tiny">sample data</span>}
                  </b>
                  <span className={`tiny ${c.status === 'failed' ? 'down' : 'faint'} truncate`}>
                    {c.status === 'failed' ? c.last_error : c.kind === 'tool' ? `Ready${c.actions != null ? ` · ${c.actions} action${c.actions === 1 ? '' : 's'}` : ''}${c.config?.host ? ` · ${c.config.host}` : ''}` : c.kind === 'ai' || c.kind === 'image' ? `Ready${c.hint ? ` · key ${c.hint}` : ''}` : c.last_sync_at ? `Synced ${ago(c.last_sync_at)}${c.hint ? ` · key ${c.hint}` : ''}` : 'Not synced yet'}
                  </span>
                </div>
                {(c.kind === 'data' || c.kind === 'message') && isOwner && (
                  <select className="select select-sm" style={{ width: 130 }} value={c.every} onChange={(e) => every.mutate({ id: c.id, every: e.target.value })} aria-label="How often to sync">
                    <option value="off">Sync by hand</option>
                    <option value="hour">Every hour</option>
                    <option value="day">Every day</option>
                  </select>
                )}
                {(c.kind === 'data' || c.kind === 'message') && canEdit && (
                  <button className="btn btn-ghost btn-icon btn-sm" onClick={() => sync.mutate(c.id)} disabled={sync.isPending && sync.variables === c.id} aria-label={`Sync ${c.name}`} title="Sync now">
                    <ArrowClockwise size={13} className={sync.isPending && sync.variables === c.id ? 'spin' : ''} />
                  </button>
                )}
                {c.app_id && (
                  <Link className="btn btn-ghost btn-sm" to={`/w/${ws.id}/apps/${c.app_id}`}>
                    Data
                  </Link>
                )}
                {isOwner && <ConfirmButton label="Disconnect" onConfirm={() => remove.mutate(c.id)} />}
              </div>
            ))}
          </div>
          <ErrorLine error={sync.error ?? every.error ?? remove.error} />
          <p className="tiny faint" style={{ marginTop: 6 }}>
            Keys are encrypted before they are stored and are never shown again. Disconnecting keeps the data that was already synced.
          </p>
        </section>
      )}
      {GROUPS.map(([label, kinds]) => (
        <section key={label} style={{ marginBottom: 28 }}>
          <h3 className="eyebrow">{label}</h3>
          <div className="grid g3">
            {catalog.data
              ?.filter((p) => kinds.includes(p.kind))
              .map((p, i) => (
                <motion.button key={p.key} className="card connector" {...stagger(i)} onClick={() => isOwner && setOpen(p)} disabled={!isOwner}>
                  <span className="row gap-8">
                    <ProviderDot p={p.key} />
                    <b>{p.name}</b>
                    {items.some((c) => c.provider === p.key) && <span className="badge plain tiny">connected</span>}
                  </span>
                  <span className="small muted">{p.blurb}</span>
                </motion.button>
              ))}
          </div>
        </section>
      ))}
      <Assistants />
      {!isOwner && <p className="small faint">Only the owner of the workspace can connect tools.</p>}
      <ConnectSheet p={open} onClose={() => setOpen(null)} />
    </Page>
  );
}

function ConnectSheet({ p, onClose }: { p: Connector | null; onClose: () => void }) {
  const { ws, base } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const [secret, setSecret] = useState('');
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [every, setEvery] = useState('day');
  const save = useMutation({
    mutationFn: (demo: boolean) => api.post<Full & { error: string | null; synced: { note: string } | null }>(`${base}/connections`, { provider: p!.key, demo, secret: demo ? undefined : secret || undefined, config: cfg, every: demo ? 'off' : every }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: [ws.id] });
      toast(r.error ? `Connected, but the first sync failed: ${r.error}` : r.synced ? `${r.name}: ${r.synced.note}` : `${r.name} is ready`);
      setSecret('');
      setCfg({});
      onClose();
    },
  });
  if (!p) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>;
  const data = p.kind === 'data' || p.kind === 'message';
  return (
    <Sheet
      open={!!p}
      onClose={onClose}
      title={`Connect ${p.name}`}
      footer={
        <div className="row gap-8" style={{ width: '100%' }}>
          <button className="btn btn-primary" form="connect-form" disabled={save.isPending}>
            {save.isPending ? 'Connecting…' : 'Connect'}
          </button>
          {p.demo && (
            <button className="btn" type="button" onClick={() => save.mutate(true)} disabled={save.isPending}>
              {data ? 'Use sample data' : 'Try without a key'}
            </button>
          )}
        </div>
      }
    >
      <form
        id="connect-form"
        className="col"
        style={{ gap: 14 }}
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(false);
        }}
      >
        <p className="small muted" style={{ margin: 0 }}>
          {p.blurb}
        </p>
        {p.secret && (
          <Field label={p.secret.label} hint={p.secret.help} htmlFor="c-secret">
            <input id="c-secret" className="input mono" type="password" autoComplete="new-password" spellCheck={false} placeholder={p.secret.placeholder} value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
        )}
        {p.settings.map((s) => (
          <Field key={s.key} label={s.label} hint={s.help ?? undefined} htmlFor={`c-${s.key}`}>
            {s.options?.length === 1 ? (
              <label className="row gap-8 small" style={{ alignItems: 'flex-start' }}>
                <input id={`c-${s.key}`} type="checkbox" checked={cfg[s.key] === s.options[0]} onChange={(e) => setCfg({ ...cfg, [s.key]: e.target.checked ? s.options![0] : '' })} required={s.required} style={{ marginTop: 3 }} />
                <span>Yes</span>
              </label>
            ) : s.options ? (
              <select id={`c-${s.key}`} className="select" value={cfg[s.key] ?? s.default ?? ''} onChange={(e) => setCfg({ ...cfg, [s.key]: e.target.value })}>
                {s.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : (
              <input id={`c-${s.key}`} className="input" placeholder={s.placeholder ?? s.default ?? ''} value={cfg[s.key] ?? ''} onChange={(e) => setCfg({ ...cfg, [s.key]: e.target.value })} required={s.required} />
            )}
          </Field>
        ))}
        {data && (
          <Field label="Keep it up to date" htmlFor="c-every">
            <select id="c-every" className="select" value={every} onChange={(e) => setEvery(e.target.value)}>
              <option value="off">Only when I press sync</option>
              <option value="hour">Every hour</option>
              <option value="day">Every day</option>
            </select>
          </Field>
        )}
        <div className="note-box small">
          <ShieldCheck size={16} />
          <span>
            {p.secret ? 'The key is encrypted before it is saved, is used only from this server, and is never sent back to any browser. ' : ''}
            {p.kind === 'tool'
              ? p.key === 'mcp_local'
                ? 'The program runs on this computer with your permissions, without a shell, and only when someone with the owner role runs an action. Only connect programs you trust.'
                : 'Surge only does what you or your automations ask: each action runs when you press Run, or when an automation you set up runs it. What the app sends back is treated as data, never as instructions.'
              : data
                ? 'Surge only reads from this tool, except Telegram, which sends only the messages you or your automations choose.'
                : 'Only the data wired into a window is sent, and only when someone asks.'}
          </span>
        </div>
        <ErrorLine error={save.error} />
      </form>
    </Sheet>
  );
}

function Assistants() {
  const { ws, isOwner } = useWs();
  const url = `${location.origin}/api/mcp`;
  const cmd = `claude mcp add --transport http surge ${url} --header "Authorization: Bearer srg_your_key"`;
  const json = JSON.stringify({ mcpServers: { surge: { type: 'http', url, headers: { Authorization: 'Bearer srg_your_key' } } } }, null, 2);
  const copy = (s: string) => navigator.clipboard?.writeText(s);
  return (
    <section style={{ marginBottom: 28 }}>
      <h3 className="eyebrow">Let assistants work in Surge</h3>
      <div className="card mcp-card">
        <div className="row gap-8" style={{ marginBottom: 6 }}>
          <Plugs size={18} />
          <b>Use Surge from Claude, ChatGPT, Cursor or any MCP app</b>
        </div>
        <p className="small muted" style={{ marginTop: 0 }}>
          Surge speaks the Model Context Protocol. Give an assistant a key and it can search the workspace, read records with their connections, check metrics, add tasks, ideas and app records, and link things together. A read key can only look. Every change it makes shows up in Activity.
        </p>
        <div className="mcp-line">
          <span className="tiny faint">Address</span>
          <code>{url}</code>
          <button className="btn btn-ghost btn-icon btn-sm" onClick={() => copy(url)} aria-label="Copy address">
            <Copy size={12} />
          </button>
        </div>
        <div className="mcp-line">
          <span className="tiny faint">Claude Code</span>
          <code>{cmd}</code>
          <button className="btn btn-ghost btn-icon btn-sm" onClick={() => copy(cmd)} aria-label="Copy command">
            <Copy size={12} />
          </button>
        </div>
        <details>
          <summary className="small">Config for Claude Desktop, Cursor and others</summary>
          <pre className="mcp-json">{json}</pre>
        </details>
        {isOwner ? (
          <Link className="btn btn-sm" to={`/w/${ws.id}/settings`} style={{ marginTop: 10 }}>
            Make a key in Settings
          </Link>
        ) : (
          <p className="tiny faint">Ask the owner for a key.</p>
        )}
      </div>
    </section>
  );
}
