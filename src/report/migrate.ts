/**
 * Migrasi berkas .nusabi.json antarversi format. Setiap versi lama dinaikkan berurutan
 * sebelum divalidasi, sehingga laporan Fase 1 tetap dapat dibuka.
 *
 * Riwayat versi:
 * - 1 (Fase 1): penggantian tipe kolom disimpan di `source.typeOverrides`.
 * - 2 (Fase 2A): langkah transformasi (`steps`), data mentah terpisah (`rawSqlName`,
 *   `rawColumns`), tabel turunan (`source.format = 'derived'`). `typeOverrides` menjadi
 *   langkah `changeType`; data tertanam selalu berupa data mentah.
 * - 3 (Sub-fase 2B): penanda tabel tanggal (`dateTable`), tabel tanggal yang dibangkitkan
 *   (`source.format = 'calendar'`), dan langkah `promoteHeaders`. Struktur lama tidak berubah,
 *   sehingga migrasi v2 → v3 hanya menaikkan nomor versi; aplikasi versi 2 menolak berkas v3
 *   karena tidak mengenal bagian baru tersebut.
 * - 4 (Sub-fase 2C-1): format kondisional per visual (`conditionalFormats`), elemen kanvas
 *   `button` (`options.button`), dan daftar bookmark (`report.bookmarks`). Semua bagian baru
 *   opsional, sehingga migrasi v3 → v4 hanya menaikkan versi dan menambah daftar bookmark kosong.
 * - 5 (Sub-fase 2C-2): jenis visual waterfall, funnel, gauge, treemap, heatmap, dan peta; sumur
 *   `group`, `min`, `max`, `location`; opsi visual baru; dan aset GeoJSON (`report.geo`, isi
 *   opsional). Semua bagian baru opsional, sehingga migrasi v4 → v5 hanya menambah daftar GeoJSON
 *   kosong; aplikasi versi 4 menolak berkas v5 karena tidak mengenal jenis visual baru.
 * - 6 (Sub-fase 2D-1): kartu panel Filter (`report.filters`, `page.filters`, `visual.filters`),
 *   filter di bookmark (`bookmark.filters`), grup sinkronisasi slicer (`options.syncGroup`), kategori
 *   "Lainnya" (`options.others`), serta penyembunyian tabel/kolom/measure dari panel field
 *   (`table.hidden`, `table.hiddenColumns`, `measure.hidden`). Semua bagian baru opsional dan
 *   ketiadaannya berarti perilaku lama, sehingga migrasi v5 → v6 tidak mengubah isi berkas;
 *   aplikasi versi 5 menolak berkas v6 karena filternya tidak akan diterapkan.
 * - 7 (Sub-fase 2D-2): urutan kolom menurut kolom lain (`table.sortBy`) dan format kondisional
 *   pada grafik (`conditionalFormats` dengan target seri grafik). Semua bagian baru opsional,
 *   sehingga migrasi v6 → v7 tidak mengubah isi berkas; aplikasi versi 6 menolak berkas v7 karena
 *   urutan dan warna grafik tidak akan sama.
 * - 8 (Sub-fase 2E): tafsir angka teks pada langkah "Ubah tipe" (`changes[].number`: format titik
 *   desimal, Indonesia, atau internasional, dan kurung sebagai negatif) serta opsi impor baru yang
 *   menjaga nilai (lihat ASSUMPTIONS.md bagian Sub-fase 2E). Semua bagian baru opsional dan
 *   ketiadaannya berarti perilaku lama (CAST DuckDB), sehingga migrasi v7 → v8 tidak mengubah isi
 *   berkas; aplikasi versi 7 menolak berkas v8 karena akan mengonversi angka dengan cara lama.
 * - 9 (Sub-fase 3A): jenis visual `insight` (sumur `values`, `axis` sebagai Waktu, `category`
 *   sebagai Dimensi; `options.insight`) dan deteksi anomali garis/area (`options.anomaly`). Semua
 *   bagian baru opsional, sehingga migrasi v8 → v9 tidak mengubah isi berkas; aplikasi versi 8
 *   menolak berkas v9 karena tidak mengenal visual Insight dan tidak akan menampilkan anomali.
 * - 10 (Sub-fase 3D): peramalan garis/area (`options.forecast`: horizon, panjang musim, model, skala,
 *   interval prediksi, dan uji balik). Bagian baru opsional dan ketiadaannya berarti tanpa peramalan,
 *   sehingga migrasi v9 → v10 tidak mengubah isi berkas; aplikasi versi 9 menolak berkas v10 karena
 *   tidak akan menampilkan ramalan.
 * - 11: dipakai salinan NusaBI di dua portofolio (visual teks dan kalender). Nama sumur dan opsinya sedikit berbeda,
 *   dan diterjemahkan oleh v11ToV12.
 * - 12 (papan baca): visual `text`, `timeline` (Linimasa), dan `changes` (Perubahan); sumur `start`,
 *   `end`, `before`, `after`, `when`; opsi `subtitle`, `step`, `endLabels`, `today`; palet `cetak`.
 *   Semua bagian baru opsional, sehingga migrasi v10 → v12 tidak mengubah isi berkas; aplikasi versi
 *   10 menolak berkas v12 karena tidak mengenal visual baru.
 * - 13: visual `lines` (Peta jalur) dan `calendar` (Kalender), serta palet `jalur`. Sumurnya memakai
 *   nama yang sudah ada, sehingga migrasi v12 → v13 tidak mengubah isi berkas.
 * - 14: visual `dots` (Titik satuan), `process` (Alur proses), dan `reading` (Bacaan otomatis), opsi `unit`, `slots`,
 *   `wrap`, dan `words`, skala warna `pink`, serta palet `periksa`.
 *   Semua bagian baru opsional, sehingga migrasi v13 → v14 tidak mengubah isi berkas.
 * - 15: visual data karyawan `walk` (Neraca orang), `pyramid` (Piramida), `flow` (Perpindahan), dan `board` (Papan status),
 *   aturan kelompok kecil per measure (`smallest`), arti nilai (`report.glossary`), opsi `next`, dan palet `lencana`.
 *   Semua bagian baru opsional, sehingga migrasi v14 → v15 tidak mengubah isi berkas.
 * - 16: visual analisis `compare` (Uji beda), `drivers` (Faktor yang membedakan), `breakdown` (Uraian bertahap),
 *   `groups` (Kelompok yang mirip), `cohort` (Kohor), `multiples` (Grafik kecil berjajar), `parameter` (Penggeser skenario),
 *   dan `sensitivity` (Kepekaan dan target); penggeser pada measure (`parameter`); garis acuan dan garis tren; tata kelola
 *   (`model.govern`): aturan kualitas data, kamus, dan peran akses.
 *   Semua bagian baru opsional, sehingga migrasi v15 → v16 tidak mengubah isi berkas.
 * - 17: sumber tabel `database` (Sub-fase 5A): nama sambungan di server NusaBI, dan tabel atau SELECT yang dibaca.
 *   Kata sandi dan alamat database tidak pernah ada di berkas. Migrasi v16 → v17 tidak mengubah isi berkas.
 * - 18: opsi yang menunjuk ke jawabannya (`highlight`, `compare` dan `compareLabel`, `band`, `diagonal`), urutan awal tabel
 *   (`tableSort`), skala warna `palette`, dan palet `doha`. Semuanya berasal dari salinan versi 11, sehingga berkas versi 11
 *   sekarang dapat dibuka (lihat v11ToV12). Migrasi v17 → v18 tidak mengubah isi berkas.
 */
