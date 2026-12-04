import type { Route } from '@playwright/test';
import { expect, test, type Page } from './csp';

/**
 * Sub-fase 3C: asisten bahasa alami. /api/asisten ditiru dengan page.route (tanpa kunci API dan tanpa
 * biaya), sehingga yang diuji adalah alur di browser di bawah CSP produksi: isi permintaan (tanpa baris
 * data), pemeriksaan usulan, putaran perbaikan, pratinjau nilai, penerapan, dan undo.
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

type Body = Record<string, unknown> & { question: string; context: string; lang: string; previous?: { problems: string[] } };

/** Meniru Pages Function: GET melaporkan penyedia yang terpasang, POST dijawab `answer` (berurutan). */
async function mockAssistant(page: Page, answers: Array<{ status?: number; body: unknown }>, providers: string[] = ['claude'], defaultProvider = providers[0] ?? null): Promise<Body[]> {
  const requests: Body[] = [];
  await page.route('**/api/asisten', async (route: Route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: providers.length > 0, providers, default: defaultProvider }) });
    }
    requests.push(req.postDataJSON() as Body);
    const next = answers.shift() ?? { status: 500, body: { ok: false, code: 'upstream', message: 'tidak ada jawaban tiruan' } };
    return route.fulfill({ status: next.status ?? 200, contentType: 'application/json', body: JSON.stringify(next.body) });
  });
  return requests;
}

const usage = { inputTokens: 180, outputTokens: 420, cacheReadTokens: 5200, cacheWriteTokens: 0 };

function proposal(name: string, expression: string, format: string, explanation: string, provider = 'claude', model = 'claude-opus-5-5') {
  return {
    ok: true,
    provider,
    model,
    usage,
    proposal: {
      status: 'ok',
      explanation,
      clarification: '',
      measures: [{ name, expression, format, table: 'Penjualan', description: '' }],
      answer: name,
      visual: { type: 'card', title: name, category: [], series: [], values: [name] },
    },
  };
}

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('pertanyaan → usulan yang diperiksa → nilai → tambahkan ke laporan → urungkan', async ({ page }) => {
  await openSample(page);
  const requests = await mockAssistant(page, [
    {
      body: proposal(
        'Penjualan Elektronik 2024',
        'CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik", Kalender[tahun] = 2024)',
        'currency',
        'Total penjualan produk kategori Elektronik pada tahun 2024.',
      ),
    },
  ]);
  await page.getByTestId('open-assistant').click();
  const dialog = page.getByRole('dialog', { name: 'Tanya asisten' });
  await expect(dialog.getByTestId('assistant-privacy')).toContainText('Yang dikirim ke Claude API (Anthropic) melalui server aplikasi ini');
  await expect(dialog.getByTestId('assistant-privacy')).toContainText('Baris data tidak dikirim.');
  // Hanya satu penyedia terpasang: tanpa pilihan penyedia dan tanpa catatan DeepSeek.
  await expect(dialog.getByTestId('assistant-provider')).toHaveCount(0);
  await expect(dialog.getByTestId('assistant-provider-note')).toHaveCount(0);
  // Ringkasan yang akan dikirim dapat dilihat sebelum bertanya: skema dan measure, tanpa isi data.
  await dialog.getByText('Lihat ringkasan yang akan dikirim').click();
  const context = dialog.getByTestId('assistant-context');
  await expect(context).toContainText('Penjualan: 6211 rows');
  await expect(context).toContainText('[Total Penjualan] = SUM(Penjualan[nilai_penjualan])');
  await expect(context).not.toContainText('NusaMart Kemang');
  await expect(context).not.toContainText('# Sample values');

  await expect(dialog.getByTestId('assistant-ask')).toBeDisabled();
  await dialog.getByTestId('assistant-question').fill('Berapa penjualan kategori Elektronik tahun 2024?');
  await dialog.getByTestId('assistant-ask').click();

  const result = dialog.getByTestId('assistant-result');
  await expect(result.getByTestId('assistant-explanation')).toHaveText('Total penjualan produk kategori Elektronik pada tahun 2024.');
  await expect(result.getByTestId('assistant-expression')).toHaveText('CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik", Kalender[tahun] = 2024)');
  // Jawaban acuan set evaluasi Q04: 2.276.773.950 rupiah (format ringkas mengikuti measure Total Penjualan).
  await expect(result.getByTestId('assistant-value')).toHaveText('Rp 2,3 M');
  await expect(result.getByTestId('assistant-visual')).toContainText('Visual: Kartu "Penjualan Elektronik 2024"');
  await expect(result.getByTestId('assistant-usage')).toContainText('Token masukan 5.380 (dari cache 5.200), token keluaran 420, 1 permintaan, model claude-opus-5-5.');
  await expect(result.getByTestId('assistant-problems')).toHaveCount(0);

  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ version: 2, lang: 'id', provider: 'claude', question: 'Berapa penjualan kategori Elektronik tahun 2024?' });
  expect(requests[0]!.previous).toBeUndefined();
  expect(requests[0]!.context).toBe(await context.textContent());
  expect(requests[0]!.context).not.toContain('Kopi');

  await dialog.getByTestId('assistant-apply').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const card = page.locator('[data-visual-id]').filter({ hasText: 'Penjualan Elektronik 2024' });
  await expect(card).toContainText('Rp 2,3 M');
  await expect(page.getByText('1 measure dan 1 visual ditambahkan ke laporan.')).toBeVisible();

  // Measure dan visual ditambahkan sebagai satu langkah undo.
  await page.getByTestId('undo').click();
  await expect(card).toHaveCount(0);
  await page.getByRole('navigation').getByRole('button', { name: 'Model' }).click();
  await expect(page.getByText('Penjualan Elektronik 2024')).toHaveCount(0);
  await page.getByTestId('redo').click();
  await expect(page.getByText('Penjualan Elektronik 2024').first()).toBeVisible();
});

