import { describe, expect, it } from 'vitest';
import { drillDown, drillUp, nextLevel, toggleCrossFilter } from './interactions';

const kota = { tableId: 'toko', column: 'kota' };
const tahun = { tableId: 'p', column: 'tgl', datePart: 'year' as const };

describe('cross-filter', () => {
  it('klik memilih, klik ulang membatalkan', () => {
    const a = toggleCrossFilter(null, 'v1', [kota], ['Medan'], false);
    expect(a).toEqual({ sourceVisualId: 'v1', tuples: [['Medan']], filters: [{ target: kota, values: ['Medan'] }] });
    expect(toggleCrossFilter(a, 'v1', [kota], ['Medan'], false)).toBeNull();
  });

  it('Ctrl+klik menambah pilihan', () => {
    const a = toggleCrossFilter(null, 'v1', [kota], ['Medan'], false);
    const b = toggleCrossFilter(a, 'v1', [kota], ['Jakarta'], true);
    expect(b!.filters[0]!.values).toEqual(['Medan', 'Jakarta']);
    const c = toggleCrossFilter(b, 'v1', [kota], ['Medan'], true);
    expect(c!.filters[0]!.values).toEqual(['Jakarta']);
  });

  it('pilihan dari visual lain menggantikan pilihan sebelumnya', () => {
    const a = toggleCrossFilter(null, 'v1', [kota], ['Medan'], false);
    const b = toggleCrossFilter(a, 'v2', [tahun], [2024], true);
    expect(b).toEqual({ sourceVisualId: 'v2', tuples: [[2024]], filters: [{ target: tahun, values: [2024] }] });
  });

  it('tuple dua kunci (sumbu + legenda)', () => {
    const a = toggleCrossFilter(null, 'v1', [tahun, kota], [2024, null], false);
    expect(a!.filters).toEqual([
      { target: tahun, values: [2024] },
      { target: kota, values: [null] },
    ]);
  });
});

describe('drill', () => {
  it('turun, level berikutnya, dan naik', () => {
    const d1 = drillDown({ level: 0, path: [] }, 2024);
    expect(d1).toEqual({ level: 1, path: [{ value: 2024 }] });
    const d2 = nextLevel(d1);
    expect(d2).toEqual({ level: 2, path: [{ value: 2024 }, null] });
    expect(drillUp(d2)).toEqual({ level: 1, path: [{ value: 2024 }] });
    expect(drillUp(d1)).toBeNull();
  });
});
