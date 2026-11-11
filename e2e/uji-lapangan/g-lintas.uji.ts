import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { AKAR, bacaJson, bacaTabel, bandingkanKolom, catat, cocokAngka, dataFile, impor, nav, nilaiKartu, pantau, pilihSlicer, siap, simpanLaporan, tambahField, tambahVisual, tidakSibuk, toasts, tutupToasts, uraiLaporan, visualSiap, buatMeasure, type OracleKolom } from './bantu';
import { ORACLE, bukaLaporan, modelSiap } from './model';

/**
 * Area G: pemeriksaan build produksi (konsol, CSP, jaringan, MIME wasm, ukuran dist) dan alur A-E ringkas
 * yang dijalankan di setiap browser yang dipilih lewat UJI_BROWSER (chromium, webkit).
 */

const K = ORACLE.konteks;

test('build produksi: tanpa galat konsol, tanpa pelanggaran CSP, tanpa permintaan ke host luar, wasm ber-MIME benar', async ({ page, browserName }) => {
  const p = pantau(page);
  const respons: Array<{ url: string; status: number; tipe: string; csp: boolean; byte: number }> = [];
  page.on('response', (r) => {
    const h = r.headers();
    respons.push({ url: new URL(r.url()).pathname, status: r.status(), tipe: h['content-type'] ?? '', csp: 'content-security-policy' in h, byte: Number(h['content-length'] ?? 0) });
  });
  const t0 = Date.now();
  await siap(page);
  const siapMs = Date.now() - t0;
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 120_000 });
  await tidakSibuk(page);
  // Buka semua halaman laporan contoh agar setiap potongan visual ikut dimuat.
  const tab = page.getByRole('tab');
  for (let i = 0; i < (await tab.count()); i++) {
    await tab.nth(i).click();
    await page.waitForTimeout(400);
    await expect(page.locator('[data-visual-id][data-status="loading"]')).toHaveCount(0, { timeout: 60_000 });
  }
  const galatVisual = await page.locator('[data-visual-id][data-status="error"]').count();
  const wasm = respons.filter((r) => /wasm/i.test(r.url));
  const versi = (await page.getByTestId('engine-status').innerText()).trim();
  catat('G', `produksi-${browserName}`, {
    siapMs,
    versi,
    jumlahPermintaan: respons.length,
    wasm,
    statusBukan200: respons.filter((r) => r.status >= 400),
    dokumenBerCsp: respons.find((r) => r.url === '/')?.csp,
    galat: p,
    galatVisual,
  });
  expect.soft(p.galatKonsol, 'galat konsol').toEqual([]);
  expect.soft(p.galatHalaman, 'galat halaman').toEqual([]);
  expect.soft(p.pelanggaranCsp, 'pelanggaran CSP').toEqual([]);
  expect.soft(p.permintaanLuar, 'permintaan ke host luar').toEqual([]);
  expect.soft(respons.filter((r) => r.status >= 400), 'respons galat').toEqual([]);
  expect.soft(respons.find((r) => r.url === '/')?.csp, 'dokumen membawa header CSP').toBe(true);
  expect.soft(wasm.length, 'berkas wasm dimuat').toBeGreaterThan(0);
  for (const w of wasm) expect.soft(w.tipe, `MIME ${w.url}`).toMatch(/application\/wasm|application\/octet-stream/);
  expect.soft(galatVisual, 'visual laporan contoh yang galat').toBe(0);
});

test('ukuran dist dan batas berkas Cloudflare Pages', () => {
  const dist = join(AKAR, 'dist');
  const berkas: Array<{ path: string; byte: number }> = [];
  const telusur = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const full = join(dir, n);
      const st = statSync(full);
      if (st.isDirectory()) telusur(full);
      else berkas.push({ path: full.slice(dist.length + 1), byte: st.size });
    }
  };
  telusur(dist);
  const total = berkas.reduce((n, b) => n + b.byte, 0);
  const terbesar = [...berkas].sort((a, b) => b.byte - a.byte).slice(0, 6);
  const js = berkas.filter((b) => b.path.endsWith('.js')).sort((a, b) => b.byte - a.byte);
  const headers = readFileSync(join(dist, '_headers'), 'utf8');
  catat('G', 'dist', { totalMb: Math.round((total / 1048576) * 10) / 10, jumlahBerkas: berkas.length, terbesar, jsUtamaKb: Math.round(js[0]!.byte / 1024) });
  expect.soft(Math.max(...berkas.map((b) => b.byte)), 'tidak ada berkas di atas 25 MiB').toBeLessThanOrEqual(25 * 1048576);
  expect.soft(headers).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect.soft(headers, "CSP tanpa 'unsafe-eval'").not.toMatch(/script-src[^;]*'unsafe-eval'/);
});

