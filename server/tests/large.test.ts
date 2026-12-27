import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FieldRef, VisualConfig, VisualType } from '../../src/report/types';
import { REPORT_FORMAT, REPORT_VERSION } from '../../src/report/serialize';
import { VisualQueryBuilder } from '../../src/visuals/query';
import { NativeDb } from '../src/native';
import { Reports } from '../src/reports';
import { openDatabase, readSettings } from '../src/settings';

/**
 * Data yang jauh lebih besar daripada yang muat di browser. Di suite biasa dijalankan dengan satu juta baris; pengukuran penuh:
 * `NUSABI_PERF_ROWS=100000000 npx vitest run tests/large.test.ts`. Hasilnya dicatat di docs/SERVER.md.
 */
const ROWS = Number(process.env.NUSABI_PERF_ROWS ?? 1_000_000);
const folder = mkdtempSync(join(process.env.NUSABI_PERF_FOLDER ?? tmpdir(), 'nusabi-besar-'));
const timings: Array<{ langkah: string; detik: number }> = [];
let reports: Reports;

const time = async <T>(langkah: string, work: () => Promise<T>): Promise<T> => {
  const start = performance.now();
  const out = await work();
  timings.push({ langkah, detik: Math.round(performance.now() - start) / 1000 });
  return out;
};
const c = (name: string, dataType: string, sqlType: string) => ({ name, dataType, sqlType });
const measure = (id: string, name: string, expression: string) => ({ id, name, tableId: 'jual', expression, format: { kind: 'auto' } });
const source = (name: string) => ({ format: 'database', fileName: name, database: { connection: 'berkas', table: { schema: null, name } } });

const ref = (tableId: string, column: string): FieldRef => ({ kind: 'column', tableId, column });
const m = (measureId: string): FieldRef => ({ kind: 'measure', measureId });
const visual = (id: string, type: VisualType, fields: VisualConfig['fields'], options: VisualConfig['options'] = {}): VisualConfig => ({ id, type, layout: { x: 0, y: 0, w: 8, h: 8 }, fields, options });
/** Enam visual yang lazim ada di satu halaman. */
const page = [
  visual('total', 'card', { values: [m('m_s')] }),
  visual('pelanggan_berbeda', 'card', { values: [m('m_c')] }),
  visual('garis_per_bulan', 'line', { axis: [ref('kal', 'tahun'), ref('kal', 'bulan')], values: [m('m_s')] }),
  visual('batang_per_kota', 'bar', { axis: [ref('toko', 'kota')], values: [m('m_s'), m('m_n')] }),
  visual('matriks_pulau_dan_tahun', 'matrix', { rows: [ref('toko', 'pulau')], columns: [ref('kal', 'tahun')], values: [m('m_s')] }, { totals: true }),
  visual('tabel_dibanding_tahun_lalu', 'table', { columns: [ref('kal', 'tahun')], values: [m('m_s'), m('m_ly'), m('m_yoy')] }),
];

