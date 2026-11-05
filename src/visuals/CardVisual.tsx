import { useMemo } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type { FormatSpec } from '../model/types';
import type { VisualBodyProps } from './common';
import { EChart } from './EChart';
import { formatNumber } from './format';
import type { ResolvedField } from './query';

/** Format "auto" untuk angka besar di kartu memakai satuan ringkas (rb/jt/M) seperti Power BI. */
function cardFormat(field: ResolvedField, value: number): FormatSpec {
  const f = field.format ?? { kind: 'auto' };
  if (f.compact !== undefined || f.kind === 'percent') return f;
  return Math.abs(value) >= 1_000_000 ? { ...f, compact: true } : f;
}

export function CardVisual({ queries, results, env }: VisualBodyProps) {
  const field = queries.mainMeasures[0]!;
  const raw = results.main!.rows[0]?.[0] ?? null;
  const full = env.valueText(field, raw);
  const text = typeof raw === 'number' ? formatNumber(raw, env.locale, cardFormat(field, raw)) : full;
  return (
    <div className="@container flex h-full flex-col items-center justify-center px-3 text-center" title={full}>
      <div className="max-w-full truncate text-[clamp(1.25rem,14cqw,3rem)] font-semibold leading-tight text-[var(--text-primary)]">
        {text}
      </div>
      <div className="mt-1 max-w-full truncate text-sm text-[var(--text-secondary)]">{env.fieldLabel(field)}</div>
    </div>
  );
}

export function KpiVisual({ visual, queries, results, env }: VisualBodyProps) {
  const valueField = queries.mainMeasures[0]!;
  const targetField = queries.mainMeasures[1];
  const row = results.main!.rows[0] ?? [];
  const value = row[0] ?? null;
  const target = row[1] ?? null;
  const ratio = typeof value === 'number' && typeof target === 'number' && target !== 0 ? value / target : null;
  const good = ratio !== null && ratio >= 1;
  const trendRows = useMemo(() => results.trend?.rows ?? [], [results.trend]);

  const trendOption = useMemo((): EChartsCoreOption | null => {
    if (trendRows.length < 2) return null;
    const accent = env.palette[0]!;
    const values = trendRows.map((r) => r[1] as number | null);
    return {
      animation: false,
      grid: { left: 4, right: 4, top: 4, bottom: 4 },
      xAxis: { type: 'category', show: false, data: trendRows.map((r) => r[0]) },
      yAxis: { type: 'value', show: false, scale: true },
      tooltip: { show: false },
      series: [
        {
          type: 'line',
          data: values,
          symbol: 'none',
          lineStyle: { width: 2, color: env.tokens.muted },
          areaStyle: { color: accent, opacity: 0.08 },
          markPoint: {
            symbol: 'circle',
            symbolSize: 8,
            itemStyle: { color: accent, borderColor: env.tokens.surface, borderWidth: 2 },
            label: { show: false },
            data: [{ coord: [trendRows.length - 1, values[values.length - 1]] }],
          },
        },
      ],
    };
  }, [trendRows, env]);

  const valueText = typeof value === 'number' ? formatNumber(value, env.locale, cardFormat(valueField, value)) : env.valueText(valueField, value);
  return (
    <div className="@container flex h-full flex-col px-3 py-2">
      <div className="flex flex-1 flex-col justify-center">
        <div className="truncate text-xs text-[var(--text-secondary)]">{env.fieldLabel(valueField)}</div>
        <div className="truncate text-[clamp(1.25rem,12cqw,2.75rem)] font-semibold leading-tight text-[var(--text-primary)]" title={env.valueText(valueField, value)}>
          {valueText}
        </div>
        {targetField && (
          <div className="mt-0.5 flex flex-col text-xs leading-5">
            <span className="truncate text-[var(--text-secondary)]">{env.t('kpi.target', { value: env.valueText(targetField, target) })}</span>
            {ratio !== null && (
              <span
                className="inline-flex items-center gap-1 truncate font-medium"
                style={{ color: good ? env.tokens.good : env.tokens.critical }}
                title={good ? env.t('kpi.onTarget') : env.t('kpi.belowTarget')}
              >
                <span aria-hidden="true">{good ? '▲' : '▼'}</span>
                <span className="sr-only">{good ? env.t('kpi.onTarget') : env.t('kpi.belowTarget')}:</span>
                {env.t('kpi.ofTarget', { pct: formatNumber(ratio, env.locale, { kind: 'percent' }) })}
              </span>
            )}
          </div>
        )}
      </div>
      {trendOption && (
        <div className="h-[35%] min-h-8">
          <EChart option={trendOption} ariaLabel={`${visual.title ?? env.fieldLabel(valueField)}: tren`} />
        </div>
      )}
    </div>
  );
}
