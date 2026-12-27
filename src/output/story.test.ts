import { beforeAll, describe, expect, it } from 'vitest';
import { translate, type Lang } from '../i18n';
import type { Measure, ModelSnapshot } from '../model/types';
import type { Page, VisualConfig, VisualType } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { makeChartEnv } from '../visuals/chartEnv';
import { VisualQueryBuilder } from '../visuals/query';
import { verdictOf } from '../visuals/verdicts';
import type { PageContent } from './content';
import { fileName, formatString, liveDax, powerBiProject } from './powerbi';
import { summaryText, tourSteps } from './tour';

const measure = (id: string, name: string, expression: string, format: Measure['format'] = { kind: 'number', decimals: 0 }): Measure => ({ id, name, tableId: 't', expression, format });
const model: ModelSnapshot = {
  tables: [
    { id: 't', name: 'Data', sqlName: 't_story', rowCount: 0, source: { format: 'csv', fileName: 'd.csv' }, sortBy: { bulan: 'urut' }, hiddenColumns: ['urut'], columns: [{ name: 'tanggal', sqlType: 'DATE', dataType: 'date' }, { name: 'bulan', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'urut', sqlType: 'INTEGER', dataType: 'integer' }, { name: 'kota', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'n', sqlType: 'INTEGER', dataType: 'integer' }] },
    { id: 'k', name: "Kota's list", sqlName: 't_kota', rowCount: 0, source: { format: 'csv', fileName: 'k.csv' }, columns: [{ name: 'kota', sqlType: 'VARCHAR', dataType: 'text' }] },
  ],
  relationships: [{ id: 'r', fromTableId: 't', fromColumn: 'kota', toTableId: 'k', toColumn: 'kota', active: true }],
  measures: [measure('n', 'Orang', 'SUM(Data[n])'), measure('b', 'Bagian A', 'DIVIDE(CALCULATE(SUM(Data[n]), Data[kota] = "A"), SUM(Data[n]))', { kind: 'percent', decimals: 1 }), { ...measure('x', 'Tambahan', '0', { kind: 'percent', decimals: 0 }), parameter: { min: -0.5, max: 0.5, step: 0.05 } }],
  govern: { rules: [], entries: { 'table:t': { description: 'Satu baris setiap kota dan bulan.' } }, roles: [{ id: 'r1', name: 'Kepala kota A', rules: [{ tableId: 'k', column: 'kota', values: ['A'] }] }] },
};
const env = (lang: Lang) => makeChartEnv((k, p) => translate(lang, k, p), lang === 'id' ? 'id-ID' : 'en-US', 'light', 'standar');
const col = (column: string, tableId = 't') => ({ kind: 'column' as const, tableId, column });
const m = (id: string) => ({ kind: 'measure' as const, measureId: id });
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  // Kota A: 10, 20, 30. Kota B: 40, 30, 5.
  db.run("CREATE TABLE t_story AS SELECT CAST(d AS DATE) AS tanggal, b AS bulan, CAST(u AS INTEGER) AS urut, kota, CAST(n AS INTEGER) AS n FROM (VALUES ('2026-01-01','Jan',1,'A',10),('2026-02-01','Feb',2,'A',20),('2026-03-01','Mar',3,'A',30),('2026-01-01','Jan',1,'B',40),('2026-02-01','Feb',2,'B',30),('2026-03-01','Mar',3,'B',5)) x(d,b,u,kota,n)");
  db.run("CREATE TABLE t_kota AS SELECT * FROM (VALUES ('A'), ('B')) x(kota)");
});
const say = (type: VisualType, fields: VisualConfig['fields'], options: VisualConfig['options'] = {}, lang: Lang = 'id') => {
  const v: VisualConfig = { id: 'v', type, title: 'Uji', layout: { x: 0, y: 0, w: 1, h: 1 }, fields, options };
  const q = new VisualQueryBuilder(model).build(v, [], undefined, {});
  return verdictOf(v, q, Object.fromEntries(Object.entries(q.plans).map(([k, p]) => [k, db.run(p.sql)])), env(lang));
};

