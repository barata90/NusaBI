import { describe, expect, it } from 'vitest';
import type { ColumnMeta, TableMeta } from '../model/types';
import { FINANCE_TEMPLATE } from './defs/finance';
import { SALES_TEMPLATE } from './defs/sales';
import { nameScore, normalizeName, suggestCategory, suggestColumns, suggestMapping, tableScore, typeFit } from './match';

const col = (name: string, dataType: ColumnMeta['dataType']): ColumnMeta => ({ name, dataType, sqlType: dataType === 'text' ? 'VARCHAR' : dataType === 'date' ? 'DATE' : 'BIGINT' });
const table = (id: string, columns: ColumnMeta[]): TableMeta => ({ id, name: id, sqlName: id, columns, rowCount: 1, source: { format: 'csv', fileName: `${id}.csv` } });
const sales = SALES_TEMPLATE.tables[0]!;
const column = (id: string) => sales.columns.find((c) => c.id === id)!;

describe('pencocokan nama dan tipe', () => {
  it('normalizeName membuang diakritik, spasi, dan tanda baca', () => {
    expect(normalizeName('Customer ID')).toBe('customerid');
    expect(normalizeName('Tánggal_Transaksi ')).toBe('tanggaltransaksi');
    expect(normalizeName('  -- ')).toBe('');
  });

  it('typeFit: tanggal menerima waktu/teks/angka lewat konversi; teks menerima semua kecuali tipe lain', () => {
    expect(typeFit('date', 'date')).toBe('exact');
    expect(typeFit('date', 'datetime')).toBe('convert');
    expect(typeFit('date', 'text')).toBe('convert');
    expect(typeFit('date', 'boolean')).toBe('incompatible');
    expect(typeFit('number', 'decimal')).toBe('exact');
    expect(typeFit('number', 'text')).toBe('convert');
    expect(typeFit('number', 'date')).toBe('incompatible');
    expect(typeFit('text', 'integer')).toBe('convert');
    expect(typeFit('text', 'other')).toBe('incompatible');
  });

  it('nameScore: sama persis 100, awalan/akhiran lebih tinggi daripada di tengah, sinonim pendek hanya sama persis', () => {
    expect(nameScore(column('date'), 'Tanggal')).toBe(100);
    expect(nameScore(column('date'), 'InvoiceDate')).toBe(100);
    expect(nameScore(column('date'), 'tanggal_kirim')).toBe(77); // awalan "tanggal" (7 huruf)
    expect(nameScore(column('amount'), 'total_nilai_bersih')).toBe(75); // awalan "total" (5 huruf)
    expect(nameScore(column('quantity'), 'jml')).toBe(0);
    expect(nameScore(column('quantity'), 'qty')).toBe(100);
  });

  it('suggestColumns memilih skor tertinggi dan tidak memakai satu kolom pengguna dua kali', () => {
    const cols = [col('tanggal_kirim', 'date'), col('tanggal', 'date'), col('nilai', 'integer'), col('total', 'integer'), col('status', 'boolean')];
    const s = suggestColumns(sales, cols);
    expect(s.date).toBe('tanggal');
    expect(s.amount).toBe('nilai');
    expect(Object.values(s).filter((v) => v === 'tanggal')).toHaveLength(1);
    // Tipe tidak cocok tidak pernah disarankan.
    expect(suggestColumns(sales, [col('tanggal', 'boolean')]).date).toBeNull();
  });

  it('suggestCategory: sama persis lalu awalan/akhiran sinonim minimal 4 huruf', () => {
    const cats = FINANCE_TEMPLATE.tables.find((t) => t.id === 'account')!.columns.find((c) => c.id === 'type')!.categories!;
    expect(suggestCategory(cats, 'Pendapatan')).toBe('revenue');
    expect(suggestCategory(cats, 'REVENUE')).toBe('revenue');
    expect(suggestCategory(cats, 'Beban Pokok')).toBe('expense');
    expect(suggestCategory(cats, 'Biaya Operasional')).toBe('expense');
    expect(suggestCategory(cats, 'Expenditure')).toBe('expense');
    expect(suggestCategory(cats, 'Aset')).toBeNull();
    expect(suggestCategory(cats, '')).toBeNull();
  });
});

describe('saran pemetaan tabel', () => {
  it('tableScore: nama tabel dan cakupan kolom; dimensi tanpa kunci bernilai 0', () => {
    const product = SALES_TEMPLATE.tables.find((t) => t.id === 'product')!;
    expect(tableScore(product, table('produk', [col('kode_produk', 'text'), col('nama_produk', 'text')]))).toBe(30 + 20);
    expect(tableScore(product, table('produk', [col('nama_produk', 'text')]))).toBe(0);
  });

  it('fakta dipilih lebih dulu; dimensi dari tabel sendiri atau dibentuk dari fakta bila kunci fakta terpetakan', () => {
    const trx = table('transaksi', [col('tanggal', 'date'), col('kode_produk', 'text'), col('kode_toko', 'text'), col('nilai', 'integer')]);
    const produk = table('produk', [col('kode_produk', 'text'), col('nama_produk', 'text'), col('kategori', 'text')]);
    const m = suggestMapping(SALES_TEMPLATE, [produk, trx], 'id');
    expect(m.tables.sales!.source).toEqual({ kind: 'table', userTableId: 'transaksi' });
    expect(m.tables.product!.source).toEqual({ kind: 'table', userTableId: 'produk' });
    expect(m.tables.store!.source).toEqual({ kind: 'fromFact' });
    expect(m.tables.store!.columns.code!.userColumn).toBe('kode_toko');
    // Tanpa kode toko di fakta, dimensi toko tidak dipakai.
    const m2 = suggestMapping(SALES_TEMPLATE, [table('transaksi', [col('tanggal', 'date'), col('nilai', 'integer')])], 'en');
    expect(m2.tables.store!.source).toEqual({ kind: 'none' });
    expect(m2.locale).toBe('en');
    expect(m2.currency).toBe('IDR');
  });

  it('tabel tanggal yang sudah ada tidak dipakai sebagai sumber', () => {
    const cal: TableMeta = { ...table('kalender', [col('tanggal', 'date')]), source: { format: 'calendar', fileName: '' } };
    const m = suggestMapping(SALES_TEMPLATE, [cal], 'id');
    expect(m.tables.sales!.source).toEqual({ kind: 'none' });
  });
});
