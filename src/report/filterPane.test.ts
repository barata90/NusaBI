import { beforeAll, describe, expect, it } from 'vitest';
import type { ColumnFilter, FieldTarget, Scalar } from '../model/filters';
import { renderPredicate } from '../model/filters';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import { VisualQueryBuilder } from '../visuals/query';
import { TopNError, topNFilter, topNSql } from '../visuals/topN';
import { filtersForVisual } from './filterContext';
import { allowedKinds, cardActive, cardPredicate, paneFilters, relativeDateRange, topNRequests } from './filterPane';
import type { FilterCard, FilterSpec, Page, VisualConfig } from './types';

/**
 * Panel Filter diuji atas fixture Fase 1 (src/test/fixtures.ts). Penjualan:
 * id1 2024-01-15 Laptop/Elektronik Jakarta qty 2 nilai 20; id2 2024-01-20 Ponsel/Elektronik Jakarta 1 → 5;
 * id3 2024-02-10 Kemeja/Pakaian Surabaya 5 → 10; id4 2024-04-05 Laptop Medan 1 → 10;
 * id5 2023-12-31 Ponsel Surabaya 3 → 15; id6 2024-02-11 produk yatim (kategori BLANK) Jakarta 1 → 7;
 * id7 2024-03-01 Kemeja, toko NULL (kota BLANK), qty 2, nilai NULL. Total semua = 67.
 */
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of FIXTURE_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const T = {
  kategori: { tableId: 'produk', column: 'kategori' },
  nama: { tableId: 'produk', column: 'nama' },
  kota: { tableId: 'toko', column: 'kota' },
  qty: { tableId: 'penjualan', column: 'qty' },
  tanggal: { tableId: 'penjualan', column: 'tanggal' },
  idToko: { tableId: 'penjualan', column: 'id_toko' },
} satisfies Record<string, FieldTarget>;

const builder = new VisualQueryBuilder(MODEL);
const sales = { kind: 'measure', measureId: 'm_sales' } as const;
const rowsMeasure = { kind: 'measure', measureId: 'm_rows' } as const;
let n = 0;
const card = (field: FieldTarget, filter: FilterSpec, extra: Partial<FilterCard> = {}): FilterCard => ({ id: `f${++n}`, field, filter, ...extra });
const card1: VisualConfig = { id: 'c1', type: 'card', layout: { x: 0, y: 0, w: 4, h: 4 }, fields: { values: [sales] }, options: {} };
const page = (filters: FilterCard[] = [], visuals: VisualConfig[] = [card1]): Page => ({ id: 'p1', name: 'Hal', visuals, filters });

/** Nilai kartu Total Penjualan di bawah kartu filter (tingkat halaman). */
function total(filters: FilterCard[], opts: { report?: FilterCard[]; visual?: FilterCard[]; measure?: VisualConfig['fields']['values'] } = {}): Scalar {
  const visual: VisualConfig = { ...card1, fields: { values: opts.measure ?? [sales] }, ...(opts.visual ? { filters: opts.visual } : {}) };
  const pg = page(filters, [visual]);
  const f = filtersForVisual(pg, visual, null, undefined, { reportFilters: opts.report, today: '2024-02-11' });
  return db.run(builder.build(visual, f, undefined).plans.main!.sql).rows[0]?.[0] ?? null;
}

describe('filter dasar (pilih nilai)', () => {
  it('sertakan dan kecualikan, termasuk BLANK', () => {
    expect(total([card(T.kategori, { kind: 'basic', mode: 'include', values: ['Elektronik'] })])).toBe(50);
    // Kecualikan Elektronik: BLANK tetap ikut (id6 = 7) → 10 + 7.
    expect(total([card(T.kategori, { kind: 'basic', mode: 'exclude', values: ['Elektronik'] })])).toBe(17);
    // BLANK dikecualikan secara eksplisit.
    expect(total([card(T.kategori, { kind: 'basic', mode: 'exclude', values: ['Elektronik', null] })])).toBe(10);
    expect(total([card(T.kategori, { kind: 'basic', mode: 'include', values: [null] })])).toBe(7);
  });

  it('kartu tanpa pilihan tidak memfilter', () => {
    const c = card(T.kategori, { kind: 'basic', mode: 'include', values: [] });
    expect(cardActive(c)).toBe(false);
    expect(total([c])).toBe(67);
  });
});

