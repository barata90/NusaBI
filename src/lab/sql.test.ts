import { beforeAll, describe, expect, it } from 'vitest';
import type { TableMeta } from '../model/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { translate } from '../i18n';
import { makeChartEnv } from '../visuals/chartEnv';
import { labReading } from './reading';
import { labProblem, labSql, layoutSql, pythonScript, readableSql, starterSql, usedTables } from './sql';

const tables: TableMeta[] = [
  { id: 'a', name: 'Penjualan', sqlName: 'tbl_penjualan', rowCount: 3, source: { format: 'csv', fileName: 'p.csv' }, columns: [{ name: 'kota', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'nilai', sqlType: 'INTEGER', dataType: 'integer' }] },
  { id: 'b', name: 'Kota Besar', sqlName: 'tbl_kota_besar', rowCount: 2, source: { format: 'csv', fileName: 'k.csv' }, columns: [{ name: 'kota', sqlType: 'VARCHAR', dataType: 'text' }] },
];
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  db.run("CREATE TABLE tbl_penjualan AS SELECT * FROM (VALUES ('Palu', 5), ('Kendari', 9), ('Palu', 7)) v(kota, nilai)");
  db.run("CREATE TABLE tbl_kota_besar AS SELECT * FROM (VALUES ('Palu'), ('Kendari')) v(kota)");
});

describe('SQL pembaca', () => {
  it('hanya satu perintah baca yang diterima', () => {
    expect(labProblem('  ')).toBe('empty');
    expect(labProblem('-- hanya catatan')).toBe('empty');
    expect(labProblem('SELECT 1; DROP TABLE x')).toBe('several');
    expect(labProblem('DELETE FROM Penjualan')).toBe('notRead');
    expect(labProblem("SELECT ';' AS titik_koma -- ; bukan perintah\n;")).toBeNull();
    expect(labProblem('WITH a AS (SELECT 1) SELECT * FROM a')).toBeNull();
    expect(labProblem('FROM Penjualan SELECT kota')).toBeNull();
  });
  it('tabel dikenal lewat nama tampilannya, dan urutan hasil dipertahankan', () => {
    const r = db.run(labSql('SELECT kota, SUM(nilai) AS total FROM Penjualan GROUP BY 1 ORDER BY total DESC;', tables));
    expect(r.columns).toEqual(['kota', 'total']);
    expect(r.rows.map((x) => [x[0], Number(x[1])])).toEqual([['Palu', 12], ['Kendari', 9]]);
    expect(db.run(labSql('SELECT count(*) FROM "Kota Besar" JOIN Penjualan USING (kota)', tables)).rows[0]![0]).toBe(3);
    expect(usedTables('select 1', tables)).toEqual([]);
  });
  it('perintah yang menyelundup lewat kurung tetap ditolak DuckDB', () => {
    expect(() => db.run(labSql('SELECT 1) AS a, (DROP TABLE tbl_penjualan', tables))).toThrow();
    expect(db.run('SELECT count(*) FROM tbl_penjualan').rows[0]![0]).toBe(3);
  });
  it('SQL visual ditulis dengan nama tabel yang dikenal pembaca', () => {
    const sql = readableSql('SELECT "tbl_kota_besar"."kota" FROM "tbl_kota_besar" JOIN "tbl_penjualan" ON TRUE', tables);
    expect(sql).toBe('SELECT "Kota Besar"."kota" FROM "Kota Besar" JOIN "Penjualan" ON TRUE');
    expect(db.run(labSql(sql, tables)).rows).toHaveLength(6);
    expect(layoutSql('SELECT a, (SELECT max(b) FROM t) FROM t WHERE c = \' from x\' GROUP BY 1')).toBe("SELECT a, (SELECT max(b)\n  FROM t)\nFROM t\nWHERE c = ' from x'\nGROUP BY 1");
  });
  it('hasilnya dibaca otomatis, tanpa menyebut jumlah yang belum tentu bermakna', () => {
    const env = makeChartEnv((k, p) => translate('en', k, p), 'en-US', 'light', 'standar');
    const read = (sql: string) => labReading(db.run(labSql(sql, tables)), env);
    expect(read('SELECT kota, SUM(nilai) AS total FROM Penjualan GROUP BY 1 ORDER BY 1')).toBe('total: The highest is Palu with 12.');
    // Nama yang berulang atau hasil tanpa angka tidak dapat disimpulkan.
    expect(read('SELECT kota, nilai FROM Penjualan')).toBeNull();
    expect(read('SELECT kota FROM "Kota Besar"')).toBeNull();
    expect(read("SELECT DATE '2026-01-01' + (i::INT * INTERVAL 1 MONTH) AS bulan, 10 + i AS n FROM range(3) x(i)")).toContain('The latest, ');
  });
  it('contoh memakai tabel yang dibuka, selain itu tabel yang paling banyak menunjuk ke tabel lain', () => {
    const links = [{ id: 'r', fromTableId: 'a', fromColumn: 'kota', toTableId: 'b', toColumn: 'kota', active: true }];
    expect(starterSql([tables[1]!, tables[0]!], links)[0]!.sql).toContain('FROM "Penjualan"');
    expect(starterSql(tables, links, 'b')[0]!.sql).toContain('FROM "Kota Besar"');
  });
  it('contoh menjumlahkan tanggal terakhir saja bila tabelnya berisi keadaan per tanggal', () => {
    const heads: TableMeta = { id: 'h', name: 'Pegawai', sqlName: 'tbl_pegawai', rowCount: 4, source: { format: 'csv', fileName: 'h.csv' }, columns: [{ name: 'bulan', sqlType: 'DATE', dataType: 'date' }, { name: 'kota', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'orang', sqlType: 'INTEGER', dataType: 'integer' }] };
    db.run("CREATE TABLE tbl_pegawai AS SELECT * FROM (VALUES (DATE '2026-01-01', 'Palu', 5), (DATE '2026-02-01', 'Palu', 6), (DATE '2026-01-01', 'Kendari', 9), (DATE '2026-02-01', 'Kendari', 8)) v(bulan, kota, orang)");
    const top = starterSql([heads], [{ id: 'r', fromTableId: 'h', fromColumn: 'bulan', toTableId: 'k', toColumn: 'tanggal', active: true }]).find((s) => s.key === 'top')!;
    expect(db.run(labSql(top.sql, [heads])).rows.map((r) => [r[0], Number(r[1])])).toEqual([['Kendari', 8], ['Palu', 6]]);
  });
  it('contoh query dapat dijalankan', () => {
    for (const s of starterSql(tables)) expect(db.run(labSql(s.sql, tables)).rows.length).toBeGreaterThan(0);
  });
  it('skrip Python memuat tabel yang dipakai saja', () => {
    const py = pythonScript('SELECT kota FROM Penjualan', tables, 'Uji');
    expect(py).toContain(`CREATE VIEW "Penjualan" AS SELECT * FROM read_csv('data/penjualan.csv', header = true, columns = {'kota': 'VARCHAR', 'nilai': 'BIGINT'})`);
    expect(py).not.toContain('Kota Besar');
  });
});
