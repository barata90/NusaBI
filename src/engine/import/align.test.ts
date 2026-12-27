import { beforeAll, expect, it } from 'vitest';
import type { DataType } from '../../model/types';
import { createTestDb, type TestDb } from '../../test/duckdbNode';
import { alignColumns } from './align';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
const engine = { query: (sql: string) => db.query(sql), exec: async (sql: string) => void db.run(sql) };
const align = async (values: string, columns: string, wanted: Record<string, DataType>) => {
  db.run(`CREATE OR REPLACE TABLE t AS SELECT * FROM (VALUES ${values}) v(${columns})`);
  const out = await alignColumns(engine, 't', Object.entries(wanted).map(([name, dataType]) => ({ name, dataType })));
  return { out, types: db.run('SELECT column_type FROM (DESCRIBE t)').rows.map((r) => r[0]), rows: db.run('SELECT * FROM t').rows };
};

it('mengembalikan tipe yang dipakai laporannya bila tidak ada nilai yang berubah', async () => {
  const { out, types, rows } = await align(`(2023::DOUBLE, 1, TIMESTAMP '2026-01-02 00:00:00', '2026-01-02', 5), (NULL, 0, NULL, NULL, NULL)`, 'tahun, libur, hari, teks, kode', { tahun: 'integer', libur: 'boolean', hari: 'date', teks: 'date', kode: 'text' });
  expect(out).toEqual({ missing: [], changed: [] });
  expect(types).toEqual(['BIGINT', 'BOOLEAN', 'DATE', 'DATE', 'VARCHAR']);
  expect(rows).toEqual([[2023, true, '2026-01-02', '2026-01-02', '5'], [null, false, null, null, null]]);
});

it('tidak pernah membulatkan angka atau membuang jam', async () => {
  const { out, types, rows } = await align(`(10.5::DOUBLE, TIMESTAMP '2026-01-02 08:30:00', 2), (3, TIMESTAMP '2026-01-03 00:00:00', 1)`, 'jumlah, hari, ya', { jumlah: 'integer', hari: 'date', ya: 'boolean' });
  // Desimal dibiarkan apa adanya; yang lain dilaporkan, dan nilainya tidak disentuh.
  expect(out.changed).toEqual([{ column: 'hari', from: 'datetime', to: 'date', lost: 1 }, { column: 'ya', from: 'integer', to: 'boolean', lost: 1 }]);
  expect(types).toEqual(['DOUBLE', 'TIMESTAMP', 'INTEGER']);
  expect(rows[0]).toEqual([10.5, '2026-01-02 08:30:00', 2]);
});

it('menyebut kolom yang hilang dan nilai yang tidak terbaca', async () => {
  const { out } = await align(`('12 pcs'), ('7')`, 'qty', { qty: 'integer', harga: 'decimal' });
  expect(out).toEqual({ missing: ['harga'], changed: [{ column: 'qty', from: 'text', to: 'integer', lost: 1 }] });
});
