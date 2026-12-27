# Deploy NusaBI ke Cloudflare Pages dengan Cloudflare Access

NusaBI adalah aplikasi statis: hasil `npm run build` (folder `dist/`) dapat disajikan oleh hosting statis mana pun. Satu-satunya bagian server adalah asisten bahasa alami yang opsional, berupa satu Cloudflare Pages Function di `functions/api/asisten.ts`. Dokumen ini menjelaskan deploy ke **Cloudflare Pages**, pembatasan akses berbasis undangan email dengan **Cloudflare Access** (bagian dari Cloudflare Zero Trust), dan pengaktifan asisten. Deploy ke **Vercel** dijelaskan di `docs/DEPLOY-VERCEL.md`; asisten di sana memakai Vercel Function `api/asisten.ts` dengan handler dan variabel yang sama.

Karena seluruh pengolahan data terjadi di browser, server hanya menyajikan file aplikasi. Baris data yang diimpor pengguna tidak pernah dikirim ke Cloudflare maupun ke server lain. Bila asisten diaktifkan, pertanyaan pengguna dan ringkasan model (nama tabel dan kolom, tipe, jumlah baris, relasi, dan *measure*) dikirim lewat Function itu ke penyedia yang dipilih, yaitu Anthropic API, DeepSeek API, atau model gratis di OpenRouter, hanya saat pengguna bertanya (rincian di bagian 5).

## Mengapa Cloudflare Access, bukan password di aplikasi

Password yang diperiksa oleh JavaScript di browser tidak aman: kode dan file aplikasi tetap dapat diunduh siapa saja yang mengetahui URL-nya. Cloudflare Access memeriksa identitas **sebelum** file apa pun dikirim, termasuk berkas wasm dan dataset contoh. Autentikasi di dalam aplikasi (mis. akun, berbagi laporan per pengguna) dirancang sebagai fase terpisah dan membutuhkan *backend*.

## 1. Persiapan

- Akun Cloudflare dengan Cloudflare Pages dan Zero Trust aktif (paket gratis Zero Trust mencakup hingga 50 pengguna).
- Repo NusaBI di GitHub atau GitLab.
- Node.js 20+ bila build dilakukan secara lokal.

## 2. Build

```bash
npm ci
```

```bash
npm run build
```

Isi `dist/` yang relevan:

- `index.html` dan `assets/` (JS, CSS, CSV contoh, potongan `duckdb-eh-*.wasm.partN`).
- `_headers`: CSP dan header keamanan yang dibaca otomatis oleh Cloudflare Pages.

Pages Function asisten tidak ada di `dist/`. Cloudflare Pages menyusunnya sendiri dari folder `functions/` di akar repo, baik pada build Git (Opsi A) maupun saat `wrangler pages deploy` dijalankan dari akar repo (Opsi B).

Cloudflare Pages menolak file > 25 MiB. Berkas wasm DuckDB (±36 MB) sudah dipecah otomatis menjadi potongan ≤ 20 MiB saat build, jadi tidak perlu langkah tambahan.

Uji hasil build secara lokal dengan header produksi:

```bash
node scripts/serve-dist.mjs 4173
```

## 3. Membuat proyek Cloudflare Pages

### Opsi A: terhubung ke Git (disarankan)

1. Di dasbor Cloudflare, buka **Workers & Pages**, buat aplikasi baru jenis **Pages**, lalu hubungkan ke repo NusaBI.
2. Pengaturan build:
   - *Framework preset*: None (atau Vite)
   - *Build command*: `npm run build`
   - *Build output directory*: `dist`
   - *Environment variable*: `NODE_VERSION` = `22`
3. Simpan. Setiap push ke branch produksi (`main`) memicu deploy; branch lain menjadi *preview deployment* dengan URL tersendiri. Folder `functions/` disusun otomatis menjadi Pages Function `/api/asisten`.

### Opsi B: unggah hasil build dengan Wrangler

```bash
npx wrangler pages project create nusabi --production-branch main
```

```bash
npx wrangler pages deploy dist --project-name nusabi
```

