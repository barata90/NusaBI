import { describe, expect, it } from 'vitest';
import { compactCanvas, layoutToWrite, sameLayout, type CanvasItem } from './canvasLayout';

const card = (x: number, y = 0): CanvasItem => ({ i: 'kartu', x, y, w: 5, h: 5 });
const slicer = (x: number, y: number): CanvasItem => ({ i: 'slicer', x, y, w: 5, h: 8 });

describe('tata letak kanvas (T24)', () => {
  it('pemadatan sama dengan grid: visual yang tertimpa didorong ke bawah, dan hasilnya idempoten', () => {
    const once = compactCanvas([card(1), slicer(5, 0)]);
    expect(once).toEqual([card(1), slicer(5, 5)]);
    expect(compactCanvas(once)).toEqual(once);
  });

  it('gema grid yang tertinggal tidak menimpa store yang sudah padat', () => {
    // Store sudah di x=3 (tiga kali panah); grid masih melaporkan x=2 dari sinkronisasi sebelumnya.
    expect(layoutToWrite([card(3), slicer(5, 5)], [card(2), slicer(5, 5)], false)).toBeNull();
  });

  it('store yang bertabrakan dipadatkan dari store saat ini, bukan dari laporan grid', () => {
    const write = layoutToWrite([card(3), slicer(5, 0)], [card(2), slicer(5, 0)], false);
    expect(write).toEqual([card(3), slicer(5, 5)]);
  });

  it('tekan beruntun selalu konvergen dalam satu penulisan', () => {
    let stored = [card(0), slicer(5, 0)];
    let lagging = stored;
    for (let i = 0; i < 6; i++) {
      stored = stored.map((l) => (l.i === 'kartu' ? { ...l, x: l.x + 1 } : l));
      const write = layoutToWrite(stored, lagging, false);
      if (write) stored = write;
      // Laporan berikutnya dari grid adalah keadaan sebelumnya (tertinggal satu langkah).
      expect(layoutToWrite(stored, lagging, false)).toBeNull();
      lagging = stored;
    }
    expect(stored.find((l) => l.i === 'kartu')!.x).toBe(6);
  });

  it('saat diseret atau diubah ukurannya, laporan grid adalah keputusan pengguna', () => {
    expect(layoutToWrite([card(0), slicer(5, 0)], [card(10, 2), slicer(5, 0)], true)).toEqual([card(10, 2), slicer(5, 0)]);
    expect(layoutToWrite([card(0)], [card(0)], true)).toBeNull();
    expect(sameLayout([card(0), slicer(5, 0)], [slicer(5, 0), card(0)])).toBe(true);
  });
});
