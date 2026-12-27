import { useEffect, useMemo, useState } from 'react';
import type { Scalar } from '../model/filters';
import { selectionKey, type VisualBodyProps } from './common';
import { textWidth } from './fit';
import { isMarked, lineRows, namedStops, type Stop } from './linesData';
import { useMoreAside } from './useMoreAside';

const TOP = 64;
const BOTTOM = 52;
const NAME = 78;
const MIN_STEP = 17;
/** Nama titik ditulis miring sebesar ini (derajat). */
const TILT = 32;

/**
 * Peta jalur: setiap jalur menjadi satu garis lurus dengan titik-titik berurutan (stasiun, gerai di satu
 * rute, tahap proses). Batang ke atas dan ke bawah memuat dua ukuran yang seharusnya seimbang, mis. orang
 * masuk dan keluar, dan garis pendek menandai nilai yang wajar. Titik yang statusnya bukan status pertama
 * ditandai dan namanya selalu ditulis; nama titik lain muncul saat disentuh.
 */
export function LinesVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const { ref: box, className: aside, ...scroller } = useMoreAside();
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<{ stop: Stop; line: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [box]);

  // Semua jalur satu warna: namanya sudah tertulis, dan merah disisakan untuk yang perlu dilihat.
  const color = env.palette[0]!;
  const { lines, max, calm } = useMemo(() => lineRows(queries, results, env), [queries, results, env]);
  const [above, below, normal] = [queries.fields.values![0]!, queries.fields.y?.[0], queries.fields.target?.[0]];
  const longest = Math.max(1, ...lines.map((l) => l.stops.length));
  // Ruang di kanan selebar nama titik terakhir yang miring, dan di bawah setinggi nama yang terpanjang.
  const nameWidth = (s: Stop | undefined) => (s ? textWidth(s.short, 12.5, isMarked(s.status, calm) ? 600 : 400) : 0);
  const tail = Math.max(30, Math.min(150, Math.max(0, ...lines.map((l) => nameWidth(l.stops.at(-1)))) * Math.cos((TILT * Math.PI) / 180) + 8));
  const step = Math.max(MIN_STEP, Math.min(78, (width - 24 - tail) / longest));
  const inner = Math.max(width, step * longest + 24 + tail);
  const bar = Math.max(6, Math.min(20, step * 0.52));
  const up = (v: number | null) => (v === null || v <= 0 ? 0 : Math.max(2, (v / max) * TOP));
  const down = (v: number | null) => (v === null || v <= 0 ? 0 : Math.max(2, (v / max) * BOTTOM));
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const text = (f: typeof above, v: Scalar) => env.valueText(f, v);

  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.lines')} data-chart-ready={width > 0 ? 'true' : undefined}>
      <p className="flex shrink-0 flex-wrap gap-x-5 gap-y-1 px-3 pb-2 text-xs text-[var(--text-secondary)]">
        <span>
          <span aria-hidden="true">▲ </span>
          {env.fieldLabel(above)}
        </span>
        {below && (
          <span>
            <span aria-hidden="true">▼ </span>
            {env.fieldLabel(below)}
          </span>
        )}
        {normal && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-0.5 w-4 bg-[var(--text-primary)]" />
            {env.fieldLabel(normal)}
          </span>
        )}
        {queries.fields.legend && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--mark,#d7301f)]" />
            {env.t('lines.marked')}
          </span>
        )}
      </p>
      <div ref={box} {...scroller} className={`${aside} relative min-h-0 flex-1 overflow-auto`} style={phone ? { flex: 'none', maxHeight: 640 } : undefined} onMouseLeave={() => setTip(null)}>
        {lines.map((line) => {
          const names = namedStops(line.stops, calm, step);
          const under = Math.max(...[...names].map((i) => nameWidth(line.stops[i])), 0) * Math.sin((TILT * Math.PI) / 180) + 24;
          // Tinggi baris mengikuti batang tertingginya, sehingga jalur yang sepi tidak menyisakan ruang kosong.
          const UP = Math.max(14, ...line.stops.map((s) => Math.max(up(s.above), up(s.normal)))) + 6;
          const height = UP + 8 + Math.max(16, ...line.stops.map((s) => down(s.below)));
          return (
            <section key={line.name} className="relative" style={{ width: inner }}>
              <h4 className="sticky left-0 w-fit px-3 pt-2 pb-1 text-[15px] font-semibold text-[var(--text-primary)]">
                {line.name}
                <span className="ml-2 font-normal text-[var(--text-muted)]">{env.t('lines.count', { n: line.stops.length })}</span>
              </h4>
              <div className="relative" style={{ height: height + (names.size ? Math.min(NAME + 20, under) : 10) }}>
                <span aria-hidden="true" className="absolute h-[5px] rounded-full" style={{ left: 12 + step / 2, width: step * (line.stops.length - 1), top: UP + 1, backgroundColor: color }} />
                {line.stops.map((s, i) => {
                  const marked = isMarked(s.status, calm);
                  const dim = active && !active.has(selectionKey([s.value]));
                  const mid = 12 + step * (i + 0.5);
                  return (
                    <button
                      key={s.key}
                      type="button"
                      className="group/stop absolute top-0"
                      style={{ left: mid - step / 2, width: step, height, opacity: dim ? 0.25 : 1 }}
                      onClick={(e) => onPoint([{ field: queries.fields.details![0]!, value: s.value }], e.ctrlKey || e.metaKey)}
                      onMouseEnter={() => setTip({ stop: s, line: line.name, x: mid, y: 0 })}
                      onFocus={() => setTip({ stop: s, line: line.name, x: mid, y: 0 })}
                      onBlur={() => setTip(null)}
                      aria-label={`${s.label}, ${env.fieldLabel(above)} ${text(above, s.above)}${below ? `, ${env.fieldLabel(below)} ${text(below, s.below)}` : ''}${marked ? `, ${s.status}` : ''}`}
                    >
                      <span aria-hidden="true" className="absolute rounded-t-[3px] group-hover/stop:brightness-90" style={{ left: (step - bar) / 2, width: bar, height: up(s.above), bottom: height - UP, backgroundColor: color, opacity: marked ? 1 : 0.55 }} />
                      {below && <span aria-hidden="true" className="absolute rounded-b-[3px]" style={{ left: (step - bar) / 2, width: bar, height: down(s.below), top: UP + 7, backgroundColor: color, opacity: marked ? 0.75 : 0.32 }} />}
                      {normal && s.normal !== null && <span aria-hidden="true" className="absolute h-0.5 bg-[var(--text-primary)]" style={{ left: (step - bar) / 2 - 2, width: bar + 4, bottom: height - UP + up(s.normal) }} />}
                      <span
                        aria-hidden="true"
                        className="absolute rounded-full border-2 bg-[var(--surface)]"
                        style={{ left: step / 2 - (marked ? 8 : 5), top: UP + 3.5 - (marked ? 8 : 5), width: marked ? 16 : 10, height: marked ? 16 : 10, borderColor: marked ? 'var(--mark,#d7301f)' : color, borderWidth: marked ? 4 : 2 }}
                      />
                      {marked && below && !s.below && !!s.above && <span aria-hidden="true" className="absolute text-[13px] leading-none font-bold text-[var(--mark,#d7301f)]" style={{ left: step / 2 - 4, top: UP + 18 }}>0</span>}
                    </button>
                  );
                })}
                {line.stops.map((s, i) =>
                  names.has(i) ? (
                    <span
                      key={`n${s.key}`}
                      aria-hidden="true"
                      className={`pointer-events-none absolute origin-top-left text-[12.5px] whitespace-nowrap ${isMarked(s.status, calm) ? 'font-semibold text-[var(--mark,#d7301f)]' : 'text-[var(--text-secondary)]'}`}
                      style={{ left: 12 + step * (i + 0.5) - 2, top: height, rotate: `${TILT}deg` }}
                    >
                      {s.short}
                    </span>
                  ) : null,
                )}
                {tip && tip.line === line.name && (
                  <div
                    className="pointer-events-none absolute z-30 w-56 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs shadow-lg"
                    style={{ left: Math.max(4, Math.min(tip.x - 112, inner - 232)), top: height + 4 }}
                  >
                    <p className="font-semibold text-[var(--text-primary)]">{tip.stop.label}</p>
                    {(
                      [
                        [above, tip.stop.above],
                        [below, tip.stop.below],
                        [normal, tip.stop.normal],
                      ] as const
                    ).map(([f, v], k) =>
                      f ? (
                        <p key={k} className="mt-0.5 flex justify-between gap-3 text-[var(--text-secondary)]">
                          <span>{env.fieldLabel(f)}</span>
                          <span className="font-semibold tabular-nums text-[var(--text-primary)]">{text(f, v)}</span>
                        </p>
                      ) : null,
                    )}
                    {tip.stop.status && <p className="mt-1 text-[var(--text-secondary)]">{tip.stop.status}</p>}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
