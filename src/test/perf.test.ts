import { beforeAll, describe, expect, it } from 'vitest';
import { performance } from 'node:perf_hooks';
import { tableColumns } from '../engine/import/importer';
import type { QueryResult } from '../engine/result';
import { materializeTable } from '../engine/transform/materialize';
import type { ColumnFilter } from '../model/filters';
import type { Measure, ModelSnapshot, TableMeta } from '../model/types';
import type { TopNRequest } from '../report/filterPane';
import { cardPredicate } from '../report/filterPane';
import type { FieldRef, VisualConfig, VisualType } from '../report/types';
import { tableCf } from '../visuals/cfData';
import { VisualQueryBuilder } from '../visuals/query';
import { topNFilter, topNSql } from '../visuals/topN';
import { buildInsightView } from '../insights/cards';
import { ANOMALY_PLAN } from '../insights/queries';
import { readSeriesStats } from '../insights/stats';
import { forecastSeries } from '../forecast/select';
import { forecastInput } from '../visuals/forecastData';
import { createTestDb, type TestDb } from './duckdbNode';
import { nodeEngine } from './loadReport';

/**
 * Uji performa fitur Fase 2 serta Sub-fase 3A dan 3D atas data sintetis besar di engine yang sama dengan browser (DuckDB-WASM).
 *
 * Di suite biasa dijalankan dengan 100.000 baris dan batas waktu longgar agar tidak rapuh.
 * Pengukuran penuh 1 juta baris: `npm run perf` (NUSABI_PERF_ROWS=1000000); hasilnya dicatat di
 * docs/DECISIONS.md. Setiap langkah juga memeriksa kebenaran angka terhadap agregasi SQL langsung.
 */
const ROWS = Number(process.env.NUSABI_PERF_ROWS ?? 100_000);
/** Batas per langkah: sangat longgar (mesin CI dapat jauh lebih lambat), hanya menangkap regresi besar. */
const LIMIT_MS = Math.max(20_000, (ROWS / 1_000_000) * 120_000);
const timings: Array<{ langkah: string; ms: number; query: number }> = [];

let db: TestDb;
let model: ModelSnapshot;

const col = (name: string, sqlType: string, dataType: TableMeta['columns'][number]['dataType']) => ({ name, sqlType, dataType });
const measure = (id: string, name: string, expression: string, tableId = 'jual'): Measure => ({ id, name, tableId, expression, format: { kind: 'auto' } });

function time<T>(langkah: string, fn: () => T, query = 1): T {
  const start = performance.now();
  const out = fn();
  const ms = performance.now() - start;
  timings.push({ langkah, ms: Math.round(ms), query });
  expect(ms, langkah).toBeLessThan(LIMIT_MS);
  return out;
}

/** Menjalankan semua query visual (termasuk query lanjutan) seperti useVisualData. */
function runVisual(visual: VisualConfig, filters: ColumnFilter[] = []): { results: Record<string, QueryResult>; queries: ReturnType<VisualQueryBuilder['build']> } {
  const builder = new VisualQueryBuilder(model);
  return time(`visual ${visual.type}${visual.title ? ` (${visual.title})` : ''}`, () => {
    const queries = builder.build(visual, filters, undefined);
    let results: Record<string, QueryResult> = Object.fromEntries(
      Object.entries(queries.plans).map(([k, p]) => {
        const start = performance.now();
        const r = db.run(p.sql);
        if (process.env.NUSABI_PERF_DETAIL) console.log(`    ${Math.round(performance.now() - start)} ms  ${visual.type}.${k}`);
        return [k, r];
      }),
    );
    const more = queries.followUp?.(results) ?? {};
    results = { ...results, ...Object.fromEntries(Object.entries(more).map(([k, p]) => [k, db.run(p.sql)])) };
    return { results, queries };
  });
}

const ref = (tableId: string, column: string): FieldRef => ({ kind: 'column', tableId, column });
const m = (measureId: string): FieldRef => ({ kind: 'measure', measureId });
const visual = (type: VisualType, fields: VisualConfig['fields'], options: VisualConfig['options'] = {}, extra: Partial<VisualConfig> = {}): VisualConfig => ({
  id: `v_${type}`,
  type,
  layout: { x: 0, y: 0, w: 8, h: 8 },
  fields,
  options,
  ...extra,
});

