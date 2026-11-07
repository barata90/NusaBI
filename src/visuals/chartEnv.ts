import { useCallback, useMemo } from 'react';
import { useLocale, useT, type TFunction } from '../i18n';
import type { Scalar } from '../model/filters';
import { useReportStore } from '../report/store';
import type { VisualConfig } from '../report/types';
import { formatKey, formatValue } from './format';
import type { ResolvedField } from './query';
import { CHART_TOKENS, PALETTES, type ChartTokens } from './theme';

export interface ChartEnv {
  t: TFunction;
  locale: string;
  tokens: ChartTokens;
  palette: string[];
  mode: 'light' | 'dark';
  fieldLabel(f: ResolvedField): string;
  keyText(f: ResolvedField, v: Scalar): string;
  valueText(f: ResolvedField, v: Scalar): string;
}

export function fieldLabel(f: ResolvedField, t: TFunction): string {
  if (f.agg) return t('agg.label', { agg: t(`agg.${f.agg}`), column: f.name });
  if (f.datePart) return t('datePart.ofColumn', { column: f.name, part: t(`datePart.${f.datePart}`) });
  return f.name;
}

export function useChartEnv(): ChartEnv {
  const t = useT();
  const locale = useLocale();
  const mode = useReportStore((s) => s.theme.mode);
  const paletteId = useReportStore((s) => s.theme.paletteId);
  const label = useCallback((f: ResolvedField) => fieldLabel(f, t), [t]);
  const keyText = useCallback(
    (f: ResolvedField, v: Scalar) =>
      formatKey(v, f.dataType, f.datePart, locale, {
        blank: t('visual.blank'),
        quarter: (n) => t('datePart.quarterValue', { n }),
      }),
    [locale, t],
  );
  const valueText = useCallback(
    (f: ResolvedField, v: Scalar) => formatValue(v, f.dataType, locale, f.format, t('visual.blank')),
    [locale, t],
  );
  return useMemo(
    () => ({
      t,
      locale,
      mode,
      tokens: CHART_TOKENS[mode],
      palette: PALETTES[paletteId][mode],
      fieldLabel: label,
      keyText,
      valueText,
    }),
    [t, locale, mode, paletteId, label, keyText, valueText],
  );
}

/** Judul otomatis gaya Power BI: "Total Penjualan menurut Bulan". */
export function autoTitle(
  visual: VisualConfig,
  fields: Partial<Record<string, ResolvedField[]>>,
  t: TFunction,
  activeKey?: ResolvedField,
): string {
  const measureWells = ['values', 'x', 'y'];
  const keyWells = ['axis', 'category', 'rows', 'details', 'location', 'columns', 'legend', 'field'];
  const measures = measureWells.flatMap((w) => fields[w] ?? []).map((f) => fieldLabel(f, t));
  let keys = keyWells.flatMap((w) => fields[w] ?? []);
  if (visual.type === 'heatmap') keys = [activeKey ?? fields.rows?.[0], fields.columns?.[0]].filter((f): f is ResolvedField => !!f);
  else if (visual.type !== 'table' && visual.type !== 'matrix') keys = activeKey ? [activeKey] : keys.slice(0, 1);
  const keyNames = [...new Set(keys.map((f) => (f.datePart ? t(`datePart.${f.datePart}`) : fieldLabel(f, t))))];
  if (visual.type === 'slicer') return keyNames[0] ?? t('vt.slicer');
  if (!measures.length) return keyNames.join(', ') || t(`vt.${visual.type}`);
  if (!keyNames.length) return measures.join(', ');
  return t('visual.autoTitleBy', { measures: measures.slice(0, 3).join(', '), keys: keyNames.join(', ') });
}
