import { useMemo } from 'react';
import { AutoBadge } from './AutoBadge';
import type { VisualBodyProps } from './common';
import { readingSentences } from './verdicts';

/**
 * Bacaan otomatis: satu kesimpulan dan paling banyak tiga alasan, ditulis dari angka yang sedang tampil. Kalimatnya
 * berubah setiap kali halaman disaring.
 */
export function ReadingVisual({ visual, queries, results, env }: VisualBodyProps) {
  const [head, ...rest] = useMemo(() => readingSentences(visual, queries, results, env), [visual, queries, results, env]);
  return (
    <div className="reading flex h-full flex-col gap-1.5 overflow-auto px-3 pb-2" aria-live="polite" data-chart-ready="true">
      <p className="reading-head text-lg leading-snug font-semibold text-[var(--text-primary)]">
        {head} <AutoBadge changed={head} />
      </p>
      {rest.length > 0 && <p className="reading-why text-sm leading-relaxed text-[var(--text-secondary)]">{rest.join(' ')}</p>}
    </div>
  );
}
