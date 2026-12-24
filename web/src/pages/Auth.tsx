import { tr } from '../lib/i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ArrowRight, Lightning, Plus, UploadSimple, UsersThree } from '@phosphor-icons/react';
import { api, safeNext, wipeOffline } from '../lib/api';
import { useMe, type User, type Workspace } from '../lib/session';
import { landing } from '../lib/sync';
import { STAGE } from '../lib/meta';
import { Badge, Dialog, ErrorLine, Field, fieldErrors, Skeleton, soft, spring, stagger } from '../ui';

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="brand">
      <motion.span
        style={{ width: size, height: size, borderRadius: size * 0.3, background: 'var(--brand)', color: 'var(--brand-mark)', display: 'grid', placeItems: 'center' }}
        initial={{ rotate: -12, scale: 0.8 }}
        animate={{ rotate: 0, scale: 1, transition: spring }}
      >
        <Lightning size={size * 0.6} weight="fill" />
      </motion.span>{tr('Surge')}</span>
  );
}

function Art() {
  const lines = Array.from({ length: 9 }, (_, i) => i);
  const cards: [string, string, string][] = [
    [tr('Runway'), '6.7 months', 'up'],
    [tr('Hypothesis'), tr('Validated by 4 interviews'), 'volt'],
    [tr('Bags sold this week'), '151  ▲ 26%', 'up'],
  ];
  return (
    <div className="auth-art" aria-hidden>
      <svg width="100%" height="100%" viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice" style={{ position: 'absolute', inset: 0, maskImage: 'radial-gradient(ellipse 46% 40% at 50% 50%, transparent 0 55%, #000 100%)', WebkitMaskImage: 'radial-gradient(ellipse 46% 40% at 50% 50%, transparent 0 55%, #000 100%)' }}>
        <defs>
          <linearGradient id="streak" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#f4ebf1" stopOpacity="0" />
            <stop offset="0.5" stopColor="#f4ebf1" stopOpacity="0.75" />
            <stop offset="1" stopColor="#f4ebf1" stopOpacity="0" />
          </linearGradient>
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M40 0H0V40" fill="none" stroke="rgba(244,235,241,0.07)" />
          </pattern>
        </defs>
        <rect width="600" height="800" fill="url(#grid)" />
        {lines.map((i) => (
          <motion.path
            key={i}
            d={`M${-200 + i * 90} 900 L${300 + i * 90} -100`}
            stroke="url(#streak)"
            strokeWidth={i % 3 === 0 ? 3 : 1.2}
            strokeLinecap="round"
            fill="none"
            strokeDasharray="160 900"
            initial={{ strokeDashoffset: 1060 }}
            animate={{ strokeDashoffset: [1060, 0] }}
            transition={{ duration: 2.6 + (i % 4) * 0.5, delay: i * 0.22, repeat: Infinity, ease: 'linear' }}
          />
        ))}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', gap: 14, padding: 40 }}>
        {cards.map(([k, v, tone], i) => (
          <motion.div
            key={k}
            style={{ width: 300, marginLeft: i * 34, padding: '14px 16px', borderRadius: 14, background: 'rgba(253,250,252,0.9)', backdropFilter: 'blur(10px)', boxShadow: '0 30px 60px -24px rgba(11,27,50,0.55)', color: '#0b1b32' }}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: [0, -6, 0], transition: { opacity: { delay: 0.3 + i * 0.15 }, y: { duration: 5 + i, repeat: Infinity, ease: 'easeInOut', delay: i } } }}
          >
            <div style={{ fontSize: 11.5, color: '#8592a6', textTransform: 'uppercase', letterSpacing: '.07em', fontWeight: 600 }}>{k}</div>
            <div style={{ font: '600 19px var(--font-display)', marginTop: 4, color: tone === 'volt' ? '#8a4878' : '#0b1b32' }}>{v}</div>
          </motion.div>
        ))}
        <motion.p style={{ color: '#0b1b32', maxWidth: 330, marginTop: 18, marginLeft: 34, fontSize: 15, lineHeight: 1.6 }} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.8 } }}>{tr('Ideas, customers, experiments, money and the pitch. One place, from the first note to the first round.')}</motion.p>
      </div>
    </div>
  );
}

