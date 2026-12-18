import type { Route } from '@playwright/test';
import { expect, test, type Page } from './csp';

/**
 * Sub-fase 3E: asisten agentik. /api/asisten ditiru dengan page.route (tanpa kunci API dan tanpa biaya):
 * setiap POST dijawab satu langkah model dari skrip, sehingga yang diuji adalah loop agen di browser di
 * bawah CSP produksi: isi permintaan (tanpa baris data, percakapan hanya bertambah), alat yang mengubah
 * laporan sungguhan, persetujuan, izin hasil agregat, dan undo satu giliran.
 */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

type Part = { type: 'text'; text: string } | { type: 'tool_result'; tool_call_id: string; content: string; is_error: boolean };
type Message = { role: 'user'; content: Part[] } | { role: 'assistant'; raw: unknown };
interface Body {
  version: number;
  provider: string;
  permissions: { aggregates: boolean };
  context: string;
  messages: Message[];
}

type Step = (body: Body) => { status?: number; body: unknown };

/** Meniru Function: GET melaporkan penyedia yang terpasang, setiap POST dijawab langkah berikutnya dari skrip. */
async function mockAgent(page: Page, steps: Step[], providers: string[] = ['claude'], defaultProvider = providers[0] ?? null): Promise<Body[]> {
  const requests: Body[] = [];
  await page.route('**/api/asisten', async (route: Route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: providers.length > 0, providers, default: defaultProvider }) });
    }
    const body = req.postDataJSON() as Body;
    requests.push(body);
    const next = steps.shift();
    const answer = next ? next(body) : { status: 500, body: { ok: false, code: 'upstream', message: 'tidak ada langkah tiruan' } };
    return route.fulfill({ status: answer.status ?? 200, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  return requests;
}

const usage = { inputTokens: 180, outputTokens: 420, cacheReadTokens: 5200, cacheWriteTokens: 0 };

interface Call {
  id: string;
  name: string;
  input: unknown;
}

/** Satu langkah Claude: catatan kemajuan, teks, dan pemanggilan alat dalam bentuk blok konten. */
function step(calls: Call[], text = '', updates: string[] = [], provider = 'claude', model = 'claude-opus-5-5') {
  const raw = [
    ...updates.map((u, i) => ({ type: 'thinking', thinking: u, signature: `sig_${i}` })),
    ...(text ? [{ type: 'text', text }] : []),
    ...calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })),
  ];
  return { body: { ok: true, provider, model, usage, turn: { text, updates, toolCalls: calls, raw, stop: calls.length ? 'tool_use' : 'end' } } };
}

/** Isi hasil alat di pesan terakhir permintaan. */
const results = (body: Body): string[] => {
  const last = body.messages[body.messages.length - 1]!;
  return last.role === 'user' ? last.content.flatMap((p) => (p.type === 'tool_result' ? [p.content] : [])) : [];
};
const idIn = (content: string) => /id (\S+?)[ .]/.exec(content)![1]!;
const field = (well: string, f: string) => ({ well, field: f, date_part: 'none' });

