import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { BESAR, bacaJson, catat, cocokAngka, nav, nilaiKartu, pantau, pilihSlicer, siap, simpanLaporan, tambahField, tambahVisual, tidakSibuk, toasts, tutupToasts, visualSiap } from './bantu';

/**
 * Area F: skala dan performa. Data dibuat oleh scripts/uji-lapangan/bangkit_besar.py ke
 * uji-data/generated/ (tidak di-commit). Ukuran dipilih lewat UJI_BARIS (bawaan 200k,1jt,3jt);
 * ukuran yang berkasnya tidak ada dilewati. Angka kunci tetap dibandingkan dengan oracle.
 */

interface OracleBesar {
  baris: number;
  total_nilai: number;
  csv_byte?: number;
  parquet_byte?: number;
  per_pulau: Record<string, { nilai: number; baris: number }>;
}
const ORACLE_PATH = join(BESAR, 'oracle-besar.json');
const ORACLE = existsSync(ORACLE_PATH) ? bacaJson<Record<string, OracleBesar>>(ORACLE_PATH) : {};
const UKURAN = (process.env.UJI_BARIS ?? '200k,1jt,3jt').split(',').map((s) => s.trim());

/** Jumlah memori (RSS, MB) seluruh proses browser yang sedang berjalan. */
function rssBrowserMb(): number {
  try {
    const out = execSync("ps -eo rss=,args= | grep -E 'chrom|headless_shell|WebKit|MiniBrowser' | grep -v grep", { encoding: 'utf8' });
    return Math.round(out.split('\n').reduce((n, l) => n + (Number(l.trim().split(/\s+/)[0]) || 0), 0) / 1024);
  } catch {
    return 0;
  }
}

async function pasangPengukur(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __lt: number[]; __jeda: number; __terakhir: number };
    w.__lt = [];
    w.__jeda = 0;
    w.__terakhir = performance.now();
    try {
      new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__lt.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] });
    } catch {
      /* WebKit tidak mendukung longtask */
    }
    // Detak 50 ms: jeda terpanjang menunjukkan berapa lama thread utama tidak merespons.
    setInterval(() => {
      const now = performance.now();
      w.__jeda = Math.max(w.__jeda, now - w.__terakhir - 50);
      w.__terakhir = now;
    }, 50);
  });
}

async function ambilPengukur(page: Page): Promise<{ tugasPanjang: number; tugasTerpanjangMs: number; jedaTerpanjangMs: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { __lt: number[]; __jeda: number; __terakhir: number };
    const r = { tugasPanjang: w.__lt.length, tugasTerpanjangMs: Math.max(0, ...w.__lt), jedaTerpanjangMs: Math.round(w.__jeda) };
    w.__lt = [];
    w.__jeda = 0;
    w.__terakhir = performance.now();
    return r;
  });
}

async function heapMb(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return m ? Math.round(m.usedJSHeapSize / 1048576) : null;
  });
}

const detik = (ms: number) => Math.round(ms / 100) / 10;

