import { useMemo } from 'react';
import { catalogItems } from '../../govern/catalog';
import { useQualityResults } from '../../govern/useQuality';
import { foundText, ruleText, ruleWhere, stateOf, summaryText } from '../../govern/words';
import { useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { formatNumber } from '../../visuals/format';
import { Dialog } from '../common/Dialog';
import { StateMark } from '../govern/QualityTab';

/** Tentang datanya: hasil pemeriksaan yang dijalankan saat itu juga, arti setiap ukuran, dan berkas sumbernya. */
export function AboutData({ onClose }: { onClose(): void }) {
  const t = useT();
  const locale = useLocale();
  const model = useModelStore();
  const { results, busy } = useQualityResults();
  const rules = model.govern.rules;
  const summary = summaryText(rules, results, model, t);
  const words = useMemo(() => catalogItems(model).filter((i) => i.kind === 'measure' && i.entry.description), [model]);
  const order = { stop: 0, gone: 1, note: 2, ok: 3 };
  const rows = rules
    .filter((r) => results.has(r.id))
    .map((r) => ({ r, x: results.get(r.id)! }))
    .sort((a, b) => order[stateOf(a.r, a.x)] - order[stateOf(b.r, b.x)]);
  return (
    <Dialog title={t('about.open')} onClose={onClose} wide>
      <div className="about-data">
        {rules.length > 0 && (
          <section>
            <h3>{t('about.rules')}</h3>
            <p className="about-lead" aria-live="polite" data-testid="about-summary">
              {busy && !results.size ? t('common.loading') : summary.text}
            </p>
            <table className="gov-table">
              <tbody>
                {rows.map(({ r, x }) => (
                  <tr key={r.id}>
                    <td>
                      <StateMark state={stateOf(r, x)} />
                    </td>
                    <td className="font-medium">{ruleWhere(r, model)}</td>
                    <td>{ruleText(r, model, t, locale)}</td>
                    <td>{x === 'gone' ? t('q.found.gone') : foundText(r, x, model, t, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {words.length > 0 && (
          <section>
            <h3>{t('about.words')}</h3>
            <dl>
              {words.map((w) => (
                <div key={w.id}>
                  <dt>{w.name}</dt>
                  <dd>{w.entry.description}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <section>
          <h3>{t('about.sources')}</h3>
          <p>{model.tables.map((x) => `${x.name} (${t('q.found.rows', { n: formatNumber(x.rowCount, locale) })})`).join(', ')}</p>
        </section>
      </div>
    </Dialog>
  );
}