describe('filter lanjutan (kondisi DAN/ATAU)', () => {
  const adv = (field: FieldTarget, join: 'and' | 'or', conditions: Extract<FilterSpec, { kind: 'advanced' }>['conditions']) => card(field, { kind: 'advanced', join, conditions });

  it('teks tidak peka huruf besar/kecil; kondisi negatif mempertahankan BLANK', () => {
    expect(total([adv(T.kategori, 'and', [{ op: 'contains', value: 'ELEK' }])])).toBe(50);
    expect(total([adv(T.kategori, 'and', [{ op: 'notContains', value: 'elek' }])])).toBe(17);
    expect(total([adv(T.kategori, 'and', [{ op: 'eq', value: 'elektronik' }])])).toBe(50);
    expect(total([adv(T.kategori, 'and', [{ op: 'neq', value: 'elektronik' }])])).toBe(17);
    expect(total([adv(T.kategori, 'and', [{ op: 'startsWith', value: 'pak' }])])).toBe(10);
    expect(total([adv(T.kategori, 'and', [{ op: 'notStartsWith', value: 'pak' }])])).toBe(57);
    expect(total([adv(T.kategori, 'and', [{ op: 'blank' }])])).toBe(7);
    expect(total([adv(T.kategori, 'and', [{ op: 'notBlank' }])])).toBe(60);
  });

  it('ATAU dan DAN pada beberapa kondisi', () => {
    // Jakarta (20 + 5 + 7) atau Medan (10).
    expect(total([adv(T.kota, 'or', [{ op: 'eq', value: 'jakarta' }, { op: 'eq', value: 'Medan' }])])).toBe(42);
    // qty ≥ 2 dan qty < 5: id1 (20), id5 (15), id7 (NULL).
    expect(total([adv(T.qty, 'and', [{ op: 'gte', value: 2 }, { op: 'lt', value: 5 }])])).toBe(35);
    // qty ≠ 1: id1, id3, id5, id7.
    expect(total([adv(T.qty, 'and', [{ op: 'neq', value: 1 }])])).toBe(45);
  });

  it('BLANK pada kolom angka: hanya "kosong" yang cocok', () => {
    expect(total([adv(T.idToko, 'and', [{ op: 'blank' }])], { measure: [rowsMeasure] })).toBe(1);
    expect(total([adv(T.idToko, 'and', [{ op: 'lt', value: 100 }])], { measure: [rowsMeasure] })).toBe(6);
  });

  it('kondisi tanpa nilai diabaikan; nilai yang tidak sah tidak pernah cocok', () => {
    const c = adv(T.qty, 'and', [{ op: 'gt', value: null }]);
    expect(cardActive(c)).toBe(false);
    expect(total([c])).toBe(67);
    expect(total([adv(T.qty, 'and', [{ op: 'eq', value: 'dua' }])])).toBeNull();
    expect(renderPredicate({ kind: 'conditions', join: 'and', conditions: [{ op: 'eq', value: "O'Neil" }] }, 'x', 'text')).toBe("(COALESCE(lower(x) = 'o''neil', FALSE))");
  });
});

