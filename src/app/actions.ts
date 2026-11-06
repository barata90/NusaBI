import { browserEngine } from '../engine/duckdb';
import {
  applyTypeOverrides,
  changeColumnType,
  defaultTableName,
  detectFormat,
  ImportError,
  importCsv,
  importParsed,
  previewCsv,
  previewParsed,
  tableColumns,
  tableRowCount,
  type ImportEngine,
  type ImportPreview,
} from '../engine/import/importer';
import { parseExcel, parseJson, parseParquet } from '../engine/import/sources';
import { makeSqlTableName, quoteIdent } from '../engine/sql';
import { localeOf, t, useLangStore } from '../i18n';
import { findAmbiguity } from '../model/graph';
import { checkRelationship, judgeRelationship, suggestRelationships, type RelationshipCheck, type RelationshipVerdict } from '../model/relationships';
import { modelSnapshot, newId, useModelStore } from '../model/store';
import {
  sqlTypeForDataType,
  type CsvOptions,
  type DataType,
  type ExcelOptions,
  type Relationship,
  type SourceFormat,
  type TableMeta,
} from '../model/types';
import {
  REPORT_FORMAT,
  REPORT_VERSION,
  ReportFormatError,
  decodeTableData,
  encodeTableData,
  parseReportText,
  safeFileName,
  type ReportFile,
} from '../report/serialize';
import { useReportStore } from '../report/store';
import { describeError } from '../ui/errors';
import { confirmAction, toast, useUiStore } from './uiStore';
import { queryCache } from './services';

const engine: ImportEngine = browserEngine;

export interface ImportSettings {
  name: string;
  format: SourceFormat;
  csv?: CsvOptions;
  excel?: ExcelOptions;
}

function tr(e: unknown): string {
  return describeError(e, t);
}

export function formatOf(file: File): SourceFormat {
  const format = detectFormat(file.name);
  if (!format) throw new ImportError('unsupportedFormat', file.name);
  return format;
}

