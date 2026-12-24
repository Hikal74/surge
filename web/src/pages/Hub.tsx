import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowSquareOut, CalendarBlank, ChatsCircle, Eye, EyeSlash, Gear, Ghost, Kanban, Lightbulb, MonitorPlay, Plus, Tray, Wallet, X } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useWs } from '../lib/session';
import { desktop } from '../lib/sync';
import { tr } from '../lib/i18n';
import { useToast } from '../ui';
import { KINDS, uid, type Kind, type Space, type Win } from '../studio/model';
import { ProviderDot } from '../studio/dot';

type Part = { id: string; kind: Kind; label: string; icon: typeof Tray; props?: Record<string, string>; w?: number; h?: number };
type State = { open: string[]; hidden: boolean; ghost: boolean; over: boolean };
type Conn = { id: number; provider: string; name: string; status: string };

const page = (id: string, label: string, icon: typeof Tray): Part => ({ id, kind: 'page', label, icon, props: { path: id }, w: 520, h: 560 });
const kind = (k: Kind): Part => ({ id: k, kind: k, label: KINDS[k].label, icon: KINDS[k].icon });
const PARTS: [string, Part[]][] = [
  [tr('Work'), [kind('timer'), kind('note'), page('roadmap', tr('Tasks'), Kanban), page('calendar', tr('Calendar'), CalendarBlank), page('inbox', tr('Inbox'), Tray), page('team', tr('Team chat'), ChatsCircle)]],
  [tr('Numbers'), [kind('metrics'), page('finance', tr('Finance'), Wallet), kind('list'), page('ideas', tr('Ideas'), Lightbulb)]],
  [tr('Connected apps'), [kind('connection'), kind('tool'), kind('ai')]],
];
const ALL = PARTS.flatMap(([, p]) => p);
const SPACE = 'Hub';

