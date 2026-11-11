import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  bacaMatriks,
  bacaTabel,
  bukti,
  catat,
  cocokAngka,
  dataGrafik,
  gantiNamaHalaman,
  nav,
  nilaiKartu,
  pantau,
  pilihSlicer,
  siap,
  tambahField,
  tambahHalaman,
  tambahVisual,
  visualSiap,
  type Pantauan,
} from './bantu';
import { ORACLE, modelSiap, type Sel } from './model';

/**
 * Area D: dashboard tiga halaman dibangun lewat antarmuka; angka setiap visual dibandingkan dengan
 * oracle setelah setiap interaksi (slicer, cross-filter, panel Filter, drill, bookmark, tombol).
 */

let p: Pantauan;
test.beforeEach(async ({ page }) => {
  p = pantau(page);
  await siap(page);
});
test.afterEach(() => {
  expect.soft(p.galatHalaman, 'galat halaman').toEqual([]);
  expect.soft(p.pelanggaranCsp, 'pelanggaran CSP').toEqual([]);
  expect.soft(p.permintaanLuar, 'permintaan ke host luar').toEqual([]);
});

const K = ORACLE.konteks;
type Konteks = (typeof K)[string];

/** Selisih tabel "kunci + measure" terhadap oracle (kunci → measure → nilai). */
function selisih(isi: { kepala: string[]; baris: string[][]; total?: string[] | null }, oracle: Record<string, Sel>, label: string): string[] {
  const out: string[] = [];
  const kolom = isi.kepala.slice(1);
  const app = new Map(isi.baris.map((r) => [r[0]!, r.slice(1)]));
  if (isi.total) app.set('Total', isi.total.slice(1));
  for (const [kunci, o] of Object.entries(oracle)) {
    const sel = app.get(kunci);
    kolom.forEach((m, i) => {
      if (!(m in o)) return;
      if (kunci === 'Total' && !isi.total) return;
      const harap = o[m] as number | null;
      const tampil = sel ? sel[i]! : '';
      if (!cocokAngka(tampil, harap)) out.push(`${label} · ${kunci} · ${m}: tampil "${tampil}", oracle ${harap}`);
    });
  }
  for (const k of app.keys()) if (!(k in oracle)) out.push(`${label} · baris tak terduga "${k}"`);
  return out;
}

interface Halaman1 {
  kartu: Locator;
  kpi: Locator;
  kolom: Locator;
  garis: Locator;
  slicer: Locator;
  tabel: Locator;
}

async function bangunHalaman1(page: Page): Promise<Halaman1> {
  await nav(page, 'Laporan').click();
  await gantiNamaHalaman(page, 'Halaman 1', 'Ringkasan');
  const kartu = await tambahVisual(page, 'card');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  const kpi = await tambahVisual(page, 'kpi');
  await tambahField(page, null, 'Nilai YTD', 'Nilai');
  await tambahField(page, null, 'Nilai Tahun Lalu', 'Target');
  const slicer = await tambahVisual(page, 'slicer');
  await tambahField(page, 'Cabang', 'pulau', 'Field');
  const kolom = await tambahVisual(page, 'column');
  await tambahField(page, 'Cabang', 'pulau', 'Sumbu');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  const garis = await tambahVisual(page, 'line');
  await tambahField(page, 'Kalender', 'Tahun-Bulan', 'Sumbu');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  const tabel = await tambahVisual(page, 'table');
  await tambahField(page, 'Kategori', 'kategori', 'Kolom');
  for (const m of ['Total Nilai', 'Jumlah Transaksi', 'Porsi Total Visual', 'Porsi dari Semua']) await tambahField(page, null, m, 'Nilai');
  for (const v of [kartu, kpi, slicer, kolom, garis, tabel]) await visualSiap(v);
  return { kartu, kpi, kolom, garis, slicer, tabel };
}

