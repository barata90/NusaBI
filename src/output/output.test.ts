import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { translate } from '../i18n';
import type { ModelSnapshot } from '../model/types';
import type { VisualConfig, VisualType } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { makeChartEnv } from '../visuals/chartEnv';
import { VisualQueryBuilder } from '../visuals/query';
import { visualContent } from './content';
import { csvText } from './csv';
import { pptxFile } from './pptx';
import { columnName, excelDate, sheetNames, xlsxFile } from './xlsx';

const model: ModelSnapshot = {
  tables: [{ id: 't', name: 'Data', sqlName: 't_data', rowCount: 0, source: { format: 'csv', fileName: 'd.csv' }, columns: [{ name: 'bulan', sqlType: 'DATE', dataType: 'date' }, { name: 'seri', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'nilai', sqlType: 'INTEGER', dataType: 'integer' }] }],
  relationships: [],
  measures: [{ id: 'm', name: 'Jumlah', tableId: 't', expression: 'SUM(Data[nilai])', format: { kind: 'number', decimals: 0 } }],
};
const env = makeChartEnv((k, p) => translate('id', k, p), 'id-ID', 'light', 'standar');
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  // Tiga seri selama 60 bulan: 180 baris, nilai = nomor bulan × 10 + nomor seri.
  db.run("CREATE TABLE t_data AS SELECT CAST(DATE '2020-01-01' + INTERVAL (b) MONTH AS DATE) AS bulan, 'S' || s AS seri, CAST(b * 10 + s AS INTEGER) AS nilai FROM range(0, 60) x(b), range(1, 4) y(s)");
});
const visual = (type: VisualType, fields: VisualConfig['fields'], options: VisualConfig['options'] = {}): VisualConfig => ({ id: 'v', type, title: 'Uji', layout: { x: 0, y: 0, w: 1, h: 1 }, fields, options });
const content = (v: VisualConfig) => {
  const q = new VisualQueryBuilder(model).build(v, [], undefined, {});
  return visualContent(v, q, Object.fromEntries(Object.entries(q.plans).map(([k, p]) => [k, db.run(p.sql)])), env)!;
};
const col = (column: string) => ({ kind: 'column' as const, tableId: 't', column });
const jumlah = { kind: 'measure' as const, measureId: 'm' };

describe('isi visual yang dibawa keluar', () => {
  it('grafik berseri membawa semua kategori dan semua seri, walaupun barisnya melebihi batas kategori', () => {
    const c = content(visual('line', { axis: [col('bulan')], legend: [col('seri')], values: [jumlah] }, { sort: 'axisAsc', maxCategories: 100 }));
    expect(c.chart!.categories).toHaveLength(60);
    expect([c.chart!.categories[0], c.chart!.categories.at(-1)]).toEqual(['Jan 2020', 'Des 2024']);
    expect(c.chart!.series.map((s) => [s.name, s.values[0], s.values.at(-1)])).toEqual([['S1', 1, 591], ['S2', 2, 592], ['S3', 3, 593]]);
    expect(c.rows).toHaveLength(180);
  });
  it('batas kategori tetap berlaku untuk sumbu', () => {
    const c = content(visual('column', { axis: [col('bulan')], legend: [col('seri')], values: [jumlah] }, { sort: 'axisAsc', maxCategories: 10 }));
    expect(c.chart!.categories).toHaveLength(10);
    expect(c.chart!.series.every((s) => s.values.every((v) => v !== null))).toBe(true);
  });
  it('grafik satu ukuran mendapat kesimpulan, dengan bulan ditulis tanpa tanggal', () => {
    const c = content(visual('line', { axis: [col('bulan')], values: [jumlah] }, { sort: 'axisAsc' }));
    expect(c.conclusion).toContain('Des 2024');
    // Bulan terakhir: 591 + 592 + 593.
    expect(c.chart!.series[0]!.values.at(-1)).toBe(1776);
  });
  it('peta panas menjadi tabel baris dan kolom', () => {
    const c = content(visual('heatmap', { rows: [col('seri')], columns: [col('bulan')], values: [jumlah] }));
    expect([c.rows.length, c.columns.length]).toEqual([3, 61]);
    expect(c.rows[1]!.slice(0, 3)).toEqual(['S2', 2, 12]);
  });
});

