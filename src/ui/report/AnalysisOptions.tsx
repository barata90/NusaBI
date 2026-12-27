import { useId } from 'react';
import { useT, type MessageKey } from '../../i18n';
import { useReportStore } from '../../report/store';
import type { Guide, SortMode, VisualConfig } from '../../report/types';
import { useChartEnv } from '../../visuals/chartEnv';
import { useVisualData } from '../../visuals/useVisualData';

/** Pengaturan visual analisis (Sub-fase 4A): uji beda, kelompok, grafik kecil, kepekaan, garis acuan, dan garis tren. */
export function AnalysisOptions({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const id = useId();
  const update = useReportStore((s) => s.updateOptions);
  const o = visual.options;
  const select = (key: string, label: MessageKey, value: string, options: Array<[string, string]>, change: (v: string) => void) => (
    <div>
      <label className="label" htmlFor={`${id}-${key}`}>
        {t(label)}
      </label>
      <select id={`${id}-${key}`} className="input h-8" value={value} onChange={(e) => change(e.target.value)} data-testid={`opt-${key}`}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
  switch (visual.type) {
    case 'compare':
      return (
        <>
          <CompareWith visual={visual} />
          {select('level', 'opt.level', String(o.level ?? 95), [90, 95, 99].map((n) => [String(n), `${n}%`]), (v) => update(visual.id, { level: Number(v) as 90 | 95 | 99 }))}
        </>
      );
    case 'groups':
      return select('clusters', 'opt.clusters', String(o.clusters ?? ''), [['', t('opt.clustersAuto')], ...[2, 3, 4, 5, 6, 7, 8].map((n): [string, string] => [String(n), String(n)])], (v) => update(visual.id, { clusters: v ? Number(v) : undefined }));
    case 'multiples':
      return (
        <>
          {select('shape', 'opt.shape', o.shape ?? 'line', [['line', t('vt.line')], ['column', t('vt.column')]], (v) => update(visual.id, { shape: v as 'line' | 'column' }))}
          {select('sort', 'opt.sort', o.sort ?? 'valueDesc', (['valueDesc', 'valueAsc', 'axisAsc', 'axisDesc'] as SortMode[]).map((s) => [s, t(`opt.sort${s[0]!.toUpperCase()}${s.slice(1)}` as MessageKey)]), (v) => update(visual.id, { sort: v as SortMode }))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={o.ownScale ?? false} onChange={(e) => update(visual.id, { ownScale: e.target.checked })} data-testid="opt-ownScale" />
            {t('opt.ownScale')}
          </label>
        </>
      );
    case 'sensitivity':
      return <NumberOption label="opt.goal" value={o.goal} onChange={(goal) => update(visual.id, { goal })} />;
    case 'scatter':
      return (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={o.trend ?? false} onChange={(e) => update(visual.id, { trend: e.target.checked })} data-testid="opt-trend" />
          {t('opt.trend')}
        </label>
      );
    case 'bar':
    case 'column':
    case 'line':
    case 'area': {
      const guide = o.guides?.[0];
      const set = (g: Guide | undefined) => update(visual.id, { guides: g ? [g, ...(o.guides ?? []).slice(1)] : undefined });
      return (
        <>
          {select('guides', 'opt.guides', guide?.kind ?? '', [['', t('guide.none')], ['average', t('guide.average')], ['median', t('guide.median')], ['fixed', t('guide.fixed')]], (v) => set(v ? { kind: v as Guide['kind'], ...(v === 'fixed' ? { value: guide?.value ?? 0 } : {}) } : undefined))}
          {guide?.kind === 'fixed' && <NumberOption label="guide.fixed" value={guide.value} onChange={(value) => set({ kind: 'fixed', value: value ?? 0 })} />}
        </>
      );
    }
    default:
      return null;
  }
}

function NumberOption({ label, value, onChange }: { label: MessageKey; value: number | undefined; onChange(v: number | undefined): void }) {
  const t = useT();
  const id = useId();
  return (
    <div>
      <label className="label" htmlFor={id}>
        {t(label)}
      </label>
      <input id={id} type="number" step="any" className="input h-8" value={value ?? ''} onChange={(e) => onChange(e.target.value.trim() === '' || !Number.isFinite(Number(e.target.value)) ? undefined : Number(e.target.value))} />
    </div>
  );
}

/** Kelompok pembanding dipilih dari nilai yang benar-benar ada. */
function CompareWith({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const id = useId();
  const env = useChartEnv();
  const data = useVisualData(visual);
  const update = useReportStore((s) => s.updateOptions);
  const field = data.status === 'ready' ? data.queries.mainKeys[0] : undefined;
  const values = data.status === 'ready' ? (data.results.main?.rows ?? []).map((r) => r[0] ?? null) : [];
  return (
    <div>
      <label className="label" htmlFor={id}>
        {t('opt.compareWith')}
      </label>
      <select id={id} className="input h-8" value={visual.options.compareWith ?? ''} onChange={(e) => update(visual.id, { compareWith: e.target.value || undefined })} data-testid="opt-compareWith">
        <option value="">{t('opt.compareFirst')}</option>
        {field && values.map((v) => <option key={String(v)} value={String(v)}>{env.keyText(field, v)}</option>)}
      </select>
    </div>
  );
}
