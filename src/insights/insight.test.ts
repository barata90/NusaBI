import { beforeAll, describe, expect, it } from 'vitest';
import { translate } from '../i18n';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ModelSnapshot } from '../model/types';
import type { FieldRef, VisualConfig } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { referenceSeries } from '../test/robustReference';
import { TI_MODEL, TI_SQL } from '../test/timeFixtures';
import { formatValue } from '../visuals/format';
import { VisualQueryBuilder, VisualQueryError, type RuntimeOptions } from '../visuals/query';
import { buildInsightView } from './cards';
import { ANOMALY_PLAN, insightGrain } from './queries';
import { readSeriesStats } from './stats';
import { cardText, noteText, periodLabel, type InsightTextEnv } from './text';

/**
 * Visual Insight dan deteksi anomali grafik atas fixture *time intelligence* (angka bulanan di
 * `timeFixtures.ts`): 2023 = 100, 207, 311, 400, 500, 600, 700, 800, 900, 1000, 1100, 1217;
 * 2024 = 1019, 2012, 3013, 4000, …, 12000. Toko B hanya ada di Feb/Mar/Des 2023 dan Jan–Mar 2024.
 */
const MONTHLY = [100, 207, 311, 400, 500, 600, 700, 800, 900, 1000, 1100, 1217, 1019, 2012, 3013, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000];

let db: TestDb;
const model: ModelSnapshot = {
  ...TI_MODEL,
  measures: [...TI_MODEL.measures, { id: 'm_avg', name: 'Rata-rata', tableId: 'pj', expression: 'AVERAGE(Penjualan[nilai])', format: { kind: 'auto' } }, { id: 'm_txt', name: 'Teks', tableId: 'pj', expression: 'SELECTEDVALUE(Toko[nama], "x")', format: { kind: 'auto' } }],
};

beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of TI_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const mea = (measureId: string): FieldRef => ({ kind: 'measure', measureId });
const tanggal = (datePart?: 'year' | 'quarter' | 'month' | 'day'): FieldRef => ({ kind: 'column', tableId: 'kal', column: 'tanggal', ...(datePart ? { datePart } : {}) });
const toko: FieldRef = { kind: 'column', tableId: 'toko', column: 'nama' };

function visual(fields: VisualConfig['fields'], options: VisualConfig['options'] = {}, type: VisualConfig['type'] = 'insight'): VisualConfig {
  return { id: 'v', type, layout: { x: 0, y: 0, w: 10, h: 10 }, fields, options };
}

function run(v: VisualConfig, runtime: RuntimeOptions = {}) {
  const builder = new VisualQueryBuilder(model);
  const queries = builder.build(v, [], undefined, runtime);
  const results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, p]) => [k, db.run(p.sql)]));
  const more = queries.followUp?.(results) ?? {};
  for (const [k, p] of Object.entries(more)) results[k] = db.run(p.sql);
  return { queries, results };
}

const env: InsightTextEnv = {
  t: (k, p) => translate('id', k, p),
  locale: 'id-ID',
  value: (v) => formatValue(v, 'decimal', 'id-ID', { kind: 'number', decimals: 0 }),
  period: (keys) => (typeof keys[0] === 'number' && typeof keys[1] === 'number' ? `${keys[1]}/${keys[0]}` : String(keys[0])),
  dimName: () => 'Toko',
  dimValue: (_, v) => String(v ?? '(Kosong)'),
};

