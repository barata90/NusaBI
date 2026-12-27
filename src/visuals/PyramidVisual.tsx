import { useMemo, useState } from 'react';
import { selectionKey, type VisualBodyProps } from './common';
import { textWidth } from './fit';
import { pyramidBands } from './peopleData';
import { SvgTip, useArea, type TipState } from './SvgTip';

/** Piramida: dua ukuran per kelompok umur atau masa kerja, satu ke kiri dan satu ke kanan, dengan skala yang sama. */
export function PyramidVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const [box, area] = useArea();
  const [tip, setTip] = useState<TipState | null>(null);
  const bands = useMemo(() => pyramidBands(queries, results, env), [queries, results, env]);
  const field = queries.mainKeys[0]!;
  const [left, right] = [queries.mainMeasures[0]!, queries.mainMeasures[1]!];
  // Tempat untuk nama di tengah dan angka di kedua ujung, menurut tulisan yang terpanjang.
  const mid = Math.max(area.w < 460 ? 60 : 104, 14 + Math.max(0, ...bands.map((b) => textWidth(b.label, 14))));
  const num = 10 + Math.max(0, ...bands.map((b) => Math.max(textWidth(env.valueText(left, b.left), 13), textWidth(env.valueText(right, b.right), 13))));
  const half = Math.max(20, (area.w - mid) / 2 - num);
  const max = Math.max(1, ...bands.map((b) => Math.max(b.left, b.right)));
  const head = 26;
  const rowH = phone ? 32 : Math.max(22, Math.min(40, (area.h - head) / Math.max(1, bands.length)));
  const bar = Math.min(22, rowH - 6);
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const cx = area.w / 2;
  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.pyramid')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <div ref={box} className="relative mx-3 min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={phone ? { flex: 'none', height: head + rowH * bands.length } : undefined} onMouseLeave={() => setTip(null)}>
        {area.w > 0 && (
          <svg width={area.w} height={head + rowH * bands.length} className="block">
            {[left, right].map((m, side) => (
              <g key={side}>
                <circle cx={side ? cx + mid / 2 + 6 : cx - mid / 2 - 6} cy={11} r={5} fill={env.palette[side]} />
                <text x={side ? cx + mid / 2 + 18 : cx - mid / 2 - 18} y={12} textAnchor={side ? 'start' : 'end'} dominantBaseline="middle" fontSize={14} fontWeight={600} fill="var(--text-primary)">
                  {env.fieldLabel(m)}
                </text>
              </g>
            ))}
            {bands.map((b, i) => {
              const y = head + i * rowH + (rowH - bar) / 2;
              const [wl, wr] = [(b.left / max) * half, (b.right / max) * half];
              return (
                <g
                  key={String(b.value)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${b.label}: ${env.fieldLabel(left)} ${env.valueText(left, b.left)}, ${env.fieldLabel(right)} ${env.valueText(right, b.right)}`}
                  className="cursor-pointer outline-none [&:focus-visible_text]:underline"
                  style={{ opacity: active && !active.has(selectionKey([b.value])) ? 0.3 : 1 }}
                  onClick={(e) => onPoint([{ field, value: b.value }], e.ctrlKey || e.metaKey)}
                  onKeyDown={(e) => e.key === 'Enter' && onPoint([{ field, value: b.value }], false)}
                  onMouseMove={(e) => {
                    const r = box.current!.getBoundingClientRect();
                    setTip({ x: e.clientX - r.left, y: e.clientY - r.top + box.current!.scrollTop, title: b.label, rows: [[env.fieldLabel(left), env.valueText(left, b.left)], [env.fieldLabel(right), env.valueText(right, b.right)]] });
                  }}
                >
                  <rect x={0} y={head + i * rowH} width={area.w} height={rowH} fill="transparent" />
                  <rect x={cx - mid / 2 - wl} y={y} width={wl} height={bar} rx={3} fill={env.palette[0]} />
                  <rect x={cx + mid / 2} y={y} width={wr} height={bar} rx={3} fill={env.palette[1]} />
                  <text x={cx} y={y + bar / 2} textAnchor="middle" dominantBaseline="middle" fontSize={14} fill="var(--text-primary)">
                    {b.label}
                  </text>
                  <text x={cx - mid / 2 - wl - 6} y={y + bar / 2} textAnchor="end" dominantBaseline="middle" fontSize={13} fill="var(--text-secondary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {env.valueText(left, b.left)}
                  </text>
                  <text x={cx + mid / 2 + wr + 6} y={y + bar / 2} dominantBaseline="middle" fontSize={13} fill="var(--text-secondary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {env.valueText(right, b.right)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        <SvgTip tip={tip} width={area.w} />
      </div>
    </div>
  );
}