export function Hub() {
  const { ws, base, canEdit } = useWs();
  const qc = useQueryClient();
  const toast = useToast();
  const conns = useQuery({ queryKey: [ws.id, 'connections'], queryFn: () => api.get<Conn[]>(`${base}/connections`) });
  const [state, setState] = useState<State>({ open: [], hidden: false, ghost: false, over: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [space, setSpace] = useState<Space | null>(null);
  const key = space ? `${ws.id}:${space.id}` : null;

  const refresh = useCallback(() => {
    if (key) desktop?.widgetState?.(key).then((s) => s && setState(s));
  }, [key]);
  useEffect(() => {
    refresh();
    desktop?.onWidgetChange?.(refresh);
    addEventListener('focus', refresh);
    return () => removeEventListener('focus', refresh);
  }, [refresh]);
  useEffect(() => {
    api.get<Space[]>(`${base}/spaces`).then((all) => setSpace(all.find((s) => s.name === SPACE) ?? null));
  }, [base]);

  const ensure = async (): Promise<Space> => {
    const all = await api.get<Space[]>(`${base}/spaces`);
    const have = all.find((s) => s.name === SPACE);
    if (have) return have;
    const { id } = await api.post<{ id: number }>(`${base}/spaces`, { name: SPACE, layout: { windows: [], wires: [] } });
    qc.invalidateQueries({ queryKey: [ws.id, 'studio', 'spaces'] });
    return { id, name: SPACE, layout: { windows: [], wires: [] }, updated_at: '' };
  };

  const open = async (p: Part) => {
    if (!canEdit) return toast(tr('Viewers can look at the hub but not open windows from it'));
    setBusy(p.id);
    try {
      const s = await ensure();
      setSpace(s);
      let w: Win | undefined = s.layout.windows.find((x) => x.props.part === p.id);
      if (!w) {
        const k = KINDS[p.kind];
        w = { id: uid(), kind: p.kind, x: 0, y: 0, w: p.w ?? k.w, h: p.h ?? k.h, props: { ...p.props, part: p.id } };
        const layout = { windows: [...s.layout.windows.filter((x) => ALL.some((a) => a.id === x.props.part)), w], wires: [] };
        await api.put(`${base}/spaces/${s.id}`, { layout });
        setSpace({ ...s, layout });
        qc.invalidateQueries({ queryKey: [ws.id, 'studio', 'spaces'] });
      }
      const route = `/w/${ws.id}/studio?space=${s.id}&win=${w.id}`;
      if (desktop?.widgetOpen) setState(await desktop.widgetOpen(`${ws.id}:${s.id}`, w.id, { w: w.w, h: w.h }));
      else window.open(`${route}&solo=1`, `surge-${w.id}`, `popup,width=${w.w},height=${w.h + 40}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const shut = async (p: Part) => {
    const w = space?.layout.windows.find((x) => x.props.part === p.id);
    if (key && w && desktop?.widgetClose) setState(await desktop.widgetClose(key, w.id));
  };
  const mode = async (m: Partial<State>) => key && desktop?.widgetMode && setState(await desktop.widgetMode(key, m));
  const isOpen = (p: Part) => {
    const w = space?.layout.windows.find((x) => x.props.part === p.id);
    return !!w && state.open.includes(w.id);
  };
  const count = ALL.filter(isOpen).length;

  return (
    <div className="hub">
      <header className="hub-head">
        <div>
          <h1>{ws.name}</h1>
          <p className="faint">{desktop?.widgetOpen ? tr('Pick a part and it floats over whatever you are doing, even a full-screen video.') : tr('Pick a part and it opens in its own small window. The desktop app keeps them on top of everything.')}</p>
        </div>
        <div className="row">
          <Link className="btn btn-sm" to={`/w/${ws.id}/settings`} title={tr('Settings')}>
            <Gear size={14} />
          </Link>
          <Link className="btn btn-sm" to={`/w/${ws.id}`}>
            <ArrowSquareOut size={14} /> {tr('Full workspace')}
          </Link>
        </div>
      </header>

      {desktop?.widgetMode && (
        <div className="hub-bar">
          <span className="hub-count">{count === 1 ? tr('1 window floating') : tr('{0} windows floating', count)}</span>
          <button className={`chip${state.hidden ? '' : ' on'}`} onClick={() => mode({ hidden: !state.hidden })} disabled={!key}>
            {state.hidden ? <EyeSlash size={14} /> : <Eye size={14} />} {state.hidden ? tr('Hidden') : tr('Showing')} <kbd>⌥⇧H</kbd>
          </button>
          <button className={`chip${state.ghost ? ' on' : ''}`} onClick={() => mode({ ghost: !state.ghost })} disabled={!key}>
            <Ghost size={14} /> {tr('Look through')} <kbd>⌥⇧G</kbd>
          </button>
          <button className={`chip${state.over ? ' on' : ''}`} onClick={() => mode({ over: !state.over })} disabled={!key}>
            <MonitorPlay size={14} /> {tr('Over full-screen video')}
          </button>
          {count > 0 && (
            <button className="btn btn-sm btn-ghost" onClick={async () => key && setState(await desktop!.widgetClose!(key))}>
              <X size={13} /> {tr('Close all')}
            </button>
          )}
        </div>
      )}

      {PARTS.map(([group, parts]) => (
        <section key={group} className="hub-group">
          <h2>{group}</h2>
          <div className="hub-grid">
            {parts.map((p) => {
              const on = isOpen(p);
              const Icon = p.icon;
              return (
                <div key={p.id} className={`hub-tile${on ? ' on' : ''}`}>
                  <button className="hub-open" onClick={() => open(p)} disabled={busy === p.id}>
                    <Icon size={22} />
                    <b>{p.label}</b>
                    <span className="tiny faint">{p.kind === 'page' ? tr('Live view') : KINDS[p.kind].hint}</span>
                  </button>
                  {on && (
                    <button className="hub-x" onClick={() => shut(p)} aria-label={tr('Close {0}', p.label)}>
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <section className="hub-group">
        <h2>{tr('Your apps')}</h2>
        <div className="hub-apps">
          {conns.data?.map((c) => (
            <span key={c.id} className="hub-app">
              <ProviderDot p={c.provider} /> {c.name}
              {c.status === 'failed' && <span className="tiny faint"> · {tr('needs attention')}</span>}
            </span>
          ))}
          <Link className="btn btn-sm" to={`/w/${ws.id}/connect`}>
            <Plus size={13} /> {tr('Connect an app')}
          </Link>
        </div>
      </section>
    </div>
  );
}