describe('visual Insight: query dan kartu', () => {
  it('satuan periode: pilihan eksplisit, bagian tanggal terdalam, atau bulan', () => {
    expect(insightGrain([tanggal('year'), tanggal('quarter'), tanggal('month')], undefined)).toBe('month');
    expect(insightGrain([tanggal('year'), tanggal('quarter')], undefined)).toBe('quarter');
    expect(insightGrain([tanggal()], undefined)).toBe('month');
    expect(insightGrain([tanggal('day')], undefined)).toBe('day');
    expect(insightGrain([tanggal('month')], 'year')).toBe('year');
    expect(insightGrain([], undefined)).toBe('month');
  });

  it('deret bulanan dari engine sama dengan total bulanan manual; statistik sama dengan acuan', () => {
    const { queries, results } = run(visual({ values: [mea('m_sales')], axis: [tanggal()], category: [toko] }));
    expect(queries.insight!.time!.grain).toBe('month');
    expect(queries.mainKeys.map((k) => k.datePart)).toEqual(['year', 'month']);
    const s = readSeriesStats(results.series!, 2);
    expect(s.points.map((p) => p.value)).toEqual(MONTHLY);
    expect(s.points[0]!.keys).toEqual([2023, 1]);
    expect(s.points[23]!.keys).toEqual([2024, 12]);
    // Periode tahun lalu dari deret itu sendiri.
    expect(s.points[12]!.lastYear).toBe(100);
    expect(s.points[23]!.lastYear).toBe(1217);
    const ref = referenceSeries(MONTHLY, { threshold: 3.5, window: 5 });
    s.points.forEach((p, i) => {
      expect(p.z).toBeCloseTo(ref[i]!.z, 9);
      expect(p.anomaly).toBe(ref[i]!.anomaly);
      expect(p.bigChange).toBe(ref[i]!.big);
    });
    expect(results.total!.rows[0]![0]).toBe(MONTHLY.reduce((a, b) => a + b, 0));
  });

  it('kartu periode terakhir dan penyumbang perubahan Nov → Des 2024 (bawaan)', () => {
    const { queries, results } = run(visual({ values: [mea('m_sales')], axis: [tanggal()], category: [toko] }));
    const view = buildInsightView(queries.insight!, results);
    expect(view.pair).toMatchObject({ from: { keys: [2024, 11], value: 11000 }, to: { keys: [2024, 12], value: 12000 }, focused: false });
    const latest = view.cards.find((c) => c.kind === 'latest');
    expect(latest).toMatchObject({ to: { value: 12000 }, from: { value: 11000 }, lastYear: { keys: [2023, 12], value: 1217 } });
    const drivers = view.cards.find((c) => c.kind === 'drivers');
    expect(drivers?.kind).toBe('drivers');
    if (drivers?.kind !== 'drivers') return;
    expect(drivers.total).toBe(1000);
    expect(drivers.dims).toHaveLength(1);
    expect(drivers.pending).toBe(false);
    expect(drivers.dims[0]).toMatchObject({ dim: 0, topShare: 1, additive: true, sumDelta: 1000, count: 1, rows: [{ key: 'Toko A', from: 11000, to: 12000, delta: 1000, share: 1 }] });
    // Dua toko saja: pencilan kategori tidak dinilai (minimal 5 nilai).
    expect(view.notes).toContainEqual({ kind: 'fewCategories', dim: 0, n: 2, min: 5 });
    const text = cardText(latest!, queries.insight!, { seriesN: 24, residual: view.series!.residual, change: view.series!.change }, env);
    expect(text.title).toBe('12/2024: 12.000');
    expect(text.lines).toEqual(['Dibanding 11/2024 (11.000): naik 9,1% (+1.000).', 'Dibanding 12/2023 (1.217): naik 886,0% (+10.783).']);
    expect(text.tone).toBe('up');
  });

  it('"Jelaskan" periode Jan 2024: Toko A −200 (101,0% dari selisih −198), Toko B berlawanan arah', () => {
    const { queries, results } = run(visual({ values: [mea('m_sales')], axis: [tanggal()], category: [toko] }), { insightFocus: [2024, 1] });
    const view = buildInsightView(queries.insight!, results);
    expect(view.pair).toMatchObject({ from: { keys: [2023, 12] }, to: { keys: [2024, 1] }, focused: true });
    const drivers = view.cards.find((c) => c.kind === 'drivers');
    if (drivers?.kind !== 'drivers') throw new Error('kartu penyumbang tidak ada');
    expect(drivers.total).toBe(1019 - 1217);
    const d = drivers.dims[0]!;
    expect(d.rows).toEqual([{ key: 'Toko A', from: 1200, to: 1000, delta: -200, share: -200 / -198 }]);
    expect(d.sumDelta).toBe(-198);
    expect(d.additive).toBe(true);
    const text = cardText(drivers, queries.insight!, { seriesN: 24, residual: null, change: null }, env);
    expect(text.title).toBe('Penyumbang perubahan 12/2023 → 1/2024');
    expect(text.lines).toEqual(['Total turun 16,3% (−198): dari 1.217 menjadi 1.019.', 'Menurut Toko: Toko A −200 (101,0%).']);
    // Fokus yang tidak ada di deret: kembali ke periode terakhir.
    const other = run(visual({ values: [mea('m_sales')], axis: [tanggal()], category: [toko] }), { insightFocus: [2030, 1] });
    expect(buildInsightView(other.queries.insight!, other.results).pair?.focused).toBe(false);
  });

  it('measure tidak aditif (rata-rata): jumlah selisih per toko berbeda dari selisih total dan dilaporkan', () => {
    const { queries, results } = run(visual({ values: [mea('m_avg')], axis: [tanggal()], category: [toko] }), { insightFocus: [2024, 1] });
    const view = buildInsightView(queries.insight!, results);
    const drivers = view.cards.find((c) => c.kind === 'drivers');
    if (drivers?.kind !== 'drivers') throw new Error('kartu penyumbang tidak ada');
    // Des 2023: A 1200, B 17 → rata-rata 608,5; Jan 2024: A 1000, B 19 → 509,5; selisih −99.
    expect(drivers.total).toBe(509.5 - 608.5);
    expect(drivers.dims[0]!.sumDelta).toBe(-200 + 2);
    expect(drivers.dims[0]!.additive).toBe(false);
    const text = cardText(drivers, queries.insight!, { seriesN: 24, residual: null, change: null }, env);
    expect(text.lines).toContain('Toko: jumlah selisih semua nilai (−198) berbeda dari selisih total (−99) karena measure tidak aditif; porsi tetap dihitung terhadap selisih total.');
  });

  it('satuan kuartal dan tahun', () => {
    const q = run(visual({ values: [mea('m_sales')], axis: [tanggal()] }, { insight: { grain: 'quarter' } }));
    const qs = readSeriesStats(q.results.series!, 2);
    expect(qs.points.map((p) => p.value)).toEqual([618, 1500, 2400, 3317, 6044, 15000, 24000, 33000]);
    expect(qs.points[4]!.lastYear).toBe(618);
    const view = buildInsightView(q.queries.insight!, q.results);
    expect(view.notes).toContainEqual({ kind: 'shortSeries', n: 8, min: 10 });
    expect(view.notes).toContainEqual({ kind: 'noDims' });
    const y = run(visual({ values: [mea('m_sales')], axis: [tanggal()] }, { insight: { grain: 'year' } }));
    expect(readSeriesStats(y.results.series!, 1).points.map((p) => [p.keys[0], p.value])).toEqual([
      [2023, 7835],
      [2024, 78044],
    ]);
  });

  it('kolom bukan tanggal di sumur Waktu: deret menurut nilai kolom tanpa satuan periode', () => {
    const { queries, results } = run(visual({ values: [mea('m_sales')], axis: [{ kind: 'column', tableId: 'kal', column: 'bulan' }] }));
    expect(queries.insight!.time).toMatchObject({ grain: null });
    expect(queries.insight!.time!.period).toBeUndefined();
    const s = readSeriesStats(results.series!, 1);
    expect(s.points.map((p) => p.keys[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(s.points[0]!.value).toBe(100 + 1019);
    expect(s.points.every((p) => p.gap === null && p.lastYear === null)).toBe(true);
  });

  it('tanpa sumur Waktu: hanya total dan dimensi; measure teks ditolak', () => {
    const { queries, results } = run(visual({ values: [mea('m_sales')], category: [toko] }));
    expect(Object.keys(queries.plans).sort()).toEqual(['cat:0', 'total']);
    const view = buildInsightView(queries.insight!, results);
    expect(view.notes[0]).toEqual({ kind: 'noTime' });
    expect(view.empty).toBe(false);
    expect(() => new VisualQueryBuilder(model).build(visual({ values: [mea('m_txt')], axis: [tanggal()] }), [], undefined)).toThrow(VisualQueryError);
  });

  it('teks catatan dan label periode', () => {
    expect(noteText({ kind: 'shortSeries', n: 8, min: 10 }, env)).toBe('Deret hanya 8 periode bernilai; anomali dan perubahan besar dinilai mulai 10 periode.');
    expect(noteText({ kind: 'blankPeriods', rows: 2, value: null }, env)).toBe('2 baris berperiode kosong (BLANK) tidak masuk deret.');
    expect(noteText({ kind: 'seriesTooLong', limit: 5000 }, env)).toContain('lebih dari 5.000 periode');
    const t = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('id', k, p);
    const time = (grain: 'month' | 'quarter' | 'year' | 'day' | null) => ({ keys: [], column: { ref: tanggal(), name: 'tanggal', role: 'key' as const, dataType: 'date' as const }, grain });
    const keyText = (v: Scalar) => String(v);
    expect(periodLabel([2024, 12], time('month'), 'id-ID', t, keyText)).toBe('Des 2024');
    expect(periodLabel([2024, 4], time('quarter'), 'id-ID', t, keyText)).toBe('K4 2024');
    expect(periodLabel([2024], time('year'), 'id-ID', t, keyText)).toBe('2024');
    expect(periodLabel(['2024-03-01'], time('day'), 'id-ID', t, keyText)).toBe('2024-03-01');
  });
});

describe('deteksi anomali grafik garis/area', () => {
  it('query anomali atas measure pertama menurut urutan sumbu, apa pun urutan tampilan', () => {
    const v = visual({ axis: [{ kind: 'column', tableId: 'kal', column: 'tanggal' }], values: [mea('m_sales')] }, { anomaly: { enabled: true }, sort: 'valueDesc' }, 'line');
    const { queries, results } = run(v);
    expect(queries.anomaly).toEqual({ options: { threshold: 3.5, window: 5 } });
    const s = readSeriesStats(results[ANOMALY_PLAN]!, 1);
    // 31 tanggal bertransaksi, urut naik.
    expect(s.points).toHaveLength(31);
    expect(s.points.map((p) => p.keys[0])).toEqual([...s.points.map((p) => p.keys[0])].sort());
    expect(s.points.map((p) => p.value).reduce((a, b) => a + b, 0)).toBe(7835 + 78044);
  });

  it('legenda terisi atau measure bukan angka: tidak dijalankan, alasan dicatat', () => {
    const legend = run(visual({ axis: [tanggal('month')], legend: [toko], values: [mea('m_sales')] }, { anomaly: { enabled: true } }, 'line'));
    expect(legend.queries.anomaly).toMatchObject({ unavailable: 'legend' });
    expect(legend.queries.plans[ANOMALY_PLAN]).toBeUndefined();
    const text = run(visual({ axis: [tanggal('month')], values: [mea('m_txt')] }, { anomaly: { enabled: true } }, 'area'));
    expect(text.queries.anomaly).toMatchObject({ unavailable: 'nonNumeric' });
    const off = run(visual({ axis: [tanggal('month')], values: [mea('m_sales')] }, { anomaly: { enabled: false } }, 'line'));
    expect(off.queries.anomaly).toBeUndefined();
    const column = run(visual({ axis: [tanggal('month')], values: [mea('m_sales')] }, { anomaly: { enabled: true } }, 'column'));
    expect(column.queries.anomaly).toBeUndefined();
  });
});
