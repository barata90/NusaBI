import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { quoteIdent } from '../engine/sql';
import type { ModelSnapshot } from '../model/types';
import { parseReportText } from '../report/serialize';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from '../test/loadReport';
import { checkProposal, type Problem } from './check';
import { buildModelContext } from './context';
import { CONTRACT_VERSION, parseProposal, requestProblem, type AssistantRequest, type AssistantResponse, type Proposal, type ProposalVisual } from './contract';
import { collectSamples, runAssistant, type AssistantDeps } from './run';

/**
 * Sub-fase 3C: alur asisten tanpa jaringan. Server diganti transport tiruan yang mengembalikan usulan
 * tertentu; pemeriksaan, putaran perbaikan, dan pratinjau berjalan sungguhan atas laporan contoh
 * NusaMart di DuckDB. Set evaluasi datasets/sintetis/tanya-jawab-nusamart menjadi jawaban acuan.
 */

const ROOT = join(__dirname, '..', '..');

let db: TestDb;
let model: ModelSnapshot;
let questions: Array<{ id: string; question: string; expression: string; answer: number }>;

beforeAll(async () => {
  db = await createTestDb();
  const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
  model = { ...report.model, tables: await loadReportIntoDb(db, report) };
  db.db.registerFileText('pertanyaan.csv', readFileSync(join(ROOT, 'datasets/sintetis/tanya-jawab-nusamart/pertanyaan.csv'), 'utf8'));
  questions = db
    .run(`SELECT id, pertanyaan, ekspresi_measure, jawaban FROM read_csv('pertanyaan.csv', header = true, all_varchar = true) ORDER BY id`)
    .rows.map(([id, question, expression, answer]) => ({ id: String(id), question: String(question), expression: String(expression), answer: Number(answer) }));
});

let counter = 0;
const describeProblem = (p: Problem) => `${p.code} ${JSON.stringify(p.params)}${p.error ? ` ${p.error.code}` : ''}`;

function deps(responses: AssistantResponse[], sent: AssistantRequest[] = []): AssistantDeps & { describeError(e: unknown): string } {
  return {
    send: async (req) => {
      // Setiap permintaan harus lolos pemeriksaan yang sama dengan server.
      expect(requestProblem(JSON.parse(JSON.stringify(req)))).toBeNull();
      sent.push(req);
      const next = responses.shift();
      if (!next) throw new Error('tidak ada jawaban tiruan lagi');
      return next;
    },
    query: async (sql) => db.run(sql),
    describe: describeProblem,
    describeError: (e) => String(e),
    newId: (prefix) => `${prefix}_${++counter}`,
  };
}

const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 4000, cacheWriteTokens: 0 };
const ok = (proposal: Proposal): AssistantResponse => ({ ok: true, proposal, provider: 'claude', model: 'claude-opus-5-5', usage });
const card = (name: string): ProposalVisual => ({ type: 'card', title: name, category: [], series: [], values: [name] });

function single(name: string, expression: string, format: Proposal['measures'][number]['format'] = 'currency'): Proposal {
  return {
    status: 'ok',
    explanation: 'Penjelasan.',
    clarification: '',
    measures: [{ name, expression, format, table: 'Penjualan', description: '' }],
    answer: name,
    visual: card(name),
  };
}

const near = (a: unknown, b: number) => Math.abs(Number(a) - b) <= 1e-12 * Math.max(1, Math.abs(b));

