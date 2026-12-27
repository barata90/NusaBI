import { useMemo, useState } from 'react';
import { selectionKey, type VisualBodyProps } from './common';
import { textWidth, wrapText } from './fit';
import { flowLayout, flowNames } from './peopleData';
import { SvgTip, useArea, type TipState } from './SvgTip';

/** Perpindahan: unit asal di kiri, unit tujuan di kanan, dan pita setebal jumlah orang yang pindah. */
export function FlowVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const [box, area] = useArea();
  const [tip, setTip] = useState<TipState | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const measure = queries.mainMeasures[0]!;
  const [from, to] = [queries.mainKeys[0]!, queries.mainKeys[1]!];
  // Di ponsel setiap nama mendapat dua baris, dan tinggi gambarnya mengikuti banyaknya nama.
  const height = phone ? Math.max(240, flowNames(results) * 46) : Math.max(160, area.h - 6);
  const { left, right, links, rest } = useMemo(() => flowLayout(queries, results, env, height, 14, phone ? 34 : 22), [queries, results, env, height, phone]);
  const side = area.w < 560 ? area.w * 0.36 : Math.min(270, area.w * 0.32);
  const [x0, x1] = [side, area.w - side];
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const pathOf = (l: (typeof links)[number]) => `M${x0} ${l.y0}C${(x0 + x1) / 2} ${l.y0} ${(x0 + x1) / 2} ${l.y1} ${x1} ${l.y1}`;
  const color = env.palette[2] ?? env.palette[0]!;
  // Nama lebih dulu: angkanya hanya ditulis di bawah nama yang sudah utuh, atau bila tempatnya cukup untuk keduanya.
  const size = phone ? 13 : 13.5;
  const linesOf = (n: (typeof left)[number]) => (n.h > 62 ? 3 : n.h > 48 ? 2 : n.h >= 32 && (n.h <= 34.5 || textWidth(n.label, size, 600) > side - 14) ? 2 : 1);
  const label = (n: (typeof left)[number], end: boolean) => (
    <div key={`${end}${n.label}`} className={`absolute flex flex-col justify-center overflow-hidden leading-tight ${phone ? 'text-[13px]' : 'text-[13.5px]'}`} style={{ top: n.y, height: n.h, width: side - 12, [end ? 'right' : 'left']: 0, textAlign: end ? 'left' : 'right' }}>
      {wrapText(n.label, side - 14, size, linesOf(n), 600).map((line) => (
        <span key={line} className="font-semibold whitespace-nowrap text-[var(--text-primary)]">
          {line}
        </span>
      ))}
      {n.h > 34.5 && n.h >= 17 * (Math.min(linesOf(n), wrapText(n.label, side - 14, size, linesOf(n), 600).length) + 1) - 3 && <span className="tabular-nums text-[var(--text-secondary)]">{env.valueText(measure, n.amount)}</span>}
    </div>
  );
  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.flow')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <div ref={box} className="relative mx-3 min-h-0 flex-1 overflow-hidden" style={phone ? { flex: 'none', height } : undefined} onMouseLeave={() => setTip(null)}>
        {area.w > 0 && (
          <svg width={area.w} height={height} className="absolute inset-0 block">
            {links.map((l) => {
              const dim = active ? !active.has(selectionKey([left[l.from]!.value, right[l.to]!.value])) : over !== null && over !== l.key;
              return <path key={l.key} d={pathOf(l)} fill="none" stroke={color} strokeWidth={l.h} opacity={dim ? 0.16 : 0.62} pointerEvents="none" />;
            })}
            {/* Pita yang tipis tetap mudah diklik: bidang kliknya selebar 14 piksel, dan yang tipis berada di atas yang tebal. */}
            {[...links]
              .sort((l, m) => m.h - l.h)
              .map((l) => {
                const [a, b] = [left[l.from]!, right[l.to]!];
                const text = env.valueText(measure, l.amount);
                const keys = [{ field: from, value: a.value }, { field: to, value: b.value }];
                return (
                  <path
                    key={l.key}
                    d={pathOf(l)}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={Math.max(l.h, 14)}
                    pointerEvents="stroke"
                    role="button"
                    tabIndex={0}
                    aria-label={`${a.label}, ${b.label}: ${text}`}
                    className="cursor-pointer outline-none"
                    onClick={(e) => onPoint(keys, e.ctrlKey || e.metaKey)}
                    onKeyDown={(e) => e.key === 'Enter' && onPoint(keys, false)}
                    onFocus={() => setOver(l.key)}
                    onBlur={() => setOver(null)}
                    onMouseMove={(e) => {
                      const r = box.current!.getBoundingClientRect();
                      setOver(l.key);
                      setTip({ x: e.clientX - r.left, y: Math.min(e.clientY - r.top, area.h - 110), title: `${env.t('flow.from')} ${a.label}`, rows: [[`${env.t('flow.to')} ${b.label}`, text]] });
                    }}
                    onMouseLeave={() => {
                      setOver(null);
                      setTip(null);
                    }}
                  />
                );
              })}
            {left.map((n) => <rect key={n.label} x={x0 - 5} y={n.y} width={5} height={n.h} rx={2} fill="var(--text-primary)" />)}
            {right.map((n) => <rect key={n.label} x={x1} y={n.y} width={5} height={n.h} rx={2} fill="var(--text-primary)" />)}
          </svg>
        )}
        {area.w > 0 && left.map((n) => label(n, false))}
        {area.w > 0 && right.map((n) => label(n, true))}
        <SvgTip tip={tip} width={area.w} />
      </div>
      {rest.n > 0 && <p className="shrink-0 px-3 pt-1 pb-1 text-[13px] text-[var(--text-muted)]">{env.t('flow.rest', { n: new Intl.NumberFormat(env.locale).format(rest.n), amount: [env.valueText(measure, rest.amount), visual.options.words?.many].filter(Boolean).join(' ') })}</p>}
    </div>
  );
}
