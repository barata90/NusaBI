import { beforeAll, describe, expect, it } from 'vitest';
import type { TableMeta } from '../../model/types';
import { createTestDb, type TestDb } from '../../test/duckdbNode';
import { nodeEngine } from '../../test/loadReport';
import { tableColumns } from '../import/importer';
import { materializeAll, materializeTable, materializeWithDependents, separateRaw } from './materialize';

let db: TestDb;
let tables: TableMeta[];
const update = (id: string, patch: Partial<TableMeta>) => {
  tables = tables.map((t) => (t.id === id ? { ...t, ...patch } : t));
};
const get = () => tables;

beforeAll(async () => {
  db = await createTestDb();
  db.run(`CREATE TABLE tbl_jual AS SELECT * FROM (VALUES (1, 'P1', 10.0), (2, 'P2', 5.0), (3, 'P1', 2.5), (4, 'P9', 1.0)) v(id, produk, nilai)`);
  db.run(`CREATE TABLE tbl_produk AS SELECT * FROM (VALUES ('P1', 'Kopi'), ('P2', 'Teh')) v(produk, nama)`);
  tables = [
    {
      id: 'jual',
      name: 'Jual',
      sqlName: 'tbl_jual',
      rowCount: 4,
      columns: await tableColumns(db, 'tbl_jual'),
      source: { format: 'csv', fileName: 'jual.csv' },
    },
    {
      id: 'produk',
      name: 'Produk',
      sqlName: 'tbl_produk',
      rowCount: 2,
      columns: await tableColumns(db, 'tbl_produk'),
      source: { format: 'csv', fileName: 'produk.csv' },
    },
    {
      id: 'ringkas',
      name: 'Ringkasan',
      sqlName: 'tbl_ringkas',
      rowCount: 0,
      columns: [],
      source: { format: 'derived', fileName: '', baseTableId: 'jual' },
      steps: [
        { id: 'g', enabled: true, kind: 'groupBy', keys: ['produk'], aggregations: [{ name: 'total', op: 'sum', column: 'nilai' }] },
        { id: 'm', enabled: true, kind: 'merge', tableId: 'produk', joinKind: 'left', leftKeys: ['produk'], rightKeys: ['produk'], columns: ['nama'], prefix: '' },
      ],
    },
  ];
});

describe('materialisasi tabel model', () => {
  it('tabel turunan: group by + merge dihitung dari tabel dasarnya', async () => {
    await materializeAll(nodeEngine(db), get, update);
    expect(db.run('SELECT * FROM tbl_ringkas').rows).toEqual([
      ['P1', 12.5, 'Kopi'],
      ['P2', 5, 'Teh'],
      ['P9', 1, null],
    ]);
    expect(tables.find((t) => t.id === 'ringkas')).toMatchObject({ rowCount: 3, stepIssues: [] });
  });

  it('langkah pertama memisahkan data mentah; perubahan sumber mengalir ke tabel dependen', async () => {
    const jual = tables.find((t) => t.id === 'jual')!;
    update('jual', {
      ...(await separateRaw(nodeEngine(db), jual, tables)),
      steps: [{ id: 'f', enabled: true, kind: 'filterRows', combine: 'and', conditions: [{ column: 'nilai', op: 'gte', value: 2.5 }] }],
    });
    const raw = tables.find((t) => t.id === 'jual')!.rawSqlName!;
    expect(raw).not.toBe('tbl_jual');
    await materializeWithDependents(nodeEngine(db), 'jual', get, update);
    expect(db.run(`SELECT COUNT(*) FROM ${raw}`).rows[0]).toEqual([4]);
    expect(db.run('SELECT COUNT(*) FROM tbl_jual').rows[0]).toEqual([3]);
    expect(db.run('SELECT * FROM tbl_ringkas').rows).toEqual([
      ['P1', 12.5, 'Kopi'],
      ['P2', 5, 'Teh'],
    ]);
  });

  it('kolom sumber hilang: langkah ditandai, tabel memakai hasil langkah valid terakhir, aplikasi tidak rusak', async () => {
    const raw = tables.find((t) => t.id === 'jual')!.rawSqlName!;
    db.run(`CREATE OR REPLACE TABLE ${raw} AS SELECT * FROM (VALUES (1, 'P1'), (2, 'P2')) v(id, produk)`);
    const outcomes = await materializeWithDependents(nodeEngine(db), 'jual', get, update);
    expect(tables.find((t) => t.id === 'jual')!.stepIssues).toEqual([{ stepId: 'f', code: 'columnNotFound', params: { column: 'nilai' } }]);
    expect(db.run('SELECT COUNT(*) FROM tbl_jual').rows[0]).toEqual([2]);
    // Tabel turunan ikut menandai langkah group by yang merujuk kolom "nilai".
    expect(tables.find((t) => t.id === 'ringkas')!.stepIssues![0]).toMatchObject({ stepId: 'g', code: 'columnNotFound' });
    expect(outcomes).toHaveLength(2);
  });

  it('tabel dasar hilang: tabel turunan dikosongkan dan masalahnya dilaporkan', async () => {
    const orphan: TableMeta = { ...tables.find((t) => t.id === 'ringkas')!, id: 'yatim', source: { format: 'derived', fileName: '', baseTableId: 'hilang' } };
    const out = await materializeTable(nodeEngine(db), orphan, tables);
    expect(out.sourceError?.code).toBe('tableNotFound');
    expect(out.patch.rowCount).toBe(0);
    expect(db.run(`SELECT COUNT(*) FROM ${orphan.sqlName}`).rows[0]).toEqual([0]);
  });
});
