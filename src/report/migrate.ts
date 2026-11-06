/**
 * Migrasi berkas .nusabi.json antarversi format. Setiap versi lama dinaikkan berurutan
 * sebelum divalidasi, sehingga laporan Fase 1 tetap dapat dibuka.
 *
 * Riwayat versi:
 * - 1 (Fase 1): penggantian tipe kolom disimpan di `source.typeOverrides`.
 * - 2 (Fase 2A): langkah transformasi (`steps`), data mentah terpisah (`rawSqlName`,
 *   `rawColumns`), tabel turunan (`source.format = 'derived'`). `typeOverrides` menjadi
 *   langkah `changeType`; data tertanam selalu berupa data mentah.
 */
export const LATEST_REPORT_VERSION = 2;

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

/** Menaikkan objek laporan ke versi terbaru. Objek yang bukan laporan dikembalikan apa adanya. */
export function migrateReport(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  const version = typeof raw.version === 'number' ? raw.version : NaN;
  if (!Number.isFinite(version) || version >= LATEST_REPORT_VERSION) return raw;
  const out = structuredClone(raw);
  if (version < 2) v1ToV2(out);
  out.version = LATEST_REPORT_VERSION;
  return out;
}
