import { describe, expect, it } from 'vitest';
import { selectionKey } from './common';
import { scaleColor, scaleDomain, scalePosition } from './colorScale';
import { buildFunnel } from './funnelData';
import { buildGauge } from './gaugeData';
import { buildHeatmap } from './heatmapData';
import { buildTreemap, treemapLevels } from './treemapData';
import { buildWaterfall } from './waterfallData';
import { CF_COLORS, CF_NEUTRAL, contrastRatio } from './theme';

/** Pembentukan data visual Sub-fase 2C-2, dibandingkan dengan hitungan manual. */

describe('waterfall', () => {
  it('total berjalan: kenaikan, penurunan, melewati nol, dan total dari engine', () => {
    // 100, -30, -120, 50 → berjalan 100, 70, -50, 0
    const m = buildWaterfall({
      rows: [
        { category: 'A', value: 100 },
        { category: 'B', value: -30 },
        { category: 'C', value: -120 },
        { category: 'D', value: 50 },
      ],
      hasGroup: false,
      total: 0,
      showTotal: true,
      subtotals: false,
      truncated: false,
    });
    expect(m.bars.map((b) => [b.kind, b.key, b.start, b.end])).toEqual([
      ['increase', 'A', 0, 100],
      ['decrease', 'B', 100, 70],
      ['decrease', 'C', 70, -50],
      ['increase', 'D', -50, 0],
      ['total', null, 0, 0],
    ]);
    expect(m.mismatch).toBeNull();
    expect(m.skipped).toEqual([]);
  });

  it('subtotal per grup = total berjalan di akhir grup; nilai grup engine dibandingkan', () => {
    const m = buildWaterfall({
      rows: [
        { group: 2023, category: 'K1', value: 10 },
        { group: 2023, category: 'K2', value: -4 },
        { group: 2024, category: 'K1', value: 7 },
        { group: 2024, category: 'K2', value: 3 },
      ],
      hasGroup: true,
      total: 16,
      groupTotals: new Map([
        [selectionKey([2023]), 6],
        [selectionKey([2024]), 11], // sengaja berbeda dari 7 + 3 = 10
      ]),
      showTotal: true,
      subtotals: true,
      truncated: false,
    });
    expect(m.bars.map((b) => [b.kind, b.key, b.start, b.end])).toEqual([
      ['increase', 'K1', 0, 10],
      ['decrease', 'K2', 10, 6],
      ['subtotal', 2023, 0, 6],
      ['increase', 'K1', 6, 13],
      ['increase', 'K2', 13, 16],
      ['subtotal', 2024, 0, 16],
      ['total', null, 0, 16],
    ]);
    expect(m.bars[2]!.groupValue).toBe(6);
    expect(m.groupMismatches).toEqual([{ group: 2024, stepsSum: 10, total: 11 }]);
    expect(m.mismatch).toBeNull();
  });

  it('subtotal dapat dimatikan, total dapat disembunyikan', () => {
    const m = buildWaterfall({
      rows: [
        { group: 'X', category: 'a', value: 1 },
        { group: 'Y', category: 'b', value: 2 },
      ],
      hasGroup: true,
      total: 3,
      showTotal: false,
      subtotals: false,
      truncated: false,
    });
    expect(m.bars.map((b) => b.kind)).toEqual(['increase', 'increase']);
  });

  it('BLANK dilewati dan dilaporkan; measure tidak aditif menghasilkan catatan selisih', () => {
    const m = buildWaterfall({
      rows: [
        { category: 'A', value: 5 },
        { category: 'B', value: null },
        { category: 'C', value: 4 },
      ],
      hasGroup: false,
      total: 7, // mis. DISTINCTCOUNT: total ≠ 5 + 4
      showTotal: true,
      subtotals: false,
      truncated: false,
    });
    expect(m.skipped).toEqual([{ category: 'B' }]);
    expect(m.mismatch).toEqual({ stepsSum: 9, total: 7 });
    // Batang total memakai nilai engine, bukan jumlah klien.
    expect(m.bars.at(-1)).toMatchObject({ kind: 'total', value: 7, start: 0, end: 7 });
  });

  it('hasil terpotong: kategori lain digabung menjadi satu langkah "Lainnya"', () => {
    const m = buildWaterfall({
      rows: [
        { category: 'A', value: 50 },
        { category: 'B', value: 30 },
      ],
      hasGroup: false,
      total: 95,
      showTotal: true,
      subtotals: false,
      truncated: true,
    });
    expect(m.bars.map((b) => [b.kind, b.start, b.end])).toEqual([
      ['increase', 0, 50],
      ['increase', 50, 80],
      ['other', 80, 95],
      ['total', 0, 95],
    ]);
    expect(m.mismatch).toBeNull();
  });
});