/** Memeriksa seluruh visual halaman Ringkasan terhadap satu konteks oracle. */
async function cekHalaman1(h: Halaman1, k: Konteks, label: string, opsi: { tanpaKolomPulau?: boolean } = {}): Promise<string[]> {
  const out: string[] = [];
  const total = k.tanggal.Total!;
  const kartu = await nilaiKartu(h.kartu);
  if (!cocokAngka(kartu, total['Total Nilai'] as number | null)) out.push(`${label} · kartu Total Nilai: tampil "${kartu}", oracle ${total['Total Nilai']}`);
  out.push(...selisih(await bacaTabel(h.tabel), Object.fromEntries(Object.entries(k.kategori).filter(([, v]) => v['Total Nilai'] !== null)), `${label} · tabel kategori`));
  if (!opsi.tanpaKolomPulau) {
    const g = await dataGrafik(h.kolom);
    out.push(...selisih({ kepala: g.kepala, baris: g.baris }, Object.fromEntries(Object.entries(k.pulau).filter(([key, v]) => key !== 'Total' && v['Total Nilai'] !== null)), `${label} · grafik kolom pulau`));
  }
  const l = await dataGrafik(h.garis);
  const perBulan: Record<string, Sel> = {};
  for (const [kunci, v] of Object.entries(k.tanggal)) {
    const m = kunci.match(/^(\d{4})\|(\d+)$/);
    if (m && v['Total Nilai'] !== null) perBulan[`${m[1]}-${m[2]!.padStart(2, '0')}`] = v;
  }
  out.push(...selisih({ kepala: l.kepala, baris: l.baris }, perBulan, `${label} · grafik garis bulanan`));
  return out;
}