describe('rentang angka/tanggal: batas inklusif dan eksklusif', () => {
  const range = (field: FieldTarget, min: number | string | null, max: number | string | null, minExclusive = false, maxExclusive = false) =>
    card(field, { kind: 'range', min, max, minExclusive, maxExclusive });

  it('angka', () => {
    expect(total([range(T.qty, 2, 3)])).toBe(35); // id1, id5, id7
    expect(total([range(T.qty, 2, 3, true)])).toBe(15); // (2, 3] → id5
    expect(total([range(T.qty, 2, 3, false, true)])).toBe(20); // [2, 3) → id1, id7
    expect(total([range(T.qty, 2, 5, true, true)])).toBe(15); // (2, 5) → id5
    expect(total([range(T.qty, 5, null)])).toBe(10); // ≥ 5 → id3
    expect(total([range(T.qty, null, 1)])).toBe(22); // ≤ 1 → id2, id4, id6
  });

  it('tanggal', () => {
    expect(total([range(T.tanggal, '2024-01-15', '2024-02-10')])).toBe(35);
    expect(total([range(T.tanggal, '2024-01-15', '2024-02-10', true, true)])).toBe(5);
  });

  it('tanggal-waktu: batas berupa tanggal mencakup atau mengecualikan seluruh hari', () => {
    const sql = (minEx: boolean, maxEx: boolean) => renderPredicate({ kind: 'range', min: '2024-01-01', max: '2024-01-31', minExclusive: minEx, maxExclusive: maxEx }, 'ts', 'datetime');
    expect(sql(false, false)).toBe("(ts >= TIMESTAMP '2024-01-01 00:00:00' AND ts < TIMESTAMP '2024-01-31 00:00:00' + INTERVAL 1 DAY)");
    expect(sql(true, true)).toBe("(ts >= TIMESTAMP '2024-01-01 00:00:00' + INTERVAL 1 DAY AND ts < TIMESTAMP '2024-01-31 00:00:00')");
    const at = (ts: string, minEx: boolean, maxEx: boolean) => db.run(`SELECT ${sql(minEx, maxEx).replaceAll('ts', `TIMESTAMP '${ts}'`)}`).rows[0]![0];
    expect(at('2024-01-31 23:59:59', false, false)).toBe(true);
    expect(at('2024-01-31 08:00:00', false, true)).toBe(false);
    expect(at('2024-01-01 12:00:00', true, false)).toBe(false);
    expect(at('2024-01-02 00:00:00', true, false)).toBe(true);
  });
});

describe('tanggal relatif', () => {
  const rel = (period: 'last' | 'this' | 'previous', n: number, unit: 'day' | 'week' | 'month' | 'quarter' | 'year', extra: { includeToday?: boolean; anchor?: string } = {}) =>
    ({ kind: 'relativeDate', period, n, unit, ...extra }) as Extract<FilterSpec, { kind: 'relativeDate' }>;

  it('rentang bergulir, berjalan, dan periode kalender sebelumnya', () => {
    // Contoh dokumentasi Power BI: 3 bulan terakhir per 15 Mei = 16 Feb – 15 Mei.
    expect(relativeDateRange(rel('last', 3, 'month'), '2024-05-15')).toEqual({ min: '2024-02-16', max: '2024-05-15' });
    expect(relativeDateRange(rel('last', 3, 'month', { includeToday: false }), '2024-05-15')).toEqual({ min: '2024-02-15', max: '2024-05-14' });
    expect(relativeDateRange(rel('last', 7, 'day'), '2024-03-03')).toEqual({ min: '2024-02-26', max: '2024-03-03' });
    expect(relativeDateRange(rel('last', 1, 'year'), '2024-02-29')).toEqual({ min: '2023-03-01', max: '2024-02-29' });
    expect(relativeDateRange(rel('this', 1, 'month'), '2024-02-11')).toEqual({ min: '2024-02-01', max: '2024-02-29' });
    expect(relativeDateRange(rel('this', 1, 'quarter'), '2024-05-15')).toEqual({ min: '2024-04-01', max: '2024-06-30' });
    expect(relativeDateRange(rel('this', 1, 'year'), '2024-05-15')).toEqual({ min: '2024-01-01', max: '2024-12-31' });
    // Minggu ISO dimulai Senin; 2024-03-03 hari Minggu.
    expect(relativeDateRange(rel('this', 1, 'week'), '2024-03-03')).toEqual({ min: '2024-02-26', max: '2024-03-03' });
    expect(relativeDateRange(rel('previous', 1, 'month'), '2024-03-31')).toEqual({ min: '2024-02-01', max: '2024-02-29' });
    expect(relativeDateRange(rel('previous', 2, 'quarter'), '2024-05-15')).toEqual({ min: '2023-10-01', max: '2024-03-31' });
    expect(relativeDateRange(rel('previous', 1, 'year'), '2024-05-15')).toEqual({ min: '2023-01-01', max: '2023-12-31' });
    expect(relativeDateRange(rel('previous', 1, 'day'), '2024-03-01')).toEqual({ min: '2024-02-29', max: '2024-02-29' });
    // Tanggal acuan tetap menggantikan hari ini.
    expect(relativeDateRange(rel('this', 1, 'year', { anchor: '2023-06-01' }), '2026-11-07')).toEqual({ min: '2023-01-01', max: '2023-12-31' });
  });

  it('angka mengikuti rentang yang dihitung (hari ini = 2024-02-11)', () => {
    // 1 bulan terakhir: 12 Jan – 11 Feb → id1 20, id2 5, id3 10, id6 7.
    expect(total([card(T.tanggal, rel('last', 1, 'month'))])).toBe(42);
    // Bulan lalu (kalender): Januari 2024.
    expect(total([card(T.tanggal, rel('previous', 1, 'month'))])).toBe(25);
    // Tahun berjalan: 2024.
    expect(total([card(T.tanggal, rel('this', 1, 'year'))])).toBe(52);
    expect(cardPredicate(card(T.tanggal, rel('this', 1, 'year')), '2024-02-11')).toEqual({ kind: 'range', min: '2024-01-01', max: '2024-12-31' });
  });
});

