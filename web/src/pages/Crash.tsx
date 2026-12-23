import { tr } from '../lib/i18n';
import { useRouteError } from 'react-router-dom';
import { Warning } from '@phosphor-icons/react';

export function Crash() {
  const e = useRouteError() as { message?: string; statusText?: string; stack?: string } | null;
  const msg = String(e?.message ?? e?.statusText ?? e ?? tr('Unknown error')).slice(0, 400);
  return (
    <div className="page" style={{ maxWidth: 560, margin: '10vh auto', textAlign: 'center' }}>
      <div className="empty">
        <div className="art">
          <Warning size={28} />
        </div>
        <h2>{tr('This screen ran into a problem')}</h2>
        <p className="muted small">{tr('Your data is safe. Reload to try again, or go back to the start.')}</p>
        <pre className="crash-msg">{msg}{e?.stack ? '\n\n' + e.stack.split('\n').slice(1, 6).map((l) => l.trim().replace(/\(?https?:\/\/[^/]+\//, '(')).join('\n') : ''}</pre>
        <div className="row gap-8" style={{ justifyContent: 'center' }}>
          <button className="btn btn-primary" onClick={() => location.reload()}>{tr('Reload')}</button>
          <a className="btn" href="/w">{tr('Home')}</a>
        </div>
      </div>
    </div>
  );
}
