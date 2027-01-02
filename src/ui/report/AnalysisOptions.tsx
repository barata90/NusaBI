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
  const check = (key: 'trend' | 'diagonal' | 'band', label: MessageKey) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={o[key] ?? false} onChange={(e) => update(visual.id, { [key]: e.target.checked || undefined })} data-testid={`opt-${key}`} />
      {t(label)}
    </label>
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
        <>
          {check('trend', 'opt.trend')}
          {check('diagonal', 'opt.diagonal')}
        </>
      );
    case 'kpi':
      return !visual.fields.target?.length ? null : (
        <>
          {select('compare', 'opt.compare', o.compare ?? 'target', [['target', t('opt.compareTarget')], ['against', t('opt.compareAgainst')], ['growth', t('opt.compareGrowth')]], (v) => update(visual.id, { compare: v === 'target' ? undefined : (v as 'against' | 'growth') }))}
          {o.compare === 'growth' && select('good', 'opt.good', o.good ?? '', [['', t('opt.goodNone')], ['up', t('opt.goodUp')], ['down', t('opt.goodDown')]], (v) => update(visual.id, { good: v ? (v as 'up' | 'down') : undefined }))}
          {(o.compare === 'against' || o.compare === 'growth') && (
            <div>
              <label className="label" htmlFor={`${id}-compareLabel`}>
                {t('opt.compareLabel')}
              </label>
              <input id={`${id}-compareLabel`} className="input h-8" placeholder={t('opt.compareLabelPlaceholder')} value={o.compareLabel ?? ''} onChange={(e) => update(visual.id, { compareLabel: e.target.value || undefined })} data-testid="opt-compareLabel" />
            </div>
          )}
        </>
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
          {visual.type === 'line' && !visual.fields.legend?.length && (visual.fields.tooltips?.length ?? 0) >= 2 && check('band', 'opt.band')}
          <Highlight visual={visual} />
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

/** Nama seri, atau nama kategori bila serinya satu, yang tetap berwarna sementara yang lain menjadi abu-abu. */
function Highlight({ visual }: { visual: VisualConfig }) {
  const t = useT();
  const env = useChartEnv();
  const data = useVisualData(visual);
  const update = useReportStore((s) => s.updateOptions);
  const isLine = visual.type === 'line' || visual.type === 'area';
  if (data.status !== 'ready') return null;
  const { mainKeys, mainMeasures, fields } = data.queries;
  const shown = mainMeasures.filter((m) => !fields.tooltips?.includes(m));
  const names = (() => {
    if (mainKeys[1]) return [...new Set((data.results.main?.rows ?? []).map((r) => env.keyText(mainKeys[1]!, r[1] ?? null)))];
    if (shown.length > 1) return shown.map((m) => env.fieldLabel(m));
    return isLine || !mainKeys[0] ? [] : (data.results.main?.rows ?? []).map((r) => env.keyText(mainKeys[0]!, r[0] ?? null));
  })().slice(0, 40);
  const chosen = (visual.options.highlight ?? []).map(String);
  if (names.length < 2) return null;
  const toggle = (name: string) => {
    const next = chosen.includes(name) ? chosen.filter((x) => x !== name) : [...chosen, name];
    update(visual.id, { highlight: next.length ? next : undefined });
  };
  return (
    <fieldset data-testid="opt-highlight">
      <legend className="label">{t('opt.highlight')}</legend>
      <div className="max-h-36 overflow-auto rounded-md border border-[var(--border)] px-2 py-1">
        {names.map((name) => (
          <label key={name} className="flex items-center gap-2 py-0.5 text-sm">
            <input type="checkbox" checked={chosen.includes(name)} onChange={() => toggle(name)} />
            <span className="truncate">{name}</span>
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-[var(--text-muted)]">{t('opt.highlightHint')}</p>
    </fieldset>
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
