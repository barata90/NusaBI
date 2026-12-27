import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../../src/test/duckdbNode';
import { NativeDb, QueryLimitError } from '../src/native';

/** Mesin di server harus memberi nilai yang sama persis dengan mesin di browser, untuk setiap jenis data. */
const SAME = [
  `SELECT 1::TINYINT a, 2::SMALLINT b, 3::INTEGER c, 4::BIGINT d, 5::UBIGINT e, 9007199254740993::BIGINT f, -9007199254740993::BIGINT g`,
  `SELECT SUM(x)::HUGEINT s, AVG(x) a, MEDIAN(x) m FROM range(10) t(x)`,
  `SELECT 12.50::DECIMAL(9,2) a, -0.005::DECIMAL(10,3) b, 1.1::DOUBLE c, 1.5::FLOAT d, 1e300::DOUBLE e`,
  `SELECT DATE '1969-12-31' a, DATE '2024-02-29' b, DATE '0099-01-01' c`,
  `SELECT TIMESTAMP '1969-12-31 23:59:59.123' a, TIMESTAMP '2024-02-29 10:11:12' b, TIMESTAMP '2024-02-29 10:11:12.000999' c, TIMESTAMP_S '2024-02-29 10:11:12' d, TIMESTAMP_MS '2024-02-29 10:11:12.5' e`,
  `SELECT TIME '01:02:03' a, TIME '23:59:59.9' b`,
  `SELECT true a, false b, NULL c, '' d, 'é, "kutip" 日本' e, '5b2c2a4e-7f0e-4c5b-9c55-0e6b1a0f3f10'::UUID f`,
  `SELECT [1, 2, NULL] a, {'x': 1, 'y': 'z'} b, ['a', 'b'] c`,
  `SELECT 'a'::ENUM('a', 'b') a, COUNT(*) b FROM range(5)`,
  `SELECT x, CASE WHEN x % 3 = 0 THEN NULL ELSE x * 1.5 END y, 'baris ' || x z FROM range(5000) t(x) ORDER BY x`,
];

describe('mesin di server', () => {
  let browser: TestDb;
  let server: NativeDb;
  beforeAll(async () => {
    browser = await createTestDb();
    server = await NativeDb.open(':memory:');
  });
  afterAll(() => server.close());

  it('memakai versi yang sama dengan browser', async () => {
    expect((await server.query('SELECT version()')).rows).toEqual((await browser.query('SELECT version()')).rows);
  });
  it.each(SAME)('memberi nilai yang sama: %s', async (sql) => {
    expect(await server.query(sql)).toEqual(await browser.query(sql));
  });

  it('hanya menerima satu SELECT dari pembaca', async () => {
    const limits = { rows: 1000, seconds: 5 };
    expect((await server.ask('SELECT 1 AS a', limits)).rows).toEqual([[1]]);
    expect((await server.ask('WITH t AS (SELECT 2 AS a) SELECT * FROM t', limits)).rows).toEqual([[2]]);
    await server.exec('CREATE TABLE x AS SELECT 1 AS a');
    for (const sql of ['CREATE TABLE y AS SELECT 1', 'INSERT INTO x VALUES (2)', 'DELETE FROM x', 'SELECT 1; SELECT 2', "SET threads = 1", 'DROP TABLE x', "COPY (SELECT 1) TO '/tmp/x.csv'", "ATTACH '/tmp/x.db'"]) {
      await expect(server.ask(sql, limits), sql).rejects.toMatchObject({ code: 'notSelect' });
    }
  });
  it('menghentikan hasil yang terlalu banyak dan query yang terlalu lama', async () => {
    await expect(server.ask('SELECT * FROM range(5000)', { rows: 1000, seconds: 5 })).rejects.toBeInstanceOf(QueryLimitError);
    await expect(server.ask('SELECT count(*) FROM range(100000000) a, range(100000000) b WHERE a.range * b.range = 7', { rows: 10, seconds: 0.3 })).rejects.toMatchObject({ code: 'tooSlow' });
    expect((await server.ask('SELECT 3', { rows: 10, seconds: 5 })).rows).toEqual([[3]]);
  });
});