beforeAll(async () => {
  db = await createTestDb();
  db.run(`CREATE TABLE pf_kalender AS SELECT CAST(d AS DATE) AS tanggal, year(d) AS tahun, month(d) AS bulan, monthname(d) AS nama_bulan
    FROM range(DATE '2022-01-01', DATE '2025-01-01', INTERVAL 1 DAY) t(d)`);
  db.run(`CREATE TABLE pf_produk AS SELECT i AS id_produk, 'Produk ' || i AS nama, 'Kategori ' || (i % 8) AS kategori, 'Sub ' || (i % 40) AS sub FROM range(1, 201) t(i)`);
  db.run(`CREATE TABLE pf_toko AS SELECT i AS id_toko, 'Kota ' || (i % 25) AS kota, 'Pulau ' || (i % 6) AS pulau FROM range(1, 101) t(i)`);
  db.run(`CREATE TABLE pf_jual_mentah AS SELECT i AS id,
      CAST(DATE '2022-01-01' + CAST(hash(i) % 1096 AS INTEGER) AS DATE) AS tanggal,
      CAST(1 + hash(i * 7) % 200 AS INTEGER) AS id_produk,
      CAST(1 + hash(i * 13) % 100 AS INTEGER) AS id_toko,
      CAST(1 + hash(i * 17) % 5 AS INTEGER) AS jumlah,
      CAST(hash(i * 19) % 100000 AS DOUBLE) / 100 AS harga
    FROM range(${ROWS}) t(i)`);
  const jual: TableMeta = {
    id: 'jual',
    name: 'Penjualan',
    sqlName: 'pf_jual',
    rawSqlName: 'pf_jual_mentah',
    rowCount: ROWS,
    source: { format: 'csv', fileName: 'jual.csv' },
    columns: [],
    rawColumns: await tableColumns(db, 'pf_jual_mentah'),
    steps: [
      { id: 's1', enabled: true, kind: 'filterRows', combine: 'and', conditions: [{ column: 'jumlah', op: 'gte', value: 2 }] },
      { id: 's2', enabled: true, kind: 'addColumn', name: 'nilai', expression: '[harga] * [jumlah]' },
    ],
  };
  model = {
    tables: [
      { id: 'kal', name: 'Kalender', sqlName: 'pf_kalender', rowCount: 1096, source: { format: 'csv', fileName: 'k.csv' }, dateTable: { column: 'tanggal' }, sortBy: { nama_bulan: 'bulan' }, columns: [col('tanggal', 'DATE', 'date'), col('tahun', 'BIGINT', 'integer'), col('bulan', 'BIGINT', 'integer'), col('nama_bulan', 'VARCHAR', 'text')] },
      { id: 'prod', name: 'Produk', sqlName: 'pf_produk', rowCount: 200, source: { format: 'csv', fileName: 'p.csv' }, columns: [col('id_produk', 'BIGINT', 'integer'), col('nama', 'VARCHAR', 'text'), col('kategori', 'VARCHAR', 'text'), col('sub', 'VARCHAR', 'text')] },
      { id: 'toko', name: 'Toko', sqlName: 'pf_toko', rowCount: 100, source: { format: 'csv', fileName: 't.csv' }, columns: [col('id_toko', 'BIGINT', 'integer'), col('kota', 'VARCHAR', 'text'), col('pulau', 'VARCHAR', 'text')] },
      jual,
    ],
    relationships: [
      { id: 'r1', fromTableId: 'jual', fromColumn: 'tanggal', toTableId: 'kal', toColumn: 'tanggal', active: true },
      { id: 'r2', fromTableId: 'jual', fromColumn: 'id_produk', toTableId: 'prod', toColumn: 'id_produk', active: true },
      { id: 'r3', fromTableId: 'jual', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
    ],
    measures: [
      measure('m_s', 'Sales', 'SUM(Penjualan[nilai])'),
      measure('m_n', 'Transaksi', 'COUNTROWS(Penjualan)'),
      measure('m_ytd', 'Sales YTD', 'TOTALYTD([Sales], Kalender[tanggal])'),
      measure('m_ly', 'Sales LY', 'CALCULATE([Sales], SAMEPERIODLASTYEAR(Kalender[tanggal]))'),
      measure('m_yoy', 'YoY', 'VAR ly = [Sales LY] RETURN IF(ISBLANK([Sales]), BLANK(), DIVIDE([Sales] - ly, ly))'),
      measure('m_avg', 'Rata-rata Bulanan', 'AVERAGEX(VALUES(Kalender[nama_bulan]), [Sales])'),
      measure('m_share', 'Porsi', 'DIVIDE([Sales], CALCULATE([Sales], ALLSELECTED()))'),
    ],
  };
  const start = performance.now();
  const outcome = await materializeTable(nodeEngine(db), jual, model.tables);
  const ms = performance.now() - start;
  timings.push({ langkah: 'transformasi: filter baris + kolom kalkulasi (materialisasi)', ms: Math.round(ms), query: 1 });
  expect(ms).toBeLessThan(LIMIT_MS);
  model.tables = model.tables.map((t) => (t.id === 'jual' ? { ...t, ...outcome.patch } : t));
}, 600_000);

describe(`performa fitur Fase 2 (${ROWS.toLocaleString('id-ID')} baris)`, () => {
  it('transformasi: jumlah baris dan kolom kalkulasi sama dengan SQL langsung', () => {
    const direct = db.run(`SELECT COUNT(*), SUM(harga * jumlah) FROM pf_jual_mentah WHERE jumlah >= 2`).rows[0]!;
    const result = db.run(`SELECT COUNT(*), SUM(nilai) FROM pf_jual`).rows[0]!;
    expect(result[0]).toBe(direct[0]);
    expect(result[1] as number).toBeCloseTo(direct[1] as number, 4);
  });

  it('time intelligence: YTD, tahun lalu, YoY (VAR), dan context transition per bulan', () => {
    const { results } = runVisual(
      visual('column', { axis: [ref('kal', 'tahun')], values: [m('m_s'), m('m_ytd'), m('m_ly'), m('m_yoy'), m('m_avg')] }, { sort: 'axisAsc' }, { title: 'TI' }),
    );
    const direct = Object.fromEntries(db.run(`SELECT year(tanggal), SUM(nilai) FROM pf_jual GROUP BY 1`).rows.map((r) => [r[0], r[1]]));
    const row2024 = results.main!.rows.find((r) => r[0] === 2024)!;
    expect(row2024[1] as number).toBeCloseTo(direct[2024] as number, 4);
    // YTD baris tahun = total tahun itu; tahun lalu = total 2023.
    expect(row2024[2] as number).toBeCloseTo(direct[2024] as number, 4);
    expect(row2024[3] as number).toBeCloseTo(direct[2023] as number, 4);
    // Rata-rata bulanan = total tahun / 12 (semua bulan berisi data).
    expect(row2024[5] as number).toBeCloseTo((direct[2024] as number) / 12, 4);
  });

  it('YTD harian (365 baris visual × himpunan tanggal)', () => {
    const { results } = runVisual(
      visual('line', { axis: [ref('kal', 'tanggal')], values: [m('m_ytd')] }, { sort: 'axisAsc', maxCategories: 1100 }, { title: 'YTD harian' }),
      [{ target: { tableId: 'kal', column: 'tahun' }, predicate: { kind: 'in', values: [2024] } }],
    );
    const last = results.main!.rows.at(-1)!;
    const direct = db.run(`SELECT SUM(nilai) FROM pf_jual WHERE year(tanggal) = 2024`).rows[0]![0] as number;
    expect(last[1] as number).toBeCloseTo(direct, 4);
  });

  it('visual baru: waterfall, treemap bertingkat, heatmap (urut nama bulan), funnel, gauge', () => {
    const wf = runVisual(visual('waterfall', { category: [ref('prod', 'kategori')], group: [ref('toko', 'pulau')], values: [m('m_s')] }, { subtotals: true, showTotal: true }));
    const total = db.run(`SELECT SUM(nilai) FROM pf_jual`).rows[0]![0] as number;
    expect(wf.results.total!.rows[0]![0] as number).toBeCloseTo(total, 4);
    runVisual(visual('treemap', { category: [ref('prod', 'kategori'), ref('prod', 'sub'), ref('prod', 'nama')], values: [m('m_s')] }));
    const hm = runVisual(visual('heatmap', { rows: [ref('kal', 'nama_bulan')], columns: [ref('prod', 'kategori')], values: [m('m_s')] }));
    // Sort by column: baris heatmap urut Januari … Desember.
    expect(hm.results.main!.rows[0]![0]).toBe('January');
    runVisual(visual('funnel', { category: [ref('toko', 'pulau')], values: [m('m_n')] }));
    runVisual(visual('gauge', { values: [m('m_s')] }));
    runVisual(visual('pie', { category: [ref('prod', 'nama')], values: [m('m_s')] }, { others: { mode: 'topN', n: 5 } }));
  });

  it('matriks dengan subtotal dan format kondisional (gradasi dari measure lain)', () => {
    const v = visual(
      'matrix',
      { rows: [ref('prod', 'kategori'), ref('prod', 'sub')], columns: [ref('kal', 'tahun')], values: [m('m_s')] },
      { totals: true },
      { conditionalFormats: [{ id: 'cf', target: m('m_s'), basis: m('m_share'), kind: 'gradient', gradient: { min: { kind: 'auto' }, max: { kind: 'auto' }, colors: ['gray', 'blue'], blank: 'none' } }] },
    );
    const { results } = runVisual(v);
    expect(Object.keys(results).some((k) => k.startsWith('cf:'))).toBe(true);
  });

  it('panel Filter: tanggal relatif + Top N pada tabel, lalu format kondisional di klien', () => {
    const builder = new VisualQueryBuilder(model);
    const card = { id: 'c', field: { tableId: 'kal', column: 'tanggal' }, filter: { kind: 'relativeDate', period: 'last', n: 6, unit: 'month', includeToday: true, anchor: '2024-12-31' } } as const;
    const pred = cardPredicate(card, '2024-12-31')!;
    const base: ColumnFilter[] = [{ target: card.field, predicate: pred }];
    const req: TopNRequest = { cardId: 'top', target: { tableId: 'prod', column: 'nama' }, direction: 'top', n: 50, by: m('m_s') };
    const topRows = time('panel Filter: Top N 50 produk dalam 6 bulan terakhir', () => db.run(topNSql(builder, req, base)).rows);
    expect(topRows.length).toBeGreaterThanOrEqual(50);
    const filters = [...base, topNFilter(req, topRows)];
    const v = visual(
      'table',
      { columns: [ref('prod', 'nama'), ref('toko', 'kota')], values: [m('m_s'), m('m_n')] },
      { totals: true },
      { conditionalFormats: [{ id: 'cf', target: m('m_s'), kind: 'rules', rules: [{ op: 'gte', value: 50, color: 'green', icon: 'up' }, { op: 'lt', value: 50, color: 'red', icon: 'down' }], thresholds: 'percent' }] },
    );
    const { results, queries } = runVisual(v, filters);
    expect(results.main!.rows.length).toBeGreaterThan(100);
    const cf = time('format kondisional: evaluasi aturan di klien', () => tableCf(v, queries, results, 'light', 5000), 0);
    expect(cf).not.toBeNull();
  });

  it('Sub-fase 3A: visual Insight (deret bulanan, 3 dimensi, penyumbang) dan deteksi anomali harian', () => {
    const ins = runVisual(
      visual('insight', { values: [m('m_s')], axis: [ref('kal', 'tanggal')], category: [ref('prod', 'kategori'), ref('toko', 'pulau'), ref('prod', 'nama')] }, {}, { title: 'Insight' }),
    );
    const view = buildInsightView(ins.queries.insight!, ins.results);
    const months = db.run(`SELECT year(tanggal), month(tanggal), SUM(nilai) FROM pf_jual GROUP BY 1, 2 ORDER BY 1, 2`).rows;
    expect(view.series!.points).toHaveLength(months.length);
    view.series!.points.forEach((p, i) => expect(p.value).toBeCloseTo(months[i]![2] as number, 4));
    const drivers = view.cards.find((c) => c.kind === 'drivers');
    expect(drivers?.kind === 'drivers' && !drivers.pending && drivers.dims.every((d) => d.additive)).toBe(true);
    const line = runVisual(visual('line', { axis: [ref('kal', 'tanggal')], values: [m('m_n')] }, { sort: 'axisAsc', maxCategories: 1100, anomaly: { enabled: true, window: 7 } }, { title: 'anomali harian' }));
    const days = db.run(`SELECT COUNT(DISTINCT tanggal) FROM pf_jual`).rows[0]![0];
    expect(readSeriesStats(line.results[ANOMALY_PLAN]!, 1).points).toHaveLength(days as number);
  });

  it('Sub-fase 3D: peramalan otomatis deret harian (14 kandidat, validasi silang 5 lipatan)', () => {
    const line = runVisual(visual('line', { axis: [ref('kal', 'tanggal')], values: [m('m_s')] }, { sort: 'axisAsc', maxCategories: 1100, forecast: { enabled: true, horizon: 28 } }, { title: 'peramalan harian' }));
    const input = forecastInput(line.queries, line.results);
    if (input?.status !== 'ok') throw new Error(`peramalan: ${input?.status}`);
    const days = db.run(`SELECT COUNT(DISTINCT tanggal) FROM pf_jual`).rows[0]![0];
    expect(input.values).toHaveLength(days as number);
    expect(input.settings.season).toBe(7);
    // Dihitung di Web Worker pada aplikasi; di sini diukur langsung (tanpa query).
    const result = time(`peramalan ${input.values.length} titik harian, musim 7`, () => forecastSeries(input.values, input.settings), 0);
    expect(result.status).toBe('ok');
    expect(result.candidates.filter((c) => c.cv)).toHaveLength(14);
    expect(result.points).toHaveLength(28);
  });

  it('ringkasan waktu', () => {
    // Dicetak agar hasil `npm run perf` dapat dicatat di DECISIONS.md.
    console.log(`\nPerforma ${ROWS.toLocaleString('id-ID')} baris (ms):\n${timings.map((t) => `  ${String(t.ms).padStart(7)}  ${t.langkah}`).join('\n')}`);
    expect(timings.length).toBeGreaterThan(9);
  });
});
