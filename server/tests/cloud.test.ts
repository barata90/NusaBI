import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { bigquery, databricks, snowflake } from '../src/databases/cloud';
import type { Database, ReadRequest } from '../src/databases/types';
import { loadSource } from '../src/load';
import { NativeDb } from '../src/native';

/**
 * Gudang data awan. Snowflake dan Databricks diuji terhadap tiruan yang menjawab persis seperti contoh di dokumentasi resminya,
 * karena keduanya tidak dapat dijalankan sendiri. BigQuery diuji juga terhadap emulatornya bila `NUSABI_TEST_BIGQUERY` diisi.
 */
let server: Server | null = null;
afterEach(() => void server?.close());

type Call = { method: string; path: string; body: Record<string, unknown>; headers: IncomingMessage['headers'] };
async function standIn(answer: (c: Call, reply: (status: number, body: unknown) => void, res: ServerResponse) => void): Promise<string> {
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', () => {
      const body = text.startsWith('{') ? (JSON.parse(text) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(text));
      answer({ method: req.method!, path: req.url!, body, headers: req.headers }, (status, b) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b)), res);
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server!.once('listening', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function load(db: Database, request: ReadRequest) {
  const local = await NativeDb.open(':memory:');
  try {
    const { rows, lost } = await loadSource(local, 't', await db.read(request));
    const types = (await local.query('SELECT column_type FROM (DESCRIBE t)')).rows.map((r) => r[0]);
    return { count: rows, lost, types, rows: (await local.query('SELECT * FROM t LIMIT 10')).rows };
  } finally {
    local.close();
  }
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
function opened(authorization: string | undefined): { head: Record<string, unknown>; claims: Record<string, unknown> } {
  const [head, body, mark] = authorization!.replace('Bearer ', '').split('.') as [string, string, string];
  expect(verify('sha256', Buffer.from(`${head}.${body}`), publicKey, Buffer.from(mark, 'base64url'))).toBe(true);
  const read = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString()) as Record<string, unknown>;
  return { head: read(head), claims: read(body) };
}

describe('Snowflake', () => {
  it('masuk dengan kunci, menunggu query yang lama, dan mengambil semua bagian hasil', async () => {
    let asked = 0;
    const calls: Call[] = [];
    const address = await standIn((c, reply) => {
      calls.push(c);
      if (c.method === 'POST') return reply(202, { code: '333334', message: 'Asynchronous execution in progress.', statementHandle: 'h1' });
      if (c.path === '/api/v2/statements/h1' && ++asked < 2) return reply(202, { statementHandle: 'h1' });
      if (c.path === '/api/v2/statements/h1?partition=1') return reply(200, { data: [['-5', null, null, null, null, null, null, null, null]] });
      reply(200, {
        statementHandle: 'h1',
        resultSetMetaData: {
          numRows: 2,
          format: 'jsonv2',
          partitionInfo: [{ rowCount: 1 }, { rowCount: 1 }],
          rowType: [
            { name: 'ID', type: 'fixed', precision: 38, scale: 0 },
            { name: 'PAY', type: 'fixed', precision: 12, scale: 2 },
            { name: 'RATE', type: 'real', precision: null, scale: null },
            { name: 'NAME', type: 'text', precision: null, scale: null },
            { name: 'ACTIVE', type: 'boolean', precision: null, scale: null },
            { name: 'HIRED', type: 'date', precision: null, scale: null },
            { name: 'AT', type: 'timestamp_ntz', precision: 0, scale: 9 },
            { name: 'THERE', type: 'timestamp_tz', precision: 0, scale: 9 },
            { name: 'CLOCK', type: 'time', precision: 0, scale: 9 },
          ],
        },
        data: [['9007199254740993', '1234.50', '0.1', 'José "x"', 'true', '-1', '-0.250000000', '1616173619.000000000 1500', '82919.500000000']],
      });
    });
    const db = snowflake({ account: 'ab12345.eu-central-1', user: 'reader', key: privateKey, database: 'HR', warehouse: 'SMALL', role: 'READER', address });
    const got = await load(db, { table: { schema: 'PUBLIC', name: 'STAFF' } });
    expect(got).toEqual({
      count: 2,
      lost: {},
      types: ['BIGINT', 'DOUBLE', 'DOUBLE', 'VARCHAR', 'BOOLEAN', 'DATE', 'TIMESTAMP', 'TIMESTAMP', 'TIME'],
      rows: [
        ['9007199254740993', 1234.5, 0.1, 'José "x"', true, '1969-12-31', '1969-12-31 23:59:59.750', '2021-03-19 17:06:59', '23:01:59'],
        [-5, null, null, null, null, null, null, null, null],
      ],
    });
    expect(calls[0]!.body).toMatchObject({ statement: 'SELECT * FROM "PUBLIC"."STAFF"', database: 'HR', warehouse: 'SMALL', role: 'READER' });
    calls.length = asked = 0;
    await load(db, { table: { schema: 'PUBLIC', name: 'STAFF' }, since: { column: 'HIRED', from: '2026-12-01' } });
    expect(calls[0]!.body.statement).toBe(`SELECT * FROM "PUBLIC"."STAFF" WHERE "HIRED" >= DATE '2026-12-01' OR "HIRED" IS NULL`);
    expect(calls[0]!.headers['x-snowflake-authorization-token-type']).toBe('KEYPAIR_JWT');
    const mark = createHash('sha256').update(createPublicKey(publicKey).export({ type: 'spki', format: 'der' })).digest('base64');
    expect(opened(calls[0]!.headers.authorization).claims).toMatchObject({ iss: `AB12345.READER.SHA256:${mark}`, sub: 'AB12345.READER' });
  });
  it('meneruskan pesan kesalahannya, dan tidak mengirim apa pun selain SELECT', async () => {
    const address = await standIn((_, reply) => reply(422, { code: '002003', message: "SQL compilation error: Object 'X' does not exist or not authorized." }));
    const db = snowflake({ account: 'a', user: 'u', token: 't', database: 'D', warehouse: 'W', address });
    await expect(db.read({ sql: 'SELECT * FROM X' })).rejects.toThrow("Object 'X' does not exist");
    await expect(db.read({ sql: 'DROP TABLE X' })).rejects.toMatchObject({ code: 'notSelect' });
  });
});

describe('Databricks', () => {
  it('mengambil hasil besar dari alamat unduhan tanpa mengirimkan tokennya', async () => {
    const calls: Call[] = [];
    let base = '';
    const link = (n: number, next?: string) => ({ external_links: [{ external_link: `${base}/unduh/${n}`, chunk_index: n, ...(next ? { next_chunk_internal_link: next } : {}) }] });
    base = await standIn((c, reply) => {
      calls.push(c);
      if (c.method === 'POST') return reply(200, { statement_id: 's1', status: { state: 'PENDING' } });
      if (c.path === '/unduh/0') return reply(200, Array.from({ length: 9000 }, (_, i) => [String(i), '1.5', 'x', '2024-02-29', '2024-02-29T10:11:12.500Z', 'true']));
      if (c.path === '/unduh/1') return reply(200, [['9000', null, null, null, null, null]]);
      if (c.path.endsWith('/result/chunks/1')) return reply(200, link(1));
      const columns = [['id', 'LONG'], ['pay', 'DECIMAL', 2], ['name', 'STRING'], ['day', 'DATE'], ['at', 'TIMESTAMP'], ['on', 'BOOLEAN']].map(([name, type_name, type_scale]) => ({ name, type_name, type_scale }));
      reply(200, { statement_id: 's1', status: { state: 'SUCCEEDED' }, manifest: { schema: { columns } }, result: link(0, '/api/2.0/sql/statements/s1/result/chunks/1') });
    });
    const db = databricks({ host: 'x', warehouse: 'w1', catalog: 'main', token: 'dapi-rahasia', address: base });
    const got = await load(db, { table: { schema: 'hr', name: 'staff' } });
    expect(got).toMatchObject({ count: 9001, lost: {}, types: ['BIGINT', 'DOUBLE', 'VARCHAR', 'DATE', 'TIMESTAMP', 'BOOLEAN'] });
    expect(got.rows[1]).toEqual([1, 1.5, 'x', '2024-02-29', '2024-02-29 10:11:12.500', true]);
    expect(calls[0]!.body).toMatchObject({ warehouse_id: 'w1', catalog: 'main', statement: 'SELECT * FROM `hr`.`staff`', disposition: 'EXTERNAL_LINKS' });
    for (const c of calls) expect(!!c.headers.authorization, c.path).toBe(!c.path.startsWith('/unduh'));
    calls.length = 0;
    await load(db, { table: { schema: 'hr', name: 'staff' }, since: { column: 'day', from: '2026-12-01' } });
    expect(calls[0]!.body.statement).toBe("SELECT * FROM `hr`.`staff` WHERE `day` >= DATE '2026-12-01' OR `day` IS NULL");
  });
  it('meneruskan alasan kegagalan', async () => {
    const address = await standIn((_, reply) => reply(200, { statement_id: 's', status: { state: 'FAILED', error: { error_code: 'BAD_REQUEST', message: '[TABLE_OR_VIEW_NOT_FOUND] The table cannot be found.' } } }));
    await expect(databricks({ host: 'x', warehouse: 'w', catalog: 'c', token: 't', address }).read({ sql: 'SELECT * FROM x' })).rejects.toThrow('TABLE_OR_VIEW_NOT_FOUND');
  });
});

describe('BigQuery', () => {
  it('menukar kunci akun layanan dengan token, menunggu, dan membaca semua halaman', async () => {
    const calls: Call[] = [];
    const fields = [['id', 'INTEGER'], ['pay', 'NUMERIC'], ['on', 'BOOLEAN'], ['day', 'DATE'], ['at', 'TIMESTAMP'], ['local', 'DATETIME'], ['tags', 'STRING', 'REPEATED'], ['who', 'RECORD']].map(([name, type, mode]) => ({ name, type, mode }));
    const address = await standIn((c, reply) => {
      calls.push(c);
      if (c.path === '/token') return reply(200, { access_token: 'ya29', expires_in: 3600 });
      if (c.method === 'POST') return reply(200, { jobComplete: false, jobReference: { projectId: 'p', jobId: 'j1', location: 'EU' } });
      const job = { jobComplete: true, jobReference: { projectId: 'p', jobId: 'j1', location: 'EU' }, schema: { fields } };
      if (c.path.includes('pageToken=dua')) return reply(200, { ...job, rows: [{ f: fields.map(() => ({ v: null })) }] });
      reply(200, { ...job, pageToken: 'dua', rows: [{ f: ['7', '12.25', 'true', '2024-02-29', '-250000', '2024-02-29T10:11:12.5', [{ v: 'a' }, { v: 'b' }], { f: [{ v: 'x' }, { v: '1' }] }].map((v) => ({ v })) }] });
    });
    const key = JSON.stringify({ client_email: 'nusabi@p.iam.gserviceaccount.com', private_key: privateKey, private_key_id: 'k1', token_uri: `${address}/token` });
    const got = await load(bigquery({ project: 'p', dataset: 'hr', key, address }), { sql: 'SELECT * FROM staff' });
    expect(got).toMatchObject({ count: 2, lost: {}, types: ['BIGINT', 'DOUBLE', 'BOOLEAN', 'DATE', 'TIMESTAMP', 'TIMESTAMP', 'VARCHAR', 'VARCHAR'] });
    expect(got.rows[0]).toEqual([7, 12.25, true, '2024-02-29', '1969-12-31 23:59:59.750', '2024-02-29 10:11:12.500', '["a","b"]', '["x","1"]']);
    const token = opened(`Bearer ${String(calls[0]!.body.assertion)}`);
    expect(token.head).toMatchObject({ kid: 'k1' });
    expect(token.claims).toMatchObject({ iss: 'nusabi@p.iam.gserviceaccount.com', aud: `${address}/token` });
    expect(calls[1]).toMatchObject({ headers: { authorization: 'Bearer ya29' }, body: { useLegacySql: false, defaultDataset: { projectId: 'p', datasetId: 'hr' } } });
  });

  const emulator = process.env.NUSABI_TEST_BIGQUERY;
  it.skipIf(!emulator)('membaca dari emulator BigQuery', async () => {
    const post = (path: string, body: object) => fetch(`${emulator}/bigquery/v2/projects/uji/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    // Nama baru setiap kali, karena emulatornya menyimpan isi uji sebelumnya.
    const hr = `hr_${Date.now()}`;
    await post('datasets', { datasetReference: { projectId: 'uji', datasetId: hr } });
    await post(`datasets/${hr}/tables`, { tableReference: { projectId: 'uji', datasetId: hr, tableId: 'staff' }, schema: { fields: [{ name: 'id', type: 'INTEGER' }, { name: 'name', type: 'STRING' }, { name: 'hired', type: 'DATE' }, { name: 'pay', type: 'FLOAT' }] } });
    await post(`datasets/${hr}/tables/staff/insertAll`, { rows: [{ json: { id: 1, name: 'Siti', hired: '2024-02-29', pay: 10.5 } }, { json: { id: 2, name: 'José', hired: '1969-12-31', pay: null } }] });
    const db = bigquery({ project: 'uji', address: emulator });
    expect(await db.tables()).toContainEqual({ schema: hr, name: 'staff', kind: 'table', rows: null });
    const got = await load(db, { sql: `SELECT id, name, hired, pay FROM ${hr}.staff ORDER BY id` });
    expect(got).toMatchObject({ types: ['BIGINT', 'VARCHAR', 'DATE', 'DOUBLE'], rows: [[1, 'Siti', '2024-02-29', 10.5], [2, 'José', '1969-12-31', null]] });
    expect((await load(db, { sql: 'SELECT n FROM UNNEST(GENERATE_ARRAY(1, 30000)) AS n' })).count).toBe(30_000);
    expect((await load(db, { table: { schema: hr, name: 'staff' }, since: { column: 'hired', from: '2024-01-01' } })).rows.map((r) => r[0])).toEqual([1]);
  });
});
