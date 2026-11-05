import { ImportError } from '../engine/import/importer';
import { MeasureError } from '../engine/measure/errors';
import type { TFunction } from '../i18n';
import { PlanError } from '../model/planner';
import { VisualQueryError } from '../visuals/query';

export function describeMeasureError(e: MeasureError, t: TFunction): string {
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

/** Pesan galat yang dapat dibaca pengguna untuk semua jenis galat aplikasi. */
export function describeError(e: unknown, t: TFunction): string {
  if (e instanceof MeasureError) return describeMeasureError(e, t);
  if (e instanceof VisualQueryError) {
    if (e.code === 'needsFields') return t('visual.needsFields');
    if (e.code === 'measureError' && e.measureError) {
      return t('visual.measureError', { name: e.measureName, message: describeMeasureError(e.measureError, t) });
    }
    return t('plan.unknownTable');
  }
  if (e instanceof PlanError) return t(`plan.${e.code}`, e.params);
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
      default:
        return t('import.unsupported', { file: e.detail });
    }
  }
  if (e instanceof Error) return e.message;
  return String(e);
}
