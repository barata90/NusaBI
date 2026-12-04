import { beforeEach, describe, expect, it } from 'vitest';
import { tableColumns, tableRowCount } from '../engine/import/importer';
import { quoteIdent } from '../engine/sql';
import type { Measure, TableMeta } from '../model/types';
import { VisualQueryBuilder } from '../visuals/query';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { nodeEngine } from '../test/loadReport';
import { materializePlan } from './apply';
import { FINANCE_TEMPLATE } from './defs/finance';
import { SALES_TEMPLATE } from './defs/sales';
import { suggestMapping } from './match';
import { planTemplate } from './plan';
import type { TemplateDef, TemplateMapping } from './types';
import { validateMapping } from './validate';

/** Kasus tepi validasi dan penerapan pada tabel kecil yang dibuat langsung di DuckDB. */

// Satu DB per test: nama tabel fisik hanya dijamin unik di dalam satu model.
let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
}, 120_000);

let seq = 0;
async function table(name: string, select: string): Promise<TableMeta> {
  const sqlName = `t${++seq}_${name.replace(/\W+/g, '_')}`;
  db.run(`CREATE TABLE ${quoteIdent(sqlName)} AS ${select}`);
  return { id: sqlName, name, sqlName, columns: await tableColumns(db, sqlName), rowCount: await tableRowCount(db, sqlName), source: { format: 'csv', fileName: `${name}.csv` } };
}

async function apply(tpl: TemplateDef, mapping: TemplateMapping, tables: TableMeta[], existing: { measures?: Measure[]; pageNames?: string[] } = {}) {
  const validation = await validateMapping(db, tpl, mapping, tables);
  let n = 0;
  const plan = planTemplate({
    tpl,
    mapping,
    columns: validation.columns,
    categories: validation.categories,
    tables,
    relationships: [],
    measures: existing.measures ?? [],
    pageNames: existing.pageNames ?? [],
    newId: (p) => `${p}_${seq}_${++n}`,
  });
  const applied = await materializePlan(nodeEngine(db), plan, { tables, relationships: [], measures: existing.measures ?? [] });
  const model = { tables: applied.tables, relationships: applied.relationships, measures: [...(existing.measures ?? []), ...applied.measures] };
  const b = new VisualQueryBuilder(model);
  const value = (name: string) => Number(db.run(b.plan([], [b.compile(b.resolve({ kind: 'measure', measureId: model.measures.find((m) => m.name === name)!.id }))], []).sql).rows[0]![0]);
  return { validation, plan, applied, value };
}

describe('konversi tipe', () => {
  it('tanggal teks dd/mm/yyyy dan angka teks berformat Indonesia dikonversi; nilai gagal dihitung dan diberi contoh', async () => {
    const t = await table(
      'penjualan',
      `SELECT * FROM (VALUES ('31/01/2024', '1.234,50'), ('01/02/2024', '2.000'), ('bukan tanggal', '10,25'), ('15/02/2024', 'n/a')) v(tgl, nilai)`,
    );
    const mapping = suggestMapping(SALES_TEMPLATE, [t], 'id');
    // Seperti dialog impor: format lokal hanya dipilih otomatis bila semua nilai terbaca ("n/a" tidak).
    const auto = await validateMapping(db, SALES_TEMPLATE, mapping, [t]);
    expect(auto.columns.find((c) => c.column === 'amount')).toMatchObject({ number: { format: 'plain' }, failures: 3 });
    mapping.tables.sales!.columns.amount = { userColumn: 'nilai', number: { format: 'id' } };
    const { validation, applied, value } = await apply(SALES_TEMPLATE, mapping, [t]);
    const date = validation.columns.find((c) => c.table === 'sales' && c.column === 'date')!;
    const amount = validation.columns.find((c) => c.table === 'sales' && c.column === 'amount')!;
    expect(date).toMatchObject({ state: 'mapped', userColumn: 'tgl', fit: 'convert', dateFormat: '%d/%m/%Y', failures: 1, sample: ['bukan tanggal'] });
    expect(amount).toMatchObject({ state: 'mapped', userColumn: 'nilai', fit: 'convert', number: { format: 'id' }, failures: 1, sample: ['n/a'] });
    expect(validation.ok).toBe(true);
    expect(validation.warnings.filter((w) => w.code === 'conversionFailures').map((w) => w.column)).toEqual(['date', 'amount']);
    expect(applied.issues).toEqual([]);
    expect(value('Total Penjualan')).toBe(1234.5 + 2000 + 10.25);
    const fact = applied.tables.find((x) => x.id === t.id)!;
    expect(fact.columns.find((c) => c.name === 'Tanggal')?.dataType).toBe('date');
    // Langkah template diberi label dan disimpan sesudah data mentah dipisahkan.
    expect(fact.rawSqlName).toBeTruthy();
    expect(fact.steps!.map((s) => s.label)).toEqual(['Penjualan: ganti nama kolom sesuai template', 'Penjualan: ubah tipe kolom sesuai template']);
  });
});