Jalankan perintah di atas dari akar repo agar Wrangler menemukan folder `functions/` (Wrangler mencari `./functions` relatif terhadap direktori kerja). Setelah deploy pertama, aplikasi tersedia di `https://nusabi.pages.dev` (nama dapat berbeda bila sudah dipakai). Domain kustom dapat ditambahkan di tab **Custom domains** proyek.

## 4. Memasang Cloudflare Access (undangan berbasis email)

Langkah berikut membuat aplikasi Access yang melindungi seluruh domain NusaBI dan hanya mengizinkan alamat email yang diundang. Nama menu di dasbor dapat sedikit berbeda dari waktu ke waktu; rujukan resmi ada di bagian "Rujukan".

1. **Aktifkan metode login One-time PIN.** Di dasbor Zero Trust, buka pengaturan *Authentication* dan pastikan **One-time PIN** tersedia sebagai *login method*. Pengguna akan menerima kode sekali pakai ke emailnya; tidak perlu akun Google/Microsoft. (Penyedia identitas lain seperti Google Workspace atau Microsoft Entra ID juga dapat dipakai.)
2. **Buat aplikasi Access.** Di **Access → Applications**, tambahkan aplikasi jenis **Self-hosted** dengan:
   - *Application name*: `NusaBI`
   - *Domain*: domain produksi, mis. `nusabi.pages.dev` atau domain kustom Anda.
   - *Session duration*: mis. 24 jam.
3. **Buat kebijakan (policy) undangan.**
   - *Action*: **Allow**
   - *Include*: **Emails** → daftar alamat email yang diundang, mis. `analis1@kantor.go.id`, `analis2@kantor.go.id`. Untuk satu organisasi dapat memakai **Emails ending in** `@kantor.go.id`.
   - Simpan kebijakan dan aplikasi.
4. **Lindungi juga preview deployment.** URL *preview* berbentuk `<hash>.nusabi.pages.dev`. Di pengaturan proyek Pages terdapat opsi untuk mengaktifkan kebijakan Access bagi *preview deployment*; aktifkan agar branch percobaan tidak terbuka untuk umum. Alternatifnya, tambahkan domain `*.nusabi.pages.dev` ke aplikasi Access yang sama.
5. **Uji.** Buka URL aplikasi di jendela penyamaran. Anda harus diarahkan ke halaman login Cloudflare Access; setelah memasukkan email yang diundang dan kode PIN, NusaBI terbuka. Email yang tidak diundang ditolak.

Pemeriksaan cepat dari terminal (tanpa sesi login, permintaan harus dialihkan ke Access, bukan mengembalikan HTML aplikasi):

```bash
curl -sI https://nusabi.pages.dev/ | head -5
```

## 5. Mengaktifkan asisten bahasa alami (opsional)

Asisten (**Tanya asisten** di header) membutuhkan sedikitnya satu kunci API penyedia model bahasa sebagai *secret* proyek Pages. Tanpa kunci apa pun, panel asisten menyatakan asisten belum dikonfigurasi dan fitur lain tetap berjalan. Setiap langkah agen adalah satu permintaan ke penyedia, sehingga satu permintaan pengguna (mis. menyusun satu halaman) dapat memakai beberapa permintaan; baris pemakaian di panel menyebut jumlahnya.

| Penyedia | *Secret* | Model | Catatan |
|---|---|---|---|
| Anthropic API | `ANTHROPIC_API_KEY` | konstanta `ANTHROPIC_MODEL` di `src/assistant/server/anthropic.ts` | *Structured outputs* dengan skema, *refusal fallback* sisi server |
| DeepSeek API | `DEEPSEEK_API_KEY` | `deepseek-flash` (dapat diganti dengan variabel `DEEPSEEK_MODEL`) | Mode JSON tanpa skema; jauh lebih murah, tetapi tidak gratis (bagian 5.2) |
| OpenRouter (model gratis) | `OPENROUTER_API_KEY` | `openrouter/free`, router yang memilih satu model gratis per permintaan (dapat disematkan dengan variabel `OPENROUTER_MODEL`, hanya model berakhiran `:free`) | Gratis dengan batas 50 permintaan per hari; mutu jawaban berbeda antarmodel (bagian 5.3) |