test('literal di kolom yang salah diperbaiki dalam satu putaran; contoh nilai dikirim atas izin pengguna', async ({ page }) => {
  await openSample(page);
  const requests = await mockAssistant(page, [
    { body: proposal('Unit Kopi Terjual', 'CALCULATE([Unit Terjual], Produk[kategori] = "kopi")', 'number', 'Unit terjual kategori kopi.') },
    { body: proposal('Unit Kopi Terjual', 'CALCULATE([Unit Terjual], Produk[subkategori] = "Kopi")', 'number', 'Jumlah unit terjual untuk subkategori Kopi.') },
  ]);
  await page.getByTestId('open-assistant').click();
  const dialog = page.getByRole('dialog', { name: 'Tanya asisten' });
  await dialog.getByTestId('assistant-samples').check();
  await dialog.getByTestId('assistant-question').fill('Berapa unit kopi yang terjual?');
  // Ctrl+Enter mengirim pertanyaan.
  await dialog.getByTestId('assistant-question').press('Control+Enter');

  const result = dialog.getByTestId('assistant-result');
  await expect(result.getByTestId('assistant-value')).toHaveText('3.392');
  await expect(result.getByTestId('assistant-repaired')).toBeVisible();
  await expect(result.getByTestId('assistant-expression')).toHaveText('CALCULATE([Unit Terjual], Produk[subkategori] = "Kopi")');
  expect(requests).toHaveLength(2);
  expect(requests[0]!.context).toContain('# Sample values');
  expect(requests[0]!.context).toMatch(/Produk\[kategori\]: "/);
  expect(requests[1]!.context).toBe(requests[0]!.context);
  expect(requests[1]!.previous!.problems).toEqual(['Nilai "kopi" tidak ada di Produk[kategori]. Nilai itu ada di Produk[subkategori] dengan ejaan "Kopi".']);
  await expect(dialog.getByTestId('assistant-apply')).toBeEnabled();
});

test('usulan yang tetap gagal tidak dapat ditambahkan; galat server dijelaskan', async ({ page }) => {
  await openSample(page);
  const bad = proposal('Penjualan Salah', 'SUM(Penjualan[tidak_ada])', 'currency', 'Penjelasan.');
  await mockAssistant(page, [{ body: bad }, { body: bad }, { status: 429, body: { ok: false, code: 'rateLimited' } }]);
  await page.getByTestId('open-assistant').click();
  const dialog = page.getByRole('dialog', { name: 'Tanya asisten' });
  await dialog.getByTestId('assistant-question').fill('Berapa penjualan?');
  await dialog.getByTestId('assistant-ask').click();
  await expect(dialog.getByTestId('assistant-problems')).toContainText('Measure "Penjualan Salah":');
  await expect(dialog.getByTestId('assistant-problems')).toContainText('tidak_ada');
  await expect(dialog.getByTestId('assistant-apply')).toBeDisabled();

  await dialog.getByTestId('assistant-ask').click();
  await expect(dialog.getByTestId('assistant-error')).toHaveText('Batas permintaan Claude API (Anthropic) tercapai. Coba lagi nanti.');
});

test('status asisten: belum dikonfigurasi, dan hosting statis tanpa Functions', async ({ page }) => {
  await openSample(page);
  // Tanpa tiruan: server statis tidak mengenal /api/asisten.
  await page.getByTestId('open-assistant').click();
  const dialog = page.getByRole('dialog', { name: 'Tanya asisten' });
  await expect(dialog.getByTestId('assistant-status')).toContainText('Asisten tidak tersedia di hosting ini.');
  await dialog.getByTestId('assistant-question').fill('Berapa penjualan?');
  await expect(dialog.getByTestId('assistant-ask')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Tutup' }).last().click();

  await mockAssistant(page, [], []);
  await page.getByTestId('open-assistant').click();
  await expect(page.getByRole('dialog').getByTestId('assistant-status')).toContainText(
    'Pengelola aplikasi perlu memasang secret ANTHROPIC_API_KEY (Claude), DEEPSEEK_API_KEY (DeepSeek), atau OPENROUTER_API_KEY (model gratis OpenRouter)',
  );
});

test('dua penyedia: pilihan DeepSeek dikirim, catatan privasinya tampil, dan pilihan diingat', async ({ page }) => {
  await openSample(page);
  const requests = await mockAssistant(
    page,
    [
      {
        body: proposal(
          'Penjualan Elektronik 2024',
          'CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik", Kalender[tahun] = 2024)',
          'currency',
          'Total penjualan produk kategori Elektronik pada tahun 2024.',
          'deepseek',
          'deepseek-flash',
        ),
      },
      { status: 502, body: { ok: false, code: 'quota', provider: 'deepseek' } },
    ],
    ['claude', 'deepseek'],
    'claude',
  );
  await page.getByTestId('open-assistant').click();
  let dialog = page.getByRole('dialog', { name: 'Tanya asisten' });
  const select = dialog.getByTestId('assistant-provider');
  // Penyedia utama server dipilih selama pengguna belum pernah memilih.
  await expect(select).toHaveValue('claude');
  await expect(dialog.getByTestId('assistant-provider-note')).toHaveCount(0);
  await select.selectOption('deepseek');
  await expect(dialog.getByTestId('assistant-privacy')).toContainText('Yang dikirim ke DeepSeek API melalui server aplikasi ini');
  await expect(dialog.getByTestId('assistant-provider-note')).toContainText('data diproses dan disimpan di Republik Rakyat Tiongkok');

  await dialog.getByTestId('assistant-question').fill('Berapa penjualan kategori Elektronik tahun 2024?');
  await dialog.getByTestId('assistant-ask').click();
  const result = dialog.getByTestId('assistant-result');
  await expect(result.getByTestId('assistant-value')).toHaveText('Rp 2,3 M');
  await expect(result.getByTestId('assistant-usage')).toContainText('model deepseek-flash.');
  expect(requests[0]).toMatchObject({ version: 2, provider: 'deepseek' });

  await dialog.getByTestId('assistant-ask').click();
  await expect(dialog.getByTestId('assistant-error')).toHaveText(
    'Saldo akun DeepSeek API milik pengelola aplikasi tidak mencukupi. Pengelola perlu mengisi saldo, atau pilih penyedia lain bila tersedia.',
  );
  await dialog.getByRole('button', { name: 'Tutup' }).last().click();

  // Pilihan disimpan di browser ini dan dipakai lagi saat dialog dibuka kembali.
  await page.getByTestId('open-assistant').click();
  dialog = page.getByRole('dialog', { name: 'Tanya asisten' });
  await expect(dialog.getByTestId('assistant-provider')).toHaveValue('deepseek');
  await expect(dialog.getByTestId('assistant-provider-note')).toBeVisible();
});

test('varian gratis OpenRouter: catatan batas harian, model yang dipilih router, dan pesan batas permintaan', async ({ page }) => {
  await openSample(page);
  const requests = await mockAssistant(
    page,
    [
      {
        body: proposal(
          'Penjualan Elektronik 2024',
          'CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik", Kalender[tahun] = 2024)',
          'currency',
          'Total penjualan produk kategori Elektronik pada tahun 2024.',
          'openrouter',
          'nvidia/nemotron-3.5-super-vl:free',
        ),
      },
      { status: 429, body: { ok: false, code: 'rateLimited', message: 'Rate limit exceeded: free-models-per-day.', provider: 'openrouter' } },
    ],
    ['claude', 'deepseek', 'openrouter'],
    'openrouter',
  );
  await page.getByTestId('open-assistant').click();
  const dialog = page.getByRole('dialog', { name: 'Tanya asisten' });
  const select = dialog.getByTestId('assistant-provider');
  await expect(select).toHaveValue('openrouter');
  await expect(select.locator('option')).toHaveText(['Claude API (Anthropic)', 'DeepSeek API', 'OpenRouter (model gratis)']);
  await expect(dialog.getByTestId('assistant-privacy')).toContainText('Yang dikirim ke OpenRouter (model gratis) melalui server aplikasi ini');
  await expect(dialog.getByTestId('assistant-provider-note')).toContainText('20 permintaan per menit dan 50 per hari');

  await dialog.getByTestId('assistant-question').fill('Berapa penjualan kategori Elektronik tahun 2024?');
  await dialog.getByTestId('assistant-ask').click();
  const result = dialog.getByTestId('assistant-result');
  await expect(result.getByTestId('assistant-value')).toHaveText('Rp 2,3 M');
  await expect(result.getByTestId('assistant-usage')).toContainText('model nvidia/nemotron-3.5-super-vl:free.');
  expect(requests[0]).toMatchObject({ version: 2, provider: 'openrouter' });

  await dialog.getByTestId('assistant-ask').click();
  await expect(dialog.getByTestId('assistant-error')).toHaveText(
    'Batas permintaan OpenRouter (model gratis) tercapai. Coba lagi nanti. Rate limit exceeded: free-models-per-day.',
  );
});
