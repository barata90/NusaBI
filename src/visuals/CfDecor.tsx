import type { CSSProperties, ReactNode } from 'react';
import type { CfIcon } from '../report/types';
import type { CfCell } from './cfData';
import type { ChartCf, ChartPointStyle } from './chartCf';
import type { ChartEnv } from './chartEnv';
import { describeRule, gradientStops, type CfMark } from './conditionalFormat';
import { formatNumber } from './format';
import type { ResolvedField } from './query';
import { CF_COLORS, readableInk } from './theme';

/** Bentuk ikon 16×16. Setiap bentuk berbeda agar makna tidak bergantung pada warna. */
const GLYPHS: Record<CfIcon, { d: string; stroke?: boolean }> = {
  up: { d: 'M8 1.5 14 8h-3.5v6.5h-5V8H2z' },
  down: { d: 'M8 14.5 2 8h3.5V1.5h5V8H14z' },
  right: { d: 'M14.5 8 8 2v3.5H1.5v5H8V14z' },
  circle: { d: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z' },
  diamond: { d: 'M8 1 15 8 8 15 1 8z' },
  square: { d: 'M2.5 2.5h11v11h-11z' },
  triangle: { d: 'M8 2 14.5 13.5h-13z' },
  check: { d: 'M2.5 8.5 6.5 12.5 13.5 3.5', stroke: true },
  warning: { d: 'M6.6 1h2.8l-.5 9.2H7.1zM8 11.6a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4z' },
  cross: { d: 'M3.5 3.5l9 9M12.5 3.5l-9 9', stroke: true },
  star: { d: 'M8 1l2.1 4.6 5 .5-3.8 3.4 1.1 4.9L8 11.9 3.6 14.4l1.1-4.9L.9 6.1l5-.5z' },
  flag: { d: 'M3 1h1.6v14H3zM4.6 2h9.4l-2.6 3.6L14 9.2H4.6z' },
};

export function CfGlyph({ icon, color, size = 13, title }: { icon: CfIcon; color: string; size?: number; title?: string }) {
  const g = GLYPHS[icon];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} focusable="false" className="shrink-0" data-cf-icon={icon}>
      {title && <title>{title}</title>}
      <path d={g.d} fill={g.stroke ? 'none' : color} stroke={g.stroke ? color : 'none'} strokeWidth={g.stroke ? 2.6 : 0} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Teks pendamping penanda/ikon aturan (label pengguna atau kondisi). */
export function markLabel(mark: CfMark, cell: CfCell, fields: ResolvedField[], env: ChartEnv): string {
  const b = cell.bindings.find((x) => x.format.id === mark.formatId);
  const basis = b ? fields[b.basis] : undefined;
  const num = (n: number) => (mark.thresholds === 'percent' || !basis ? formatNumber(n, env.locale) : env.valueText(basis, n));
  const text = describeRule(mark.rule, mark.thresholds, env.t, num);
  if (mark.rule.label?.trim() || !b || b.basis === b.target || !basis) return text;
  return `${env.fieldLabel(basis)} ${text}`;
}

/** Semua teks pendamping sel: label aturan dan nilai dasar gradasi/data bar dari measure lain. */
export function cellLabels(cell: CfCell, fields: ResolvedField[], env: ChartEnv): string[] {
  const out: string[] = [];
  for (const mark of cell.style?.marks ?? []) out.push(markLabel(mark, cell, fields, env));
  for (const b of cell.bindings) {
    if (b.basis === b.target || (b.format.kind !== 'gradient' && b.format.kind !== 'dataBar')) continue;
    const field = fields[b.basis];
    if (field) out.push(env.t('cf.basisNote', { field: env.fieldLabel(field), value: env.valueText(field, cell.vec[b.basis] ?? null) }));
  }
  return [...new Set(out)];
}

export interface CfRender {
  /** Gaya elemen sel (latar dan warna teks). */
  style: CSSProperties;
  labels: string[];
  /** Atribut data untuk pengujian dan ekspor. */
  data: Record<string, string>;
  inner(text: ReactNode, align?: 'left' | 'right'): ReactNode;
}

/** Penyajian sel berformat: latar, warna teks, data bar di belakang teks, dan ikon/penanda di depan. */
export function renderCf(cell: CfCell | null, fields: ResolvedField[], env: ChartEnv): CfRender | null {
  const s = cell?.style;
  if (!cell || !s) return null;
  const style: CSSProperties = {};
  if (s.background) {
    style.backgroundColor = s.background;
    // Latar gradasi: warna teks dipilih otomatis agar kontras ≥ 4,5:1 (warna teks format diabaikan).
    if (s.scaled) style.color = readableInk(s.background);
  }
  if (s.color && !s.scaled) style.color = s.color;
  const labels = cellLabels(cell, fields, env);
  const data: Record<string, string> = {};
  if (s.background) data['data-cf-bg'] = s.background;
  if (s.color && !s.scaled) data['data-cf-color'] = s.color;
  if (s.marks.length) data['data-cf-icons'] = s.marks.map((m) => m.icon).join(',');
  if (s.bar) data['data-cf-bar'] = (s.bar.negative ? -1 : 1) * Math.round((s.bar.end - s.bar.start) * 10) / 10 + '';
  const bar = s.bar;
  return {
    style,
    labels,
    data,
    inner: (text, align = 'right') => (
      <>
        {bar && (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1 bottom-1 rounded-sm"
              style={{ left: `${bar.start}%`, width: `${bar.end - bar.start}%`, backgroundColor: bar.color }}
            />
            {bar.axis > 0 && bar.axis < 100 && (
              <span aria-hidden="true" className="pointer-events-none absolute top-0.5 bottom-0.5 w-px bg-[var(--text-muted)]" style={{ left: `${bar.axis}%` }} />
            )}
          </>
        )}
        <span className={`relative inline-flex max-w-full items-center gap-1 ${align === 'right' ? 'justify-end' : ''}`}>
          {s.marks.map((m, i) => (
            <CfGlyph key={`${m.formatId}-${i}`} icon={m.icon} color={m.color} />
          ))}
          {s.barOnly ? <span className="sr-only">{text}</span> : <span className="truncate">{text}</span>}
        </span>
        {labels.length > 0 && <span className="sr-only"> ({labels.join('; ')})</span>}
      </>
    ),
  };
}

/**
 * Keterangan format kondisional grafik di bawah visual: setiap aturan dengan penanda bentuk dan
 * kondisinya, atau skala gradasi dengan nilai minimum dan maksimum. Teks dapat dibaca pembaca layar.
 */
export function ChartCfLegend({ cf, measures, env }: { cf: ChartCf; measures: ResolvedField[]; env: ChartEnv }) {
  const items: ReactNode[] = [];
  measures.forEach((field, m) => {
    for (const b of cf.formats(m)) {
      const f = b.format;
      const basis = cf.runtime.fields[b.basis] ?? field;
      const num = (n: number) => (f.thresholds === 'percent' ? formatNumber(n, env.locale) : env.valueText(basis, n));
      const prefix = measures.length > 1 || b.basis !== b.target ? `${env.fieldLabel(basis)}: ` : '';
      if (f.kind === 'rules' && f.rules) {
        f.rules.forEach((rule, i) => {
          items.push(
            <span key={`${f.id}-${i}`} className="flex items-center gap-1" data-cf-rule={rule.icon}>
              <CfGlyph icon={rule.icon} color={CF_COLORS[env.mode][rule.color].scale} />
              {prefix}
              {describeRule(rule, f.thresholds, env.t, num)}
            </span>,
          );
        });
      } else if (f.kind === 'gradient' && f.gradient) {
        const d = cf.domain(b);
        const stops = gradientStops(f.gradient, env.mode);
        items.push(
          <span key={f.id} className="flex items-center gap-1.5" data-cf-gradient="true">
            {prefix || `${env.fieldLabel(basis)}: `}
            <span className="tabular-nums">{d ? env.valueText(basis, d.min) : '–'}</span>
            <span aria-hidden="true" className="inline-block h-2.5 w-20 rounded-sm ring-1 ring-[var(--border)]" style={{ backgroundImage: `linear-gradient(to right, ${stops.join(', ')})` }} />
            <span className="tabular-nums">{d ? env.valueText(basis, d.max) : '–'}</span>
          </span>,
        );
      }
    }
  });
  if (!items.length) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 text-xs text-[var(--text-secondary)]" aria-label={env.t('cf.chartLegend')} data-testid="chart-cf-legend">
      {items}
    </div>
  );
}

/** Teks tooltip format kondisional satu titik grafik (aturan yang cocok dan nilai dasar measure lain). */
export function chartCfTooltip(style: ChartPointStyle | null, env: ChartEnv): string[] {
  if (!style) return [];
  const out: string[] = [];
  if (style.mark) {
    const basis = style.basis?.field;
    const num = (n: number) => (style.mark!.thresholds === 'percent' || !basis ? formatNumber(n, env.locale) : env.valueText(basis, n));
    out.push(describeRule(style.mark.rule, style.mark.thresholds, env.t, num));
  }
  if (style.basis) out.push(env.t('cf.basisNote', { field: env.fieldLabel(style.basis.field), value: env.valueText(style.basis.field, style.basis.value) }));
  return out;
}
