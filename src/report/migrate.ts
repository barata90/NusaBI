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
 */
export const LATEST_REPORT_VERSION = 5;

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
  out.version = LATEST_REPORT_VERSION;
  return out;
}
