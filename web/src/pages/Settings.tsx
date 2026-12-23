import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarBlank, Copy, Cpu, DownloadSimple, Globe, Key, LinkSimple, Trash } from '@phosphor-icons/react';
import { api, wipeOffline } from '../lib/api';
import { useInvalidate } from '../lib/data';
import { useMe, useWs, type User, type Workspace } from '../lib/session';
import { ago, date } from '../lib/format';
import { opts, ROLE, STAGE } from '../lib/meta';
import { Fields, type F } from '../entity';
import { announce, desktop } from '../lib/sync';
import type { Member } from './Roadmap';
import { Avatar, Badge, ConfirmButton, ErrorLine, Field, fieldErrors, Page, Tabs, useToast } from '../ui';

const WS_FIELDS: F[] = [
  { name: 'name', label: 'Startup name' },
  { name: 'tagline', label: 'One-line pitch' },
  { name: 'stage', label: 'Stage', type: 'select', options: opts(STAGE), half: true },
  { name: 'currency', label: 'Currency', type: 'select', options: ['KZT', 'USD', 'EUR', 'RUB', 'UZS', 'KGS', 'GBP'].map((c) => [c, c]), half: true },
  { name: 'cash', label: 'Bank balance', type: 'number', half: true, hint: 'Cash on hand on the date to the right' },
  { name: 'cash_on', label: 'As of', type: 'date', half: true },
];

function Section({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <motion.section className="card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 280px) 1fr', gap: 24 }}>
      <div>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {sub && <p className="small muted" style={{ marginTop: 6 }}>{sub}</p>}
      </div>
      <div style={{ minWidth: 0 }}>{children}</div>
    </motion.section>
  );
}

function copy(text: string, toast: (m: string) => void) {
  navigator.clipboard?.writeText(text).then(
    () => toast('Copied'),
    () => toast('Select the link and copy it'),
  );
}

function General() {
  const { ws, base, canEdit } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState<Record<string, unknown>>({});
  useEffect(() => {
    setV({ name: ws.name, tagline: ws.tagline ?? '', stage: ws.stage, currency: ws.currency, cash: ws.cash, cash_on: ws.cash_on ?? '' });
  }, [ws]);
  const m = useMutation({
    mutationFn: () => api.patch<Workspace>(base, { ...v, cash: Number(v.cash) || 0, cash_on: v.cash_on || null, tagline: v.tagline || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [ws.id] });
      qc.invalidateQueries({ queryKey: ['workspaces'] });
      announce(ws.id, ['workspace']);
      toast('Saved');
    },
  });
  return (
    <Section title="Workspace" sub="Runway is calculated from the bank balance plus every transaction after its date.">
      <form onSubmit={(e) => (e.preventDefault(), m.mutate())} className="col gap-16" noValidate>
        <Fields fields={WS_FIELDS} values={v} set={(k, x) => setV((s) => ({ ...s, [k]: x }))} errors={fieldErrors(m.error)} disabled={!canEdit} />
        <ErrorLine error={Object.keys(fieldErrors(m.error)).length ? null : m.error} />
        {canEdit && (
          <div>
            <button className="btn btn-primary" disabled={m.isPending}>
              Save
            </button>
          </div>
        )}
      </form>
    </Section>
  );
}

function Profile() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [pw, setPw] = useState({ current: '', password: '' });
  useEffect(() => {
    setName(me.data?.name ?? '');
  }, [me.data?.name]);
  const save = useMutation({
    mutationFn: (body: object) => api.patch<User>('/auth/me', body),
    onSuccess: (u, body) => {
      qc.setQueryData(['me'], u);
      qc.invalidateQueries();
      toast('password' in body ? 'Password changed. Other devices were signed out.' : 'Saved');
      setPw({ current: '', password: '' });
    },
  });
  const errs = fieldErrors(save.error);
  return (
    <Section title="Your profile" sub={me.data?.email}>
      <div className="col gap-24">
        <form className="row" onSubmit={(e) => (e.preventDefault(), save.mutate({ name }))}>
          <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} aria-label="Your name" />
          <button className="btn">Save name</button>
        </form>
        <form className="col gap-12" onSubmit={(e) => (e.preventDefault(), save.mutate(pw))} noValidate>
          <div className="form-2">
            <Field label="Current password" htmlFor="pw-cur" error={errs.current}>
              <input id="pw-cur" className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            </Field>
            <Field label="New password" htmlFor="pw-new" error={errs.password} hint="At least 10 characters">
              <input id="pw-new" className="input" type="password" autoComplete="new-password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
            </Field>
          </div>
          <ErrorLine error={Object.keys(errs).length ? null : save.error} />
          <div>
            <button className="btn" disabled={!pw.current || !pw.password}>
              Change password
            </button>
          </div>
        </form>
      </div>
    </Section>
  );
}

