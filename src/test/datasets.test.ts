import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tableToIPC, type Table } from 'apache-arrow';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultTableName, importCsv, previewCsv, tableColumns, type ImportEngine } from '../engine/import/importer';
import { quoteIdent } from '../engine/sql';
import { forecastSeries, type ForecastResult } from '../forecast/select';
import { buildInsightView } from '../insights/cards';
import { ANOMALY_PLAN } from '../insights/queries';
import { readSeriesStats } from '../insights/stats';
import type { ColumnFilter } from '../model/filters';
import { IMPORT_RULES, type Measure, type ModelSnapshot, type Relationship, type TableMeta } from '../model/types';
import { parseReportText } from '../report/serialize';
import type { ForecastOptions, VisualConfig } from '../report/types';
import { forecastInput } from '../visuals/forecastData';
import { VisualQueryBuilder } from '../visuals/query';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';

/**
 * Dataset demo di `datasets/` (katalog: `datasets/katalog.json`). Setiap CSV dataset sintetis dan
 * terbuka diimpor dengan jalur impor aplikasi (pratinjau, opsi terdeteksi, aturan impor terbaru) dan
 * harus memberi jumlah baris, nama kolom, dan tipe yang dicatat katalog tanpa jatuh ke teks semua.
 * Isi dataset sintetis diperiksa terhadap aturan pembangkitnya (jurnal seimbang, stok tidak negatif,
 * peristiwa terdeteksi) dan jawaban tanya-jawab dihitung ulang oleh engine NusaBI.
 */
const ROOT = join(__dirname, '..', '..');

interface KatalogBerkas {
  berkas: string;
  baris?: number;
  kolom?: string[];
  ukuran_byte: number;
}
interface KatalogDataset {
  id: string;
  jenis: 'riwayat' | 'sintetis' | 'terbuka';
  lisensi: string;
  berkas: KatalogBerkas[];
}

const katalog = JSON.parse(readFileSync(join(ROOT, 'datasets', 'katalog.json'), 'utf8')) as { dataset: KatalogDataset[] };
const csvFiles = katalog.dataset.filter((d) => d.jenis !== 'riwayat').flatMap((d) => d.berkas.filter((b) => b.berkas.endsWith('.csv')).map((b) => ({ dataset: d.id, ...b })));

let db: TestDb;
let engine: ImportEngine;
const imported = new Map<string, { sqlName: string; types: Record<string, string> }>();

const sqlNameOf = (path: string) => `ds_${path.replace(/^datasets\//, '').replace(/[^A-Za-z0-9]+/g, '_')}`.slice(0, 63);
const one = (sql: string) => db.run(sql).rows[0]![0];

beforeAll(async () => {
  db = await createTestDb();
  engine = {
    query: db.query,
    exec: async (sql) => {
      db.run(sql);
    },
    registerFile: async (name, file) => db.db.registerFileText(name, await file.text()),
    registerText: async (name, text) => db.db.registerFileText(name, text),
    dropFile: async () => undefined,
    insertArrow: async (table: Table, name, create) => {
      const conn = db.conn as unknown as { insertArrowFromIPCStream(b: Uint8Array, o: object): void };
      conn.insertArrowFromIPCStream(tableToIPC(table, 'stream'), { name, create });
    },
  };
}, 120_000);

/** Impor seperti dialog impor: pratinjau dengan aturan terbaru, lalu impor dengan opsi yang terdeteksi. */
async function importLikeApp(path: string): Promise<{ sqlName: string; types: Record<string, string>; warnings: string[]; detected: Record<string, unknown> }> {
  const file = new File([readFileSync(join(ROOT, path))], path.split('/').pop()!, { type: 'text/csv' });
  const preview = await previewCsv(engine, file, {}, IMPORT_RULES);
  const sqlName = sqlNameOf(path);
  const { warnings } = await importCsv(engine, file, sqlName, { ...preview.csvDetected }, IMPORT_RULES);
  const types = Object.fromEntries((await tableColumns(engine, sqlName)).map((c) => [c.name, c.sqlType]));
  imported.set(path, { sqlName, types });
  return { sqlName, types, warnings, detected: { ...preview.csvDetected } };
}

