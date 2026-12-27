import { useMemo } from 'react';
import { driversView, type Combo, type Driver } from './analysisData';
import { countText, Note, NotEnough, outcomeText, QUIET, timesText, TRACK, Verdict } from './analysisParts';
import { selectionKey, type VisualBodyProps } from './common';

/** Faktor yang membedakan: setiap kelompok dibanding semua yang lain, urut dari beda yang paling besar dan pasti. */
export function DriversVisual({ visual, queries, results, env, selectedKeys, selectedTargets, onPoint }: VisualBodyProps) {
  const view = useMemo(() => driversView(queries, results, env), [queries, results, env]);
  const { t } = env;
  if (!view || !view.tested) return <NotEnough>{t('visual.noData')}</NotEnough>;
  const { say } = outcomeText(env, queries);
  const share = view.kind === 'share';
  const factorName = (i: number) => env.fieldLabel(queries.mainKeys[i]!);
  const most = Math.max(view.all.rate, ...[...view.up, ...view.down].map((d) => d.rate), 1e-9);
  const top = view.up[0] ?? view.down[0];
  const chosen = (d: Driver) => !!selectedKeys?.has(selectionKey([d.value])) && selectedTargets?.[0]?.column === queries.mainKeys[d.factor]!.target?.column;
  const any = !!selectedKeys?.size;

  const list = (title: string, items: Driver[], strong: boolean) => (
    <section className="min-w-0">
      <h4 className="mb-1 text-[13px] font-semibold text-[var(--text-secondary)]">{title}</h4>
      {items.length === 0 && <p className="py-2 text-sm text-[var(--text-muted)]">{t('drv.nobody')}</p>}
      <ul>
        {items.map((d) => (
          <li key={`${d.factor}:${selectionKey([d.value])}`}>
            <button
              type="button"
              className="analysis-row grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-1.5 text-left"
              style={{ opacity: any && !chosen(d) ? 0.4 : 1 }}
              aria-pressed={chosen(d)}
              onClick={(e) => onPoint([{ field: queries.mainKeys[d.factor]!, value: d.value }], e.ctrlKey || e.metaKey)}
              data-testid="driver"
            >
              <span className="min-w-0 text-[14.5px] leading-snug">
                <span className="font-semibold text-[var(--text-primary)]">{d.label}</span> <span className="text-[13px] text-[var(--text-muted)]">{factorName(d.factor)}</span>
              </span>
              <span className="text-right text-[14.5px] font-bold tabular-nums">{say(d.rate)}</span>
              <span className="relative mt-1 block h-2.5 rounded-[3px]" style={{ background: TRACK }}>
                <span className="absolute inset-y-0 left-0 rounded-[3px]" style={{ width: `${(Math.max(0, d.rate) / most) * 100}%`, background: strong ? env.palette[0] : QUIET }} />
                <span className="absolute -top-1 -bottom-1 w-[2px] bg-[var(--text-primary)]" style={{ left: `${(Math.max(0, view.all.rate) / most) * 100}%` }} aria-hidden="true" />
              </span>
              <span className="text-right text-[12.5px] whitespace-nowrap text-[var(--text-secondary)] tabular-nums">{share && Number.isFinite(d.ratio) ? timesText(env, d.ratio) : t('an.items', { n: countText(env, d.n) })}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  const describe = (c: Combo) =>
    c.parts
      .map((p) => `${factorName(p.factor)}: ${p.is ?? t('drv.not', { values: (p.not ?? []).join(', ') })}`)
      .join('; ');
  const combos = view.combos.length > 3 ? [...view.combos.slice(0, 3), view.combos.at(-1)!] : view.combos;
  return (
    <div className="analysis @container" role="group" aria-label={visual.title ?? t('vt.drivers')} data-chart-ready="true">
      <Verdict>
        {top
          ? t(share ? 'drv.top.share' : 'drv.top.average', { factor: factorName(top.factor), value: top.label, rate: say(top.rate), rest: say(top.rest), ratio: timesText(env, top.ratio), all: say(view.all.rate) })
          : t('drv.none', { all: say(view.all.rate) })}
      </Verdict>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-1 gap-x-10 gap-y-4 pr-1 @[620px]:grid-cols-2">
          {list(t(share ? 'drv.up.share' : 'drv.up.average'), view.up, true)}
          {list(t(share ? 'drv.down.share' : 'drv.down.average'), view.down, false)}
        </div>
        {combos.length > 0 && (
          <section className="mt-4">
            <h4 className="mb-1 text-[13px] font-semibold text-[var(--text-secondary)]">{t('drv.combos')}</h4>
            <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {combos.map((c, i) => {
                const exact = c.parts.every((p) => p.is !== undefined);
                return (
                  <li key={describe(c)} className="flex items-baseline justify-between gap-4 py-1.5 text-[14px]" data-testid="combo" data-exact={exact}>
                    <span className="min-w-0 leading-snug">
                      {i === combos.length - 1 && combos.length > 2 ? <span className="text-[var(--text-muted)]">{t('drv.lowest')}. </span> : null}
                      {describe(c)}
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      {t('an.out', { x: say(c.rate), n: countText(env, c.n) })}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      <Note>{[t('drv.note', { tested: view.tested }), view.unsure ? t('drv.note.unsure', { n: view.unsure }) : '', view.small ? t('drv.note.small', { n: view.small }) : '', t('drv.note.cause')].filter(Boolean).join(' ')}</Note>
    </div>
  );
}
