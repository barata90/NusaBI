import { localeOf, t, useLangStore } from '../i18n';
import type { Scalar } from '../model/filters';
import { useReportStore } from '../report/store';
import { collectPage } from '../output/collect';
import type { PageContent, VisualContent } from '../output/content';
import { pptxFile, type Slide } from '../output/pptx';
import { xlsxFile, type Sheet } from '../output/xlsx';
import { makeChartEnv } from '../visuals/chartEnv';
import { formatValue } from '../visuals/format';
import { INK_SLOT } from '../visuals/theme';
import { download } from './actions';
import { usePublishStore } from './publish';
import { toast, useUiStore } from './uiStore';

const MOST_ROWS = 13;
const MOST_COLUMNS = 14;

function slidesOf(page: PageContent, locale: string): Slide[] {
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

function sheetsOf(page: PageContent): Sheet[] {
  const out: Sheet[] = [];
  if (page.figures.length) out.push({ name: page.name, notes: [page.name], columns: [{ label: t('out.figure'), dataType: 'text' }, { label: t('out.value'), dataType: 'text' }], rows: page.figures.map((f) => [f.label, f.text]) });
  for (const v of page.visuals) if (v.columns.length) out.push({ name: v.title, notes: [v.title, ...(v.conclusion ? [v.conclusion] : [])], columns: v.columns, rows: v.rows });
  return out;
}

/** PowerPoint dengan grafik yang dapat disunting, atau Excel dengan satu lembar per visual. */
export async function exportOffice(kind: 'pptx' | 'xlsx', scope: 'page' | 'all'): Promise<void> {
  const ui = useUiStore.getState();
  const locale = localeOf(useLangStore.getState().lang);
  const report = useReportStore.getState();
  const env = makeChartEnv(t, locale, 'light', report.theme.paletteId);
  ui.setBusy(t('out.busy'));
  try {
    const pages: PageContent[] = [];
    for (const p of scope === 'all' ? report.pages : report.pages.filter((x) => x.id === report.activePageId)) pages.push(await collectPage(p, env));
    const title = usePublishStore.getState().publication?.title ?? pages[0]?.name ?? 'NusaBI';
    const name = (scope === 'all' ? title : `${title} - ${pages[0]!.name}`).replace(/[\\/:*?"<>|]+/g, ' ').trim();
    if (kind === 'xlsx') {
      download(new Blob([xlsxFile(pages.flatMap(sheetsOf)) as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${name}.xlsx`);
    } else {
      // Warna grafik pertama di laporan menjadi warna utama slide.
      const slots = report.pages.flatMap((p) => p.visuals.flatMap((v) => v.options.slots?.[0] ?? [])).filter((s) => s !== INK_SLOT);
      const lead = slots.sort((a, b) => slots.filter((x) => x === b).length - slots.filter((x) => x === a).length)[0] ?? 0;
      const css = getComputedStyle(document.documentElement);
      const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date());
      const file = pptxFile({
        title,
        subtitle: [scope === 'all' ? '' : pages[0]!.name, date].filter(Boolean).join(', '),
        slides: pages.flatMap((p) => slidesOf(p, locale)),
        colors: [env.palette[lead]!, ...env.palette.filter((_, i) => i !== lead)],
        ink: env.tokens.textPrimary,
        cover: css.getPropertyValue('--reader-head').trim().startsWith('#') ? css.getPropertyValue('--reader-head').trim() : '#EEF3F1',
        font: 'Calibri',
      });
      download(new Blob([file as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), `${name}.pptx`);
    }
    toast('success', t(kind === 'pptx' ? 'out.donePptx' : 'out.doneXlsx'));
  } catch (e) {
    toast('error', t('out.failed', { message: e instanceof Error ? e.message : String(e) }));
  } finally {
    ui.setBusy(null);
  }
}