describe('funnel', () => {
  it('urutan mengikuti baris; persen terhadap tahap pertama dan sebelumnya', () => {
    const m = buildFunnel([
      { key: 'Kunjungan', value: 1000 },
      { key: 'Keranjang', value: 400 },
      { key: 'Bayar', value: 100 },
    ]);
    expect(m.stages.map((s) => s.key)).toEqual(['Kunjungan', 'Keranjang', 'Bayar']);
    expect(m.stages.map((s) => s.pctFirst)).toEqual([1, 0.4, 0.1]);
    expect(m.stages.map((s) => s.pctPrev)).toEqual([null, 0.4, 0.25]);
    expect(m.max).toBe(1000);
  });

  it('negatif dan BLANK dikeluarkan dan dilaporkan; nol tetap tahap', () => {
    const m = buildFunnel([
      { key: 'A', value: 10 },
      { key: 'B', value: -2 },
      { key: 'C', value: null },
      { key: 'D', value: 0 },
      { key: 'E', value: 5 },
    ]);
    expect(m.stages.map((s) => s.key)).toEqual(['A', 'D', 'E']);
    expect(m.excluded).toEqual([
      { key: 'B', value: -2, reason: 'negative', row: 1 },
      { key: 'C', value: null, reason: 'blank', row: 2 },
    ]);
    // Persen terhadap tahap sebelumnya yang bernilai 0 tidak terdefinisi.
    expect(m.stages.map((s) => s.pctPrev)).toEqual([null, 0, null]);
    expect(m.stages.map((s) => s.pctFirst)).toEqual([1, 0, 0.5]);
  });
});

describe('gauge', () => {
  it('otomatis: min 0, maks dua kali nilai, diperluas ke target', () => {
    expect(buildGauge({ value: 40 })).toMatchObject({ min: 0, max: 80, minSource: 'auto', maxSource: 'auto', valueFraction: 0.5 });
    expect(buildGauge({ value: 40, target: 100 })).toMatchObject({ min: 0, max: 100, targetFraction: 1, ofTarget: 0.4 });
    expect(buildGauge({ value: -20 })).toMatchObject({ min: -20, max: 0, valueFraction: 0 });
    expect(buildGauge({ value: 0 })).toMatchObject({ min: 0, max: 1 });
    expect(buildGauge({ value: null })).toMatchObject({ value: null, valueFraction: null, min: 0, max: 1 });
  });

  it('sumur measure didahulukan dari opsi angka; di luar rentang dilaporkan', () => {
    const g = buildGauge({ value: 150, min: 0, max: 120, target: 90, optMin: 10, optMax: 200 });
    expect(g).toMatchObject({ min: 0, max: 120, minSource: 'well', maxSource: 'well', valueOutOfRange: 'above', valueFraction: 1, targetFraction: 0.75 });
    const o = buildGauge({ value: 5, optMin: 10, optMax: 20 });
    expect(o).toMatchObject({ min: 10, max: 20, minSource: 'option', valueOutOfRange: 'below', valueFraction: 0 });
  });

  it('rentang tidak sah tidak digambar', () => {
    const g = buildGauge({ value: 5, optMin: 10, optMax: 10 });
    expect(g.invalidRange).toBe(true);
    expect(g.valueFraction).toBeNull();
  });
});

