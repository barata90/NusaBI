import { copyFileSync, globSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from '../../src/test/duckdbNode';
import { importCsvLikeApp, ROOT } from '../../src/test/importNode';
import { duckdbFile, folder, web } from '../src/databases/files';
import { fileAt, loadFile } from '../src/fileLoader';
import { loadSource } from '../src/load';
import { NativeDb } from '../src/native';

const root = mkdtempSync(join(tmpdir(), 'nusabi-files-'));
const inside = join(root, 'files');
mkdirSync(join(inside, 'monthly'), { recursive: true });
let local: NativeDb;
let server: Server;

beforeAll(async () => {
  writeFileSync(join(inside, 'staff.csv'), 'name;hired;pay\nSiti;2024-02-29;12,5\nBudi;1969-12-31;\n');
  writeFileSync(join(inside, 'cases.json'), JSON.stringify([{ id: 1, open: true }, { id: 2, open: false }]));
  writeFileSync(join(inside, 'monthly', '2026-09.csv'), 'unit,people\nA,10\nB,20\n');
  writeFileSync(join(inside, 'monthly', '2026-10.csv'), 'unit,people,left\nA,11,1\n');
  writeFileSync(join(root, 'secret.csv'), 'password\nabc\n');
  local = await NativeDb.open(':memory:');
  await local.exec(`COPY (SELECT range AS n, 'row ' || range AS label FROM range(9000)) TO '${join(inside, 'big.parquet')}'`);
  const file = await NativeDb.open(join(root, 'store.duckdb'));
  await file.exec(`CREATE SCHEMA hr; CREATE TABLE hr.staff AS SELECT 1 AS id, DATE '2024-01-02' AS hired; CREATE VIEW hr.new_staff AS SELECT * FROM hr.staff`);
  file.close();
  server = createServer((req, res) => {
    if (req.url === '/data.csv') return void res.writeHead(200, { 'content-type': 'text/csv' }).end('a,b\n1,x\n');
    if (req.url === '/api') return void res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end('[{"a": 5}]');
    res.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
});
afterAll(() => {
  local.close();
  server.close();
  rmSync(root, { recursive: true, force: true });
});

const rows = async (sql: string) => (await local.query(sql)).rows;

describe('folder berkas', () => {
  it('menampilkan setiap berkas, dan subfolder sebagai satu tabel', async () => {
    expect((await folder({ path: inside }).tables()).map((t) => t.name)).toEqual(['big.parquet', 'cases.json', 'laporan.csv', 'monthly/*.csv', 'staff.csv']);
  });
  it('membaca CSV, JSON, Parquet, dan gabungan berkas bulanan', async () => {
    const db = folder({ path: inside });
    await loadSource(local, 't', await db.read({ table: { schema: null, name: 'staff.csv' } }));
    expect(await rows('SELECT * FROM t')).toEqual([['Siti', '2024-02-29', 12.5], ['Budi', '1969-12-31', null]]);
    await loadSource(local, 't', await db.read({ table: { schema: null, name: 'cases.json' } }));
    expect(await rows('SELECT * FROM t')).toEqual([[1, true], [2, false]]);
    copyFileSync(join(ROOT, 'e2e/data/impor-kecil.xlsx'), join(inside, 'kecil.xlsx'));
    expect(Number((await db.load(local, 't', { table: { schema: null, name: 'kecil.xlsx' } })).rows)).toBeGreaterThan(0);
    rmSync(join(inside, 'kecil.xlsx'));
    await loadSource(local, 't', await db.read({ table: { schema: null, name: 'monthly/*.csv' } }));
    expect(await rows('SELECT * FROM t ORDER BY ALL')).toEqual([['A', 10, null], ['A', 11, 1], ['B', 20, null]]);
    expect(await db.load(local, 't', { table: { schema: null, name: 'big.parquet' } })).toEqual({ rows: 9000, lost: {} });
    expect(await rows('SELECT sum(n) FROM t')).toEqual([[40_495_500]]);
    expect((await loadSource(local, 't', await db.read({ table: { schema: null, name: 'big.parquet' }, limit: 7 }))).rows).toBe(7);
  });
  it('menjalankan SELECT atas berkas di folder itu, tetapi tidak di luarnya', async () => {
    const db = folder({ path: inside });
    await loadSource(local, 't', await db.read({ sql: `SELECT unit, sum(people) AS people FROM "monthly/*.csv" GROUP BY 1 ORDER BY 1` }));
    expect(await rows('SELECT * FROM t')).toEqual([['A', 21], ['B', 20]]);
    for (const from of [`'${join(root, 'secret.csv')}'`, `'${join(inside, 'staff.csv')}'`, `'../secret.csv'`, `read_text('/etc/passwd')`, `glob('/etc/*')`]) {
      await expect(db.read({ sql: `SELECT * FROM ${from}` }).then((s) => loadSource(local, 'x', s)), from).rejects.toThrow(/Permission|disabled|No files|external/i);
    }
    await expect(db.read({ table: { schema: null, name: '../secret.csv' } })).rejects.toMatchObject({ code: 'noTable' });
  });
});

describe('aturan baca yang sama dengan browser', () => {
  const csvs = [...globSync('{samples,datasets}/**/*.csv', { cwd: ROOT })].filter((f) => statSync(join(ROOT, f)).size < 400_000).sort();
  writeFileSync(join(inside, 'laporan.csv'), 'Laporan penjualan;;\n;;\ntanggal;unit;nilai\n31/01/2026;A;1.250,50\n28/02/2026;B;2.000,00\nTotal;;3.250,50\n');

  it.each([relative(ROOT, join(inside, 'laporan.csv')), ...csvs])('%s', async (path) => {
    const browser = await createTestDb();
    const meta = await importCsvLikeApp(browser, path, []);
    await loadFile(local, 'f', await fileAt(join(ROOT, path)));
    const types = 'SELECT column_name, column_type FROM (DESCRIBE f)';
    expect((await rows(types)).map((r) => r.join(' '))).toEqual(meta.columns.map((c) => `${c.name} ${c.sqlType}`));
    expect((await local.query('SELECT * FROM f')).rows).toEqual((await browser.query(`SELECT * FROM "${meta.sqlName}"`)).rows);
  });
});

describe('berkas DuckDB', () => {
  it('membaca tabel dan pandangan', async () => {
    const db = duckdbFile({ path: join(root, 'store.duckdb') });
    expect(await db.tables()).toEqual([{ schema: 'hr', name: 'new_staff', kind: 'view', rows: null }, { schema: 'hr', name: 'staff', kind: 'table', rows: 1 }]);
    await loadSource(local, 't', await db.read({ table: { schema: 'hr', name: 'new_staff' } }));
    expect(await rows('SELECT * FROM t')).toEqual([[1, '2024-01-02']]);
  });
});

describe('alamat web', () => {
  it('membaca alamat yang ada di pengaturan, dan hanya itu', async () => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const db = web({ addresses: { Rates: `${base}/data.csv`, Service: `${base}/api`, Gone: `${base}/nothing.csv` } });
    expect((await db.tables()).map((t) => t.name)).toEqual(['Rates', 'Service', 'Gone']);
    await loadSource(local, 't', await db.read({ table: { schema: null, name: 'Rates' } }));
    expect(await rows('SELECT * FROM t')).toEqual([[1, 'x']]);
    await loadSource(local, 't', await db.read({ table: { schema: null, name: 'Service' } }));
    expect(await rows('SELECT * FROM t')).toEqual([[5]]);
    await expect(db.read({ table: { schema: null, name: 'Gone' } })).rejects.toThrow('404');
    await expect(db.read({ table: { schema: null, name: `${base}/data.csv` } })).rejects.toMatchObject({ code: 'noTable' });
  });
});