test('dashboard tiga halaman: bangun lewat antarmuka dan verifikasi angka setelah setiap interaksi', async ({ page }) => {
  test.setTimeout(420_000);
  await modelSiap(page);
  const semuaSelisih: Record<string, string[]> = {};
  const cek = (nama: string, s: string[]) => {
    semuaSelisih[nama] = s;
    expect.soft(s, nama).toEqual([]);
  };

  // ---------------------------------------------------------------- Halaman 1: Ringkasan
  const h = await bangunHalaman1(page);
  cek('1. tanpa filter', await cekHalaman1(h, K.semua!, 'tanpa filter'));
  const kpiTeks = (await h.kpi.innerText()).replace(/\s+/g, ' ');
  catat('D', 'kpi', kpiTeks);

  // Slicer pulau = Jawa.
  await pilihSlicer(h.slicer, 'Jawa');
  cek('2. slicer pulau = Jawa', await cekHalaman1(h, K.pulau_jawa!, 'slicer Jawa'));

  // Cross-filter: klik baris "Cat" di tabel (slicer Jawa masih aktif).
  await h.tabel.locator('[role="row"]', { hasText: 'Cat' }).first().click();
  const kartuJawaCat = await nilaiKartu(h.kartu);
  cek('3. slicer Jawa + cross-filter Cat (kartu)', cocokAngka(kartuJawaCat, K.jawa_cat!.tanggal.Total!['Total Nilai'] as number) ? [] : [`kartu tampil "${kartuJawaCat}", oracle ${K.jawa_cat!.tanggal.Total!['Total Nilai']}`]);
  const gJawaCat = await dataGrafik(h.kolom);
  cek('3b. slicer Jawa + cross-filter Cat (grafik pulau)', selisih(gJawaCat, { Jawa: K.jawa_cat!.pulau.Jawa! }, 'grafik pulau'));
  // Hapus slicer: tinggal cross-filter Cat.
  await h.slicer.getByRole('button', { name: 'Hapus pilihan' }).click();
  const kartuCat = await nilaiKartu(h.kartu);
  cek('4. cross-filter Cat saja (kartu)', cocokAngka(kartuCat, K.kategori_cat!.tanggal.Total!['Total Nilai'] as number) ? [] : [`kartu tampil "${kartuCat}", oracle ${K.kategori_cat!.tanggal.Total!['Total Nilai']}`]);
  cek('4b. cross-filter Cat saja (grafik pulau)', selisih(await dataGrafik(h.kolom), Object.fromEntries(Object.entries(K.kategori_cat!.pulau).filter(([key]) => key !== 'Total')), 'grafik pulau'));
  await h.tabel.getByRole('button', { name: 'Hapus pilihan cross-filter' }).click();
  cek('5. setelah semua filter dihapus', await cekHalaman1(h, K.semua!, 'filter dihapus'));

  // Undo/redo: hapus kartu, urungkan, ulangi, urungkan.
  await h.kartu.locator('h3').click({ force: true });
  await page.keyboard.press('Delete');
  await expect(h.kartu).toHaveCount(0);
  await page.getByTestId('undo').click();
  await expect(h.kartu).toHaveCount(1);
  await page.getByTestId('redo').click();
  await expect(h.kartu).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(h.kartu).toHaveCount(1);
  cek('6. kartu setelah undo', cocokAngka(await nilaiKartu(h.kartu), K.semua!.tanggal.Total!['Total Nilai'] as number) ? [] : ['kartu berbeda setelah undo']);
  await bukti(page, 'D-halaman1');

  // ---------------------------------------------------------------- Halaman 2: Detail
  await tambahHalaman(page, 'Detail');
  const mx = await tambahVisual(page, 'matrix');
  await tambahField(page, 'Kategori', 'divisi', 'Baris');
  await tambahField(page, 'Kategori', 'kategori', 'Baris');
  await tambahField(page, 'Kalender', 'Tahun', 'Kolom');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  await visualSiap(mx);
  const isiMx = await bacaMatriks(mx);
  catat('D', 'matriks-kepala', isiMx.kepala);
  const sMx: string[] = [];
  const idx2024 = isiMx.kepala.indexOf('2024') - 1;
  const idxTotal = isiMx.kepala.indexOf('Total') - 1;
  for (const r of isiMx.baris) {
    const o24 = r.level === 1 ? K.tahun_2024!.divisi[r.label] : K.tahun_2024!.kategori[r.label];
    const oAll = r.level === 1 ? K.semua!.divisi[r.label] : K.semua!.kategori[r.label];
    if (!o24 || !oAll) {
      if (r.label !== '(Kosong)') sMx.push(`baris tak terduga ${r.label}`);
      continue;
    }
    if (!cocokAngka(r.sel[idx2024]!, o24['Total Nilai'] as number | null)) sMx.push(`${r.label} · 2024: tampil "${r.sel[idx2024]}", oracle ${o24['Total Nilai']}`);
    if (!cocokAngka(r.sel[idxTotal]!, oAll['Total Nilai'] as number | null)) sMx.push(`${r.label} · Total: tampil "${r.sel[idxTotal]}", oracle ${oAll['Total Nilai']}`);
  }
  if (!cocokAngka(isiMx.total![idxTotal]!, K.semua!.tanggal.Total!['Total Nilai'] as number)) sMx.push(`total keseluruhan: "${isiMx.total![idxTotal]}"`);
  if (!cocokAngka(isiMx.total![idx2024]!, K.tahun_2024!.tanggal.Total!['Total Nilai'] as number)) sMx.push(`total 2024: "${isiMx.total![idx2024]}"`);
  cek('7. matriks divisi > kategori × tahun (subtotal dan total)', sMx);

  // Grafik batang dengan hierarki Tahun > Bulan dan drill.
  const bar = await tambahVisual(page, 'bar');
  await tambahField(page, 'Kalender', 'Tahun', 'Sumbu');
  await tambahField(page, 'Kalender', 'Bulan', 'Sumbu');
  await tambahField(page, null, 'Jumlah Transaksi', 'Nilai');
  await visualSiap(bar);
  const tahun = await dataGrafik(bar);
  cek('8. batang level Tahun', selisih(tahun, { '2023': K.semua!.tanggal['2023']!, '2024': K.semua!.tanggal['2024']! }, 'batang tahun'));
  await bar.getByRole('button', { name: 'Tampilkan level berikutnya' }).click();
  const bulan = await dataGrafik(bar);
  catat('D', 'drill-level-berikutnya', { kepala: bulan.kepala, contoh: bulan.baris.slice(0, 4), jumlah: bulan.baris.length });
  // "Level berikutnya" menampilkan Bulan untuk semua tahun sekaligus (seperti Power BI), jadi 12 baris.
  const sBulan: string[] = [];
  for (const r of bulan.baris) {
    const a = K.semua!.tanggal[`2023|${r[0]}`]?.['Jumlah Transaksi'] as number | null | undefined;
    const b = K.semua!.tanggal[`2024|${r[0]}`]?.['Jumlah Transaksi'] as number | null | undefined;
    if (a === undefined || b === undefined) sBulan.push(`baris tak terduga ${r[0]}`);
    else if (!cocokAngka(r[r.length - 1]!, (a ?? 0) + (b ?? 0))) sBulan.push(`bulan ${r[0]}: tampil "${r[r.length - 1]}", oracle ${(a ?? 0) + (b ?? 0)}`);
  }
  if (bulan.baris.length !== 12) sBulan.push(`jumlah bulan ${bulan.baris.length} ≠ 12`);
  cek('9. batang setelah "level berikutnya" (Bulan, semua tahun)', sBulan);
  await bar.getByRole('button', { name: 'Naik satu level' }).click();
  cek('10. batang setelah naik satu level', selisih(await dataGrafik(bar), { '2023': K.semua!.tanggal['2023']!, '2024': K.semua!.tanggal['2024']! }, 'batang tahun'));

  // Panel Filter: filter halaman divisi = Peralatan.
  const tbDetail = await tambahVisual(page, 'table');
  await tambahField(page, 'Cabang', 'pulau', 'Kolom');
  for (const m of ['Total Nilai', 'Jumlah Transaksi', 'Porsi Total Visual']) await tambahField(page, null, m, 'Nilai');
  await visualSiap(tbDetail);
  await page.getByTestId('toggle-filters').click();
  await page.getByTestId('filter-add-page').selectOption({ label: 'divisi' });
  const kartuFilter = page.getByTestId('filter-section-page').getByTestId('filter-card');
  await kartuFilter.getByRole('option', { name: 'Peralatan' }).locator('input').check();
  await expect(kartuFilter.getByTestId('filter-summary')).toHaveText('Hanya Peralatan');
  cek('11. filter halaman divisi = Peralatan (tabel pulau, termasuk porsi total visual)', selisih(await bacaTabel(tbDetail), K.divisi_peralatan!.pulau, 'tabel pulau'));
  await page.getByTestId('toggle-filters').click();

  // ---------------------------------------------------------------- Halaman 3: Navigasi
  // Bookmark: slicer Jawa di halaman Ringkasan.
  await page.getByRole('tab', { name: 'Ringkasan', exact: true }).click();
  await pilihSlicer(h.slicer, 'Jawa');
  await page.getByTestId('toggle-bookmarks').click();
  await page.getByTestId('bookmark-add').click();
  const pane = page.getByTestId('bookmarks-pane');
  await expect(pane.getByTestId('bookmark-item')).toHaveCount(1);
  const namaBookmark = (await pane.getByTestId('bookmark-item').first().locator('button').first().innerText()).trim();
  await h.slicer.getByRole('button', { name: 'Hapus pilihan' }).click();
  await page.getByTestId('toggle-bookmarks').click();
  await tambahHalaman(page, 'Navigasi');
  await page.getByTestId('add-button').click();
  await page.getByLabel('Teks tombol').fill('Jawa saja');
  await page.getByTestId('btn-action').selectOption('bookmark');
  await page.getByTestId('btn-bookmark').selectOption({ label: namaBookmark });
  await page.getByTestId('add-button').click();
  await page.getByLabel('Teks tombol').fill('Ke Detail');
  await page.getByTestId('btn-action').selectOption('page');
  await page.getByTestId('btn-page').selectOption({ label: 'Detail' });
  const kartuNav = await tambahVisual(page, 'card');
  await tambahField(page, null, 'Jumlah Transaksi', 'Nilai');
  cek('12. kartu di halaman baru', cocokAngka(await nilaiKartu(kartuNav), 2500) ? [] : [`kartu ${await nilaiKartu(kartuNav)}`]);

  // Mode edit: klik tombol hanya memilih. Mode baca: tombol menjalankan aksi.
  await page.getByRole('button', { name: 'Ke Detail', exact: true }).click();
  await expect.soft(page.getByRole('tab', { name: 'Navigasi', exact: true }), 'mode edit: klik tombol tidak pindah halaman').toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('mode-read').click();
  await expect(page.getByRole('complementary', { name: 'Visualisasi' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ke Detail', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Detail', exact: true })).toHaveAttribute('aria-selected', 'true');
  cek('13. mode baca: halaman Detail masih terfilter Peralatan', selisih(await bacaTabel(tbDetail), K.divisi_peralatan!.pulau, 'tabel pulau'));
  await page.getByTestId('page-back').click();
  await expect(page.getByRole('tab', { name: 'Navigasi', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Jawa saja', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Ringkasan', exact: true })).toHaveAttribute('aria-selected', 'true');
  cek('14. bookmark lewat tombol: halaman Ringkasan dengan slicer Jawa', await cekHalaman1(h, K.pulau_jawa!, 'bookmark Jawa'));
  await page.getByTestId('mode-edit').click();
  catat('D', 'selisih', semuaSelisih);
});

