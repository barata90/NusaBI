import { useEffect, useMemo, useState } from 'react';
import type { Scalar } from '../model/filters';
import { calendarYears, emptyDays, type Day } from './calendarData';
import { selectionKey, type VisualBodyProps } from './common';
import { scaleColor, scaleGradientCss } from './colorScale';
import { dayText } from './rowReader';
import { useMoreAside } from './useMoreAside';

/**
 * Kalender: satu kotak per hari, satu baris per tahun, Senin di atas. Warna memuat ukuran, dan titik kecil
 * menandai hari yang jenisnya bukan jenis pertama (mis. hari libur), sehingga pola dan pengecualiannya
 * terlihat sekaligus. Di tempat yang sempit setiap tahun menjadi dua baris, enam bulan sebaris, supaya kotaknya tetap dapat disentuh.
 */
export function CalendarVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const { ref: box, className: aside, ...scroller } = useMoreAside();
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<{ day: Day; x: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [box]);
  const { years, domain, calm } = useMemo(() => calendarYears(queries, results, env, visual.options.colorScale === 'diverging'), [queries, results, env, visual.options.colorScale]);
  const scale = visual.options.colorScale ?? 'diverging';
  const measure = queries.fields.values![0]!;
  const label = 40;
  const halves = width < 500;
  const weeks = halves ? 28 : 54;
  const cell = Math.max(9, Math.min(22, (width - label - 16) / weeks));
  // Hari tanpa baris tetap digambar samar, sehingga bulannya terbaca dan hari yang kosong terlihat kosong.
  const blanks = useMemo(() => {
    const all = years.flatMap((y) => y.days);
    const [start, end] = [Math.min(...all.map((d) => d.day)), Math.max(...all.map((d) => d.day))];
    return all.length && end - start < 4000 ? emptyDays(all, start, end) : [];
  }, [years]);
  const parts = years.flatMap(({ year, days }) => {
    const empty = blanks.filter((d) => d.year === year);
    if (!halves) return [{ year, first: true, from: 0, days, empty }];
    return [0, 1].flatMap((i) => {
      const mine = <T extends { date: Date }>(list: T[]) => list.filter((d) => (d.date.getUTCMonth() < 6) === (i === 0));
      const [half, rest] = [mine(days), mine(empty)];
      return half.length ? [{ year, first: i === 0, from: Math.min(...[...half, ...rest].map((d) => d.week)), days: half, empty: rest }] : [];
    });
  });
  const gap = cell > 13 ? 3 : 2;
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const month = (m: number) => new Intl.DateTimeFormat(env.locale, { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, m, 1));

  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.calendar')} data-chart-ready={width > 0 ? 'true' : undefined}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 px-3 pb-2 text-xs text-[var(--text-secondary)]">
        {domain && (
          <span className="flex items-center gap-2">
            {env.valueText(measure, domain.min)}
            <span aria-hidden="true" className="inline-block h-2.5 w-28 rounded-[3px]" style={{ background: scaleGradientCss(scale, env.mode, env.palette[0]) }} />
            {env.valueText(measure, domain.max)}
          </span>
        )}
        {calm !== null && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--text-primary)]" />
            {env.t('calendar.special')}
          </span>
        )}
      </div>
      <div ref={box} {...scroller} className={`${aside} relative min-h-0 flex-1 overflow-auto px-3`} style={phone ? { flex: 'none', maxHeight: 640 } : undefined} onMouseLeave={() => setTip(null)}>
        {width > 0 &&
          parts.map(({ year, first, from, days, empty }) => (
            <section key={`${year}${first}`} className="relative mb-3" style={{ height: cell * 7 + 18, width: label + cell * weeks }}>
              <h4 className="absolute top-[16px] left-0 text-[13px] font-semibold text-[var(--text-primary)]">{year}</h4>
              {empty.map((d) => (
                <span key={d.day} aria-hidden="true" className="absolute rounded-[2px] bg-[var(--surface-2)]" style={{ left: label + (d.week - from) * cell, top: 15 + d.weekday * cell, width: cell - gap, height: cell - gap }} />
              ))}
              {[...days, ...empty]
                .filter((d) => d.date.getUTCDate() === 1)
                .map((d) => (
                  <span key={d.day} aria-hidden="true" className="absolute top-0 text-[11px] leading-none text-[var(--text-muted)]" style={{ left: label + (d.week - from) * cell }}>
                    {month(d.date.getUTCMonth())}
                  </span>
                ))}
              {days.map((d) => {
                const dim = active && !active.has(selectionKey([d.value]));
                const paint = d.measure === null || !domain ? null : scaleColor(Math.max(domain.min, Math.min(domain.max, d.measure)), domain, scale, env.mode, env.palette[0]);
                const x = label + (d.week - from) * cell;
                const y = 15 + d.weekday * cell;
                return (
                  <button
                    key={d.key}
                    type="button"
                    tabIndex={-1}
                    className="absolute rounded-[2px] hover:outline-2 hover:outline-[var(--text-primary)]"
                    style={{ left: x, top: y, width: cell - gap, height: cell - gap, backgroundColor: paint?.fill ?? 'transparent', border: paint ? undefined : '1px solid var(--border-strong)', opacity: dim ? 0.25 : 1 }}
                    onClick={(e) => onPoint([{ field: queries.fields.when![0]!, value: d.value as Scalar }], e.ctrlKey || e.metaKey)}
                    onMouseEnter={() => setTip({ day: d, x, y })}
                    aria-label={`${dayText(d.day, env.locale)}, ${env.valueText(measure, d.measure)}`}
                  >
                    {calm !== null && d.kind !== calm && <span aria-hidden="true" className="absolute top-1/2 left-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ backgroundColor: paint?.ink ?? 'var(--text-primary)' }} />}
                  </button>
                );
              })}
              {tip && days.includes(tip.day) && (
                <div className="pointer-events-none absolute z-30 w-52 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs shadow-lg" style={{ left: Math.max(0, Math.min(tip.x + 18, label + cell * weeks - 212)), top: tip.y + 18 }}>
                  <p className="font-semibold text-[var(--text-primary)]">{dayText(tip.day.day, env.locale)}</p>
                  {tip.day.kind && <p className="text-[var(--text-secondary)]">{tip.day.kind}</p>}
                  {[measure, ...(queries.fields.tooltips ?? [])].map((f, i) => (
                    <p key={i} className="mt-0.5 flex justify-between gap-3 text-[var(--text-secondary)]">
                      <span>{env.fieldLabel(f)}</span>
                      <span className="font-semibold tabular-nums text-[var(--text-primary)]">{env.valueText(f, (i ? tip.day.tips[i - 1] : tip.day.measure) ?? null)}</span>
                    </p>
                  ))}
                </div>
              )}
            </section>
          ))}
      </div>
    </div>
  );
}
