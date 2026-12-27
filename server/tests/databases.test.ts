import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';
import oracledb from 'oracledb';
import pg from 'pg';
import { Connection, Request } from 'tedious';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mysqlDatabase } from '../src/databases/mysql';
import { oracle } from '../src/databases/oracle';
import { postgres } from '../src/databases/postgres';
import { sqlite } from '../src/databases/sqlite';
import { sqlServer } from '../src/databases/sqlserver';
import { onlySelect, type Database, type ReadRequest } from '../src/databases/types';
import { loadSource } from '../src/load';
import { NativeDb } from '../src/native';

/**
 * Isi yang sama ditulis ke setiap jenis database, lalu dibaca lewat penghubung NusaBI. Yang diuji adalah database sungguhan:
 * alamatnya diberikan lewat variabel lingkungan (lihat .github/workflows/ci.yml), dan yang tidak tersedia dilewati.
 */
const PASSWORD = process.env.NUSABI_TEST_PASSWORD ?? 'Rahasia_123';
const at = (name: string) => {
  const [host, port] = (process.env[`NUSABI_TEST_${name}`] ?? '').split(':');
  return host ? { host, port: Number(port) } : null;
};

/** Angka besar, tanda kutip, huruf beraksen, tanggal sebelum 1970, milidetik, teks kosong, dan nilai kosong. */
const EXPECTED = [
  [1, 'Siti "Ayu" O\'Brien', 1234567.89, 0.1, true, '2024-02-29', '2024-02-29 10:11:12.500', '08:30:00', 'baris 1\nbaris 2', '9007199254740993'],
  [2, 'José 日本', -0.01, 1e-7, false, '1969-12-31', '1969-12-31 23:59:59.250', '23:59:59', null, -5],
  [3, null, null, null, null, null, null, null, null, null],
];
const COLUMNS = ['id', 'name', 'salary', 'rate', 'active', 'hired', 'changed', 'shift', 'note', 'big'];

const VALUES = [
  `1, 'Siti "Ayu" O''Brien', 1234567.89, 0.1, TRUE, '2024-02-29', '2024-02-29 10:11:12.500', '08:30:00', 'baris 1\nbaris 2', 9007199254740993`,
  `2, 'José 日本', -0.01, 0.0000001, FALSE, '1969-12-31', '1969-12-31 23:59:59.250', '23:59:59', NULL, -5`,
  `3, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL`,
];

interface Kind {
  name: string;
  ready: boolean;
  setUp(): Promise<void>;
  open(): Database;
  schema: string | null;
  staff: string;
  /** SELECT yang memberi 20.000 baris. */
  many: string;
  /** Perintah yang mencoba mengubah data sambil terlihat seperti SELECT. */
  sneaky?: string;
  expected?: unknown[][];
  columns?: string[];
}

const folder = mkdtempSync(join(tmpdir(), 'nusabi-db-'));

function sqlServerRun(connection: Connection, sql: string): Promise<void> {
  return new Promise((resolve, reject) => connection.execSqlBatch(new Request(sql, (e) => (e ? reject(e) : resolve()))));
}

const pgAt = at('POSTGRES');
const myAt = at('MYSQL');
const msAt = at('SQLSERVER');
const orAt = at('ORACLE');

