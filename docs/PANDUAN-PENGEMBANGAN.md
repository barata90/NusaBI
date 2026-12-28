# PANDUAN-PENGEMBANGAN.md — NusaBI

Panduan kerja di repo ini.

## Ringkasan proyek

NusaBI adalah aplikasi *Business Intelligence* (BI) yang berjalan penuh di browser, sebagai alternatif Power BI. Semua query SQL dijalankan oleh DuckDB-WASM di Web Worker; baris data pengguna tidak pernah dikirim ke server. Aplikasi statis dan ditujukan untuk di-deploy ke Cloudflare Pages di belakang Cloudflare Access (lihat `docs/DEPLOY.md`), atau ke Vercel (lihat `docs/DEPLOY-VERCEL.md`). Satu-satunya kode server adalah fungsi asisten bahasa alami yang opsional, dalam dua pembungkus tipis atas handler yang sama: Pages Function (`functions/api/asisten.ts`) dan Vercel Function (`api/asisten.ts`). Fungsi itu meneruskan pertanyaan dan ringkasan model ke penyedia yang dipilih (Anthropic API, DeepSeek API, atau model gratis di OpenRouter) dengan kunci yang disimpan sebagai *secret*.

Prioritas: kualitas data dan akurasi angka lebih dulu, tampilan sesudahnya. Antarmuka berbahasa Indonesia, dengan i18n bertipe sehingga bahasa lain mudah ditambahkan (bahasa Inggris sudah lengkap).

Status fase ada di `README.id.md` (bahasa Indonesia) dan `README.md` (bahasa Inggris). Isi keduanya sama, jadi setiap perubahan ditulis di kedua berkas. Asumsi di `docs/ASSUMPTIONS.md`, keputusan teknis di `docs/DECISIONS.md`, referensi bahasa *measure* di `docs/MEASURES.md`.

## Perintah