for (const kunci of UKURAN) {
  const o = ORACLE[kunci];
  const csv = join(BESAR, `penjualan_${kunci}.csv`);
  test(`CSV ${kunci} baris: impor, kartu pertama, slicer, gulir grid, simpan`, async ({ page, browserName }) => {
    test.skip(!o || !existsSync(csv), `berkas ${csv} tidak ada (jalankan bangkit_besar.py)`);
    test.setTimeout(900_000);
    const p = pantau(page);
    const st = { macet: false };
    page.on('crash', () => (st.macet = true));
    await pasangPengukur(page);
    await siap(page);
    const h: Record<string, unknown> = { ukuran: kunci, browser: browserName, baris: o!.baris, csvMb: Math.round(o!.csv_byte! / 1048576) };
    h.rssAwalMb = rssBrowserMb();

    // Pratinjau dan impor.
    let t = Date.now();
    await page.getByTestId('import-input').setInputFiles(csv);
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('table, [role="alert"]').first()).toBeVisible({ timeout: 600_000 });
    h.pratinjauDetik = detik(Date.now() - t);
    h.galatPratinjau = (await dialog.locator('[role="alert"]').count()) ? await dialog.locator('[role="alert"]').first().innerText() : null;
    await dialog.getByLabel('Nama tabel').fill('Penjualan');
    await ambilPengukur(page);
    t = Date.now();
    await page.getByTestId('import-confirm').click();
    const gagal = page.locator('[role="status"][aria-live="polite"] p', { hasText: /^Impor gagal/ });
    await expect(async () => expect(st.macet || (await dialog.count()) === 0 || (await gagal.count()) > 0).toBe(true)).toPass({ timeout: 800_000, intervals: [250] });
    h.imporDetik = detik(Date.now() - t);
    h.macet = st.macet;
    if (st.macet) {
      h.rssSetelahMacetMb = rssBrowserMb();
      catat('F', `csv-${kunci}`, h);
      expect.soft(st.macet, `tab macet (crash) saat mengimpor ${kunci} baris tanpa pesan`).toBe(false);
      return;
    }
    await tidakSibuk(page, 300_000);
    h.pesanImpor = await toasts(page);
    h.saatImpor = await ambilPengukur(page);
    h.rssSetelahImporMb = rssBrowserMb();
    h.heapSetelahImporMb = await heapMb(page);
    if (await dialog.count()) {
      catat('F', `csv-${kunci}`, h);
      expect.soft((h.pesanImpor as string[]).join(' '), `impor ${kunci} gagal dengan pesan yang jelas`).toMatch(/memori|terlalu besar|memory/i);
      return;
    }
    expect.soft((h.pesanImpor as string[]).join(' ')).toContain(`${o!.baris.toLocaleString('id-ID')} baris`);

    // Kartu pertama.
    await nav(page, 'Laporan').click();
    t = Date.now();
    const kartu = await tambahVisual(page, 'card');
    await tambahField(page, 'Penjualan', 'nilai', 'Nilai');
    await visualSiap(kartu, 300_000);
    h.kartuPertamaDetik = detik(Date.now() - t);
    const total = await nilaiKartu(kartu);
    expect.soft(cocokAngka(total, o!.total_nilai), `total nilai ${total} vs oracle ${o!.total_nilai}`).toBe(true);

    // Halaman dengan lima visual, lalu klik slicer.
    const kolom = await tambahVisual(page, 'column');
    await tambahField(page, 'Penjualan', 'pulau', 'Sumbu');
    await tambahField(page, 'Penjualan', 'nilai', 'Nilai');
    const garis = await tambahVisual(page, 'line');
    await tambahField(page, 'Penjualan', 'tanggal', 'Sumbu');
    await tambahField(page, 'Penjualan', 'nilai', 'Nilai');
    const tabel = await tambahVisual(page, 'table');
    await tambahField(page, 'Penjualan', 'kota', 'Kolom');
    await tambahField(page, 'Penjualan', 'nilai', 'Nilai');
    await tambahField(page, 'Penjualan', 'qty', 'Nilai');
    const slicer = await tambahVisual(page, 'slicer');
    await tambahField(page, 'Penjualan', 'pulau', 'Field');
    for (const v of [kolom, garis, tabel, slicer]) await visualSiap(v, 300_000);
    await ambilPengukur(page);
    const waktuSlicer: number[] = [];
    for (const pulau of ['Jawa', 'Sumatera']) {
      t = Date.now();
      await pilihSlicer(slicer, pulau);
      await expect(async () => expect(cocokAngka(await nilaiKartu(kartu), pulau === 'Jawa' ? o!.per_pulau.Jawa!.nilai : o!.per_pulau.Jawa!.nilai + o!.per_pulau.Sumatera!.nilai)).toBe(true)).toPass({ timeout: 300_000, intervals: [50] });
      for (const v of [kolom, garis, tabel]) await visualSiap(v, 300_000);
      waktuSlicer.push(Date.now() - t);
    }
    h.slicerMs = waktuSlicer;
    h.saatSlicer = await ambilPengukur(page);

    // Gulir grid data ke baris terakhir.
    await nav(page, 'Data').click();
    const grid = page.getByTestId('data-grid');
    await expect(grid.locator('[role="row"][aria-rowindex="2"] [role="gridcell"]').first()).not.toHaveText('');
    t = Date.now();
    await grid.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    const terakhir = grid.locator(`[role="row"][aria-rowindex="${o!.baris + 1}"]`);
    let gulirOk = true;
    await expect(terakhir.locator('[role="gridcell"]').first()).toHaveText(String(o!.baris), { timeout: 60_000 }).catch(() => (gulirOk = false));
    h.gulirKeAkhirMs = Date.now() - t;
    h.gulirSampaiBarisTerakhir = gulirOk;
    if (!gulirOk) h.barisTerbawahTampil = await grid.locator('[role="row"][aria-rowindex]').last().getAttribute('aria-rowindex');
    expect.soft(gulirOk, `[T28] grid dapat digulir sampai baris ${o!.baris}`).toBe(true);

    // Simpan dengan data tertanam (bawaan aktif sampai 2 juta baris).
    await tutupToasts(page);
    t = Date.now();
    try {
      const s = await simpanLaporan(page, { nama: `skala-${kunci}`, sertakanData: o!.baris <= 2_000_000 });
      h.simpanDetik = detik(Date.now() - t);
      h.laporanMb = Math.round((s.buffer.length / 1048576) * 10) / 10;
      h.simpanDenganData = o!.baris <= 2_000_000;
    } catch (e) {
      h.simpanGalat = String(e).slice(0, 200);
    }
    h.pesanSimpan = await toasts(page);
    h.rssAkhirMb = rssBrowserMb();
    h.heapAkhirMb = await heapMb(page);
    h.galat = { konsol: p.galatKonsol.slice(0, 3), halaman: p.galatHalaman.slice(0, 3) };
    catat('F', `csv-${kunci}`, h);
    expect.soft(p.galatHalaman, 'galat halaman').toEqual([]);
  });
}