describe('galat validasi', () => {
  it('kolom wajib tidak ada, tipe tidak cocok, kolom tidak ditemukan, dan kolom dipakai dua kali', async () => {
    const t = await table('data', `SELECT DATE '2024-01-01' AS tanggal, TRUE AS aktif, 5 AS qty`);
    const mapping = suggestMapping(SALES_TEMPLATE, [t], 'id');
    const sales = mapping.tables.sales!;
    sales.columns.amount = { userColumn: 'aktif' };
    sales.columns.customer = { userColumn: 'hilang' };
    sales.columns.region = { userColumn: 'qty' };
    const v = await validateMapping(db, SALES_TEMPLATE, mapping, [t]);
    expect(v.ok).toBe(false);
    expect(v.errors.map((e) => `${e.code}:${e.column}`).sort()).toEqual(['columnNotFound:customer', 'duplicateColumn:region', 'incompatibleType:amount']);
    // Tanpa nilai dan tanpa harga: nilai penjualan tidak dapat dibentuk.
    sales.columns = { date: { userColumn: 'tanggal' }, quantity: { userColumn: 'qty' } };
    const v2 = await validateMapping(db, SALES_TEMPLATE, mapping, [t]);
    expect(v2.errors.map((e) => `${e.code}:${e.column}`)).toEqual(['requiredMissing:amount']);
  });

  it('tabel pengguna dipakai dua tabel template; fakta wajib tidak dipilih', async () => {
    const t = await table('trx', `SELECT DATE '2024-01-01' AS tanggal, 'P1' AS kode_produk, 10 AS nilai`);
    const mapping = suggestMapping(SALES_TEMPLATE, [t], 'id');
    mapping.tables.product = { source: { kind: 'table', userTableId: t.id }, columns: { code: { userColumn: 'kode_produk' } } };
    const v = await validateMapping(db, SALES_TEMPLATE, mapping, [t]);
    expect(v.errors.map((e) => e.code)).toEqual(['tableUsedTwice']);
    expect(v.errors[0]!.params).toMatchObject({ user: 'trx', a: 'Penjualan', b: 'Produk' });
    mapping.tables.sales!.source = { kind: 'none' };
    mapping.tables.product = { source: { kind: 'none' }, columns: {} };
    expect((await validateMapping(db, SALES_TEMPLATE, mapping, [t])).errors.map((e) => e.code)).toEqual(['factMissing']);
  });

  it('kunci dimensi ganda menjadi galat; kunci kosong dan baris fakta tanpa pasangan menjadi peringatan', async () => {
    const trx = await table('transaksi', `SELECT * FROM (VALUES (DATE '2024-01-01', 'P1', 10), (DATE '2024-01-02', 'P9', 5)) v(tanggal, kode_produk, nilai)`);
    const dup = await table('produk', `SELECT * FROM (VALUES ('P1', 'Kopi'), ('P1', 'Teh'), (NULL, 'Tanpa kode')) v(kode_produk, nama_produk)`);
    const mapping = suggestMapping(SALES_TEMPLATE, [trx, dup], 'id');
    expect(mapping.tables.product!.source).toEqual({ kind: 'table', userTableId: dup.id });
    const v = await validateMapping(db, SALES_TEMPLATE, mapping, [trx, dup]);
    expect(v.errors.map((e) => [e.code, e.params.n, e.sample])).toEqual([['keyDuplicates', 1, ['P1']]]);
    expect(v.warnings.find((w) => w.code === 'keyBlanks')?.params.n).toBe(1);
    // Kunci unik: baris fakta P9 tidak punya pasangan di tabel produk.
    const ok = await table('produk', `SELECT * FROM (VALUES ('P1', 'Kopi')) v(kode_produk, nama_produk)`);
    const mapping2 = suggestMapping(SALES_TEMPLATE, [trx, ok], 'id');
    const v2 = await validateMapping(db, SALES_TEMPLATE, mapping2, [trx, ok]);
    expect(v2.ok).toBe(true);
    expect(v2.warnings.find((w) => w.code === 'orphanRows')).toMatchObject({ table: 'sales', column: 'product', params: { n: 1 }, sample: ['P9'] });
  });

  it('kolom kategori tanpa satu pun nilai yang dipetakan menjadi galat', async () => {
    const trx = await table('jurnal', `SELECT DATE '2024-01-01' AS tanggal, 'A1' AS kode_akun, 100 AS nilai`);
    const akun = await table('akun', `SELECT 'A1' AS kode_akun, 'Kas' AS nama_akun, 'Aset' AS kelompok`);
    const mapping = suggestMapping(FINANCE_TEMPLATE, [trx, akun], 'id');
    const v = await validateMapping(db, FINANCE_TEMPLATE, mapping, [trx, akun]);
    expect(v.errors.map((e) => `${e.code}:${e.column}`)).toEqual(['categoryEmpty:type']);
    // Pilihan pengguna menggantikan saran: "Aset" dipetakan ke Beban.
    mapping.tables.account!.columns.type!.values = { Aset: 'expense' };
    const v2 = await validateMapping(db, FINANCE_TEMPLATE, mapping, [trx, akun]);
    expect(v2.ok).toBe(true);
    expect(v2.categories['account.type']).toEqual([{ value: 'Aset', rows: 1, category: 'expense' }]);
  });
});

