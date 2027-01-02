import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MeasureError } from '../engine/measure/errors';
import { quoteIdent } from '../engine/sql';
import { translate, type MessageKey, type Params } from '../i18n';
import { modelSnapshot, useModelStore } from '../model/store';
import type { ModelSnapshot } from '../model/types';
import { findVisual, useReportStore } from '../report/store';
import { parseReportText, type ReportFile } from '../report/serialize';
import type { Page } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from '../test/loadReport';
import { VISUALS } from '../visuals/registry';
import { runAgentTurn, type AgentDeps, type AgentEvent, type Conversation } from './agent';
import { buildModelContext } from './context';
import { CONTRACT_VERSION, LIMITS, MAX_STEPS, requestProblem, type AgentRequest, type AgentResponse, type AgentToolCall, type AgentTurn } from './contract';
import { collectSamples } from './data';
import { PALETTE_IDS } from '../visuals/theme';
import { AGENT_PALETTES, AGENT_TOOLS, AGENT_VISUALS, AGENT_WELLS, agentTools } from './toolSchemas';
import { approvalNeeded, reportText, rowLayouts, runTool, type ToolContext } from './tools';
import { schemaProblem } from './validate';

/**
 * Sub-fase 3E: alat agen dan loop agen tanpa jaringan. Alat berjalan sungguhan atas laporan contoh NusaMart
 * di DuckDB Node; server diganti transport tiruan yang mengembalikan langkah model tertentu. Set evaluasi
 * datasets/sintetis/tanya-jawab-nusamart menjadi jawaban acuan.
 */

const ROOT = join(__dirname, '..', '..');

let db: TestDb;
let report: ReportFile;
let model: ModelSnapshot;
let questions: Array<{ id: string; question: string; expression: string; answer: number }>;

beforeAll(async () => {
  db = await createTestDb();
  report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
  model = { ...report.model, tables: await loadReportIntoDb(db, report) };
  db.db.registerFileText('pertanyaan.csv', readFileSync(join(ROOT, 'datasets/sintetis/tanya-jawab-nusamart/pertanyaan.csv'), 'utf8'));
  questions = db
    .run(`SELECT id, pertanyaan, ekspresi_measure, jawaban FROM read_csv('pertanyaan.csv', header = true, all_varchar = true) ORDER BY id`)
    .rows.map(([id, question, expression, answer]) => ({ id: String(id), question: String(question), expression: String(expression), answer: Number(answer) }));
});

beforeEach(() => {
  useModelStore.getState().replaceAll(structuredClone(model));
  useReportStore.getState().replaceAll(structuredClone(report.report));
});

let counter = 0;
const t = (key: MessageKey, params?: Params) => translate('id', key, params);

function context(aggregates = true, created = new Set<string>()): ToolContext {
  return {
    permissions: { aggregates },
    query: async (sql) => db.run(sql),
    newId: (prefix) => `${prefix}_${++counter}`,
    created,
    t,
    describeError: (e) => (e instanceof MeasureError ? e.code : String(e)),
  };
}

const call = (name: string, input: unknown, id = `call_${++counter}`): AgentToolCall => ({ id, name, input });
const run = (name: string, input: unknown, ctx = context()) => runTool(call(name, input), ctx, LIMITS.toolResult);
const near = (a: unknown, b: number) => Math.abs(Number(a) - b) <= 1e-9 * Math.max(1, Math.abs(b));
const page = (id: string) => useReportStore.getState().pages.find((p) => p.id === id)!;
const measureNamed = (name: string) => modelSnapshot().measures.find((m) => m.name === name);

const NO_FIELDS = { type: 'keep', title: '', replace_fields: false, fields: [], legend: 'keep', data_labels: 'keep', sort: 'keep', stacking: 'keep', forecast: 'keep', anomaly: 'keep' };
const FILTER = { target_id: '', date_part: 'none', values: [], min: '', max: '', n: 0, by_measure: '' };
const measureInput = (name: string, expression: string, format = 'auto') => ({ name, expression, table: 'Penjualan', format, description: '' });
const field = (well: string, f: string, date_part = 'none') => ({ well, field: f, date_part });