describe('tingkat laporan, halaman, dan visual diiriskan', () => {
  it('ketiga tingkat dan slicer berlaku bersama', () => {
    const report = [card(T.kategori, { kind: 'basic', mode: 'include', values: ['Elektronik'] })];
    const pageCards = [card(T.kota, { kind: 'basic', mode: 'include', values: ['Jakarta', 'Surabaya'] })];
    const visualCards = [card(T.qty, { kind: 'range', min: 2, max: null })];
    // Elektronik ∩ Jakarta/Surabaya ∩ qty ≥ 2: id1 (20), id5 (15).
    expect(total(pageCards, { report, visual: visualCards })).toBe(35);
    expect(total(pageCards, { report })).toBe(40);
    expect(total([], { report })).toBe(50);
  });

  it('slicer dan cross-filter diiriskan dengan kartu filter; daftar nilai slicer ikut terfilter', () => {
    const slicer: VisualConfig = { id: 's', type: 'slicer', layout: { x: 0, y: 0, w: 4, h: 4 }, fields: { field: [{ kind: 'column', ...T.kota }] }, options: {}, selection: { kind: 'in', values: ['Jakarta'] } };
    const namaSlicer: VisualConfig = { id: 's2', type: 'slicer', layout: { x: 0, y: 4, w: 4, h: 4 }, fields: { field: [{ kind: 'column', ...T.nama }] }, options: {} };
    const pg = page([card(T.kategori, { kind: 'basic', mode: 'include', values: ['Elektronik'] })], [card1, slicer, namaSlicer]);
    const run = (cf: Parameters<typeof filtersForVisual>[2], v: VisualConfig = card1) => db.run(builder.build(v, filtersForVisual(pg, v, cf, undefined, { today: '2024-02-11' }), undefined).plans.main!.sql).rows;
    // Elektronik ∩ Jakarta: id1 (20) + id2 (5).
    expect(run(null)[0]![0]).toBe(25);
    // ∩ cross-filter Laptop dari visual lain: id1 (20).
    const cf = { sourceVisualId: 'lain', tuples: [['Laptop']], filters: [{ target: T.nama, values: ['Laptop'] }] };
    expect(run(cf)[0]![0]).toBe(20);
    // Daftar nilai slicer nama mengikuti kartu filter halaman dan slicer lain (Elektronik di Jakarta).
    expect(run(null, namaSlicer).map((r) => r[0])).toEqual(['Laptop', 'Ponsel']);
  });

  it('filter visual lain tidak memengaruhi visual ini; kartu yang kolomnya hilang dilewati bila diminta', () => {
    const other: VisualConfig = { ...card1, id: 'c2', filters: [card(T.kategori, { kind: 'basic', mode: 'include', values: ['Pakaian'] })] };
    const pg = page([], [card1, other]);
    expect(filtersForVisual(pg, card1, null, undefined, { today: '2024-02-11' })).toEqual([]);
    const broken = page([card({ tableId: 'produk', column: 'hilang' }, { kind: 'basic', mode: 'include', values: ['x'] })]);
    const exists = (t: FieldTarget) => MODEL.tables.some((x) => x.id === t.tableId && x.columns.some((c) => c.name === t.column));
    expect(filtersForVisual(broken, card1, null, undefined, { today: '2024-02-11', columnExists: exists })).toEqual([]);
  });

  it('jenis filter yang tersedia mengikuti tipe data dan tingkat', () => {
    expect(allowedKinds('text', false, 'page')).toEqual(['basic', 'advanced']);
    expect(allowedKinds('date', false, 'report')).toEqual(['basic', 'advanced', 'range', 'relativeDate']);
    expect(allowedKinds('date', true, 'visual')).toEqual(['basic', 'advanced', 'range', 'topN']);
    expect(allowedKinds('integer', false, 'visual')).toEqual(['basic', 'advanced', 'range', 'topN']);
  });
});

