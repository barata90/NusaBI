import type { TFunction } from '../i18n';
import type { Scalar } from '../model/filters';
import type { Page } from '../report/types';
import { formatValue } from '../visuals/format';
import { INK_SLOT } from '../visuals/theme';
import type { PageContent, VisualContent } from './content';
import type { Slide } from './pptx';
import type { Sheet } from './xlsx';

/** Dari isi halaman ke slide dan lembar Excel. */
const MOST_ROWS = 13;
const MOST_COLUMNS = 14;

export function slidesOf(page: PageContent, locale: string, t: TFunction): Slide[] {
  const out: Slide[] = [];
  if (page.figures.length) out.push({ title: page.name, figures: page.figures });
  for (const v of page.visuals) {
    const lead = v.conclusion;
    if (!v.columns.length) continue;
    const slide: Slide = { title: v.title, ...(lead ? { lead } : {}), ...(v.subtitle ? { note: v.subtitle } : {}) };
    if (v.chart && v.chart.categories.length <= 200) slide.chart = v.chart;
    else {
      // Kolom yang sama dengan di layar; baris selebihnya ada di Excel.
      const shown = v.columns.slice(0, MOST_COLUMNS);
      const text = (r: VisualContent['rows'][number]) => shown.map((c, j) => (r[j] === null ? '' : formatValue(r[j] as Scalar, c.dataType, locale, c.format)));
      slide.table = { columns: shown.map((c) => c.label), rows: v.rows.slice(0, MOST_ROWS).map(text), numeric: shown.map((c) => c.dataType === 'integer' || c.dataType === 'decimal') };
      const more = [v.rows.length > MOST_ROWS ? t('out.moreRows', { n: v.rows.length - MOST_ROWS }) : '', v.columns.length > MOST_COLUMNS ? t('out.moreColumns') : ''];
      slide.note = [slide.note, ...more].filter(Boolean).join(' ') || undefined;
    }
    out.push(slide);
  }
  return out;
}

export function sheetsOf(page: PageContent, t: TFunction): Sheet[] {
  const out: Sheet[] = [];
  if (page.figures.length) out.push({ name: page.name, notes: [page.name], columns: [{ label: t('out.figure'), dataType: 'text' }, { label: t('out.value'), dataType: 'text' }], rows: page.figures.map((f) => [f.label, f.text]) });
  for (const v of page.visuals) if (v.columns.length) out.push({ name: v.title, notes: [v.title, ...(v.conclusion ? [v.conclusion] : [])], columns: v.columns, rows: v.rows });
  return out;
}

/** Warna grafik yang paling sering dipakai laporan menjadi warna utama slide. */
export function slideColors(pages: Page[], palette: string[]): string[] {
  const slots = pages.flatMap((p) => p.visuals.flatMap((v) => v.options.slots?.[0] ?? [])).filter((s) => s !== INK_SLOT);
  const lead = slots.sort((a, b) => slots.filter((x) => x === b).length - slots.filter((x) => x === a).length)[0] ?? 0;
  return [palette[lead]!, ...palette.filter((_, i) => i !== lead)];
}

export const fileNameOf = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ').trim();
