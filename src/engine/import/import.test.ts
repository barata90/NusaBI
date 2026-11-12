import { beforeAll, describe, expect, it } from 'vitest';
import { tableToIPC, type Table } from 'apache-arrow';
import { createTestDb, type TestDb } from '../../test/duckdbNode';
import { quoteIdent } from '../sql';
import { csvReadSql, guessDecimalSeparator, guessDelimiter } from './csv';
import {
  changeColumnType,
  countConversionFailures,
  detectFormat,
  importCsv,
  importParsed,
  previewCsv,
  rowsToParsed,
  tableColumns,
  type ImportEngine,
} from './importer';
import { parquetColumnType, parseJsonText } from './sources';

let db: TestDb;
let engine: ImportEngine;

/** Adaptor engine impor di atas DuckDB Node; File diregistrasi sebagai teks. */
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
      // Bundel CJS DuckDB memakai salinan apache-arrow sendiri, jadi kirim sebagai IPC.
      const conn = db.conn as unknown as { insertArrowFromIPCStream(b: Uint8Array, o: object): void };
      conn.insertArrowFromIPCStream(tableToIPC(table, 'stream'), { name, create });
    },
  };
});

const csvFile = (name: string, text: string) => new File([text], name, { type: 'text/csv' });

describe('format & heuristik', () => {
  it('mendeteksi format dari ekstensi', () => {
    expect(detectFormat('data.CSV')).toBe('csv');
    expect(detectFormat('laporan.xlsx')).toBe('excel');
    expect(detectFormat('a.parquet')).toBe('parquet');
    expect(detectFormat('a.jsonl')).toBe('json');
    expect(detectFormat('a.pdf')).toBeNull();
    expect(() => detectFormat('lama.xls')).toThrow();
  });

  it('menebak desimal koma pada file berpemisah titik koma', () => {
    expect(guessDecimalSeparator('id;nilai\n1;1.234,56\n2;7,5', ';')).toBe(',');
    expect(guessDecimalSeparator('id,nilai\n1,1234.56', ',')).toBe('.');
    expect(guessDecimalSeparator('id;kode\n1;ABC', ';')).toBe('.');
  });

  it('menebak delimiter dari baris pertama', () => {
    expect(guessDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(guessDelimiter('a\tb\n1\t2')).toBe('\t');
  });

  it('opsi CSV diterjemahkan ke argumen read_csv', () => {
    const sql = csvReadSql('f.csv', { delimiter: ';', header: true, decimalSeparator: ',', dateFormat: '%d/%m/%Y' });
    expect(sql).toContain("delim = ';'");
    expect(sql).toContain("decimal_separator = ','");
    expect(sql).toContain("dateformat = '%d/%m/%Y'");
  });
});

describe('impor CSV', () => {
  it('format Indonesia: titik koma, desimal koma, tanggal dd/mm/yyyy', async () => {
    const file = csvFile('penjualan.csv', 'id;tanggal;nilai\n1;05/01/2024;1.234,50\n2;13/02/2024;7,25\n');
    const preview = await previewCsv(engine, file, {});
    expect(preview.csvDetected).toMatchObject({ delimiter: ';', header: true, decimalSeparator: ',' });
    expect(preview.columns.map((c) => c.dataType)).toEqual(['integer', 'date', 'decimal']);
    expect(preview.rows).toEqual([
      [1, '2024-01-05', 1234.5],
      [2, '2024-02-13', 7.25],
    ]);
  });

  it('deteksi tipe memindai seluruh file (nilai teks di baris akhir tidak menggagalkan impor)', async () => {
    const lines = ['kode,nilai', ...Array.from({ length: 30000 }, (_, i) => `${i},${i}.5`), 'X-1,3.5'];
    await importCsv(engine, csvFile('besar.csv', lines.join('\n')), 'tbl_besar', {});
    const cols = await tableColumns(engine, 'tbl_besar');
    expect(cols.map((c) => c.dataType)).toEqual(['text', 'decimal']);
    expect((await db.query('SELECT COUNT(*) FROM tbl_besar')).rows[0]).toEqual([30001]);
  });

  it('format tanggal eksplisit mengatasi ambiguitas', async () => {
    const file = csvFile('ambigu.csv', 'tgl\n01/02/2024\n03/04/2024\n');
    await importCsv(engine, file, 'tbl_ambigu', { dateFormat: '%m/%d/%Y' });
    expect((await db.query('SELECT * FROM tbl_ambigu')).rows).toEqual([['2024-01-02'], ['2024-03-04']]);
  });
});

describe('penggantian tipe kolom', () => {
  it('melaporkan nilai yang gagal dikonversi sebelum mengganti tipe', async () => {
    db.run(`CREATE TABLE tbl_ganti AS SELECT * FROM (VALUES ('10'), ('20'), ('abc'), (NULL), ('')) t(v)`);
    const check = await countConversionFailures(engine, 'tbl_ganti', 'v', 'integer');
    expect(check).toEqual({ failures: 1, sample: ['abc'] });
    await changeColumnType(engine, 'tbl_ganti', 'v', 'integer');
    const cols = await tableColumns(engine, 'tbl_ganti');
    expect(cols[0]!.sqlType).toBe('BIGINT');
    expect((await db.query(`SELECT SUM(${quoteIdent('v')}) FROM tbl_ganti`)).rows[0]).toEqual([30]);
  });

  it('teks ke boolean menerima ya/tidak', async () => {
    db.run(`CREATE TABLE tbl_bool AS SELECT * FROM (VALUES ('Ya'), ('tidak'), ('true')) t(v)`);
    await changeColumnType(engine, 'tbl_bool', 'v', 'boolean');
    expect((await db.query('SELECT * FROM tbl_bool')).rows).toEqual([[true], [false], [true]]);
  });
});

describe('sumber yang diparse di JavaScript', () => {
  it('baris Excel: header, baris kosong, dan tipe campuran', async () => {
    const parsed = rowsToParsed(
      [
        ['Kota', 'Nilai', 'Tanggal', null],
        ['Jakarta', 10, new Date(Date.UTC(2024, 0, 1)), 'x'],
        [null, null, null, null],
        ['Medan', 2.5, new Date(Date.UTC(2024, 0, 2)), 5],
      ],
      true,
    );
    expect(parsed.columns).toEqual([
      { name: 'Kota', dataType: 'text' },
      { name: 'Nilai', dataType: 'decimal' },
      { name: 'Tanggal', dataType: 'date' },
      { name: 'Kolom 4', dataType: 'text' },
    ]);
    await importParsed(engine, parsed, 'tbl_excel');
    expect((await db.query('SELECT * FROM tbl_excel ORDER BY 1')).rows).toEqual([
      ['Jakarta', 10, '2024-01-01', 'x'],
      ['Medan', 2.5, '2024-01-02', '5'],
    ]);
  });

  it('JSON array, NDJSON, berorientasi kolom, dan objek bersarang', () => {
    expect(parseJsonText('[{"a":1,"b":{"c":"x"}},{"a":2.5,"d":true}]')).toMatchObject({
      columns: [
        { name: 'a', dataType: 'decimal' },
        { name: 'b.c', dataType: 'text' },
        { name: 'd', dataType: 'boolean' },
      ],
      rows: [
        [1, 'x', null],
        [2.5, null, true],
      ],
    });
    expect(parseJsonText('{"a":1}\n{"a":2}').rows).toEqual([[1], [2]]);
    expect(parseJsonText('{"k":["a","b"],"v":[1,2]}').rows).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
    expect(parseJsonText('{"data":[{"x":"2024-01-02"}]}').columns).toEqual([{ name: 'x', dataType: 'date' }]);
  });

  it('pemetaan tipe skema Parquet', () => {
    expect(parquetColumnType({ name: 'a', type: 'INT32', logical_type: { type: 'DATE' } })).toBe('date');
    expect(parquetColumnType({ name: 'a', type: 'INT64', converted_type: 'TIMESTAMP_MICROS' })).toBe('datetime');
    expect(parquetColumnType({ name: 'a', type: 'BYTE_ARRAY', converted_type: 'UTF8' })).toBe('text');
    expect(parquetColumnType({ name: 'a', type: 'DOUBLE' })).toBe('decimal');
    expect(parquetColumnType({ name: 'a', type: 'INT64' })).toBe('integer');
  });
});

describe('tafsir titik ribuan saat impor CSV (T02)', () => {
  const a7 = 'kode;harga;stok;omzet\nA1;12.500;4.500;2.825.000\nA2;999.900;12;1.000\nA3;7.250;300;45.000\n';

  it('berkas titik koma tanpa angka desimal bertitik: titik dibaca sebagai pemisah ribuan, dengan pilihan eksplisit', async () => {
    const p = await previewCsv(engine, csvFile('a7.csv', a7), {});
    expect(p.csvDetected?.decimalSeparator).toBe(',');
    expect(p.numberAmbiguity).toEqual({ columns: ['harga', 'stok', 'omzet'], examples: ['1.000', '12.500', '4.500'], decimalSeparator: ',', auto: true });
    const harga = p.columns.findIndex((c) => c.name === 'harga');
    expect(p.rows.map((r) => r[harga])).toEqual([12500, 999900, 7250]);
    // Impor dengan opsi yang dibekukan dari pratinjau memberi nilai yang sama.
    await importCsv(engine, csvFile('a7.csv', a7), 't_a7', { ...p.csvDetected });
    expect(db.run('SELECT sum(harga), sum(stok), sum(omzet) FROM t_a7').rows[0]).toEqual([1019650, 4812, 2871000]);
  });

  it('pilihan titik desimal tetap tersedia dan tetap ditandai', async () => {
    const p = await previewCsv(engine, csvFile('a7.csv', a7), { decimalSeparator: '.' });
    expect(p.numberAmbiguity).toMatchObject({ columns: ['harga', 'stok', 'omzet'], decimalSeparator: '.', auto: false });
    const harga = p.columns.findIndex((c) => c.name === 'harga');
    expect(p.rows.map((r) => r[harga])).toEqual([12.5, 999.9, 7.25]);
  });

  it('angka desimal bertitik lain di berkas memastikan titik sebagai desimal; kolom bermakna ganda tetap ditandai', async () => {
    const p = await previewCsv(engine, csvFile('b.csv', 'kode;berat;harga\nA;1.5;12.500\nB;0.25;4.500\n'), {});
    expect(p.csvDetected?.decimalSeparator).toBe('.');
    expect(p.numberAmbiguity).toMatchObject({ columns: ['harga'], decimalSeparator: '.', auto: true });
  });

  it('berkas berpemisah koma: titik desimal dipertahankan dan kolom bermakna ganda ditandai', async () => {
    const p = await previewCsv(engine, csvFile('c.csv', 'kode,harga\nA,12.500\nB,4.500\n'), {});
    expect(p.csvDetected?.decimalSeparator).toBe('.');
    expect(p.numberAmbiguity).toMatchObject({ columns: ['harga'], decimalSeparator: '.', auto: true });
  });

  it('tanpa nilai bermakna ganda tidak ada peringatan; desimal koma yang terdeteksi tidak berubah', async () => {
    expect((await previewCsv(engine, csvFile('d.csv', 'id;nilai\n1;1.234,56\n2;7,5\n'), {})).numberAmbiguity).toBeUndefined();
    expect((await previewCsv(engine, csvFile('e.csv', 'id,nilai\n1,1234.5\n2,7\n'), {})).numberAmbiguity).toBeUndefined();
    expect((await previewCsv(engine, csvFile('f.csv', 'id;kode\n1;0.125\n2;0.500\n'), {})).numberAmbiguity).toBeUndefined();
  });

  // Pemeriksaan bertahap (100 ribu baris pertama, lalu kolom kandidat sampai akhir) harus memberi hasil
  // yang sama dengan memindai seluruh berkas: nilai penentu sengaja diletakkan sesudah baris ke-100.000.
  const besar = (row: (i: number) => string, header: string) => {
    const lines = [header];
    for (let i = 0; i < 120_000; i++) lines.push(row(i));
    return lines.join('\n') + '\n';
  };

  it('berkas besar: "12.500" yang baru muncul sesudah 100 ribu baris tetap ditandai; nilai lain sesudahnya membatalkan tanda', async () => {
    const csv = besar(
      (i) => `${i};${i === 110_000 ? '12.500' : i % 997};${i < 5 ? '1.250' : i === 115_000 ? 'x' : i % 31};kota ${i % 7}`,
      'id;qty;kode;kota',
    );
    const p = await previewCsv(engine, csvFile('besar.csv', csv), {});
    expect(p.numberAmbiguity).toEqual({ columns: ['qty'], examples: ['12.500'], decimalSeparator: ',', auto: true });
    expect(p.csvDetected?.decimalSeparator).toBe(',');
  });

  it('berkas besar: angka desimal bertitik sesudah 100 ribu baris memastikan titik sebagai desimal', async () => {
    const csv = besar((i) => `${i};${i === 3 ? '12.500' : i % 997};${i === 119_000 ? '0.75' : 'a'}`, 'id;harga;catatan');
    const p = await previewCsv(engine, csvFile('besar2.csv', csv), {});
    expect(p.numberAmbiguity).toMatchObject({ columns: ['harga'], examples: ['12.500'], decimalSeparator: '.', auto: true });
    expect(p.csvDetected?.decimalSeparator).toBe('.');
  });
});

describe('encoding CSV (T07, T08)', () => {
  // "Café “kutip” – 5€" dalam Windows-1252: “ = 0x93, ” = 0x94, – = 0x96, € = 0x80, é = 0xE9.
  const win1252 = new Uint8Array([
    ...new TextEncoder().encode('nama;nilai\n'),
    0x43, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x6b, 0x75, 0x74, 0x69, 0x70, 0x94, 0x20, 0x96, 0x20, 0x35, 0x80,
    ...new TextEncoder().encode(';10\n'),
  ]);
  const file = () => new File([win1252], 'win.csv', { type: 'text/csv' });

  it('menebak encoding: UTF-8 sah, BOM UTF-16, selain itu Windows-1252', async () => {
    const { detectEncoding } = await import('./importer');
    expect(await detectEncoding(new File(['a;b\n1;Café\n'], 'u.csv'))).toBe('utf-8');
    expect(await detectEncoding(new File([new Uint8Array([0xff, 0xfe, 0x61, 0x00])], 'w.csv'))).toBe('utf-16');
    expect(await detectEncoding(file())).toBe('windows-1252');
  });

  it('berkas Windows-1252 terbaca otomatis (aturan impor 2) dan encoding dibekukan di opsi', async () => {
    const p = await previewCsv(engine, file(), {}, 2);
    expect(p.csvDetected?.encoding).toBe('windows-1252');
    expect(p.rows).toEqual([['Café “kutip” – 5€', 10]]);
    await importCsv(engine, file(), 't_win', { ...p.csvDetected });
    expect(db.run('SELECT nama FROM t_win').rows[0]![0]).toBe('Café “kutip” – 5€');
  });

  it('galat encoding DuckDB menjadi pesan yang menuntun ke opsi Encoding, galat lain tidak', async () => {
    const { encodingError } = await import('./importer');
    expect(encodingError(new Error('Invalid Input Error: CSV Error on Line: 2 ... File is not utf-8 encoded'), 'utf-8')).toMatchObject({ code: 'encoding', detail: 'utf-8' });
    expect(encodingError(new Error('Invalid Input Error: File is not latin-1 encoded'), 'latin-1')).toMatchObject({ code: 'encoding' });
    expect(encodingError(new Error('Invalid unicode (byte sequence mismatch) detected'), 'utf-8')).toMatchObject({ code: 'encoding' });
    expect(encodingError(new Error('Could not convert string "x" to INT64'), 'utf-8')).toBeNull();
  });
});

describe('CSV ekspor Excel dengan judul dan baris total (T09)', () => {
  const a8 = ['LAPORAN STOK GUDANG;;;;', 'Per 31 Desember 2024;;;;', ';;;;', 'Kode;Nama Barang;Qty;Nilai;', '0001;Barang 1;856;84744000;', '0002;Barang 2;692;8650000;', 'TOTAL;;1548;93394000;', ''].join('\r\n');
  const file = () => new File([a8], 'a8.csv', { type: 'text/csv' });

  it('header di baris 4 terdeteksi; baris TOTAL terverifikasi ditawarkan untuk dilewati', async () => {
    const p = await previewCsv(engine, file(), {}, 2);
    expect(p.columns.map((c) => c.name).slice(0, 4)).toEqual(['Kode', 'Nama Barang', 'Qty', 'Nilai']);
    expect(p.csvDetected).toMatchObject({ skipRows: 3, header: true, skipTotalRow: true });
    expect(p.layout).toMatchObject({ headerRow: 4, detectedHeader: true, totalRow: { label: 'TOTAL', columns: ['Qty', 'Nilai'], skipped: true } });
    const { warnings } = await importCsv(engine, file(), 't_a8', { ...p.csvDetected }, 2);
    expect(warnings).toContain('totalRowSkipped:TOTAL');
    expect(db.run('SELECT count(*), sum(Qty), sum(Nilai) FROM t_a8').rows[0]).toEqual([2, 1548, 93394000]);
  });

  it('baris total disertakan bila pengguna memilihnya; aturan 1 tidak mengubah apa pun', async () => {
    const p = await previewCsv(engine, file(), { skipTotalRow: false }, 2);
    expect(p.layout?.totalRow?.skipped).toBe(false);
    await importCsv(engine, file(), 't_a8b', { ...p.csvDetected, skipTotalRow: false }, 2);
    expect(db.run('SELECT count(*) FROM t_a8b').rows[0]).toEqual([3]);
    const lama = await previewCsv(engine, file(), {});
    expect(lama.layout).toBeUndefined();
    expect(lama.csvDetected?.skipRows).toBeUndefined();
  });
});

describe('tanggal ISO tanpa jam di berkas bertanggal dd/mm/yyyy (T12)', () => {
  const csv = 'id;tgl;iso\n1;07/07/2023;2023-07-07\n2;13/02/2024;2024-02-13\n';
  it('aturan impor 2: kolom ISO tanpa jam bertipe DATE di pratinjau dan hasil impor; aturan 1 tetap seperti sebelumnya', async () => {
    const f = () => new File([csv], 't12.csv');
    const p = await previewCsv(engine, f(), {}, 2);
    expect(p.columns.find((c) => c.name === 'iso')?.sqlType).toBe('DATE');
    await importCsv(engine, f(), 't_t12', { ...p.csvDetected }, 2);
    expect((await tableColumns(db, 't_t12')).find((c) => c.name === 'iso')?.sqlType).toBe('DATE');
    expect(db.run('SELECT iso FROM t_t12 ORDER BY id').rows).toEqual([['2023-07-07'], ['2024-02-13']]);
    await importCsv(engine, f(), 't_t12_lama', { ...p.csvDetected });
    const lama = (await tableColumns(db, 't_t12_lama')).find((c) => c.name === 'iso')?.sqlType;
    expect(lama === 'TIMESTAMP' || lama === 'DATE').toBe(true);
  });
});

describe('tanggal dengan nama bulan dan serial Excel pada Ubah tipe (T13)', () => {
  it('nama bulan Indonesia/Inggris dan singkatannya; serial Excel ke tanggal dan tanggal-waktu', async () => {
    const { castExpr } = await import('./importer');
    db.run(`CREATE OR REPLACE TABLE t13 (i INTEGER, panjang VARCHAR, serial VARCHAR)`);
    db.run(`INSERT INTO t13 VALUES (1, '12 Januari 2024', '45303'), (2, '7 Juli 2023', '45114'), (3, '1-Mei-2024', '45413.5'), (4, '31 Desember 2023', '45291'), (5, '3 Aug 2024', 'abc'), (6, '29 Pebruari 2024', '0')`);
    const r = db.run(`SELECT ${castExpr('panjang', 'date', 'nama-bulan')}, ${castExpr('serial', 'date', 'serial-excel')}, ${castExpr('serial', 'datetime', 'serial-excel')} FROM t13 ORDER BY i`).rows;
    expect(r.map((x) => x[0])).toEqual(['2024-01-12', '2023-07-07', '2024-05-01', '2023-12-31', '2024-08-03', '2024-02-29']);
    expect(r.map((x) => x[1])).toEqual(['2024-01-12', '2023-07-07', '2024-05-01', '2023-12-31', null, null]);
    expect(r[2]![2]).toBe('2024-05-01 12:00:00');
  });

  it('otomatis memilih format yang membaca semua nilai; bilangan biasa tidak dibaca sebagai serial', async () => {
    const { chooseDateFormat } = await import('./importer');
    db.run(`CREATE OR REPLACE TABLE t13b (iso VARCHAR, dmy VARCHAR, bulan VARCHAR, serial VARCHAR, kode VARCHAR)`);
    db.run(`INSERT INTO t13b VALUES ('2024-01-12', '12/01/2024', '12 Januari 2024', '45303', '12'), ('2023-07-07', '07/07/2023', '7 Juli 2023', '45114', '7')`);
    expect(await chooseDateFormat(db, 't13b', 'iso', 'date')).toBeUndefined();
    expect(await chooseDateFormat(db, 't13b', 'dmy', 'date')).toBe('%d/%m/%Y');
    expect(await chooseDateFormat(db, 't13b', 'bulan', 'date')).toBe('nama-bulan');
    expect(await chooseDateFormat(db, 't13b', 'serial', 'date')).toBe('serial-excel');
    // Kode kecil bukan serial tanggal: tidak ada format yang membaca semuanya, dipakai CAST ISO (gagal dilaporkan).
    expect(await chooseDateFormat(db, 't13b', 'kode', 'date')).toBeUndefined();
  });
});

describe('serial Excel dari kolom angka (T13)', () => {
  it('kolom bilangan bulat berisi serial tanggal dikenali otomatis dan dikonversi', async () => {
    const { chooseDateFormat, castExpr } = await import('./importer');
    db.run(`CREATE OR REPLACE TABLE t13c (serial BIGINT)`);
    db.run(`INSERT INTO t13c VALUES (45303), (45114), (NULL)`);
    expect(await chooseDateFormat(db, 't13c', 'serial', 'date')).toBe('serial-excel');
    expect(db.run(`SELECT ${castExpr('serial', 'date', 'serial-excel')} FROM t13c`).rows.map((r) => r[0])).toEqual(['2024-01-12', '2023-07-07', null]);
  });
});