function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const [v, setV] = useState({ name: '', email: '', password: '' });
  const [consent, setConsent] = useState(false);
  const next = safeNext(new URLSearchParams(loc.search).get('next'));
  const m = useMutation({
    mutationFn: () => api.post<User>(`/auth/${mode}`, mode === 'login' ? { email: v.email, password: v.password } : { ...v, consent }),
    onSuccess: async (u) => {
      await wipeOffline();
      qc.clear();
      qc.setQueryData(['me'], u);
      nav(next, { replace: true });
    },
  });
  const errs = fieldErrors(m.error);
  const submit = (e: FormEvent) => (e.preventDefault(), m.mutate());
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  return (
    <div className="auth">
      <div className="auth-form">
        <motion.form onSubmit={submit} className="col gap-16" noValidate initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, transition: soft }}>
          <Logo />
          <div style={{ margin: '18px 0 6px' }}>
            <h1 style={{ fontSize: 34 }}>{mode === 'login' ? tr('Welcome back') : tr('Start building')}</h1>
            <p className="muted" style={{ marginTop: 8 }}>
              {mode === 'login' ? tr('Pick up where your team left off.') : tr('Free, works offline, your data stays yours.')}
            </p>
          </div>
          {mode === 'register' && (
            <Field label={tr('Name')} htmlFor="name" error={errs.name}>
              <input id="name" className="input" autoComplete="name" value={v.name} onChange={set('name')} autoFocus />
            </Field>
          )}
          <Field label={tr('Email')} htmlFor="email" error={errs.email}>
            <input id="email" className="input" type="email" autoComplete="email" value={v.email} onChange={set('email')} autoFocus={mode === 'login'} />
          </Field>
          <Field label={tr('Password')} htmlFor="password" error={errs.password} hint={mode === 'register' ? tr('At least 10 characters') : undefined}>
            <input id="password" className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={v.password} onChange={set('password')} />
          </Field>
          {mode === 'register' && (
            <div className="col gap-4">
              <label className="check small" style={{ alignItems: 'flex-start', lineHeight: 1.5 }}>
                <input id="consent" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 3, flex: 'none' }} />
                <span className="muted">{tr('I agree to the')}{' '}
                  <Link to="/privacy" style={{ color: 'var(--accent-text)', fontWeight: 600 }}>{tr('privacy notice')}</Link>{tr('. If I’m under 18, a parent or guardian agrees too.')}</span>
              </label>
              {errs.consent && <span className="small" style={{ color: 'var(--red)' }}>{errs.consent}</span>}
            </div>
          )}
          {!Object.keys(errs).length && <ErrorLine error={m.error} />}
          <motion.button whileTap={{ scale: 0.98 }} className="btn btn-primary btn-lg" disabled={m.isPending || (mode === 'register' && !consent)}>
            {m.isPending ? tr('One moment…') : mode === 'login' ? tr('Sign in') : tr('Create account')}
            <ArrowRight size={15} weight="bold" />
          </motion.button>
          <p className="small muted" style={{ textAlign: 'center' }}>
            {mode === 'login' ? tr('New here? ') : tr('Have an account? ')}
            <Link to={`/${mode === 'login' ? 'register' : 'login'}${loc.search}`} style={{ color: 'var(--accent-text)', fontWeight: 600 }}>
              {mode === 'login' ? tr('Create an account') : tr('Sign in')}
            </Link>
          </p>
        </motion.form>
      </div>
      <Art />
    </div>
  );
}

export const Login = () => <AuthForm mode="login" />;
export const Register = () => <AuthForm mode="register" />;

export function RequireAuth() {
  const me = useMe();
  const loc = useLocation();
  if (me.isLoading) return <div className="page"><Skeleton rows={4} h={44} /></div>;
  if (!me.data) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <Outlet />;
}

