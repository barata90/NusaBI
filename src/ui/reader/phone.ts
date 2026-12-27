import type { VisualConfig } from '../../report/types';

/** Tinggi satu baris grid laporan terbitan (px). */
export const ROW = 34;

/** Visual yang tingginya mengikuti isinya di ponsel. */
const AUTO: VisualConfig['type'][] = ['text', 'reading', 'drivers', 'compare', 'breakdown', 'groups', 'cohort', 'multiples', 'parameter', 'sensitivity'];

/** Tinggi visual di layar ponsel (satu kolom): grafik padat diberi ruang, kartu dan slicer dibuat pendek. Slicer dropdown memuat judul, tombol, dan "Hapus pilihan". */
export function phoneHeight(v: Pick<VisualConfig, 'type' | 'layout' | 'options'>): number | undefined {
  if (AUTO.includes(v.type)) return undefined;
  if (v.type === 'card' || v.type === 'kpi') return 100;
  if (v.type === 'slicer') return v.options.slicerMode === 'dropdown' ? 112 : 220;
  return Math.max(320, Math.min(560, v.layout.h * ROW));
}

/** Lebar kolom di ponsel (dari 6): kartu angka yang berurutan berbagi satu baris, visual lain selebar layar. */
export function phoneSpan(visuals: Array<Pick<VisualConfig, 'type'>>, index: number): number {
  const small = (i: number) => visuals[i]?.type === 'card';
  if (!small(index)) return 6;
  let from = index;
  while (small(from - 1)) from--;
  let to = index;
  while (small(to + 1)) to++;
  const run = to - from + 1;
  const place = index - from;
  const tail = run % 3;
  if (tail === 1 && run > 1 && place >= run - 4) return 3;
  return tail && place >= run - tail ? 6 / tail : 2;
}
