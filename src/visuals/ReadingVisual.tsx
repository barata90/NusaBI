import { useMemo } from 'react';
import type { Scalar } from '../model/filters';
import type { MessageKey } from '../i18n';
import type { VisualBodyProps } from './common';
import { AutoBadge } from './AutoBadge';
import { readItems, type ReadingSentence } from './readingData';

const YEAR = /^\d{4}$/;

/** "Money paid" di tengah kalimat menjadi "money paid"; singkatan seperti "PDRB" dibiarkan. */
function inside(name: string): string {
  return /^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name;
}

/**
 * Bacaan otomatis: satu kesimpulan dan paling banyak tiga alasan, ditulis dari angka yang sedang tampil. Kalimatnya
 * berubah setiap kali halaman disaring.
 */
export function ReadingVisual({ visual, queries, results, env }: VisualBodyProps) {
  const [axis, measure] = [queries.mainKeys[0]!, queries.mainMeasures[0]!];
  const words = visual.options.words;
  const sentences = useMemo(() => {
    const rows = results.main!.rows.filter((r) => typeof r[1] === 'number');
    const text = (v: Scalar) => env.keyText(axis, v);
    const time = axis.dataType === 'date' || axis.dataType === 'datetime' || !!axis.datePart || (rows.length > 1 && rows.every((r) => YEAR.test(String(r[0]))));
    const ordered = time ? [...rows].sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true })) : rows;
    const total = results.total?.rows[0]?.[0];
    return readItems(
      ordered.map((r) => ({ name: text(r[0] ?? null), value: r[1] as number })),
      { total: typeof total === 'number' ? total : null, ratio: measure.format?.kind === 'percent', time, overlap: visual.options.overlap },
    );
  }, [results, axis, measure, env, visual.options.overlap]);

  const percent = useMemo(() => new Intl.NumberFormat(env.locale, { style: 'percent', maximumFractionDigits: 0 }), [env.locale]);
  const write = (s: ReadingSentence): string => {
    const args: Record<string, string | number> = { measure: inside(env.fieldLabel(measure)), one: words?.one || env.t('reading.one'), many: words?.many || env.t('reading.many'), direction: env.t(s.up ? 'reading.up' : 'reading.down'), ...s.names };
    for (const [k, v] of Object.entries(s.values ?? {})) args[k] = env.valueText(measure, v);
    for (const [k, v] of Object.entries(s.shares ?? {})) args[k] = v > 0 && v < 0.01 ? env.t('reading.under') : percent.format(v);
    for (const [k, v] of Object.entries(s.counts ?? {})) args[k] = new Intl.NumberFormat(env.locale).format(v);
    return env.t(`reading.${s.key}` as MessageKey, args);
  };
  const [head, ...rest] = sentences;
  return (
    <div className="reading flex h-full flex-col gap-1.5 overflow-auto px-3 pb-2" aria-live="polite" data-chart-ready="true">
      <p className="reading-head text-lg leading-snug font-semibold text-[var(--text-primary)]">
        {write(head!)} <AutoBadge changed={write(head!)} />
      </p>
      {rest.length > 0 && <p className="reading-why text-sm leading-relaxed text-[var(--text-secondary)]">{rest.map(write).join(' ')}</p>}
    </div>
  );
}
