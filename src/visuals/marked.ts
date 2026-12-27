/**
 * Menandai pilihan di dalam grafik yang tetap menampilkan semuanya (di Power BI: *cross-highlight*). Grafiknya memakai dua
 * query: `main` untuk semuanya, dan `marked` untuk pilihannya saja, dengan kategori yang sama.
 */
import type { QueryResult } from '../engine/result';
import type { ColumnFilter } from '../model/filters';
import type { PlannedQuery } from '../model/planner';
import type { CrossFilter, DrillState, VisualConfig } from '../report/types';
import { selectionKey } from './common';
import type { VisualQueryBuilder } from './query';

export const MARKED = 'marked';

/** Tanpa batas jumlah kategori: kategori terbesar untuk pilihannya dapat berbeda dari kategori terbesar untuk semuanya. */
export function markedPlan(builder: VisualQueryBuilder, visual: VisualConfig, filters: ColumnFilter[], cross: CrossFilter['filters'], drill: DrillState | undefined): PlannedQuery {
  const part = cross.map((f): ColumnFilter => ({ target: f.target, predicate: { kind: 'in', values: f.values } }));
  return builder.build({ ...visual, options: { ...visual.options, maxCategories: 10_000 } }, [...filters, ...part], drill).plans.main!;
}

/** Nilai pilihannya setiap kategori; null bila tidak ada yang ditandai. Kategori tanpa nilai tidak ada di dalamnya. */
export function markedValues(results: Record<string, QueryResult>): Map<string, number> | null {
  const rows = results[MARKED]?.rows;
  return rows ? new Map(rows.filter((r) => typeof r[1] === 'number').map((r) => [selectionKey([r[0] ?? null]), r[1] as number])) : null;
}
