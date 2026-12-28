import type { VisualConfig } from '../../report/types';

/** Tinggi satu baris grid laporan terbitan (px). */
export const ROW = 34;

/** Visual yang tingginya mengikuti isinya di ponsel: semua baris dan semua nama terlihat, tanpa gulir di dalam grafiknya. */
const AUTO: VisualConfig['type'][] = [
  ...(['text', 'reading', 'card', 'kpi', 'insight', 'drivers', 'compare', 'breakdown', 'groups', 'cohort', 'multiples', 'parameter', 'sensitivity'] as const),
  ...(['bar', 'column', 'line', 'area', 'waterfall', 'walk', 'board', 'pyramid', 'flow', 'heatmap', 'table', 'matrix'] as const),
  ...(['timeline', 'changes', 'lines', 'calendar', 'dots', 'process'] as const),
];

/** Tempat yang disediakan selama angkanya dihitung dan gambarnya disiapkan, sehingga halamannya hampir tidak bergeser sesudahnya. */
export const phoneRoom = (v: Pick<VisualConfig, 'type' | 'layout'>): number | undefined => {
  if (v.type === 'card') return 80;
  if (v.type === 'kpi') return 130;
  return AUTO.includes(v.type) && v.type !== 'text' && v.type !== 'parameter' ? Math.max(200, Math.min(520, v.layout.h * ROW)) : undefined;
};

/**
 * Tinggi visual di layar ponsel (satu kolom) untuk yang tidak mengikuti isinya: grafik padat diberi ruang, tombol setinggi jari.
 * Slicer dropdown memuat judul, tombol, dan "Hapus pilihan" sejak awal, sehingga halamannya tidak bergeser saat nilai dipilih.
 */
export function phoneHeight(v: Pick<VisualConfig, 'type' | 'layout' | 'options'>): number | undefined {
  if (v.type === 'slicer') return v.options.slicerMode === 'dropdown' ? 112 : undefined;
  if (v.type === 'button') return 46;
  if (AUTO.includes(v.type)) return undefined;
  return Math.max(320, Math.min(560, v.layout.h * ROW));
}

/** Lebar kolom di ponsel (dari 6): kartu angka dan tombol yang berurutan berbagi satu baris, visual lain selebar layar. */
export function phoneSpan(visuals: Array<Pick<VisualConfig, 'type'>>, index: number): number {
  const type = visuals[index]?.type;
  if (type !== 'card' && type !== 'button') return 6;
  const small = (i: number) => visuals[i]?.type === type;
  let from = index;
  while (small(from - 1)) from--;
  let to = index;
  while (small(to + 1)) to++;
  const run = to - from + 1;
  const place = index - from;
  if (type === 'button') return run % 2 === 1 && place === run - 1 ? 6 : 3;
  const tail = run % 3;
  if (tail === 1 && run > 1 && place >= run - 4) return 3;
  return tail && place >= run - tail ? 6 / tail : 2;
}