export function suggestTableName(fileName: string): string {
  const base = defaultTableName(fileName);
  const names = new Set(useModelStore.getState().tables.map((x) => x.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

export async function previewFile(file: File, settings: ImportSettings): Promise<ImportPreview> {
  switch (settings.format) {
    case 'csv':
      return previewCsv(engine, file, settings.csv ?? {});
    case 'excel':
      return previewParsed(await parseExcel(file, settings.excel?.sheet, settings.excel?.header ?? true));
    case 'parquet':
      return previewParsed(await parseParquet(file));
    case 'json':
      return previewParsed(await parseJson(file));
  }
}

/** Memuat file ke tabel fisik `sqlName` sesuai opsi sumber, lalu menerapkan ulang penggantian tipe. */
async function loadIntoTable(file: File, sqlName: string, format: SourceFormat, csv?: CsvOptions, excel?: ExcelOptions): Promise<string[]> {
  let warnings: string[] = [];
  switch (format) {
    case 'csv':
      warnings = (await importCsv(engine, file, sqlName, csv ?? {})).warnings;
      break;
    case 'excel':
      await importParsed(engine, await parseExcel(file, excel?.sheet, excel?.header ?? true), sqlName);
      break;
    case 'parquet':
      await importParsed(engine, await parseParquet(file), sqlName);
      break;
    case 'json':
      await importParsed(engine, await parseJson(file), sqlName);
      break;
  }
  return warnings;
}

export async function importFile(file: File, settings: ImportSettings): Promise<TableMeta | null> {
  const ui = useUiStore.getState();
  ui.setBusy(t('import.importing'));
  try {
    const model = useModelStore.getState();
    const sqlName = makeSqlTableName(settings.name, model.tables.map((x) => x.sqlName));
    const warnings = await loadIntoTable(file, sqlName, settings.format, settings.csv, settings.excel);
    const columns = await tableColumns(engine, sqlName);
    const rowCount = await tableRowCount(engine, sqlName);
    const meta: TableMeta = {
      id: newId('tbl'),
      name: settings.name,
      sqlName,
      columns,
      rowCount,
      source: { format: settings.format, fileName: file.name, fileSize: file.size, csv: settings.csv, excel: settings.excel },
    };
    model.addTable(meta);
    ui.selectTable(meta.id);
    toast('success', t('import.done', { name: meta.name, rows: rowCount.toLocaleString(localeOf(useLangStore.getState().lang)), cols: columns.length }));
    for (const w of warnings) if (w === 'csvAllVarchar') toast('warning', t('import.csvAllVarchar'));
    return meta;
  } catch (e) {
    toast('error', t('import.failed', { message: tr(e) }));
    return null;
  } finally {
    ui.setBusy(null);
  }
}

/**
 * Memuat ulang data tabel dari file (dipakai saat membuka laporan tanpa data tertanam).
 * Kolom yang dipakai model wajib ada; tipe yang dicatat di model dipulihkan.
 */
export async function reloadTableFromFile(meta: TableMeta, file: File): Promise<{ missing: string[] }> {
  if (meta.source.format === 'derived') return { missing: [] };
  const format = meta.source.format;
  const tmp = makeSqlTableName(`${meta.name}_tmp`, useModelStore.getState().tables.map((x) => x.sqlName));
  await loadIntoTable(file, tmp, format, meta.source.csv, meta.source.excel);
  const cols = await tableColumns(engine, tmp);
  const missing = meta.columns.filter((c) => !cols.some((x) => x.name === c.name)).map((c) => c.name);
  if (missing.length) {
    await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(tmp)}`);
    return { missing };
  }
  await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(meta.sqlName)}`);
  await engine.exec(`ALTER TABLE ${quoteIdent(tmp)} RENAME TO ${quoteIdent(meta.sqlName)}`);
  await applyTypeOverrides(engine, meta.sqlName, meta.source);
  await reconcileTypes(meta);
  const columns = await tableColumns(engine, meta.sqlName);
  const rowCount = await tableRowCount(engine, meta.sqlName);
  useModelStore.getState().updateTable(meta.id, { columns, rowCount, source: { ...meta.source, fileName: file.name, fileSize: file.size } });
  return { missing: [] };
}

/** Menyamakan tipe fisik kolom dengan tipe yang tercatat di model (setelah impor ulang). */
async function reconcileTypes(meta: TableMeta): Promise<void> {
  const actual = await tableColumns(engine, meta.sqlName);
  for (const col of meta.columns) {
    const now = actual.find((c) => c.name === col.name);
    if (!now || now.dataType === col.dataType) continue;
    if (col.dataType === 'other' || col.dataType === 'time') continue;
    await changeColumnType(engine, meta.sqlName, col.name, col.dataType);
  }
}

export async function deleteTable(id: string): Promise<void> {
  const table = useModelStore.getState().tables.find((x) => x.id === id);
  if (!table) return;
  if (!(await confirmAction(t('data.confirmDelete', { name: table.name }), true))) return;
  await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(table.sqlName)}`);
  useModelStore.getState().removeTable(id);
  useReportStore.getState().pruneFields((ref) => ref.kind !== 'measure' && ref.tableId === id);
  const ui = useUiStore.getState();
  if (ui.selectedTableId === id) ui.selectTable(useModelStore.getState().tables[0]?.id ?? null);
}

export function renameTable(id: string, name: string): boolean {
  const trimmed = name.trim();
  const tables = useModelStore.getState().tables;
  if (!trimmed) {
    toast('error', t('import.nameEmpty'));
    return false;
  }
  if (tables.some((x) => x.id !== id && x.name.toLowerCase() === trimmed.toLowerCase())) {
    toast('error', t('import.nameTaken'));
    return false;
  }
  useModelStore.getState().renameTable(id, trimmed);
  return true;
}

export async function changeType(tableId: string, column: string, to: DataType, dateFormat?: string): Promise<void> {
  const table = useModelStore.getState().tables.find((x) => x.id === tableId);
  if (!table) return;
  try {
    await changeColumnType(engine, table.sqlName, column, to, dateFormat);
    const columns = await tableColumns(engine, table.sqlName);
    const typeOverrides = { ...(table.source.typeOverrides ?? {}), [column]: to };
    const typeOverrideFormats = { ...(table.source.typeOverrideFormats ?? {}) };
    if (dateFormat) typeOverrideFormats[column] = dateFormat;
    else delete typeOverrideFormats[column];
    useModelStore.getState().updateTable(tableId, { columns, source: { ...table.source, typeOverrides, typeOverrideFormats } });
    toast('success', t('data.typeChanged', { column, type: t(`type.${to}`) }));
  } catch (e) {
    toast('error', tr(e));
  }
}

// -----------------------------------------------------------------------------
// Relasi

export async function evaluateRelationship(
  candidate: Omit<Relationship, 'id' | 'active'>,
): Promise<{ check: RelationshipCheck; verdict: RelationshipVerdict }> {
  const { tables, relationships } = modelSnapshot();
  const check = await checkRelationship(engine, tables, candidate);
  const verdict = judgeRelationship(tables, relationships, { ...candidate, id: 'candidate', active: true }, check);
  return { check, verdict };
}

export async function createRelationship(candidate: Omit<Relationship, 'id' | 'active'>): Promise<RelationshipVerdict> {
  const { verdict } = await evaluateRelationship(candidate);
  if (verdict.ok) {
    useModelStore.getState().addRelationship({ ...candidate, id: newId('rel'), active: verdict.active });
    toast(verdict.active ? 'success' : 'warning', verdict.active ? t('rel.created') : t('rel.inactiveAmbiguity'));
  }
  return verdict;
}

export async function autoDetectRelationships(): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('common.loading'));
  try {
    const { tables, relationships } = modelSnapshot();
    const suggestions = await suggestRelationships(engine, tables, relationships);
    let created = 0;
    for (const s of suggestions) {
      const verdict = await createRelationshipQuiet(s);
      if (verdict) created++;
    }
    toast(created ? 'success' : 'info', created ? t('rel.suggestions', { n: created }) : t('rel.noSuggestions'));
  } catch (e) {
    toast('error', tr(e));
  } finally {
    ui.setBusy(null);
  }
}

async function createRelationshipQuiet(candidate: Omit<Relationship, 'id' | 'active'>): Promise<boolean> {
  const { verdict } = await evaluateRelationship(candidate);
  if (!verdict.ok) return false;
  useModelStore.getState().addRelationship({ ...candidate, id: newId('rel'), active: verdict.active });
  return true;
}

export function toggleRelationship(id: string): void {
  const { tables, relationships } = modelSnapshot();
  const rel = relationships.find((r) => r.id === id);
  if (!rel) return;
  if (!rel.active) {
    const next = relationships.map((r) => (r.id === id ? { ...r, active: true } : r));
    if (findAmbiguity(tables, next)) {
      toast('error', t('rel.cannotActivate'));
      return;
    }
  }
  useModelStore.getState().updateRelationship(id, { active: !rel.active });
}

// -----------------------------------------------------------------------------
// Measure

export async function deleteMeasure(id: string): Promise<void> {
  const m = useModelStore.getState().measures.find((x) => x.id === id);
  if (!m) return;
  if (!(await confirmAction(t('measure.confirmDelete', { name: m.name }), true))) return;
  useModelStore.getState().removeMeasure(id);
  useReportStore.getState().pruneFields((ref) => ref.kind === 'measure' && ref.measureId === id);
  if (useUiStore.getState().measureEditorId === id) useUiStore.getState().editMeasure(null);
}

// -----------------------------------------------------------------------------
// Laporan: baru, simpan, buka

export function isDirty(): boolean {
  return useModelStore.getState().revision > 0 || useReportStore.getState().revision > 0;
}

function markSaved(): void {
  useModelStore.setState({ revision: 0 });
  useReportStore.setState({ revision: 0 });
}

async function dropAllTables(): Promise<void> {
  for (const table of useModelStore.getState().tables) {
    await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(table.sqlName)}`);
  }
  queryCache.clear();
}

