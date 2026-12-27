import { useMemo, useState, type MouseEvent } from 'react';
import { groupsView, type GroupPoint } from './analysisData';
import { describeGroup } from './analysisExplain';
import { Note, NotEnough, Verdict } from './analysisParts';
import { capital, countText, roundTicks, tickText } from './analysisText';
import { selectionKey, type VisualBodyProps } from './common';
import { textWidth } from './fit';
import { SvgTip, useArea, type TipState } from './SvgTip';
import { groupsVerdict } from './verdicts';

const R = 5;

/** Kelompok yang mirip: data dengan ukuran serupa dikumpulkan, lalu setiap kelompok disebut cirinya. */
export function GroupsVisual({ visual, queries, results, env, selectedKeys, onPoint, onSet, phone }: VisualBodyProps) {
  const [box, area] = useArea();
  const [tip, setTip] = useState<TipState | null>(null);
  const [near, setNear] = useState<GroupPoint | null>(null);
  const view = useMemo(() => groupsView(queries, results, env, visual.options), [queries, results, env, visual.options]);
  const { t } = env;
  const words = visual.options.words;
  if (!view) return <NotEnough>{t('grp.few')}</NotEnough>;
  const field = queries.mainKeys[0]!;
  const measures = queries.mainMeasures;
  const [ax, ay] = view.axes;
  // Nama ukuran tegak ditulis di atas bidangnya, sehingga tidak pernah menutupi titik yang paling tinggi.
  const m = { l: 0, r: 14, t: 30, b: 42 };
  const range = (j: number): [number, number] => {
    const v = view.points.map((p) => p.raw[j]!);
    const [a, b] = [v.reduce((x, y) => Math.min(x, y), Infinity), v.reduce((x, y) => Math.max(x, y), -Infinity)];
    const pad = (b - a || 1) * 0.05;
    return [a >= 0 ? Math.max(0, a - pad) : a - pad, b + pad];
  };
  const [x0, x1] = range(ax);
  const [y0, y1] = range(ay);
  const h = Math.max(40, area.h - m.t - m.b);
  const yt = roundTicks(y0, y1, Math.max(2, Math.min(7, Math.floor(h / 55))));
  const writeY = tickText(env, measures[ay]!, yt);
  m.l = 14 + Math.max(24, ...yt.map((v) => textWidth(writeY(v), 12)));
  const w = Math.max(40, area.w - m.l - m.r);
  const x = (v: number) => m.l + ((v - x0) / (x1 - x0)) * w;
  const y = (v: number) => m.t + h - ((v - y0) / (y1 - y0)) * h;
  const dot = (p: GroupPoint) => {
    const [cx, cy] = [x(p.raw[ax]!), y(p.raw[ay]!)];
    return `M${(cx - R).toFixed(1)} ${cy.toFixed(1)}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0`;
  };
  const chosen = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const isChosen = (p: GroupPoint) => !chosen || chosen.has(selectionKey([p.value]));
  const find = (e: MouseEvent): GroupPoint | null => {
    const r = box.current!.getBoundingClientRect();
    const [px, py] = [e.clientX - r.left, e.clientY - r.top];
    let best: GroupPoint | null = null;
    let d = 18 ** 2;
    for (const p of view.points) {
      const q = (x(p.raw[ax]!) - px) ** 2 + (y(p.raw[ay]!) - py) ** 2;
      if (q < d) [best, d] = [p, q];
    }
    return best;
  };
  const xt = roundTicks(x0, x1, Math.max(2, Math.floor(w / 90)));
  const names = area.w > 0 && view.points.length <= 40 ? placeNames(view.points.map((p) => ({ x: x(p.raw[ax]!), y: y(p.raw[ay]!), text: p.label })), m.l, m.l + w, m.t, m.t + h) : [];
  return (
    <div className="analysis @container" role="group" aria-label={visual.title ?? t('vt.groups')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <Verdict>{groupsVerdict(view, env, words)}</Verdict>
      {/* Di tempat yang sempit daftarnya di bawah gambarnya, dan keduanya digulir bersama; di tempat yang lebar berdampingan. */}
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[270px_max-content] gap-x-6 gap-y-3 overflow-y-auto @[680px]:grid-cols-[minmax(0,1fr)_minmax(250px,34%)] @[680px]:grid-rows-1 @[680px]:overflow-visible">
        <div ref={box} className={`relative min-h-[270px] overflow-hidden ${phone ? 'max-h-[440px]' : ''}`} onMouseLeave={() => (setTip(null), setNear(null))}>
          {area.w > 0 && (
            <svg
              width={area.w}
              height={area.h}
              className={`block ${near ? 'cursor-pointer' : ''}`}
              onMouseMove={(e) => {
                const p = find(e);
                setNear(p);
                const r = box.current!.getBoundingClientRect();
                setTip(p ? { x: e.clientX - r.left, y: e.clientY - r.top, title: p.label, rows: [...measures.map((f, j): [string, string] => [env.fieldLabel(f), env.valueText(f, p.raw[j]!)]), ['', t('grp.name', { n: p.of + 1 })]] } : null);
              }}
              onClick={(e) => {
                const p = find(e);
                if (p) onPoint([{ field, value: p.value }], e.ctrlKey || e.metaKey);
              }}
            >
              {xt.map((v) => (
                <g key={v}>
                  <line x1={x(v)} x2={x(v)} y1={m.t} y2={m.t + h} stroke="var(--border)" />
                  <text x={x(v)} y={m.t + h + 16} textAnchor="middle" fontSize={12} fill="var(--text-muted)">
                    {tickText(env, measures[ax]!, xt)(v)}
                  </text>
                </g>
              ))}
              {yt.map((v) => (
                <g key={v}>
                  <line x1={m.l} x2={m.l + w} y1={y(v)} y2={y(v)} stroke="var(--border)" />
                  <text x={m.l - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize={12} fill="var(--text-muted)">
                    {writeY(v)}
                  </text>
                </g>
              ))}
              <text x={m.l + w} y={m.t + h + 35} textAnchor="end" fontSize={13} fontWeight={600} fill="var(--text-secondary)">
                {env.fieldLabel(measures[ax]!)}
              </text>
              <text x={0} y={14} fontSize={13} fontWeight={600} fill="var(--text-secondary)">
                {env.fieldLabel(measures[ay]!)}
              </text>
              {Array.from({ length: view.k }, (_, g) => {
                const own = view.points.filter((p) => p.of === g);
                const color = env.palette[g % env.palette.length]!;
                return (
                  <g key={g}>
                    {chosen && <path d={own.filter((p) => !isChosen(p)).map(dot).join('')} fill={color} fillOpacity={0.13} />}
                    <path d={own.filter(isChosen).map(dot).join('')} fill={color} fillOpacity={own.length > 600 ? 0.35 : 0.62} stroke="var(--surface)" strokeWidth={0.75} />
                  </g>
                );
              })}
              {names.map((n, i) =>
                n ? (
                  <text key={i} x={n.x} y={n.y} textAnchor={n.anchor} dominantBaseline="middle" fontSize={12.5} fill="var(--text-secondary)" opacity={isChosen(view.points[i]!) ? 1 : 0.35} pointerEvents="none">
                    {view.points[i]!.label}
                  </text>
                ) : null,
              )}
              {near && <circle cx={x(near.raw[ax]!)} cy={y(near.raw[ay]!)} r={R + 3} fill="none" stroke="var(--text-primary)" strokeWidth={2} pointerEvents="none" />}
            </svg>
          )}
          <SvgTip tip={tip} width={area.w} />
        </div>
        <ul className="@[680px]:min-h-0 @[680px]:overflow-y-auto" data-testid="groups">
          {view.sizes.map((size, g) => {
            const members = view.points.filter((p) => p.of === g).map((p) => p.value);
            const active = !!chosen && members.length === chosen.size && members.every((v) => chosen.has(selectionKey([v])));
            return (
              <li key={g} className="border-b border-[var(--border)] last:border-0">
                <button type="button" className="analysis-row block w-full py-2 text-left" aria-pressed={active} onClick={() => onSet?.(field, active ? [] : members)}>
                  <span className="flex items-baseline gap-2">
                    <span className="mt-0.5 inline-block h-3 w-3 shrink-0 self-center rounded-full" style={{ background: env.palette[g % env.palette.length] }} aria-hidden="true" />
                    <span className="flex-1 text-[14.5px] font-bold">{t('grp.name', { n: g + 1 })}</span>
                    <span className="text-[13px] text-[var(--text-secondary)] tabular-nums">{words?.one && words.many ? `${countText(env, size)} ${size === 1 ? words.one : words.many}` : t('an.items', { n: countText(env, size) })}</span>
                  </span>
                  <span className="mt-0.5 block pl-5 text-[13.5px] leading-snug font-semibold text-[var(--text-primary)]">{capital(describeGroup(env, queries, view.centers[g]!))}</span>
                  {view.points.length <= 200 && (
                    <span className="mt-0.5 block pl-5 text-[13px] leading-snug text-[var(--text-secondary)]">
                      {view.points
                        .filter((p) => p.of === g)
                        .slice(0, 12)
                        .map((p) => p.label)
                        .join(', ')}
                      {size > 12 ? `, ${t('brk.more', { n: size - 12 })}` : ''}
                    </span>
                  )}
                  <span className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 pl-5 text-[12.5px] text-[var(--text-secondary)]">
                    {measures.map((f, j) => (
                      <span key={j} className="contents">
                        <span className="truncate">{env.fieldLabel(f)}</span>
                        <span className="text-right font-semibold tabular-nums">{env.valueText(f, view.means[g]![j]!)}</span>
                      </span>
                    ))}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <Note>{[t('grp.method'), view.missing.length ? t('grp.missing', { names: `${view.missing.slice(0, 8).join(', ')}${view.missing.length > 8 ? `, ${t('brk.more', { n: view.missing.length - 8 })}` : ''}` }) : ''].filter(Boolean).join(' ')}</Note>
    </div>
  );
}

/** Nama di samping titik: kanan, kiri, atas, atau bawah; nama yang tidak mendapat tempat tidak ditulis (tetap ada di keterangan). */
function placeNames(points: Array<{ x: number; y: number; text: string }>, left: number, right: number, top: number, bottom: number) {
  const taken: Array<[number, number, number, number]> = points.map((p) => [p.x - R - 1, p.y - R - 1, p.x + R + 1, p.y + R + 1]);
  return points.map((p, i) => {
    const w = textWidth(p.text, 12.5) + 3;
    const spots = [
      { x: p.x + R + 4, y: p.y, anchor: 'start' as const, box: [p.x + R + 3, p.y - 7, p.x + R + 4 + w, p.y + 7] },
      { x: p.x - R - 4, y: p.y, anchor: 'end' as const, box: [p.x - R - 4 - w, p.y - 7, p.x - R - 3, p.y + 7] },
      { x: p.x, y: p.y - R - 9, anchor: 'middle' as const, box: [p.x - w / 2, p.y - R - 16, p.x + w / 2, p.y - R - 2] },
      { x: p.x, y: p.y + R + 10, anchor: 'middle' as const, box: [p.x - w / 2, p.y + R + 3, p.x + w / 2, p.y + R + 17] },
    ];
    const free = spots.find(({ box: [a, b, c, d] }) => a! > left + 4 && c! < right && b! > top && d! < bottom && taken.every(([e, f, g, h], j) => j === i || c! < e || a! > g || d! < f || b! > h));
    if (!free) return null;
    taken.push(free.box as [number, number, number, number]);
    return free;
  });
}