export const LATEST_REPORT_VERSION = 18;

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** v1 → v2: typeOverrides menjadi satu langkah "Ubah tipe" per tabel. */
function v1ToV2(report: Obj): void {
  const model = report.model;
  if (!isObj(model) || !Array.isArray(model.tables)) return;
  for (const table of model.tables) {
    if (!isObj(table) || !isObj(table.source)) continue;
    const source = table.source;
    const overrides = isObj(source.typeOverrides) ? source.typeOverrides : {};
    const formats = isObj(source.typeOverrideFormats) ? source.typeOverrideFormats : {};
    const changes = Object.entries(overrides).map(([column, to]) => ({
      column,
      to,
      ...(typeof formats[column] === 'string' ? { dateFormat: formats[column] } : {}),
    }));
    delete source.typeOverrides;
    delete source.typeOverrideFormats;
    if (!changes.length) continue;
    // Data tertanam v1 sudah berisi hasil konversi; menerapkan ulang konversi yang sama bersifat idempoten.
    table.steps = [{ id: `migrasi_tipe_${String(table.id)}`, enabled: true, kind: 'changeType', changes }];
    table.rawSqlName = `${String(table.sqlName)}__sumber`.slice(0, 63);
    table.rawColumns = Array.isArray(table.columns) ? structuredClone(table.columns) : [];
  }
}

/**
 * v2 → v3: tidak ada perubahan struktur. Penanda tabel tanggal bersifat opsional dan tidak
 * ditambahkan otomatis, sehingga angka laporan v2 tidak berubah setelah migrasi.
 */