export async function newReport(): Promise<void> {
  if (isDirty() && !(await confirmAction(t('file.confirmNew')))) return;
  await dropAllTables();
  useModelStore.getState().reset();
  useReportStore.getState().reset(t('report.page', { n: 1 }));
  useUiStore.getState().selectTable(null);
  useUiStore.getState().editMeasure(null);
}

export function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function buildReportFile(name: string, embed: boolean): Promise<ReportFile> {
  const model = modelSnapshot();
  const { pages, theme } = useReportStore.getState();
  const file: ReportFile = {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    app: `NusaBI ${__APP_VERSION__}`,
    savedAt: new Date().toISOString(),
    name,
    model: structuredClone(model),
    report: structuredClone({ pages, theme }),
  };
  if (embed) {
    file.data = {};
    for (const table of model.tables) {
      const ipc = await browserEngine.exportIPC(`SELECT * FROM ${quoteIdent(table.sqlName)}`);
      file.data[table.id] = await encodeTableData(ipc, table.rowCount);
    }
  }
  return file;
}

export async function saveReport(name: string, embed: boolean): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('common.loading'));
  try {
    const file = await buildReportFile(name, embed);
    const fileName = safeFileName(name);
    download(new Blob([JSON.stringify(file)], { type: 'application/json' }), fileName);
    markSaved();
    toast('success', t('save.done', { name: fileName }));
  } catch (e) {
    toast('error', t('save.failed', { message: tr(e) }));
  } finally {
    ui.setBusy(null);
  }
}