test('alur utama hanya dengan keyboard', async ({ page }) => {
  await modelSiap(page);
  const catatan: Record<string, unknown> = {};
  // Tautan "lewati ke konten" adalah perhentian Tab pertama.
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press('Tab');
  catatan.tabPertama = await page.evaluate(() => document.activeElement?.textContent?.trim());
  // Berapa kali Tab sampai tombol "Tambah visual Kartu" tercapai, dan apakah fokus selalu terlihat.
  let langkah = 0;
  const tanpaCincin: string[] = [];
  for (; langkah < 120; langkah++) {
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const terlihat = cs.outlineStyle !== 'none' || cs.boxShadow !== 'none';
      return { testid: el.getAttribute('data-testid'), label: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30) ?? el.tagName, terlihat };
    });
    if (info && !info.terlihat) tanpaCincin.push(info.label);
    if (info?.testid === 'add-card') break;
    await page.keyboard.press('Tab');
  }
  catatan.tabKeTambahKartu = langkah;
  catatan.fokusTanpaIndikator = tanpaCincin;
  expect.soft(langkah, 'tombol "Tambah visual Kartu" tercapai dengan Tab').toBeLessThan(120);
  expect.soft(tanpaCincin, 'setiap perhentian Tab punya indikator fokus').toEqual([]);
  await page.keyboard.press('Enter');
  const kartu = page.getByTestId('visual-card');
  await expect(kartu).toHaveCount(1);
  // Tambah field lewat menu "+" dengan keyboard.
  const plus = page.getByTestId('field-Total Nilai').locator('..').getByRole('button', { name: /Tambahkan Total Nilai ke/ });
  await plus.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  catatan.itemMenuTerfokus = await page.evaluate(() => document.activeElement?.textContent?.trim());
  await page.keyboard.press('Enter');
  await visualSiap(kartu);
  expect.soft(cocokAngka(await nilaiKartu(kartu), K.semua!.tanggal.Total!['Total Nilai'] as number), 'kartu terisi lewat keyboard').toBe(true);
  // Slicer: tambah, isi, pilih nilai dengan Spasi.
  await page.getByTestId('add-slicer').focus();
  await page.keyboard.press('Enter');
  const plusPulau = page.getByTestId('field-pulau').locator('..').getByRole('button', { name: /Tambahkan pulau ke/ });
  await plusPulau.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const slicer = page.getByTestId('visual-slicer');
  await visualSiap(slicer);
  await slicer.getByRole('option', { name: 'Jawa', exact: true }).locator('input').focus();
  await page.keyboard.press('Space');
  await expect(async () => expect(cocokAngka(await nilaiKartu(kartu), K.pulau_jawa!.tanggal.Total!['Total Nilai'] as number)).toBe(true)).toPass({ timeout: 15_000 });
  // Hapus dengan Delete, urungkan dengan Ctrl+Z (memindahkan dengan panah diuji terpisah: T24).
  await kartu.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect(kartu).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(kartu).toHaveCount(1);
  // Simpan dengan Ctrl+S, tutup dialog dengan Escape, fokus kembali.
  await page.keyboard.press('Control+s');
  await expect(page.getByRole('dialog')).toBeVisible();
  catatan.fokusDialog = await page.evaluate(() => document.activeElement?.id);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Mode baca lewat keyboard.
  await page.getByTestId('mode-read').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('mode-read')).toHaveAttribute('aria-pressed', 'true');
  catat('D', 'keyboard', catatan);
});