describe('ringkasan model yang dikirim', () => {
  it('memuat tabel, kolom, relasi, dan measure; tanpa baris data; deterministik', () => {
    const text = buildModelContext(model);
    expect(text).toBe(buildModelContext(model));
    expect(text).toMatch(/^# Tables\nPenjualan: 6211 rows\n {2}id_transaksi: text, hidden\n {2}tanggal: date\n/);
    expect(text).toContain('Kalender: 731 rows, date table on tanggal');
    expect(text).toContain('Penjualan[tanggal_lunas] -> Kalender[tanggal] (inactive)');
    expect(text).toContain('[Total Penjualan] = SUM(Penjualan[nilai_penjualan])\n  (format: currency IDR; table: Penjualan)');
    expect(text).toContain("[Penjualan (Ringkasan)] = SUM('Ringkasan Produk'[total_penjualan])");
    expect(text).toContain('[Bulan di Atas Rata-rata] = VAR Rata = [Rata-rata Bulanan]\n    RETURN COUNTROWS(');
    expect(text).not.toContain('# Sample values');
    const [idTransaksi] = db.run(`SELECT id_transaksi FROM ${quoteIdent(model.tables[0]!.sqlName)} LIMIT 1`).rows[0]!;
    expect(text).not.toContain(String(idTransaksi));
    expect(text).not.toContain('NusaMart Kemang');
    expect(text).not.toContain('Kopi');
  });

  it('contoh nilai hanya untuk kolom teks berkardinalitas rendah, atas izin pengguna', async () => {
    const samples = await collectSamples(model, async (sql) => db.run(sql));
    expect(samples['Produk[kategori]']).toEqual(expect.arrayContaining(['Elektronik', 'Makanan & Minuman']));
    expect(samples['Toko[pulau]']).toContain('Jawa');
    expect(samples['Penjualan[id_transaksi]']).toBeUndefined();
    expect(Object.values(samples).every((v) => v.length <= 20)).toBe(true);
    expect(buildModelContext(model, samples)).toMatch(/# Sample values\n[\s\S]*Produk\[kategori\]: "[^"]+"/);
  });
});

describe('tanya-jawab NusaMart lewat alat agen', () => {
  it('13 pertanyaan: create_measure dengan ekspresi acuan menghasilkan nilai total yang sama dengan jawaban di CSV', async () => {
    expect(questions).toHaveLength(13);
    for (const q of questions) {
      const out = await run('create_measure', measureInput(`Jawaban ${q.id}`, q.expression));
      expect(out.ok, `${q.id}: ${out.content}`).toBe(true);
      expect(near(out.preview!.value, q.answer), `${q.id}: ${String(out.preview!.value)} ≠ ${q.answer}`).toBe(true);
      expect(out.content).toContain(`Nilai total tanpa filter laporan: ${String(out.preview!.value)}.`);
      expect(measureNamed(`Jawaban ${q.id}`)).toBeDefined();
    }
  });

  it('tanpa izin hasil agregat: nilai tetap dihitung untuk log aksi, tetapi tidak masuk hasil untuk model', async () => {
    const q = questions[1]!;
    const out = await run('create_measure', measureInput('Penjualan 2024', q.expression, 'currency'), context(false));
    expect(out.ok).toBe(true);
    expect(near(out.preview!.value, q.answer)).toBe(true);
    expect(out.preview!.format).toEqual({ kind: 'currency', currency: 'IDR', compact: true });
    expect(out.content).toContain(t('agent.result.valueHidden'));
    expect(out.content).not.toContain(String(Math.round(q.answer)));
    expect(out.summary).toBe('Measure baru: Penjualan 2024');
  });

  it('query menghitung measure per kelompok hanya atas izin', async () => {
    const input = { measures: ['[Total Penjualan]', 'CALCULATE([Jumlah Transaksi], Toko[pulau] = "Jawa")'], group_by: [{ column: 'Kalender[tahun]', date_part: 'none' }], sort: 'group_asc', limit: 10 };
    const denied = await run('query', input, context(false));
    expect(denied).toMatchObject({ ok: false, content: t('agent.problem.notPermitted'), summary: 'Tidak berhasil: menghitung hasil agregat' });
    const out = await run('query', input);
    expect(out.ok).toBe(true);
    expect(out.table!.columns).toEqual(['Kalender[tahun]', '[Total Penjualan]', 'CALCULATE([Jumlah Transaksi], Toko[pulau] = "Jawa")']);
    expect(out.table!.rows.map((r) => Number(r[0]))).toEqual([2023, 2024]);
    expect(near(out.table!.rows[1]![1], questions[1]!.answer)).toBe(true);
    expect(out.content.split('\n')[0]).toBe('Hasil atas seluruh data tanpa filter laporan, 2 baris:');
    // Batas argumen di luar skema.
    const many = await run('query', { ...input, measures: ['[Total Penjualan]', '[Target]', '[Unit Terjual]', '[Total Diskon]', '[Toko Aktif]'] });
    expect(many.content).toBe('Terlalu banyak measures: paling banyak 4.');
  });
});

describe('measure', () => {
  it('literal di kolom yang salah ditolak dengan ejaan dan kolom yang memuatnya; tidak ada yang dibuat', async () => {
    const wrong = await run('create_measure', measureInput('Unit Kopi', 'CALCULATE([Unit Terjual], Produk[kategori] = "kopi")', 'number'));
    expect(wrong.ok).toBe(false);
    expect(wrong.content).toBe('Nilai "kopi" tidak ada di Produk[kategori]. Nilai itu ada di Produk[subkategori] dengan ejaan "Kopi".');
    expect(measureNamed('Unit Kopi')).toBeUndefined();
    const fixed = await run('create_measure', measureInput('Unit Kopi', 'CALCULATE([Unit Terjual], Produk[subkategori] = "Kopi")', 'number'));
    expect(fixed.ok).toBe(true);
    expect(Number(fixed.preview!.value)).toBe(3392);
  });

  it('nama yang sudah dipakai, ekspresi kosong, dan galat kompilasi ditolak', async () => {
    expect((await run('create_measure', measureInput('total penjualan', '1'))).content).toBe('Nama measure "total penjualan" sudah dipakai di model.');
    expect((await run('create_measure', measureInput('Baru', '  '))).content).toBe('Ekspresi kosong.');
    expect((await run('create_measure', measureInput('Baru', 'SUM(Penjualan[tidak_ada])'))).content).toBe('Measure "Baru": unknownColumn');
    expect(measureNamed('Baru')).toBeUndefined();
  });

  it('check_measure memeriksa tanpa menyimpan', async () => {
    const valid = await run('check_measure', { expression: 'CALCULATE([Total Penjualan], Toko[pulau] = "Jawa")', table: 'Penjualan' });
    expect(valid.ok).toBe(true);
    expect(valid.content).toMatch(/^Ekspresi valid\. Tipe hasil: \w+\.\nNilai total tanpa filter laporan: \d+/);
    const hidden = await run('check_measure', { expression: '[Total Penjualan]', table: '' }, context(false));
    expect(hidden.content).not.toContain('Nilai total');
    const warned = await run('check_measure', { expression: 'CALCULATE([Total Penjualan], Toko[pulau] = "jawa")', table: 'Penjualan' });
    expect(warned).toMatchObject({ ok: false, content: 'Ekspresi valid. Tipe hasil: number.\nNilai "jawa" tidak ada di Toko[pulau]; ejaannya di data: "Jawa".' });
    expect((await run('check_measure', { expression: 'SUM(', table: '' })).content).toMatch(/^Ekspresi tidak dapat dikompilasi: /);
    expect(modelSnapshot().measures).toHaveLength(model.measures.length);
  });

  it('find_values hanya menjawab nilai yang ditanyakan', async () => {
    const out = await run('find_values', { column: 'produk[KATEGORI]', values: ['Elektronik', 'elektronik', 'kopi', 'Atlantis'] });
    expect(out.content.split('\n')).toEqual([
      '"Elektronik" ada di Produk[kategori].',
      'Nilai "elektronik" tidak ada di Produk[kategori]; ejaannya di data: "Elektronik".',
      'Nilai "kopi" tidak ada di Produk[kategori]. Nilai itu ada di Produk[subkategori] dengan ejaan "Kopi".',
      'Nilai "Atlantis" tidak ditemukan di Produk[kategori] maupun di kolom teks lain.',
    ]);
    expect(out.content).not.toContain('Makanan');
    expect((await run('find_values', { column: 'Kalender[tahun]', values: ['2024'] })).content).toBe('Kalender[tahun] bukan kolom teks.');
    expect((await run('find_values', { column: 'Toko[tidak_ada]', values: ['x'] })).content).toBe('Kolom Toko[tidak_ada] tidak ada di model.');
  });

  it('update dan delete: measure yang dirujuk measure lain tidak dapat diganti nama atau dihapus', async () => {
    const keep = { new_name: '', expression: '', format: 'keep', description: '' };
    const rename = await run('update_measure', { ...keep, name: 'Total Penjualan', new_name: 'Penjualan Bersih' });
    expect(rename.content).toMatch(/^Measure "Total Penjualan" dirujuk oleh Rata-rata per Transaksi, .+, sehingga namanya tidak dapat diganti\.$/);
    expect((await run('delete_measure', { name: '[Total Penjualan]' })).content).toMatch(/sehingga tidak dapat dihapus\.$/);
    expect((await run('update_measure', { ...keep, name: 'Total Penjualan' })).content).toBe('Tidak ada perubahan yang diminta.');

    await run('create_measure', measureInput('Penjualan Jawa', 'CALCULATE([Total Penjualan], Toko[pulau] = "Jawa")', 'currency'));
    const changed = await run('update_measure', { ...keep, name: 'penjualan jawa', new_name: 'Penjualan Sumatera', expression: 'CALCULATE([Total Penjualan], Toko[pulau] = "Sumatera")' });
    expect(changed.ok).toBe(true);
    const m = measureNamed('Penjualan Sumatera')!;
    expect(m.expression).toContain('"Sumatera"');
    expect(m.format).toEqual({ kind: 'currency', currency: 'IDR', compact: true });
    // Ekspresi baru diperiksa terhadap data juga.
    expect((await run('update_measure', { ...keep, name: 'Penjualan Sumatera', expression: 'CALCULATE([Total Penjualan], Toko[pulau] = "sumatera")' })).content).toContain('ejaannya di data: "Sumatera"');
    // Visual yang memakai measure kehilangan field itu saat measure dihapus.
    const pageId = useReportStore.getState().addPage('Uji');
    await run('add_visual', { page_id: pageId, type: 'card', title: '', fields: [field('values', '[Penjualan Sumatera]')], width: 0, height: 0 });
    const deleted = await run('delete_measure', { name: 'Penjualan Sumatera' });
    expect(deleted.ok).toBe(true);
    expect(measureNamed('Penjualan Sumatera')).toBeUndefined();
    expect(page(pageId).visuals[0]!.fields.values ?? []).toEqual([]);
  });
});

describe('halaman, visual, dan tata letak', () => {
  it('add_page dan add_visual: sumur per jenis visual, bagian tanggal, dan halaman aktif', async () => {
    const created = new Set<string>();
    const ctx = context(true, created);
    const added = await run('add_page', { name: 'Ringkasan Agen' }, ctx);
    const pageId = /id (\S+) /.exec(added.content)![1]!;
    expect(added.content).toBe(`Halaman "Ringkasan Agen" dibuat dengan id ${pageId} dan menjadi halaman aktif.`);
    useReportStore.getState().setActivePage('pg_ringkasan');
    const card = await run('add_visual', { page_id: pageId, type: 'card', title: 'Total', fields: [field('values', 'Total Penjualan')], width: 6, height: 0 }, ctx);
    expect(card.ok).toBe(true);
    expect(useReportStore.getState().activePageId).toBe(pageId);
    const line = await run(
      'add_visual',
      { page_id: pageId, type: 'line', title: 'Tren bulanan', fields: [field('axis', 'Penjualan[tanggal]', 'month'), field('legend', "'Toko'[pulau]"), field('values', '[Total Penjualan]')], width: 0, height: 0 },
      ctx,
    );
    expect(line.summary).toBe('Visual baru: Garis "Tren bulanan"');
    const visuals = page(pageId).visuals;
    expect(visuals.map((v) => v.type)).toEqual(['card', 'line']);
    expect(visuals[0]!.layout.w).toBe(6);
    expect(visuals[1]!.fields).toEqual({
      axis: [{ kind: 'column', tableId: 'penjualan', column: 'tanggal', datePart: 'month' }],
      legend: [{ kind: 'column', tableId: 'toko', column: 'pulau' }],
      values: [{ kind: 'measure', measureId: 'm_total' }],
    });
    expect(visuals.every((v) => created.has(v.id))).toBe(true);
    expect(line.content).toMatch(new RegExp(`^Visual line dibuat dengan id ${visuals[1]!.id} di x=\\d+ y=\\d+ w=\\d+ h=\\d+\\.$`));
  });

  it('field yang tidak cocok dengan sumur ditolak seluruhnya, tanpa visual baru', async () => {
    const before = page('pg_produk').visuals.length;
    const bad = await run('add_visual', {
      page_id: 'pg_produk',
      type: 'bar',
      title: '',
      fields: [field('target', '[Total Penjualan]'), field('axis', '[Total Penjualan]'), field('axis', 'Toko[kota]', 'year'), field('values', 'Toko[kota]'), field('axis', 'Toko[tidak_ada]')],
      width: 0,
      height: 0,
    });
    expect(bad.content.split('\n')).toEqual([
      'Sumur "target" tidak ada pada visual bar. Sumur yang tersedia: axis, legend, values, tooltips.',
      'Sumur axis membutuhkan kolom, sedangkan [Total Penjualan] adalah measure.',
      'Bagian tanggal "year" hanya untuk kolom tanggal, sedangkan Toko[kota] bukan kolom tanggal.',
      'Sumur values membutuhkan measure, sedangkan Toko[kota] adalah kolom. Buat measure lebih dulu.',
      'Toko[tidak_ada] bukan kolom maupun measure di model. Tulis kolom sebagai Tabel[kolom] dan measure sebagai [Nama].',
      'Visual bar membutuhkan isian sumur axis.',
      'Visual bar membutuhkan isian sumur values.',
    ]);
    const tooMany = await run('add_visual', { page_id: 'pg_produk', type: 'card', title: '', fields: [field('values', '[Target]'), field('values', '[Total Penjualan]')], width: 0, height: 0 });
    expect(tooMany.content).toBe('Sumur values pada visual card menampung paling banyak 1 field.');
    expect((await run('add_visual', { page_id: 'tidak_ada', type: 'card', title: '', fields: [], width: 0, height: 0 })).content).toMatch(/^Page "tidak_ada" does not exist/);
    expect(page('pg_produk').visuals).toHaveLength(before);
  });

  it('update_visual: judul, opsi yang berlaku, dan penggantian field', async () => {
    const col = await run('update_visual', { ...NO_FIELDS, visual_id: 'col_tren', title: 'Tren Penjualan', data_labels: 'on', sort: 'valueDesc', stacking: 'stacked' });
    expect(col.ok).toBe(true);
    const v = findVisual(useReportStore.getState().pages, 'col_tren')!.visual;
    expect(v.title).toBe('Tren Penjualan');
    expect(v.options).toMatchObject({ dataLabels: true, sort: 'valueDesc', stacking: 'stacked' });
    const card = await run('update_visual', { ...NO_FIELDS, visual_id: 'c_total', legend: 'on', forecast: 'on' });
    expect(card.content.split('\n')).toEqual(['Opsi legend tidak berlaku untuk visual card.', 'Opsi forecast tidak berlaku untuk visual card.']);
    expect((await run('update_visual', { ...NO_FIELDS, visual_id: 'c_total' })).content).toBe('Tidak ada perubahan yang diminta.');
    const replaced = await run('update_visual', { ...NO_FIELDS, visual_id: 'c_total', replace_fields: true, fields: [field('values', '[Target]')] });
    expect(replaced.ok).toBe(true);
    expect(findVisual(useReportStore.getState().pages, 'c_total')!.visual.fields).toEqual({ values: [{ kind: 'measure', measureId: 'm_target' }] });
  });

  it('arrange_page membagi 24 kolom per baris; visual yang tidak disebut pindah ke bawah', async () => {
    const before = page('pg_produk');
    const [a, b, c, d] = before.visuals.map((v) => v.id);
    const out = await run('arrange_page', { page_id: 'pg_produk', rows: [{ visual_ids: [a, b, c], height: 8 }, { visual_ids: [d], height: 0 }] });
    expect(out.content).toBe('Halaman ditata dalam 2 baris.');
    const layout = Object.fromEntries(page('pg_produk').visuals.map((v) => [v.id, v.layout]));
    expect(layout[a!]).toEqual({ x: 0, y: 0, w: 8, h: 8 });
    expect(layout[b!]).toEqual({ x: 8, y: 0, w: 8, h: 8 });
    expect(layout[c!]).toEqual({ x: 16, y: 0, w: 8, h: 8 });
    expect(layout[d!]).toMatchObject({ x: 0, y: 8, w: 24 });
    const bad = await run('arrange_page', { page_id: 'pg_produk', rows: [{ visual_ids: [a, a], height: 0 }] });
    expect(bad.content).toBe(`Visual ${a} disebut lebih dari sekali.`);
    expect((await run('arrange_page', { page_id: 'pg_produk', rows: [{ visual_ids: ['c_total'], height: 0 }] })).content).toBe('Visual c_total tidak ada di halaman "Produk".');
  });

  it('rowLayouts: sisa pembagian ke visual paling kiri, tinggi bawaan tertinggi', () => {
    const p: Page = {
      id: 'p',
      name: 'P',
      visuals: ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'].map((id, i) => ({ id, type: i === 0 ? 'line' : 'card', layout: { x: 0, y: 0, w: 10, h: 3 }, fields: {}, options: {} })),
    };
    const layouts = rowLayouts(p, [{ visual_ids: ['v1', 'v2', 'v3', 'v4', 'v5'], height: 0 }]);
    expect(layouts.slice(0, 5).map((l) => [l.x, l.w])).toEqual([[0, 5], [5, 5], [10, 5], [15, 5], [20, 4]]);
    expect(layouts[0]!.h).toBe(VISUALS.line.defaultSize.h);
    expect(layouts[5]).toEqual({ i: 'v6', x: 0, y: VISUALS.line.defaultSize.h, w: 10, h: 3 });
  });

  it('get_report berisi struktur dengan id, tanpa nilai data', async () => {
    const out = await run('get_report', {});
    expect(out.content.split('\n')[0]).toBe('Grid: 24 columns. Active page: "Ringkasan" (id pg_ringkasan).');
    expect(out.content).toContain('## Page "Ringkasan" (id pg_ringkasan) active');
    expect(out.content).toContain('- c_total card at x=4 y=0 w=5 h=4\n    values: [Total Penjualan]');
    expect(out.content).toContain('page filter pf_tahun: ');
    expect(out.content).toContain('report filter rf_pulau: Toko[pulau] ');
    expect(out.content).not.toContain('NusaMart Kemang');
    expect(out.summary).toMatch(/^Membaca struktur laporan \(12 halaman, \d+ visual\)$/);
    expect(reportText()).toBe(out.content);
  });
});

describe('filter', () => {
  it('include, range tanggal, bagian tanggal, dan top N; ejaan teks diperiksa', async () => {
    const report = await run('add_filter', { ...FILTER, scope: 'report', column: 'Toko[pulau]', kind: 'exclude', values: ['Sumatera'] });
    expect(report.ok).toBe(true);
    const cards = useReportStore.getState().filters;
    expect(cards.map((c) => c.id)).toEqual(['rf_pulau', expect.stringMatching(/^flt_/)]);
    expect(cards[1]!.filter).toEqual({ kind: 'basic', mode: 'exclude', values: ['Sumatera'] });
    expect(report.summary).toBe('Filter pada Toko[pulau] (tingkat laporan)');

    const wrong = await run('add_filter', { ...FILTER, scope: 'report', column: 'Toko[pulau]', kind: 'include', values: ['jawa', 'Kopi', 'Atlantis'] });
    expect(wrong.content.split('\n')).toEqual([
      'Nilai "jawa" tidak ada di Toko[pulau]; ejaannya di data: "Jawa".',
      'Nilai "Kopi" tidak ada di Toko[pulau]. Nilai itu ada di Produk[subkategori] dengan ejaan "Kopi".',
      'Nilai "Atlantis" tidak ditemukan di Toko[pulau] maupun di kolom teks lain.',
    ]);

    const range = await run('add_filter', { ...FILTER, scope: 'page', target_id: 'pg_produk', column: 'Penjualan[tanggal]', kind: 'range', min: '2024-01-01' });
    expect(range.ok).toBe(true);
    expect(page('pg_produk').filters!.at(-1)!.filter).toEqual({ kind: 'range', min: '2024-01-01', max: null });
    const year = await run('add_filter', { ...FILTER, scope: 'page', target_id: 'pg_produk', column: 'Penjualan[tanggal]', date_part: 'year', kind: 'include', values: ['2024'] });
    expect(year.ok).toBe(true);
    expect(page('pg_produk').filters!.at(-1)).toMatchObject({ field: { tableId: 'penjualan', column: 'tanggal', datePart: 'year' }, filter: { kind: 'basic', mode: 'include', values: [2024] } });
    expect((await run('add_filter', { ...FILTER, scope: 'page', target_id: 'pg_produk', column: 'Kalender[tahun]', kind: 'include', values: ['dua ribu'] })).content).toBe('"dua ribu" bukan angka.');
    expect((await run('add_filter', { ...FILTER, scope: 'page', target_id: 'pg_produk', column: 'Penjualan[tanggal]', kind: 'range', min: '24/01/2024' })).content).toBe('"24/01/2024" bukan tanggal berformat YYYY-MM-DD.');

    const topPage = await run('add_filter', { ...FILTER, scope: 'page', target_id: 'pg_produk', column: 'Produk[kategori]', kind: 'top', n: 3, by_measure: '[Total Penjualan]' });
    expect(topPage.content).toBe('Jenis filter "top" tidak tersedia untuk Produk[kategori] pada tingkat ini.');
    const top = await run('add_filter', { ...FILTER, scope: 'visual', target_id: 'bar_kat', column: 'Produk[kategori]', kind: 'top', n: 3, by_measure: '[Total Penjualan]' });
    expect(top.ok).toBe(true);
    expect(findVisual(useReportStore.getState().pages, 'bar_kat')!.visual.filters!.at(-1)!.filter).toEqual({ kind: 'topN', direction: 'top', n: 3, by: { kind: 'measure', measureId: 'm_total' } });
  });

  it('remove_filter: filter buatan agen tanpa persetujuan, filter lama dengan persetujuan', async () => {
    const created = new Set<string>();
    const ctx = context(true, created);
    const added = await run('add_filter', { ...FILTER, scope: 'report', column: 'Toko[pulau]', kind: 'include', values: ['Jawa'] }, ctx);
    const id = /id (\S+)\./.exec(added.content)![1]!;
    expect(approvalNeeded(call('remove_filter', { filter_id: id }), ctx)).toBeNull();
    expect(approvalNeeded(call('remove_filter', { filter_id: 'rf_pulau' }), ctx)).toBe('Asisten ingin menghapus filter pada Toko[pulau] yang sudah ada sebelum percakapan ini.');
    expect(approvalNeeded(call('remove_filter', { filter_id: 'pf_tahun' }), ctx)).toMatch(/^Asisten ingin menghapus filter pada /);
    const removed = await run('remove_filter', { filter_id: id }, ctx);
    expect(removed.content).toBe(`Filter ${id} dihapus.`);
    expect(useReportStore.getState().filters.map((c) => c.id)).toEqual(['rf_pulau']);
  });
});

describe('persetujuan dan pemeriksaan argumen', () => {
  it('mengubah atau menghapus yang sudah ada sebelum percakapan membutuhkan persetujuan', async () => {
    const created = new Set<string>();
    const ctx = context(true, created);
    expect(approvalNeeded(call('update_measure', { name: 'Total Penjualan' }), ctx)).toBe(
      'Asisten ingin mengubah measure "Total Penjualan" yang sudah ada sebelum percakapan ini. Semua visual yang memakainya ikut berubah.',
    );
    expect(approvalNeeded(call('delete_measure', { name: '[target]' }), ctx)).toMatch(/^Asisten ingin menghapus measure "Target"/);
    expect(approvalNeeded(call('delete_visual', { visual_id: 'c_total' }), ctx)).toMatch(/^Asisten ingin menghapus visual ".+" di halaman "Ringkasan"\.$/);
    await run('create_measure', measureInput('Baru', '[Total Penjualan] * 2'), ctx);
    expect(approvalNeeded(call('update_measure', { name: 'Baru' }), ctx)).toBeNull();
    expect(approvalNeeded(call('delete_measure', { name: 'Baru' }), ctx)).toBeNull();
    // Yang tidak ada atau tidak mengubah apa pun tidak perlu persetujuan (alat sendiri yang melaporkan galatnya).
    expect(approvalNeeded(call('delete_visual', { visual_id: 'tidak_ada' }), ctx)).toBeNull();
    expect(approvalNeeded(call('get_report', {}), ctx)).toBeNull();
  });

  it('runTool: alat tak dikenal, JSON rusak, skema, dan pemotongan hasil', async () => {
    const ctx = context();
    expect(await runTool(call('hapus_semua', {}), ctx, 1000)).toMatchObject({ ok: false, content: 'Unknown tool "hapus_semua".', summary: 'Tidak berhasil: hapus_semua' });
    expect((await runTool(call('add_page', null), ctx, 1000)).content).toMatch(/not valid JSON/);
    expect((await runTool(call('add_page', {}), ctx, 1000)).content).toBe('Invalid arguments: input.name is required.');
    expect((await runTool(call('add_page', { name: 'X', extra: 1 }), ctx, 1000)).content).toBe('Invalid arguments: input.extra is not a known property.');
    expect((await runTool(call('add_visual', { page_id: 'p', type: 'timeline', title: '', fields: [], width: 0, height: 0 }), ctx, 1000)).content).toMatch(/^Invalid arguments: input\.type must be one of card, kpi/);
    const long = await runTool(call('get_report', {}), ctx, 500);
    expect(long.content.length).toBeLessThanOrEqual(500);
    expect(long.content).toMatch(/… \(truncated, \d+ characters omitted\)$/);
  });

  it('schemaProblem memeriksa subset skema yang dipakai', () => {
    const schema = AGENT_TOOLS.find((d) => d.name === 'arrange_page')!.input_schema;
    expect(schemaProblem(schema, { page_id: 'p', rows: [{ visual_ids: ['a'], height: 0 }] })).toBeNull();
    expect(schemaProblem(schema, { page_id: 'p', rows: [{ visual_ids: ['a'], height: 1.5 }] })).toBe('input.rows[0].height must be an integer');
    expect(schemaProblem(schema, { page_id: 'p', rows: [{ visual_ids: 'a', height: 0 }] })).toBe('input.rows[0].visual_ids must be an array');
    expect(schemaProblem(schema, { page_id: 1, rows: [] })).toBe('input.page_id must be a string');
    expect(schemaProblem(schema, [])).toBe('input must be an object');
    const upd = AGENT_TOOLS.find((d) => d.name === 'update_visual')!.input_schema;
    expect(schemaProblem(upd, { ...NO_FIELDS, visual_id: 'v', title: '', replace_fields: 'yes' })).toBe('input.replace_fields must be a boolean');
  });

  it('daftar alat: skema strict, jenis visual dan sumur sesuai registry, query hanya atas izin', () => {
    const strict = (s: Record<string, unknown>, path: string): void => {
      if (s.type === 'object') {
        const props = Object.keys(s.properties as object);
        expect(s.additionalProperties, path).toBe(false);
        expect([...(s.required as string[])].sort(), path).toEqual([...props].sort());
        for (const [k, v] of Object.entries(s.properties as Record<string, Record<string, unknown>>)) strict(v, `${path}.${k}`);
      } else if (s.type === 'array') strict(s.items as Record<string, unknown>, `${path}[]`);
      expect(JSON.stringify(s), path).not.toMatch(/anyOf|"null"|minimum|maxLength|maxItems/);
    };
    for (const d of AGENT_TOOLS) strict(d.input_schema, d.name);
    expect(AGENT_VISUALS.every((v) => v in VISUALS)).toBe(true);
    const wells = new Set(AGENT_VISUALS.flatMap((v) => VISUALS[v].wells.map((w) => w.id)));
    expect([...wells].sort()).toEqual([...AGENT_WELLS].sort());
    expect([...AGENT_PALETTES]).toEqual(PALETTE_IDS);
    expect(agentTools({ aggregates: false }).map((d) => d.name)).not.toContain('query');
    expect(agentTools({ aggregates: true }).map((d) => d.name)).toContain('query');
  });

  it('requestProblem memeriksa urutan dan bentuk percakapan', () => {
    const base: AgentRequest = { version: CONTRACT_VERSION, permissions: { aggregates: false }, context: '# Tables', messages: [{ role: 'user', content: [{ type: 'text', text: 'Halo' }] }] };
    expect(requestProblem(base)).toBeNull();
    const result = { type: 'tool_result' as const, tool_call_id: 'c1', content: 'ok', is_error: false };
    const conv = (messages: unknown[]) => requestProblem({ ...base, messages });
    expect(conv([base.messages[0], { role: 'assistant', raw: [{ type: 'text', text: 'x' }] }, { role: 'user', content: [result] }])).toBeNull();
    expect(conv([base.messages[0], { role: 'assistant', raw: [] }])).toBe('the last message must come from the user');
    expect(conv([{ role: 'assistant', raw: {} }, base.messages[0]])).toBe('the first message must come from the user');
    expect(conv([{ role: 'user', content: [{ type: 'text', text: 'x' }, result] }])).toBe('messages[0] has a tool result after text');
    expect(conv([{ role: 'user', content: [{ ...result, is_error: 'no' }] }])).toBe('messages[0] has a malformed tool result');
    expect(conv([{ role: 'user', content: [{ ...result, content: 'x'.repeat(LIMITS.toolResult + 1) }] }])).toBe(`messages[0] tool result exceeds ${LIMITS.toolResult} characters`);
    expect(conv([base.messages[0], { role: 'assistant', raw: 'teks' }, base.messages[0]])).toBe('messages[1].raw must be an object or array');
    expect(requestProblem({ ...base, permissions: {} })).toBe('permissions.aggregates must be a boolean');
    expect(requestProblem({ ...base, version: 2 })).toBe(`version must be ${CONTRACT_VERSION}`);
    expect(requestProblem({ ...base, provider: 'gpt' })).toMatch(/^provider must be one of/);
  });
});

// -----------------------------------------------------------------------------
// Loop agen dengan transport tiruan

const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 4000, cacheWriteTokens: 0 };

function turn(toolCalls: AgentToolCall[], text = ''): AgentTurn {
  const raw = [...(text ? [{ type: 'text', text }] : []), ...toolCalls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input }))];
  return { text, updates: [], toolCalls, raw, stop: toolCalls.length ? 'tool_use' : 'end' };
}

