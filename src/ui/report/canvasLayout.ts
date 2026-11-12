import { correctBounds, verticalCompactor } from 'react-grid-layout/core';
import { GRID_COLS } from '../../report/store';
import type { GridLayout } from '../../report/types';

export type CanvasItem = GridLayout & { i: string };

/** Tata letak dalam bentuk grid (ditambah batas minimum yang sama dengan Canvas). */
export function toGridItems(items: readonly CanvasItem[]) {
  return items.map((l) => ({ i: l.i, x: l.x, y: l.y, w: l.w, h: l.h, minW: 2, minH: 3 }));
}

/**
 * Pemadatan vertikal yang sama dengan yang dilakukan `react-grid-layout` saat menyinkronkan props
 * (`correctBounds` lalu `verticalCompactor`). Hasilnya idempoten: memadatkan hasil pemadatan tidak
 * mengubah apa pun.
 */
export function compactCanvas(items: readonly CanvasItem[]): CanvasItem[] {
  const fixed = correctBounds(toGridItems(items), { cols: GRID_COLS });
  return verticalCompactor.compact(fixed, GRID_COLS).map((l) => ({ i: l.i, x: l.x, y: l.y, w: l.w, h: l.h }));
}

export function sameLayout(a: readonly CanvasItem[], b: readonly CanvasItem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x) => {
    const y = b.find((z) => z.i === x.i);
    return !!y && y.x === x.x && y.y === x.y && y.w === x.w && y.h === x.h;
  });
}

/**
 * Tata letak yang perlu ditulis ke store setelah grid melaporkan perubahan (T24).
 *
 * Saat pengguna menyeret atau mengubah ukuran, laporan grid adalah keputusan pengguna dan ditulis apa
 * adanya. Di luar itu, laporan grid hanya gema dari props dan dapat tertinggal satu langkah bila props
 * berubah lebih cepat daripada grid menyinkronkan diri (mis. panah ditekan beruntun): menulis balik
 * gema itu mengembalikan store ke posisi lama, grid menyinkronkan lagi ke props baru, melaporkannya,
 * dan seterusnya tanpa akhir (React "Maximum update depth exceeded"). Karena itu, di luar seret/ubah
 * ukuran, store tetap menjadi sumber kebenaran: yang ditulis hanya hasil pemadatan tata letak store
 * saat ini, dan tidak ada yang ditulis bila tata letak store sudah padat.
 */
export function layoutToWrite(stored: readonly CanvasItem[], reported: readonly CanvasItem[], interacting: boolean): CanvasItem[] | null {
  if (interacting) return sameLayout(stored, reported) ? null : reported.map((l) => ({ i: l.i, x: l.x, y: l.y, w: l.w, h: l.h }));
  const compacted = compactCanvas(stored);
  return sameLayout(stored, compacted) ? null : compacted;
}
