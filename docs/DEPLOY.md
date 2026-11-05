# Deploy NusaBI ke Cloudflare Pages dengan Cloudflare Access

NusaBI adalah aplikasi statis: hasil `npm run build` (folder `dist/`) dapat disajikan oleh hosting statis mana pun. Dokumen ini menjelaskan deploy ke **Cloudflare Pages** dan pembatasan akses berbasis undangan email dengan **Cloudflare Access** (bagian dari Cloudflare Zero Trust).

Karena seluruh pengolahan data terjadi di browser, server hanya menyajikan file aplikasi. Data yang diimpor pengguna tidak pernah dikirim ke Cloudflare maupun ke server lain.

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
3. Simpan. Setiap push ke branch produksi (`main`) memicu deploy; branch lain menjadi *preview deployment* dengan URL tersendiri.

### Opsi B: unggah hasil build dengan Wrangler

```bash
npx wrangler pages project create nusabi --production-branch main
```

```bash
npx wrangler pages deploy dist --project-name nusabi
```

Setelah deploy pertama, aplikasi tersedia di `https://nusabi.pages.dev` (nama dapat berbeda bila sudah dipakai). Domain kustom dapat ditambahkan di tab **Custom domains** proyek.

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

## 5. Mengelola akses

- **Mengundang pengguna baru**: tambahkan email ke kebijakan *Include* aplikasi Access.
- **Mencabut akses**: hapus email dari kebijakan, lalu cabut sesi aktif pengguna tersebut (fitur *revoke* di halaman pengguna/aplikasi Zero Trust).
- **Audit**: log autentikasi Access mencatat siapa yang masuk dan kapan.

## 6. Catatan keamanan

- CSP di `public/_headers` hanya mengizinkan sumber dari origin sendiri (`'self'`), `blob:` (wasm yang disatukan dari potongan dan ekspor), dan `data:`. Jangan menambah CDN pihak ketiga tanpa memperbarui CSP dan dokumen ini.
- Aset di `/assets/*` di-*cache* setahun (nama berkas ber-*hash*); `index.html` tidak di-*cache* sehingga deploy baru langsung terpakai.
- File laporan `.nusabi.json` yang menyertakan data berisi data mentah. Perlakukan file tersebut seperti file data sumbernya saat dibagikan.
- Dataset contoh di `samples/` ikut tersaji sebagai aset statis. Data ini sintetis; hapus impornya dari `src/app/sample.ts` bila tidak ingin menyertakannya.

## Rujukan

- Cloudflare Pages: https://developers.cloudflare.com/pages/
- Batas Cloudflare Pages (ukuran file): https://developers.cloudflare.com/pages/platform/limits/
- Header kustom (`_headers`): https://developers.cloudflare.com/pages/configuration/headers/
- Cloudflare Access untuk aplikasi self-hosted: https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-apps/
- One-time PIN: https://developers.cloudflare.com/cloudflare-one/identity/one-time-pin/
