import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, RELATIONSHIPS, TABLES } from '../test/fixtures';
import { findAmbiguity, ModelGraph } from './graph';
import { checkRelationship, judgeRelationship, suggestRelationships, suggestRelationshipsChecked } from './relationships';
import type { Relationship, TableMeta } from './types';

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of FIXTURE_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
  db.run(`CREATE TABLE tbl_produk_dup AS SELECT * FROM tbl_produk UNION ALL SELECT * FROM tbl_produk WHERE id_produk = 2`);
});

const rel = (id: string, from: string, fromColumn: string, to: string, toColumn: string, active = true): Relationship => ({
  id,
  fromTableId: from,
  fromColumn,
  toTableId: to,
  toColumn,
  active,
});

describe('graf relasi', () => {
  const graph = new ModelGraph(TABLES, RELATIONSHIPS);

  it('fakta dapat mencapai dimensinya, tidak sebaliknya', () => {
    expect(graph.canReach('penjualan', 'produk')).toBe(true);
    expect(graph.canReach('produk', 'penjualan')).toBe(false);
    expect(graph.canReach('target', 'produk')).toBe(false);
  });

  it('tabel diperluas mencakup dimensi bertingkat (snowflake)', () => {
    const tables: TableMeta[] = [
      ...TABLES,
      { ...TABLES[0]!, id: 'kategori', name: 'Kategori', sqlName: 'tbl_kategori' },
    ];
    const g = new ModelGraph(tables, [...RELATIONSHIPS, rel('r9', 'produk', 'kategori', 'kategori', 'kategori')]);
    expect([...g.expanded('penjualan')].sort()).toEqual(['kategori', 'penjualan', 'produk', 'toko']);
    expect(g.pathTo('penjualan', 'kategori')!.map((r) => r.id)).toEqual(['r1', 'r9']);
  });

  it('relasi nonaktif diabaikan', () => {
    const g = new ModelGraph(TABLES, [rel('x', 'penjualan', 'id_toko', 'toko', 'id_toko', false)]);
    expect(g.canReach('penjualan', 'toko')).toBe(false);
  });
});

describe('deteksi ambiguitas', () => {
  it('model multi-fakta berbagi dimensi tidak ambigu', () => {
    expect(findAmbiguity(TABLES, RELATIONSHIPS)).toBeNull();
  });

  it('dua jalur dari fakta ke dimensi yang sama terdeteksi', () => {
    const extra = rel('r4', 'penjualan', 'id_toko', 'target', 'id_toko');
    expect(findAmbiguity(TABLES, [...RELATIONSHIPS, extra])).toMatchObject({
      kind: 'multiplePaths',
      fromTableId: 'penjualan',
      toTableId: 'toko',
    });
  });

  it('siklus berarah terdeteksi', () => {
    const cyc = [rel('a', 'produk', 'id_produk', 'toko', 'id_toko'), rel('b', 'toko', 'id_toko', 'produk', 'id_produk')];
    expect(findAmbiguity(TABLES, cyc)).toMatchObject({ kind: 'cycle' });
  });

  it('relasi ke tabel sendiri ditolak', () => {
    expect(findAmbiguity(TABLES, [rel('s', 'produk', 'id_produk', 'produk', 'id_produk')])).toMatchObject({
      kind: 'selfRelationship',
    });
  });
});

