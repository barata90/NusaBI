import { useMemo, useState } from 'react';
import { cohortView } from './analysisData';
import { countText, Note, NotEnough, percentText, Verdict } from './analysisParts';
import type { VisualBodyProps } from './common';
import { mixColors, readableInk } from './theme';

/** Kohor: siapa yang mulai pada bulan yang sama, dan berapa bagian yang masih terlihat sesudahnya. */
export function CohortVisual({ visual, queries, results, env }: VisualBodyProps) {
  const summed = queries.mainMeasures.length > 0;
  const most = visual.options.maxCategories ?? 13;
  const view = useMemo(() => cohortView(results, { summed, rows: most }), [results, summed, most]);
  const [at, setAt] = useState<[number, number] | null>(null);
  const { t } = env;
  if (!view) return <NotEnough>{t('visual.noData')}</NotEnough>;
  const month = (n: number) => new Intl.DateTimeFormat(env.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(Math.floor(n / 12), n % 12, 1));
  const later = view.rows.flatMap((r) => r.kept.slice(1));
  const [low, high] = [Math.min(...later, 1), Math.max(...later, 0)];
  // Warna mengikuti rentang yang benar-benar terjadi, sehingga beda 90% dan 70% tetap terlihat.
  const shade = (v: number) => mixColors(env.tokens.surface, env.palette[0]!, 0.1 + 0.8 * ((v - low) / (high - low || 1)));
  // Bulan terjauh yang sudah dilalui paling sedikit tiga kohor.
  const far = [12, 9, 6, 3, 2, 1].find((k) => view.rows.filter((r) => r.kept.length > k).length >= 3) ?? 0;
  const cell = at ? view.rows[at[0]] : undefined;
  const say = (r: (typeof view.rows)[number], k: number) => t(summed ? 'coh.cellStay' : 'coh.cell', { month: month(r.start), share: percentText(env, r.kept[k]!), n: countText(env, r.size), k });
  const verdict = cell && at && cell.kept[at[1]] !== undefined ? say(cell, at[1]) : far > 0 ? t(summed ? 'coh.headStay' : 'coh.head', { k: far, share: percentText(env, view.average[far]!) }) : t('an.items', { n: countText(env, view.entities) });
  return (
    <div className="analysis" role="group" aria-label={visual.title ?? t('vt.cohort')} data-chart-ready="true">
      <Verdict>{verdict}</Verdict>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="analysis-cohort">
          <thead>
            <tr>
              <th scope="col" rowSpan={2} className="text-left align-bottom">
                {t('coh.start')}
              </th>
              <th scope="col" rowSpan={2} className="text-right align-bottom">
                {t('coh.size')}
              </th>
              <th scope="colgroup" colSpan={Math.max(1, view.months - 1)} className="text-left">
                {t('coh.later')}
              </th>
            </tr>
            <tr>
              {Array.from({ length: view.months - 1 }, (_, k) => (
                <th key={k} scope="col" className="text-center">
                  {k + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((r, i) => (
              <tr key={r.start}>
                <th scope="row">{month(r.start)}</th>
                <td className="text-right tabular-nums">{countText(env, r.size)}</td>
                {Array.from({ length: view.months - 1 }, (_, k) => {
                  const v = r.kept[k + 1];
                  if (v === undefined) return <td key={k} aria-hidden="true" />;
                  const color = shade(v);
                  const on = at?.[0] === i && at[1] === k + 1;
                  return (
                    <td key={k} className="p-0">
                      <button type="button" className="analysis-cell" style={{ background: color, color: readableInk(color), outline: on ? '2.5px solid var(--text-primary)' : undefined }} onClick={() => setAt(on ? null : [i, k + 1])} aria-label={say(r, k + 1)} title={say(r, k + 1)}>
                        {percentText(env, v, 0)}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="font-semibold">
              <th scope="row">{t('coh.all')}</th>
              <td className="text-right tabular-nums">{countText(env, view.rows.reduce((s, r) => s + r.size, 0))}</td>
              {view.average.slice(1).map((v, k) => (
                <td key={k} className="text-center tabular-nums">
                  {percentText(env, v, 0)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <Note>{t('coh.note')}</Note>
    </div>
  );
}
