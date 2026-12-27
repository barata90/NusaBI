import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPORT_FORMAT, REPORT_VERSION, type ReportFile } from '../../src/report/serialize';
import { Accounts, hashPassword } from '../src/accounts';
import { createApp } from '../src/app';
import { selectOf, type Database, type ReadRequest } from '../src/databases/types';
import { Reports, sameAgain, type Run } from '../src/reports';
import { openDatabase, readSettings, type Settings } from '../src/settings';

/** Data yang tetap baru: tabel besar hanya dibaca baris terbarunya, dan laporan yang terbuka mengikuti sumbernya. */

const folder = mkdtempSync(join(tmpdir(), 'nusabi-fresh-'));
const source = join(folder, 'shop.sqlite');
let settings: Settings;
let reports: Reports;
let shop: Database;
let asked: ReadRequest[] = [];
let seen: Array<{ run: Run; again: boolean }> = [];

const sql = (text: string) => {
  const db = new DatabaseSync(source);
  db.exec(text);
  db.close();
};

const column = (name: string, dataType: string, sqlType: string) => ({ name, dataType, sqlType });
const report = (recent?: { column: string; days: number }, rules: unknown[] = []): string =>
  JSON.stringify({
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    app: 'test',
    savedAt: '2026-12-28T00:00:00.000Z',
    name: 'Sales',
    model: {
      tables: [
        {
          id: 't_sales',
          name: 'Sales',
          sqlName: 'sales',
          columns: [column('id', 'integer', 'BIGINT'), column('sold', 'date', 'DATE'), column('amount', 'decimal', 'DOUBLE')],
          rowCount: 0,
          source: { format: 'database', fileName: 'sales', database: { connection: 'shop', table: { schema: null, name: 'sales' }, ...(recent ? { recent } : {}) } },
        },
      ],
      relationships: [],
      measures: [],
      govern: { rules, entries: {}, roles: [] },
    },
    report: { pages: [{ id: 'p1', name: 'Page', visuals: [] }], theme: { mode: 'light', paletteId: 'standard' } },
  } as unknown as ReportFile);

const sum = async (where = 'TRUE') => (await reports.ask('sales', '*', `SELECT count(*), sum(amount) FROM sales WHERE ${where}`)).result.rows[0]!.map(Number);
const publish = async (recent?: { column: string; days: number }, rules: unknown[] = [], live: number | null = null) => {
  await reports.publish('sales', 'Sales', null, report(recent, rules), 'editor', live);
  return reports.refresh('sales', 'editor');
};

/** Satu baris untuk setiap hari dari 400 hari terakhir, satu tanpa tanggal, dan satu jauh di masa depan. */
const reset = () =>
  sql(`DROP TABLE IF EXISTS sales; CREATE TABLE sales (id integer, sold text, amount real);
    WITH RECURSIVE d(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM d WHERE n < 399) INSERT INTO sales SELECT n, date('now', '-' || n || ' days'), 1 FROM d;
    INSERT INTO sales VALUES (900, NULL, 1), (901, '2099-12-31', 1);`);

beforeAll(async () => {
  settings = readSettings({ title: 'Reports', store: 'store', timezone: 'UTC', databases: { shop: { type: 'sqlite', path: 'shop.sqlite' } } }, folder);
  const real = openDatabase(settings.databases.shop!);
  shop = { ...real, read: (request) => (asked.push(request), real.read(request)) };
  reports = new Reports(settings, () => shop);
  reports.onRun = (_, run, __, again) => void seen.push({ run, again });
  await reports.start();
});
beforeEach(() => {
  reset();
  asked = [];
  seen = [];
});
afterEach(() => void vi.useRealTimers());
afterAll(async () => {
  await reports.closeAll();
  rmSync(folder, { recursive: true, force: true });
});

