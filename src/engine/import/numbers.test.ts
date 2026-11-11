import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../../test/duckdbNode';
import { castExpr, countConversionFailures, inspectNumberText } from './importer';
import { chooseNumberFormat, numberNotes, numberParseExpr, type NumberParse } from './numbers';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});

/** Mengonversi daftar teks dengan format tertentu; mengembalikan nilai hasil per baris. */
function convert(values: Array<string | null>, to: 'integer' | 'decimal', p: NumberParse): Array<number | null> {
  db.run('CREATE OR REPLACE TABLE angka (i INTEGER, v VARCHAR)');
  values.forEach((v, i) => db.run(`INSERT INTO angka VALUES (${i}, ${v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`})`));
  return db.run(`SELECT ${numberParseExpr('v', to, p)} FROM angka ORDER BY i`).rows.map((r) => r[0] as number | null);
}

async function table(values: string[]) {
  db.run('CREATE OR REPLACE TABLE kolom (v VARCHAR)');
  for (const v of values) db.run(`INSERT INTO kolom VALUES ('${v.replace(/'/g, "''")}')`);
  return inspectNumberText(db, 'kolom', 'v');
}

describe('tafsir angka teks (T03, T11)', () => {
  it('format Indonesia: ribuan titik, desimal koma, mata uang, persen, kurung bila diaktifkan', () => {
    const values = ['1.250.000', '2.300', '75', '12,5', '0,25', 'Rp 1.234.567', 'Rp. 5.000', 'IDR 10', '12,5%', '-3', '+4', '(1.500)', '1,250.5', 'abc', '', null, '1.25', ' 7 '];
    expect(convert(values, 'decimal', { format: 'id' })).toEqual([1250000, 2300, 75, 12.5, 0.25, 1234567, 5000, 10, 0.125, -3, 4, null, null, null, null, null, null, 7]);
    expect(convert(['(1.500)', '(Rp 250.000)', '-Rp 1.000', '(12,5%)'], 'decimal', { format: 'id', parens: true })).toEqual([-1500, -250000, -1000, -0.125]);
  });

  it('format internasional dan titik desimal', () => {
    expect(convert(['1,250,000', '2.300', '1,250', '$12.50', '12.5%', '1.250,5'], 'decimal', { format: 'en' })).toEqual([1250000, 2.3, 1250, 12.5, 0.125, null]);
    expect(convert(['2.300', '1.250.000', '75', '1e3', '-0.5', 'NaN', 'inf', '12,5'], 'decimal', { format: 'plain' })).toEqual([2.3, null, 75, 1000, -0.5, null, null, null]);
  });

  it('bilangan bulat: pecahan ditolak, tidak dibulatkan diam-diam', () => {
    expect(convert(['12', '12.5', '12.0', '-7', '1.500', '9007199254740991'], 'integer', { format: 'plain' })).toEqual([12, null, 12, -7, null, 9007199254740991]);
    expect(convert(['1.500', '12,5', '12,0', '(7)', '5%'], 'integer', { format: 'id', parens: true })).toEqual([1500, null, 12, -7, null]);
    // CAST lama (tanpa tafsir angka) tetap seperti versi sebelumnya: membulatkan.
    db.run("CREATE OR REPLACE TABLE lama (v VARCHAR); INSERT INTO lama VALUES ('12.5')");
    expect(db.run(`SELECT ${castExpr('v', 'integer')} FROM lama`).rows[0]![0]).toBe(13);
  });

  it('otomatis: kolom bergaya Indonesia dengan bukti dibaca format Indonesia', async () => {
    const persen = await table(['0,5%', '33,3%', '100,0%', '2,5%']);
    expect(chooseNumberFormat(persen).parse).toEqual({ format: 'id' });
    const rp = await table(['Rp 9.013.922', 'Rp 246.908', 'Rp 4.843.260']);
    expect(chooseNumberFormat(rp).parse).toEqual({ format: 'id' });
    // Bukti format memastikan "246.908" = 246.908 sehingga tidak ada catatan tafsir ganda.
    expect(numberNotes(rp, { format: 'id' })).toEqual([]);
  });

  it('otomatis: kolom dengan kurung tidak dibaca format lokal diam-diam; "2.300" dilaporkan; format dengan kurung disarankan', async () => {
    const saldo = await table(['1.250.000', '75', '2.300', '(1.500)', '(250.000)']);
    const choice = chooseNumberFormat(saldo);
    expect(choice.parse).toEqual({ format: 'plain' });
    expect(choice.suggestion).toEqual({ format: 'id', parens: true });
    expect(numberNotes(saldo, choice.parse)).toEqual([{ kind: 'dotAsDecimal', count: 1, examples: ['2.300'] }]);
    db.run("CREATE OR REPLACE TABLE saldo AS SELECT * FROM (VALUES ('1.250.000'), ('75'), ('2.300'), ('(1.500)'), ('(250.000)')) t(v)");
    const failures = await countConversionFailures(db, 'saldo', 'v', 'decimal', undefined, choice.parse);
    expect(failures.failures).toBe(3);
    const withSuggestion = await countConversionFailures(db, 'saldo', 'v', 'decimal', undefined, choice.suggestion!);
    expect(withSuggestion.failures).toBe(0);
  });

  it('otomatis: hanya nilai bertafsir ganda → tidak memilih format lokal; ditandai di format apa pun', async () => {
    const amb = await table(['2.300', '4.500', '12']);
    expect(chooseNumberFormat(amb).parse).toEqual({ format: 'plain' });
    expect(numberNotes(amb, { format: 'plain' })[0]!.kind).toBe('dotAsDecimal');
    expect(numberNotes(amb, { format: 'id' })[0]!.kind).toBe('dotAsThousands');
    expect(numberNotes(amb, { format: 'en' })[0]!.kind).toBe('dotAsDecimal');
    // Bilangan bulat polos tanpa pemisah: semua format sama, tanpa catatan.
    const polos = await table(['4500', '5', '0']);
    expect(chooseNumberFormat(polos).parse).toEqual({ format: 'id' });
    expect(numberNotes(polos, { format: 'id' })).toEqual([]);
    // Penanda kosong ("-", "N/A") tidak terbaca format apa pun: dipakai titik desimal dan dilaporkan gagal.
    const stok = await table(['4500', '5', 'N/A', '-']);
    expect(chooseNumberFormat(stok).parse).toEqual({ format: 'plain' });
  });

  it('otomatis: bukti format internasional dan bukti yang bertentangan', async () => {
    expect(chooseNumberFormat(await table(['1,234.50', '2.5', '1,250'])).parse).toEqual({ format: 'en' });
    // Campuran 1.234,5 dan 1,234.5: tidak ada format yang membaca semua nilai.
    expect(chooseNumberFormat(await table(['1.234,5', '1,234.5'])).parse).toEqual({ format: 'plain' });
  });
});