const KINDS: Kind[] = [
  {
    name: 'PostgreSQL',
    ready: !!pgAt,
    schema: 'hr',
    staff: 'staff',
    many: 'SELECT g AS n, g * 2 AS twice FROM generate_series(1, 20000) g',
    sneaky: 'WITH gone AS (DELETE FROM hr.staff RETURNING id) SELECT * FROM gone',
    async setUp() {
      const c = new pg.Client({ ...pgAt!, user: 'postgres', password: PASSWORD, database: 'postgres' });
      await c.connect();
      await c.query(`DROP SCHEMA IF EXISTS hr CASCADE; CREATE SCHEMA hr;
        CREATE TABLE hr.staff (id int PRIMARY KEY, name text, salary numeric(12,2), rate double precision, active boolean, hired date, changed timestamp, shift time, note varchar(100), big bigint);
        INSERT INTO hr.staff VALUES ${VALUES.map((v) => `(${v})`).join(', ')};
        CREATE VIEW hr.active_staff AS SELECT * FROM hr.staff WHERE active;
        CREATE TABLE hr.more (whole numeric(10,0), price money, moment timestamptz, tags text[], extra jsonb, id uuid);
        INSERT INTO hr.more VALUES (12, 1234.5, '2024-01-01 07:00:00+07', '{a,b}', '{"x": 1}', '5b2c2a4e-7f0e-4c5b-9c55-0e6b1a0f3f10');`);
      await c.query(`DO $$ BEGIN CREATE ROLE reader LOGIN PASSWORD '${PASSWORD}'; EXCEPTION WHEN duplicate_object THEN NULL; END $$; GRANT USAGE ON SCHEMA hr TO reader; GRANT SELECT ON ALL TABLES IN SCHEMA hr TO reader; GRANT DELETE ON hr.staff TO reader`);
      await c.end();
    },
    open: () => postgres({ ...pgAt!, user: 'reader', password: PASSWORD, database: 'postgres' }),
  },
  {
    name: 'MySQL',
    ready: !!myAt,
    schema: 'hr',
    staff: 'staff',
    many: 'WITH RECURSIVE d AS (SELECT 0 AS x UNION ALL SELECT x + 1 FROM d WHERE x < 199) SELECT a.x * 200 + b.x + 1 AS n, (a.x * 200 + b.x + 1) * 2 AS twice FROM d a, d b WHERE a.x < 100',
    // MySQL tidak punya tipe ya/tidak: BOOLEAN adalah TINYINT, jadi kolomnya berupa 1 dan 0.
    expected: EXPECTED.map((r) => r.map((v, i) => (i === 4 && v !== null ? Number(v) : v))),
    async setUp() {
      const c = await mysql.createConnection({ ...myAt!, user: 'root', password: PASSWORD, multipleStatements: true, charset: 'utf8mb4', ssl: { rejectUnauthorized: false } });
      await c.query(`DROP DATABASE IF EXISTS hr; CREATE DATABASE hr CHARACTER SET utf8mb4; USE hr;
        CREATE TABLE staff (id int PRIMARY KEY, name varchar(100), salary decimal(12,2), rate double, active boolean, hired date, changed datetime(3), shift time, note text, big bigint);
        INSERT INTO staff VALUES ${VALUES.map((v) => `(${v})`).join(', ')};
        CREATE VIEW active_staff AS SELECT * FROM staff WHERE active;
        CREATE USER IF NOT EXISTS reader IDENTIFIED BY '${PASSWORD}'; GRANT SELECT, DELETE ON hr.* TO reader;`);
      await c.end();
    },
    open: () => mysqlDatabase({ ...myAt!, user: 'reader', password: PASSWORD, database: 'hr', encrypt: 'unchecked' }),
  },
  {
    name: 'SQL Server',
    ready: !!msAt,
    schema: 'hr',
    staff: 'staff',
    many: 'SELECT TOP 20000 ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS n, 2 * ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS twice FROM sys.all_columns a CROSS JOIN sys.all_columns b',
    async setUp() {
      const c = new Connection({ server: msAt!.host, authentication: { type: 'default', options: { userName: 'sa', password: PASSWORD } }, options: { port: msAt!.port, trustServerCertificate: true } });
      await new Promise<void>((resolve, reject) => c.connect((e) => (e ? reject(e) : resolve())));
      const bits = VALUES.map((v) => `(${v.replace('TRUE', '1').replace('FALSE', '0').replace(/, '((?:Siti|José)[^,]*)',/, ", N'$1',")})`).join(', ');
      for (const sql of [
        `DROP TABLE IF EXISTS hr.more; DROP TABLE IF EXISTS hr.staff; DROP VIEW IF EXISTS hr.active_staff; IF SCHEMA_ID('hr') IS NULL EXEC('CREATE SCHEMA hr');`,
        `CREATE TABLE hr.staff (id int PRIMARY KEY, name nvarchar(100), salary decimal(12,2), rate float, active bit, hired date, changed datetime2(3), shift time(0), note nvarchar(max), big bigint)`,
        `INSERT INTO hr.staff VALUES ${bits}`,
        `CREATE VIEW hr.active_staff AS SELECT * FROM hr.staff WHERE active = 1`,
        `IF SUSER_ID('reader') IS NULL CREATE LOGIN reader WITH PASSWORD = '${PASSWORD}'; IF USER_ID('reader') IS NULL CREATE USER reader; GRANT SELECT, DELETE ON SCHEMA::hr TO reader`,
      ])
        await sqlServerRun(c, sql);
      c.close();
    },
    open: () => sqlServer({ ...msAt!, user: 'reader', password: PASSWORD, database: 'master', encrypt: 'unchecked' }),
  },
  {
    name: 'Oracle',
    ready: !!orAt,
    schema: 'HR_TEST',
    staff: 'STAFF',
    many: 'SELECT LEVEL AS n, LEVEL * 2 AS twice FROM dual CONNECT BY LEVEL <= 20000',
    columns: COLUMNS.map((c) => c.toUpperCase()),
    // Oracle tidak punya tipe jam, dan teks kosong sama dengan nilai kosong.
    async setUp() {
      const c = await oracledb.getConnection({ user: 'system', password: PASSWORD, connectString: `${orAt!.host}:${orAt!.port}/FREEPDB1` });
      await c.execute(`BEGIN FOR u IN (SELECT 1 FROM all_users WHERE username = 'HR_TEST') LOOP EXECUTE IMMEDIATE 'DROP USER hr_test CASCADE'; END LOOP; END;`);
      for (const sql of [
        `CREATE USER hr_test IDENTIFIED BY "${PASSWORD}" QUOTA UNLIMITED ON users`,
        `CREATE TABLE hr_test.staff (id number(10) PRIMARY KEY, name nvarchar2(100), salary number(12,2), rate binary_double, active boolean, hired date, changed timestamp(3), shift varchar2(8), note clob, big number(18))`,
        ...VALUES.map((v) => `INSERT INTO hr_test.staff VALUES (${v.replace(`'2024-02-29'`, `DATE '2024-02-29'`).replace(`'1969-12-31'`, `DATE '1969-12-31'`).replace(/'(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)'/, `TIMESTAMP '$1'`)})`),
        `CREATE VIEW hr_test.active_staff AS SELECT * FROM hr_test.staff WHERE active`,
        `GRANT CREATE SESSION TO hr_test`,
      ])
        await c.execute(sql, [], { autoCommit: true });
      await c.close();
      // Transaksi baca saja di Oracle menolak tabel yang baru dibuat beberapa detik sebelumnya (ORA-01466).
      await new Promise((resolve) => setTimeout(resolve, 6000));
    },
    open: () => oracle({ ...orAt!, user: 'hr_test', password: PASSWORD, database: 'FREEPDB1' }),
  },
  {
    name: 'SQLite',
    ready: true,
    schema: null,
    staff: 'staff',
    many: 'WITH RECURSIVE d(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM d WHERE n < 20000) SELECT n, n * 2 AS twice FROM d',
    expected: EXPECTED.map((r) => r.map((v, i) => (i === 4 && v !== null ? Number(v) : v))),
    async setUp() {
      const path = join(folder, 'hr.sqlite');
      if (existsSync(path)) rmSync(path);
      const db = new DatabaseSync(path);
      db.exec(`CREATE TABLE staff (id integer PRIMARY KEY, name text, salary real, rate real, active boolean, hired date, changed datetime, shift text, note text, big integer);
        INSERT INTO staff VALUES ${VALUES.map((v) => `(${v})`).join(', ')};
        CREATE VIEW active_staff AS SELECT * FROM staff WHERE active;`);
      db.close();
    },
    open: () => sqlite({ path: join(folder, 'hr.sqlite') }),
  },
];