const MEASURE_2024 = 'CALCULATE([Total Penjualan], Kalender[tahun] = 2024)';

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('agen menyusun satu halaman utuh; nilai tidak dikirim tanpa izin; satu giliran diurungkan sekaligus', async ({ page }) => {
  await openSample(page);
  let pageId = '';
  const requests = await mockAgent(page, [
    () =>
      step(
        [
          { id: 'c1', name: 'add_page', input: { name: 'Penjualan 2024' } },
          { id: 'c2', name: 'create_measure', input: { name: 'Penjualan 2024', expression: MEASURE_2024, table: 'Penjualan', format: 'currency', description: '' } },
        ],
        '',
        ['Membuat halaman dan measure.'],
      ),
    (body) => {
      pageId = idIn(results(body)[0]!);
      return step([
        { id: 'c3', name: 'add_visual', input: { page_id: pageId, type: 'card', title: 'Penjualan 2024', fields: [field('values', '[Penjualan 2024]')], width: 0, height: 0 } },
        { id: 'c4', name: 'add_visual', input: { page_id: pageId, type: 'column', title: 'Per bulan', fields: [field('axis', 'Kalender[nama_bulan]'), field('values', '[Penjualan 2024]')], width: 0, height: 0 } },
        { id: 'c5', name: 'add_visual', input: { page_id: pageId, type: 'bar', title: 'Per kategori', fields: [field('axis', 'Produk[kategori]'), field('values', '[Penjualan 2024]')], width: 0, height: 0 } },
      ]);
    },
    (body) => {
      const [card, col, bar] = results(body).map(idIn);
      return step([{ id: 'c6', name: 'arrange_page', input: { page_id: pageId, rows: [{ visual_ids: [card], height: 5 }, { visual_ids: [col, bar], height: 10 }] } }]);
    },
    () => step([], 'Halaman Penjualan 2024 sudah dibuat: kartu total, tren per bulan, dan peringkat kategori.'),
  ]);

  await page.getByTestId('open-assistant').click();
  const panel = page.getByTestId('agent-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('assistant-privacy')).toContainText('Yang dikirim ke Claude API (Anthropic) melalui server aplikasi ini');
  await expect(panel.getByTestId('assistant-privacy')).toContainText('Baris data tidak dikirim.');
  await expect(panel.getByTestId('assistant-provider')).toHaveCount(0);
  await expect(panel.getByTestId('assistant-aggregates')).not.toBeChecked();
  await panel.getByText('Lihat ringkasan yang akan dikirim').click();
  await expect(panel.getByTestId('assistant-context')).toContainText('[Total Penjualan] = SUM(Penjualan[nilai_penjualan])');
  await expect(panel.getByTestId('assistant-context')).not.toContainText('NusaMart Kemang');

  await expect(panel.getByTestId('assistant-send')).toBeDisabled();
  await panel.getByTestId('assistant-input').fill('Buat halaman ringkasan penjualan 2024');
  await panel.getByTestId('assistant-input').press('Control+Enter');

  await expect(panel.getByTestId('agent-reply')).toHaveText('Halaman Penjualan 2024 sudah dibuat: kartu total, tren per bulan, dan peringkat kategori.');
  await expect(panel.getByTestId('agent-update')).toHaveText('Membuat halaman dan measure.');
  const actions = panel.getByTestId('agent-action');
  await expect(actions).toHaveCount(6);
  await expect(actions.and(page.locator('[data-ok="false"]'))).toHaveCount(0);
  // Nilai measure dihitung di browser dan tampil di log aksi (jawaban acuan Q02: 3.156.241.200 rupiah).
  await expect(actions.nth(1)).toContainText('Measure baru: Penjualan 2024');
  await expect(actions.nth(1).getByTestId('agent-value')).toHaveText('Rp 3,2 M');
  await expect(panel.getByTestId('assistant-usage')).toHaveText('Token masukan 21.520 (dari cache 20.800), token keluaran 1.680, 4 permintaan, model claude-opus-5-5.');
  await expect(panel.getByTestId('assistant-session')).toContainText('Hasil agregat tidak dikirim ke agen.');

  // Halaman baru aktif, tertata dalam dua baris, dan kartu menampilkan nilainya.
  await expect(page.getByRole('tab', { name: 'Penjualan 2024' })).toHaveAttribute('aria-selected', 'true');
  const visuals = page.locator('[data-visual-id]');
  await expect(visuals).toHaveCount(3);
  await expect(visuals.filter({ hasText: 'Penjualan 2024' }).first()).toContainText('Rp 3,2 M');

  expect(requests).toHaveLength(4);
  expect(requests[0]).toMatchObject({ version: 3, provider: 'claude', permissions: { aggregates: false } });
  expect(requests[0]!.messages).toEqual([
    { role: 'user', content: [{ type: 'text', text: '<state>Interface language: Indonesian. Active page: "Ringkasan" (id pg_ringkasan).</state>\n\nBuat halaman ringkasan penjualan 2024' }] },
  ]);
  expect(requests[0]!.context).not.toContain('Kopi');
  // Setiap langkah mengirim ulang percakapan sebelumnya tanpa perubahan.
  for (let i = 1; i < requests.length; i++) {
    expect(requests[i]!.messages.slice(0, requests[i - 1]!.messages.length)).toEqual(requests[i - 1]!.messages);
    expect(requests[i]!.context).toBe(requests[0]!.context);
  }
  // Isi pesan asisten dikirim kembali apa adanya, termasuk blok thinking bertanda tangan.
  expect(requests[1]!.messages[1]).toMatchObject({
    role: 'assistant',
    raw: [{ type: 'thinking', thinking: 'Membuat halaman dan measure.', signature: 'sig_0' }, { type: 'tool_use', id: 'c1' }, { type: 'tool_use', id: 'c2' }],
  });
  // Tanpa izin hasil agregat, nilai total tidak ada di hasil alat yang dikirim.
  const measureResult = results(requests[1]!)[1]!;
  expect(measureResult).toContain('nilainya tidak dikirim karena pengguna tidak mengizinkan hasil agregat');
  expect(JSON.stringify(requests)).not.toContain('3156241200');

  // Semua perubahan giliran ini diurungkan sekaligus.
  await panel.getByTestId('assistant-undo-turn').click();
  await expect(page.getByRole('tab', { name: 'Penjualan 2024' })).toHaveCount(0);
  await expect(panel.getByTestId('assistant-undo-turn')).toBeDisabled();
  await page.getByTestId('redo').click();
  await expect(page.getByRole('tab', { name: 'Penjualan 2024' })).toBeVisible();
});

test('menghapus visual yang sudah ada meminta persetujuan; penolakan dikirim sebagai hasil alat', async ({ page }) => {
  await openSample(page);
  const requests = await mockAgent(page, [
    () => step([{ id: 'd1', name: 'delete_visual', input: { visual_id: 'c_total' } }]),
    () => step([], 'Kartu total tidak dihapus.'),
    () => step([{ id: 'd2', name: 'delete_visual', input: { visual_id: 'c_total' } }]),
    () => step([], 'Kartu total sudah dihapus.'),
  ]);
  await page.getByTestId('open-assistant').click();
  const panel = page.getByTestId('agent-panel');
  await panel.getByTestId('assistant-input').fill('Hapus kartu total penjualan');
  await panel.getByTestId('assistant-send').click();

  const approval = panel.getByTestId('agent-approval');
  await expect(approval).toHaveAttribute('data-state', 'pending');
  await expect(approval).toContainText('Asisten ingin menghapus visual');
  await expect(approval).toContainText('di halaman "Ringkasan"');
  await expect(panel.getByTestId('assistant-stop')).toBeVisible();
  await approval.getByTestId('agent-decline').click();
  await expect(panel.getByTestId('agent-reply')).toHaveText('Kartu total tidak dihapus.');
  await expect(page.locator('[data-visual-id="c_total"]')).toHaveCount(1);
  expect(results(requests[1]!)).toEqual(['Pengguna menolak tindakan ini. Tindakan tidak dijalankan.']);
  await expect(panel.getByTestId('assistant-undo-turn')).toBeDisabled();

  // Pesan kedua dalam percakapan yang sama; persetujuan diberikan.
  await panel.getByTestId('assistant-input').fill('Hapus saja');
  await panel.getByTestId('assistant-send').click();
  await panel.getByTestId('agent-approval').last().getByTestId('agent-approve').click();
  await expect(panel.getByTestId('agent-reply').last()).toHaveText('Kartu total sudah dihapus.');
  await expect(page.locator('[data-visual-id="c_total"]')).toHaveCount(0);
  expect(requests[2]!.messages).toHaveLength(5);
  await panel.getByTestId('assistant-undo-turn').click();
  await expect(page.locator('[data-visual-id="c_total"]')).toHaveCount(1);

  // Percakapan baru mengembalikan pilihan penyedia dan izin.
  await panel.getByTestId('assistant-new').click();
  await expect(panel.getByTestId('assistant-setup')).toBeVisible();
  await expect(panel.getByTestId('agent-action')).toHaveCount(0);
});

test('dengan izin hasil agregat: query menghitung per kelompok, hasil tampil di log dan dikirim ke agen', async ({ page }) => {
  await openSample(page);
  const requests = await mockAgent(page, [
    () =>
      step([
        { id: 'q1', name: 'find_values', input: { column: 'Toko[pulau]', values: ['jawa'] } },
        { id: 'q2', name: 'query', input: { measures: ['[Total Penjualan]'], group_by: [{ column: 'Kalender[tahun]', date_part: 'none' }], sort: 'group_asc', limit: 10 } },
      ]),
    () => step([], 'Penjualan 2024 sebesar Rp 3,16 miliar, naik dari 2023.'),
  ]);
  await page.getByTestId('open-assistant').click();
  const panel = page.getByTestId('agent-panel');
  await panel.getByTestId('assistant-aggregates').check();
  await panel.getByTestId('assistant-input').fill('Bandingkan penjualan per tahun');
  await panel.getByTestId('assistant-send').click();
  await expect(panel.getByTestId('agent-reply')).toBeVisible();
  await expect(panel.getByTestId('assistant-session')).toContainText('Hasil agregat boleh dibaca agen.');
  await panel.getByText('Lihat hasil (2 baris)').click();
  await expect(panel.getByTestId('agent-table').locator('tbody tr')).toHaveCount(2);
  expect(requests[0]!.permissions).toEqual({ aggregates: true });
  const [spelling, table] = results(requests[1]!);
  expect(spelling).toBe('Nilai "jawa" tidak ada di Toko[pulau]; ejaannya di data: "Jawa".');
  expect(table).toContain('Kalender[tahun]\t[Total Penjualan]');
  expect(table).toContain('2024\t3156241200');

  // Laporan diganti: ringkasan model percakapan tidak berlaku lagi, sehingga percakapan dimulai ulang.
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await expect(page.getByTestId('open-sample')).toBeVisible();
  await expect(panel.getByTestId('assistant-setup')).toBeVisible();
  await expect(panel.getByTestId('agent-reply')).toHaveCount(0);
  await expect(panel.getByTestId('assistant-session')).toHaveCount(0);
});

test('status asisten: hosting statis tanpa Functions, lalu belum dikonfigurasi', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('open-assistant').click();
  const panel = page.getByTestId('agent-panel');
  await expect(panel.getByTestId('assistant-status')).toContainText('Asisten tidak tersedia di hosting ini.');
  await expect(panel.getByTestId('assistant-input')).toBeDisabled();
  await page.getByTestId('open-assistant').click();
  await expect(panel).toHaveCount(0);

  await mockAgent(page, [], []);
  await page.getByTestId('open-assistant').click();
  await expect(page.getByTestId('agent-panel').getByTestId('assistant-status')).toContainText(
    'Pengelola aplikasi perlu memasang secret ANTHROPIC_API_KEY (Claude), DEEPSEEK_API_KEY (DeepSeek), atau OPENROUTER_API_KEY (model gratis OpenRouter)',
  );
});

