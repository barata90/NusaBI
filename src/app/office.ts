import { quoteIdent } from '../engine/sql';
import { localeOf, t, useLangStore } from '../i18n';
import type { Scalar } from '../model/filters';
import { modelSnapshot } from '../model/store';
import { useReportStore } from '../report/store';
import { collectPage } from '../output/collect';
import type { PageContent, VisualContent } from '../output/content';
import { csvText } from '../output/csv';
import { pptxFile, type Slide } from '../output/pptx';
import { summaryText, tourSteps } from '../output/tour';
import { xlsxFile, type Sheet } from '../output/xlsx';
import { makeChartEnv } from '../visuals/chartEnv';
import { formatValue } from '../visuals/format';
import { INK_SLOT } from '../visuals/theme';
import { download } from './actions';
import { usePublishStore } from './publish';
import { useRoleStore } from './role';
import { runQuery } from './services';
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

/** Seluruh laporan sebagai proyek Power BI. Bila dilihat sebagai sebuah peran, hanya baris peran itu yang ikut. */
export async function exportPowerBi(): Promise<void> {
  const ui = useUiStore.getState();
  const report = useReportStore.getState();
  ui.setBusy(t('out.busy'));
  try {
    const { powerBiProject } = await import('../output/powerbi');
    const { strToU8, zipSync } = await import('fflate');
    const model = modelSnapshot();
    const tables = useRoleStore.getState().tables ?? model.tables;
    const data: Record<string, string> = {};
    for (const x of tables) data[x.id] = csvText(await runQuery(`SELECT ${x.columns.map((c) => quoteIdent(c.name)).join(', ')} FROM ${quoteIdent(x.sqlName)}`));
    const name = (usePublishStore.getState().publication?.title ?? useReportStore.getState().pages[0]?.name ?? 'NusaBI').trim();
    const env = makeChartEnv(t, 'en-US', 'light', report.theme.paletteId);
    const files = powerBiProject({ name, model, pages: report.pages, filters: report.filters, data, palette: env.palette, ink: env.tokens.textPrimary, t });
    download(new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - Power BI.zip`);
    toast('success', t('out.donePowerbi'));
  } catch (e) {
    toast('error', t('out.failed', { message: e instanceof Error ? e.message : String(e) }));
  } finally {
    ui.setBusy(null);
  }
}

/**
 * Laporan sebagai proyek dbt yang memperbarui dan memeriksa datanya setiap hari. Bila dilihat sebagai sebuah peran,
 * yang ditulis hanya tabel jadi dengan baris peran itu, tanpa data mentah dan langkahnya.
 */
export async function exportDbt(): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('out.busy'));
  try {
    const [{ dbtProject, dbtTables }, { strToU8, zipSync }] = await Promise.all([import('../output/dbt'), import('fflate')]);
    const role = useRoleStore.getState().tables;
    const model = role ? { ...modelSnapshot(), tables: role } : modelSnapshot();
    const tables = await dbtTables({ query: runQuery }, model, Boolean(role));
    const name = (usePublishStore.getState().publication?.title ?? useReportStore.getState().pages[0]?.name ?? 'NusaBI').trim();
    const files = dbtProject({ name, model, tables, t });
    download(new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim()} - dbt.zip`);
    toast('success', t('out.doneDbt'));
  } catch (e) {
    toast('error', t('out.failed', { message: e instanceof Error ? e.message : String(e) }));
  } finally {
    ui.setBusy(null);
  }
}

/** Ringkasan halaman yang terbuka sebagai teks biasa di papan klip; tanpa izin papan klip, sebagai berkas teks. */
export async function copySummary(): Promise<void> {
  const { pages, activePageId, theme } = useReportStore.getState();
  const page = pages.find((p) => p.id === activePageId);
  if (!page) return;
  const content = await collectPage(page, makeChartEnv(t, localeOf(useLangStore.getState().lang), 'light', theme.paletteId));
  const text = summaryText(content, tourSteps(page, content, t));
  try {
    await navigator.clipboard.writeText(text);
    toast('success', t('out.copied'));
  } catch {
    download(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${page.name.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.txt`);
  }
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

