import type { GridLayout, VisualOptions, VisualType } from '../../report/types';
import { VISUALS } from '../../visuals/registry';
import type { TemplateFieldRef, TemplateVisual, Text2 } from '../types';

/** Penyingkat penulisan definisi template. */

export const t2 = (id: string, en: string): Text2 => ({ id, en });

export const col = (table: string, column: string): TemplateFieldRef => ({ kind: 'column', table, column });

export const msr = (measure: string): TemplateFieldRef => ({ kind: 'measure', measure });

/** Kolom tabel tanggal yang dibuat template. */
export const cal = {
  date: col('calendar', 'date'),
  year: col('calendar', 'year'),
  month: col('calendar', 'month'),
  monthName: col('calendar', 'monthName'),
  yearMonth: col('calendar', 'yearMonth'),
};

const layout = (x: number, y: number, w: number, h: number): GridLayout => ({ x, y, w, h });

/** Visual template dengan opsi bawaan jenisnya, ditimpa `options`. */
export function visual(
  id: string,
  type: VisualType,
  at: [number, number, number, number],
  fields: TemplateVisual['fields'],
  title?: Text2,
  options?: VisualOptions,
): TemplateVisual {
  return {
    id,
    type,
    layout: layout(...at),
    ...(title ? { title } : {}),
    fields,
    options: { ...structuredClone(VISUALS[type].defaultOptions), ...(options ?? {}) },
  };
}
