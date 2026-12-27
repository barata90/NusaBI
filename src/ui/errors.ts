import { ImportError } from '../engine/import/importer';
import { TopNError } from '../visuals/topN';
import { TeamError, teamErrorText } from '../app/teamError';
import { MULTIPLE_VALUES_ERROR } from '../engine/measure/compiler';
import { MeasureError, type MeasureErrorCode } from '../engine/measure/errors';
import { TransformError } from '../engine/transform/errors';
import { isMessageKey, type TFunction } from '../i18n';
import { PlanError } from '../model/planner';
import { VisualQueryError } from '../visuals/query';

export function describeMeasureError(e: Pick<MeasureError, 'code' | 'params'>, t: TFunction): string {
  const params: Record<string, string | number> = { ...e.params };
  if (e.code === 'wrongArgCount') {
    const min = Number(params.min);
    const max = Number(params.max);
    params.range = max === min ? String(min) : max < 0 ? `≥ ${min}` : `${min}–${max}`;
  }
  let msg = t(`measureError.${e.code}`, params);
  if (e.code === 'unexpectedEnd' && params.expected) msg += ` ${t('measureError.expected', params)}`;
  return msg;
}

/** Pesan galat langkah transformasi (dari TransformError atau masalah tersimpan di metadata tabel). */
export function describeTransformIssue(issue: { code: string; params: Record<string, string | number> }, t: TFunction): string {
  if (issue.code === 'invalidExpression' && typeof issue.params.exprCode === 'string') {
    const message = describeMeasureError({ code: issue.params.exprCode as MeasureErrorCode, params: issue.params }, t);
    return t('transformError.invalidExpression', { message });
  }
  const key = `transformError.${issue.code}`;
  return isMessageKey(key) ? t(key, issue.params) : t('transformError.sqlError', { message: issue.code });
}

export const ENCODING_LABEL: Record<string, string> = {
  'utf-8': 'UTF-8',
  'utf-16': 'UTF-16',
  'latin-1': 'Latin-1 (ISO-8859-1)',
  'windows-1252': 'Windows-1252',
};

/** Pesan galat yang dapat dibaca pengguna untuk semua jenis galat aplikasi. */
export function describeError(e: unknown, t: TFunction): string {
  if (e instanceof TeamError) return teamErrorText(e, t);
  if (e instanceof MeasureError) return describeMeasureError(e, t);
  if (e instanceof TransformError) {
    const params = e.detail ? { ...e.params, ...e.detail.params, exprCode: e.detail.code } : e.params;
    return describeTransformIssue({ code: e.code, params }, t);
  }
  if (e instanceof VisualQueryError) {
    if (e.code === 'needsFields') return t('visual.needsFields');
    if (e.code === 'needsBase' || e.code === 'needsParameter' || e.code === 'needsDate') return t(`visual.${e.code}`, { name: e.measureName });
    if (e.code === 'measureError' && e.measureError) {
      return t('visual.measureError', { name: e.measureName, message: describeMeasureError(e.measureError, t) });
    }
    return t('plan.unknownTable');
  }
  if (e instanceof PlanError) return t(`plan.${e.code}`, e.params);
  if (e instanceof TopNError) return t(`filter.error.${e.code}`, e.params);
  if (e instanceof ImportError) {
    switch (e.code) {
      case 'legacyExcel':
        return t('import.legacyExcel');
      case 'emptyFile':
        return t('import.emptyFile');
      case 'noSheets':
        return t('import.noSheets');
      case 'parseFailed':
        return t('import.parseFailed', { detail: describeImportDetail(e.detail, t) });
      case 'encoding':
        return t('import.encodingFailed', { encoding: ENCODING_LABEL[e.detail] ?? e.detail });
      default:
        return t('import.unsupported', { file: e.detail });
    }
  }
  if (e instanceof Error) {
    // VALUES sebagai nilai tunggal dengan banyak nilai memicu error() di SQL (lihat kompilator measure).
    if (e.message.includes(MULTIPLE_VALUES_ERROR)) return t('measureError.multipleValues');
    return describeEngineError(e.message, t) ?? e.message;
  }
  return String(e);
}

/** Pola galat DuckDB ("Conversion Error: …", "Out of Range Error: …"). */
const ENGINE_ERROR = /^([A-Z][A-Za-z ]+) Error: /;

/**
 * Galat mesin query (DuckDB) menjadi kalimat berbahasa antarmuka tanpa potongan SQL (T22, T31).
 * Mengembalikan null bila pesan bukan galat DuckDB.
 */
export function describeEngineError(message: string, t: TFunction): string | null {
  const m = ENGINE_ERROR.exec(message.trim());
  if (!m) return null;
  // Buang konteks SQL ("LINE 5: …", baris kode dan tanda ^) yang disertakan DuckDB.
  const body = message
    .trim()
    .slice(m[0].length)
    .split(/\n|\s+LINE \d+:/)[0]!
    .trim();
  if (/square root of a negative/i.test(body)) return t('engine.sqrtNegative');
  if (/logarithm of (zero|a negative)/i.test(body)) return t('engine.logInvalid');
  const date = /invalid date field format: "([^"]*)"/i.exec(body) ?? /date field value out of range: "([^"]*)"/i.exec(body);
  if (date) return t('engine.invalidDate', { value: date[1]! });
  const conv = /Could not convert string ['"](.*?)['"] to ['"]?([A-Z0-9]+)/i.exec(body);
  if (conv) return t('engine.conversion', { value: conv[1]!, type: conv[2]! });
  const col = /column named "([^"]+)"/i.exec(body) ?? /Referenced column "([^"]+)" not found/i.exec(body);
  if (col) return t('engine.missingColumn', { column: col[1]! });
  if (m[1] === 'Out of Range') return t('engine.outOfRange', { detail: body });
  return t('engine.generic', { detail: body.length > 160 ? `${body.slice(0, 157)}…` : body });
}

/** Rincian galat baca berkas (pesan pustaka atau DuckDB) menjadi kalimat antarmuka (T31). */
export function describeImportDetail(detail: string, t: TFunction): string {
  // Rincian teknis tetap tersedia di konsol untuk pelaporan.
  console.warn('[NusaBI] rincian galat impor:', detail);
  if (/JSON|Unexpected (token|end)|Unterminated string/i.test(detail)) return t('import.badJson');
  if (/xlsx|zip|central directory|End of data reached/i.test(detail)) return t('import.badExcel');
  if (/parquet|PAR1/i.test(detail)) return t('import.badParquet');
  if (/sniff|dialect|CSV Error|not possible to automatically detect/i.test(detail)) return t('import.badCsv');
  return describeEngineError(detail, t) ?? t('import.badFile');
}

/** Alasan berkas laporan ditolak menjadi kalimat antarmuka tanpa pesan parser mentah (T31). */
export function describeReportReason(reason: string, t: TFunction): string {
  console.warn('[NusaBI] rincian laporan tidak valid:', reason);
  if (/^JSON:/.test(reason)) return t('open.badJson');
  if (/Failed to fetch|incorrect header check|gzip|inflate|decompress|invalid (stored|block)|IPC|Arrow|base64/i.test(reason)) return t('open.badData');
  const path = /^(\$[^:]*):/.exec(reason);
  if (path) return t('open.badStructure', { path: path[1]! });
  return t('import.badFile');
}
