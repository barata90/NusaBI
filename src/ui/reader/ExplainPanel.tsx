import { useMemo } from 'react';
import type { MessageKey } from '../../i18n';
import { explainPoint, type ExplainSentence } from '../../explain/explain';
import type { Scalar } from '../../model/filters';
import { useReportStore } from '../../report/store';
import type { CrossFilter, Page, VisualConfig } from '../../report/types';
import { useChartEnv } from '../../visuals/chartEnv';
import { useVisualData } from '../../visuals/useVisualData';

const YEAR = /^\d{4}$/;
const inside = (name: string) => (/^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name);

/** Muncul setiap kali sebuah titik diklik: apa yang diklik, artinya dibanding yang lain, dan catatan penyusun laporan. */
export function ExplainPanel({ page, filter, onClear }: { page: Page; filter: CrossFilter; onClear(): void }) {
  const source = page.visuals.find((v) => v.id === filter.sourceVisualId);
  if (!source) return null;
  return <Explain visual={source} filter={filter} onClear={onClear} />;
}

function Explain({ visual, filter, onClear }: { visual: VisualConfig; filter: CrossFilter; onClear(): void }) {
  const env = useChartEnv();
  const data = useVisualData(visual);
  const glossary = useReportStore((s) => s.glossary);
  const tuple = filter.tuples[filter.tuples.length - 1]!;
  const names = tuple.map((v) => (v === null ? env.t('visual.blank') : String(v)));

  const parts = useMemo(() => {
    if (data.status !== 'ready' || !data.results.main) return null;
    const { mainKeys, mainMeasures } = data.queries;
    const same = (i: number, j: number) => mainKeys[i]!.target?.tableId === filter.filters[j]!.target.tableId && mainKeys[i]!.target?.column === filter.filters[j]!.target.column && (mainKeys[i]!.target?.datePart ?? null) === (filter.filters[j]!.target.datePart ?? null);
    const at = mainKeys.map((_, i) => filter.filters.findIndex((_f, j) => same(i, j)));
    const vary = at.findIndex((j) => j >= 0);
    if (vary < 0 || mainMeasures.length === 0) return null;
    const eq = (a: Scalar, b: Scalar) => a === b || String(a) === String(b);
    // Hanya baris dengan kunci lain yang sama (mis. seri yang sama) yang dapat dibandingkan.
    const rows = data.results.main.rows.filter((r) => at.every((j, i) => i === vary || j < 0 || eq(r[i] ?? null, tuple[j] ?? null)));
    const axis = mainKeys[vary]!;
    const time = axis.dataType === 'date' || axis.dataType === 'datetime' || !!axis.datePart || (rows.length > 1 && rows.every((r) => YEAR.test(String(r[vary]))));
    const sorted = time ? [...rows].sort((a, b) => String(a[vary]).localeCompare(String(b[vary]), undefined, { numeric: true })) : rows;
    const index = sorted.findIndex((r) => eq(r[vary] ?? null, tuple[at[vary]!] ?? null));
    if (index < 0) return null;
    const totals = data.results.total?.rows[0] ?? data.results.grand?.rows[0];
    const say = (i: number): ExplainSentence[] => {
      const items = sorted.map((r) => ({ name: env.keyText(axis, r[vary] ?? null), value: Number(r[mainKeys.length + i] ?? NaN) }));
      const ratio = mainMeasures[i]!.format?.kind === 'percent';
      const sum = items.reduce((a, x) => a + (Number.isFinite(x.value) ? x.value : 0), 0);
      const total = typeof totals?.[i] === 'number' ? (totals[i] as number) : ratio ? null : sum;
      return explainPoint({ items, index, total, ratio, time });
    };
    return mainMeasures.slice(0, 2).map((m, i) => ({ measure: m, sentences: say(i) }));
  }, [data, filter, tuple, env]);

  const percent = new Intl.NumberFormat(env.locale, { style: 'percent', maximumFractionDigits: 0 });
  const fine = new Intl.NumberFormat(env.locale, { style: 'percent', maximumFractionDigits: 1 });
  const write = (measure: NonNullable<typeof parts>[number]['measure'], s: ExplainSentence): string => {
    const args: Record<string, string | number> = { measure: inside(env.fieldLabel(measure)), ...s.names };
    for (const [k, v] of Object.entries(s.values ?? {})) args[k] = env.valueText(measure, v);
    for (const [k, v] of Object.entries(s.shares ?? {})) args[k] = v > 0 && v < 0.001 ? env.t('explain.tiny') : (v < 0.1 ? fine : percent).format(v);
    for (const [k, v] of Object.entries(s.counts ?? {})) args[k] = new Intl.NumberFormat(env.locale).format(v);
    return env.t(`explain.${s.key}` as MessageKey, args);
  };
  const notes = [...new Set(names.map((x) => glossary[x]).filter(Boolean))];
  const first = parts?.[0];
  return (
    <section className="reader-explain" role="status" aria-live="polite" data-testid="explain">
      <div className="reader-explain-text">
        <h2>{names.join(', ')}</h2>
        {first && first.sentences.length > 0 && <p>{first.sentences.map((s) => write(first.measure, s)).join(' ')}</p>}
        {parts?.[1] && parts[1].sentences.length > 0 && <p>{parts[1].sentences.slice(0, 2).map((s) => write(parts[1]!.measure, s)).join(' ')}</p>}
        {notes.map((x) => (
          <p key={x} className="reader-explain-note">
            {x}
          </p>
        ))}
        {visual.options.next && <p className="reader-explain-next">{visual.options.next}</p>}
        <p className="reader-explain-scope">{env.t('explain.scope')}</p>
      </div>
      <button type="button" onClick={onClear}>
        {env.t('reader.clear')}
      </button>
    </section>
  );
}