test('bahasa Inggris: label antarmuka dan format angka', async ({ page }) => {
  await modelSiap(page);
  const h = await bangunHalaman1(page);
  await page.locator('#lang-select').selectOption('en');
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Report' })).toBeVisible();
  const kartu = await nilaiKartu(h.kartu);
  expect.soft(kartu, 'format angka en-US di kartu').toBe('5,663,517,615');
  const tabel = await bacaTabel(h.tabel);
  expect.soft(tabel.total![0], 'baris total berbahasa Inggris').toBe('Total');
  const cat = tabel.baris.find((r) => r[0] === 'Cat')!;
  expect.soft(Number(cat[1]!.replace(/,/g, '')), 'nilai Cat dalam format en-US').toBe(K.semua!.kategori.Cat!['Total Nilai']);
  // Sisa teks Indonesia pada kerangka antarmuka (di luar nama tabel, kolom, dan measure buatan pengguna).
  const teks = await page.evaluate(() => {
    const ambil = (sel: string) => Array.from(document.querySelectorAll(sel)).map((e) => [e.textContent?.trim() ?? '', e.getAttribute('aria-label') ?? '', e.getAttribute('title') ?? '', e.getAttribute('placeholder') ?? ''].join(' | '));
    return [...ambil('header button, header select, nav button, aside h2, aside h3, aside label, aside button, [role="tablist"] button, aside p')].join('\n');
  });
  // "Nilai" dan "Semua" tidak dicari karena dipakai nama measure uji (Total Nilai, Porsi dari Semua).
  const sisa = [...new Set(teks.match(/\b(Tambah|Hapus|Simpan|Laporan|Halaman|Visualisasi|Sumbu|Pilih|Seret|Cari|Judul|Urungkan|Ulangi|Baca|Ganti|Kosong)\b/g) ?? [])];
  const kpi = (await h.kpi.innerText()).replace(/\s+/g, ' ');
  const sl = (await h.slicer.innerText()).replace(/\s+/g, ' ');
  await page.getByRole('navigation').getByRole('button', { name: 'Data' }).click();
  const data = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 600);
  await page.getByRole('navigation').getByRole('button', { name: 'Model' }).click();
  const model = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 700);
  catat('D', 'inggris', { kartu, sisa, kpi, sl, data, model });
  await bukti(page, 'D-inggris');
  expect.soft(sisa, 'kata Indonesia yang tersisa di kerangka antarmuka').toEqual([]);
  expect.soft(kpi, 'KPI berbahasa Inggris').toMatch(/target/i);
  await page.locator('#lang-select').selectOption('id');
});