const file = {
  format: REPORT_FORMAT,
  version: REPORT_VERSION,
  app: 'test',
  savedAt: '2026-12-27T00:00:00.000Z',
  name: 'Besar',
  model: {
    tables: [
      { id: 'kal', name: 'Kalender', sqlName: 'kalender', rowCount: 0, source: source('kalender.parquet'), dateTable: { column: 'tanggal' }, columns: [c('tanggal', 'date', 'DATE'), c('tahun', 'integer', 'BIGINT'), c('bulan', 'integer', 'BIGINT')] },
      { id: 'toko', name: 'Toko', sqlName: 'toko', rowCount: 0, source: source('toko.parquet'), columns: [c('id_toko', 'integer', 'INTEGER'), c('kota', 'text', 'VARCHAR'), c('pulau', 'text', 'VARCHAR')] },
      { id: 'jual', name: 'Penjualan', sqlName: 'penjualan', rowCount: 0, source: source('penjualan.parquet'), columns: [c('tanggal', 'date', 'DATE'), c('id_toko', 'integer', 'INTEGER'), c('pelanggan', 'integer', 'INTEGER'), c('jumlah', 'integer', 'INTEGER'), c('nilai', 'decimal', 'DOUBLE')] },
    ],
    relationships: [
      { id: 'r1', fromTableId: 'jual', fromColumn: 'tanggal', toTableId: 'kal', toColumn: 'tanggal', active: true },
      { id: 'r2', fromTableId: 'jual', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
    ],
    measures: [measure('m_s', 'Sales', 'SUM(Penjualan[nilai])'), measure('m_n', 'Transaksi', 'COUNTROWS(Penjualan)'), measure('m_c', 'Pelanggan', 'DISTINCTCOUNT(Penjualan[pelanggan])'), measure('m_ly', 'Sales LY', 'CALCULATE([Sales], SAMEPERIODLASTYEAR(Kalender[tanggal]))'), measure('m_yoy', 'YoY', 'DIVIDE([Sales] - [Sales LY], [Sales LY])')],
    govern: { rules: [{ id: 'q', tableId: 'jual', column: 'jumlah', kind: 'range', min: 1, level: 'stop' }, { id: 'q2', tableId: 'jual', column: 'id_toko', kind: 'inTable', other: { tableId: 'toko', column: 'id_toko' }, level: 'stop' }], entries: {}, roles: [{ id: 'jawa', name: 'Jawa', rules: [{ tableId: 'toko', column: 'pulau', values: ['Pulau 1'] }] }] },
  },
  report: { pages: [{ id: 'p', name: 'P', visuals: page }], theme: { mode: 'light', paletteId: 'standar' } },
};

beforeAll(async () => {
  await mkdir(join(folder, 'files'), { recursive: true });
  const db = await NativeDb.open(':memory:');
  const write = (sql: string, name: string) => db.exec(`COPY (${sql}) TO '${join(folder, 'files', name)}'`);
  await write(`SELECT CAST(d AS DATE) AS tanggal, year(d) AS tahun, month(d) AS bulan FROM range(DATE '2022-01-01', DATE '2025-01-01', INTERVAL 1 DAY) t(d)`, 'kalender.parquet');
  await write(`SELECT CAST(i AS INTEGER) AS id_toko, 'Kota ' || (i % 90) AS kota, 'Pulau ' || (i % 6) AS pulau FROM range(1, 501) t(i)`, 'toko.parquet');
  await write(
    `SELECT CAST(DATE '2022-01-01' + CAST(i * 1096 // ${ROWS} AS INTEGER) AS DATE) AS tanggal, CAST(1 + hash(i * 13) % 500 AS INTEGER) AS id_toko, CAST(hash(i * 7) % 3000000 AS INTEGER) AS pelanggan,
       CAST(1 + hash(i * 17) % 5 AS INTEGER) AS jumlah, CAST(hash(i * 19) % 100000 AS DOUBLE) / 100 AS nilai FROM range(${ROWS}) t(i)`,
    'penjualan.parquet',
  );
  db.close();
  const settings = readSettings({ store: 'store', databases: { berkas: { type: 'folder', path: 'files' } }, limits: { seconds: 120 } }, folder);
  const files = openDatabase(settings.databases.berkas!);
  reports = new Reports(settings, () => files);
  await reports.start();
  await reports.publish('besar', 'Besar', null, JSON.stringify(file), 'uji');
}, 1_800_000);
afterAll(async () => {
  await reports.closeAll();
  if (process.env.NUSABI_PERF_ROWS) console.table(timings);
  rmSync(folder, { recursive: true, force: true });
});

describe(`data besar di server (${ROWS.toLocaleString('id-ID')} baris)`, () => {
  it('dimuat, diperiksa, dan dibagi menurut peran', async () => {
    const run = await time('pembaruan: baca, dua aturan, satu peran', () => reports.refresh('besar', null));
    expect(run).toMatchObject({ state: 'done', rows: ROWS + 1096 + 500, rules: { ok: 2, all: 2 } });
    if (process.env.NUSABI_PERF_ROWS) console.log(`berkas sumber ${Math.round(statSync(join(folder, 'files', 'penjualan.parquet')).size / 1e6)} MB`);
  }, 1_800_000);

  /** Semua query halaman itu, seperti yang dikirim browser pembacanya. */
  const readPage = async (label: string) => {
    const { file: opened } = await reports.opened('besar', '*');
    const builder = new VisualQueryBuilder(opened.model);
    const answers: Record<string, unknown[][]> = {};
    await time(`${label}, enam visual`, async () => {
      for (const v of page) {
        await time(`  ${v.id}`, async () => {
          for (const [k, p] of Object.entries(builder.build(v, [], undefined).plans)) answers[`${v.id}/${k}`] = (await reports.ask('besar', '*', p.sql)).result.rows;
        });
      }
    });
    return answers;
  };

  it('menjawab pertanyaan baru dalam hitungan detik, dan halaman yang sudah dihitung seketika', async () => {
    // Penghitungan di belakang dihentikan dulu, supaya yang terukur adalah pertanyaan yang benar-benar baru.
    const cold = new Reports(readSettings({ store: join(folder, 'store'), limits: { seconds: 120 } }, folder), () => null);
    await cold.start();
    await reports.warm('besar');
    const warm = await readPage('halaman yang sudah dihitung');
    const kept = reports;
    reports = cold;
    const answers = await readPage('halaman yang belum pernah dibuka');
    reports = kept;
    await cold.closeAll();
    // Urutan penjumlahan pada beberapa prosesor dapat menggeser angka terakhir sebuah pecahan.
    const same = (a: unknown, b: unknown): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b);
    expect(Object.keys(answers)).toEqual(Object.keys(warm));
    for (const [k, rows] of Object.entries(answers)) expect(rows.length === warm[k]!.length && rows.every((r, i) => r.every((v, j) => same(v, warm[k]![i]![j]))), k).toBe(true);
    expect(timings.find((x) => x.langkah.startsWith('halaman yang sudah'))!.detik).toBeLessThan(1);
    const direct = (await reports.ask('besar', '*', 'SELECT sum(nilai), count(DISTINCT pelanggan) FROM penjualan')).result.rows[0]!;
    expect(answers['total/main']![0]![0]).toBeCloseTo(direct[0] as number, 2);
    expect(answers['pelanggan_berbeda/main']![0]![0]).toBe(direct[1]);
  }, 600_000);
});
