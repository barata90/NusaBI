import { useCallback, useEffect, useMemo, useState } from 'react';
import { runQuery } from '../../app/services';
import type { Scalar } from '../../model/filters';
import { useModelStore } from '../../model/store';
import { fillLive, liveMeasures } from '../../report/liveText';
import type { VisualConfig } from '../../report/types';
import { useChartEnv } from '../../visuals/chartEnv';
import { useQueryBuilder, useVisualFilters } from '../../visuals/useVisualData';

/** Pengisi `{Nama measure}` untuk teks sebuah visual. Selama dihitung, angka sebelumnya tetap tampil. */
export function useLiveText(visual: VisualConfig, texts: Array<string | undefined>): (text: string) => string {
  const builder = useQueryBuilder();
  const filters = useVisualFilters(visual);
  const measures = useModelStore((s) => s.measures);
  const dataVersion = useModelStore((s) => s.dataVersion);
  const env = useChartEnv();
  const all = texts.join('\n');
  const asked = useMemo(() => {
    const used = liveMeasures([all], measures);
    if (!used.length) return null;
    try {
      return builder.numbers(used.map((m) => m.id), filters);
    } catch {
      return null; // Measure yang galat dibiarkan sebagai nama, supaya penyusunnya melihatnya.
    }
  }, [all, measures, builder, filters]);
  const sql = asked?.plan.sql ?? '';
  const [row, setRow] = useState<Scalar[] | null>(null);
  useEffect(() => {
    if (!sql) return;
    let cancelled = false;
    runQuery(sql).then(
      (r) => !cancelled && setRow(r.rows[0] ?? []),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [sql, dataVersion]);
  return useCallback((text: string) => (asked ? fillLive(text, asked.fields.map((f, i) => ({ name: f.name, text: row ? env.valueText(f, row[i] ?? null) : '…' }))) : text), [asked, row, env]);
}