test('tema gelap, jendela sempit 1280x720, dan jendela lebar 1920x1080', async ({ page }) => {
  await modelSiap(page);
  const h = await bangunHalaman1(page);
  const hasil: Record<string, unknown> = {};
  const ukur = async (label: string) => {
    for (const v of Object.values(h)) await visualSiap(v);
    const info = await page.evaluate(() => {
      const luber = document.documentElement.scrollWidth > window.innerWidth;
      const header = document.querySelector('header')!;
      const terpotong = Array.from(header.querySelectorAll('button, select')).filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < 0);
      }).map((e) => e.getAttribute('aria-label') ?? e.textContent?.trim() ?? e.id);
      const kanvas = document.getElementById('report-canvas-export')?.parentElement?.getBoundingClientRect();
      const panel = Array.from(document.querySelectorAll('aside')).map((a) => Math.round(a.getBoundingClientRect().width));
      return { luber, terpotong, lebarKanvas: kanvas ? Math.round(kanvas.width) : null, panel, headerScroll: header.scrollWidth > header.clientWidth };
    });
    const kartuTeks = (await h.kartu.innerText()).replace(/\s+/g, ' ');
    hasil[label] = { ...info, kartuTeks };
    expect.soft(info.luber, `${label}: halaman tidak meluber mendatar`).toBe(false);
    expect.soft(info.terpotong, `${label}: kontrol header terpotong`).toEqual([]);
    expect.soft(info.lebarKanvas ?? 0, `${label}: lebar kanvas laporan`).toBeGreaterThan(480);
    expect.soft(cocokAngka(await nilaiKartu(h.kartu), K.semua!.tanggal.Total!['Total Nilai'] as number), `${label}: angka kartu`).toBe(true);
  };
  await ukur('1440x900 terang');
  await page.getByRole('button', { name: 'Ganti tema terang/gelap' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await ukur('1440x900 gelap');
  // Kontras teks kartu dan sel tabel terhadap latarnya di tema gelap.
  const kontras = await page.evaluate(() => {
    const lum = (c: string) => {
      const m = c.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * m[0]! + 0.7152 * m[1]! + 0.0722 * m[2]!;
    };
    const latar = (el: Element): string => {
      let e: Element | null = el;
      while (e) {
        const bg = getComputedStyle(e).backgroundColor;
        if (bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) return bg;
        e = e.parentElement;
      }
      return 'rgb(255,255,255)';
    };
    const rasio = (el: Element) => {
      const a = lum(getComputedStyle(el).color);
      const b = lum(latar(el));
      return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
    };
    const pilih = ['[data-testid="visual-card"] span.truncate', '[data-testid="card-label"]', '[data-testid="visual-table"] [role="cell"]', '[data-testid="visual-slicer"] label', '[data-testid="visual-column"] h3', 'aside h2'];
    return Object.fromEntries(pilih.map((s) => [s, document.querySelector(s) ? rasio(document.querySelector(s)!) : null]));
  });
  hasil.kontrasGelap = kontras;
  for (const [sel, r] of Object.entries(kontras)) if (r !== null) expect.soft(r, `kontras tema gelap ${sel}`).toBeGreaterThanOrEqual(4.5);
  await bukti(page, 'D-gelap');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(500);
  await ukur('1280x720 gelap');
  await bukti(page, 'D-1280');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(500);
  await ukur('1920x1080 gelap');
  catat('D', 'tema-viewport', hasil);
});

