import { tr } from './lib/i18n';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { DownloadSimple, UploadSimple } from '@phosphor-icons/react';
import { api } from './lib/api';
import { useInvalidate } from './lib/data';
import { useWs } from './lib/session';
import { Dialog, ErrorLine, useToast } from './ui';

export function CsvButtons({ module, columns }: { module: string; columns?: string }) {
  const { base, canEdit } = useWs();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const toast = useToast();
  const invalidate = useInvalidate();
  const m = useMutation({
    mutationFn: () => api.post<{ imported: number; skipped: number; errors: { row: number; message: string }[] }>(`${base}/import/${module}`, { csv: text }),
    onSuccess: (r) => {
      invalidate(module);
      toast(tr('Imported {0}{1}', r.imported, r.skipped ? `, skipped ${r.skipped}` : ''), r.skipped > 0 && r.imported === 0);
      if (!r.errors.length) setOpen(false), setText('');
    },
  });
  return (
    <>
      <a className="btn" href={`/api${base}/export/${module}.csv`} download>
        <DownloadSimple size={14} />{' '}{tr('CSV')}</a>
      {canEdit && columns && (
        <button className="btn" onClick={() => setOpen(true)}>
          <UploadSimple size={14} />{' '}{tr('Import')}</button>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} label={tr('Import CSV')}>
        <form className="col gap-12" style={{ padding: 22 }} onSubmit={(e) => (e.preventDefault(), m.mutate())}>
          <h2>{tr('Import')}{' '}{module}{' '}{tr('from CSV')}</h2>
          <p className="small muted">{tr('Export from Excel, Google Sheets or Notion as CSV. The first row must be headers:')}{' '}<span className="mono">{columns}</span>
          </p>
          <label className="btn" style={{ justifyContent: 'flex-start' }}>
            <UploadSimple size={14} />{' '}{tr('Choose file')}<input type="file" accept=".csv,text/csv" hidden onChange={async (e) => setText((await e.target.files?.[0]?.text()) ?? '')} />
          </label>
          <textarea className="textarea mono small" rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('…or paste CSV here')} aria-label={tr('CSV text')} />
          {m.data?.errors.length ? (
            <div className="small" style={{ maxHeight: 120, overflow: 'auto', color: 'var(--amber)' }}>
              {m.data.errors.map((e) => (
                <div key={e.row}>{tr('Row')}{' '}{e.row}: {e.message}
                </div>
              ))}
            </div>
          ) : null}
          <ErrorLine error={m.error} />
          <div className="row">
            <button className="btn btn-primary" disabled={!text.trim() || m.isPending}>{tr('Import')}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>{tr('Close')}</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