test.describe('Parquet (CSP dilewati karena T01)', () => {
  test.use({ bypassCSP: true });
  // Playwright tidak dapat melonggarkan larangan eval CSP di WebKit, jadi bagian ini hanya berjalan di Chromium.
  test.skip(({ browserName }) => browserName !== 'chromium', 'pelonggaran CSP untuk eval hanya tersedia di Chromium');
  for (const kunci of ['200k', '1jt']) {
    const pq = join(BESAR, `penjualan_${kunci}.parquet`);
    test(`Parquet ${kunci} baris: impor dan total`, async ({ page }) => {
      const o = ORACLE[kunci];
      test.skip(!o || !existsSync(pq), `berkas ${pq} tidak ada`);
      test.setTimeout(600_000);
      const st = { macet: false };
      page.on('crash', () => (st.macet = true));
      await pasangPengukur(page);
      await siap(page);
      const h: Record<string, unknown> = { ukuran: kunci, parquetMb: Math.round((o!.parquet_byte! / 1048576) * 10) / 10 };
      let t = Date.now();
      await page.getByTestId('import-input').setInputFiles(pq);
      const dialog = page.getByRole('dialog');
      await expect(async () => expect(st.macet || (await dialog.locator('table, [role="alert"]').count()) > 0).toBe(true)).toPass({ timeout: 500_000, intervals: [250] });
      h.pratinjauDetik = detik(Date.now() - t);
      h.saatPratinjau = st.macet ? null : await ambilPengukur(page);
      if (!st.macet) {
        await dialog.getByLabel('Nama tabel').fill('Penjualan');
        t = Date.now();
        await page.getByTestId('import-confirm').click();
        const gagal = page.locator('[role="status"][aria-live="polite"] p', { hasText: /^Impor gagal/ });
        await expect(async () => expect(st.macet || (await dialog.count()) === 0 || (await gagal.count()) > 0).toBe(true)).toPass({ timeout: 500_000, intervals: [250] });
        h.imporDetik = detik(Date.now() - t);
      }
      h.macet = st.macet;
      if (!st.macet) {
        h.pesan = await toasts(page);
        h.saatImpor = await ambilPengukur(page);
        h.heapMb = await heapMb(page);
      }
      h.rssMb = rssBrowserMb();
      catat('F', `parquet-${kunci}`, h);
      expect.soft(st.macet, `tab macet saat mengimpor Parquet ${kunci}`).toBe(false);
      if (!st.macet) expect.soft((h.pesan as string[]).join(' ')).toContain(`${o!.baris.toLocaleString('id-ID')} baris`);
    });
  }
});