describe('kesimpulan satu kalimat untuk setiap bentuk grafik', () => {
  it('beberapa garis: awal dan akhir setiap garis', () => {
    expect(say('line', { axis: [col('tanggal')], legend: [col('kota')], values: [m('n')] }, { sort: 'axisAsc' })).toBe('Dari Jan 2026 sampai Mar 2026: A dari 10 menjadi 30; B dari 40 menjadi 5.');
    expect(say('line', { axis: [col('tanggal')], legend: [col('kota')], values: [m('n')] }, { sort: 'axisAsc' }, 'en')).toBe('From Jan 2026 to Mar 2026: A from 10 to 30; B from 40 to 5.');
  });
  it('kolom bertumpuk: yang tertinggi dan bagian terbesarnya', () => {
    // Jan 50 (B 40 = 80%), Feb 50 (B 30 = 60%), Mar 35.
    expect(say('column', { axis: [col('bulan')], legend: [col('kota')], values: [m('n')] }, { stacking: 'stacked', sort: 'axisAsc' })).toBe('Tertinggi Jan dengan 50. Bagian terbesarnya B (80%).');
  });
  it('peta panas: kotak tertinggi dan terendah', () => {
    expect(say('heatmap', { rows: [col('kota')], columns: [col('bulan')], values: [m('n')] }, {}, 'en')).toBe('The highest is B, Jan with 40. The lowest is B, Mar with 5.');
  });
  it('satu deret waktu: puncak, lalu titik terakhir dibanding sebelumnya', () => {
    // Bulanan: 50, 50, 35. Maret 30% lebih sedikit daripada Februari.
    expect(say('line', { axis: [col('tanggal')], values: [m('n')] }, { sort: 'axisAsc' }, 'en')).toBe('The highest is Jan 2026 with 50. The latest, Mar 2026, has 35: 30% less than Feb 2026.');
  });
  it('tabel: baris dengan nilai pertama tertinggi', () => {
    expect(say('table', { columns: [col('kota')], values: [m('n')] }, { totals: false }, 'en')).toBe('Orang: B is highest with 75.');
  });
});

describe('panduan halaman dan ringkasannya', () => {
  const layout = (y: number, x = 0) => ({ x, y, w: 6, h: 4 });
  const page: Page = { id: 'p', name: 'Ringkasan', visuals: [{ id: 'k2', type: 'card', layout: layout(0, 6), fields: {}, options: {} }, { id: 'g', type: 'bar', layout: layout(4), fields: {}, options: {} }, { id: 'k1', type: 'card', layout: layout(0), fields: {}, options: {} }, { id: 's', type: 'bar', layout: layout(9), fields: {}, options: {} }] };
  const content: PageContent = { name: 'Ringkasan', heading: '7 orang', figures: [{ id: 'k1', label: 'Orang', text: '7' }, { id: 'k2', label: 'Kota', text: '2' }], visuals: [{ id: 's', type: 'bar', title: 'Kedua', say: 'Kalimat penyusun.', conclusion: 'Otomatis.', columns: [], rows: [], chart: null }, { id: 'g', type: 'bar', title: 'Pertama', conclusion: 'Tertinggi A.', columns: [], rows: [], chart: null }] };
  const steps = tourSteps(page, content, env('id').t);
  it('kartu menjadi satu langkah, urutannya mengikuti letak, dan kalimat penyusun didahulukan', () => {
    expect(steps.map((s) => [s.ids.join('+'), s.text, s.auto])).toEqual([['k1+k2', 'Orang: 7. Kota: 2.', true], ['g', 'Tertinggi A.', true], ['s', 'Kalimat penyusun.', false]]);
  });
  it('ringkasan memuat halaman, kepala, dan setiap kesimpulan', () => {
    expect(summaryText(content, steps)).toBe('Ringkasan\n\n7 orang\n\nAngka utama: Orang: 7. Kota: 2.\nPertama: Tertinggi A.\nKedua: Kalimat penyusun.');
  });
});