describe('ringkasan model yang dikirim', () => {
  it('memuat tabel, kolom, relasi, dan measure; tanpa baris data; deterministik', async () => {
    const context = buildModelContext(model);
    expect(context).toBe(buildModelContext(model));
    expect(context).toMatch(/^# Tables\nPenjualan: 6211 rows\n {2}id_transaksi: text, hidden\n {2}tanggal: date\n/);
    expect(context).toContain('Kalender: 731 rows, date table on tanggal');
    expect(context).toContain('Penjualan[tanggal_lunas] -> Kalender[tanggal] (inactive)');
    expect(context).toContain('[Total Penjualan] = SUM(Penjualan[nilai_penjualan])\n  (format: currency IDR; table: Penjualan)');
    expect(context).toContain("[Penjualan (Ringkasan)] = SUM('Ringkasan Produk'[total_penjualan])");
    // Ekspresi multi-baris: baris lanjutan diberi indentasi.
    expect(context).toContain('[Bulan di Atas Rata-rata] = VAR Rata = [Rata-rata Bulanan]\n    RETURN COUNTROWS(');
    expect(context).toContain('(format: currency IDR; table: Target; hidden)');
    expect(context).not.toContain('# Sample values');
    // Nilai data tidak ikut: contoh ID transaksi, nama toko, dan kategori.
    const [idTransaksi] = db.run(`SELECT id_transaksi FROM ${quoteIdent(model.tables[0]!.sqlName)} LIMIT 1`).rows[0]!;
    expect(context).not.toContain(String(idTransaksi));
    expect(context).not.toContain('NusaMart Kemang');
    expect(context).not.toContain('Kopi');
  });

  it('contoh nilai hanya untuk kolom teks berkardinalitas rendah, atas izin pengguna', async () => {
    const samples = await collectSamples(model, async (sql) => db.run(sql));
    expect(samples['Produk[kategori]']).toEqual(expect.arrayContaining(['Elektronik', 'Makanan & Minuman']));
    expect(samples['Toko[pulau]']).toContain('Jawa');
    expect(samples['Penjualan[metode_bayar]']).toContain('QRIS');
    // ID transaksi (ribuan nilai unik) dan tabel tersembunyi tidak diberi contoh.
    expect(samples['Penjualan[id_transaksi]']).toBeUndefined();
    expect(Object.values(samples).every((v) => v.length <= 20)).toBe(true);
    const context = buildModelContext(model, samples);
    expect(context).toContain('# Sample values\n');
    expect(context).toMatch(/Produk\[kategori\]: "[^"]+"/);
  });
});

describe('tanya-jawab NusaMart dengan transport tiruan', () => {
  it('13 pertanyaan: usulan acuan lolos pemeriksaan dan pratinjau sama dengan jawaban yang dihitung dari CSV', async () => {
    expect(questions).toHaveLength(13);
    for (const q of questions) {
      const name = `Jawaban ${q.id}`;
      const sent: AssistantRequest[] = [];
      const outcome = await runAssistant({ question: q.question, lang: 'id', model }, deps([ok(single(name, q.expression))], sent));
      expect(outcome.kind, q.id).toBe('proposal');
      if (outcome.kind !== 'proposal') continue;
      expect(outcome.problems.map(describeProblem), q.id).toEqual([]);
      expect(outcome.rounds).toBe(1);
      expect(sent[0]).toEqual({ version: CONTRACT_VERSION, lang: 'id', question: q.question, context: buildModelContext(model) });
      const plan = outcome.plan!;
      expect(plan.visual).toEqual({ type: 'card', title: name, fields: { values: [{ kind: 'measure', measureId: plan.answerId }] } });
      expect(near(outcome.previews[plan.answerId!]!.value, q.answer), `${q.id}: ${String(outcome.previews[plan.answerId!]!.value)} ≠ ${q.answer}`).toBe(true);
    }
  });

  it('measure yang sudah ada dipakai ulang tanpa measure baru', async () => {
    const proposal: Proposal = { status: 'ok', explanation: '', clarification: '', measures: [], answer: 'Total Penjualan', visual: card('Total Penjualan') };
    const outcome = await runAssistant({ question: questions[0]!.question, lang: 'id', model }, deps([ok(proposal)]));
    if (outcome.kind !== 'proposal') throw new Error(outcome.code);
    const existing = model.measures.find((m) => m.name === 'Total Penjualan')!;
    expect(outcome.plan!.measures).toEqual([]);
    expect(outcome.plan!.answerId).toBe(existing.id);
    expect(near(outcome.previews[existing.id]!.value, questions[0]!.answer)).toBe(true);
  });

  it('measure baru dapat merujuk measure baru lain (pertumbuhan 2024 terhadap 2023)', async () => {
    const proposal: Proposal = {
      status: 'ok',
      explanation: '',
      clarification: '',
      measures: [
        { name: 'Pertumbuhan 2024', expression: 'DIVIDE([Penjualan 2024 Baru] - [Penjualan 2023 Baru], [Penjualan 2023 Baru])', format: 'percent', table: 'Penjualan', description: '' },
        { name: 'Penjualan 2024 Baru', expression: 'CALCULATE([Total Penjualan], Kalender[tahun] = 2024)', format: 'currency', table: 'Penjualan', description: '' },
        { name: 'Penjualan 2023 Baru', expression: 'CALCULATE([Total Penjualan], Kalender[tahun] = 2023)', format: 'currency', table: 'tabel tidak ada', description: '' },
      ],
      answer: '[Pertumbuhan 2024]',
      visual: card('Pertumbuhan 2024'),
    };
    const outcome = await runAssistant({ question: 'Berapa pertumbuhan penjualan 2024?', lang: 'id', model }, deps([ok(proposal)]));
    if (outcome.kind !== 'proposal') throw new Error(outcome.code);
    expect(outcome.problems).toEqual([]);
    const [growth, , y2023] = outcome.plan!.measures;
    expect(growth!.format).toEqual({ kind: 'percent', decimals: 1 });
    // Mata uang diambil dari measure yang dirujuk; tabel rumah yang tidak dikenal diganti tabel kolom pertama.
    expect(y2023!.format).toEqual({ kind: 'currency', currency: 'IDR', compact: true });
    expect(y2023!.tableId).toBe('kalender');
    expect(near(outcome.previews[growth!.id]!.value, questions.find((q) => q.id === 'Q07')!.answer)).toBe(true);
  });
});

describe('putaran perbaikan', () => {
  it('literal di kolom yang salah: kolom yang memuat nilai itu disebut, lalu usulan perbaikan lolos', async () => {
    const sent: AssistantRequest[] = [];
    const wrong = single('Unit Kopi', 'CALCULATE([Unit Terjual], Produk[kategori] = "kopi")', 'number');
    const fixed = single('Unit Kopi', 'CALCULATE([Unit Terjual], Produk[subkategori] = "Kopi")', 'number');
    const outcome = await runAssistant({ question: 'Berapa unit kopi yang terjual?', lang: 'id', model }, deps([ok(wrong), ok(fixed)], sent));
    if (outcome.kind !== 'proposal') throw new Error(outcome.code);
    expect(outcome.rounds).toBe(2);
    expect(outcome.problems).toEqual([]);
    expect(sent[1]!.previous!.proposal).toEqual(wrong);
    expect(sent[1]!.previous!.problems).toEqual([
      'literalNotFound {"value":"kopi","column":"Produk[kategori]","found":"Produk[subkategori]","spelled":"Kopi"}',
    ]);
    // Awalan permintaan sama dengan permintaan pertama (prompt caching).
    expect(sent[1]!.context).toBe(sent[0]!.context);
    expect(outcome.usage).toEqual({ inputTokens: 200, outputTokens: 100, cacheReadTokens: 8000, cacheWriteTokens: 0 });
    expect(Number(outcome.previews[outcome.plan!.answerId!]!.value)).toBe(3392);
  });

  it('literal yang tidak ada di kolom mana pun dilaporkan tanpa saran', async () => {
    const proposal = single('Penjualan Kota X', 'CALCULATE([Total Penjualan], Toko[kota] IN {"Atlantis", "Medan"})');
    const outcome = await runAssistant({ question: 'Penjualan Atlantis?', lang: 'id', model }, deps([ok(proposal), ok(proposal)]));
    if (outcome.kind !== 'proposal') throw new Error(outcome.code);
    expect(outcome.rounds).toBe(2);
    expect(outcome.problems).toEqual([{ code: 'literalNotFound', params: { value: 'Atlantis', column: 'Toko[kota]' } }]);
  });

  it('galat kompilasi yang tetap ada setelah perbaikan: masalah ditampilkan, pratinjau tidak dihitung', async () => {
    const bad = single('Penjualan Salah', 'SUM(Penjualan[tidak_ada])');
    const outcome = await runAssistant({ question: 'x', lang: 'en', model }, deps([ok(bad), ok(bad)]));
    if (outcome.kind !== 'proposal') throw new Error(outcome.code);
    expect(outcome.problems).toHaveLength(1);
    expect(outcome.problems[0]).toMatchObject({ code: 'measureError', params: { name: 'Penjualan Salah' } });
    expect(outcome.problems[0]!.error!.code).toBe('unknownColumn');
    expect(outcome.previews).toEqual({});
  });

  it('putaran perbaikan yang gagal di server mempertahankan usulan pertama beserta masalahnya', async () => {
    const bad = single('Total Penjualan', 'SUM(Penjualan[nilai_penjualan])');
    const outcome = await runAssistant({ question: 'x', lang: 'id', model }, deps([ok(bad), { ok: false, code: 'rateLimited' }]));
    if (outcome.kind !== 'proposal') throw new Error(outcome.code);
    expect(outcome.rounds).toBe(2);
    // Jawaban dan visual merujuk measure lama dengan nama yang sama, sehingga hanya nama yang bermasalah.
    expect(outcome.problems.map((p) => p.code)).toEqual(['measureNameTaken']);
  });
});

describe('pemeriksaan usulan', () => {
  const check = (proposal: Proposal) => checkProposal(proposal, model, (p) => `${p}_${++counter}`);
  const visual = (v: Partial<ProposalVisual>): Proposal => ({ ...single('Uji', '[Total Penjualan]'), visual: { ...card('Uji'), ...v } });

  it('pemetaan sumur per jenis visual, bagian tanggal, dan batas jumlah field', () => {
    const bar = check(visual({ type: 'bar', category: [{ column: 'produk[KATEGORI]', date_part: 'none' }], values: ['Uji', 'Jumlah Transaksi'] }));
    const jumlah = model.measures.find((m) => m.name === 'Jumlah Transaksi')!.id;
    expect(bar.problems).toEqual([]);
    expect(bar.plan!.visual!.fields).toEqual({
      axis: [{ kind: 'column', tableId: 'produk', column: 'kategori' }],
      values: [{ kind: 'measure', measureId: bar.plan!.answerId }, { kind: 'measure', measureId: jumlah }],
    });
    const line = check(visual({ type: 'line', category: [{ column: 'Penjualan[tanggal]', date_part: 'month' }], series: [{ column: 'Toko[pulau]', date_part: 'none' }] }));
    expect(line.plan!.visual!.fields.axis).toEqual([{ kind: 'column', tableId: 'penjualan', column: 'tanggal', datePart: 'month' }]);
    expect(line.plan!.visual!.fields.legend).toEqual([{ kind: 'column', tableId: 'toko', column: 'pulau' }]);
    const matrix = check(visual({ type: 'matrix', category: [{ column: 'Toko[pulau]', date_part: 'none' }], series: [{ column: 'Kalender[tahun]', date_part: 'none' }] }));
    expect(Object.keys(matrix.plan!.visual!.fields).sort()).toEqual(['columns', 'rows', 'values']);
    const table = check(visual({ type: 'table', category: [{ column: 'Toko[nama_toko]', date_part: 'none' }], series: [{ column: 'Toko[kota]', date_part: 'none' }] }));
    expect(table.plan!.visual!.fields.columns).toHaveLength(2);
    // Pie menerima satu nilai: kelebihan dipotong tanpa masalah.
    const pie = check(visual({ type: 'pie', category: [{ column: 'Produk[kategori]', date_part: 'none' }], values: ['Uji', 'Total Penjualan'] }));
    expect(pie.problems).toEqual([]);
    expect(pie.plan!.visual!.fields.values).toHaveLength(1);
  });

  it('nama, kolom, bagian tanggal, dan sumur wajib yang salah dilaporkan', () => {
    const result = check({
      ...single('Uji', '[Total Penjualan]'),
      measures: [
        { name: ' ', expression: '1', format: 'auto', table: 'Penjualan', description: '' },
        { name: 'total penjualan', expression: '1', format: 'auto', table: 'Penjualan', description: '' },
        { name: 'Uji', expression: '[Total Penjualan]', format: 'auto', table: 'Penjualan', description: '' },
        { name: 'uji', expression: '2', format: 'auto', table: 'Penjualan', description: '' },
      ],
      visual: { type: 'column', title: 'x', category: [{ column: 'Toko[tidak_ada]', date_part: 'none' }, { column: 'Toko[kota]', date_part: 'year' }], series: [], values: ['Tidak Ada'] },
    });
    expect(result.problems.map((p) => [p.code, p.params])).toEqual([
      ['measureNameEmpty', { index: 1 }],
      ['measureNameTaken', { name: 'total penjualan' }],
      ['measureNameDuplicate', { name: 'uji' }],
      ['visualMeasure', { name: 'Tidak Ada' }],
      ['visualColumn', { ref: 'Toko[tidak_ada]' }],
      ['visualDatePart', { ref: 'Toko[kota]', part: 'year' }],
      ['visualRequired', { visual: 'column', well: 'axis' }],
      ['visualRequired', { visual: 'column', well: 'values' }],
    ]);
  });

  it('pertanyaan yang tidak jelas atau tidak didukung tidak menghasilkan rencana', async () => {
    const unclear: Proposal = { status: 'unclear', explanation: '', clarification: 'Penjualan bruto atau neto?', measures: [], answer: '', visual: null };
    expect(check(unclear)).toEqual({ plan: null, problems: [] });
    const outcome = await runAssistant({ question: 'Penjualan?', lang: 'id', model }, deps([ok(unclear)]));
    expect(outcome).toMatchObject({ kind: 'proposal', plan: null, problems: [], previews: {}, rounds: 1 });
  });

  it('galat server dan jaringan diteruskan sebagai kode', async () => {
    expect(await runAssistant({ question: 'x', lang: 'id', model }, deps([{ ok: false, code: 'notConfigured' }]))).toEqual({ kind: 'error', code: 'notConfigured', message: undefined });
    expect(await runAssistant({ question: 'x', lang: 'id', model }, deps([]))).toMatchObject({ kind: 'error', code: 'network' });
  });

  it('penyedia pilihan pengguna ikut dikirim dan dilaporkan bersama hasil atau galat', async () => {
    const unclear: Proposal = { status: 'unclear', explanation: '', clarification: 'Penjualan bruto atau neto?', measures: [], answer: '', visual: null };
    const sent: AssistantRequest[] = [];
    const outcome = await runAssistant({ question: 'Penjualan?', lang: 'id', model, provider: 'deepseek' }, deps([{ ok: true, proposal: unclear, provider: 'deepseek', model: 'deepseek-flash', usage }], sent));
    expect(sent[0]).toMatchObject({ version: CONTRACT_VERSION, provider: 'deepseek' });
    expect(outcome).toMatchObject({ kind: 'proposal', provider: 'deepseek', model: 'deepseek-flash' });
    // Galat tanpa penyedia di jawaban server tetap menyebut penyedia yang diminta.
    expect(await runAssistant({ question: 'x', lang: 'id', model, provider: 'deepseek' }, deps([{ ok: false, code: 'quota' }]))).toEqual({ kind: 'error', code: 'quota', message: undefined, provider: 'deepseek' });
    expect(await runAssistant({ question: 'x', lang: 'id', model, provider: 'deepseek' }, deps([]))).toMatchObject({ kind: 'error', code: 'network', provider: 'deepseek' });
  });

  it('parseProposal menolak bentuk yang tidak sesuai kontrak', () => {
    const good = single('Uji', '1');
    expect(parseProposal(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseProposal({ ...good, status: 'maybe' })).toBeNull();
    expect(parseProposal({ ...good, measures: [{ ...good.measures[0], format: 'rupiah' }] })).toBeNull();
    expect(parseProposal({ ...good, visual: { ...good.visual, category: [{ column: 'x' }] } })).toBeNull();
    expect(parseProposal({ ...good, visual: null })).toEqual({ ...good, visual: null });
  });
});
