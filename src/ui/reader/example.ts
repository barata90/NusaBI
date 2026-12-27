import type { QueryResult } from '../../engine/result';
import type { VisualConfig } from '../../report/types';
import { driversView } from '../../visuals/analysisData';
import type { ChartEnv } from '../../visuals/chartEnv';
import type { PointKey } from '../../visuals/common';
import { colorRank, type VisualQueries } from '../../visuals/query';
import { EXAMPLE_ORDER } from './clickHint';

/** Banyaknya kunci yang membentuk satu titik yang dapat diklik (selain itu: semua kunci visual). */
const ONE_KEY = ['walk', 'pyramid', 'multiples', 'compare', 'breakdown', 'dots'];

/** Titik untuk contoh: yang nilainya paling besar, supaya penjelasannya paling jelas. */
export function examplePoint(visual: VisualConfig, queries: VisualQueries, results: Record<string, QueryResult>, env: ChartEnv): PointKey[] | null {
  if (!EXAMPLE_ORDER.includes(visual.type)) return null;
  if (visual.type === 'drivers') {
    const view = driversView(queries, results, env);
    const top = view?.up[0] ?? view?.down[0];
    return top ? [{ field: queries.mainKeys[top.factor]!, value: top.value }] : null;
  }
  const { mainKeys } = queries;
  const rows = results.main?.rows ?? [];
  const at = mainKeys.length;
  const kinds = visual.type === 'walk' || visual.type === 'board' ? colorRank(results, visual.type === 'board' ? 2 : 1) : null;
  const size = (r: (typeof rows)[number]) => {
    const v = Math.abs(Number(r[at] ?? 0)) || 0;
    if (!kinds) return v;
    // Neraca: bukan jumlah orang di awal. Papan status: keadaan yang paling berat lebih dulu.
    const rank = kinds(r[visual.type === 'board' ? 2 : 1] ?? null, 0);
    return visual.type === 'board' ? rank * 1e9 + v : rank === 0 ? -1 : v;
  };
  const best = rows.filter((r) => r[0] !== null).reduce<(typeof rows)[number] | null>((a, r) => (a === null || size(r) > size(a) ? r : a), null);
  if (!best) return null;
  const keys = ONE_KEY.includes(visual.type) ? 1 : visual.type === 'board' ? 2 : at;
  return mainKeys.slice(0, keys).map((field, i) => ({ field, value: best[i] ?? null }));
}
