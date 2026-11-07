import { describe, expect, it } from 'vitest';
import { drillDown, drillDownPath, drillUp, levelAssignments, nextLevel, toggleCrossFilter } from './interactions';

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

describe('drill dari titik dengan beberapa level (treemap bertingkat)', () => {
  const visual = {
    id: 'tm',
    type: 'treemap' as const,
    layout: { x: 0, y: 0, w: 4, h: 4 },
    fields: {
      category: [
        { kind: 'column' as const, tableId: 'p', column: 'kategori' },
        { kind: 'column' as const, tableId: 'p', column: 'sub' },
        { kind: 'column' as const, tableId: 'p', column: 'nama' },
      ],
    },
    options: {},
  };
  const kat = { tableId: 'p', column: 'kategori' };
  const sub = { tableId: 'p', column: 'sub' };

  it('kunci kolom hierarki dipetakan ke levelnya; kolom lain diabaikan', () => {
    expect(
      levelAssignments(visual, [
        { target: sub, value: 'Laptop' },
        { target: kat, value: 'E' },
        { target: { tableId: 'x', column: 'y' }, value: 1 },
      ]),
    ).toEqual([
      { level: 1, value: 'Laptop' },
      { level: 0, value: 'E' },
    ]);
  });

  it('"level berikutnya" lalu klik daun: jalur induk ikut diisi', () => {
    const drill = nextLevel({ level: 0, path: [] });
    expect(drillDownPath(drill, [{ level: 1, value: 'Laptop' }, { level: 0, value: 'E' }])).toEqual({ level: 2, path: [{ value: 'E' }, { value: 'Laptop' }] });
    // Klik persegi induk (level 0) saat level aktif 1: bukan drill.
    expect(drillDownPath(drill, [{ level: 0, value: 'E' }])).toBeNull();
    // Sama dengan drillDown biasa untuk satu level.
    expect(drillDownPath({ level: 0, path: [] }, [{ level: 0, value: 'E' }])).toEqual(drillDown({ level: 0, path: [] }, 'E'));
  });
});
