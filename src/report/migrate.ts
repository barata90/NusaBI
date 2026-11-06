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
 */
export const LATEST_REPORT_VERSION = 3;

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

/** Menaikkan objek laporan ke versi terbaru. Objek yang bukan laporan dikembalikan apa adanya. */
export function migrateReport(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  const version = typeof raw.version === 'number' ? raw.version : NaN;
  if (!Number.isFinite(version) || version >= LATEST_REPORT_VERSION) return raw;
  const out = structuredClone(raw);
  if (version < 2) v1ToV2(out);
  if (version < 3) v2ToV3(out);
  out.version = LATEST_REPORT_VERSION;
  return out;
}
