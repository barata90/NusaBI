import { useState } from 'react';
import { relinkTables } from '../../app/actions';
import { toast, useUiStore } from '../../app/uiStore';
import { useT } from '../../i18n';
import { Dialog } from '../common/Dialog';
import { Icon } from '../common/Icon';

/** Menghubungkan file sumber ke tabel laporan yang dibuka tanpa data tertanam. */
export function RelinkDialog() {
  const request = useUiStore((s) => s.relink);
  if (!request) return null;
  return <RelinkInner />;
}

function RelinkInner() {
  const t = useT();
  const request = useUiStore((s) => s.relink)!;
  const setRelink = useUiStore((s) => s.setRelink);
  const [files, setFiles] = useState<Record<string, File>>({});
  const [busy, setBusy] = useState(false);

  const assignMany = (list: File[]) => {
    const next = { ...files };
    for (const f of list) {
      const match = request.tables.find((x) => x.fileName.toLowerCase() === f.name.toLowerCase());
      if (match) next[match.tableId] = f;
    }
    setFiles(next);
  };

  const load = async () => {
    setBusy(true);
    const problems = await relinkTables(Object.entries(files).map(([tableId, file]) => ({ tableId, file })));
    setBusy(false);
    problems.forEach((p) => toast('error', p));
    const missing = request.tables.filter((x) => !files[x.tableId]).length;
    if (missing) toast('warning', t('relink.partial', { n: missing }));
    setRelink(null);
  };

  return (
    <Dialog
      title={t('relink.title')}
      onClose={() => setRelink(null)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => setRelink(null)}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || Object.keys(files).length === 0} onClick={() => void load()} data-testid="relink-load">
            {t('relink.load')}
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm text-[var(--text-secondary)]">{t('relink.desc')}</p>
      <label className="btn mb-3 cursor-pointer">
        <Icon name="upload" size={15} /> {t('relink.chooseMany')}
        <input type="file" multiple className="sr-only" onChange={(e) => assignMany(Array.from(e.target.files ?? []))} data-testid="relink-files" />
      </label>
      <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
        {request.tables.map((tb) => {
          const f = files[tb.tableId];
          return (
            <li key={tb.tableId} className="flex items-center gap-2 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{tb.name}</p>
                <p className="text-xs text-[var(--text-muted)]">{t('relink.expects', { file: tb.fileName })}</p>
              </div>
              <span className={`text-xs ${f ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'}`}>{f ? t('relink.ready', { file: f.name }) : t('relink.missing')}</span>
              <label className="btn h-7 cursor-pointer px-2 text-xs">
                {t('relink.choose')}
                <input
                  type="file"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) setFiles((prev) => ({ ...prev, [tb.tableId]: file }));
                  }}
                />
              </label>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