test('[T24] memindahkan visual dengan tombol panah tidak membuat aplikasi macet', async ({ page }) => {
  await modelSiap(page);
  await nav(page, 'Laporan').click();
  const kartu = await tambahVisual(page, 'card');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  const slicer = await tambahVisual(page, 'slicer');
  await tambahField(page, 'Cabang', 'pulau', 'Field');
  await visualSiap(kartu);
  await visualSiap(slicer);
  const petunjuk = await page.locator('#canvas-keyboard-hint').textContent().catch(() => null);
  await kartu.focus();
  await page.keyboard.press('Enter');
  const sebelum = await kartu.boundingBox();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(800);
  const masihAda = await page.getByTestId('visual-card').count();
  const isiHalaman = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
  await bukti(page, 'T24');
  const sesudah = masihAda ? await kartu.boundingBox() : null;
  catat('D', 'T24', { petunjuk, sebelum, sesudah, masihAda, isiHalaman, galat: p.galatHalaman });
  expect.soft(p.galatHalaman, 'tanpa galat React').toEqual([]);
  expect.soft(masihAda, 'kartu masih tampil setelah digeser').toBe(1);
  expect.soft((sesudah?.x ?? 0) > (sebelum?.x ?? 0), 'kartu bergeser ke kanan').toBe(true);
  p.galatHalaman.length = 0;
});