describe('tabel yang sangat besar', () => {
  it('membaca hanya baris terbaru, dan menyambungnya dengan baris lama', async () => {
    const first = await publish({ column: 'sold', days: 30 });
    expect(first).toMatchObject({ state: 'done', rows: 402 });
    expect(first.read).toBeUndefined();
    expect(asked).toEqual([{ table: { schema: null, name: 'sales' } }]);

    // Baru, berubah, dan terhapus di 30 hari terakhir; satu perubahan di baris yang lebih lama.
    sql(`INSERT INTO sales VALUES (1000, date('now'), 10); UPDATE sales SET amount = 100 WHERE id = 3; DELETE FROM sales WHERE id = 5;
      UPDATE sales SET amount = 7 WHERE id = 900; UPDATE sales SET amount = 5000 WHERE id = 200;`);
    asked = [];
    const second = await reports.refresh('sales', null);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.since).toEqual({ column: 'sold', from: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10) });
    // 31 hari, dikurangi satu yang terhapus, ditambah satu baris baru, satu tanpa tanggal, dan satu di masa depan.
    expect(second).toMatchObject({ state: 'done', rows: 402, read: 33 });
    expect(await sum()).toEqual([402, 402 + 10 + 99 - 1 + 6]);
    expect(await sum('id = 200')).toEqual([1, 1]);

    // Diminta membaca semuanya: perubahan di baris lama juga sampai.
    const third = await reports.refresh('sales', 'editor', true);
    expect(third.read).toBeUndefined();
    expect(await sum('id = 200')).toEqual([1, 5000]);
  });

  it('membaca semuanya lagi seminggu sekali, dan bila kolomnya berubah', async () => {
    await publish({ column: 'sold', days: 30 });
    expect((await reports.refresh('sales', null)).read).toBe(33);
    const path = join(settings.store, 'reports', 'sales', 'current.json');
    const current = JSON.parse(readFileSync(path, 'utf8')) as { kept: Record<string, { full: string }> };
    current.kept.t_sales!.full = new Date(Date.now() - 7.1 * 86_400_000).toISOString();
    writeFileSync(path, JSON.stringify(current));
    expect((await reports.refresh('sales', null)).read).toBeUndefined();
    expect((await reports.refresh('sales', null)).read).toBe(33);
    sql('ALTER TABLE sales ADD COLUMN shop text');
    expect(await reports.refresh('sales', null)).toMatchObject({ state: 'done', rows: 402 });
    expect(seen.at(-1)!.run.read).toBeUndefined();
    expect((await reports.refresh('sales', null)).read).toBe(33);
  });

  it('tidak kehilangan apa pun bila sebuah pembaruan ditahan atau gagal', async () => {
    const rules = [{ id: 'q1', tableId: 't_sales', column: 'amount', kind: 'range', min: 0, level: 'stop' }];
    await publish({ column: 'sold', days: 30 }, rules);
    sql(`INSERT INTO sales VALUES (1000, date('now'), 10), (1001, date('now'), -1);`);
    expect((await reports.refresh('sales', null)).state).toBe('held');
    expect(await sum()).toEqual([402, 402]);
    sql('ALTER TABLE sales RENAME COLUMN sold TO sold_on');
    const failed = await reports.refresh('sales', null);
    expect(failed.state).toBe('failed');
    expect(failed.problems[0]).toMatchObject({ kind: 'source', what: 'Sales[sold]', stops: true });
    sql(`ALTER TABLE sales RENAME COLUMN sold_on TO sold; UPDATE sales SET amount = 1 WHERE id = 1001;`);
    expect(await reports.refresh('sales', null)).toMatchObject({ state: 'done', rows: 404, read: 35 });
    expect(await sum()).toEqual([404, 413]);
  });

  it('menyimpan baris mentah di luar berkas pembaca, dan membuangnya bila tidak dipakai lagi', async () => {
    await publish({ column: 'sold', days: 30 });
    const data = join(settings.store, 'reports', 'sales', 'data');
    const files = () => readdirSync(join(data, readdirSync(data).sort().at(-1)!)).sort();
    expect(files()).toEqual(['all.duckdb', 'mentah-t_sales.parquet']);
    await expect(reports.ask('sales', '*', `SELECT * FROM read_parquet('${join(data, '*', '*.parquet')}')`)).rejects.toThrow();
    await publish();
    expect(files()).toEqual(['all.duckdb']);
    expect(await reports.partly('sales')).toBe(false);
  });

  it('tidak membulatkan bilangan bulat yang sekarang punya desimal', async () => {
    const whole = report().replace('"name":"amount","dataType":"decimal","sqlType":"DOUBLE"', '"name":"amount","dataType":"integer","sqlType":"BIGINT"');
    expect(whole).not.toBe(report());
    const amount = async () => (await reports.opened('sales', '*')).file.model.tables[0]!.columns.find((c) => c.name === 'amount')!.dataType;
    await reports.publish('sales', 'Sales', null, whole, 'editor');
    expect((await reports.refresh('sales', 'editor')).state).toBe('done');
    expect(await amount()).toBe('integer');
    sql('UPDATE sales SET amount = 10.5 WHERE id = 3');
    expect((await reports.refresh('sales', 'editor')).state).toBe('done');
    expect(await sum('id = 3')).toEqual([1, 10.5]);
    expect(await amount()).toBe('decimal');
  });

  it('menulis tanggal menurut cara setiap database, dan menolak yang bukan tanggal', () => {
    const quote = (n: string) => `"${n}"`;
    const request = { table: { schema: 'hr', name: 'staff' }, since: { column: 'hired', from: '2026-12-01' } };
    expect(selectOf(request, quote)).toBe(`SELECT * FROM "hr"."staff" WHERE "hired" >= DATE '2026-12-01' OR "hired" IS NULL`);
    expect(selectOf(request, quote, (d) => `'${d.replaceAll('-', '')}'`)).toBe(`SELECT * FROM "hr"."staff" WHERE "hired" >= '20261201' OR "hired" IS NULL`);
    expect(() => selectOf({ ...request, since: { column: 'hired', from: "2026-12-01' OR 1=1 --" } }, quote)).toThrow('is not a date');
  });
});

