import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPORT_FORMAT, REPORT_VERSION, type ReportFile } from '../../src/report/serialize';
import { Accounts, hashPassword } from '../src/accounts';
import { createApp } from '../src/app';
import { sendMessages } from '../src/messages';
import { Reports, type Run } from '../src/reports';
import { openDatabase, readSettings, type Settings } from '../src/settings';

/** Seluruh perjalanan: menerbitkan laporan dari database, membacanya menurut peran, dan memperbarui datanya. */

const folder = mkdtempSync(join(tmpdir(), 'nusabi-server-'));
const source = join(folder, 'hr.sqlite');
const PASSWORD = 'kopi-tubruk-pagi';
const messages: Array<{ path: string; body: Record<string, unknown> }> = [];
let inbox: Server;
let settings: Settings;
let accounts: Accounts;
let reports: Reports;
let app: ReturnType<typeof createApp>;

const sql = (text: string) => {
  const db = new DatabaseSync(source);
  db.exec(text);
  db.close();
};

const column = (name: string, dataType: string, sqlType: string) => ({ name, dataType, sqlType });

function report(): ReportFile {
  const staff = [column('id', 'integer', 'BIGINT'), column('name', 'text', 'VARCHAR'), column('unit', 'text', 'VARCHAR'), column('pay', 'decimal', 'DOUBLE'), column('hired', 'date', 'DATE')];
  return {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    app: 'test',
    savedAt: '2026-12-27T00:00:00.000Z',
    name: 'Staff',
    model: {
      tables: [
        {
          id: 't_staff',
          name: 'Staff',
          sqlName: 'staff',
          rawSqlName: 'staff_raw',
          rawColumns: staff,
          columns: staff.filter((c) => c.name !== 'name'),
          rowCount: 0,
          source: { format: 'database', fileName: 'staff', database: { connection: 'hr', table: { schema: null, name: 'staff' }, limit: 2 } },
          // Nama orang dibuang oleh langkah pembersihan; pembaca tidak boleh menemukannya kembali.
          steps: [{ id: 's1', enabled: true, kind: 'removeColumns', columns: ['name'] }],
        },
        { id: 't_units', name: 'Units', sqlName: 'units', columns: [column('unit', 'text', 'VARCHAR'), column('floor', 'integer', 'BIGINT')], rowCount: 0, source: { format: 'database', fileName: 'units', database: { connection: 'hr', sql: 'SELECT unit, floor FROM units' } } },
      ],
      relationships: [{ id: 'r1', fromTableId: 't_staff', fromColumn: 'unit', toTableId: 't_units', toColumn: 'unit', active: true }],
      measures: [{ id: 'm1', name: 'People', tableId: 't_staff', expression: 'COUNTROWS(Staff)', format: { kind: 'number' } }],
      govern: {
        rules: [
          { id: 'q1', tableId: 't_staff', kind: 'rows', min: 3, level: 'stop' },
          { id: 'q2', tableId: 't_staff', column: 'pay', kind: 'notEmpty', level: 'note' },
        ],
        entries: {},
        roles: [{ id: 'role_fin', name: 'Finance', rules: [{ tableId: 't_units', column: 'unit', values: ['Finance'] }] }],
      },
    },
    report: { pages: [{ id: 'p1', name: 'Page', visuals: [] }], theme: { mode: 'light', paletteId: 'standard' } },
  } as unknown as ReportFile;
}

