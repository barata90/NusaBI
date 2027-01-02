import { useMemo } from 'react';
import type { Scalar } from '../model/filters';
import { buildInsightView, type InsightCard } from '../insights/cards';
import { cardText, noteText, periodLabel, type CardTone, type InsightTextEnv } from '../insights/text';
import { Icon, type IconName } from '../ui/common/Icon';
import type { VisualBodyProps } from './common';
import { Notes } from './VisualNotes';

interface Props extends VisualBodyProps {
  /** Memilih periode yang dijelaskan (tombol "Jelaskan"); null = kembali ke periode terakhir. */
  onFocus(keys: Scalar[] | null): void;
}

const TONE_ICON: Record<CardTone, IconName> = {
  up: 'arrowUp',
  down: 'arrowDown',
  high: 'triangleUp',
  low: 'triangleDown',
  neutral: 'minus',
};

/** Kunci periode tujuan yang dapat dijelaskan dari kartu (anomali dan perubahan besar yang punya periode sebelumnya). */
function explainTarget(card: InsightCard): Scalar[] | null {
  if (card.kind === 'anomaly') return card.point.index > 1 ? card.point.keys : null;
  if (card.kind === 'change') return card.point.keys;
  return null;
}

/**
 * Visual "Insight otomatis" (Sub-fase 3A): kartu periode terakhir, penyumbang perubahan, anomali,
 * perubahan besar, dan pencilan dimensi. Setiap kartu menyebut angka, metode, dan ambang; angka
 * berasal dari engine dan statistik DuckDB (`src/insights`).
 */
export function InsightVisual({ queries, results, env, onFocus, reading }: Props) {
  const info = queries.insight!;
  const view = useMemo(() => buildInsightView(info, results), [info, results]);
  const t = env.t;
  const textEnv = useMemo((): InsightTextEnv => {
    const timeKey = info.time?.keys[0];
    return {
      t,
      locale: env.locale,
      value: (v) => env.valueText(info.measure, v),
      points: info.measure.format?.kind === 'percent',
      period: (keys) => (info.time ? periodLabel(keys, info.time, env.locale, t, (v) => env.keyText(timeKey!, v)) : ''),
      dimName: (i) => env.fieldLabel(info.dims[i]!),
      dimValue: (i, v) => env.keyText(info.dims[i]!, v),
    };
  }, [info, env, t]);
  const summary = { seriesN: view.series?.points.length ?? 0, residual: view.series?.residual ?? null, change: view.series?.change ?? null };
  // Saran untuk penyusun (isi sumur Dimensi) tidak berguna bagi yang sedang membaca.
  const notes = view.notes.filter((n) => !reading || (n.kind !== 'noDims' && n.kind !== 'fewCategories')).map((n) => noteText(n, textEnv));

  if (view.empty) {
    return (
      <div className="flex h-full flex-col">
        <p className="flex min-h-0 flex-1 items-center justify-center p-3 text-center text-sm text-[var(--text-muted)]">{t('insight.empty')}</p>
        <Notes items={notes} />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col" data-testid="insight-visual">
      <ul className="min-h-0 flex-1 space-y-2 overflow-auto px-2 pb-2" aria-label={t('insight.cards')} data-testid="insight-list">
        {view.cards.map((card, i) => {
          const text = cardText(card, info, summary, textEnv);
          const target = info.dims.length ? explainTarget(card) : null;
          const targetFrom = card.kind === 'change' ? card.from : card.kind === 'anomaly' && view.series ? view.series.points[card.point.index - 2] : undefined;
          const flagged = text.tone === 'high' || text.tone === 'low';
          return (
            <li
              key={`${card.kind}-${i}`}
              className="rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2 text-sm"
              data-testid="insight-card"
              data-kind={card.kind}
            >
              <div className="flex items-start gap-1.5">
                <Icon
                  name={TONE_ICON[text.tone]}
                  size={16}
                  className="mt-0.5 shrink-0"
                  style={{ color: flagged ? env.tokens.critical : env.tokens.textSecondary }}
                  aria-label={t(`insight.tone.${text.tone}`)}
                  role="img"
                />
                <h4 className="min-w-0 flex-1 font-semibold text-[var(--text-primary)]">{text.title}</h4>
                {target && targetFrom && (
                  <button
                    type="button"
                    className="btn h-6 shrink-0 px-2 text-xs"
                    onClick={() => onFocus(target)}
                    aria-label={t('insight.explainLabel', { from: textEnv.period(targetFrom.keys), to: textEnv.period(target) })}
                    data-testid="insight-explain"
                  >
                    {t('insight.explain')}
                  </button>
                )}
              </div>
              <div className="mt-1 space-y-0.5 text-[var(--text-secondary)]">
                {text.lines.map((line, j) => (
                  <p key={j} className="tabular-nums">
                    {line}
                  </p>
                ))}
              </div>
              {card.kind === 'drivers' && card.pair.focused && (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                  {t('insight.drivers.focused')}
                  <button type="button" className="btn h-6 px-2 text-xs" onClick={() => onFocus(null)} data-testid="insight-reset">
                    {t('insight.drivers.reset')}
                  </button>
                </p>
              )}
              <p className="mt-1 text-xs text-[var(--text-muted)]" data-testid="insight-method">
                {t('insight.methodLabel')}: {text.method}
              </p>
            </li>
          );
        })}
      </ul>
      <Notes items={notes} />
    </div>
  );
}