describe('proyek Power BI', () => {
  const page: Page = {
    id: 'p',
    name: 'Satu',
    filters: [{ id: 'f', field: { tableId: 't', column: 'tanggal' }, filter: { kind: 'range', min: '2026-02-01' } }],
    visuals: [
      { id: 'a', type: 'text', layout: { x: 0, y: 0, w: 24, h: 4 }, fields: {}, options: { text: { heading: 'Ada {Orang} orang, "{Bagian A}" di A', body: '' } } },
      { id: 'b', type: 'column', title: 'Per bulan', layout: { x: 0, y: 4, w: 12, h: 10 }, fields: { axis: [{ kind: 'column', tableId: 't', column: 'tanggal', datePart: 'month' }], legend: [col('kota', 'k')], values: [m('n')] }, options: { stacking: 'stacked' } },
      { id: 'c', type: 'sensitivity', title: 'Hanya di sini', layout: { x: 12, y: 4, w: 12, h: 10 }, fields: { values: [m('n')] }, options: {} },
      { id: 'd', type: 'bar', title: 'Tetap', layout: { x: 0, y: 14, w: 12, h: 10 }, fields: { axis: [col('kota', 'k')], values: [m('n')] }, options: { ignores: ['b', 'c'] } },
      { id: 'e', type: 'bar', title: 'Menandai', layout: { x: 12, y: 14, w: 12, h: 10 }, fields: { axis: [col('kota', 'k')], values: [m('n')] }, options: { follow: 'mark', stacking: 'stacked' } },
    ],
  };
  const files = powerBiProject({ name: 'Laporan: uji', model, pages: [page], filters: [], data: { t: 'tanggal\r\n', k: 'kota\r\nA\r\n' }, palette: ['#112233', '#445566'], ink: '#000000', t: env('id').t });
  const at = (part: string) => files[Object.keys(files).find((k) => k.endsWith(part))!]!;

  it('model: measure, format, kolom pengurut, kolom bagian tanggal, dan penggeser', () => {
    const t = at('/tables/Data.tmdl');
    expect(t).toContain('/// Satu baris setiap kota dan bulan.\ntable Data\n');
    expect(t).toContain('\tmeasure Orang = SUM(Data[n])\n\t\tformatString: #,0\n');
    expect(t).toContain("\tmeasure Tambahan = SELECTEDVALUE('Tambahan values'[Value], 0)\n\t\tformatString: 0%\n");
    expect(t).toContain('\t\tsortByColumn: urut\n');
    expect(t).toContain("\tcolumn 'tanggal (month)' = MONTH(Data[tanggal])\n");
    expect(t).toContain('{{"tanggal", type date}, {"bulan", type text}, {"urut", Int64.Type}');
    expect(at("/tables/Tambahan values.tmdl")).toContain('source = GENERATESERIES(-0.5, 0.5, 0.05)');
  });
  it('relasi dan peran memakai nama yang dikutip dengan benar', () => {
    expect(at('/relationships.tmdl')).toContain("\tfromColumn: Data.kota\n\ttoColumn: 'Kota''s list'.kota\n");
    expect(at('/roles/Kepala kota A.tmdl')).toBe("role 'Kepala kota A'\n\tmodelPermission: read\n\n\ttablePermission 'Kota''s list' = [kota] IN {\"A\"}\n");
  });
  it('kalimat dengan angka hidup menjadi measure yang menulis kalimatnya', () => {
    expect(liveDax('Ada {Orang} orang, "{Bagian A}" di A', model)).toBe('"Ada " & FORMAT([Orang], "#,0") & " orang, """ & FORMAT([Bagian A], "0.0%") & """ di A"');
    expect(at('/tables/Data.tmdl')).toContain("\tmeasure 'Satu, kepala' = \"Ada \" & FORMAT([Orang]");
  });
  it('halaman: visual yang sepadan ikut, yang tidak ada padanannya dicatat', () => {
    const visuals = Object.keys(files).filter((k) => k.endsWith('visual.json')).map((k) => (JSON.parse(files[k]!) as { visual: { visualType: string } }).visual.visualType);
    expect(visuals.sort()).toEqual(['barChart', 'cardVisual', 'clusteredBarChart', 'columnChart']);
    expect(files['README.txt']).toContain('- Satu: Hanya di sini (Kepekaan dan target)');
    const filter = (JSON.parse(at('page.json')) as { filterConfig: { filters: Array<{ filter: { Where: unknown[] } }> } }).filterConfig.filters[0]!.filter.Where[0];
    expect(JSON.stringify(filter)).toContain("datetime'2026-02-01T00:00:00'");
  });
  it('grafik yang mengabaikan atau menandai pilihan di grafik lain melakukannya juga di Power BI', () => {
    const named = Object.fromEntries(Object.entries(files).filter(([k]) => k.endsWith('visual.json')).map(([, v]) => JSON.parse(v) as { name: string; visual: { visualType: string } }).map((v) => [v.visual.visualType, v.name]));
    // Yang tidak ikut ditulis (kepekaan) tidak disebut.
    expect((JSON.parse(at('page.json')) as { visualInteractions: unknown }).visualInteractions).toEqual([
      { source: named.columnChart, target: named.clusteredBarChart, type: 'NoFilter' },
      { source: named.columnChart, target: named.barChart, type: 'HighlightFilter' },
      { source: named.clusteredBarChart, target: named.barChart, type: 'HighlightFilter' },
    ]);
    // Selain itu sebuah klik menyaring, sama seperti di NusaBI; bawaan Power BI adalah menandai.
    expect(JSON.parse(at('/definition/report.json')) as object).toMatchObject({ settings: { defaultFilterActionIsDataFilter: true } });
  });
  it('angka yang tidak ada ditulis dengan tulisannya sendiri, dan teks tidak diformat', () => {
    const more = { ...model, measures: [{ ...model.measures[0]!, id: 'x', name: 'Gaji', format: { kind: 'number' as const, blank: 'tidak diumumkan' } }, { ...model.measures[0]!, id: 'y', name: 'Bulan', format: { kind: 'text' as const } }] };
    expect(liveDax('{Bulan}: {Gaji}', more)).toBe('[Bulan] & ": " & IF(ISBLANK([Gaji]), "tidak diumumkan", FORMAT([Gaji], "#,0"))');
  });
  it('nama berkas sah di Windows, dan ekspor ulang menghasilkan berkas yang sama', () => {
    expect(Object.keys(files)).toContain('Laporan_ uji.pbip');
    expect(fileName('a/b:c. ')).toBe('a_b_c');
    expect(powerBiProject({ name: 'Laporan: uji', model, pages: [page], filters: [], data: { t: 'tanggal\r\n', k: 'kota\r\nA\r\n' }, palette: ['#112233', '#445566'], ink: '#000000', t: env('id').t })).toEqual(files);
    expect([formatString({ kind: 'currency', currency: 'IDR' }), formatString({ kind: 'auto' }), formatString({ kind: 'percent' })]).toEqual(['"Rp"#,0', '#,0.##', '0.0%']);
  });
});