const okTurn = (tt: AgentTurn): AgentResponse => ({ ok: true, provider: 'anthropic', model: 'contoh-1', usage, turn: tt });

/** Hasil alat terakhir di permintaan (untuk skrip yang membaca id dari langkah sebelumnya). */
function lastResults(req: AgentRequest): string[] {
  const last = req.messages[req.messages.length - 1]!;
  return last.role === 'user' ? last.content.flatMap((p) => (p.type === 'tool_result' ? [p.content] : [])) : [];
}

interface Harness {
  conversation: Conversation;
  sent: AgentRequest[];
  events: AgentEvent[];
  deps: AgentDeps;
}

function harness(script: Array<(req: AgentRequest) => AgentResponse>, opts: { approve?: boolean | (() => Promise<boolean>); ctx?: ToolContext } = {}): Harness {
  const conversation: Conversation = { provider: 'anthropic', permissions: { aggregates: true }, context: buildModelContext(model), messages: [] };
  const sent: AgentRequest[] = [];
  const events: AgentEvent[] = [];
  const ctx = opts.ctx ?? context(true);
  const deps: AgentDeps = {
    send: async (req) => {
      const copy = JSON.parse(JSON.stringify(req)) as AgentRequest;
      expect(requestProblem(copy)).toBeNull();
      // Percakapan hanya bertambah di akhir: permintaan sebelumnya adalah awalan permintaan ini.
      const prev = sent[sent.length - 1];
      if (prev) expect(copy.messages.slice(0, prev.messages.length)).toEqual(prev.messages);
      sent.push(copy);
      const next = script.shift();
      if (!next) throw new Error('tidak ada langkah tiruan lagi');
      return next(copy);
    },
    runTool: (c) => runTool(c, ctx, LIMITS.toolResult),
    approvalNeeded: (c) => approvalNeeded(c, ctx),
    approve: async () => (typeof opts.approve === 'function' ? opts.approve() : (opts.approve ?? true)),
    append: () => {},
    onEvent: (e) => events.push(e),
    texts: { declined: 'DITOLAK', cancelled: 'DIHENTIKAN' },
  };
  return { conversation, sent, events, deps };
}

