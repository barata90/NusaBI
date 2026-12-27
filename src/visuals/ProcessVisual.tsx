import { useEffect, useMemo, useRef, useState } from 'react';
import { selectionKey, type VisualBodyProps } from './common';
import { wordWidth } from './fit';
import { processPaths, type Path } from './processData';

const BAND = 26;

/**
 * Alur proses: langkah-langkah berjajar menurut urutan yang direncanakan, dan setiap jalur digambar setebal
 * jumlah baris yang melaluinya. Jalur yang melompati langkah melengkung di satu sisi, jalur yang mundur di
 * sisi lain. Jalur yang menyimpang selalu bertanda warna dan bertuliskan jumlahnya, setipis apa pun.
 */
export function ProcessVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const box = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [tip, setTip] = useState<{ path: Path; x: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setArea({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const { steps, paths, max, kinds } = useMemo(() => processPaths(queries, results, env), [queries, results, env]);
  const measure = queries.fields.values![0]!;
  const n = Math.max(1, steps.length);
  // Menurun di ponsel, dan di tablet bila nama langkahnya tidak muat berjajar.
  const tight = !!phone && Math.max(0, ...steps.map((s) => wordWidth(s.label, 13.5))) * 1.08 + 16 > Math.min(150, (area.w / n) * 0.66);
  const tall = area.w > 0 && (area.w < 640 || tight);
  // Sumbu utama (urutan langkah) dan sumbu silang: mendatar di layar lebar, menurun di ponsel.
  const main = tall ? Math.max(phone ? 0 : area.h, n * 92) : area.w;
  const cross = tall ? area.w : area.h;
  const pitch = main / n;
  const node = tall ? { main: 44, cross: Math.min(170, cross * 0.46) } : { main: Math.min(150, pitch * 0.66), cross: 58 };
  const mid = cross / 2;
  const at = (i: number) => pitch * (i + 0.5);
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const thick = (p: Path) => Math.max(p.marked ? 3.5 : 1.5, (p.amount / max) * BAND);
  const point = (m: number, c: number) => (tall ? `${c.toFixed(1)} ${m.toFixed(1)}` : `${m.toFixed(1)} ${c.toFixed(1)}`);
  const longest = Math.max(1, ...paths.map((p) => Math.abs(p.to - p.from)));

  const drawn = paths.map((p) => {
    const span = Math.abs(p.to - p.from);
    if (p.to - p.from === 1) {
      const [a, b] = [at(p.from) + node.main / 2, at(p.to) - node.main / 2];
      return { p, d: `M${point(a, mid)}L${point(b, mid)}`, label: { m: (a + b) / 2, c: mid - thick(p) / 2 - (tall ? 0 : 9) }, straight: true };
    }
    // Lompatan maju di sisi atas (kanan pada ponsel), langkah mundur di sisi bawah (kiri).
    const side = p.to > p.from ? (tall ? 1 : -1) : tall ? -1 : 1;
    const room = mid - node.cross / 2 - 16;
    const reach = node.cross / 2 + room * (0.42 + 0.58 * ((span - 1) / Math.max(1, longest - 1 || 1)));
    const shift = node.main * 0.24 * (p.to > p.from ? 1 : -1);
    const [a, b] = [at(p.from) + shift, at(p.to) - shift];
    const edge = mid + side * (node.cross / 2);
    const top = mid + side * (node.cross / 2 + (reach - node.cross / 2) * 1.32);
    return { p, d: `M${point(a, edge)}C${point(a, top)} ${point(b, top)} ${point(b, edge)}`, label: { m: (a + b) / 2, c: mid + side * reach }, straight: false };
  });
  const color = (p: Path) => (p.marked ? 'var(--mark,#d7301f)' : (env.palette[0] ?? '#086b47'));
  const dimmed = (p: Path) => !!active && !active.has(selectionKey([p.fromValue, p.toValue]));

  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.process')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <p className="flex shrink-0 flex-wrap gap-x-5 gap-y-1 px-3 pb-1 text-[13px] text-[var(--text-secondary)]">
        <span>{env.t('process.width', { measure: env.fieldLabel(measure) })}</span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-1 w-5 rounded-full bg-[var(--mark,#d7301f)]" />
          {kinds.join(', ') || env.t('process.back')}
        </span>
      </p>
      <div ref={box} className="relative mx-3 min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={phone ? { flex: 'none', height: tall ? n * 92 : 420 } : undefined} onMouseLeave={() => setTip(null)}>
        {area.w > 0 && (
          <svg width={tall ? cross : main} height={tall ? main : cross} className="block overflow-visible">
            <defs>
              {[false, true].map((marked) => (
                <marker key={String(marked)} id={`arrow-${visual.id}-${marked}`} viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="13" markerHeight="13" orient="auto">
                  <path d="M0 0L10 5L0 10z" fill={marked ? 'var(--mark,#d7301f)' : (env.palette[0] ?? '#086b47')} />
                </marker>
              ))}
            </defs>
            {drawn.map(({ p, d, label, straight }) => (
              <g
                key={p.key}
                role="button"
                tabIndex={0}
                aria-label={`${steps[p.from]!.label} → ${steps[p.to]!.label}: ${env.valueText(measure, p.amount)}${p.kind ? `, ${p.kind}` : ''}`}
                className="cursor-pointer outline-none [&:focus-visible_path]:opacity-100 [&:hover_path]:opacity-100"
                style={{ opacity: dimmed(p) ? 0.2 : 1 }}
                onClick={(e) => onPoint([{ field: queries.fields.start![0]!, value: p.fromValue }, { field: queries.fields.end![0]!, value: p.toValue }], e.ctrlKey || e.metaKey)}
                onKeyDown={(e) => e.key === 'Enter' && onPoint([{ field: queries.fields.start![0]!, value: p.fromValue }, { field: queries.fields.end![0]!, value: p.toValue }], false)}
                onMouseMove={(e) => {
                  const b = box.current!.getBoundingClientRect();
                  setTip({ path: p, x: e.clientX - b.left, y: e.clientY - b.top + box.current!.scrollTop });
                }}
              >
                <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(18, thick(p))} />
                <path d={d} fill="none" stroke={color(p)} strokeWidth={thick(p)} opacity={p.marked ? 0.95 : straight ? 0.6 : 0.42} strokeLinecap="butt" markerEnd={thick(p) < 9 ? `url(#arrow-${visual.id}-${p.marked})` : undefined} />
                {(!straight || !tall) && (
                  <text
                    x={tall ? label.c : label.m}
                    y={tall ? label.m : label.c}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={13}
                    fontWeight={p.marked ? 700 : 500}
                    fill={p.marked ? 'var(--mark,#d7301f)' : 'var(--text-secondary)'}
                    stroke="var(--surface)"
                    strokeWidth={5}
                    paintOrder="stroke"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {env.valueText(measure, p.amount)}
                  </text>
                )}
              </g>
            ))}
          </svg>
        )}
        {area.w > 0 &&
          steps.map((s, i) => (
            <div
              key={s.label}
              className="pointer-events-none absolute flex flex-col items-center justify-center rounded-md border-[1.5px] border-[var(--text-primary)] bg-[var(--surface)] px-1.5 text-center"
              style={tall ? { left: mid - node.cross / 2, top: at(i) - node.main / 2, width: node.cross, height: node.main } : { left: at(i) - node.main / 2, top: mid - node.cross / 2, width: node.main, height: node.cross }}
            >
              <b className="text-[13.5px] leading-[1.15] font-semibold text-[var(--text-primary)]">{s.label}</b>
              <span className="text-[12.5px] leading-tight tabular-nums text-[var(--text-secondary)]">{env.valueText(measure, s.amount)}</span>
            </div>
          ))}
        {tip && (
          <div className="pointer-events-none absolute z-30 w-64 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs shadow-lg" style={{ left: Math.max(0, Math.min(tip.x + 14, area.w - 260)), top: tip.y > cross / 2 && !tall ? tip.y - 96 : tip.y + 16 }}>
            <p className="font-semibold text-[var(--text-primary)]">
              {steps[tip.path.from]!.label} → {steps[tip.path.to]!.label}
            </p>
            {tip.path.kind && <p className="text-[var(--text-secondary)]">{tip.path.kind}</p>}
            {[measure, ...(queries.fields.tooltips ?? [])].map((f, i) => (
              <p key={i} className="mt-0.5 flex justify-between gap-3 text-[var(--text-secondary)]">
                <span>{env.fieldLabel(f)}</span>
                <span className="font-semibold tabular-nums text-[var(--text-primary)]">{env.valueText(f, (i ? tip.path.tips[i - 1] : tip.path.amount) ?? null)}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