test('[T01] Parquet di bawah CSP produksi', async ({ page }) => {
  const pq = join(BESAR, 'penjualan_200k.parquet');
  test.skip(!existsSync(pq), 'berkas Parquet tidak ada');
  test.setTimeout(300_000);
  await siap(page);
  await page.getByTestId('import-input').setInputFiles(pq);
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('table, [role="alert"]').first()).toBeVisible({ timeout: 200_000 });
  await page.getByTestId('import-confirm').click();
  const gagal = page.locator('[role="status"][aria-live="polite"] p', { hasText: /^Impor gagal/ });
  await expect(async () => expect((await dialog.count()) === 0 || (await gagal.count()) > 0).toBe(true)).toPass({ timeout: 200_000 });
  const pesan = await toasts(page);
  catat('F', 'T01-parquet', pesan);
  expect.soft(pesan.join(' '), 'impor Parquet berhasil di build produksi').toContain('200.000 baris');
});

test('simpan 3 juta baris dengan data tertanam (kotak centang diaktifkan pengguna)', async ({ page }) => {
  const csv = join(BESAR, 'penjualan_3jt.csv');
  test.skip(!existsSync(csv), 'berkas 3 juta baris tidak ada');
  test.setTimeout(900_000);
  const st = { macet: false };
  page.on('crash', () => (st.macet = true));
  await pasangPengukur(page);
  await siap(page);
  await page.getByTestId('import-input').setInputFiles(csv);
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('table').first()).toBeVisible({ timeout: 300_000 });
  await page.getByTestId('import-confirm').click();
  await expect(dialog).toHaveCount(0, { timeout: 600_000 });
  await tidakSibuk(page, 300_000);
  await tutupToasts(page);
  await page.locator('header').getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Simpan laporan…' }).click();
  const simpan = page.getByRole('dialog');
  const kotak = simpan.getByRole('checkbox', { name: /Sertakan data di dalam file/ });
  const h: Record<string, unknown> = { bawaanSertakanData: await kotak.isChecked(), teksDialog: (await simpan.innerText()).replace(/\s+/g, ' ').slice(0, 400) };
  await kotak.check();
  await ambilPengukur(page);
  const t = Date.now();
  const unduh = page.waitForEvent('download', { timeout: 600_000 }).catch(() => null);
  await page.getByTestId('save-confirm').click();
  const selesai = page.locator('[role="status"][aria-live="polite"] p', { hasText: /Laporan disimpan|Gagal menyimpan/ });
  await expect(async () => expect(st.macet || (await selesai.count()) > 0).toBe(true)).toPass({ timeout: 700_000, intervals: [500] });
  h.simpanDetik = detik(Date.now() - t);
  h.macet = st.macet;
  if (!st.macet) {
    h.pesan = await toasts(page);
    h.saatSimpan = await ambilPengukur(page);
    const d = await Promise.race([unduh, new Promise<null>((r) => setTimeout(() => r(null), 5_000))]);
    if (d) {
      const { statSync } = await import('node:fs');
      h.laporanMb = Math.round(statSync(await d.path()).size / 1048576);
    }
  }
  h.rssMb = rssBrowserMb();
  catat('F', 'simpan-3jt-tertanam', h);
  expect.soft(st.macet, 'tab macet saat menyimpan 3 juta baris dengan data tertanam').toBe(false);
  if (!st.macet) {
    expect.soft((h.pesan as string[]).join(' '), 'simpan berhasil atau gagal dengan pesan yang jelas').toMatch(/Laporan disimpan|Gagal menyimpan: .*(memori|besar|ukuran)/i);
    const lt = (h.saatSimpan as { tugasTerpanjangMs: number }).tugasTerpanjangMs;
    expect.soft(lt, `[T29] thread utama tidak terblokir lama saat menyimpan (tugas terpanjang ${lt} ms)`).toBeLessThan(2_000);
  }
});