describe('pemeriksaan kualitas relasi', () => {
  it('melaporkan kunci yatim dan BLANK di sisi many', async () => {
    const check = await checkRelationship(db, TABLES, RELATIONSHIPS[0]!);
    expect(check).toMatchObject({
      typesCompatible: true,
      oneSideRows: 4,
      oneSideDistinct: 4,
      duplicateSample: [],
      manyRows: 7,
      orphanRows: 1,
      orphanSample: [99],
      manyNulls: 0,
      manySideUnique: false,
    });
    const verdict = judgeRelationship(TABLES, [], { ...RELATIONSHIPS[0]!, active: true }, check);
    expect(verdict).toMatchObject({ ok: true, active: true, warnings: ['orphans'] });
  });

  it('menolak kunci duplikat di sisi one', async () => {
    const tables = [...TABLES, { ...TABLES[0]!, id: 'dup', name: 'Dup', sqlName: 'tbl_produk_dup' }];
    const candidate = rel('x', 'penjualan', 'id_produk', 'dup', 'id_produk');
    const check = await checkRelationship(db, tables, candidate);
    expect(check.duplicateSample).toEqual([2]);
    expect(judgeRelationship(tables, [], candidate, check)).toEqual({ ok: false, reason: 'duplicateKeys' });
  });

  it('menolak tipe yang tidak kompatibel', async () => {
    const candidate = rel('x', 'penjualan', 'tanggal', 'produk', 'nama');
    const check = await checkRelationship(db, TABLES, candidate);
    expect(judgeRelationship(TABLES, [], candidate, check)).toEqual({ ok: false, reason: 'typesIncompatible' });
  });

  it('relasi yang menimbulkan jalur ganda dibuat nonaktif', async () => {
    const candidate = rel('x', 'penjualan', 'id_toko', 'target', 'id_toko');
    const check = await checkRelationship(db, TABLES, candidate);
    const verdict = judgeRelationship(TABLES, RELATIONSHIPS, candidate, check);
    expect(verdict).toMatchObject({ ok: true, active: false });
  });

  it('deteksi otomatis memilih sisi unik sebagai sisi one', async () => {
    const suggestions = await suggestRelationships(db, TABLES, []);
    expect(suggestions).toEqual(
      expect.arrayContaining([
        { fromTableId: 'penjualan', fromColumn: 'id_produk', toTableId: 'produk', toColumn: 'id_produk' },
        { fromTableId: 'penjualan', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko' },
      ]),
    );
  });

  it('deteksi otomatis menolak kandidat yang nilainya tidak cocok dan mencoba kolom berikutnya (T17)', async () => {
    db.run(`CREATE TABLE auto_jual (id INTEGER, kode VARCHAR, nama VARCHAR, qty INTEGER)`);
    db.run(`INSERT INTO auto_jual VALUES (1, 'B1', 'Ani', 2), (2, 'B2', 'Budi', 3), (3, 'B1', 'Ani', 1), (4, 'B9', 'Cici', 5)`);
    db.run(`CREATE TABLE auto_barang (kode VARCHAR, nama VARCHAR)`);
    db.run(`INSERT INTO auto_barang VALUES ('B1', 'Barang A'), ('B2', 'Barang B')`);
    const col = (name: string, dataType: 'integer' | 'text') => ({ name, sqlType: dataType === 'integer' ? 'INTEGER' : 'VARCHAR', dataType });
    const tables: TableMeta[] = [
      { id: 'j', name: 'Jual', sqlName: 'auto_jual', rowCount: 4, source: { format: 'csv', fileName: 'j.csv' }, columns: [col('id', 'integer'), col('nama', 'text'), col('kode', 'text'), col('qty', 'integer')] },
      { id: 'b', name: 'Barang', sqlName: 'auto_barang', rowCount: 2, source: { format: 'csv', fileName: 'b.csv' }, columns: [col('nama', 'text'), col('kode', 'text')] },
    ];
    // "nama" (pelanggan vs barang) tidak cocok sama sekali; "kode" cocok 3 dari 4 baris.
    const { suggestions, rejected } = await suggestRelationshipsChecked(db, tables, []);
    expect(rejected).toEqual([{ fromTableId: 'j', fromColumn: 'nama', toTableId: 'b', toColumn: 'nama', manyRows: 4, matchedRows: 0 }]);
    expect(suggestions).toEqual([{ fromTableId: 'j', fromColumn: 'kode', toTableId: 'b', toColumn: 'kode' }]);
    // Tanpa pemeriksaan (perilaku lama) kandidat pertama yang lolos nama/tipe/keunikan diambil.
    expect(await suggestRelationships(db, tables, [])).toEqual([{ fromTableId: 'j', fromColumn: 'nama', toTableId: 'b', toColumn: 'nama' }]);
  });

  it('baris yatim yang hanya berbeda huruf besar/kecil atau spasi di tepi dihitung sebagai petunjuk (T18)', async () => {
    db.run(`CREATE TABLE kotor_trx (kode VARCHAR, n INTEGER)`);
    db.run(`INSERT INTO kotor_trx VALUES ('P001', 1), ('p001', 1), (' P002', 1), ('P003 ', 1), ('P999', 1), (NULL, 1)`);
    db.run(`CREATE TABLE kotor_produk (kode VARCHAR)`);
    db.run(`INSERT INTO kotor_produk VALUES ('P001'), ('P002'), ('P003')`);
    const t = (id: string, sqlName: string, columns: TableMeta['columns']): TableMeta => ({ id, name: id, sqlName, rowCount: 0, source: { format: 'csv', fileName: 'x.csv' }, columns });
    const tables = [t('trx', 'kotor_trx', [{ name: 'kode', sqlType: 'VARCHAR', dataType: 'text' }]), t('prd', 'kotor_produk', [{ name: 'kode', sqlType: 'VARCHAR', dataType: 'text' }])];
    const check = await checkRelationship(db, tables, { fromTableId: 'trx', fromColumn: 'kode', toTableId: 'prd', toColumn: 'kode' });
    // Pencocokan tetap persis: 4 baris yatim, 3 di antaranya cocok bila dirapikan.
    expect(check.orphanRows).toBe(4);
    expect(check.orphanLooseMatches).toBe(3);
  });
});