describe('interaksi dengan bahasa measure', () => {
  it('ALLSELECTED memulihkan kartu filter seperti slicer; CALCULATE dapat menimpanya', () => {
    const model = {
      ...MODEL,
      measures: [
        ...MODEL.measures,
        { id: 'm_vis', name: 'Porsi Visual', tableId: 'penjualan', expression: 'DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALLSELECTED()))', format: { kind: 'auto' as const } },
        { id: 'm_pak', name: 'Pakaian', tableId: 'penjualan', expression: 'CALCULATE([Total Penjualan], Produk[kategori] = "Pakaian")', format: { kind: 'auto' as const } },
      ],
    };
    const b = new VisualQueryBuilder(model);
    const table: VisualConfig = {
      id: 't',
      type: 'table',
      layout: { x: 0, y: 0, w: 8, h: 8 },
      fields: { columns: [{ kind: 'column', ...T.nama }], values: [{ kind: 'measure', measureId: 'm_vis' }, { kind: 'measure', measureId: 'm_pak' }] },
      options: {},
    };
    const pg = page([card(T.kategori, { kind: 'basic', mode: 'include', values: ['Elektronik'] })], [table]);
    const rows = db.run(b.build(table, filtersForVisual(pg, table, null, undefined, { today: '2024-02-11' }), undefined).plans.main!.sql).rows;
    // Elektronik: Laptop 30, Ponsel 20 → porsi dari total visual 50. Measure Pakaian menimpa filter
    // halaman pada kolom yang sama (CALCULATE), sehingga baris Kemeja muncul dengan nilai 10, seperti DAX.
    expect(rows.map((r) => [r[0], r[1], r[2]]).sort()).toEqual([
      ['Kemeja', null, 10],
      ['Laptop', 0.6, null],
      ['Ponsel', 0.4, null],
    ]);
    expect(db.run(b.build(table, filtersForVisual(pg, table, null, undefined, { today: '2024-02-11' }), undefined).plans.total!.sql).rows[0]).toEqual([1, 10]);
  });
});

