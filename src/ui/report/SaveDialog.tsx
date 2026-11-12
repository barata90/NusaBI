import { useState } from 'react';
import { geoTooLargeToEmbed, saveReport } from '../../app/actions';
import { useUiStore } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { isGeneratedTable } from '../../model/types';
import { useReportStore } from '../../report/store';
import { formatBytes } from '../../visuals/format';
import { GEO_EMBED_LIMIT } from '../../visuals/geo';
import { Dialog } from '../common/Dialog';

export function SaveDialog() {
  const open = useUiStore((s) => s.saveOpen);
  if (!open) return null;
  return <SaveDialogInner />;
}

function SaveDialogInner() {
  const t = useT();
  const setOpen = useUiStore((s) => s.setSaveOpen);
  const rows = useModelStore((s) => s.tables.reduce((n, tb) => n + tb.rowCount, 0));
  // T29: perkiraan kasar ukuran data tertanam (Arrow IPC + gzip + base64 rata-rata ±3 byte per sel pada
  // data uji 10 kolom; teks panjang lebih besar, kolom berulang lebih kecil).
  const cells = useModelStore((s) => s.tables.filter((tb) => !isGeneratedTable(tb)).reduce((n, tb) => n + tb.rowCount * (tb.rawColumns ?? tb.columns).length, 0));
  const [name, setName] = useState('Laporan NusaBI');
  const [embed, setEmbed] = useState(rows <= 2_000_000);
  const locale = useLocale();
  const geo = useReportStore((s) => s.geo);
  const [embedGeo, setEmbedGeo] = useState(true);
  const tooLarge = geoTooLargeToEmbed(geo);
  const limit = formatBytes(GEO_EMBED_LIMIT, locale);
  return (
    <Dialog
      title={t('save.title')}
      onClose={() => setOpen(false)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!name.trim()}
            data-testid="save-confirm"
            onClick={() => {
              setOpen(false);
              void saveReport(name.trim(), embed, embedGeo);
            }}
          >
            {t('save.button')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor="save-name">
            {t('save.fileName')}
          </label>
          <div className="flex items-center gap-1">
            <input id="save-name" className="input h-9" value={name} onChange={(e) => setName(e.target.value)} data-autofocus />
            <span className="text-sm text-[var(--text-muted)]">.nusabi.json</span>
          </div>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={embed} onChange={(e) => setEmbed(e.target.checked)} />
          <span>
            <span className="font-medium">{t('save.embed')}</span>
            <span className="block text-xs text-[var(--text-muted)]">{t('save.embedHint')}</span>
            {embed && cells > 0 && (
              <span className="block text-xs text-[var(--text-muted)]" data-testid="save-estimate">
                {t('save.estimate', { size: formatBytes(cells * 3, locale), rows: rows.toLocaleString(locale) })}
              </span>
            )}
          </span>
        </label>
        {geo.length > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={embedGeo} onChange={(e) => setEmbedGeo(e.target.checked)} data-testid="save-embed-geo" />
            <span>
              <span className="font-medium">{t('save.embedGeo')}</span>
              <span className="block text-xs text-[var(--text-muted)]">{t('save.embedGeoHint', { limit })}</span>
              {embedGeo &&
                tooLarge.map((g) => (
                  <span key={g.id} role="alert" className="mt-1 block text-xs text-[var(--danger)]">
                    {t('save.geoTooLarge', { name: g.fileName, size: formatBytes(g.bytes, locale), limit })}
                  </span>
                ))}
            </span>
          </label>
        )}
      </div>
    </Dialog>
  );
}
