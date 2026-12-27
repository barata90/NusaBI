import { useT } from '../../i18n';
import { canMark } from '../../report/filterContext';
import { withNames } from '../../report/liveText';
import { findVisual, useReportStore } from '../../report/store';
import type { VisualConfig } from '../../report/types';
import { filtersOthers } from '../reader/clickHint';

/** Grafik dan slicer lain di halaman ini yang pilihannya mengubah visual ini; centang yang dihapus membuatnya diabaikan. */
export function Reactions({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const page = useReportStore((s) => findVisual(s.pages, visual.id)?.page);
  const updateOptions = useReportStore((s) => s.updateOptions);
  const others = (page?.visuals ?? []).filter((v) => v.id !== visual.id && filtersOthers(v.type));
  const ignored = visual.options.ignores ?? [];
  const nameOf = (v: VisualConfig) => {
    const field = v.fields.field?.[0];
    return withNames(v.title?.trim() || (field && 'column' in field ? field.column : t(`vt.${v.type}`)));
  };
  const change = (id: string, reacts: boolean) => {
    const next = reacts ? ignored.filter((x) => x !== id) : [...ignored, id];
    updateOptions(visual.id, { ignores: next.length ? next : undefined });
  };
  if (!others.length) return null;
  return (
    <fieldset className="rounded-md border border-[var(--border)] p-2" data-testid="reactions">
      <legend className="px-1 text-xs font-medium text-[var(--text-secondary)]">{t('react.title')}</legend>
      <div className="space-y-1">
        {others.map((v) => (
          <label key={v.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={!ignored.includes(v.id)} onChange={(e) => change(v.id, e.target.checked)} />
            <span className="min-w-0 break-words">{nameOf(v)}</span>
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-[var(--text-muted)]">{t('react.hint')}</p>
      {canMark(visual) && (
        <label className="label mt-2">
          {t('react.follow')}
          <select className="input mt-1 h-8" value={visual.options.follow ?? ''} onChange={(e) => updateOptions(visual.id, { follow: e.target.value === 'mark' ? 'mark' : undefined })} data-testid="react-follow">
            <option value="">{t('react.filter')}</option>
            <option value="mark">{t('react.mark')}</option>
          </select>
        </label>
      )}
    </fieldset>
  );
}