Bila lebih dari satu kunci terpasang, dialog menampilkan pilihan **Penyedia AI**. Pilihan pengguna disimpan di browser masing-masing; sebelum pengguna memilih, dipakai penyedia utama, yaitu nilai variabel `ASSISTANT_PROVIDER` (`anthropic`, `deepseek`, atau `openrouter`) bila kuncinya terpasang, selain itu penyedia pertama yang kuncinya terpasang menurut urutan Anthropic, DeepSeek, OpenRouter. Tidak ada peralihan otomatis antarpenyedia: bila penyedia yang dipilih gagal, pesan galatnya ditampilkan dan pengguna dapat memilih penyedia lain, sehingga data tidak pernah terkirim ke penyedia yang tidak dipilih pengguna.

### 5.1 Anthropic API

1. **Buat kunci API** di Anthropic Console (https://console.anthropic.com/settings/keys). Sebaiknya pakai kunci khusus NusaBI di *workspace* tersendiri dengan batas pengeluaran, agar pemakaian mudah dipantau dan kunci mudah dicabut.
2. **Simpan sebagai *secret***. Di dasbor Cloudflare, buka proyek Pages → **Settings** → **Variables and Secrets** → **Add**, pilih jenis **Secret**, isi nama `ANTHROPIC_API_KEY` dan nilainya, untuk lingkungan **Production** (dan **Preview** bila *preview deployment* juga perlu asisten). Dari terminal, perintah berikut menanyakan nilainya tanpa menampilkannya:

```bash
npx wrangler pages secret put ANTHROPIC_API_KEY --project-name nusabi
```

### 5.2 DeepSeek API

DeepSeek API berbayar per token dengan saldo prabayar. Halaman harga resminya (diperiksa 4 Desember 2026) tidak menyebut kuota gratis. Tarif `deepseek-flash` di luar jam sibuk per 1 juta token: USD 0,003 untuk masukan dari *cache*, USD 0,15 untuk masukan bukan-*cache*, dan USD 0,60 untuk keluaran; pada jam sibuk (Senin sampai Jumat pukul 01.00 sampai 04.00 dan 06.00 sampai 10.00 UTC) tarifnya dua kali lipat. Sebagai pembanding, model Anthropic yang dipakai NusaBI bertarif USD 4 per 1 juta token masukan dan USD 20 per 1 juta token keluaran. Periksa kembali halaman harga sebelum memutuskan, karena tarif dan nama model DeepSeek sering berubah (`deepseek-chat` dan `deepseek-reasoner` dipensiunkan pada Juli 2026).

1. **Buat akun dan kunci API** di DeepSeek Platform (https://platform.deepseek.com/api_keys), lalu isi saldo. Tanpa saldo, permintaan ditolak dengan kode 402 dan dialog menampilkan pesan saldo tidak mencukupi.
2. **Simpan sebagai *secret*** bernama `DEEPSEEK_API_KEY` dengan cara yang sama seperti bagian 5.1:

```bash
npx wrangler pages secret put DEEPSEEK_API_KEY --project-name nusabi
```

3. **Variabel opsional** (jenis **Text**, bukan *secret*): `ASSISTANT_PROVIDER` = `deepseek` bila DeepSeek ingin dijadikan penyedia utama, dan `DEEPSEEK_MODEL` bila model lain ingin dipakai (mis. `deepseek-v4-pro`). Tanpa `DEEPSEEK_MODEL`, dipakai `deepseek-flash`.

Pertimbangkan hal berikut sebelum mengaktifkan DeepSeek. DeepSeek API dioperasikan Hangzhou DeepSeek Artificial Intelligence Co., Ltd. Ketentuan Open Platform-nya (berlaku 29 April 2026) tunduk pada hukum Republik Rakyat Tiongkok, tidak memuat klausul tentang pemakaian masukan API untuk melatih model DeepSeek, dan merujuk ke kebijakan privasi untuk informasi pribadi. Kebijakan privasi DeepSeek (diperbarui 10 Februari 2026) menyatakan data pribadi dikumpulkan, diproses, dan disimpan di Republik Rakyat Tiongkok, dan masukan pengguna dapat dipakai untuk melatih dan meningkatkan model, dengan hak *opt-out* yang diajukan lewat email ke privacy@deepseek.com. Kebijakan itu juga menyebut bahwa data pengguna akhir aplikasi yang dibangun pengembang di atas Open Platform tidak diatur olehnya, sehingga cakupannya untuk pemakaian API seperti NusaBI tidak sepenuhnya jelas. Panel asisten menampilkan ringkasan hal ini saat DeepSeek dipilih. Bagi data yang tunduk pada UU Pelindungan Data Pribadi atau aturan internal tentang transfer data ke luar negeri, nama tabel, kolom, *measure*, dan contoh nilai yang dikirim asisten perlu ikut dinilai.

### 5.3 OpenRouter (model gratis)

Varian ini tidak membutuhkan saldo. OpenRouter adalah layanan perantara yang meneruskan permintaan ke banyak penyedia model; model berakhiran `:free` tidak ditagih. Pada 4 Desember 2026, daftar model OpenRouter (`https://openrouter.ai/api/v1/models`) memuat 470 model, termasuk 12 varian `:free` (4 di antaranya mendukung *structured outputs*), dan tidak satu pun model DeepSeek yang gratis. Daftar model gratis sering berubah, sehingga NusaBI memakai `openrouter/free` secara bawaan: router ini memilih acak satu model gratis yang mendukung fitur yang diminta, di sini *structured outputs*. Nama model yang menjawab tampil di baris pemakaian di bawah usulan.

1. **Buat akun dan kunci API** di OpenRouter (https://openrouter.ai/settings/keys). Kredit tidak diperlukan untuk model gratis.
2. **Simpan sebagai *secret*** bernama `OPENROUTER_API_KEY` dengan cara yang sama seperti bagian 5.1:

```bash
npx wrangler pages secret put OPENROUTER_API_KEY --project-name nusabi
```

3. **Variabel opsional** (jenis **Text**): `ASSISTANT_PROVIDER` = `openrouter` bila varian gratis ingin dijadikan penyedia utama, dan `OPENROUTER_MODEL` untuk menyematkan satu model gratis yang mendukung *structured outputs* (daftarnya di https://openrouter.ai/models?max_price=0&supported_parameters=structured_outputs), misalnya `nvidia/nemotron-3.5-super-vl:free`. Nilai yang bukan model gratis (tidak berakhiran `:free`) diabaikan dan diganti `openrouter/free`, sehingga varian ini tidak pernah memakai model berbayar walaupun akun memiliki saldo.

Pertimbangkan hal berikut sebelum mengaktifkan varian gratis:

- **Batas pemakaian.** Menurut dokumentasi OpenRouter, model gratis dibatasi 20 permintaan per menit dan 50 permintaan per hari untuk akun yang belum pernah membeli kredit, atau 1.000 per hari bila akun pernah membeli kredit minimal 10 dolar AS. Batas ini berlaku per akun, bukan per pengguna NusaBI, dan setiap pertanyaan memakai satu atau dua permintaan. Bila batas tercapai, dialog menampilkan pesan batas permintaan beserta penjelasan dari OpenRouter.
- **Mutu jawaban.** Model gratis yang tersedia berbeda-beda ukuran dan kemampuannya, dan router dapat memilih model yang berbeda untuk pertanyaan yang sama. Usulan tetap diperiksa di browser (kompilasi *measure*, nama kolom, literal), sehingga usulan yang keliru ditolak, tetapi usulan yang lolos bisa lebih sederhana daripada usulan Anthropic. Menyematkan satu model dengan `OPENROUTER_MODEL` membuat hasil lebih konsisten.
- **Skema jawaban.** Permintaan menyertakan skema usulan (`response_format` bertipe `json_schema`) dan `provider.require_parameters: true`, sehingga OpenRouter hanya memilih *endpoint* yang mendukung *structured outputs*. Bila model yang disematkan tidak mendukungnya, OpenRouter menolak dengan pesan bahwa tidak ada *endpoint* yang memenuhi parameter, dan pesan itu tampil di dialog.
- **Data.** Menurut dokumentasi OpenRouter, OpenRouter sendiri tidak menyimpan isi permintaan kecuali akun ikut serta dalam pencatatan, tetapi setiap penyedia model memiliki kebijakan datanya sendiri, dan sebagian penyedia model gratis dapat menyimpan atau memakai masukan untuk pelatihan. Penyedia yang boleh dipakai diatur di pengaturan privasi akun (https://openrouter.ai/settings/privacy). Bila pengaturan itu menutup semua penyedia model gratis, permintaan ditolak dengan pesan bahwa tidak ada *endpoint* yang sesuai kebijakan data. Panel asisten menampilkan ringkasan hal ini saat varian gratis dipilih.
- **Header atribusi tidak dikirim.** OpenRouter menerima header opsional `HTTP-Referer` dan `X-OpenRouter-Title` untuk mencantumkan aplikasi di peringkat publiknya. NusaBI tidak mengirimnya agar nama dan alamat *deployment* tidak terpublikasi.

### 5.4 Deploy ulang dan uji

1. **Deploy ulang**. *Secret* dan variabel baru berlaku pada *deployment* berikutnya: push commit baru (Opsi A) atau jalankan ulang `wrangler pages deploy` (Opsi B).
2. **Uji**. Buka aplikasi, klik **Buka laporan contoh**, lalu **Tanya asisten**. Panel tidak lagi menampilkan pesan "belum dikonfigurasi"; bila lebih dari satu kunci terpasang, pilih penyedianya di **Penyedia AI**. Kirim permintaan seperti "Berapa penjualan kategori Elektronik tahun 2024?". Nilai *measure* yang dibuat agen di log aksi harus 2.276.773.950 rupiah (tampil sebagai Rp 2,3 M bila berformat mata uang ringkas). Lalu minta "Buat halaman ringkasan penjualan 2024" dan periksa halaman baru serta tombol **Urungkan giliran terakhir**. Baris pemakaian di bawah percakapan menyebut model yang menjawab dan jumlah permintaan.

Catatan:

- Function berjalan di *runtime* Workers tanpa *flag* `nodejs_compat` (diperiksa dengan Wrangler 4.171.0, termasuk permintaan ke DeepSeek API dan OpenRouter dengan kunci palsu yang ditolak dan dipetakan menjadi `serverAuth`). Jawaban model gratis dengan kunci asli belum diuji.
- `/api/asisten` berada di domain yang sama dengan aplikasi, sehingga aplikasi Access di bagian 4 juga melindunginya. Tanpa Access, siapa pun yang mengetahui URL dapat memakai kuota kunci API.
- Setiap pertanyaan memakai satu atau dua permintaan ke penyedia (dua bila usulan pertama perlu diperbaiki). Dialog menampilkan jumlah token masukan, token dari *cache*, token keluaran, dan permintaan untuk setiap pertanyaan. Biaya mengikuti harga penyedia untuk akun pemilik kunci; varian OpenRouter tidak ditagih. Pada DeepSeek dan model gratis yang bernalar, token keluaran termasuk token penalaran.
- Mencabut akses asisten: hapus *secret* atau cabut kuncinya di konsol penyedia. Perubahan *secret* berlaku pada *deployment* berikutnya, sedangkan kunci yang dicabut langsung ditolak.
- Menguji Function secara lokal dengan Wrangler: simpan kunci di berkas `.dev.vars` di akar repo (sudah dikecualikan `.gitignore`), lalu jalankan `npx wrangler pages dev dist` setelah `npm run build`.

## 6. Mengelola akses

- **Mengundang pengguna baru**: tambahkan email ke kebijakan *Include* aplikasi Access.
- **Mencabut akses**: hapus email dari kebijakan, lalu cabut sesi aktif pengguna tersebut (fitur *revoke* di halaman pengguna/aplikasi Zero Trust).
- **Audit**: log autentikasi Access mencatat siapa yang masuk dan kapan.

## 7. Catatan keamanan

- CSP di `public/_headers` hanya mengizinkan sumber dari origin sendiri (`'self'`), `blob:` (wasm yang disatukan dari potongan dan ekspor), dan `data:`. Jangan menambah CDN pihak ketiga tanpa memperbarui CSP dan dokumen ini. Asisten tidak mengubah CSP karena browser hanya menghubungi `/api/asisten` di origin yang sama; hubungan ke Anthropic API, DeepSeek API, dan OpenRouter dilakukan oleh Function. `vercel.json` memuat header yang sama untuk Vercel, dan test unit `src/hosting.test.ts` memastikan keduanya tetap setara.
- Kunci Anthropic API, DeepSeek API, dan OpenRouter hanya ada di *secret* Pages dan tidak pernah dikirim ke browser. Jangan menaruhnya di variabel lingkungan build atau di kode, karena isi `dist/` dapat diunduh setiap pengguna yang diizinkan Access.
- Yang dikirim asisten ke penyedia yang dipilih: pertanyaan, ringkasan model, dan contoh nilai kolom teks hanya bila pengguna mencentangnya. Pada putaran perbaikan, NusaBI dapat menyebut ejaan satu nilai yang sama (tanpa membedakan huruf besar-kecil) dengan nilai tulisan asisten beserta kolomnya. Rincian di `docs/ASSUMPTIONS.md` asumsi 194 sampai 203 dan 205 sampai 217.
- Aset di `/assets/*` di-*cache* setahun (nama berkas ber-*hash*); `index.html` tidak di-*cache* sehingga deploy baru langsung terpakai.
- File laporan `.nusabi.json` yang menyertakan data berisi data mentah. Perlakukan file tersebut seperti file data sumbernya saat dibagikan.
- Dataset contoh di `samples/` ikut tersaji sebagai aset statis. Data ini sintetis; hapus impornya dari `src/app/sample.ts` bila tidak ingin menyertakannya.

## Rujukan

- Cloudflare Pages: https://developers.cloudflare.com/pages/
- Batas Cloudflare Pages (ukuran file): https://developers.cloudflare.com/pages/platform/limits/
- Header kustom (`_headers`): https://developers.cloudflare.com/pages/configuration/headers/
- Cloudflare Access untuk aplikasi self-hosted: https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-apps/
- One-time PIN: https://developers.cloudflare.com/cloudflare-one/identity/one-time-pin/
- Pages Functions: https://developers.cloudflare.com/pages/functions/
- Variabel dan *secret* Pages Functions: https://developers.cloudflare.com/pages/functions/bindings/
- Kunci Anthropic API: https://console.anthropic.com/settings/keys
- Penolakan dan *fallback* Anthropic API: bagian *Refusals and fallback* di https://docs.anthropic.com
- Kunci DeepSeek API: https://platform.deepseek.com/api_keys
- Model dan harga DeepSeek API: https://api-docs.deepseek.com/quick_start/pricing
- Mode JSON DeepSeek: https://api-docs.deepseek.com/guides/json_mode
- Kode galat DeepSeek API: https://api-docs.deepseek.com/quick_start/error_codes
- Kebijakan privasi DeepSeek: https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html
- Ketentuan DeepSeek Open Platform: https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html
- Kunci OpenRouter: https://openrouter.ai/settings/keys
- API OpenRouter: https://openrouter.ai/docs/api/reference/overview
- Batas model gratis OpenRouter: https://openrouter.ai/docs/api/reference/limits
- Router `openrouter/free`: https://openrouter.ai/docs/guides/routing/routers/free-router
- *Structured outputs* OpenRouter: https://openrouter.ai/docs/guides/features/structured-outputs
- Kode galat OpenRouter: https://openrouter.ai/docs/api/reference/errors-and-debugging
- Privasi dan pencatatan OpenRouter: https://openrouter.ai/docs/guides/privacy/data-collection