describe('laporan yang mengikuti sumbernya selama dibaca', () => {
  const later = (minutes: number) => {
    const now = Date.now() + minutes * 60_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
  };
  const settled = async () => {
    while (reports.isRunning('sales')) await new Promise((r) => setTimeout(r, 20));
  };

  it('membaca lagi hanya bila ada yang membaca dan datanya sudah cukup lama', async () => {
    const first = await publish(undefined, [], 2);
    expect(await reports.watch('sales')).toEqual({ run: first.id, running: false });
    later(1);
    expect((await reports.watch('sales')).running).toBe(false);
    later(1.1);
    sql('DELETE FROM sales WHERE id < 100');
    // Banyak pembaca sekaligus tetap hanya satu kali membaca.
    const answers = await Promise.all([1, 2, 3, 4].map(() => reports.watch('sales')));
    expect(answers.every((a) => a.run === first.id && a.running)).toBe(true);
    await settled();
    const now = await reports.watch('sales');
    expect(now.running).toBe(false);
    expect(now.run).not.toBe(first.id);
    expect(await sum()).toEqual([302, 302]);
    expect(seen).toHaveLength(2);
  });

  it('tidak membaca sendiri bila tidak diminta', async () => {
    const { id } = await publish();
    later(600);
    expect(await reports.watch('sales')).toEqual({ run: id, running: false });
  });

  it('mencatat hasil yang sama sebagai satu baris, dan hanya mengabarkan yang baru', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T08:00:00Z'));
    await publish(undefined, [], 1);
    for (let i = 0; i < 3; i++) {
      later(1.1);
      await reports.watch('sales');
      await settled();
    }
    sql('ALTER TABLE sales RENAME TO sold_out');
    for (let i = 0; i < 2; i++) {
      later(1.1);
      await reports.watch('sales');
      await settled();
    }
    sql('ALTER TABLE sold_out RENAME TO sales');
    later(1.1);
    await reports.watch('sales');
    await settled();
    expect((await reports.runs('sales')).slice(0, 4).map((r) => [r.by, r.state, r.times ?? 1])).toEqual([[null, 'done', 1], [null, 'failed', 2], [null, 'done', 3], ['editor', 'done', 1]]);
    expect((await reports.runs('sales'))[2]!.since).toBe('2026-12-28T08:01:06.000Z');
    expect(seen.map((s) => s.again)).toEqual([false, false, true, true, false, true, false]);
  });

  it('pada hari berikutnya, hasil yang sama dikabarkan lagi', () => {
    const run = (started: string, by: string | null = null): Run => ({ id: '1', started, seconds: 1, state: 'done', rows: 1, by, rules: { ok: 0, all: 0 }, problems: [] });
    expect(sameAgain(run('2026-12-28T10:00:00Z'), run('2026-12-28T09:00:00Z'), 'Asia/Jakarta')).toBe(true);
    // Pukul 17.00 UTC di Jakarta sudah tanggal berikutnya.
    expect(sameAgain(run('2026-12-28T17:30:00Z'), run('2026-12-28T16:30:00Z'), 'Asia/Jakarta')).toBe(false);
    expect(sameAgain(run('2026-12-28T10:00:00Z', 'editor'), run('2026-12-28T09:00:00Z'), 'Asia/Jakarta')).toBe(false);
    expect(sameAgain(run('2026-12-28T10:00:00Z'), undefined, 'Asia/Jakarta')).toBe(false);
  });
});