describe('katalog dataset demo', () => {
  it('setiap berkas di katalog ada dan ukurannya sesuai; setiap dataset menyebut lisensi', () => {
    expect(katalog.dataset.length).toBeGreaterThanOrEqual(12);
    for (const d of katalog.dataset) {
      expect(d.lisensi, d.id).toBeTruthy();
      for (const b of d.berkas) {
        expect(existsSync(join(ROOT, b.berkas)), b.berkas).toBe(true);
        expect(readFileSync(join(ROOT, b.berkas)).length, b.berkas).toBe(b.ukuran_byte);
      }
    }
    expect(new Set(katalog.dataset.map((d) => d.jenis))).toEqual(new Set(['riwayat', 'sintetis', 'terbuka']));
  });

  it.each(csvFiles.map((f) => [f.berkas, f] as const))('%s terimpor seperti di aplikasi: baris, kolom, dan tipe sesuai katalog', async (path, f) => {
    const { sqlName, types, warnings, detected } = await importLikeApp(path);
    expect(warnings).not.toContain('csvAllVarchar');
    expect(detected).toMatchObject({ delimiter: ',', header: true, decimalSeparator: '.' });
    expect(Number(one(`SELECT count(*) FROM ${quoteIdent(sqlName)}`))).toBe(f.baris);
    expect(Object.keys(types)).toEqual(f.kolom);
    for (const [col, type] of Object.entries(types)) {
      if (/^tanggal/.test(col)) expect(type, `${path}.${col}`).toBe('DATE');
      if (/^waktu/.test(col)) expect(type, `${path}.${col}`).toBe('TIMESTAMP');
      // Kolom teks yang seluruh nilainya angka berarti tipe gagal terdeteksi.
      if (type === 'VARCHAR') {
        const q = quoteIdent(col);
        const numeric = one(`SELECT count(*) > 0 AND count(*) = count(TRY_CAST(${q} AS DOUBLE)) FROM ${quoteIdent(sqlName)} WHERE ${q} IS NOT NULL AND trim(${q}) <> ''`);
        expect(numeric, `${path}.${col} bertipe teks padahal semua nilainya angka`).toBe(false);
      }
    }
  });
});

const table = (path: string) => quoteIdent(imported.get(path)!.sqlName);

