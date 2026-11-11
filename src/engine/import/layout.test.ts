import { describe, expect, it } from 'vitest';
import { rowsToParsed } from './importer';
import { detectHeaderRow, detectTotalRow } from './layout';

/** Sheet "Laporan" ala ekspor Excel: judul dua baris, baris kosong, header di baris 4, kolom kosong, baris TOTAL. */
const laporan: unknown[][] = [
  ['LAPORAN PENJUALAN BULANAN', null, null, null, null],
  ['Periode: Januari - Desember 2024', null, null, null, null],
  [null, null, null, null, null],
  ['Wilayah', 'Bulan', 'Unit', null, 'Penjualan'],
  ['Barat', 'Januari', 34, null, 3_332_000],
  [null, 'Februari', 275, null, 41_387_500],
  ['Timur', 'Januari', 10, null, 1_000_000],
  ['TOTAL', null, 319, null, 45_719_500],
];

describe('baris header dan baris total (T09)', () => {
  it('header dicari di bawah baris judul yang jarang; berkas biasa tetap header di baris 1', () => {
    expect(detectHeaderRow(laporan)).toBe(3);
    expect(detectHeaderRow([['id', 'nama'], [1, 'a']])).toBe(0);
    // Tanpa header (baris pertama data): tidak ada yang dilewati.
    expect(detectHeaderRow([[1, 'a', 2], [2, 'b', 3]])).toBe(0);
    // Baris lebar pertama berisi angka: data, bukan header, walau ada baris teks lebar sesudahnya.
    expect(detectHeaderRow([['Judul'], [1, 2, 3], ['a', 'b', 'c']])).toBe(0);
  });

  it('baris total hanya dikenali bila diawali kata total dan semua angkanya sama dengan jumlah di atasnya', () => {
    const names = ['Wilayah', 'Bulan', 'Unit', 'x', 'Penjualan'];
    const body = laporan.slice(4);
    expect(detectTotalRow(names, body)).toEqual({ index: 3, label: 'TOTAL', columns: ['Unit', 'Penjualan'] });
    const salah = body.map((r, i) => (i === 3 ? ['TOTAL', null, 319, null, 1] : r));
    expect(detectTotalRow(names, salah)).toBeNull();
    const bukanTotal = body.map((r, i) => (i === 3 ? ['Barat', null, 319, null, 45_719_500] : r));
    expect(detectTotalRow(names, bukanTotal)).toBeNull();
  });

  it('aturan impor 2: header baris 4, kolom kosong tanpa nama dibuang, baris TOTAL dilewati dan dilaporkan', () => {
    const p = rowsToParsed(laporan, true, { detect: true });
    expect(p.columns.map((c) => c.name)).toEqual(['Wilayah', 'Bulan', 'Unit', 'Penjualan']);
    expect(p.rows).toHaveLength(3);
    expect(p.rows.reduce((s, r) => s + Number(r[3]), 0)).toBe(45_719_500);
    expect(p.layout).toEqual({ headerRow: 4, detectedHeader: true, totalRow: { label: 'TOTAL', columns: ['Unit', 'Penjualan'], skipped: true }, droppedColumns: ['Kolom 4'] });
  });

  it('pilihan pengguna dihormati: baris total disertakan, header di baris lain', () => {
    const p = rowsToParsed(laporan, true, { detect: true, skipTotalRow: false });
    expect(p.rows).toHaveLength(4);
    expect(p.layout?.totalRow?.skipped).toBe(false);
    const h = rowsToParsed(laporan, true, { detect: true, headerRow: 1 });
    expect(h.columns[0]!.name).toBe('LAPORAN PENJUALAN BULANAN');
    expect(h.layout?.detectedHeader).toBe(false);
  });

  it('aturan impor 1 (laporan lama): baris pertama header, tidak ada yang dibuang', () => {
    const p = rowsToParsed(laporan, true);
    expect(p.columns[0]!.name).toBe('LAPORAN PENJUALAN BULANAN');
    expect(p.rows).toHaveLength(6);
    expect(p.layout).toBeUndefined();
  });
});

describe('sheet tersembunyi (T14)', () => {
  it('status hidden dan veryHidden dibaca dari workbook.xml; nama dengan entitas XML didekode', async () => {
    const { hiddenSheetsFromWorkbookXml } = await import('./sources');
    const xml = `<workbook><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet state="hidden" name="Rahasia" sheetId="2" r:id="rId2"/>
      <sheet name="R&amp;D" sheetId="3" state="veryHidden" r:id="rId3"/><sheet name="Tipe" sheetId="4" state="visible" r:id="rId4"/></sheets></workbook>`;
    expect(hiddenSheetsFromWorkbookXml(xml)).toEqual(['Rahasia', 'R&D']);
  });
});
