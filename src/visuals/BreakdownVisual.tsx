import { useMemo, useState } from 'react';
import type { BreakdownStep } from '../report/types';
import { breakdownColumns } from './analysisData';
import { Note, NotEnough, percentText, QUIET, TRACK, Verdict } from './analysisParts';
import { selectionKey, type VisualBodyProps } from './common';
import { useArea } from './SvgTip';

const HEAD = 46;
const ITEM = 44;
const FEW = 8;

/** Uraian bertahap: satu jumlah diuraikan menurut faktor pilihan pembaca, atau menurut faktor yang dipilih dari data. */
export function BreakdownVisual({ visual, queries, results, env, onPoint, path, onPath }: VisualBodyProps & { path: BreakdownStep[]; onPath(steps: BreakdownStep[]): void }) {
  const [box, area] = useArea();
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const { all, columns } = useMemo(() => breakdownColumns(queries, results, env), [queries, results, env]);
  const { t } = env;
  const measure = queries.mainMeasures[0]!;
  if (all === null || columns.length === 0) return <NotEnough>{t('visual.noData')}</NotEnough>;
  const say = (v: number | null) => (v === null ? '' : env.valueText(measure, v));
  const factorName = (i: number) => env.fieldLabel(queries.mainKeys[i]!);
  const ratio = measure.format?.kind === 'percent' || measure.agg === 'avg';
  const colW = Math.max(188, Math.min(270, (area.w - 130) / Math.max(2, columns.length + 0.15) - 44));
  const gap = 44;
  const rootW = 112;
  const left = (c: number) => rootW + gap + c * (colW + gap);
  const shown = (c: number) => {
    const { items, picked } = columns[c]!;
    if (open[c] || items.length <= FEW) return items;
    const few = items.slice(0, FEW);
    const extra = picked !== undefined ? items.find((i) => selectionKey([i.value]) === selectionKey([picked]) && !few.includes(i)) : undefined;
    return extra ? [...few.slice(0, FEW - 1), extra] : few;
  };
  const tallest = Math.max(...columns.map((_, c) => shown(c).length + (columns[c]!.items.length > FEW ? 1 : 0)));
  const height = HEAD + tallest * ITEM + 8;
  const width = left(columns.length) - gap + 4;
  const middle = (i: number) => HEAD + i * ITEM + ITEM / 2;

  // Kalimat: di mana bagian terbesar dari langkah terakhir berada.
  const deep = columns.filter((c) => c.picked !== undefined);
  const last = columns.at(-1)!;
  const place = [...deep.map((c) => ({ c, item: c.items.find((i) => selectionKey([i.value]) === selectionKey([c.picked!])) })), ...(last.picked === undefined ? [{ c: last, item: last.items[0] }] : [])].filter((p) => p.item);
  const end = place.at(-1)?.item?.amount ?? null;
  const where = place.map((p) => p.item!.label).join(', ');
  const verdict = end === null ? t('brk.start') : ratio ? `${where}: ${say(end)}.` : t('brk.head', { share: percentText(env, all ? end / all : 0), all: say(all), path: where, value: say(end) });

  const choose = (c: number, value: string | number | boolean | null) => {
    const before = columns.slice(0, c).map((x, i): BreakdownStep => ({ by: x.factor, value: path[i]?.value ?? x.picked ?? null }));
    const same = columns[c]!.picked !== undefined && selectionKey([columns[c]!.picked!]) === selectionKey([value]);
    const step: BreakdownStep = { by: columns[c]!.factor, ...(same ? {} : { value }) };
    const used = new Set([...before.map((b) => b.by), step.by]);
    const free = queries.mainKeys.length - used.size;
    onPath([...before, step, ...(!same && free > 0 ? [{ by: 'max' as const }] : [])]);
    const keys = [...before.map((b) => ({ field: queries.mainKeys[b.by as number]!, value: b.value! })), { field: queries.mainKeys[columns[c]!.factor]!, value }];
    onPoint(same ? keys.slice(0, -1).concat(keys.at(-1)!) : keys, false);
  };
  const change = (c: number, by: BreakdownStep['by']) => onPath([...columns.slice(0, c).map((x): BreakdownStep => ({ by: x.factor, value: x.picked! })), { by }]);

  return (
    <div className="analysis" role="group" aria-label={visual.title ?? t('vt.breakdown')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <Verdict>{verdict}</Verdict>
      <div ref={box} className="relative min-h-0 flex-1 overflow-auto">
        {area.w > 0 && (
          <div className="relative" style={{ width, height }}>
            <svg width={width} height={height} className="absolute inset-0" aria-hidden="true">
              {columns.map((_, c) => {
                const items = shown(c);
                const parent = c === 0 ? { x: rootW, y: middle(0) } : { x: left(c - 1) + colW, y: middle(Math.max(0, shown(c - 1).findIndex((i) => selectionKey([i.value]) === selectionKey([columns[c - 1]!.picked ?? null])))) };
                return items.map((i, k) => {
                  const picked = columns[c]!.picked !== undefined && selectionKey([i.value]) === selectionKey([columns[c]!.picked!]);
                  const [x1, y1, x2, y2] = [parent.x + 4, parent.y, left(c) - 6, middle(k)];
                  return <path key={selectionKey([i.value])} d={`M${x1} ${y1}C${x1 + gap * 0.55} ${y1} ${x2 - gap * 0.55} ${y2} ${x2} ${y2}`} fill="none" stroke={picked ? env.palette[0] : 'var(--border-strong)'} strokeWidth={picked ? 2.5 : 1} />;
                });
              })}
            </svg>
            <div className="absolute" style={{ left: 0, top: middle(0) - 24, width: rootW }}>
              <p className="text-[13px] text-[var(--text-secondary)]">{t('brk.all')}</p>
              <p className="text-[19px] leading-tight font-bold tabular-nums">{say(all)}</p>
              {deep.length > 0 && (
                <button type="button" className="mt-1 text-[13px] font-semibold text-[var(--accent-text)] underline underline-offset-2" onClick={() => onPath([{ by: columns[0]!.factor }])}>
                  {t('brk.reset')}
                </button>
              )}
            </div>
            {columns.map((column, c) => {
              const items = shown(c);
              const biggest = Math.max(...column.items.map((i) => Math.abs(i.amount ?? 0)), 1e-9);
              const whole = c === 0 ? all : (columns[c - 1]!.items.find((i) => selectionKey([i.value]) === selectionKey([columns[c - 1]!.picked ?? null]))?.amount ?? null);
              const usedBefore = new Set(columns.slice(0, c).map((x) => x.factor));
              return (
                <div key={c} className="absolute top-0" style={{ left: left(c), width: colW }}>
                  <label className="flex h-[38px] flex-col justify-end">
                    <span className="sr-only">{t('brk.by')}</span>
                    <select className="analysis-select" value={column.auto ? (path[c]?.by === 'min' ? 'min' : 'max') : String(column.factor)} onChange={(e) => change(c, e.target.value === 'max' || e.target.value === 'min' ? e.target.value : Number(e.target.value))}>
                      {queries.mainKeys.map((_, i) => (usedBefore.has(i) ? null : <option key={i} value={i}>{factorName(i)}</option>))}
                      <option value="max">{column.auto && path[c]?.by !== 'min' ? `${factorName(column.factor)} (${t('brk.auto')})` : t('brk.max')}</option>
                      <option value="min">{column.auto && path[c]?.by === 'min' ? `${factorName(column.factor)} (${t('brk.auto')})` : t('brk.min')}</option>
                    </select>
                  </label>
                  <ul style={{ marginTop: HEAD - 38 }}>
                    {items.map((i) => {
                      const picked = column.picked !== undefined && selectionKey([i.value]) === selectionKey([column.picked]);
                      return (
                        <li key={selectionKey([i.value])} style={{ height: ITEM }}>
                          <button type="button" className="analysis-row block w-full pt-1 text-left" aria-pressed={picked} onClick={() => choose(c, i.value)} data-testid="breakdown-item">
                            <span className="flex items-baseline justify-between gap-2 text-[14px]">
                              <span className={`truncate ${picked ? 'font-bold' : ''}`} title={i.label}>
                                {i.label}
                              </span>
                              <span className="font-semibold tabular-nums">{say(i.amount)}</span>
                            </span>
                            <span className="mt-0.5 flex items-center gap-2">
                              <span className="relative block h-2 flex-1 rounded-[3px]" style={{ background: TRACK }}>
                                <span className="absolute inset-y-0 left-0 rounded-[3px]" style={{ width: `${(Math.abs(i.amount ?? 0) / biggest) * 100}%`, background: picked || column.picked === undefined ? env.palette[0] : QUIET }} />
                              </span>
                              {!ratio && whole ? <span className="w-11 text-right text-[12px] text-[var(--text-muted)] tabular-nums">{percentText(env, (i.amount ?? 0) / whole, 0)}</span> : null}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {column.items.length > FEW && !open[c] && (
                    <button type="button" className="text-[13px] font-semibold text-[var(--accent-text)] underline underline-offset-2" onClick={() => setOpen({ ...open, [c]: true })}>
                      {t('brk.more', { n: column.items.length - FEW })}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <Note>{t('brk.start')}</Note>
    </div>
  );
}