function v2ToV3(report: Obj): void {
  void report;
}

/** v3 → v4: tidak ada perubahan struktur; laporan lama belum memiliki bookmark. */
function v3ToV4(report: Obj): void {
  if (isObj(report.report) && report.report.bookmarks === undefined) report.report.bookmarks = [];
}

/** v4 → v5: tidak ada perubahan struktur; laporan lama belum memiliki GeoJSON. */
function v4ToV5(report: Obj): void {
  if (isObj(report.report) && report.report.geo === undefined) report.report.geo = [];
}

/**
 * v5 → v6: tidak ada perubahan struktur. Laporan lama tidak memiliki kartu filter, grup
 * sinkronisasi, atau field tersembunyi; bookmark lama tanpa `filters` tidak mengubah filter saat
 * diterapkan, sehingga tampilan dan angka tidak berubah.
 */
function v5ToV6(report: Obj): void {
  void report;
}

/**
 * v6 → v7: tidak ada perubahan struktur. Laporan lama tidak memiliki kolom pengurut atau format
 * kondisional grafik, sehingga SQL dan angka setiap visual tidak berubah.
 */
function v6ToV7(report: Obj): void {
  void report;
}

/**
 * v7 → v8: tidak ada perubahan struktur. Langkah "Ubah tipe" lama tanpa `number` tetap memakai CAST
 * DuckDB dan opsi impor lama tanpa opsi baru tetap memakai perilaku lama, sehingga angka tidak berubah.
 */
function v7ToV8(report: Obj): void {
  void report;
}

/**
 * v8 → v9: tidak ada perubahan struktur. Laporan lama tidak memiliki visual Insight atau deteksi
 * anomali, sehingga SQL dan angka setiap visual tidak berubah.
 */
function v8ToV9(report: Obj): void {
  void report;
}

/**
 * v9 → v10: tidak ada perubahan struktur. Peramalan bersifat opsional dan tidak diaktifkan otomatis,
 * sehingga SQL dan angka setiap visual tidak berubah.
 */
function v9ToV10(report: Obj): void {
  void report;
}

/**
 * v11 → v12: berkas dari salinan NusaBI di dua portofolio. Kalender menaruh tanggalnya di sumur `axis`, garis acuan bernama
 * `reference`, awal sumbu berupa angka (`axisMin`), dan urutan awal tabel bernama `sortBy`.
 */
function v11ToV12(report: Obj): void {
  const pages = isObj(report.report) && Array.isArray(report.report.pages) ? report.report.pages : [];
  for (const visual of pages.flatMap((p) => (isObj(p) && Array.isArray(p.visuals) ? p.visuals : []))) {
    if (!isObj(visual)) continue;
    if (visual.type === 'calendar' && isObj(visual.fields) && visual.fields.axis !== undefined && visual.fields.when === undefined) {
      const { axis, ...rest } = visual.fields;
      visual.fields = { ...rest, when: axis };
    }
    const o = visual.options;
    if (!isObj(o)) continue;
    if (isObj(o.reference)) o.guides = [{ kind: 'fixed', value: o.reference.value, ...(typeof o.reference.label === 'string' ? { label: o.reference.label } : {}) }];
    if (typeof o.axisMin === 'number' && visual.type === 'line') o.near = true;
    if (isObj(o.sortBy) && visual.type === 'table') o.tableSort = o.sortBy;
    // "change" di salinan itu berarti selisih terhadap pembandingnya, sama dengan "against".
    if (o.compare === 'change') o.compare = 'against';
    for (const k of ['reference', 'axisMin', 'sortBy']) delete o[k];
  }
}

/** Menaikkan objek laporan ke versi terbaru. Objek yang bukan laporan dikembalikan apa adanya. */
export function migrateReport(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  const version = typeof raw.version === 'number' ? raw.version : NaN;
  if (!Number.isFinite(version) || version >= LATEST_REPORT_VERSION) return raw;
  const out = structuredClone(raw);
  if (version < 2) v1ToV2(out);
  if (version < 3) v2ToV3(out);
  if (version < 4) v3ToV4(out);
  if (version < 5) v4ToV5(out);
  if (version < 6) v5ToV6(out);
  if (version < 7) v6ToV7(out);
  if (version < 8) v7ToV8(out);
  if (version < 9) v8ToV9(out);
  if (version < 10) v9ToV10(out);
  if (version === 11) v11ToV12(out);
  out.version = LATEST_REPORT_VERSION;
  return out;
}