afterAll(() => rmSync(folder, { recursive: true, force: true }));

for (const kind of KINDS) {
  describe.skipIf(!kind.ready)(kind.name, () => {
    let db: Database;
    let local: NativeDb;
    const load = async (request: ReadRequest) => {
      const result = await loadSource(local, 't', await db.read(request));
      return { ...result, ...(await local.query('SELECT * FROM t')) , loaded: result.rows };
    };
    beforeAll(async () => {
      await kind.setUp();
      db = kind.open();
      local = await NativeDb.open(':memory:');
    });
    afterAll(() => local.close());

    it('menampilkan tabel dan pandangan yang boleh dibaca', async () => {
      const names = (await db.tables()).filter((t) => t.schema === kind.schema).map((t) => [t.name.toLowerCase(), t.kind]);
      expect(names).toContainEqual(['staff', 'table']);
      expect(names).toContainEqual(['active_staff', 'view']);
    });

    it('membaca setiap jenis nilai tanpa mengubahnya', async () => {
      const got = await load({ table: { schema: kind.schema, name: kind.staff } });
      expect(got.columns).toEqual(kind.columns ?? COLUMNS);
      expect(got.rows.sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual(kind.expected ?? EXPECTED);
      expect(got.lost).toEqual({});
      const types = await local.query('SELECT column_type FROM (DESCRIBE t)');
      expect(types.rows.map((r) => r[0])).toEqual(['BIGINT', 'VARCHAR', 'DOUBLE', 'DOUBLE', (kind.expected ?? EXPECTED)[0]![4] === true ? 'BOOLEAN' : 'BIGINT', 'DATE', 'TIMESTAMP', ['PostgreSQL', 'SQL Server'].includes(kind.name) ? 'TIME' : 'VARCHAR', 'VARCHAR', 'BIGINT']);
    });

    it('membaca hasil sebuah SELECT, juga yang berisi 20.000 baris', async () => {
      const got = await load({ sql: kind.many });
      expect(got.loaded).toBe(20_000);
      const [n, twice] = got.columns;
      expect((await local.query(`SELECT sum("${n}"), sum("${twice}") FROM t`)).rows).toEqual([[200_010_000, 400_020_000]]);
    });

    it('membaca hanya baris sejak sebuah tanggal, beserta yang tanggalnya kosong', async () => {
      const name = (n: string) => (kind.name === 'Oracle' ? n.toUpperCase() : n);
      const since = async (column: string, from: string) => (await load({ table: { schema: kind.schema, name: kind.staff }, since: { column: name(column), from } })).rows.map((r) => Number(r[0])).sort();
      expect(db.partly).toBe(true);
      expect(await since('hired', '2024-02-29')).toEqual([1, 3]);
      expect(await since('hired', '1969-12-31')).toEqual([1, 2, 3]);
      expect(await since('changed', '2024-02-29')).toEqual([1, 3]);
      expect(await since('changed', '2024-03-01')).toEqual([3]);
    });

    it('berhenti sesudah batas baris dan melepas sambungannya', async () => {
      expect((await load({ sql: kind.many, limit: 50 })).loaded).toBe(50);
      expect((await load({ sql: kind.many, limit: 5000 })).loaded).toBe(5000);
    });

    it('tidak dapat mengubah data', async () => {
      const id = kind.name === 'Oracle' ? 'STAFF' : `${kind.schema ? `${kind.schema}.` : ''}staff`;
      for (const sql of [`DELETE FROM ${id}`, `SELECT 1; DELETE FROM ${id}`, `/* baca */ DROP TABLE ${id}`]) await expect(db.read({ sql })).rejects.toMatchObject({ code: 'notSelect' });
      if (kind.sneaky) await expect(load({ sql: kind.sneaky })).rejects.toThrow(/read-only/);
      expect((await load({ table: { schema: kind.schema, name: kind.staff } })).loaded).toBe(3);
    });

    it('meneruskan pesan database bila query-nya salah', async () => {
      await expect(load({ sql: 'SELECT tidak_ada FROM tidak_ada_juga' })).rejects.toThrow(/tidak_ada/i);
    });
  });
}

describe.skipIf(!pgAt)('PostgreSQL, tipe khusus', () => {
  it('membaca bilangan bulat, uang, zona waktu, daftar, dan JSON', async () => {
    const local = await NativeDb.open(':memory:');
    const db = postgres({ ...pgAt!, user: 'reader', password: PASSWORD, database: 'postgres', timezone: 'Asia/Jakarta' });
    await loadSource(local, 'm', await db.read({ table: { schema: 'hr', name: 'more' } }));
    expect((await local.query('SELECT * FROM m')).rows).toEqual([[12, 1234.5, '2024-01-01 07:00:00', '{a,b}', '{"x": 1}', '5b2c2a4e-7f0e-4c5b-9c55-0e6b1a0f3f10']]);
    local.close();
  });
});

describe('pemeriksaan SELECT', () => {
  it.each(['SELECT 1', '  select * from a;', "WITH x AS (SELECT ';' AS s) SELECT * FROM x", '-- catatan\nSELECT 1', 'SELECT "a;b" FROM t'])('menerima %s', (sql) => {
    expect(() => onlySelect(sql)).not.toThrow();
  });
  it.each(['', 'UPDATE a SET b = 1', 'SELECT 1; SELECT 2', 'EXEC sp_who', '/* SELECT */ DELETE FROM a'])('menolak %s', (sql) => {
    expect(() => onlySelect(sql)).toThrow();
  });
});