/** Membuat tabel kosong sesuai skema agar visual tetap dapat dirender sebelum data dihubungkan. */
async function createEmptyTable(table: TableMeta): Promise<void> {
  const cols = table.columns.map((c) => `${quoteIdent(c.name)} ${c.dataType === 'other' ? c.sqlType : sqlTypeForDataType(c.dataType)}`);
  await engine.exec(`CREATE OR REPLACE TABLE ${quoteIdent(table.sqlName)} (${cols.join(', ') || '"Kolom 1" VARCHAR'})`);
}

/** Memuat isi ReportFile ke engine dan store. Mengembalikan tabel yang masih butuh file sumber. */
export async function applyReportFile(file: ReportFile): Promise<TableMeta[]> {
  await dropAllTables();
  const pending: TableMeta[] = [];
  const tables: TableMeta[] = [];
  for (const table of file.model.tables) {
    const embedded = file.data?.[table.id];
    if (embedded) {
      const ipc = await decodeTableData(embedded);
      await browserEngine.importIPC(ipc, table.sqlName);
      await reconcileTypes(table);
      tables.push({ ...table, rowCount: await tableRowCount(engine, table.sqlName) });
    } else {
      await createEmptyTable(table);
      tables.push({ ...table, rowCount: 0 });
      pending.push(table);
    }
  }
  useModelStore.getState().replaceAll({ ...file.model, tables });
  useReportStore.getState().replaceAll(file.report);
  useUiStore.getState().selectTable(tables[0]?.id ?? null);
  useUiStore.getState().editMeasure(null);
  return pending;
}

export async function openReportFile(fileOrText: File | { name: string; text: string }): Promise<void> {
  if (isDirty() && !(await confirmAction(t('file.confirmNew')))) return;
  const ui = useUiStore.getState();
  ui.setBusy(t('open.loadingData'));
  try {
    const text = fileOrText instanceof File ? await fileOrText.text() : fileOrText.text;
    const report = parseReportText(text);
    const pending = await applyReportFile(report);
    ui.setView('report');
    if (pending.length) {
      ui.setRelink({
        tables: pending.map((x) => ({ tableId: x.id, name: x.name, fileName: x.source.fileName, format: x.source.format })),
      });
    } else {
      toast('success', t('open.loaded', { name: report.name }));
    }
  } catch (e) {
    if (e instanceof ReportFormatError) {
      toast('error', e.newerVersion ? t('open.newerVersion', { version: e.newerVersion }) : t('open.invalid', { reason: e.reason }));
    } else toast('error', t('open.invalid', { reason: tr(e) }));
  } finally {
    ui.setBusy(null);
  }
}