/** Seseorang dengan browsernya sendiri: kue disimpan dan dikirim kembali. */
class Visitor {
  cookie = '';
  constructor(readonly address = '10.0.0.1') {}
  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await app(new Request(`http://localhost:8080${path}`, { method, headers: { host: 'localhost:8080', ...(this.cookie ? { cookie: this.cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), this.address);
    for (const c of response.headers.getSetCookie()) if (c.startsWith('nusabi=')) this.cookie = c.split(';')[0]!;
    return response;
  }
  json = async (method: string, path: string, body?: unknown) => {
    const response = await this.send(method, path, body);
    return { status: response.status, body: (await response.json()) as Record<string, never> & { [k: string]: unknown } };
  };
  signIn = (name: string, password = PASSWORD) => this.json('POST', '/api/sign-in', { name, password });
  ask = async (query: string, id = 'staff') => (await this.json('POST', `/api/reports/${id}/query`, { sql: query })).body as unknown as { rows?: unknown[][]; error?: string };
}

const signedIn = async (name: string) => {
  const v = new Visitor();
  expect((await v.signIn(name)).status).toBe(200);
  return v;
};

beforeAll(async () => {
  sql(`CREATE TABLE units (unit text, floor integer); INSERT INTO units VALUES ('Finance', 1), ('Sales', 2);
    CREATE TABLE staff (id integer, name text, unit text, pay real, hired date);
    INSERT INTO staff VALUES (1, 'Siti', 'Finance', 10.5, '2020-01-01'), (2, 'Budi', 'Finance', 12, '2021-01-01'), (3, 'Ani', 'Sales', 9, '2022-01-01'), (4, 'Joko', 'Sales', NULL, '2023-01-01');`);
  inbox = createServer((req, res) => {
    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', () => {
      messages.push({ path: req.url!, body: JSON.parse(text) as Record<string, unknown> });
      res.end('ok');
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => inbox.once('listening', r));
  const hook = `http://127.0.0.1:${(inbox.address() as AddressInfo).port}`;
  settings = readSettings({ title: 'Reports', store: 'store', timezone: 'Asia/Jakarta', databases: { hr: { type: 'sqlite', path: 'hr.sqlite', title: 'HR system' } }, messages: [{ type: 'teams', address: `${hook}/teams` }, { type: 'slack', address: `${hook}/slack`, when: ['problem', 'done'] }] }, folder);
  accounts = await Accounts.open(settings.store);
  const password = await hashPassword(PASSWORD);
  await accounts.put('admin', { title: 'Admin', admin: true, password });
  await accounts.put('editor', { title: 'Editor', edits: true, password });
  await accounts.put('lead', { title: 'Lead', password });
  await accounts.put('finance', { title: 'Finance manager', password });
  await accounts.put('other', { title: 'Somebody else', password });
  const databases = { hr: openDatabase(settings.databases.hr!) };
  reports = new Reports(settings, (n) => (n === 'hr' ? databases.hr : null));
  await reports.start();
  app = createApp({ settings, accounts, reports, databases });
});
afterAll(async () => {
  await reports.closeAll();
  inbox.close();
  rmSync(folder, { recursive: true, force: true });
});

const publish = (v: Visitor, file = report(), more = '') => v.send('POST', `/api/reports?title=Staff&schedule=${encodeURIComponent(JSON.stringify({ at: '06:30' }))}${more}`, file);

describe('masuk', () => {
  it('menolak semua alamat tanpa sesi, kecuali yang dibutuhkan untuk masuk', async () => {
    const v = new Visitor();
    expect((await v.json('GET', '/publish.json')).body).toEqual({ server: { title: 'Reports', lang: 'en', company: null, look: false } });
    for (const [method, path] of [['GET', '/api/me'], ['GET', '/api/reports'], ['GET', '/api/people'], ['GET', '/api/databases'], ['POST', '/api/reports/staff/query'], ['DELETE', '/api/people/admin']] as const) expect((await v.json(method, path, method === 'GET' ? undefined : {})).status, path).toBe(401);
  });
  it('tidak memberi tahu apakah namanya ada, dan membuat orang menunggu sesudah lima kali salah', async () => {
    const v = new Visitor('10.0.0.9');
    const [a, b] = [await v.signIn('admin', 'salah'), await v.signIn('tidak-ada', 'salah')];
    expect([a.status, a.body.error, b.status, b.body.error]).toEqual([401, 'wrong', 401, 'wrong']);
    for (let i = 0; i < 4; i++) await v.signIn('admin', 'salah');
    expect(await v.signIn('admin')).toMatchObject({ status: 429, body: { error: 'wait', seconds: 15 } });
    // Orang yang sama dari komputernya sendiri tetap dapat masuk.
    expect((await new Visitor('10.0.0.1').signIn('admin')).status).toBe(200);
  });
  it('menolak permintaan yang datang dari situs lain', async () => {
    const v = await signedIn('admin');
    expect((await v.send('POST', '/api/sign-out', {}, { origin: 'https://situs-lain.example' })).status).toBe(403);
    expect((await v.send('PUT', '/api/people/x1', undefined)).status).toBe(415);
    const cookie = (await v.send('POST', '/api/sign-in', { name: 'admin', password: PASSWORD })).headers.getSetCookie()[0]!;
    expect(cookie).toMatch(/HttpOnly; SameSite=Lax/);
  });
  it('meminta kata sandi sekali pakai diganti sebelum apa pun', async () => {
    const admin = await signedIn('admin');
    const { body } = await admin.json('PUT', '/api/people/baru', { title: 'Baru' });
    const v = new Visitor();
    expect((await v.signIn('baru', body.once as string)).body).toMatchObject({ change: true });
    expect((await v.json('GET', '/api/reports')).body).toEqual({ error: 'changePassword' });
    expect((await v.json('POST', '/api/password', { old: body.once, next: 'pendek' })).body).toEqual({ error: 'short' });
    expect((await v.json('POST', '/api/password', { old: 'salah', next: 'teh-manis-sore' })).status).toBe(403);
    expect((await v.json('POST', '/api/password', { old: body.once, next: 'teh-manis-sore' })).status).toBe(200);
    expect((await v.json('GET', '/api/reports')).body).toEqual([]);
    expect((await new Visitor().signIn('baru', body.once as string)).status).toBe(401);
    await admin.json('DELETE', '/api/people/baru');
    expect((await v.json('GET', '/api/me')).status).toBe(401);
  });
});

describe('laporan dari database', () => {
  it('menampilkan sambungan tanpa alamat dan kata sandinya, dan membaca tabelnya', async () => {
    const v = await signedIn('editor');
    expect((await v.json('GET', '/api/databases')).body).toEqual([{ id: 'hr', title: 'HR system', type: 'sqlite', partly: true }]);
    expect((await v.json('GET', '/api/databases/hr/tables')).body).toEqual([{ schema: null, name: 'staff', kind: 'table', rows: 4 }, { schema: null, name: 'units', kind: 'table', rows: 2 }]);
    const read = await v.send('POST', '/api/databases/hr/read', { table: { schema: null, name: 'staff' }, limit: 2 });
    expect(read.headers.get('content-type')).toBe('application/vnd.apache.arrow.stream');
    expect((await read.arrayBuffer()).byteLength).toBeGreaterThan(200);
    expect((await v.json('POST', '/api/databases/hr/read', { sql: 'DROP TABLE staff' })).body).toMatchObject({ error: 'database' });
    expect((await v.json('GET', '/api/databases/__proto__/tables')).status).toBe(404);
  });

  it('diterbitkan, dimuat lengkap, dan dibagikan menurut peran', async () => {
    const v = await signedIn('editor');
    expect((await publish(v)).status).toBe(201);
    const run = await reports.refresh('staff', 'editor');
    expect(run).toMatchObject({ state: 'done', rows: 6, rules: { ok: 1, all: 2 }, problems: [{ kind: 'rule', what: 'Staff[pay]', stops: false }] });
    expect((await v.json('PUT', '/api/reports/staff/readers', { lead: '*', finance: 'role_fin' })).status).toBe(200);
    expect((await v.json('GET', '/api/reports')).body).toMatchObject([{ id: 'staff', title: 'Staff', role: null, rules: { ok: 1, all: 2 }, schedule: { at: '06:30' } }]);

    const lead = await signedIn('lead');
    const opened = (await lead.json('GET', '/api/reports/staff')).body as unknown as { file: ReportFile; role: string | null };
    expect(opened.file.model.tables.map((t) => [t.name, t.rowCount, t.source.format, t.steps, t.rawSqlName])).toEqual([['Staff', 4, 'parquet', undefined, undefined], ['Units', 2, 'parquet', undefined, undefined]]);
    expect((await lead.ask('SELECT count(*), sum(pay) FROM staff')).rows).toEqual([[4, 31.5]]);

    const finance = await signedIn('finance');
    const list = (await finance.json('GET', '/api/reports')).body as unknown as Array<Record<string, unknown>>;
    expect(list).toMatchObject([{ id: 'staff', role: 'Finance' }]);
    expect(list[0]).not.toHaveProperty('schedule');
    expect((await finance.json('GET', '/api/reports/staff')).body).toMatchObject({ role: 'Finance', file: { model: { govern: { roles: [] } } } });
    expect((await finance.ask('SELECT unit, count(*) FROM staff GROUP BY 1')).rows).toEqual([['Finance', 2]]);
  });

  it('tidak memberi baris lain, kolom yang dibuang, atau berkas server lewat SQL apa pun', async () => {
    const v = await signedIn('finance');
    expect((await v.ask('SELECT unit FROM units')).rows).toEqual([['Finance']]);
    for (const query of [
      'SELECT name FROM staff',
      'SELECT * FROM staff_raw',
      `SELECT * FROM read_text('${source}')`,
      `SELECT * FROM read_text('${join(settings.store, 'people.json')}')`,
      `SELECT * FROM glob('${settings.store}/*')`,
      `ATTACH '${join(settings.store, 'reports')}' AS x`,
      `SELECT * FROM '${settings.store}/people.json'`,
      'SELECT 1; SELECT 2',
      `COPY staff TO '/tmp/x.csv'`,
      'DELETE FROM staff',
      'SET enable_external_access = true',
    ])
      expect((await v.ask(query)).error, query).toBeTruthy();
    expect((await v.ask('SELECT count(*) FROM staff')).rows).toEqual([[2]]);
  });

  it('menjawab laporan yang tidak dibagikan seperti laporan yang tidak ada', async () => {
    const v = await signedIn('other');
    expect((await v.json('GET', '/api/reports')).body).toEqual([]);
    const [hidden, missing] = [await v.json('GET', '/api/reports/staff'), await v.json('GET', '/api/reports/tidak-ada')];
    expect([hidden, missing]).toEqual([{ status: 404, body: { error: 'notFound' } }, { status: 404, body: { error: 'notFound' } }]);
    expect((await v.ask('SELECT 1')).error).toBe('notFound');
  });

  it('memberi setiap orang hanya hak yang dimilikinya', async () => {
    const reader = await signedIn('lead');
    for (const [method, path] of [['POST', '/api/reports?title=X'], ['POST', '/api/reports/staff/refresh'], ['GET', '/api/reports/staff/source'], ['GET', '/api/reports/staff/runs'], ['DELETE', '/api/reports/staff'], ['GET', '/api/databases'], ['POST', '/api/databases/hr/read'], ['GET', '/api/people'], ['PUT', '/api/reports/staff/readers']] as const) expect(await reader.json(method, path, method === 'GET' ? undefined : {}), `${method} ${path}`).toEqual({ status: 403, body: { error: 'notAllowed' } });
    const editor = await signedIn('editor');
    for (const [method, path] of [['PUT', '/api/people/lead'], ['DELETE', '/api/people/lead'], ['POST', '/api/people/lead/password']] as const) expect((await editor.json(method, path, {})).status, path).toBe(403);
    const admin = await signedIn('admin');
    expect((await admin.json('DELETE', '/api/people/admin')).body).toEqual({ error: 'lastAdmin' });
    expect((await admin.json('PUT', '/api/people/admin', { admin: false })).body).toEqual({ error: 'lastAdmin' });
    expect(JSON.stringify((await admin.json('GET', '/api/people')).body)).not.toContain('scrypt');
  });
});

describe('pembaruan', () => {
  const messageOf = async (run: Run) => {
    messages.length = 0;
    await sendMessages(settings, reports.info('staff'), run, (await reports.current('staff'))?.at ?? null, () => undefined);
    return messages;
  };

  it('memakai data baru bila semua aturan penting terpenuhi', async () => {
    sql(`INSERT INTO staff VALUES (5, 'Rina', 'Finance', 20, '2026-01-01'); UPDATE staff SET pay = 8 WHERE pay IS NULL`);
    const finance = await signedIn('finance');
    expect((await finance.ask('SELECT count(*) FROM staff')).rows).toEqual([[2]]);
    const run = await reports.refresh('staff', null);
    expect(run).toMatchObject({ state: 'done', by: null, rules: { ok: 2, all: 2 }, problems: [] });
    expect((await finance.ask('SELECT count(*) FROM staff')).rows).toEqual([[3]]);
    const sent = await messageOf(run);
    expect(sent.map((m) => m.path)).toEqual(['/slack']);
    expect(sent[0]!.body.text).toContain('*The report "Staff" has new data: 7 rows.*\nAll 2 rules are met.');
  });

  it('menahan data yang melanggar aturan penting, dan menjelaskan alasannya', async () => {
    sql('CREATE TABLE simpan AS SELECT * FROM staff; DELETE FROM staff WHERE id > 1');
    const run = await reports.refresh('staff', 'editor');
    expect(run).toMatchObject({ state: 'held', problems: [{ kind: 'rule', what: 'Staff', stops: true }] });
    expect((await (await signedIn('lead')).ask('SELECT count(*) FROM staff')).rows).toEqual([[5]]);
    const sent = await messageOf(run);
    expect(sent.map((m) => m.path)).toEqual(['/teams', '/slack']);
    const card = sent[0]!.body as { attachments: Array<{ content: { body: Array<{ text: string }> } }> };
    const lines = card.attachments[0]!.content.body.map((b) => b.text);
    expect(lines[0]).toBe('The new data for the report "Staff" is not used yet, because an important rule is broken.');
    expect(lines.at(-1)).toMatch(/^Readers still see the data of /);
    sql('DELETE FROM staff; INSERT INTO staff SELECT * FROM simpan; DROP TABLE simpan');
  });

  it('menyebut kolom yang hilang dan nilai yang berganti jenis, tanpa mengubah yang dilihat pembaca', async () => {
    sql('ALTER TABLE staff RENAME COLUMN pay TO salary');
    expect(await reports.refresh('staff', null)).toMatchObject({ state: 'failed', problems: [{ kind: 'source', what: 'Staff[pay]', text: 'This column is no longer in the source.' }] });
    sql(`ALTER TABLE staff RENAME COLUMN salary TO pay; UPDATE units SET floor = 'dua' WHERE unit = 'Sales'`);
    expect(await reports.refresh('staff', null)).toMatchObject({ state: 'failed', problems: [{ what: 'Units[floor]', text: '1 value is no longer of the kind "Whole number".' }] });
    sql(`UPDATE units SET floor = 2 WHERE unit = 'Sales'`);
    expect((await (await signedIn('lead')).ask('SELECT count(*) FROM staff')).rows).toEqual([[5]]);
    expect((await reports.refresh('staff', null)).state).toBe('done');
  });

  it('menjalankan satu pembaruan saja bila diminta dua kali, dan membuang data lama', async () => {
    const [a, b] = await Promise.all([reports.refresh('staff', 'x'), reports.refresh('staff', 'y')]);
    expect(a).toBe(b);
    expect(readdirSync(join(settings.store, 'reports', 'staff', 'data')).length).toBeLessThanOrEqual(2);
  });

  it('mencatat riwayat, versi, dan pemakaian', async () => {
    const v = await signedIn('editor');
    const changed = report();
    changed.report.pages[0]!.name = 'New name';
    expect((await publish(v, changed, '&id=staff')).status).toBe(201);
    await reports.refresh('staff', null);
    const { body } = await v.json('GET', '/api/reports/staff/runs');
    const got = body as unknown as { runs: Run[]; versions: Array<{ id: string; by: string }>; usage: { opened: number; people: number } };
    expect(got.runs[0]!.state).toBe('done');
    expect(got.versions).toHaveLength(2);
    expect(got.usage).toMatchObject({ opened: 2, people: 2 });
    const old = (await v.json('GET', `/api/reports/staff/source?version=${got.versions[1]!.id}`)).body as unknown as ReportFile;
    expect(old.report.pages[0]!.name).toBe('Page');
    expect((await v.json('GET', '/api/reports/staff/source?version=../../people')).status).toBe(404);
  });

  it('menolak berkas yang bukan laporan, dan menghapus laporan beserta datanya', async () => {
    const v = await signedIn('editor');
    expect((await v.json('POST', '/api/reports?title=Rusak', { a: 1 })).body).toEqual({ error: 'badFile' });
    expect((await v.json('DELETE', '/api/reports/staff')).status).toBe(200);
    expect(existsSync(join(settings.store, 'reports', 'staff'))).toBe(false);
    expect(accounts.find('lead')!.reads).toEqual({});
    expect(readFileSync(join(settings.store, 'people.json'), 'utf8')).not.toContain('staff');
  });
});