describe('treemap', () => {
  it('satu level: nilai positif digambar; nol, negatif, BLANK dilaporkan; warna mengikuti urutan kunci', () => {
    const m = buildTreemap(
      [
        { keys: ['Pakaian'], value: 30 },
        { keys: ['Elektronik'], value: 60 },
        { keys: ['Lain'], value: 0 },
        { keys: ['Retur'], value: -5 },
        { keys: ['Kosong'], value: null },
      ],
      1,
    );
    expect(m.nodes.map((n) => [n.key, n.value, n.colorIndex])).toEqual([
      ['Pakaian', 30, 1],
      ['Elektronik', 60, 0],
    ]);
    expect(m.excluded.map((e) => [e.path, e.reason])).toEqual([
      [['Lain'], 'zero'],
      [['Retur'], 'negative'],
      [['Kosong'], 'blank'],
    ]);
    expect(m.leafCount).toBe(2);
  });

  it('bertingkat: luas induk = jumlah anak; nilai induk dari engine untuk tooltip', () => {
    const m = buildTreemap(
      [
        { keys: ['E', 'Laptop'], value: 50 },
        { keys: ['E', 'Ponsel'], value: 20 },
        { keys: ['P', 'Batik'], value: 15 },
        { keys: ['P', 'Kaos'], value: -1 },
      ],
      2,
      [undefined, new Map([[selectionKey(['E']), 70], [selectionKey(['P']), 14]])],
    );
    const [e, p] = m.nodes;
    expect([e!.key, e!.value, e!.engineValue, e!.children!.map((c) => [c.key, c.value])]).toEqual(['E', 70, 70, [['Laptop', 50], ['Ponsel', 20]]]);
    // Induk P: luas 15 (Kaos negatif tidak digambar), nilai engine 14.
    expect([p!.key, p!.value, p!.engineValue]).toEqual(['P', 15, 14]);
    expect(p!.children![0]!.colorIndex).toBe(1);
    expect(m.excluded).toEqual([{ path: ['P', 'Kaos'], value: -1, reason: 'negative' }]);
  });

  it('level yang ditampilkan mengikuti drill dan "level berikutnya"', () => {
    expect(treemapLevels(0, [])).toEqual([0]);
    expect(treemapLevels(1, [{ value: 'E' }])).toEqual([1]);
    expect(treemapLevels(1, [null])).toEqual([0, 1]);
    expect(treemapLevels(2, [{ value: 'E' }, null])).toEqual([1, 2]);
  });
});

describe('heatmap', () => {
  it('kisi lengkap; kombinasi tanpa data menjadi sel BLANK; rentang dari sel yang ada', () => {
    const m = buildHeatmap(
      [
        [1, 'A', 10, 'x'],
        [1, 'B', 20, 'y'],
        [2, 'B', -5, 'z'],
        [3, 'A', 99], // baris di luar daftar kunci (terpotong) diabaikan
      ],
      [1, 2],
      ['A', 'B'],
    );
    expect(m.cells.map((c) => [m.rows[c.ri], m.cols[c.ci], c.value])).toEqual([
      [1, 'A', 10],
      [1, 'B', 20],
      [2, 'A', null],
      [2, 'B', -5],
    ]);
    expect(m.cells[1]!.extra).toEqual(['y']);
    expect(m.blankCells).toBe(1);
    expect(m.domain).toEqual({ min: -5, max: 20, mid: 0 });
  });

  it('batas baris/kolom dan nilai bukan angka dilaporkan', () => {
    const m = buildHeatmap([[1, 'A', 'teks']], [1, 2, 3], ['A', 'B'], { rows: 2, cols: 1 });
    expect(m.truncatedRows).toBe(true);
    expect(m.truncatedCols).toBe(true);
    expect(m.nonNumeric).toBe(1);
    expect(m.cells).toHaveLength(2);
  });
});

describe('skala warna', () => {
  it('posisi berurutan dan divergen (tengah di nol)', () => {
    const d = scaleDomain([-10, 0, 30])!;
    expect(d).toEqual({ min: -10, max: 30, mid: 0 });
    expect(scalePosition(-10, d, 'blue')).toBe(0);
    expect(scalePosition(30, d, 'blue')).toBe(1);
    expect(scalePosition(10, d, 'blue')).toBe(0.5);
    expect(scalePosition(-10, d, 'diverging')).toBe(0);
    expect(scalePosition(0, d, 'diverging')).toBe(0.5);
    expect(scalePosition(15, d, 'diverging')).toBe(0.75);
    expect(scalePosition(5, { min: 5, max: 5, mid: 5 }, 'blue')).toBe(0.5);
  });

  it('ujung skala sama dengan warna format kondisional; teks di atasnya kontras ≥ 4,5:1', () => {
    for (const mode of ['light', 'dark'] as const) {
      const d = { min: 0, max: 1, mid: 0.5 };
      expect(scaleColor(0, d, 'blue', mode).fill).toBe(CF_NEUTRAL[mode].scale.toLowerCase());
      expect(scaleColor(1, d, 'blue', mode).fill).toBe(CF_COLORS[mode].blue.scale.toLowerCase());
      for (let i = 0; i <= 20; i++) {
        for (const s of ['blue', 'teal', 'purple', 'diverging'] as const) {
          const c = scaleColor(i / 20, d, s, mode);
          expect(contrastRatio(c.fill, c.ink)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
