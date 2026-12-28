import { code } from '../engine/again';
import { quoteIdent } from '../engine/sql';
import { localeOf, t, useLangStore } from '../i18n';
import { modelSnapshot } from '../model/store';
import { useReportStore } from '../report/store';
import { collectPage } from '../output/collect';
import type { PageContent } from '../output/content';
import { sheetsOf, slideColors, slidesOf } from '../output/deck';
import { csvText } from '../output/csv';
import { pptxFile } from '../output/pptx';
import { summaryText, tourSteps } from '../output/tour';
import { xlsxFile } from '../output/xlsx';
import { makeChartEnv } from '../visuals/chartEnv';
import { download } from './actions';
import { usePublishStore } from './publish';
import { useRoleStore } from './role';
import { runQuery } from './services';
import { toast, useUiStore } from './uiStore';

/** Seluruh laporan sebagai proyek Power BI. Bila dilihat sebagai sebuah peran, hanya baris peran itu yang ikut. */
export async function exportPowerBi(): Promise<void> {
  const ui = useUiStore.getState();
  const report = useReportStore.getState();
  ui.setBusy(t('out.busy'));
  try {
    const { powerBiProject } = await code(() => import('../output/powerbi'));
    const { strToU8, zipSync } = await code(() => import('fflate'));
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
    const [{ dbtProject, dbtTables }, { strToU8, zipSync }] = await Promise.all([code(() => import('../output/dbt')), code(() => import('fflate'))]);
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
      download(new Blob([xlsxFile(pages.flatMap((p) => sheetsOf(p, t))) as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${name}.xlsx`);
    } else {
      const css = getComputedStyle(document.documentElement);
      const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date());
      const file = pptxFile({
        title,
        subtitle: [scope === 'all' ? '' : pages[0]!.name, date].filter(Boolean).join(', '),
        slides: pages.flatMap((p) => slidesOf(p, locale, t)),
        colors: slideColors(report.pages, env.palette),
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

