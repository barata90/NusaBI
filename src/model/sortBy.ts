import { quoteIdent } from '../engine/sql';
import type { Scalar } from './filters';
import type { TableMeta } from './types';

/**
 * Urutan kolom berdasarkan kolom lain (*sort by column*, seperti Power BI), mis. nama bulan
 * diurutkan menurut nomor bulan. Disimpan di tingkat tabel (`TableMeta.sortBy`, kolom → kolom
 * pengurut) dan dicocokkan dengan nama, sehingga tetap berlaku setelah tabel dibangun ulang.
 */

/** Kolom pengurut yang sah untuk `column`: ada di tabel dan bukan kolom itu sendiri. */
export function sortColumnFor(table: Pick<TableMeta, 'columns' | 'sortBy'> | undefined, column: string): string | null {
  const target = table?.sortBy?.[column];
  if (!target || target === column) return null;
  return table!.columns.some((c) => c.name === target) && table!.columns.some((c) => c.name === column) ? target : null;
}

/**
 * SQL pemeriksaan syarat Power BI: setiap nilai `column` harus memiliki tepat satu nilai kolom
 * pengurut (BLANK dihitung sebagai nilai). Setiap baris hasil berisi satu contoh nilai yang
 * melanggar (paling banyak lima, urut naik) dan jumlah seluruh nilai yang melanggar; tanpa baris
 * berarti syarat terpenuhi (lihat `readSortByCheck`).
 */
export function sortByCheckSql(sqlName: string, column: string, sortColumn: string): string {
  const c = quoteIdent(column);
  const s = quoteIdent(sortColumn);
  const n = `COUNT(DISTINCT ${s}) + MAX(CASE WHEN ${s} IS NULL THEN 1 ELSE 0 END)`;
  return `SELECT v AS sample, COUNT(*) OVER () AS violations FROM (
  SELECT ${c} AS v FROM ${quoteIdent(sqlName)} GROUP BY ${c} HAVING ${n} > 1
) AS bad ORDER BY v NULLS FIRST LIMIT 5`;
}

export function readSortByCheck(rows: Scalar[][]): { violations: number; samples: Scalar[] } {
  return { violations: Number(rows[0]?.[1] ?? 0), samples: rows.map((r) => r[0] ?? null) };
}

/** Subquery peta urutan (v = nilai kolom, s = nilai pengurut) untuk ORDER BY di planner. */
export function sortMapSql(sqlName: string, column: string, sortColumn: string): string {
  // MIN menjaga hasil tetap deterministik bila data berubah dan syarat satu-nilai dilanggar.
  return `SELECT ${quoteIdent(column)} AS v, MIN(${quoteIdent(sortColumn)}) AS s FROM ${quoteIdent(sqlName)} GROUP BY 1`;
}

/** Pembanding bawaan nilai kunci: naik, BLANK di akhir. */
export function compareScalar(a: Scalar, b: Scalar): number {
  return a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;
}

/**
 * Pembanding nilai kunci dari daftar terurut hasil query (`order:k{i}`). Nilai yang tidak ada di
 * daftar diletakkan sesudahnya menurut pembanding bawaan. Tanpa daftar, pembanding bawaan dipakai.
 */
export function orderComparator(ordered: Scalar[] | undefined): (a: Scalar, b: Scalar) => number {
  if (!ordered) return compareScalar;
  const rank = new Map(ordered.map((v, i) => [JSON.stringify(v), i]));
  return (a, b) => {
    const ra = rank.get(JSON.stringify(a));
    const rb = rank.get(JSON.stringify(b));
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return compareScalar(a, b);
  };
}