describe('berkas Excel', () => {
  const read = (file: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(file)).map(([k, v]) => [k, strFromU8(v)]));
  it('angka, tanggal, dan teks disimpan menurut jenisnya', () => {
    const f = read(xlsxFile([{ name: 'A/B: uji', columns: [{ label: 'Tanggal', dataType: 'date' }, { label: 'Bagian', dataType: 'decimal', format: { kind: 'percent', decimals: 1 } }, { label: 'Nama', dataType: 'text' }], rows: [['2026-12-27', 0.25, 'a < b & "c"'], [null, null, '']] }]));
    expect(f['xl/workbook.xml']).toContain('name="A B uji"');
    // 27 Desember 2026 adalah hari ke-46383 menurut Excel.
    expect(f['xl/worksheets/sheet1.xml']).toContain('<c r="A2" s="3"><v>46383</v></c><c r="B2" s="4"><v>0.25</v></c>');
    expect(f['xl/worksheets/sheet1.xml']).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(f['xl/styles.xml']).toContain('formatCode="0.0%"');
  });
  it('nama lembar sah dan tidak berulang, nama kolom sampai AA', () => {
    expect(sheetNames(['Halaman yang namanya sangat panjang sekali', 'Halaman yang namanya sangat panjang juga', '', 'x', 'X'])).toEqual(['Halaman yang namanya sangat panj', 'Halaman yang namanya sangat p 2', 'Sheet 3', 'x', 'X 2'].map((s) => s.slice(0, 31)));
    expect([columnName(0), columnName(25), columnName(26), columnName(701)]).toEqual(['A', 'Z', 'AA', 'ZZ']);
    expect(excelDate('1900-03-01')).toBe(61);
    expect(excelDate('bukan tanggal')).toBeNull();
  });
});

describe('berkas PowerPoint', () => {
  it('memuat grafik asli beserta lembar datanya, dan setiap bagian terdaftar', () => {
    const file = unzipSync(
      pptxFile({ title: 'Judul & uji', subtitle: 'x', colors: ['#112233', '#445566'], ink: '#000000', cover: '#ffffff', font: 'Calibri', slides: [{ title: 'Grafik', lead: 'Satu kalimat', chart: { kind: 'bar', stacked: false, categories: ['A', 'B'], series: [{ name: 'S', values: [1, null] }], percent: false, format: '#,##0' } }, { title: 'Tabel', table: { columns: ['a', 'b'], rows: [['x', '1']], numeric: [false, true] } }] }),
    );
    const names = Object.keys(file);
    expect(names[0]).toBe('[Content_Types].xml');
    const types = strFromU8(file['[Content_Types].xml']!);
    for (const n of names.filter((x) => /\/(slides|charts)\/[^/]+\.xml$/.test(x))) expect(types).toContain(`PartName="/${n}"`);
    const chart = strFromU8(file['ppt/charts/chart1.xml']!);
    // Batang mendatar dibaca dari atas, jadi urutannya dibalik; nilai kosong tidak ditulis sebagai nol.
    expect(chart).toContain('<c:pt idx="0"><c:v>B</c:v></c:pt><c:pt idx="1"><c:v>A</c:v></c:pt>');
    expect(chart).toContain('<c:ptCount val="2"/><c:pt idx="1"><c:v>1</c:v></c:pt>');
    expect(names).toContain('ppt/embeddings/data1.xlsx');
    expect(strFromU8(file['ppt/slides/slide1.xml']!)).toContain('Judul &amp; uji');
  });
  it('CSV mengutip teks yang memuat koma, kutip, atau baris baru', () => {
    expect(csvText({ columns: ['a', 'b'], rows: [['x, y', 1], ['"z"', null]] })).toBe('a,b\r\n"x, y",1\r\n"""z""",\r\n');
  });
});