describe('loop agen', () => {
  it('menyusun satu halaman utuh: halaman, measure, visual, tata letak, lalu jawaban', async () => {
    const ids: { page?: string; visuals: string[] } = { visuals: [] };
    const pick = (content: string) => /id (\S+?)[ .]/.exec(content)![1]!;
    const h = harness([
      () => okTurn(turn([call('get_report', {}, 'c1')])),
      () => okTurn(turn([call('add_page', { name: 'Penjualan 2024' }, 'c2'), call('create_measure', measureInput('Penjualan 2024', questions[1]!.expression, 'currency'), 'c3')])),
      (req) => {
        ids.page = pick(lastResults(req)[0]!);
        return okTurn(
          turn([
            call('add_visual', { page_id: ids.page, type: 'card', title: 'Penjualan 2024', fields: [field('values', '[Penjualan 2024]')], width: 0, height: 0 }, 'c4'),
            call('add_visual', { page_id: ids.page, type: 'column', title: 'Per bulan', fields: [field('axis', 'Kalender[bulan]'), field('values', '[Penjualan 2024]')], width: 0, height: 0 }, 'c5'),
            call('add_visual', { page_id: ids.page, type: 'bar', title: 'Per kategori', fields: [field('axis', 'Produk[kategori]'), field('values', '[Penjualan 2024]')], width: 0, height: 0 }, 'c6'),
          ]),
        );
      },
      (req) => {
        ids.visuals = lastResults(req).map(pick);
        return okTurn(turn([call('arrange_page', { page_id: ids.page, rows: [{ visual_ids: [ids.visuals[0]], height: 5 }, { visual_ids: ids.visuals.slice(1), height: 10 }] }, 'c7')]));
      },
      () => okTurn(turn([], 'Halaman Penjualan 2024 sudah dibuat.')),
    ]);
    const result = await runAgentTurn(h.conversation, 'Buat halaman penjualan 2024', h.deps, new AbortController().signal);
    expect(result).toEqual({ kind: 'done' });
    expect(h.sent).toHaveLength(5);
    expect(h.sent[0]!.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Buat halaman penjualan 2024' }] }]);
    // Setiap pemanggilan alat mendapat hasil dengan id yang sama, dalam urutan pemanggilan.
    const resultIds = h.sent.flatMap((r) => r.messages.slice(-1).flatMap((m) => (m.role === 'user' ? m.content.flatMap((p) => (p.type === 'tool_result' ? [p.tool_call_id] : [])) : [])));
    expect(resultIds).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']);
    expect(h.conversation.messages).toHaveLength(10);
    expect(h.events.filter((e) => e.kind === 'action').map((e) => (e.kind === 'action' ? e.outcome.ok : null))).toEqual([true, true, true, true, true, true, true]);
    const built = page(ids.page!);
    expect(built.name).toBe('Penjualan 2024');
    expect(built.visuals.map((v) => [v.type, v.layout.x, v.layout.y, v.layout.w, v.layout.h])).toEqual([
      ['card', 0, 0, 24, 5],
      ['column', 0, 5, 12, 10],
      ['bar', 12, 5, 12, 10],
    ]);
    expect(useReportStore.getState().activePageId).toBe(ids.page);
  });

  it('galat alat dikembalikan ke model, lalu model memperbaikinya pada langkah berikutnya', async () => {
    const h = harness([
      () => okTurn(turn([call('create_measure', measureInput('Unit Kopi', 'CALCULATE([Unit Terjual], Produk[kategori] = "kopi")', 'number'), 'a')])),
      (req) => {
        const last = req.messages[req.messages.length - 1]!;
        expect(last).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_call_id: 'a', is_error: true, content: expect.stringContaining('Produk[subkategori] dengan ejaan "Kopi"') }] });
        return okTurn(turn([call('create_measure', measureInput('Unit Kopi', 'CALCULATE([Unit Terjual], Produk[subkategori] = "Kopi")', 'number'), 'b')]));
      },
      () => okTurn(turn([], 'Sudah.')),
    ]);
    expect(await runAgentTurn(h.conversation, 'Berapa unit kopi?', h.deps, new AbortController().signal)).toEqual({ kind: 'done' });
    const actions = h.events.flatMap((e) => (e.kind === 'action' ? [e] : []));
    expect(actions.map((e) => [e.call.id, e.outcome.ok])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    expect(Number(actions[1]!.outcome.preview!.value)).toBe(3392);
    expect(measureNamed('Unit Kopi')).toBeDefined();
  });

  it('penolakan pengguna: alat tidak dijalankan dan model menerima teks penolakan', async () => {
    const h = harness([() => okTurn(turn([call('delete_visual', { visual_id: 'c_total' }, 'd1')])), () => okTurn(turn([], 'Baik, tidak dihapus.'))], { approve: false });
    expect(await runAgentTurn(h.conversation, 'Hapus kartu total', h.deps, new AbortController().signal)).toEqual({ kind: 'done' });
    expect(findVisual(useReportStore.getState().pages, 'c_total')).not.toBeNull();
    expect(h.sent[1]!.messages.at(-1)).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_call_id: 'd1', content: 'DITOLAK', is_error: true }] });
    expect(h.events.some((e) => e.kind === 'declined')).toBe(true);
  });

  it('menghentikan giliran saat menunggu persetujuan: semua pemanggilan tetap mendapat hasil', async () => {
    const controller = new AbortController();
    const h = harness(
      [() => okTurn(turn([call('delete_visual', { visual_id: 'c_total' }, 'e1'), call('add_page', { name: 'X' }, 'e2')]))],
      {
        approve: async () => {
          controller.abort();
          return false;
        },
      },
    );
    expect(await runAgentTurn(h.conversation, 'Hapus', h.deps, controller.signal)).toEqual({ kind: 'cancelled' });
    expect(h.conversation.messages.at(-1)).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_call_id: 'e1', content: 'DIHENTIKAN', is_error: true },
        { type: 'tool_result', tool_call_id: 'e2', content: 'DIHENTIKAN', is_error: true },
      ],
    });
    expect(useReportStore.getState().pages.some((p) => p.name === 'X')).toBe(false);
    // Giliran berikutnya tetap sah: pesan pengguna baru setelah hasil alat.
    const next = harness([() => okTurn(turn([], 'Oke.'))]);
    next.conversation.messages = h.conversation.messages;
    expect(await runAgentTurn(next.conversation, 'Lanjut', next.deps, new AbortController().signal)).toEqual({ kind: 'done' });
  });

  it('batas langkah, galat server, galat jaringan, dan percakapan terlalu besar', async () => {
    const loop = harness(Array.from({ length: MAX_STEPS }, (_, i) => () => okTurn(turn([call('get_model', {}, `g${i}`)]))));
    expect(await runAgentTurn(loop.conversation, 'Ulangi', loop.deps, new AbortController().signal)).toEqual({ kind: 'stepLimit' });
    expect(loop.sent).toHaveLength(MAX_STEPS);
    expect(loop.conversation.messages.at(-1)!.role).toBe('user');

    const failed = harness([() => ({ ok: false, code: 'rateLimited' })]);
    expect(await runAgentTurn(failed.conversation, 'x', failed.deps, new AbortController().signal)).toEqual({ kind: 'error', code: 'rateLimited', message: undefined, provider: 'anthropic' });
    const offline = harness([]);
    expect(await runAgentTurn(offline.conversation, 'x', offline.deps, new AbortController().signal)).toMatchObject({ kind: 'error', code: 'network', provider: 'anthropic' });

    const big = harness([]);
    big.conversation.context = 'x'.repeat(LIMITS.body);
    expect(await runAgentTurn(big.conversation, 'x', big.deps, new AbortController().signal)).toEqual({ kind: 'tooLong' });
    expect(big.sent).toHaveLength(0);
  });
});