describe('penerapan', () => {
  it('kolom pengguna yang namanya bentrok dengan kolom template diberi akhiran; nama measure dan halaman dibuat unik', async () => {
    const t = await table('penjualan', `SELECT DATE '2024-01-01' AS tanggal, 2 AS qty, 1500 AS harga, 'lama' AS "Nilai Penjualan"`);
    const mapping = suggestMapping(SALES_TEMPLATE, [t], 'id');
    // "Nilai Penjualan" bertipe teks: tidak cocok sebagai nilai, jadi nilai dibentuk dari jumlah × harga.
    mapping.tables.sales!.columns.amount = { userColumn: null };
    const existing: Measure[] = [{ id: 'm0', name: 'Total Penjualan', tableId: 'x', expression: '1', format: { kind: 'auto' } }];
    const { applied, plan, value } = await apply(SALES_TEMPLATE, mapping, [t], { measures: existing, pageNames: ['Ringkasan Penjualan'] });
    const fact = applied.tables.find((x) => x.id === t.id)!;
    expect(fact.columns.map((c) => c.name)).toEqual(['Tanggal', 'Jumlah', 'Harga Satuan', 'Nilai Penjualan (asal)', 'Nilai Penjualan']);
    expect(plan.measures.find((m) => m.expression === 'SUM(Penjualan[Nilai Penjualan])')?.name).toBe('Total Penjualan (2)');
    expect(value('Total Penjualan (2)')).toBe(3000);
    expect(plan.pages.map((p) => p.name)).toEqual(['Ringkasan Penjualan (2)']);
    // Tanpa produk dan pelanggan, halaman kedua tidak punya visual data.
    expect(plan.skipped.filter((x) => x.kind === 'page')).toEqual([{ kind: 'page', name: 'Produk dan Pelanggan', missing: [] }]);
    // Measure template lain merujuk nama measure yang sudah dibuat unik.
    expect(plan.measures.find((m) => m.name === 'Rata-rata per Transaksi')?.expression).toBe('DIVIDE([Total Penjualan (2)], [Jumlah Transaksi])');
  });

  it('kategori dibentuk dengan SWITCH sesuai tipe kolom sumber; nilai lain menjadi BLANK', async () => {
    const trx = await table('jurnal', `SELECT * FROM (VALUES (2024, 1, 'A1', 100), (2024, 2, 'A2', 40), (2024, 2, 'A3', 999)) v(tahun, bulan, kode_akun, nilai)`);
    const akun = await table('akun', `SELECT * FROM (VALUES ('A1', 1), ('A2', 2), ('A3', 3)) v(kode_akun, kelompok)`);
    const mapping = suggestMapping(FINANCE_TEMPLATE, [trx, akun], 'id');
    mapping.tables.account!.columns.type!.values = { '1': 'revenue', '2': 'expense', '3': null };
    const { validation, plan, value } = await apply(FINANCE_TEMPLATE, mapping, [trx, akun]);
    expect(validation.ok).toBe(true);
    const account = plan.tables.find((x) => x.id === akun.id)!;
    const sw = account.steps!.find((s) => s.kind === 'addColumn' && s.name === 'Jenis Akun');
    expect(sw).toMatchObject({ expression: 'SWITCH([kelompok], 1, "Pendapatan", 2, "Beban", BLANK())' });
    expect(value('Pendapatan')).toBe(100);
    expect(value('Beban')).toBe(40);
    expect(value('Surplus (Defisit)')).toBe(60);
  });
});