test('tiga penyedia: pilihan dikirim dan diingat, catatan privasi per penyedia, galat dijelaskan', async ({ page }) => {
  await openSample(page);
  const chatStep = (provider: string, model: string) => ({
    body: { ok: true, provider, model, usage, turn: { text: 'Ada 11 halaman.', updates: [], toolCalls: [], raw: { role: 'assistant', content: 'Ada 11 halaman.' }, stop: 'end' } },
  });
  const requests = await mockAgent(
    page,
    [
      () => chatStep('deepseek', 'deepseek-flash'),
      () => ({ status: 502, body: { ok: false, code: 'quota', provider: 'deepseek' } }),
      () => ({ status: 429, body: { ok: false, code: 'rateLimited', message: 'Rate limit exceeded: free-models-per-day.', provider: 'openrouter' } }),
    ],
    ['claude', 'deepseek', 'openrouter'],
    'claude',
  );
  await page.getByTestId('open-assistant').click();
  const panel = page.getByTestId('agent-panel');
  const select = panel.getByTestId('assistant-provider');
  await expect(select).toHaveValue('claude');
  await expect(select.locator('option')).toHaveText(['Claude API (Anthropic)', 'DeepSeek API', 'OpenRouter (model gratis)']);
  await select.selectOption('deepseek');
  await expect(panel.getByTestId('assistant-privacy')).toContainText('Yang dikirim ke DeepSeek API melalui server aplikasi ini');
  await expect(panel.getByTestId('assistant-provider-note')).toContainText('data diproses dan disimpan di Republik Rakyat Tiongkok');

  await panel.getByTestId('assistant-input').fill('Ada berapa halaman?');
  await panel.getByTestId('assistant-send').click();
  await expect(panel.getByTestId('agent-reply')).toHaveText('Ada 11 halaman.');
  await expect(panel.getByTestId('assistant-usage')).toContainText('model deepseek-flash.');
  expect(requests[0]).toMatchObject({ version: 3, provider: 'deepseek' });
  // Penyedia tetap selama percakapan: pilihan tidak lagi ditampilkan.
  await expect(panel.getByTestId('assistant-provider')).toHaveCount(0);

  await panel.getByTestId('assistant-input').fill('Lagi');
  await panel.getByTestId('assistant-send').click();
  await expect(panel.getByTestId('assistant-error')).toHaveText(
    'Saldo akun DeepSeek API milik pengelola aplikasi tidak mencukupi. Pengelola perlu mengisi saldo, atau pilih penyedia lain bila tersedia.',
  );

  // Percakapan baru dengan penyedia lain; pilihan sebelumnya diingat browser.
  await panel.getByTestId('assistant-new').click();
  await expect(panel.getByTestId('assistant-provider')).toHaveValue('deepseek');
  await panel.getByTestId('assistant-provider').selectOption('openrouter');
  await expect(panel.getByTestId('assistant-provider-note')).toContainText('setiap langkah agen memakai satu permintaan');
  await panel.getByTestId('assistant-input').fill('Ada berapa halaman?');
  await panel.getByTestId('assistant-send').click();
  await expect(panel.getByTestId('assistant-error')).toHaveText('Batas permintaan OpenRouter (model gratis) tercapai. Coba lagi nanti. Rate limit exceeded: free-models-per-day.');
  expect(requests[2]).toMatchObject({ provider: 'openrouter' });
  expect(requests[2]!.messages).toHaveLength(1);
});