function NewWorkspace({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [v, setV] = useState({ name: '', tagline: '', currency: 'KZT' });
  const [file, setFile] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => (file ? api.post<{ id: number }>('/workspaces/import', JSON.parse(file)) : api.post<{ id: number }>('/workspaces', v)),
    onSuccess: (w) => {
      qc.invalidateQueries({ queryKey: ['workspaces'] });
      onClose();
      nav(landing(w.id));
    },
  });
  const errs = fieldErrors(m.error);
  return (
    <Dialog open={open} onClose={onClose} label={tr('New workspace')}>
      <form className="col gap-16" style={{ padding: 22 }} onSubmit={(e) => (e.preventDefault(), m.mutate())} noValidate>
        <h2>{tr('New workspace')}</h2>
        <p className="muted small">{tr('One workspace per startup or idea. Invite your co-founders later.')}</p>
        <Field label={tr('Startup name')} htmlFor="ws-name" error={errs.name}>
          <input id="ws-name" className="input" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} disabled={!!file} />
        </Field>
        <Field label={tr('One-line pitch')} htmlFor="ws-tag" error={errs.tagline}>
          <input id="ws-tag" className="input" value={v.tagline} onChange={(e) => setV({ ...v, tagline: e.target.value })} disabled={!!file} placeholder={tr('Who you help and how')} />
        </Field>
        <Field label={tr('Currency')} htmlFor="ws-cur" error={errs.currency}>
          <select id="ws-cur" className="select" value={v.currency} onChange={(e) => setV({ ...v, currency: e.target.value })} disabled={!!file}>
            {['KZT', 'USD', 'EUR', 'RUB'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <label className="btn" style={{ justifyContent: 'flex-start' }}>
          <UploadSimple size={14} />
          {file ? tr('Backup loaded: importing instead') : tr('Or import a .surge.json backup')}
          <input
            type="file"
            accept=".json,application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setFile(await f.text());
            }}
          />
        </label>
        <ErrorLine error={m.error instanceof SyntaxError ? new Error(tr('That file is not valid JSON')) : Object.keys(errs).length ? null : m.error} />
        <div className="row">
          <button className="btn btn-primary" disabled={m.isPending}>
            {file ? tr('Import workspace') : tr('Create workspace')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function Workspaces() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const list = useQuery({ queryKey: ['workspaces'], queryFn: () => api.get<Workspace[]>('/workspaces') });
  const [open, setOpen] = useState(params.get('new') === '1');
  useEffect(() => {
    if (list.data?.length === 1 && !params.get('new') && !sessionStorage.getItem('picked')) {
      sessionStorage.setItem('picked', '1');
      nav(landing(list.data[0].id), { replace: true });
    }
  }, [list.data, nav, params]);
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'start center', padding: '8vh 20px' }}>
      <div style={{ width: 'min(720px, 100%)' }} className="col gap-24">
        <div className="row between">
          <Logo />
          <button className="btn btn-primary" onClick={() => setOpen(true)}>
            <Plus size={14} weight="bold" />{' '}{tr('New workspace')}</button>
        </div>
        <div>
          <h1>{tr('Your workspaces')}</h1>
          <p className="muted" style={{ marginTop: 6 }}>{tr('Each startup gets its own space. Got an invite link? Open it and you join automatically.')}</p>
        </div>
        {list.isLoading ? (
          <Skeleton rows={3} h={72} />
        ) : list.data?.length ? (
          <div className="grid g2">
            {list.data.map((w, i) => (
              <motion.div key={w.id} {...stagger(i)}>
                <Link to={`/w/${w.id}`} className="card card-link row gap-12" style={{ display: 'flex' }}>
                  <span className="ws-logo" style={{ width: 40, height: 40, fontSize: 18, borderRadius: 12 }}>
                    {w.name[0]?.toUpperCase()}
                  </span>
                  <div className="grow">
                    <h3 style={{ margin: 0 }} className="truncate">
                      {w.name}
                    </h3>
                    <div className="row small muted" style={{ marginTop: 4 }}>
                      <Badge tone={STAGE[w.stage]?.[1]}>{STAGE[w.stage]?.[0]}</Badge>
                      <UsersThree size={13} /> {w.members}
                    </div>
                  </div>
                  <ArrowRight size={16} className="faint" />
                </Link>
              </motion.div>
            ))}
          </div>
        ) : (
          <motion.div className="card col gap-12" style={{ padding: 28, alignItems: 'flex-start' }} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            <h2>{tr('Start with your first idea')}</h2>
            <p className="muted">{tr('Create a workspace for the startup you are thinking about. You can rename it any time.')}</p>
            <button className="btn btn-primary" onClick={() => setOpen(true)}>
              <Plus size={14} weight="bold" />{' '}{tr('Create workspace')}</button>
          </motion.div>
        )}
      </div>
      <NewWorkspace
        open={open}
        onClose={() => {
          setOpen(false);
          if (params.get('new')) setParams({});
        }}
      />
    </div>
  );
}

export function Join() {
  const { token } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.post<{ id: number }>('/workspaces/join', { token }),
    onSuccess: (w) => {
      qc.invalidateQueries({ queryKey: ['workspaces'] });
      nav(landing(w.id), { replace: true });
    },
  });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    m.mutate();
  }, [m]);
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 20 }}>
      <div className="card col gap-12" style={{ width: 'min(420px, 100%)', padding: 26 }}>
        <Logo />
        {m.isError ? (
          <>
            <h2>{tr('Invite not valid')}</h2>
            <p className="muted">{(m.error as Error).message}{tr('. Ask the owner for a new link.')}</p>
            <Link className="btn" to="/w">{tr('Go to your workspaces')}</Link>
          </>
        ) : (
          <p className="muted">{tr('Joining workspace…')}</p>
        )}
      </div>
    </div>
  );
}
