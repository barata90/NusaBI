import { ImportError } from '../engine/import/importer';
import { TopNError } from '../visuals/topN';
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
  if (e instanceof MeasureError) return describeMeasureError(e, t);
  if (e instanceof TransformError) {
    const params = e.detail ? { ...e.params, ...e.detail.params, exprCode: e.detail.code } : e.params;
    return describeTransformIssue({ code: e.code, params }, t);
  }
  if (e instanceof VisualQueryError) {
    if (e.code === 'needsFields') return t('visual.needsFields');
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
        return t('import.parseFailed', { detail: e.detail });
      case 'encoding':
        return t('import.encodingFailed', { encoding: ENCODING_LABEL[e.detail] ?? e.detail });
      default:
        return t('import.unsupported', { file: e.detail });
    }
  }
  if (e instanceof Error) {
    // VALUES sebagai nilai tunggal dengan banyak nilai memicu error() di SQL (lihat kompilator measure).
    if (e.message.includes(MULTIPLE_VALUES_ERROR)) return t('measureError.multipleValues');
    return e.message;
  }
  return String(e);
}