| Tujuan | Perintah |
|---|---|
| Instal dependensi | `npm install` (CI memakai `npm ci`) |
| Server pengembangan | `npm run dev` (http://localhost:5173) |
| Server pengembangan dengan asisten (`/api/asisten` dilayani *middleware* Vite) | `ANTHROPIC_API_KEY=... npm run dev`, `DEEPSEEK_API_KEY=... npm run dev`, `OPENROUTER_API_KEY=... npm run dev`, atau gabungannya (opsional `ASSISTANT_PROVIDER`, `DEEPSEEK_MODEL`, `OPENROUTER_MODEL`) |
| Test unit + integrasi DuckDB | `npm test` |
| Test e2e (Playwright, build + CSP produksi) | `npm run test:e2e` |
| Build produksi ke `dist/` | `npm run build` |
| Typecheck saja | `npm run typecheck` |
| Lint | `npm run lint` |
| Uji performa 1 juta baris (fitur Fase 2 dan Sub-fase 3A) | `npm run perf` |
| Buat ulang dataset contoh | `npm run samples` |
| Bangkitkan dataset demo sintetis (`datasets/sintetis`) | `npm run datasets:sintetis` |
| Unduh ulang dataset demo terbuka (`datasets/terbuka`; di balik proxy `NODE_USE_ENV_PROXY=1`, kontak di `DATASET_KONTAK`) | `npm run datasets:unduh` |
| Uji lapangan (terpisah dari suite bawaan; lihat `docs/TEMUAN-UJI-LAPANGAN.md`) | `npm run uji:lapangan` |
| Sajikan `dist/` dengan header produksi | `node scripts/serve-dist.mjs 4173` |

Test wajib hijau (unit + lint + typecheck) sebelum commit. Untuk perubahan UI, jalankan juga `npm run test:e2e`.

## Struktur folder

```
src/
  engine/            DuckDB-WASM, cache query, konversi Arrow, kompilator measure
    measure/         lexer, parser, AST, kompilator (atom + lapisan CALCULATE), galat
    import/          impor CSV (DuckDB), Excel/JSON/Parquet (parser JS), inferensi tipe
    transform/       langkah transformasi: tipe, kompilator ke SQL, pipeline CTE, dependensi, materialisasi, tabel tanggal
  model/             tipe model, graf relasi, filter, query planner (+ himpunan tanggal dinamis, USERELATIONSHIP, context transition,
                     agregasi awal), sort by column (sortBy.ts), galeri measure, validasi relasi, store
  visuals/           registry visual, pembangun query visual, renderer ECharts/tabel/matriks/slicer, format kondisional,
                     waterfall/funnel/gauge/treemap/heatmap/peta (data murni *Data.ts, models2c2.ts), GeoJSON (geo.ts),
                     Top N panel Filter (topN.ts), kategori "Lainnya" (othersData.ts), format kondisional grafik (chartCf.ts),
                     deteksi anomali garis/area (anomalyData.ts), peramalan garis/area (forecastData.ts), visual Insight (InsightVisual.tsx);
                     visual ECharts dimuat malas dari VisualFrame dan mendaftarkan jenis grafiknya sendiri (registerCharts)
  insights/          statistik robust di DuckDB (stats.ts: anomali deret waktu, perubahan antarperiode, pencilan kategori,
                     kontribusi per dimensi), penyusun query insight dan anomali (queries.ts), model kartu (cards.ts), dan
                     teks kartu (text.ts)
  forecast/          peramalan (Sub-fase 3D) dalam JavaScript murni: Nelder-Mead (optimize.ts), ETS aditif bentuk inovasi
                     (ets.ts), kandidat, validasi silang, interval, dan uji balik (select.ts), langkah sumbu dan musim otomatis
                     (axis.ts), Web Worker (worker.ts) dan klien bertembolok (client.ts)
  assistant/         asisten agentik (Sub-fase 3E): kontrak percakapan dan batas (contract.ts), definisi 15 alat berskema
                     strict (toolSchemas.ts), pemeriksaan argumen terhadap skema (validate.ts), loop agen yang hanya menambah
                     pesan di akhir (agent.ts), eksekutor alat atas store laporan dan model (tools.ts), ringkasan model
                     (context.ts), contoh nilai, pencarian nilai, dan nilai total (data.ts), serta pemeriksaan ekspresi dan
                     nilai teks (check.ts); store percakapan di src/app/assistant.ts dan panel di src/ui/assistant/
    server/          handler /api/asisten yang memilih penyedia dan menjalankan satu langkah model per permintaan
                     (handler.ts), penyedia Anthropic (anthropic.ts, satu-satunya pemakai @anthropic-ai/sdk), DeepSeek (deepseek.ts)
                     dan OpenRouter (openrouter.ts) lewat bagian bersama format Chat Completions (chat.ts, fetch tanpa SDK),
                     bentuk jawaban bersama (reply.ts), dan instruksi sistem agen (prompt.ts); impor relatifnya berekstensi
                     .js untuk Vercel
  templates/         template laporan (Sub-fase 3B): tipe definisi (types.ts), definisi penjualan/keuangan/persediaan
                     (defs/), saran pencocokan (match.ts), validasi di DuckDB (validate.ts), rencana model dan halaman
                     (plan.ts), dan penerapan pada engine beserta rollback (apply.ts); semuanya tanpa store aplikasi
  report/            tipe laporan, store halaman/visual, konteks filter, kartu panel Filter (filterPane.ts), slicer sinkron
                     (sync.ts), interaksi, bookmark, serialisasi dan migrasi .nusabi.json
  ui/                komponen antarmuka (assistant, common, data, model, report, templates, transform)
  app/               aksi aplikasi (impor, simpan, buka, ekspor), riwayat undo/redo (history.ts), store UI (mode edit/baca), laporan contoh,
                     penerapan template ke store (templates.ts) dan aset data contoh template (templateDemo.ts), aksi asisten
                     (assistant.ts: status, kirim, terapkan usulan sebagai satu langkah undo)
  i18n/              kamus id (sumber kunci) dan en
  test/              harness DuckDB untuk Node, pemuat laporan (loadReport.ts), impor CSV seperti aplikasi (importNode.ts), fixture, implementasi acuan statistik robust
                     (robustReference.ts), dan uji performa (perf.test.ts)
functions/           Cloudflare Pages Functions (api/asisten.ts memanggil handler di src/assistant/server)
api/                 Vercel Functions (asisten.ts memanggil handler yang sama; durasi dan header di vercel.json)
e2e/                 test Playwright
  uji-lapangan/      uji lapangan (*.uji.ts, konfigurasi playwright.uji-lapangan.config.ts), data kecil, dan oracle
samples/             dataset sintetis kecil (< 1 MB) dan laporan contoh
datasets/            dataset demo (sintetis dan terbuka) dengan README, meta.json, dan katalog.json
scripts/             generator sampel, server statis ber-header
  datasets/          pembangkit dataset sintetis, pengunduh dataset terbuka, penyusun katalog
  forecast/          acuan statsmodels untuk test peramalan (Python, tidak dijalankan di CI)
  uji-lapangan/      pembangkit data uji dan oracle (Python), runner uji lapangan
uji-data/            berkas asli pengguna, data bangkitan besar, dan hasil jalan uji lapangan (tidak di-commit)
public/_headers      CSP dan header keamanan Cloudflare Pages (vercel.json memuat salinannya; src/hosting.test.ts menjaga keduanya sama)
docs/                ASSUMPTIONS, DECISIONS, DEPLOY, DEPLOY-VERCEL, MEASURES, screenshots
```

## Alur data inti

1. Impor: file → tabel DuckDB (`src/engine/import`). Metadata tabel (kolom, tipe, sumber, opsi impor, langkah transformasi) disimpan di `useModelStore`.
2. Transformasi (bila tabel punya langkah): data mentah (`rawSqlName`) → rantai CTE hasil kompilasi langkah (`src/engine/transform`) → tabel hasil (`sqlName`) yang dipakai model. Tabel turunan memakai tabel hasil lain sebagai sumber. Setiap perubahan sumber atau langkah memicu materialisasi ulang tabel itu dan tabel yang bergantung padanya (`materializeWithDependents`).
3. Visual: `VisualQueryBuilder` (`src/visuals/query.ts`) mengubah konfigurasi visual + konteks filter menjadi `PlanRequest`.
4. Measure dikompilasi oleh `MeasureCompiler` menjadi atom agregasi + ekspresi skalar; `QueryPlanner` (`src/model/planner.ts`) menyusun SQL multi-CTE dengan propagasi filter satu arah (sisi one → sisi many). Fungsi *time intelligence* dan `VALUES` sebagai filter menjadi filter dinamis: *planner* menyusun relasi himpunan tanggal per baris visual (`src/model/dateSets.ts`) lalu menggabungkannya ke tabel fakta (lihat DECISIONS.md butir 18).
5. Query dijalankan lewat `QueryCache` (dikunci `dataVersion`), hasil Arrow dikonversi ke nilai kanonis (tanggal = string ISO).

## Konvensi kode

- TypeScript `strict`; jangan memakai `any`. Tipe impor memakai `import type`.
- Semua nama tabel/kolom ke SQL lewat `quoteIdent`, semua literal lewat `quoteString`/`sqlLiteral`. Jangan menyusun SQL dengan interpolasi mentah dari input pengguna.
- Total dan subtotal selalu dihitung engine (query tanpa kunci atau dengan prefiks kunci), jangan dijumlah di JavaScript, agar measure non-aditif (DISTINCTCOUNT, rata-rata, rasio) tetap benar.
- Teks UI hanya lewat `t('kunci')`/`useT()`. Tambah kunci di `src/i18n/id.ts` lalu terjemahkan di `en.ts` (TypeScript menolak kamus yang tidak lengkap).
- Galat untuk pengguna memakai kode + parameter (`MeasureError`, `PlanError`, `ImportError`, `TransformError`) dan dirender via `describeError`.
- Operasi transformasi baru: tambah tipe parameter di `transform/types.ts`, kompilasi di `transform/compile.ts` (wajib membawa kolom urutan `__nusabi_rn`), nilai default dan form di `ui/transform`, lalu test dengan hasil yang dihitung manual termasuk BLANK, duplikat, dan tipe campuran. Tambahkan contoh operasi baru ke daftar di test "ketahanan engine" agar setiap pasangannya dengan operasi lain ikut diuji.
- Perubahan struktur `.nusabi.json`: naikkan `LATEST_REPORT_VERSION` dan tambah fungsi migrasi di `src/report/migrate.ts` beserta test-nya. Simpan salinan laporan contoh versi sebelumnya di `src/test/fixtures/` sebagai uji kompatibilitas.
- Variabel (`VAR`) dikompilasi di konteks definisinya; fungsi baru yang menerima argumen tabel harus memanggil `derefTable` agar variabel tabel bekerja, dan lingkungan baris dibuat dengan `rowEnv` agar variabel ikut terlihat.
- Atom yang dihitung dengan relasi berbeda (USERELATIONSHIP) atau dengan kunci *context transition* ditangani *planner* (`plannerFor`, `TRANSITION_BASE`); jangan menyusun JOIN relasi di luar `fromClause`.
- Visual berbasis ECharts dimuat malas (`React.lazy` di `VisualFrame`) dan mendaftarkan jenis grafiknya dengan `registerCharts` di modulnya sendiri; jangan mengimpor modul visual grafik dari kode yang dimuat langsung.
- Fungsi *measure* baru yang menghasilkan angka diuji dengan menjalankan SQL hasil kompilasi di DuckDB atas fixture yang angkanya dihitung manual (`src/test/fixtures.ts`, `src/test/timeFixtures.ts`), termasuk total, kasus tepi, dan galat yang jelas untuk penggunaan yang belum didukung.
- State global memakai Zustand dengan selector sempit; nilai turunan yang berupa objek diserialisasi (JSON) di selector agar tidak memicu render berlebih.
- Warna grafik hanya dari `src/visuals/theme.ts` (palet tervalidasi); teks tidak memakai warna seri. Format kondisional memakai warna bernama `CF_COLORS` (varian terang/gelap yang diuji kontrasnya) dan selalu menyertakan penanda bentuk atau teks pendamping.
- Format kondisional: logika murni di `src/visuals/conditionalFormat.ts` (aturan, gradasi, data bar, ikon), `cfData.ts` (vektor nilai per sel dan kelompok rentang), dan `chartCf.ts` (titik/batang grafik). Aturan atau jenis baru diuji dengan angka manual termasuk batas inklusif/eksklusif, BLANK, dan sel total/subtotal. Pada grafik, setiap aturan wajib membawa penanda bentuk (pola atau simbol) dan keterangan teks.
- Visual yang menghasilkan angka: pembentukan data di modul murni (`*Data.ts`) yang diuji dengan angka manual, dihubungkan ke hasil query lewat `models2c2.ts` yang juga dipakai tampilan tabel alternatif dan test integrasi laporan contoh. Data yang tidak dapat digambar (nilai negatif pada treemap, BLANK, lokasi peta tidak cocok) wajib dilaporkan lewat `Notes` dan status di tampilan tabel, tidak dibuang diam-diam.
- Peta: pencocokan lokasi hanya lewat `geo.ts` (`matchGeo`), bukan pencarian nama ECharts. GeoJSON baru dalam laporan selalu disimpan metadatanya; isinya mengikuti batas `GEO_EMBED_LIMIT`.
- Undo/redo (`src/app/history.ts`) bekerja dari cuplikan store. Bagian laporan atau model baru yang merupakan konfigurasi wajib ikut `UndoState` dan `describeChange` (beserta test di `history.test.ts`); keadaan interaksi (pilihan slicer, *cross-filter*, *drill*, halaman aktif) sengaja tidak dicatat. Perubahan otomatis yang bukan tindakan pengguna dijalankan lewat `withoutHistory`.
- Filter baru di panel Filter diterjemahkan menjadi `ColumnFilter` (`src/report/filterPane.ts`) agar *planner*, CALCULATE, ALLSELECTED, dan total memperlakukannya sama dengan slicer. Predikat yang tersimpan harus berupa data (bukan SQL); filter yang bergantung pada hasil query (Top N) dihitung dua tahap (`src/visuals/topN.ts`). Uji dengan angka manual termasuk BLANK, batas inklusif/eksklusif, dan nilai seri.
- Query yang bergantung pada hasil query lain (mis. nilai "Lainnya") memakai `followUp` di `VisualQueries`; renderer, tampilan tabel, dan test memakai penghubung murni yang sama (`pieView`, `treemapView`).
- Elemen kanvas yang dapat dirujuk (halaman, slicer, visual) boleh dihapus kapan saja: rujukan dari bookmark dan tombol divalidasi saat ditampilkan/diterapkan dan dilaporkan, bukan dibersihkan diam-diam.
- Tombol navigasi: di mode edit klik hanya memilih (Ctrl/Cmd+klik menjalankan aksi); test e2e yang mengklik tombol untuk menjalankan aksinya beralih ke mode baca (`mode-read`) atau memakai Ctrl.
- Spec e2e mengimpor `test` dan `expect` dari `e2e/csp.ts` (bukan langsung dari `@playwright/test`), sehingga setiap pelanggaran CSP menggagalkan test.
- Perilaku impor yang mengubah hasil pembacaan berkas (tipe, nilai, baris yang dilewati) hanya berlaku untuk aturan impor baru (`source.importRules`, `IMPORT_RULES` di `src/model/types.ts`) atau lewat opsi yang dibekukan di laporan, agar laporan lama yang membuka berkas sumbernya memberi angka yang sama. Tafsir yang bermakna ganda (pemisah ribuan, format tanggal) ditampilkan dengan pilihan eksplisit, bukan dipilih diam-diam.
- Nilai BIGINT di luar 2^53 dibawa sebagai teks digit (`exactInteger` di `src/engine/result.ts`); jangan mengubah nilai kunci menjadi `Number` sebelum dipakai sebagai label atau literal filter.
- Test e2e yang mengklik posisi pada grafik menunggu `data-status="ready"` pada bingkai visual dan `data-chart-ready="true"` pada grafik, bukan waktu tunggu tetap.
- Daftar atau menu yang terbuka di atas visual lain tidak boleh terpotong bingkai visualnya, dan diuji dengan mouse saja: setiap pilihan diperiksa dengan `elementFromPoint` lalu diklik lewat koordinatnya (contoh di `e2e/slicer.spec.ts`). `click()` dan `check()` Playwright menggulir isi kotak yang terpotong lebih dulu, sehingga test tetap lolos walaupun pilihannya tidak terlihat orang (DECISIONS.md butir 88).
- *Insight* dan deteksi anomali: nilai *measure* selalu dari *planner* dengan filter visual yang sama; statistik dihitung di DuckDB dengan membungkus query *planner* (`src/insights/stats.ts`, kolom urutan lewat `PlanRequest.ordinal`), bukan di JavaScript. Jenis temuan baru diuji dengan angka manual dan dengan implementasi acuan terpisah (`src/test/robustReference.ts`), termasuk BLANK, nilai seri, MAD = 0, dan batas ambang. Setiap kartu menyebut angka, metode, dan ambangnya; data yang tidak dinilai (deret pendek, kunci BLANK, batas baris) dilaporkan lewat catatan.
- Dataset demo baru: taruh di `datasets/sintetis` (dibangkitkan deterministik) atau `datasets/terbuka` (diunduh dengan rentang waktu tetap), tulis `meta.json` lewat skrip dan README berisi kolom, sumber, lisensi yang sudah diperiksa dari halaman resmi, serta langkah demo. Contoh *measure* di blok kode pertama README dan setiap angka atau temuan yang disebut README diuji di `src/test/datasets.test.ts`.
- Peramalan: satu-satunya statistik yang dihitung di JavaScript, karena rekursi keadaan ETS dan optimasi parameter tidak dapat ditulis sebagai SQL yang wajar; masukannya selalu hasil query utama visual (nilai *planner* dengan filter yang sama), dan hitungannya berjalan di Web Worker (`src/forecast/worker.ts`). Perubahan rumus diuji terhadap statsmodels lewat `scripts/forecast/acuan_statsmodels.py` (fixture `src/test/fixtures/forecast-statsmodels.json`, dibuat ulang dengan statsmodels yang dipasang di luar dependensi proyek) dan terhadap angka manual (naive, SES, garis lurus). Klaim akurasi di README dataset dan laporan contoh dikunci test (`src/test/datasets.test.ts`, `src/test/sampleReport3d.test.ts`); catatan grafik menyebut model, cara memilih, MASE pembanding, parameter, dan uji balik apa adanya, termasuk bila model tidak lebih baik dari naive musiman.
- Asisten bahasa alami: browser tidak pernah memanggil Anthropic API maupun DeepSeek API langsung dan tidak pernah memegang kunci; semua panggilan lewat `/api/asisten`. Kode di `src/assistant/server` hanya boleh diimpor oleh `functions/`, `api/`, `vite.config.ts`, dan test, agar SDK tidak masuk bundel klien (periksa `dist/` setelah build). Impor relatif di `src/assistant/server`, `src/assistant/contract.ts`, dan `api/` ditulis dengan ekstensi `.js`, karena Vercel mengompilasi modul fungsi satu per satu tanpa *bundling* (test di `src/hosting.test.ts` gagal bila terlewat). Perubahan isi permintaan atau jawaban dilakukan di `src/assistant/contract.ts` bersama `CONTRACT_VERSION`, skema usulan tetap memenuhi syarat *structured outputs* (semua objek `additionalProperties: false`, semua properti wajib; diuji di `handler.test.ts`), dan ringkasan model tidak boleh memuat baris data kecuali contoh nilai yang disetujui pengguna. Fungsi *measure* baru ditambahkan juga ke `PROMPT_FUNCTIONS` (test gagal bila terlewat). Usulan selalu dikompilasi dan dihitung engine yang sama sebelum dapat diterapkan; jenis masalah baru diberi teks i18n karena teks yang sama dikirim pada putaran perbaikan. Penyedia baru ditambahkan sebagai modul di `src/assistant/server` yang mengembalikan `ProviderReply`, ditambah entri di `ASSISTANT_PROVIDERS` dan `PROVIDER_SECRETS` (`contract.ts`) dan teks `assistant.provider.<id>`; penyedia berformat Chat Completions memakai bagian bersama di `chat.ts` (pesan dengan `JSON_REPLY_PROMPT`, `postChat`, `proposalFromContent`), dan jawabannya tetap melewati `parseProposal`. Header keamanan diubah di `public/_headers` dan `vercel.json` sekaligus. Permintaan tidak boleh dialihkan otomatis ke penyedia yang tidak dipilih pengguna.
- Template laporan: definisi memakai id internal dan teks dua bahasa (`Text2`); rujukan di ekspresi *measure* ditulis sebagai penanda `{t:tabel}`, `{c:tabel.kolom}`, `{m:measure}`, dan `{s:kategori}` yang diganti saat penerapan. Template atau visual baru diuji di `src/templates/templates.test.ts`: definisi diperiksa statis (rujukan, teks dua bahasa tanpa tanda pisah, tata letak di dalam 24 kolom tanpa tumpang tindih), lalu diterapkan pada data contoh dengan jalur impor aplikasi, angka *measure* dibandingkan dengan SQL langsung pada data mentah, dan setiap visual halaman hasil harus dapat dihitung. Perubahan pada tabel pengguna selalu berupa langkah transformasi berlabel, bukan penulisan ulang data.
- Query yang bergantung pada pilihan *runtime* (mis. "Jelaskan" pada visual Insight) diberi nama yang memuat pilihan itu, agar hasil lama tidak dipakai untuk pilihan baru selama query berjalan.
- Aksesibilitas: setiap kontrol punya label, dapat dioperasikan dengan keyboard, fokus terlihat.
- Komentar kode dan dokumentasi berbahasa Indonesia; istilah teknis tetap dalam bahasa asli.
- Commit kecil dan bermakna; satu fase atau sub-fase = satu branch dan satu PR.

## Hal yang perlu diingat

- DuckDB-WASM versi ini tidak menyertakan ekstensi `parquet`/`json`; autoload ekstensi dimatikan agar tidak ada unduhan dari internet. Parquet dibaca dengan `hyparquet`, JSON dan Excel diparse di JavaScript.
- `duckdb-eh.wasm` (~36 MB) dipecah saat build menjadi potongan ≤ 20 MiB (`vite.config.ts`) karena batas 25 MiB per file di Cloudflare Pages; potongan disatukan di browser sebagai Blob URL.
- Harness test Node memakai bundel CJS DuckDB yang membawa salinan `apache-arrow` sendiri; kirim tabel Arrow sebagai IPC (`tableToIPC`).
- CSP produksi tidak mengizinkan `'unsafe-eval'`. Plugin `nusabi:pemeriksa-eval` (`scripts/cspTanpaEval.ts`) menggagalkan build bila `eval`/`new Function` baru masuk ke hasil build; `apache-arrow/builder/valid.mjs` diganti versi tanpa `eval` saat build. Kode pihak ketiga yang terbukti tidak berjalan di browser didaftarkan di `IZIN` beserta alasannya.
- Pekerjaan berat di thread utama (mis. gzip ratusan MB) dipindah ke Web Worker modul (`new Worker(new URL('./x.ts', import.meta.url), { type: 'module' })`), contohnya `src/report/encodeWorker.ts`.
- Jangan membuat "password di sisi klien". Autentikasi sungguhan dirancang sebagai fase terpisah.
