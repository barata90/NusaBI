import { quoteIdent } from '../engine/sql';
import type { ColumnFilter, Scalar } from '../model/filters';
import type { TopNRequest } from '../report/filterPane';
import type { VisualQueryBuilder } from './query';

/**
 * Filter Top N (tingkat visual). Seperti Power BI, N nilai teratas/terbawah field dihitung engine
 * dengan measure "menurut nilai" dalam konteks filter visual lainnya (filter laporan, halaman,
 * visual, slicer, cross-filter, dan drill), lalu menjadi filter `in` biasa untuk query visual.
 *
 * - Nilai yang sama di batas peringkat ikut disertakan (`rank()`), sama dengan TOPN di DAX,
 *   sehingga hasilnya dapat lebih dari N.
 * - Item yang measure-nya BLANK tidak ikut diperingkat (SUMMARIZECOLUMNS membuang baris kosong).
 * - Item BLANK pada field tetap dapat masuk peringkat (menjadi `(Kosong)`).
 * - Beberapa kartu Top N pada satu visual dihitung masing-masing dalam konteks filter non-Top N,
 *   lalu diiriskan.
 */

/** Batas jumlah nilai hasil Top N agar filter `in` tetap wajar. */
export const TOPN_MAX_VALUES = 10_000;

export class TopNError extends Error {
  constructor(
    readonly code: 'topNNotNumeric' | 'topNTooMany' | 'topNField',
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
    this.name = 'TopNError';
  }
}

/** SQL yang menghasilkan nilai field yang lolos Top N (satu kolom, urut peringkat). */
export function topNSql(builder: VisualQueryBuilder, req: TopNRequest, filters: ColumnFilter[]): string {
  let keyField;
  try {
    keyField = builder.resolve({ kind: 'column', tableId: req.target.tableId, column: req.target.column, ...(req.target.datePart ? { datePart: req.target.datePart } : {}) });
  } catch {
    throw new TopNError('topNField');
  }
  const byField = builder.resolve(req.by);
  if (byField.role !== 'measure') throw new TopNError('topNNotNumeric', { name: byField.name });
  const compiled = builder.compile(byField);
  if (compiled.type === 'text' || compiled.type === 'date' || compiled.type === 'boolean') throw new TopNError('topNNotNumeric', { name: byField.name });
  const plan = builder.plan([keyField], [compiled], filters);
  const k = quoteIdent(plan.keyColumns[0]!);
  const m = quoteIdent(plan.measureColumns[0]!);
  const dir = req.direction === 'bottom' ? 'ASC' : 'DESC';
  const n = Math.max(1, Math.floor(req.n));
  return (
    `SELECT ${k} FROM (SELECT ${k}, rank() OVER (ORDER BY ${m} ${dir}) AS "__nusabi_rank" ` +
    `FROM (${plan.sql}) AS "__topn_src" WHERE ${m} IS NOT NULL) AS "__topn" ` +
    `WHERE "__nusabi_rank" <= ${n} ORDER BY "__nusabi_rank", ${k} NULLS LAST LIMIT ${TOPN_MAX_VALUES + 1}`
  );
}

/** Filter `in` dari hasil query Top N. */
export function topNFilter(req: TopNRequest, rows: Scalar[][]): ColumnFilter {
  if (rows.length > TOPN_MAX_VALUES) throw new TopNError('topNTooMany', { n: TOPN_MAX_VALUES });
  return { target: req.target, predicate: { kind: 'in', values: rows.map((r) => r[0] ?? null) } };
}
