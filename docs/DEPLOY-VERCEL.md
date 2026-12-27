# Deploy NusaBI ke Vercel

Dokumen ini adalah alternatif `docs/DEPLOY.md` (Cloudflare Pages dengan Cloudflare Access). Build-nya sama (`npm run build`, folder `dist/`). Bedanya ada di tiga berkas di akar repo:

- `vercel.json`: pengaturan build (*preset* Vite, `npm ci`, `npm run build`, keluaran `dist`), durasi maksimum fungsi asisten (300 detik), dan header keamanan yang sama dengan `public/_headers`. Kesetaraan header kedua hosting diperiksa test unit `src/hosting.test.ts`.
- `api/asisten.ts`: Vercel Function untuk `/api/asisten`, memakai handler yang sama dengan Pages Function (`src/assistant/server/handler.ts`) dan variabel lingkungan yang sama.
- `.vercelignore`: mencegah *secret* lokal (`.env`, `.dev.vars`) serta hasil build dan data uji lokal ikut terunggah saat deploy lewat CLI.

Seperti di Cloudflare, baris data pengguna tidak pernah meninggalkan browser. Yang melewati Vercel hanya berkas aplikasi dan, bila asisten dipakai, pertanyaan beserta ringkasan model yang diteruskan fungsi ke penyedia yang dipilih.

## Sebelum memilih Vercel: ketentuan paket Hobby

Akun Vercel gratis berpaket **Hobby**. Hal berikut diperiksa dari dokumentasi dan ketentuan Vercel pada 4 Desember 2026:

- **Hanya untuk pemakaian pribadi atau nonkomersial.** Ketentuan Layanan Vercel bagian 4: "You shall only use the Services under a Hobby plan for your personal or non-commercial use." Bila NusaBI dipakai untuk pekerjaan berbayar atau untuk organisasi, paket yang sesuai adalah Pro.
- **Pemakaian konten untuk pelatihan model.** Ketentuan bagian 3 menyatakan bahwa pada paket Hobby (dan masa uji Pro) Vercel dapat memakai "Your Content" untuk melatih model AI dan membagikannya kepada pihak ketiga untuk tujuan yang sama, dengan *opt-out* lewat pengaturan akun. "Your Content" mencakup kode dan data yang diunggah atau dikirim ke layanan. Ketentuan itu tidak menyebut secara eksplisit apakah isi permintaan yang melewati fungsi termasuk di dalamnya, sehingga bila asisten dipakai, matikan pemakaian ini di pengaturan akun.
- **Perlindungan akses.** Vercel Authentication tersedia di semua paket. Cakupan bawaannya (*Standard Protection*) melindungi semua *deployment* kecuali domain produksi, sehingga URL produksi tetap publik. Cakupan **All Deployments** juga tersedia di semua paket dan melindungi domain produksi. Pengunjung harus masuk dengan akun Vercel yang memiliki akses ke proyek; akun Hobby tidak memiliki anggota tim, sehingga cara ini cocok untuk pemakaian sendiri. Mengundang rekan berdasarkan email seperti Cloudflare Access membutuhkan tim Pro, atau tetap memakai Cloudflare Pages. *Password Protection* tidak tersedia di Hobby (di Pro dikenakan 20 dolar AS per bulan per proyek).
- **Risiko tanpa perlindungan.** Bila URL produksi dibiarkan publik, siapa pun yang mengetahuinya dapat memakai `/api/asisten`: menghabiskan saldo Anthropic atau DeepSeek, atau batas harian model gratis OpenRouter. Paket Hobby menyediakan satu aturan *WAF Rate Limiting* per proyek yang dapat membatasi permintaan per alamat IP ke `/api/asisten`.
- **Batas fungsi.** Dengan Fluid Compute (aktif secara bawaan), durasi fungsi di Hobby bawaan dan maksimum 300 detik; `vercel.json` menetapkan 300 detik, sedangkan batas waktu permintaan ke DeepSeek dan OpenRouter 240 detik. Badan permintaan dan jawaban fungsi dibatasi 4,5 MB, jauh di atas batas kontrak asisten.
- **Kuota bulanan Hobby.** Antara lain 1.000.000 pemanggilan fungsi, 4 jam CPU aktif, dan 100 GB *Fast Data Transfer*. Bila terlampaui, fitur terkait berhenti sampai 30 hari berlalu, dan Vercel dapat menjeda akun Hobby. Berkas terbesar adalah wasm DuckDB (±36 MB sebelum kompresi, dalam dua potongan) yang di-*cache* browser setahun, sehingga kuota ini longgar untuk pemakaian pribadi.

## 1. Membuat proyek

### Opsi A: impor dari GitHub (disarankan)

1. Di https://vercel.com/new, pilih **Import Git Repository**, lalu repo NusaBI.
2. Pengaturan build dibaca dari `vercel.json`; tidak perlu diisi manual. *Root Directory* tetap akar repo.
3. Sebelum **Deploy**, buka **Environment Variables** dan isi variabel asisten (bagian 2) bila asisten ingin langsung aktif.
4. Setiap push ke branch produksi memicu *deployment* produksi; branch lain menjadi *preview deployment*.

