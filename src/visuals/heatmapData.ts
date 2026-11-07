import type { Scalar } from '../model/filters';
import { selectionKey } from './common';
import { scaleDomain, type ScaleDomain } from './colorScale';

/**
 * Pembentukan data heatmap (murni): kisi baris × kolom dari daftar kunci baris dan kolom
 * (query terpisah, urut naik, dibatasi) dan sel nilai dari query utama. Kombinasi tanpa nilai
 * menjadi sel BLANK yang tetap tampil (tidak dibuang); nilai bukan angka dilaporkan.
 */

export const HEATMAP_MAX_ROWS = 50;
export const HEATMAP_MAX_COLS = 50;

export interface HeatmapCell {
  ri: number;
  ci: number;
  value: number | null;
  /** Nilai tooltip tambahan (urutan sumur Tooltip). */
  extra: Scalar[];
}

export interface HeatmapModel {
  rows: Scalar[];
  cols: Scalar[];
  cells: HeatmapCell[];
  domain: ScaleDomain | null;
  blankCells: number;
  truncatedRows: boolean;
  truncatedCols: boolean;
  /** Ada nilai yang bukan angka (mis. measure teks): tidak dapat diwarnai. */
  nonNumeric: number;
}

export function buildHeatmap(
  mainRows: Scalar[][],
  rowKeys: Scalar[],
  colKeys: Scalar[],
  limits: { rows?: number; cols?: number } = {},
): HeatmapModel {
  const maxRows = limits.rows ?? HEATMAP_MAX_ROWS;
  const maxCols = limits.cols ?? HEATMAP_MAX_COLS;
  const rows = rowKeys.slice(0, maxRows);
  const cols = colKeys.slice(0, maxCols);
  const rIndex = new Map(rows.map((k, i) => [selectionKey([k]), i]));
  const cIndex = new Map(cols.map((k, i) => [selectionKey([k]), i]));
  const grid = new Map<string, HeatmapCell>();
  let nonNumeric = 0;
  for (const r of mainRows) {
    const ri = rIndex.get(selectionKey([r[0] ?? null]));
    const ci = cIndex.get(selectionKey([r[1] ?? null]));
    if (ri === undefined || ci === undefined) continue;
    const v = r[2] ?? null;
    if (v !== null && (typeof v !== 'number' || !Number.isFinite(v))) nonNumeric++;
    grid.set(`${ri}:${ci}`, { ri, ci, value: typeof v === 'number' && Number.isFinite(v) ? v : null, extra: r.slice(3) });
  }
  const cells: HeatmapCell[] = [];
  let blankCells = 0;
  for (let ri = 0; ri < rows.length; ri++) {
    for (let ci = 0; ci < cols.length; ci++) {
      const cell = grid.get(`${ri}:${ci}`) ?? { ri, ci, value: null, extra: [] };
      if (cell.value === null) blankCells++;
      cells.push(cell);
    }
  }
  return {
    rows,
    cols,
    cells,
    domain: scaleDomain(cells.map((c) => c.value)),
    blankCells,
    truncatedRows: rowKeys.length > maxRows,
    truncatedCols: colKeys.length > maxCols,
    nonNumeric,
  };
}