function Reminders() {
  const supported = typeof Notification !== 'undefined';
  const [perm, setPerm] = useState(supported ? Notification.permission : 'denied');
  return (
    <Section title="Reminders" sub="A desktop notification 10 minutes before each event, and when a focus timer ends.">
      <div className="col gap-12">
        {!supported ? (
          <p className="small muted">This browser can't show notifications.</p>
        ) : perm === 'granted' ? (
          <p className="small up">On for this {desktop ? 'app' : 'browser'}.</p>
        ) : perm === 'denied' ? (
          <p className="small muted">Blocked. Allow notifications for this site in the browser settings.</p>
        ) : (
          <div>
            <button className="btn" onClick={() => Notification.requestPermission().then(setPerm)}>
              Turn on reminders
            </button>
          </div>
        )}
        <p className="tiny faint">
          Quick capture: open <a href="/quick" target="_blank" rel="noopener">/quick</a> {desktop ? 'or press ⌥ Space anywhere' : 'and keep it pinned, or use the desktop app for ⌥ Space from anywhere'}.
        </p>
      </div>
    </Section>
  );
}

function Team() {
  const { ws, base, isOwner } = useWs();
  const me = useMe();
  const nav = useNavigate();
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const toast = useToast();
  const members = useQuery({ queryKey: [ws.id, 'members'], queryFn: () => api.get<(Member & { joined_at: string })[]>(`${base}/members`) });
  const invites = useQuery({ queryKey: [ws.id, 'invites'], queryFn: () => api.get<{ id: number; role: string; expires_at: string; created_at: string }[]>(`${base}/invites`), enabled: isOwner });
  const [link, setLink] = useState<string | null>(null);
  const [role, setRole] = useState('editor');
  const invite = useMutation({
    mutationFn: () => api.post<{ token: string }>(`${base}/invites`, { role }),
    onSuccess: (r) => (setLink(`${location.origin}/join/${r.token}`), invalidate('invites')),
  });
  const revoke = useMutation({ mutationFn: (id: number) => api.del(`${base}/invites/${id}`), onSuccess: () => invalidate('invites') });
  const setMemberRole = useMutation({ mutationFn: (v: { id: number; role: string }) => api.patch(`${base}/members/${v.id}`, { role: v.role }), onSuccess: () => (invalidate('members'), toast('Role changed')) });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`${base}/members/${id}`),
    onSuccess: (_r, id) => {
      if (id === me.data?.id) {
        qc.invalidateQueries({ queryKey: ['workspaces'] });
        nav('/w');
      } else invalidate('members', 'tasks');
    },
  });
  return (
    <Section title="Team" sub="Editors can change everything except team and sharing. Viewers can only look. Mentors and investors make good viewers.">
      <div className="col" style={{ gap: 0 }}>
        <AnimatePresence initial={false}>
          {members.data?.map((m) => (
            <motion.div key={m.id} layout exit={{ opacity: 0, height: 0 }} className="row" style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
              <Avatar name={m.name} size={30} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 550 }}>
                  {m.name} {m.id === me.data?.id && <span className="faint small">(you)</span>}
                </div>
                <div className="tiny faint truncate">
                  {m.email} · joined {date(m.joined_at)}
                </div>
              </div>
              {isOwner && m.id !== me.data?.id ? (
                <select className="select" style={{ width: 120 }} value={m.role} onChange={(e) => setMemberRole.mutate({ id: m.id, role: e.target.value })} aria-label={`Role of ${m.name}`}>
                  {Object.entries(ROLE).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              ) : (
                <Badge tone={m.role === 'owner' ? 'volt' : 'grey'}>{ROLE[m.role]}</Badge>
              )}
              {(isOwner || m.id === me.data?.id) && <ConfirmButton label={m.id === me.data?.id ? 'Leave' : 'Remove'} onConfirm={() => remove.mutate(m.id)} />}
            </motion.div>
          ))}
        </AnimatePresence>
        <ErrorLine error={remove.error ?? setMemberRole.error} />
        {isOwner && (
          <div className="col gap-12" style={{ marginTop: 18 }}>
            <div className="row wrap">
              <select className="select" style={{ width: 130 }} value={role} onChange={(e) => setRole(e.target.value)} aria-label="Invite role">
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button className="btn btn-primary" onClick={() => invite.mutate()} disabled={invite.isPending}>
                <LinkSimple size={14} /> Create invite link
              </button>
            </div>
            <AnimatePresence>
              {link && (
                <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="card-flat col gap-4" style={{ padding: 12, borderRadius: 10, background: 'var(--active)' }}>
                  <span className="tiny muted">Shown once. Works for one person, for 7 days.</span>
                  <div className="row">
                    <input className="input mono small grow" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invite link" />
                    <button className="btn btn-icon" onClick={() => copy(link, toast)} aria-label="Copy">
                      <Copy size={14} />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            {invites.data?.map((i) => (
              <div key={i.id} className="row small">
                <Badge plain>{ROLE[i.role]}</Badge>
                <span className="grow muted">
                  Pending invite · created {ago(i.created_at)} ago · expires {date(i.expires_at)}
                </span>
                <button className="btn btn-ghost btn-sm" onClick={() => revoke.mutate(i.id)}>
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

function Links() {
  const { ws, base } = useWs();
  const toast = useToast();
  const qc = useQueryClient();
  const tokens = useQuery({ queryKey: [ws.id, 'tokens'], queryFn: () => api.get<{ share: string | null; ics: string | null }>(`${base}/tokens`) });
  const set = useMutation({
    mutationFn: (v: { kind: 'share' | 'ics'; enabled: boolean }) => api.post(`${base}/tokens/${v.kind}`, { enabled: v.enabled }),
    onSuccess: () => (tokens.refetch(), qc.invalidateQueries({ queryKey: [ws.id, 'workspace'] })),
  });
  const rows: ['share' | 'ics', ReactNode, string, string, string | null][] = [
    ['share', <Globe size={16} />, 'Public one-pager', 'A read-only page with your pitch, metrics and evidence. Send it to investors and mentors.', tokens.data?.share ? `${location.origin}/s/${tokens.data.share}` : null],
    ['ics', <CalendarBlank size={16} />, 'Calendar feed', 'Subscribe in Google, Apple or Outlook Calendar to see events, deadlines and follow-ups.', tokens.data?.ics ? `${location.origin}/api/public/calendar/${tokens.data.ics}.ics` : null],
  ];
  return (
    <Section title="Sharing" sub="Anyone with a link can see it. Turning a link off and on again makes a new one.">
      <div className="col gap-16">
        {rows.map(([kind, icon, title, text, url]) => (
          <div key={kind} className="col gap-12">
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <span className="faint" style={{ marginTop: 2 }}>
                {icon}
              </span>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{title}</div>
                <div className="small muted">{text}</div>
              </div>
              <label className="check">
                <input type="checkbox" checked={!!url} onChange={(e) => set.mutate({ kind, enabled: e.target.checked })} />
                {url ? 'On' : 'Off'}
              </label>
            </div>
            {url && (
              <div className="row">
                <input className="input mono small grow" readOnly value={url} onFocus={(e) => e.target.select()} aria-label={`${title} link`} />
                <button className="btn btn-icon" onClick={() => copy(url, toast)} aria-label="Copy">
                  <Copy size={14} />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </Section>
  );
}

type ApiKey = { id: number; name: string; scope: 'push' | 'read' | 'write'; hint: string; expires_at: string | null; last_used_at: string | null; created_at: string; made_by?: string };

const SCOPE: Record<ApiKey['scope'], [string, string]> = {
  push: ['Send numbers', 'Only adds readings to metrics. Use this one for devices and scripts.'],
  read: ['Read only', 'Can look at everything in this workspace, change nothing.'],
  write: ['Read and write', 'Can do what an editor can. Never team, sharing or keys.'],
};

function Keys() {
  const { ws, base } = useWs();
  const toast = useToast();
  const invalidate = useInvalidate();
  const q = useQuery({ queryKey: [ws.id, 'keys'], queryFn: () => api.get<{ keys: ApiKey[]; devices: string | null }>(`${base}/keys`) });
  const [form, setForm] = useState({ name: '', scope: 'push', days: '90' });
  const [made, setMade] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => api.post<ApiKey & { key: string }>(`${base}/keys`, { name: form.name, scope: form.scope, days: form.days ? Number(form.days) : null }),
    onSuccess: (r) => (setMade(r.key), setForm({ ...form, name: '' }), invalidate('keys')),
  });
  const revoke = useMutation({ mutationFn: (id: number) => api.del(`${base}/keys/${id}`), onSuccess: () => (invalidate('keys'), toast('Key revoked')) });
  const metric = 'Visitors';
  const pushUrl = `${location.origin}/api/push`;
  const sample = `curl -X POST ${q.data?.devices ?? pushUrl} \\
  -H "Authorization: Bearer ${made ?? 'srg_…'}" \\
  -H "Content-Type: application/json" \\
  -d '{"metric": "${metric}", "value": 1, "mode": "add"}'`;
  const errs = fieldErrors(add.error);
  return (
    <>
      <Section
        title="Keys"
        sub={
          <>
            Let your own scripts, spreadsheets and devices talk to this workspace. Each key works only here, can be limited, and stops the moment you revoke it. Surge keeps only a fingerprint of it.
          </>
        }
      >
        <div className="col gap-16">
          <form className="col gap-12" onSubmit={(e) => (e.preventDefault(), add.mutate())} noValidate>
            <div className="form-2">
              <Field label="Name" htmlFor="key-name" error={errs.name} hint="Where it's used, e.g. “Door counter”">
                <input id="key-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="off" />
              </Field>
              <Field label="Expires" htmlFor="key-days">
                <select id="key-days" className="select" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })}>
                  <option value="30">In 30 days</option>
                  <option value="90">In 90 days</option>
                  <option value="365">In a year</option>
                  <option value="">Never</option>
                </select>
              </Field>
            </div>
            <div className="col gap-4" role="radiogroup" aria-label="What the key can do">
              {(Object.keys(SCOPE) as ApiKey['scope'][]).map((k) => (
                <label key={k} className="check" style={{ alignItems: 'flex-start' }}>
                  <input type="radio" name="scope" checked={form.scope === k} onChange={() => setForm({ ...form, scope: k })} />
                  <span>
                    <b style={{ fontWeight: 600 }}>{SCOPE[k][0]}</b> <span className="small muted">· {SCOPE[k][1]}</span>
                  </span>
                </label>
              ))}
            </div>
            <ErrorLine error={Object.keys(errs).length ? null : add.error} />
            <div>
              <button className="btn btn-primary" disabled={!form.name.trim() || add.isPending}>
                <Key size={14} /> Create key
              </button>
            </div>
          </form>
          <AnimatePresence>
            {made && (
              <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="card-flat col gap-4" style={{ padding: 12, borderRadius: 10, background: 'var(--active)' }}>
                <span className="tiny muted">Copy it now. You won't see it again.</span>
                <div className="row">
                  <input className="input mono small grow" readOnly value={made} onFocus={(e) => e.target.select()} aria-label="New key" />
                  <button className="btn btn-icon" onClick={() => copy(made, toast)} aria-label="Copy">
                    <Copy size={14} />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {q.data?.keys.map((k) => (
            <div key={k.id} className="row small" style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <Key size={15} className="faint" />
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 550 }}>
                  {k.name} <span className="mono faint tiny">…{k.hint}</span>
                </div>
                <div className="tiny faint truncate">
                  {k.made_by} · {k.last_used_at ? `used ${ago(k.last_used_at)} ago` : 'never used'} · {k.expires_at ? `expires ${date(k.expires_at)}` : 'no expiry'}
                </div>
              </div>
              <Badge tone={k.scope === 'write' ? 'volt' : 'grey'}>{SCOPE[k.scope][0]}</Badge>
              <ConfirmButton label="Revoke" onConfirm={() => revoke.mutate(k.id)} />
            </div>
          ))}
        </div>
      </Section>
      <Section
        title="Devices and scripts"
        sub={
          <>
            Anything that can send a web request can feed your metrics: a sensor, a door counter, a till, a spreadsheet script. Create the metric first, then send it numbers. <code>"mode": "add"</code> adds to today's number, <code>"set"</code> replaces it.
          </>
        }
      >
        <div className="col gap-12">
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <Cpu size={16} className="faint" style={{ marginTop: 2 }} />
            <div className="small grow">
              {q.data?.devices ? (
                <>
                  Devices on your network can send to <code>{q.data.devices}</code> with a <b>Send numbers</b> key.
                </>
              ) : desktop ? (
                <>Devices on your Wi-Fi can't reach this computer yet. Turn it on in File → Data and devices.</>
              ) : (
                <>
                  Send to <code>{pushUrl}</code>.
                </>
              )}
            </div>
          </div>
          <pre className="mono tiny" style={{ margin: 0, padding: 12, borderRadius: 10, background: 'var(--bg-2)', overflowX: 'auto', whiteSpace: 'pre' }}>
            {sample}
          </pre>
          <p className="tiny faint">
            Read data with a <b>Read only</b> key: <code>GET {location.origin}/api{base}/metrics</code>, <code>/tasks</code>, <code>/transactions</code> and the other sections, or the whole workspace at <code>/export.json</code>.
          </p>
        </div>
      </Section>
    </>
  );
}

function Data() {
  const { ws, base, isOwner } = useWs();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState('');
  const del = useMutation({
    mutationFn: () => api.del(base, { confirm }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ['workspaces'] }), nav('/w')),
  });
  const tables = ['ideas', 'contacts', 'interviews', 'hypotheses', 'experiments', 'tasks', 'transactions', 'investors'];
  return (
    <>
      <Section title="Your data" sub="Everything is yours. Export a full backup and import it into any Surge, or open tables in Excel.">
        <div className="col gap-16">
          <a className="btn btn-primary" style={{ alignSelf: 'flex-start' }} href={`/api${base}/export.json`} download>
            <DownloadSimple size={14} /> Full backup (.surge.json)
          </a>
          <div className="row wrap gap-4">
            {tables.map((t) => (
              <a key={t} className="btn btn-sm" href={`/api${base}/export/${t}.csv`} download>
                {t}.csv
              </a>
            ))}
          </div>
        </div>
      </Section>
      {isOwner && (
        <Section title="Danger zone" sub="Deleting removes every idea, interview, task, number and doc. This cannot be undone. Download a backup first.">
          <form className="col gap-12" onSubmit={(e) => (e.preventDefault(), del.mutate())}>
            <Field label={`Type “${ws.name}” to confirm`} htmlFor="del-confirm">
              <input id="del-confirm" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </Field>
            <ErrorLine error={del.error} />
            <div>
              <button className="btn btn-danger" disabled={confirm !== ws.name || del.isPending}>
                <Trash size={14} /> Delete workspace forever
              </button>
            </div>
          </form>
        </Section>
      )}
    </>
  );
}

function Leave() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const del = useMutation({
    mutationFn: () => api.del('/auth/me', { password }),
    onSuccess: async () => {
      await wipeOffline();
      qc.clear();
      nav('/register', { replace: true });
    },
  });
  const errs = fieldErrors(del.error);
  return (
    <Section title="Delete your account" sub="Removes you and every workspace only you use. Shared workspaces need another owner first. This can’t be undone.">
      <form className="col gap-12" onSubmit={(e) => (e.preventDefault(), del.mutate())} noValidate>
        <Field label="Your password" htmlFor="leave-pw" error={errs.password}>
          <input id="leave-pw" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorLine error={Object.keys(errs).length ? null : del.error} />
        <div>
          <button className="btn btn-danger" disabled={!password || del.isPending}>
            <Trash size={14} /> Delete my account
          </button>
        </div>
      </form>
    </Section>
  );
}

export function Settings() {
  const { isOwner } = useWs();
  const [tab, setTab] = useState('general');
  const tabs: [string, string][] = [
    ['general', 'General'],
    ['team', 'Team'],
    ...(isOwner ? ([['sharing', 'Sharing'], ['connect', 'Connections']] as [string, string][]) : []),
    ['data', 'Data'],
  ];
  return (
    <Page title="Team & settings">
      <Tabs value={tab} onChange={setTab} options={tabs} />
      <div className="col gap-16 settings">
        {tab === 'general' && (
          <>
            <General />
            <Profile />
            <Reminders />
            <Leave />
          </>
        )}
        {tab === 'team' && <Team />}
        {tab === 'sharing' && <Links />}
        {tab === 'connect' && <Keys />}
        {tab === 'data' && <Data />}
      </div>
      <style>{`@media (max-width: 820px){.settings section.card{grid-template-columns:1fr !important;gap:12px !important}}`}</style>
    </Page>
  );
}
