import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, RELATIONSHIPS, TABLES } from '../test/fixtures';
import { findAmbiguity, ModelGraph } from './graph';
import { checkRelationship, judgeRelationship, suggestRelationships } from './relationships';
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
});