describe('Top N (tingkat visual)', () => {
  const table: VisualConfig = { id: 't1', type: 'table', layout: { x: 0, y: 0, w: 8, h: 8 }, fields: { columns: [{ kind: 'column', ...T.nama }], values: [sales] }, options: { totals: true } };

  function runTopN(visual: VisualConfig, pageCards: FilterCard[] = []): { rows: Scalar[][]; total: Scalar; values: Scalar[] } {
    const pg = page(pageCards, [visual]);
    const base = filtersForVisual(pg, visual, null, undefined, { today: '2024-02-11' });
    const reqs = topNRequests(visual);
    const extra: ColumnFilter[] = reqs.map((r) => topNFilter(r, db.run(topNSql(builder, r, base)).rows));
    const q = builder.build(visual, [...base, ...extra], undefined);
    const values = extra.flatMap((f) => (f.predicate.kind === 'in' ? f.predicate.values : []));
    return { rows: db.run(q.plans.main!.sql).rows, total: q.plans.total ? db.run(q.plans.total.sql).rows[0]![0]! : null, values };
  }
  const topCard = (field: FieldTarget, n: number, by: VisualConfig['fields']['values'] extends Array<infer R> | undefined ? R : never, direction: 'top' | 'bottom' = 'top') =>
    card(field, { kind: 'topN', direction, n, by });

  it('N teratas menurut measure; baris total = total item yang lolos', () => {
    // Laptop 30, Ponsel 20, Kemeja 10, produk yatim (nama BLANK) 7; Celana tanpa penjualan.
    const r = runTopN({ ...table, filters: [topCard(T.nama, 2, sales)] });
    expect(new Set(r.values)).toEqual(new Set(['Laptop', 'Ponsel']));
    expect(r.rows.map((x) => [x[0], x[1]]).sort()).toEqual([
      ['Laptop', 30],
      ['Ponsel', 20],
    ]);
    expect(r.total).toBe(50);
  });

  it('nilai yang sama di batas peringkat ikut disertakan (seperti TOPN)', () => {
    // Jumlah transaksi: Laptop 2, Ponsel 2, Kemeja 2, BLANK 1 → Top 1 memuat tiga produk.
    const r = runTopN({ ...table, filters: [topCard(T.nama, 1, rowsMeasure)] });
    expect(new Set(r.values)).toEqual(new Set(['Laptop', 'Ponsel', 'Kemeja']));
    expect(r.total).toBe(60);
    // N terbawah per kota menurut jumlah transaksi: Medan 1 dan kota BLANK (toko NULL) 1 seri.
    const b = runTopN({ ...table, fields: { columns: [{ kind: 'column', ...T.kota }], values: [rowsMeasure] }, filters: [topCard(T.kota, 1, rowsMeasure, 'bottom')] });
    expect(new Set(b.values)).toEqual(new Set(['Medan', null]));
    expect(b.total).toBe(2);
  });

  it('item dengan measure BLANK tidak diperingkat; N lebih besar dari jumlah item memuat semuanya', () => {
    const r = runTopN({ ...table, filters: [topCard(T.nama, 10, sales)] });
    // Celana (tanpa penjualan) tidak ikut; produk yatim (nama BLANK, 7) ikut.
    expect(new Set(r.values)).toEqual(new Set(['Laptop', 'Ponsel', 'Kemeja', null]));
    expect(r.total).toBe(67);
  });

  it('dihitung dalam konteks filter lain (halaman, slicer)', () => {
    const pakaian = [card(T.kategori, { kind: 'basic', mode: 'include', values: ['Pakaian'] })];
    const r = runTopN({ ...table, filters: [topCard(T.nama, 1, sales)] }, pakaian);
    expect(r.values).toEqual(['Kemeja']);
    expect(r.total).toBe(10);
  });

  it('measure bukan angka ditolak dengan galat yang jelas', () => {
    const textMeasure = { ...MODEL, measures: [...MODEL.measures, { id: 'm_txt', name: 'Teks', tableId: 'penjualan', expression: 'SELECTEDVALUE(Produk[nama], "x")', format: { kind: 'auto' as const } }] };
    const b = new VisualQueryBuilder(textMeasure);
    const req = topNRequests({ ...table, filters: [topCard(T.nama, 1, { kind: 'measure', measureId: 'm_txt' })] })[0]!;
    expect(() => topNSql(b, req, [])).toThrow(TopNError);
  });

  it('Top N tidak berlaku di tingkat halaman/laporan dan tidak menjadi predikat tetap', () => {
    const c = topCard(T.nama, 2, sales);
    expect(cardPredicate(c, '2024-02-11')).toBeNull();
    expect(paneFilters([c], page([c]), null, '2024-02-11')).toEqual([]);
  });
});
