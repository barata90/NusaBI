import { useMemo } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import type { FormatSpec } from '../model/types';
import { singleValueCf } from './cfData';
import { CfGlyph, renderCf } from './CfDecor';
import type { VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { formatNumber } from './format';
import type { ResolvedField } from './query';
import { useFitText } from './useFitText';
import { LineChart } from 'echarts/charts';

registerCharts(LineChart);

/** Format "auto" untuk angka besar di kartu memakai satuan ringkas (rb/jt/M) seperti Power BI. */
export function cardFormat(field: ResolvedField, value: number): FormatSpec {
  const f = field.format ?? { kind: 'auto' };
  if (f.compact !== undefined || f.kind === 'percent') return f;
  return Math.abs(value) >= 1_000_000 ? { ...f, compact: true } : f;
}

/** Format kondisional kartu/KPI: latar seluruh isi, warna dan ikon pada angka, teks pendamping terlihat. */
function useSingleCf({ visual, queries, results, env }: Pick<VisualBodyProps, 'visual' | 'queries' | 'results' | 'env'>) {
  const cf = useMemo(() => singleValueCf(visual, queries, results, env.mode), [visual, queries, results, env.mode]);
  return cf ? { fmt: renderCf(cf.cell, cf.runtime.fields, env), style: cf.cell?.style ?? null } : { fmt: null, style: null };
}

function SingleBar({ bar }: { bar: { start: number; end: number; axis: number; color: string } }) {
  return (
    <div className="relative mt-1 h-2 w-3/4 max-w-48 overflow-hidden rounded-full bg-[var(--surface-2)] ring-1 ring-[var(--border)]" aria-hidden="true">
      <span className="absolute top-0 bottom-0" style={{ left: `${bar.start}%`, width: `${bar.end - bar.start}%`, backgroundColor: bar.color }} />
      {bar.axis > 0 && bar.axis < 100 && <span className="absolute top-0 bottom-0 w-px bg-[var(--text-muted)]" style={{ left: `${bar.axis}%` }} />}
    </div>
  );
}

function Marks({ style, size }: { style: ReturnType<typeof useSingleCf>['style']; size: number }) {
  return <>{style?.marks.map((m, i) => <CfGlyph key={`${m.formatId}-${i}`} icon={m.icon} color={m.color} size={size} />)}</>;
}

export function CardVisual(props: VisualBodyProps) {
  const { queries, results, env } = props;
  const field = queries.mainMeasures[0]!;
  const raw = results.main!.rows[0]?.[0] ?? null;
  const full = env.valueText(field, raw);
  const text = typeof raw === 'number' ? formatNumber(raw, env.locale, cardFormat(field, raw)) : full;
  const { fmt, style } = useSingleCf(props);
  const background = fmt?.style.backgroundColor;
  const isNumber = typeof raw === 'number';
  const { word, room } = useFitText(text, isNumber ? 1 : 2);
  return (
    <div
      className="@container flex h-full flex-col items-center justify-center px-3 text-center"
      title={fmt?.labels.length ? `${full} (${fmt.labels.join('; ')})` : full}
      style={background ? { backgroundColor: background, color: fmt.style.color } : undefined}
      {...fmt?.data}
    >
      <div
        className={`flex max-w-full items-center gap-2 text-[clamp(1.25rem,14cqw,3rem)] font-semibold leading-tight ${background || fmt?.style.color ? '' : 'text-[var(--text-primary)]'}`}
        style={fmt?.style.color ? { color: fmt.style.color } : undefined}
      >
        <Marks style={style} size={22} />
        {style?.barOnly ? (
          <span className="sr-only">{text}</span>
        ) : (
          // Angka tetap satu baris (ringkas); nilai teks boleh dua baris agar terbaca utuh. Keduanya mengecil bila tempatnya sempit.
          <span ref={word} className={isNumber ? '-mb-[0.14em] truncate pb-[0.14em]' : 'line-clamp-2 break-words'}>
            {text}
          </span>
        )}
      </div>
      <span ref={room} className="block h-0 w-full" aria-hidden="true" />
      {style?.bar && <SingleBar bar={style.bar} />}
      {/* Label dibungkus sampai dua baris (bukan dipotong satu baris); teks lengkap selalu ada di tooltip. */}
      <div className={`mt-1 line-clamp-2 max-w-full text-sm leading-snug break-words ${background ? '' : 'text-[var(--text-secondary)]'}`} title={env.fieldLabel(field)} data-testid="card-label">
        {env.fieldLabel(field)}
      </div>
      {fmt && fmt.labels.length > 0 && <div className="max-w-full truncate text-xs font-medium">{fmt.labels.join(' · ')}</div>}
    </div>
  );
}

/** Perubahan terhadap nilai pembanding. Angka yang sudah berupa persen dibandingkan dalam poin, bukan persen dari persen. */
function Growth({ value, before, field, label, good, env, plain }: { value: number; before: number; field: ResolvedField; label: string; good?: 'up' | 'down'; env: VisualBodyProps['env']; plain: boolean }) {
  const points = field.format?.kind === 'percent';
  const change = points ? (value - before) * 100 : before ? (value - before) / Math.abs(before) : null;
  if (change === null) return null;
  const digits = Math.abs(change) < (points ? 10 : 0.1) ? 1 : 0;
  const still = Math.abs(change) < (points ? 0.05 : 0.0005);
  const size = points ? env.t('kpi.points', { n: formatNumber(Math.abs(change), env.locale, { kind: 'number', decimals: digits }) }) : formatNumber(Math.abs(change), env.locale, { kind: 'percent', decimals: digits });
  const up = change > 0;
  const color = plain || still || !good ? undefined : (good === 'up') === up ? env.tokens.good : env.tokens.critical;
  return (
    <p className={`mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[13px] leading-5 ${plain ? '' : 'text-[var(--text-secondary)]'}`} data-testid="kpi-growth" title={`${label}: ${env.valueText(field, before)}`}>
      <span className="font-semibold whitespace-nowrap" style={color ? { color } : undefined}>
        <span aria-hidden="true">{still ? '■' : up ? '▲' : '▼'}</span>
        <span className="sr-only">{env.t(still ? 'kpi.same' : up ? 'kpi.up' : 'kpi.down')}</span> {size}
      </span>
      <span>{label}</span>
    </p>
  );
}

export function KpiVisual(props: VisualBodyProps) {
  const { visual, queries, results, env, phone } = props;
  const { fmt, style } = useSingleCf(props);
  const background = fmt?.style.backgroundColor;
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
  const { word, room } = useFitText(valueText);
  return (
    <div
      className="@container flex h-full flex-col px-3 py-2"
      style={background ? { backgroundColor: background, color: fmt.style.color } : undefined}
      title={fmt?.labels.length ? fmt.labels.join('; ') : undefined}
      {...fmt?.data}
    >
      {/* Kartu yang cukup lebar menaruh garis trennya di samping angkanya, sehingga keduanya terlihat utuh walaupun kartunya pendek. */}
      <div className="flex min-h-0 flex-1 flex-col @[285px]:flex-row @[285px]:items-center @[285px]:gap-5">
        <div className={`flex flex-1 flex-col justify-center ${trendOption ? '@[285px]:max-w-[62%] @[285px]:min-w-[46%] @[285px]:flex-none' : ''}`}>
          <div className={`line-clamp-2 text-xs leading-snug break-words ${background ? '' : 'text-[var(--text-secondary)]'}`} title={env.fieldLabel(valueField)} data-testid="card-label">
            {env.fieldLabel(valueField)}
          </div>
          <div
            className={`flex items-center gap-1.5 text-[clamp(1.25rem,12cqw,2.75rem)] font-semibold leading-tight ${background || fmt?.style.color ? '' : 'text-[var(--text-primary)]'}`}
            style={fmt?.style.color ? { color: fmt.style.color } : undefined}
            title={env.valueText(valueField, value)}
          >
            <Marks style={style} size={20} />
            {style?.barOnly ? (
              <span className="sr-only">{valueText}</span>
            ) : (
              <span ref={word} className="truncate">
                {valueText}
              </span>
            )}
          </div>
          <span ref={room} className="block h-0 w-full" aria-hidden="true" />
          {style?.bar && <SingleBar bar={style.bar} />}
          {fmt && fmt.labels.length > 0 && <div className="truncate text-xs font-medium">{fmt.labels.join(' · ')}</div>}
          {targetField && visual.options.compare === 'against' && typeof value === 'number' && typeof target === 'number' && (
            <p className={`mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[13px] leading-5 ${background ? '' : 'text-[var(--text-secondary)]'}`} data-testid="kpi-against">
              <span aria-hidden="true">{value > target ? '▲' : value < target ? '▼' : '■'}</span>
              <span className="sr-only">{env.t(value > target ? 'kpi.up' : value < target ? 'kpi.down' : 'kpi.same')}</span>
              <span className={`font-semibold ${background ? '' : 'text-[var(--text-primary)]'}`}>{env.valueText(targetField, target)}</span>
              <span>{visual.options.compareLabel?.trim() || env.fieldLabel(targetField)}</span>
            </p>
          )}
          {targetField && visual.options.compare === 'growth' && typeof value === 'number' && typeof target === 'number' && (
            <Growth value={value} before={target} field={valueField} label={visual.options.compareLabel?.trim() || env.fieldLabel(targetField)} good={visual.options.good} env={env} plain={!!background} />
          )}
          {targetField && (visual.options.compare ?? 'target') === 'target' && (
            <div className="mt-0.5 flex flex-col text-xs leading-5">
              <span className={`truncate ${background ? '' : 'text-[var(--text-secondary)]'}`}>{env.t('kpi.target', { value: env.valueText(targetField, target) })}</span>
              {ratio !== null && (
                <span
                  className="inline-flex items-center gap-1 truncate font-medium"
                  // Di atas latar format kondisional, warna teks mengikuti latar agar kontras tetap terjaga (▲/▼ tetap ada).
                  style={{ color: background ? undefined : good ? env.tokens.good : env.tokens.critical }}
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
          <div className={`@[285px]:min-w-0 @[285px]:flex-1 ${phone ? 'h-14 @[285px]:h-16' : 'h-[35%] min-h-8 @[285px]:h-full @[285px]:max-h-20'}`}>
            <EChart option={trendOption} ariaLabel={env.t('kpi.trendOf', { name: visual.title ?? env.fieldLabel(valueField) })} />
          </div>
        )}
      </div>
    </div>
  );
}
