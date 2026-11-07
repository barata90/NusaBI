import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import { selectionKey } from './common';

export const MAX_COL_COMBOS = 50;

export interface MatrixNode {
  prefix: Scalar[];
  key: string;
  level: number;
}

/** Hasil query matriks yang sudah disusun per level baris, kombinasi kolom, dan total. */
export interface MatrixData {
  /** Kombinasi nilai kolom (satu kombinasi kosong bila matriks tanpa kolom). */
  combos: Scalar[][];
  combosTruncated: boolean;
  /** cells[p]: kunci prefiks baris level p → kunci kombinasi kolom → nilai measure. */
  cells: Array<Map<string, Map<string, Scalar[]>>>;
  /** rowTotals[p]: kunci prefiks baris level p → nilai measure kolom Total. */
  rowTotals: Array<Map<string, Scalar[]>>;
  colTotals: Map<string, Scalar[]>;
  grand: Scalar[] | null;
  /** Node per level (urutan hasil query). */
  levelNodes: MatrixNode[][];
  children: Map<string, MatrixNode[]>;
  truncated: boolean;
}

/**
 * Menyusun hasil query matriks (`r1..rn`, `r1t..rnt`, `c`, `g`, `colKeys`) menjadi struktur
 * yang dipakai renderer dan format kondisional. Semua nilai berasal dari engine.
 */
export function buildMatrixData(results: Record<string, QueryResult>, n: number, m: number, limit: number): MatrixData {
  const combos: Scalar[][] = m ? (results.colKeys?.rows ?? []).slice(0, MAX_COL_COMBOS).map((r) => r.slice(0, m)) : [[]];
  const combosTruncated = m > 0 && (results.colKeys?.rows.length ?? 0) > MAX_COL_COMBOS;
  const cells: MatrixData['cells'] = [];
  const levelNodes: MatrixNode[][] = [];
  let truncated = false;
  for (let p = 1; p <= n; p++) {
    const res = results[`r${p}`];
    const map = new Map<string, Map<string, Scalar[]>>();
    const nodes: MatrixNode[] = [];
    if (res) {
      if (res.rows.length > limit) truncated = true;
      for (const r of res.rows) {
        const prefix = r.slice(0, p);
        const pk = selectionKey(prefix);
        if (!map.has(pk)) {
          map.set(pk, new Map());
          nodes.push({ prefix, key: pk, level: p });
        }
        map.get(pk)!.set(selectionKey(r.slice(p, p + m)), r.slice(p + m));
      }
    }
    cells[p] = map;
    levelNodes[p] = nodes;
  }
  const rowTotals: MatrixData['rowTotals'] = [];
  for (let p = 1; p <= n; p++) {
    const map = new Map<string, Scalar[]>();
    results[`r${p}t`]?.rows.forEach((r) => map.set(selectionKey(r.slice(0, p)), r.slice(p)));
    rowTotals[p] = map;
  }
  const colTotals = new Map<string, Scalar[]>();
  results.c?.rows.forEach((r) => colTotals.set(selectionKey(r.slice(0, m)), r.slice(m)));
  const grand = results.g?.rows[0] ?? null;
  // Anak per node: node level p+1 yang prefiksnya diawali prefiks node.
  const children = new Map<string, MatrixNode[]>();
  children.set('root', levelNodes[1] ?? []);
  for (let p = 1; p < n; p++) {
    for (const child of levelNodes[p + 1] ?? []) {
      const parentKey = selectionKey(child.prefix.slice(0, p));
      if (!children.has(parentKey)) children.set(parentKey, []);
      children.get(parentKey)!.push(child);
    }
  }
  return { combos, combosTruncated, cells, rowTotals, colTotals, grand, levelNodes, children, truncated };
}
