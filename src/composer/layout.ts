import type { GridLayout, VisualType } from '../report/types';
import { GRID_COLS } from '../report/store';

/** Ukuran yang cocok untuk sebuah gambar, dalam kolom dan baris kanvas. */
export interface Room {
  min: number;
  ideal: number;
  h: number;
}

/** Ruang yang dibutuhkan setiap jenis visual; `items` adalah banyaknya batang, baris, atau anggota. */
export function roomFor(type: VisualType, items = 8): Room {
  const clampRows = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
  switch (type) {
    case 'bar':
      return { min: 7, ideal: 10, h: clampRows(3 + Math.ceil(items * 0.72), 9, 15) };
    case 'column':
      return { min: 8, ideal: items > 14 ? 15 : 11, h: 10 };
    case 'line':
    case 'area':
      return { min: 9, ideal: 14, h: 10 };
    case 'pie':
      return { min: 6, ideal: 7, h: 9 };
    case 'treemap':
      return { min: 8, ideal: 11, h: 11 };
    case 'scatter':
      return { min: 9, ideal: 12, h: 12 };
    case 'heatmap':
      return { min: 10, ideal: 14, h: clampRows(4 + Math.ceil(items * 0.8), 8, 15) };
    case 'matrix':
      return { min: 11, ideal: 16, h: clampRows(4 + Math.ceil(items * 0.75), 8, 14) };
    case 'table':
      return { min: 11, ideal: 16, h: clampRows(4 + Math.ceil(items * 0.75), 9, 14) };
    case 'map':
      return { min: 11, ideal: 14, h: 13 };
    case 'gauge':
      return { min: 5, ideal: 7, h: 9 };
    case 'funnel':
      return { min: 8, ideal: 10, h: 10 };
    case 'waterfall':
      return { min: 9, ideal: 12, h: 10 };
    case 'calendar':
      return { min: 24, ideal: 24, h: 10 };
    case 'insight':
      return { min: 8, ideal: 9, h: 12 };
    case 'breakdown':
      return { min: 14, ideal: 24, h: 12 };
    case 'drivers':
      return { min: 24, ideal: 24, h: 12 };
    case 'groups':
      return { min: 24, ideal: 24, h: 16 };
    case 'cohort':
    case 'multiples':
      return { min: 16, ideal: 24, h: 14 };
    case 'compare':
      return { min: 10, ideal: 13, h: 11 };
    case 'reading':
      return { min: 10, ideal: 24, h: 5 };
    case 'sensitivity':
      return { min: 12, ideal: 16, h: 12 };
    case 'parameter':
      return { min: 6, ideal: 8, h: 4 };
    case 'kpi':
    case 'card':
      return { min: 4, ideal: 6, h: 4 };
    default:
      return { min: 8, ideal: 12, h: 10 };
  }
}

/** Selisih antara lebar yang didapat dan lebar yang cocok; yang terlalu sempit dihukum lebih berat. */
const stretch = (w: number, r: Room) => ((w - r.ideal) / r.ideal) ** 2 * (w < r.ideal ? 2.2 : 1) + (w < r.min ? 6 : 0);

function widths(row: Room[]): number[] {
  const total = row.reduce((n, r) => n + r.ideal, 0);
  const out = row.map((r) => Math.max(1, Math.floor((r.ideal / total) * GRID_COLS)));
  // Sisa pembulatan diberikan kepada yang paling kekurangan.
  for (let left = GRID_COLS - out.reduce((a, b) => a + b, 0); left > 0; left--) {
    const i = out.map((w, k) => (row[k]!.ideal * GRID_COLS) / total - w).reduce((best, v, k, all) => (v > all[best]! ? k : best), 0);
    out[i]!++;
  }
  return out;
}

/**
 * Menyusun gambar menjadi baris-baris selebar halaman tanpa mengubah urutannya: semua cara memotongnya dinilai, dan yang
 * paling sedikit memaksa lebar dan tinggi dipilih.
 */
export function arrange(rooms: Room[], top: number): GridLayout[] {
  const n = rooms.length;
  const best: Array<{ cost: number; from: number }> = [{ cost: 0, from: 0 }];
  for (let end = 1; end <= n; end++) {
    let pick = { cost: Infinity, from: end - 1 };
    for (let from = Math.max(0, end - 4); from < end; from++) {
      const row = rooms.slice(from, end);
      const w = widths(row);
      const h = Math.max(...row.map((r) => r.h));
      const uneven = row.reduce((s, r) => s + ((h - r.h) / h) ** 2, 0);
      const alone = row.length === 1 && row[0]!.ideal < 20 ? 0.35 : 0;
      const cost = best[from]!.cost + row.reduce((s, r, i) => s + stretch(w[i]!, r), 0) + uneven * 1.5 + alone;
      if (cost < pick.cost) pick = { cost, from };
    }
    best[end] = pick;
  }
  const cuts: Array<[number, number]> = [];
  for (let end = n; end > 0; end = best[end]!.from) cuts.unshift([best[end]!.from, end]);
  const out: GridLayout[] = [];
  let y = top;
  for (const [from, end] of cuts) {
    const row = rooms.slice(from, end);
    const w = widths(row);
    const h = Math.round(Math.max(...row.map((r) => r.h)) * 0.7 + (row.reduce((s, r) => s + r.h, 0) / row.length) * 0.3);
    let x = 0;
    row.forEach((_, i) => {
      out.push({ x, y, w: w[i]!, h });
      x += w[i]!;
    });
    y += h;
  }
  return out;
}

/** Membagi satu baris rata untuk `n` kotak yang sama. */
export function evenRow(n: number, y: number, h: number, x = 0, width = GRID_COLS): GridLayout[] {
  const base = Math.floor(width / n);
  const rest = width - base * n;
  let at = x;
  return Array.from({ length: n }, (_, i) => {
    const w = base + (i < rest ? 1 : 0);
    const out = { x: at, y, w, h };
    at += w;
    return out;
  });
}