/** Menghubungkan file sumber ke tabel laporan yang belum memiliki data. */
export async function relinkTables(assignments: Array<{ tableId: string; file: File }>): Promise<string[]> {
  const problems: string[] = [];
  const ui = useUiStore.getState();
  ui.setBusy(t('open.loadingData'));
  try {
    for (const { tableId, file } of assignments) {
      const meta = useModelStore.getState().tables.find((x) => x.id === tableId);
      if (!meta) continue;
      try {
        const { missing } = await reloadTableFromFile(meta, file);
        if (missing.length) problems.push(t('relink.columnsMissing', { file: file.name, columns: missing.join(', ') }));
      } catch (e) {
        problems.push(`${file.name}: ${tr(e)}`);
      }
    }
    markSaved();
  } finally {
    ui.setBusy(null);
  }
  return problems;
}

export async function loadSample(): Promise<void> {
  if (isDirty() && !(await confirmAction(t('file.confirmNew')))) return;
  const ui = useUiStore.getState();
  ui.setBusy(t('open.loadingData'));
  try {
    const { sampleReport, sampleFiles } = await import('./sample');
    const pending = await applyReportFile(sampleReport());
    const files = await sampleFiles();
    for (const table of pending) {
      const file = files.find((f) => f.name === table.source.fileName);
      if (file) await reloadTableFromFile(table, file);
    }
    markSaved();
    ui.setView('report');
    toast('success', t('open.loaded', { name: sampleReport().name }));
  } catch (e) {
    toast('error', tr(e));
  } finally {
    ui.setBusy(null);
  }
}

// -----------------------------------------------------------------------------
// Ekspor halaman

export async function exportPage(kind: 'png' | 'pdf'): Promise<void> {
  const el = document.getElementById('report-canvas-export');
  const { pages, activePageId, theme } = useReportStore.getState();
  const page = pages.find((p) => p.id === activePageId);
  if (!el || !page) {
    toast('info', t('export.noPage'));
    return;
  }
  const ui = useUiStore.getState();
  ui.setBusy(t('common.loading'));
  try {
    const { toPng } = await import('html-to-image');
    const background = getComputedStyle(el).backgroundColor || (theme.mode === 'dark' ? '#0b0c0d' : '#ecebe6');
    const dataUrl = await toPng(el, {
      pixelRatio: 2,
      backgroundColor: background,
      filter: (node) => !(node instanceof HTMLElement && node.dataset.exportIgnore === 'true'),
    });
    const base = page.name.replace(/[\\/:*?"<>|]+/g, '-');
    if (kind === 'png') {
      const blob = await (await fetch(dataUrl)).blob();
      download(blob, `${base}.png`);
      toast('success', t('export.done', { name: `${base}.png` }));
    } else {
      const { jsPDF } = await import('jspdf');
      const w = el.scrollWidth;
      const h = el.scrollHeight;
      const pdf = new jsPDF({ orientation: w >= h ? 'landscape' : 'portrait', unit: 'px', format: [w, h], hotfixes: ['px_scaling'] });
      pdf.addImage(dataUrl, 'PNG', 0, 0, w, h);
      pdf.save(`${base}.pdf`);
      toast('success', t('export.done', { name: `${base}.pdf` }));
    }
  } catch (e) {
    toast('error', t('export.failed', { message: tr(e) }));
  } finally {
    ui.setBusy(null);
  }
}

/** Memilah file yang dijatuhkan: laporan dibuka, data dimasukkan antrean impor. */
export function handleDroppedFiles(files: File[]): void {
  const reports = files.filter((f) => f.name.toLowerCase().endsWith('.nusabi.json'));
  const data = files.filter((f) => !f.name.toLowerCase().endsWith('.nusabi.json'));
  if (reports[0]) void openReportFile(reports[0]);
  const supported: File[] = [];
  for (const f of data) {
    try {
      formatOf(f);
      supported.push(f);
    } catch (e) {
      toast('error', e instanceof ImportError && e.code === 'legacyExcel' ? t('import.legacyExcel') : t('import.unsupported', { file: f.name }));
    }
  }
  if (supported.length) {
    useUiStore.getState().enqueueImports(supported);
    useUiStore.getState().setView('data');
  }
}