test('alur ringkas A-E', async ({ page, browserName }) => {
  test.setTimeout(420_000);
  const p = pantau(page);
  await siap(page);
  const h: Record<string, unknown> = { browser: browserName };

  // A. Impor CSV gaya Indonesia, cocokkan dengan oracle lewat laporan tersimpan.
  const oracleImpor = bacaJson<{ impor: Record<string, { baris: number; kolom: Record<string, OracleKolom> }> }>(dataFile('oracle-impor.json'));
  const f = 'a1_penjualan_titikkoma.csv';
  const hi = await impor(page, dataFile(f), { nama: 'A1' });
  expect.soft(hi.baris, 'A: jumlah baris').toBe(oracleImpor.impor[f]!.baris);
  const t = uraiLaporan((await simpanLaporan(page, { sertakanData: true })).buffer).tabel.A1!;
  const beda = Object.entries(oracleImpor.impor[f]!.kolom).flatMap(([k, o]) => bandingkanKolom(t.nilai[k], o).map((x) => `${k}: ${x}`));
  h.A = { terdeteksi: hi.terdeteksi, beda };
  expect.soft(beda, 'A: kolom vs oracle').toEqual([]);

  // B dan C. Model dibangun lewat antarmuka (atau dibuka dari jalan sebelumnya), satu measure baru.
  await page.locator('header').getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  const ya = page.getByRole('button', { name: 'Ya, lanjutkan' });
  if (await ya.isVisible().catch(() => false)) await ya.click();
  await modelSiap(page);
  const m = await buatMeasure(page, { nama: 'Nilai Bersih', ekspresi: '[Total Nilai] - CALCULATE([Total Nilai], Transaksi[qty] < 0)' });
  const o = K.semua!.tanggal.Total!;
  h.C = m;
  expect.soft(cocokAngka(m.pratinjau ?? '', (o['Total Nilai'] as number) - (o['Nilai Retur'] as number)), `C: pratinjau measure ${m.pratinjau}`).toBe(true);

  // D. Kartu, slicer, tabel; verifikasi sebelum dan sesudah slicer.
  await nav(page, 'Laporan').click();
  const kartu = await tambahVisual(page, 'card');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  const slicer = await tambahVisual(page, 'slicer');
  await tambahField(page, 'Cabang', 'pulau', 'Field');
  const tabel = await tambahVisual(page, 'table');
  await tambahField(page, 'Kategori', 'kategori', 'Kolom');
  for (const x of ['Total Nilai', 'Nilai YTD', 'YoY %', 'Porsi Total Visual']) await tambahField(page, null, x, 'Nilai');
  const kolom = await tambahVisual(page, 'column');
  await tambahField(page, 'Cabang', 'pulau', 'Sumbu');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  for (const v of [kartu, slicer, tabel, kolom]) await visualSiap(v);
  await expect(kolom.locator('[data-chart-ready="true"]')).toHaveCount(1);
  const cek = async (konteks: (typeof K)[string], label: string) => {
    const out: string[] = [];
    const nilai = await nilaiKartu(kartu);
    if (!cocokAngka(nilai, konteks.tanggal.Total!['Total Nilai'] as number)) out.push(`kartu ${nilai}`);
    const isi = await bacaTabel(tabel);
    for (const r of isi.baris) isi.kepala.slice(1).forEach((mm, i) => !cocokAngka(r[i + 1]!, (konteks.kategori[r[0]!]?.[mm] ?? null) as number | null) && out.push(`${r[0]} · ${mm}: ${r[i + 1]} vs ${konteks.kategori[r[0]!]?.[mm]}`));
    expect.soft(out, `D: ${label}`).toEqual([]);
    return out;
  };
  h.D1 = await cek(K.semua!, 'tanpa filter');
  await pilihSlicer(slicer, 'Jawa');
  h.D2 = await cek(K.pulau_jawa!, 'slicer Jawa');

  // E. Simpan dengan data, laporan baru, buka ulang, ekspor PNG dan PDF.
  const simpan = await simpanLaporan(page, { nama: 'lintas', sertakanData: true });
  await page.locator('header').getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await expect(page.getByTestId('visual-card')).toHaveCount(0);
  const pesan = await bukaLaporan(page, { name: 'lintas.nusabi.json', mimeType: 'application/json', buffer: simpan.buffer });
  expect.soft(pesan.join(' ')).toContain('Laporan lintas dimuat');
  h.E = { laporanKb: Math.round(simpan.buffer.length / 1024), setelahBuka: await cek(K.pulau_jawa!, 'setelah buka ulang (slicer Jawa tersimpan)') };
  const ekspor: Record<string, unknown> = {};
  for (const jenis of ['PNG', 'PDF'] as const) {
    await tutupToasts(page);
    await page.locator('header').getByRole('button', { name: 'File' }).click();
    const unduh = page.waitForEvent('download', { timeout: 90_000 }).catch(() => null);
    await page.getByRole('menuitem', { name: `Ekspor halaman ke ${jenis}` }).click();
    const d = await unduh;
    await tidakSibuk(page);
    const buf = d ? readFileSync(await d.path()) : null;
    ekspor[jenis] = { byte: buf?.length ?? 0, kepala: buf ? buf.subarray(0, 5).toString('latin1') : null, pesan: await toasts(page) };
    expect.soft(buf?.length ?? 0, `E: ekspor ${jenis} menghasilkan berkas`).toBeGreaterThan(10_000);
    if (buf) expect.soft(buf.subarray(0, 5).toString('latin1'), `E: tanda berkas ${jenis}`).toMatch(jenis === 'PNG' ? /PNG/ : /%PDF/);
  }
  h.ekspor = ekspor;
  h.galat = p;
  catat('G', `alur-${browserName}`, h);
  expect.soft(p.galatHalaman, 'galat halaman').toEqual([]);
  expect.soft(p.pelanggaranCsp, 'pelanggaran CSP').toEqual([]);
  expect.soft(p.permintaanLuar, 'permintaan ke host luar').toEqual([]);
});