### Opsi B: Vercel CLI

```bash
npx vercel link
```

```bash
npx vercel deploy
```

```bash
npx vercel deploy --prod
```

`vercel link` menghubungkan folder ke proyek (folder `.vercel/` yang dibuatnya sudah dikecualikan `.gitignore`). `vercel deploy` membuat *preview deployment*, `--prod` membuat *deployment* produksi. Batas unggah sumber lewat CLI di Hobby adalah 100 MB; berkas yang di-commit sekitar 14 MB, dan `.vercelignore` mengecualikan `dist/`, data uji, dan *secret* lokal.

## 2. Variabel lingkungan asisten

Di proyek Vercel: **Settings** → **Environment Variables**. Nama dan artinya sama dengan bagian 5 `docs/DEPLOY.md`:

| Variabel | Jenis | Keterangan |
|---|---|---|
| `ANTHROPIC_API_KEY` | *Sensitive* | Anthropic API |
| `DEEPSEEK_API_KEY` | *Sensitive* | DeepSeek API (berbayar) |
| `OPENROUTER_API_KEY` | *Sensitive* | Model gratis di OpenRouter |
| `ASSISTANT_PROVIDER` | biasa | Opsional: `anthropic`, `deepseek`, atau `openrouter` |
| `DEEPSEEK_MODEL` | biasa | Opsional |
| `OPENROUTER_MODEL` | biasa | Opsional, hanya model berakhiran `:free` |

Tandai kunci API sebagai **Sensitive** agar nilainya tidak dapat dibaca lagi dari dasbor, dan pilih lingkungan **Production** (serta **Preview** bila *preview deployment* juga perlu asisten). Dari terminal, perintah berikut menanyakan nilainya tanpa menampilkannya:

```bash
npx vercel env add OPENROUTER_API_KEY production
```

Variabel baru berlaku pada *deployment* berikutnya, jadi lakukan *redeploy* setelah mengubahnya. Jangan memberi awalan `VITE_` pada kunci: variabel berawalan itu dimasukkan Vite ke kode browser.

## 3. Mengaktifkan Vercel Authentication

**Settings** → **Deployment Protection** → **Vercel Authentication**: aktifkan, lalu pilih cakupan **All Deployments** agar domain produksi (`*.vercel.app` maupun domain kustom) ikut terlindungi. Perlindungan ini berlaku sebelum berkas apa pun dikirim, termasuk `/api/asisten`.

## 4. Uji

1. Buka URL produksi, masuk bila diminta, lalu klik **Buka laporan contoh** dan **Tanya asisten**.
2. Tanpa variabel asisten, panel menyatakan asisten belum dikonfigurasi. Dengan variabel, kirim permintaan seperti "Berapa penjualan kategori Elektronik tahun 2024?"; nilai *measure* yang dibuat agen di log aksi harus 2.276.773.950 rupiah.
3. Periksa header di tab Network browser: dokumen utama harus membawa `Content-Security-Policy` yang sama dengan `public/_headers`.

## Yang sudah dan belum diperiksa

- `vercel build` (Vercel CLI 68.6.0) dijalankan lokal dengan Node 22 pada salinan repo, tanpa akun dan tanpa deploy. Fungsi hasil build dimuat di Node lalu dipanggil langsung: GET melaporkan penyedia yang kuncinya terpasang, dan POST ke OpenRouter dengan kunci palsu ditolak OpenRouter (401) lalu dipetakan menjadi `serverAuth`. Rute header di `.vercel/output/config.json` sesuai `vercel.json`.
- Percobaan pertama menunjukkan bahwa Vercel mengompilasi `api/asisten.ts` dan modul yang diimpornya satu per satu menjadi ES module tanpa *bundling*, sehingga impor relatif tanpa ekstensi gagal dimuat (`ERR_MODULE_NOT_FOUND`). Untuk itu modul server asisten menulis impor relatifnya dengan ekstensi `.js`, dan `src/hosting.test.ts` menolak impor tanpa ekstensi di rantai impor fungsi.
- Pada build lokal, *runtime* fungsi terpilih `nodejs26.x` karena `engines` di `package.json` bernilai `>=20`. Build dan fungsi belum dijalankan di Node 26.
- Belum ada deploy ke akun Vercel mana pun, dan belum ada uji dengan kunci API asli.

## Rujukan

- Ketentuan Layanan Vercel: https://vercel.com/legal/terms
- Paket Hobby: https://vercel.com/docs/plans/hobby
- Batas dan *fair use*: https://vercel.com/docs/limits dan https://vercel.com/docs/limits/fair-use-guidelines
- Deployment Protection: https://vercel.com/docs/deployment-protection
- Vercel Authentication: https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication
- Durasi fungsi: https://vercel.com/docs/functions/configuring-functions/duration
- Batas fungsi: https://vercel.com/docs/functions/limitations
- *Runtime* Node.js: https://vercel.com/docs/functions/runtimes/node-js
- `vercel.json`: https://vercel.com/docs/project-configuration/vercel-json
- `.vercelignore`: https://vercel.com/docs/deployments/vercel-ignore
- WAF Rate Limiting: https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting
