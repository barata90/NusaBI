import { useEffect, useMemo, useRef, useState } from 'react';
import type { Scalar } from '../model/filters';
import { selectionKey, type VisualBodyProps } from './common';
import { colorRank, keyComparator, TIMELINE_WELLS } from './query';
import { dayText, monthTicks, toDay, wellColumns } from './rowReader';
import { seriesColor } from './theme';

interface Bar {
  key: string;
  label: string;
  value: Scalar;
  start: number;
  /** null = belum ada tanggal selesai. */
  end: number | null;
  group: string;
  legend: string;
  tips: Array<[string, string]>;
}

const ROW = 24;

/**
 * Linimasa: satu batang per baris data dari tanggal mulai sampai selesai. Baris dikelompokkan menurut
 * sumur Grup dan diwarnai menurut Legenda. Nama ditulis di dalam batang bila muat, dan di sampingnya bila
 * tidak, sehingga nama tidak pernah terpotong. Batang tanpa tanggal selesai berujung memudar.
 */
export function TimelineVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const at = useMemo(() => wellColumns(queries, TIMELINE_WELLS), [queries]);
  const today = visual.options.today ? toDay(visual.options.today) : null;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<{ bar: Bar; x: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const { groups, legend, from, to } = useMemo(() => {
    const text = (well: 'group' | 'legend', row: Scalar[]) => (at[well] ? env.keyText(queries.fields[well]![0]!, row[at[well]![0]!] ?? null) : '');
    const bars: Bar[] = [];
    for (const row of results.main!.rows.slice(0, queries.limit)) {
      const start = toDay(row[at.start![0]!] ?? null);
      if (start === null) continue;
      const value = row[at.details![0]!] ?? null;
      bars.push({
        key: selectionKey(row),
        label: env.keyText(queries.fields.details![0]!, value),
        value,
        start,
        end: toDay(row[at.end![0]!] ?? null),
        group: text('group', row),
        legend: text('legend', row),
        tips: (at.tooltips ?? []).map((c, i) => [env.fieldLabel(queries.fields.tooltips![i]!), env.keyText(queries.fields.tooltips![i]!, row[c] ?? null)]),
      });
    }
    // Urutan mengikuti kolom pengurut di model bila ada, selain itu menurut abjad.
    const ranked = (well: 'group' | 'legend') => {
      const c = at[well]?.[0];
      if (c === undefined) return [{ name: '', rank: 0 }];
      const field = queries.fields[well]![0]!;
      return [...new Set(results.main!.rows.map((r) => r[c] ?? null))].sort(keyComparator(results, c)).map((v, i) => ({ name: env.keyText(field, v), rank: colorRank(results, c)(v, i) }));
    };
    const names = ranked('group');
    const ends = bars.flatMap((b) => [b.start, b.end ?? b.start]);
    if (today !== null) ends.push(today);
    const min = Math.min(...ends);
    const max = Math.max(...ends);
    return {
      groups: names.map(({ name }) => ({ name, bars: bars.filter((b) => b.group === name).sort((a, b) => a.start - b.start || (a.end ?? 9e9) - (b.end ?? 9e9)) })),
      legend: ranked('legend').filter((l) => l.name),
      from: min - Math.max(6, (max - min) * 0.015),
      to: max + Math.max(6, (max - min) * 0.03),
    };
  }, [results, queries, at, env, today]);

  const color = (name: string) => (name ? seriesColor(env.palette, legend.find((l) => l.name === name)?.rank ?? 0, env.tokens) : env.palette[0]!);
  const x = (day: number) => ((day - from) / (to - from)) * width;
  const ticks = width ? monthTicks(from, to, width, env.locale) : [];
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const small = width < 520;

  return (
    <div className="flex h-full flex-col" role="img" aria-label={visual.title ?? env.t('vt.timeline')} data-chart-ready={width > 0 ? 'true' : undefined}>
      {(visual.options.showLegend ?? true) && legend.length > 1 && (
        <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 px-3 pb-2 text-xs text-[var(--text-secondary)]">
          {legend.map(({ name }) => (
            <span key={name} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-[3px]" style={{ backgroundColor: color(name) }} />
              {name}
            </span>
          ))}
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={phone ? { flex: 'none', maxHeight: 640 } : undefined} onMouseLeave={() => setTip(null)}>
        <div ref={box} className="relative mx-3">
          <div className="sticky top-0 z-20 h-8 bg-[var(--surface)] text-[11px] text-[var(--text-muted)]" aria-hidden="true">
            {ticks.map((k) => (
              <span key={k.day} className="absolute bottom-1 pl-1 leading-3 whitespace-nowrap" style={{ left: x(k.day) }}>
                {k.year && <b className="block font-semibold text-[var(--text-primary)]">{k.year}</b>}
                {k.label}
              </span>
            ))}
          </div>
          <div className="relative">
            {ticks.map((k) => (
              <span key={k.day} aria-hidden="true" className="absolute inset-y-0 w-px bg-[var(--border)]" style={{ left: x(k.day) }} />
            ))}
            {today !== null && width > 0 && (
              <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-[var(--mark,#d7301f)]" style={{ left: x(today) }}>
                <span className="absolute -top-0.5 right-1 z-10 rounded-sm bg-[var(--surface)] px-1 text-[11px] font-semibold whitespace-nowrap text-[var(--mark,#d7301f)]">{env.t('timeline.today')}</span>
              </span>
            )}
            {groups.map((g) => (
              <section key={g.name} className="relative pb-3">
                {g.name && (
                  <h4 className="relative z-10 py-1.5 text-[13px] font-semibold text-[var(--text-primary)]">
                    <span className="bg-[var(--surface)] pr-2">
                      {g.name} <span className="font-normal text-[var(--text-muted)]">{env.t('timeline.count', { n: g.bars.length })}</span>
                    </span>
                  </h4>
                )}
                {g.bars.map((b) => {
                  const left = x(b.start);
                  const right = b.end === null ? width : x(b.end);
                  const w = Math.max(5, right - left);
                  const inside = b.label.length * 6.4 + 12 < w;
                  const before = !inside && right + b.label.length * 6.4 + 10 > width;
                  const dim = active && !active.has(selectionKey([b.value]));
                  const c = color(b.legend);
                  return (
                    <button
                      key={b.key}
                      type="button"
                      className="group/bar relative block w-full text-left outline-offset-0"
                      style={{ height: ROW, opacity: dim ? 0.28 : 1 }}
                      onClick={(e) => onPoint([{ field: queries.fields.details![0]!, value: b.value }], e.ctrlKey || e.metaKey)}
                      onMouseMove={(e) => {
                        const r = box.current!.getBoundingClientRect();
                        setTip({ bar: b, x: e.clientX - r.left, y: e.clientY - r.top });
                      }}
                      onFocus={() => setTip(null)}
                      aria-label={`${b.label}, ${dayText(b.start, env.locale)}, ${b.end === null ? env.t('timeline.open') : dayText(b.end, env.locale)}${b.legend ? `, ${b.legend}` : ''}`}
                    >
                      <span
                        className="absolute top-[3px] flex h-[18px] items-center overflow-visible rounded-[4px] text-[11.5px] group-hover/bar:brightness-110"
                        style={{ left, width: w, background: b.end === null ? `linear-gradient(90deg, ${c} 72%, transparent)` : c }}
                      >
                        {inside && <span className="truncate px-1.5 text-white">{b.label}</span>}
                      </span>
                      {!inside && (
                        <span
                          className={`absolute top-[3px] h-[18px] rounded-sm bg-[var(--surface)] px-1 text-[11.5px] leading-[18px] whitespace-nowrap text-[var(--text-primary)] ${small ? 'max-w-[46%] truncate' : ''}`}
                          style={before ? { right: width - left + 3 } : { left: left + w + 3 }}
                        >
                          {b.label}
                        </span>
                      )}
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
          {tip && (
            <div
              className="pointer-events-none absolute z-30 w-60 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs shadow-lg"
              style={{ left: Math.max(0, Math.min(tip.x + 14, width - 244)), top: tip.y + 18 }}
            >
              <p className="font-semibold text-[var(--text-primary)]">{tip.bar.label}</p>
              <p className="mt-0.5 text-[var(--text-secondary)]">
                {dayText(tip.bar.start, env.locale)} – {tip.bar.end === null ? env.t('timeline.open') : dayText(tip.bar.end, env.locale)}
              </p>
              {[...(tip.bar.legend ? [['', tip.bar.legend] as [string, string]] : []), ...tip.bar.tips].map(([k, v]) => (
                <p key={k + v} className="mt-0.5 text-[var(--text-secondary)]">
                  {k && <span className="text-[var(--text-muted)]">{k}: </span>}
                  {v}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