describe('alamat untuk halaman yang terbuka', () => {
  it('hanya menjawab orang yang boleh membaca, dan tidak memperpanjang sesi halaman yang ditinggalkan', async () => {
    const accounts = await Accounts.open(settings.store);
    const password = await hashPassword('kopi-tubruk-pagi');
    const lead = await accounts.put('lead', { password, reads: { sales: '*' } });
    const other = await accounts.put('other', { password });
    const editor = await accounts.put('editor', { password, edits: true });
    const app = createApp({ settings, accounts, reports, databases: { shop } });
    const ask = (path: string, cookie: string, headers: Record<string, string> = {}, init: RequestInit = {}) => app(new Request(`http://localhost:8080${path}`, { ...init, headers: { host: 'localhost:8080', cookie: `nusabi=${cookie}`, ...headers } }));
    const { id } = await publish({ column: 'sold', days: 30 }, [], 5);
    const old = Date.now() - 2 * 3_600_000;
    const answer = await ask('/api/reports/sales/now', accounts.session(lead, old), { 'x-nusabi-idle': '1' });
    expect(await answer.json()).toMatchObject({ run: id, running: false });
    expect(answer.headers.has('set-cookie')).toBe(false);
    expect((await ask('/api/reports/sales/now', accounts.session(lead, old))).headers.has('set-cookie')).toBe(true);
    expect((await ask('/api/reports/sales/now', accounts.session(other))).status).toBe(404);
    expect(((await (await ask('/api/reports/sales', accounts.session(lead))).json()) as { live: number }).live).toBe(5);

    const mine = accounts.session(editor);
    const view = (await (await ask('/api/reports/sales/runs', mine)).json()) as { live: number; partly: boolean };
    expect(view).toMatchObject({ live: 5, partly: true });
    const json = { 'content-type': 'application/json' };
    const all = (await (await ask('/api/reports/sales/refresh', mine, json, { method: 'POST', body: '{"all":true}' })).json()) as Run;
    expect(all).toMatchObject({ state: 'done', rows: 402, by: 'editor' });
    expect(all.read).toBeUndefined();
    expect((await ask('/api/reports?title=Sales&id=sales&live=0', mine, json, { method: 'POST', body: report() })).status).toBe(400);
    expect((await ask('/api/reports?title=Sales&id=sales&live=10', mine, json, { method: 'POST', body: report() })).status).toBe(201);
    while (reports.isRunning('sales')) await new Promise((r) => setTimeout(r, 20));
    expect(reports.info('sales').live).toBe(10);
    expect(existsSync(settings.store)).toBe(true);
  });
});