describe('isi dataset sintetis', () => {
  it('keuangan: setiap jurnal seimbang, kode akun dan unit sah, anggaran hanya untuk akun laba rugi', () => {
    const j = table('datasets/sintetis/keuangan/jurnal.csv');
    const akun = table('datasets/sintetis/keuangan/akun.csv');
    const unit = table('datasets/sintetis/keuangan/unit.csv');
    const ang = table('datasets/sintetis/keuangan/anggaran.csv');
    expect(one(`SELECT count(*) FROM (SELECT no_jurnal FROM ${j} GROUP BY 1 HAVING sum(debit) <> sum(kredit))`)).toBe(0);
    expect(one(`SELECT count(*) FROM ${j} WHERE (debit > 0) = (kredit > 0)`)).toBe(0);
    expect(one(`SELECT count(*) FROM ${j} WHERE kode_akun NOT IN (SELECT kode_akun FROM ${akun}) OR kode_unit NOT IN (SELECT kode_unit FROM ${unit})`)).toBe(0);
    expect(one(`SELECT count(*) FROM ${ang} a JOIN ${akun} k USING (kode_akun) WHERE k.laporan <> 'Laba Rugi'`)).toBe(0);
    // Renovasi besar Cabang Surabaya, Juli 2024.
    expect(one(`SELECT debit FROM ${j} WHERE kode_unit = 'U03' AND kode_akun = '6-106' AND tanggal BETWEEN DATE '2024-07-01' AND DATE '2024-07-31'`)).toBe(180_000_000);
  });

  it('persediaan: saldo berjalan per gudang dan barang tidak pernah negatif; kode sah; banjir Gudang Tallo tercatat', () => {
    const m = table('datasets/sintetis/persediaan/mutasi.csv');
    const awal = table('datasets/sintetis/persediaan/stok_awal.csv');
    const minSaldo = one(`
      WITH g AS (
        SELECT kode_gudang, kode_barang, tanggal, no_dokumen, masuk - keluar AS d FROM ${m}
        UNION ALL SELECT kode_gudang, kode_barang, tanggal, '', jumlah FROM ${awal}
      )
      SELECT min(s) FROM (SELECT sum(d) OVER (PARTITION BY kode_gudang, kode_barang ORDER BY tanggal, no_dokumen ROWS UNBOUNDED PRECEDING) AS s FROM g)`);
    expect(Number(minSaldo)).toBeGreaterThanOrEqual(0);
    expect(one(`SELECT count(*) FROM ${m} WHERE kode_barang NOT IN (SELECT kode_barang FROM ${table('datasets/sintetis/persediaan/barang.csv')}) OR kode_gudang NOT IN (SELECT kode_gudang FROM ${table('datasets/sintetis/persediaan/gudang.csv')})`)).toBe(0);
    expect(one(`SELECT count(*) FROM ${m} WHERE (masuk > 0) = (keluar > 0)`)).toBe(0);
    expect(Number(one(`SELECT count(*) FROM ${m} WHERE kode_gudang = 'G04' AND tanggal = DATE '2024-05-20' AND jenis = 'Penyesuaian susut'`))).toBe(16);
  });

  it('kunjungan situs: hasil deteksi anomali NusaBI terhadap peristiwa yang disisipkan (kunci jawaban)', () => {
    const path = 'datasets/sintetis/kunjungan-situs/kunjungan_harian.csv';
    const meta: TableMeta = {
      id: 'kj',
      name: 'Kunjungan',
      sqlName: imported.get(path)!.sqlName,
      rowCount: 0,
      source: { format: 'csv', fileName: 'kunjungan_harian.csv' },
      columns: Object.entries(imported.get(path)!.types).map(([name, sqlType]) => ({ name, sqlType, dataType: sqlType === 'DATE' ? 'date' : sqlType === 'VARCHAR' ? 'text' : 'integer' })),
    };
    const model: ModelSnapshot = {
      tables: [meta],
      relationships: [],
      measures: [
        { id: 'k', name: 'Kunjungan', tableId: 'kj', expression: 'SUM(Kunjungan[kunjungan])', format: { kind: 'auto' } },
        { id: 't', name: 'Transaksi', tableId: 'kj', expression: 'SUM(Kunjungan[transaksi])', format: { kind: 'auto' } },
      ],
    };
    const flagged = (measureId: string, filters: ColumnFilter[] = []) => {
      const v: VisualConfig = { id: 'v', type: 'line', layout: { x: 0, y: 0, w: 1, h: 1 }, fields: { axis: [{ kind: 'column', tableId: 'kj', column: 'tanggal' }], values: [{ kind: 'measure', measureId }] }, options: { maxCategories: 800, anomaly: { enabled: true, window: 7 } } };
      const q = new VisualQueryBuilder(model).build(v, filters, undefined);
      return readSeriesStats(db.run(q.plans[ANOMALY_PLAN]!.sql), 1)
        .points.filter((p) => p.anomaly !== null)
        .map((p) => [p.keys[0], p.anomaly]);
    };
    // Hasil deterministik (data dibangkitkan dengan seed tetap); dicatat sebagai kunci jawaban di
    // datasets/sintetis/kunjungan-situs/README.md, termasuk positif palsu dan peristiwa yang terlewat.
    expect(flagged('k')).toEqual([
      ['2023-03-14', -1], // gangguan server
      ['2023-08-17', 1], // promo iklan
      ['2023-09-16', 1], // positif palsu
      ['2023-11-11', 1], // hari belanja 11.11
      ['2024-02-20', 1], // lalu lintas bot
      ['2024-03-31', 1], // positif palsu
      ['2024-11-09', 1], // positif palsu
      ['2024-12-12', 1], // hari belanja 12.12
    ]);
    expect(flagged('t')).toEqual([
      ['2023-03-14', -1], // gangguan server
      ['2023-03-26', 1], // positif palsu
      ['2023-08-17', 1], // promo iklan
      ['2023-10-28', 1], // positif palsu
      ['2023-11-11', 1], // hari belanja 11.11
      ['2024-09-10', -1], // gerbang pembayaran gagal
      ['2024-10-08', 1], // positif palsu
      ['2024-10-20', 1], // positif palsu
      ['2024-12-12', 1], // hari belanja 12.12
    ]);
    // Data email yang hilang tidak terlihat pada total, tetapi terlihat bila deret difilter ke kanal Email.
    const email = flagged('k', [{ target: { tableId: 'kj', column: 'kanal' }, predicate: { kind: 'in', values: ['Email'] } }]);
    for (const d of ['2024-06-03', '2024-06-04', '2024-06-05']) expect(email).toContainEqual([d, -1]);
  });

  it('tanya-jawab NusaMart: setiap ekspresi measure dihitung engine sama dengan jawaban yang dihitung dari CSV', async () => {
    const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
    const tables = await loadReportIntoDb(db, report);
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    const rows = db.run(`SELECT id, ekspresi_measure, jawaban FROM ${table('datasets/sintetis/tanya-jawab-nusamart/pertanyaan.csv')} ORDER BY id`).rows;
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const [id, expr, jawaban] of rows) {
      const plan = builder.plan([], [builder.compileExpression(String(expr))], []);
      const value = Number(db.run(plan.sql).rows[0]![0]);
      const expected = Number(jawaban);
      expect(Math.abs(value - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${String(id)}: ${value} ≠ ${expected}`).toBe(true);
    }
  });
});

/** Model NusaBI dari berkas yang sudah diimpor, dengan nama tabel bawaan seperti di aplikasi dan measure dari README. */
async function demoModel(dir: string, files: string[], rels: Array<[string, string, string]>): Promise<{ model: ModelSnapshot; builder: VisualQueryBuilder }> {
  const tables: TableMeta[] = [];
  for (const f of files) {
    const path = `${dir}/${f}`;
    tables.push({ id: f, name: defaultTableName(f), sqlName: imported.get(path)!.sqlName, rowCount: 0, source: { format: 'csv', fileName: f }, columns: await tableColumns(engine, imported.get(path)!.sqlName) });
  }
  const relationships: Relationship[] = rels.map(([from, to, column], i) => ({ id: `r${i}`, fromTableId: from, fromColumn: column, toTableId: to, toColumn: column, active: true }));
  // Blok kode pertama README: satu measure per baris "Nama = ekspresi".
  const readme = readFileSync(join(ROOT, dir, 'README.md'), 'utf8');
  const block = /```\n([\s\S]*?)```/.exec(readme)![1]!;
  const measures: Measure[] = block
    .trim()
    .split('\n')
    .map((line, i) => {
      const at = line.indexOf(' = ');
      return { id: `m${i}`, name: line.slice(0, at).trim(), tableId: files[0]!, expression: line.slice(at + 3).trim(), format: { kind: 'auto' } };
    });
  const model: ModelSnapshot = { tables, relationships, measures };
  return { model, builder: new VisualQueryBuilder(model) };
}

const measureValue = (b: VisualQueryBuilder, m: ModelSnapshot, name: string): number => {
  const measure = m.measures.find((x) => x.name === name)!;
  return Number(db.run(b.plan([], [b.compile(b.resolve({ kind: 'measure', measureId: measure.id }))], []).sql).rows[0]![0]);
};

function insight(b: VisualQueryBuilder, m: ModelSnapshot, measureName: string, time: [string, string], dims: Array<[string, string]>, focus: Array<number> | null = null, opts: { grain?: 'day' | 'month' | 'quarter' | 'year'; filters?: ColumnFilter[] } = {}) {
  const measure = m.measures.find((x) => x.name === measureName)!;
  const v: VisualConfig = {
    id: 'ins',
    type: 'insight',
    layout: { x: 0, y: 0, w: 1, h: 1 },
    fields: { values: [{ kind: 'measure', measureId: measure.id }], axis: [{ kind: 'column', tableId: time[0], column: time[1] }], category: dims.map(([tableId, column]) => ({ kind: 'column' as const, tableId, column })) },
    options: { insight: { grain: opts.grain ?? 'month' } },
  };
  const q = b.build(v, opts.filters ?? [], undefined, { insightFocus: focus });
  const results = Object.fromEntries(Object.entries(q.plans).map(([k, p]) => [k, db.run(p.sql)]));
  for (const [k, p] of Object.entries(q.followUp?.(results) ?? {})) results[k] = db.run(p.sql);
  return buildInsightView(q.insight!, results);
}

describe('contoh measure dan langkah demo di README dataset sintetis', () => {
  it('keuangan: laba rugi dari README sama dengan SQL langsung; renovasi Surabaya Juli 2024 terdeteksi dan dijelaskan', async () => {
    const dir = 'datasets/sintetis/keuangan';
    const { model, builder } = await demoModel(dir, ['jurnal.csv', 'akun.csv', 'unit.csv', 'anggaran.csv'], [
      ['jurnal.csv', 'akun.csv', 'kode_akun'],
      ['jurnal.csv', 'unit.csv', 'kode_unit'],
      ['anggaran.csv', 'akun.csv', 'kode_akun'],
      ['anggaran.csv', 'unit.csv', 'kode_unit'],
    ]);
    const j = table(`${dir}/jurnal.csv`);
    const a = table(`${dir}/akun.csv`);
    const pendapatan = Number(one(`SELECT sum(kredit - debit) FROM ${j} JOIN ${a} USING (kode_akun) WHERE kelompok = 'Pendapatan'`));
    const beban = Number(one(`SELECT sum(debit - kredit) FROM ${j} JOIN ${a} USING (kode_akun) WHERE laporan = 'Laba Rugi' AND saldo_normal = 'Debit'`));
    expect(measureValue(builder, model, 'Pendapatan')).toBe(pendapatan);
    expect(measureValue(builder, model, 'Beban')).toBe(beban);
    expect(measureValue(builder, model, 'Laba Bersih')).toBe(pendapatan - beban);
    const view = insight(builder, model, 'Realisasi Beban Operasional', ['jurnal.csv', 'tanggal'], [
      ['unit.csv', 'nama_unit'],
      ['akun.csv', 'nama_akun'],
    ]);
    expect(view.cards.filter((c) => c.kind === 'anomaly').map((c) => (c.kind === 'anomaly' ? c.point.keys : null))).toContainEqual([2024, 7]);
    const explained = insight(builder, model, 'Realisasi Beban Operasional', ['jurnal.csv', 'tanggal'], [['unit.csv', 'nama_unit'], ['akun.csv', 'nama_akun']], [2024, 7]);
    const drivers = explained.cards.find((c) => c.kind === 'drivers');
    if (drivers?.kind !== 'drivers') throw new Error('kartu penyumbang tidak ada');
    expect(drivers.dims.find((d) => d.dim === 0)!.rows[0]!.key).toBe('Cabang Surabaya');
    expect(drivers.dims.find((d) => d.dim === 1)!.rows[0]!.key).toBe('Beban Pemeliharaan');
  });

  it('persediaan: stok akhir dari README sama dengan SQL langsung; banjir Gudang Tallo Mei 2024 terdeteksi dan dijelaskan', async () => {
    const dir = 'datasets/sintetis/persediaan';
    const { model, builder } = await demoModel(dir, ['mutasi.csv', 'stok_awal.csv', 'barang.csv', 'gudang.csv'], [
      ['mutasi.csv', 'barang.csv', 'kode_barang'],
      ['mutasi.csv', 'gudang.csv', 'kode_gudang'],
      ['stok_awal.csv', 'barang.csv', 'kode_barang'],
      ['stok_awal.csv', 'gudang.csv', 'kode_gudang'],
    ]);
    expect(model.tables.map((t) => t.name)).toEqual(['Mutasi', 'Stok awal', 'Barang', 'Gudang']);
    const m = table(`${dir}/mutasi.csv`);
    const stokAkhir = Number(one(`SELECT (SELECT sum(jumlah) FROM ${table(`${dir}/stok_awal.csv`)}) + sum(masuk) - sum(keluar) FROM ${m}`));
    expect(measureValue(builder, model, 'Stok Akhir')).toBe(stokAkhir);
    expect(measureValue(builder, model, 'Nilai Susut')).toBe(Number(one(`SELECT -sum(nilai) FROM ${m} WHERE jenis = 'Penyesuaian susut'`)));
    const dims: Array<[string, string]> = [
      ['gudang.csv', 'nama_gudang'],
      ['barang.csv', 'kategori'],
    ];
    const view = insight(builder, model, 'Nilai Susut', ['mutasi.csv', 'tanggal'], dims);
    expect(view.cards.filter((c) => c.kind === 'anomaly').map((c) => (c.kind === 'anomaly' ? c.point.keys : null))).toContainEqual([2024, 5]);
    const drivers = insight(builder, model, 'Nilai Susut', ['mutasi.csv', 'tanggal'], dims, [2024, 5]).cards.find((c) => c.kind === 'drivers');
    if (drivers?.kind !== 'drivers') throw new Error('kartu penyumbang tidak ada');
    expect(drivers.dims.find((d) => d.dim === 0)!.rows[0]!.key).toBe('Gudang Tallo');
  });
});

/** Anomali pada kartu Insight (tiga teratas menurut |skor-z|) dan semua titik anomali deret. */
/** Peramalan grafik garis seperti di aplikasi: query visual, masukan dari hasil query, lalu mesin peramalan. */
function forecastLine(b: VisualQueryBuilder, m: ModelSnapshot, measureName: string, axis: [string, string], forecast: ForecastOptions, filters: ColumnFilter[] = []): { result: ForecastResult; keys: unknown[]; values: number[] } {
  const measure = m.measures.find((x) => x.name === measureName)!;
  const v: VisualConfig = {
    id: 'fc',
    type: 'line',
    layout: { x: 0, y: 0, w: 1, h: 1 },
    fields: { axis: [{ kind: 'column', tableId: axis[0], column: axis[1] }], values: [{ kind: 'measure', measureId: measure.id }] },
    options: { sort: 'axisAsc', maxCategories: 1000, forecast },
  };
  const q = b.build(v, filters, undefined, {});
  const results = Object.fromEntries(Object.entries(q.plans).map(([k, p]) => [k, db.run(p.sql)]));
  const input = forecastInput(q, results);
  if (input?.status !== 'ok') throw new Error(`peramalan: ${input?.status}`);
  return { result: forecastSeries(input.values, input.settings), keys: input.keys, values: input.values };
}

const family = (r: ForecastResult) => `${r.chosen!.candidate.family}${r.chosen!.candidate.log ? ' log' : ''}`;
const cvOf = (r: ForecastResult, f: string) => r.candidates.find((c) => c.candidate.family === f && !c.candidate.log)!.cv!;

const anomalyCards = (view: ReturnType<typeof buildInsightView>) => view.cards.flatMap((c) => (c.kind === 'anomaly' ? [[...c.point.keys, c.point.anomaly]] : []));
const anomalyPoints = (view: ReturnType<typeof buildInsightView>) => view.series!.points.filter((p) => p.anomaly !== null).map((p) => [...p.keys, p.anomaly]);
const pick = (table: string, column: string, values: Array<string | number>): ColumnFilter => ({ target: { tableId: table, column }, predicate: { kind: 'in', values } });

describe('contoh measure dan langkah demo di README dataset terbuka', () => {
  it('gempa: measure README benar; tiga anomali teratas jumlah gempa bulanan Jan 2023, Nov 2019, Jul 2019', async () => {
    const dir = 'datasets/terbuka/gempa-indonesia-usgs';
    const { model, builder } = await demoModel(dir, ['gempa.csv'], []);
    const g = table(`${dir}/gempa.csv`);
    expect(measureValue(builder, model, 'Jumlah Gempa')).toBe(9561);
    expect(measureValue(builder, model, 'Gempa M6 ke Atas')).toBe(Number(one(`SELECT count(*) FROM ${g} WHERE magnitudo >= 6`)));
    expect(measureValue(builder, model, 'Magnitudo Maksimum')).toBe(7.6);
    expect(one(`SELECT strftime(waktu_utc, '%Y-%m-%d') FROM ${g} WHERE magnitudo = 7.6`)).toBe('2023-01-09');
    const view = insight(builder, model, 'Jumlah Gempa', ['gempa.csv', 'tanggal_utc'], [['gempa.csv', 'wilayah'], ['gempa.csv', 'jenis_magnitudo']]);
    expect(anomalyCards(view)).toEqual([
      [2023, 1, 1],
      [2019, 11, 1],
      [2019, 7, 1],
    ]);
  });

  it('cuaca: tiga anomali teratas curah hujan bulanan Jakarta (Jan 2021, Feb 2021, Jan 2020) dan kemarau Juli 2021', async () => {
    const dir = 'datasets/terbuka/cuaca-kota-open-meteo';
    const { model, builder } = await demoModel(dir, ['cuaca_harian.csv', 'kota.csv'], [['cuaca_harian.csv', 'kota.csv', 'kota']]);
    expect(measureValue(builder, model, 'Hari Hujan Lebat')).toBe(Number(one(`SELECT count(*) FROM ${table(`${dir}/cuaca_harian.csv`)} WHERE curah_hujan_mm >= 50`)));
    const view = insight(builder, model, 'Curah Hujan', ['cuaca_harian.csv', 'tanggal'], [['cuaca_harian.csv', 'kota']], null, { filters: [pick('kota.csv', 'kota', ['Jakarta'])] });
    expect(anomalyCards(view)).toEqual([
      [2021, 1, 1],
      [2021, 2, 1],
      [2020, 1, 1],
    ]);
    expect(anomalyPoints(view)).toContainEqual([2021, 7, -1]);
    const harian = insight(builder, model, 'Curah Hujan', ['cuaca_harian.csv', 'tanggal'], [], null, { grain: 'day', filters: [pick('kota.csv', 'kota', ['Jakarta'])] });
    expect([anomalyPoints(harian).length, harian.series!.points.length]).toEqual([415, 2192]);
  });

  it('indikator: pertumbuhan PDB Indonesia 1998 dan 2020 di bawah rentang harapan; PDB 2024 sama dengan nilai sumber', async () => {
    const dir = 'datasets/terbuka/indikator-asean-world-bank';
    const { model, builder } = await demoModel(dir, ['nilai_indikator.csv', 'indikator.csv'], [['nilai_indikator.csv', 'indikator.csv', 'kode_indikator']]);
    const n = table(`${dir}/nilai_indikator.csv`);
    const pdb = Number(one(`SELECT sum(nilai) / 1e9 FROM ${n} WHERE kode_indikator = 'NY.GDP.MKTP.CD'`));
    expect(Math.abs(measureValue(builder, model, 'PDB (miliar US$)') - pdb)).toBeLessThan(1e-6 * pdb);
    const view = insight(builder, model, 'Pertumbuhan PDB (%)', ['nilai_indikator.csv', 'tahun'], [], null, { filters: [pick('nilai_indikator.csv', 'negara', ['Indonesia'])] });
    expect(view.series!.points).toHaveLength(Number(one(`SELECT count(*) FROM ${n} WHERE negara = 'Indonesia' AND kode_indikator = 'NY.GDP.MKTP.KD.ZG'`)));
    expect(anomalyPoints(view)).toContainEqual([1998, -1]);
    expect(anomalyPoints(view)).toContainEqual([2020, -1]);
  });

  it('CO2: measure README benar dan porsi batu bara Indonesia di antara 0 dan 1', async () => {
    const dir = 'datasets/terbuka/emisi-co2-owid';
    const { model, builder } = await demoModel(dir, ['co2.csv'], []);
    expect(model.tables[0]!.name).toBe('Co2');
    const c = table(`${dir}/co2.csv`);
    expect(measureValue(builder, model, 'Emisi CO2')).toBeCloseTo(Number(one(`SELECT sum(co2) FROM ${c}`)), 6);
    const porsi = Number(db.run(builder.plan([], [builder.compileExpression(`CALCULATE(${model.measures.find((x) => x.name === 'Porsi Batu Bara')!.expression}, Co2[country] = "Indonesia", Co2[year] = 2023)`)], []).sql).rows[0]![0]);
    expect(porsi).toBeCloseTo(Number(one(`SELECT coal_co2 / co2 FROM ${c} WHERE country = 'Indonesia' AND year = 2023`)), 12);
  });

  it('CO2 Mauna Loa: angka acuan README; peramalan musiman dengan uji balik 24 bulan sesuai langkah demo', async () => {
    const dir = 'datasets/terbuka/co2-mauna-loa-noaa';
    const { model, builder } = await demoModel(dir, ['co2_bulanan.csv'], []);
    expect(model.tables[0]!.name).toBe('Co2 bulanan');
    const c = table(`${dir}/co2_bulanan.csv`);
    expect(db.run(`SELECT tahun, round(avg(co2_ppm), 2) FROM ${c} WHERE tahun IN (1975, 2025) GROUP BY 1 ORDER BY 1`).rows).toEqual([
      [1975, 331.13],
      [2025, 427.35],
    ]);
    expect(one(`SELECT max(co2_ppm) FROM ${c}`)).toBe(430.51);
    expect(db.run(`SELECT tahun_bulan FROM ${c} WHERE diinterpolasi ORDER BY 1`).rows.flat()).toEqual(['1975-12', '1984-04']);
    const { result, keys } = forecastLine(builder, model, 'CO2 (ppm)', ['co2_bulanan.csv', 'tahun_bulan'], { enabled: true, horizon: 24, ignoreLast: 24 });
    expect(keys).toHaveLength(620);
    expect([keys[0], keys.at(-1)]).toEqual(['1974-05', '2025-12']);
    expect(result.settings.season).toBe(12);
    expect(result.candidates).toHaveLength(14);
    expect([result.folds, result.cvHorizon]).toEqual([5, 48]);
    expect(family(result)).toBe('hw log');
    expect(result.chosen!.cv!.mase!.toFixed(2)).toBe('0.28');
    expect(cvOf(result, 'snaive').mase!.toFixed(2)).toBe('3.35');
    const bt = result.backtest!;
    expect([bt.count, bt.mae.toFixed(2), bt.mape!.toFixed(2), bt.covered]).toEqual([24, '0.71', '0.17', 24]);
  });

  it('listrik EIA: angka acuan README; peramalan 12 bulan hampir sama dengan naive musiman, uji balik 2024', async () => {
    const dir = 'datasets/terbuka/listrik-eceran-eia';
    const { model, builder } = await demoModel(dir, ['penjualan_listrik.csv', 'sektor.csv'], [['penjualan_listrik.csv', 'sektor.csv', 'kode_sektor']]);
    expect(model.tables.map((t) => t.name)).toEqual(['Penjualan listrik', 'Sektor']);
    const p = table(`${dir}/penjualan_listrik.csv`);
    expect(db.run(`SELECT left(tahun_bulan, 4), round(sum(penjualan_gwh)) FROM ${p} WHERE left(tahun_bulan, 4) IN ('2001', '2024') GROUP BY 1 ORDER BY 1`).rows).toEqual([
      ['2001', 3394458],
      ['2024', 3975382],
    ]);
    const share = (y: number) => Number(db.run(builder.plan([], [builder.compileExpression(`CALCULATE(${model.measures.find((x) => x.name === 'Porsi Rumah Tangga')!.expression}, 'Penjualan listrik'[tanggal] >= DATE(${y}, 1, 1), 'Penjualan listrik'[tanggal] <= DATE(${y}, 12, 31))`)], []).sql).rows[0]![0]);
    expect(share(2024).toFixed(3)).toBe('0.373');
    // Sektor "lainnya" hanya sampai 2002 dan transportasi mulai 2003 (klasifikasi sumber).
    expect(db.run(`SELECT kode_sektor, min(tahun_bulan), max(tahun_bulan) FROM ${p} WHERE penjualan_gwh <> 0 AND kode_sektor IN ('OTH', 'TRA') GROUP BY 1 ORDER BY 1`).rows).toEqual([
      ['OTH', '2001-01', '2002-12'],
      ['TRA', '2003-01', '2024-12'],
    ]);
    const { result, keys } = forecastLine(builder, model, 'Penjualan Listrik (GWh)', ['penjualan_listrik.csv', 'tahun_bulan'], { enabled: true, horizon: 12, ignoreLast: 12 });
    expect(keys).toHaveLength(288);
    expect([result.folds, result.cvHorizon]).toEqual([5, 24]);
    expect(family(result)).toBe('hwDamped');
    expect(result.chosen!.cv!.mase!.toFixed(2)).toBe('1.02');
    expect(cvOf(result, 'snaive').mase!.toFixed(2)).toBe('1.03');
    const bt = result.backtest!;
    expect([bt.count, bt.mape!.toFixed(2), bt.covered]).toEqual([12, '2.83', 12]);
    // Slicer sektor: deret rumah tangga saja tetap dapat diramal.
    const res = forecastLine(builder, model, 'Penjualan Listrik (GWh)', ['penjualan_listrik.csv', 'tahun_bulan'], { enabled: true, horizon: 12 }, [pick('sektor.csv', 'sektor', ['Rumah tangga'])]);
    expect(res.values[0]).toBeCloseTo(Number(one(`SELECT penjualan_gwh FROM ${p} WHERE tahun_bulan = '2001-01' AND kode_sektor = 'RES'`)), 6);
    expect(res.result.status).toBe('ok');
  });

  it('pageviews: anomali dengan skor-z terbesar sesuai peristiwa (pemungutan suara, pelantikan, Imlek, Natal)', async () => {
    const dir = 'datasets/terbuka/wikipedia-pageviews';
    const { model, builder } = await demoModel(dir, ['kunjungan_artikel.csv'], []);
    const top = (artikel: string) =>
      anomalyCards(insight(builder, model, 'Kunjungan', ['kunjungan_artikel.csv', 'tanggal'], [], null, { grain: 'day', filters: [pick('kunjungan_artikel.csv', 'artikel', [artikel])] }))[0];
    expect(top('Pemilihan umum Presiden Indonesia 2024')).toEqual(['2024-02-14', 1]);
    expect(top('Prabowo Subianto')).toEqual(['2024-10-20', 1]);
    expect(top('Tahun Baru Imlek')).toEqual(['2024-02-10', 1]);
    expect(top('Natal')).toEqual(['2023-12-25', 1]);
    const counts = ['Pemilihan umum Presiden Indonesia 2024', 'Prabowo Subianto', 'Natal', 'Jakarta'].map((a) => anomalyPoints(insight(builder, model, 'Kunjungan', ['kunjungan_artikel.csv', 'tanggal'], [], null, { grain: 'day', filters: [pick('kunjungan_artikel.csv', 'artikel', [a])] })).length);
    // Deret berekor tebal: banyak hari ditandai pada ambang bawaan (dicatat di README dataset).
    expect(counts).toEqual([111, 140, 65, 89]);
  });
});

describe('isi dataset terbuka', () => {
  it('gempa USGS: M ≥ 4,5, jaringan USGS, di dalam kotak wilayah dan rentang 2014–2024', () => {
    const g = table('datasets/terbuka/gempa-indonesia-usgs/gempa.csv');
    expect(one(`SELECT min(magnitudo) >= 4.5 AND min(lintang) >= -11 AND max(lintang) <= 6 AND min(bujur) >= 95 AND max(bujur) <= 141 FROM ${g}`)).toBe(true);
    expect(one(`SELECT min(waktu_utc) >= TIMESTAMP '2014-01-01' AND max(waktu_utc) < TIMESTAMP '2025-01-01' FROM ${g}`)).toBe(true);
    expect(one(`SELECT count(*) FROM ${g} WHERE NOT starts_with(id_usgs, 'us')`)).toBe(0);
    expect(one(`SELECT count(DISTINCT id_usgs) = count(*) FROM ${g}`)).toBe(true);
  });

  it('cuaca Open-Meteo: tujuh kota, 2.192 hari per kota tanpa nilai kosong', () => {
    const c = table('datasets/terbuka/cuaca-kota-open-meteo/cuaca_harian.csv');
    expect(db.run(`SELECT kota, count(*), count(curah_hujan_mm), min(tanggal), max(tanggal) FROM ${c} GROUP BY 1 ORDER BY 1`).rows.map((r) => [r[1], r[2], r[3], r[4]])).toEqual(
      new Array(7).fill([2192, 2192, '2019-01-01', '2024-12-31']),
    );
    expect(one(`SELECT count(*) FROM ${c} WHERE suhu_min_c > suhu_maks_c OR curah_hujan_mm < 0`)).toBe(0);
  });

  it('indikator World Bank: enam negara, sembilan indikator, 1990–2024, satu nilai per negara-indikator-tahun', () => {
    const n = table('datasets/terbuka/indikator-asean-world-bank/nilai_indikator.csv');
    expect(one(`SELECT count(DISTINCT kode_negara) FROM ${n}`)).toBe(6);
    expect(one(`SELECT count(DISTINCT kode_indikator) FROM ${n}`)).toBe(9);
    expect(one(`SELECT min(tahun) >= 1990 AND max(tahun) <= 2024 FROM ${n}`)).toBe(true);
    expect(one(`SELECT count(*) FROM (SELECT kode_negara, kode_indikator, tahun FROM ${n} GROUP BY ALL HAVING count(*) > 1)`)).toBe(0);
  });

  it('CO2 Mauna Loa dan listrik EIA: bulan berurutan tanpa celah, nilai positif', () => {
    const c = table('datasets/terbuka/co2-mauna-loa-noaa/co2_bulanan.csv');
    expect(one(`SELECT count(*) = count(DISTINCT tahun_bulan) AND min(co2_ppm) > 300 AND count(co2_ppm) = count(*) FROM ${c}`)).toBe(true);
    expect(one(`SELECT max(date_diff('month', lag, tanggal)) FROM (SELECT tanggal, lag(tanggal) OVER (ORDER BY tanggal) AS lag FROM ${c})`)).toBe(1);
    const p = table('datasets/terbuka/listrik-eceran-eia/penjualan_listrik.csv');
    expect(db.run(`SELECT count(DISTINCT tahun_bulan), count(DISTINCT kode_sektor), min(penjualan_gwh) >= 0 FROM ${p}`).rows[0]).toEqual([288, 5, true]);
  });

  it('CO2 OWID dan pageviews Wikipedia: cakupan sesuai keterangan', () => {
    expect(one(`SELECT count(DISTINCT country) FROM ${table('datasets/terbuka/emisi-co2-owid/co2.csv')}`)).toBe(12);
    const w = table('datasets/terbuka/wikipedia-pageviews/kunjungan_artikel.csv');
    expect(db.run(`SELECT count(DISTINCT artikel), min(tanggal), max(tanggal) FROM ${w}`).rows[0]).toEqual([10, '2023-01-01', '2024-12-31']);
  });
});
