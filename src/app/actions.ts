import { code } from '../engine/again';
import { browserEngine } from '../engine/duckdb';
import {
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
  type ParsedTable,
} from '../engine/import/importer';
import { alignColumns } from '../engine/import/align';
import { parseExcel, parseJson, parseParquet } from '../engine/import/sources';
import { makeSqlTableName, quoteIdent } from '../engine/sql';
import { CALENDAR_TEXT, checkDateTable, type DateTableCheck } from '../engine/transform/calendar';
import { dependentsOf } from '../engine/transform/deps';
import {
  materializeAll,
  materializeTable,
  materializeWithDependents,
  physicalNames,
  rawTableName,
  separateRaw,
  type MaterializeOutcome,
} from '../engine/transform/materialize';
import type { TransformStep, TypeChange } from '../engine/transform/types';
import type { NumberParse } from '../engine/import/numbers';
import { localeOf, t, useLangStore } from '../i18n';
import { compareVersions } from '../report/compare';
import { findAmbiguity } from '../model/graph';
import { renamedColumns } from '../model/columnRename';
import { checkRelationship, judgeRelationship, suggestRelationshipsChecked, type RelationshipCheck, type RelationshipVerdict } from '../model/relationships';
import { modelSnapshot, newId, useModelStore } from '../model/store';
import {
  IMPORT_RULES,
  isGeneratedTable,
  sqlTypeForDataType,
  type CalendarSpec,
  type CsvOptions,
  type DatabaseSource,
  type DataType,
  type ExcelOptions,
  type Relationship,
  type SourceFormat,
  type StepIssue,
  type TableMeta,
} from '../model/types';
import {
  REPORT_FORMAT,
  REPORT_VERSION,
  ReportFormatError,
  decodeTableData,
  parseReportText,
  reportFileBlob,
  safeFileName,
  type ReportFile,
} from '../report/serialize';
import { useReportStore } from '../report/store';
import type { GeoAsset } from '../report/types';
import { formatBytes } from '../visuals/format';
import { GEO_EMBED_LIMIT, GeoError, geoForFile, geoTooLargeToEmbed, parseGeoJson } from '../visuals/geo';

export { geoTooLargeToEmbed };
import { describeError, describeReportReason, describeTransformIssue } from '../ui/errors';
import { confirmAction, toast, useUiStore } from './uiStore';
import { clearHistory } from './history';
import { encodeEmbedded } from '../report/embedEncode';
import { collectTextRuns } from './pdfText';
import { fileForRole } from './role';
import { queryCache } from './services';
import { publishReport, readDatabase, sourceLabel, team, useTeamStore, type Schedule } from './team';
import type { AccessRole } from '../govern/types';

const engine: ImportEngine = browserEngine;

export interface ImportSettings {
  name: string;
  format: SourceFormat;
  csv?: CsvOptions;
  excel?: ExcelOptions;
  /** Peringatan yang ditampilkan setelah impor berhasil (mis. tafsir angka yang dipilih, T02). */
  notices?: string[];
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

/** Pratinjau impor baru selalu memakai aturan impor terbaru (`IMPORT_RULES`). */
export async function previewFile(file: File, settings: ImportSettings): Promise<ImportPreview> {
  switch (settings.format) {
    case 'csv':
      return previewCsv(engine, file, settings.csv ?? {}, IMPORT_RULES);
    case 'excel':
      return previewParsed(await parseExcel(file, settings.excel?.sheet, settings.excel?.header ?? true, IMPORT_RULES, settings.excel ?? {}));
    case 'parquet':
      return previewParsed(await parseParquet(file));
    case 'json':
      return previewParsed(await parseJson(file, IMPORT_RULES));
  }
}

/**
 * Memuat file ke tabel fisik `sqlName` sesuai opsi sumber. `rules` adalah versi aturan impor sumber
 * (laporan lama tanpa nilai ini memakai aturan 1, sehingga angkanya tidak berubah).
 */
async function loadIntoTable(
  file: File,
  sqlName: string,
  format: SourceFormat,
  csv: CsvOptions | undefined,
  excel: ExcelOptions | undefined,
  rules: number,
  signal?: AbortSignal,
): Promise<string[]> {
  let warnings: string[] = [];
  const parsed = async (p: ParsedTable) => {
    if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
    warnings = p.warnings ?? [];
    await importParsed(engine, p, sqlName, signal);
  };
  switch (format) {
    case 'csv':
      warnings = (await importCsv(engine, file, sqlName, csv ?? {}, rules, signal)).warnings;
      break;
    case 'excel':
      await parsed(await parseExcel(file, excel?.sheet, excel?.header ?? true, rules, excel ?? {}));
      break;
    case 'parquet':
      await parsed(await parseParquet(file));
      break;
    case 'json':
      await parsed(await parseJson(file, rules));
      break;
  }
  return warnings;
}

/** Notifikasi untuk kode peringatan impor. */
function announceImportWarnings(warnings: string[]): void {
  for (const w of warnings) {
    if (w === 'csvAllVarchar') toast('warning', t('import.csvAllVarchar'));
    else if (w.startsWith('totalRowSkipped:')) toast('warning', t('import.totalRowSkipped', { label: w.slice('totalRowSkipped:'.length) }));
    else if (w === 'totalRowKept') toast('warning', t('import.totalRowKept'));
    else if (w.startsWith('bigIntText:')) toast('warning', t('import.bigIntText', { columns: w.slice('bigIntText:'.length) }));
  }
}

/** `quiet`: tanpa pemberitahuan per tabel, untuk beberapa berkas yang dimuat sekaligus. */
export async function importFile(file: File, settings: ImportSettings, { quiet = false }: { quiet?: boolean } = {}): Promise<TableMeta | null> {
  const ui = useUiStore.getState();
  // T32: impor yang berjalan dapat dibatalkan (tombol di indikator proses atau Escape).
  const controller = new AbortController();
  ui.setBusy(t('import.importing'), () => {
    controller.abort();
    // Mesin menghentikan perintah yang sedang berjalan pada titik aman berikutnya; sampai saat itu
    // indikator menyatakan pembatalan sedang berlangsung.
    useUiStore.getState().setBusy(t('import.cancelling'));
  });
  const model = useModelStore.getState();
  const sqlName = makeSqlTableName(settings.name, model.tables.map((x) => x.sqlName));
  try {
    const warnings = await loadIntoTable(file, sqlName, settings.format, settings.csv, settings.excel, IMPORT_RULES, controller.signal);
    if (controller.signal.aborted) throw new DOMException('Dibatalkan', 'AbortError');
    const columns = await tableColumns(engine, sqlName);
    const rowCount = await tableRowCount(engine, sqlName);
    const meta: TableMeta = {
      id: newId('tbl'),
      name: settings.name,
      sqlName,
      columns,
      rowCount,
      source: { format: settings.format, fileName: file.name, fileSize: file.size, csv: settings.csv, excel: settings.excel, importRules: IMPORT_RULES },
    };
    model.addTable(meta);
    ui.selectTable(meta.id);
    if (!quiet) toast('success', t('import.done', { name: meta.name, rows: rowCount.toLocaleString(localeOf(useLangStore.getState().lang)), cols: columns.length }));
    announceImportWarnings(warnings);
    for (const n of settings.notices ?? []) toast('warning', n);
    return meta;
  } catch (e) {
    if (controller.signal.aborted) {
      // Tabel yang mungkin sudah sebagian dibuat dibuang; model tidak berubah.
      await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(sqlName)}`).catch(() => undefined);
      toast('info', t('import.cancelled', { file: file.name }));
      return null;
    }
    toast('error', t('import.failed', { message: tr(e) }));
    return null;
  } finally {
    ui.setBusy(null);
  }
}

const getTables = () => useModelStore.getState().tables;
const updateTable = (id: string, patch: Partial<TableMeta>) => useModelStore.getState().updateTable(id, patch);

/**
 * Memuat ulang data mentah tabel dari file (saat membuka laporan tanpa data tertanam atau
 * mengganti file sumber), lalu menerapkan ulang langkah transformasi pada tabel ini dan
 * tabel yang bergantung padanya. Kolom yang hilang dilaporkan; langkah yang merujuknya
 * ditandai galat tanpa merusak aplikasi.
 */
export async function reloadTableFromFile(meta: TableMeta, file: File): Promise<Reloaded> {
  // Tabel dari database yang dibuka tanpa server dapat dihubungkan ke berkas; cara bacanya mengikuti berkasnya.
  const own = meta.source.format !== 'database';
  const format = own ? (meta.source.format as SourceFormat) : formatOf(file);
  return replaceRaw(meta, (tmp) => loadIntoTable(file, tmp, format, meta.source.csv, meta.source.excel, own ? (meta.source.importRules ?? 1) : IMPORT_RULES), {
    ...meta.source,
    fileName: file.name,
    fileSize: file.size,
    ...(own ? {} : { format, database: undefined, importRules: IMPORT_RULES }),
  });
}

/** Membaca ulang sebuah tabel dari database lewat server NusaBI. */
export async function rereadTable(meta: TableMeta): Promise<Reloaded> {
  return replaceRaw(
    meta,
    async (tmp) => {
      await browserEngine.importIPC(await readDatabase(meta.source.database!), tmp);
      // Sama seperti pembaruan di server; yang tidak dapat dikembalikan dilaporkan oleh replaceRaw.
      await alignColumns(engine, tmp, meta.rawColumns ?? meta.columns);
    },
    meta.source,
  );
}

interface Reloaded {
  missing: string[];
  issues: StepIssue[];
  typeChanges: Array<{ column: string; from: DataType; to: DataType }>;
}

async function replaceRaw(meta: TableMeta, load: (sqlName: string) => Promise<unknown>, source: TableMeta['source']): Promise<Reloaded> {
  if (isGeneratedTable(meta)) return { missing: [], issues: [], typeChanges: [] };
  const tmp = makeSqlTableName(`${meta.name} tmp`, physicalNames(getTables()));
  await load(tmp);
  const cols = await tableColumns(engine, tmp);
  const expected = meta.rawColumns ?? meta.columns;
  const missing = expected.filter((c) => !cols.some((x) => x.name === c.name)).map((c) => c.name);
  // T25: kolom yang tetap ada tetapi tipenya berubah (mis. qty menjadi teks "12 pcs") dilaporkan.
  const typeChanges = expected.flatMap((c) => {
    const now = cols.find((x) => x.name === c.name);
    return now && now.dataType !== c.dataType ? [{ column: c.name, from: c.dataType, to: now.dataType }] : [];
  });
  const raw = rawTableName(meta);
  await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(raw)}`);
  await engine.exec(`ALTER TABLE ${quoteIdent(tmp)} RENAME TO ${quoteIdent(raw)}`);
  updateTable(meta.id, { source });
  const outcomes = await materializeWithDependents(engine, meta.id, getTables, updateTable);
  return { missing, issues: outcomes[0]?.patch.stepIssues ?? [], typeChanges };
}

function typeChangeText(fileName: string, changes: Array<{ column: string; from: DataType; to: DataType }>): string {
  return t('relink.typeChanged', {
    file: fileName,
    changes: changes.map((c) => t('relink.typeChange', { column: c.column, from: t(`type.${c.from}`), to: t(`type.${c.to}`) })).join('; '),
  });
}

/** Mengganti file sumber sebuah tabel; langkah transformasi diterapkan ulang. */
export async function replaceTableSource(tableId: string, file: File): Promise<void> {
  const meta = getTables().find((x) => x.id === tableId);
  if (!meta) return;
  const ui = useUiStore.getState();
  ui.setBusy(t('import.importing'));
  try {
    const { missing, issues, typeChanges } = await reloadTableFromFile(meta, file);
    if (missing.length) toast('warning', t('relink.columnsMissing', { file: file.name, columns: missing.join(', ') }));
    if (typeChanges.length) toast('warning', typeChangeText(file.name, typeChanges));
    reportIssues(meta.id, issues);
    if (!missing.length && !issues.length && !typeChanges.length) toast('success', t('transform.sourceReplaced', { name: meta.name, file: file.name }));
  } catch (e) {
    toast('error', t('import.failed', { message: tr(e) }));
  } finally {
    ui.setBusy(null);
  }
}

function reportIssues(tableId: string, issues: StepIssue[]): void {
  const table = getTables().find((x) => x.id === tableId);
  if (!table || !issues.length) return;
  const issue = issues[0]!;
  const index = (table.steps ?? []).findIndex((s) => s.id === issue.stepId);
  toast('warning', t('transform.stepFailed', { table: table.name, step: index >= 0 ? index + 1 : 0, message: describeIssue(issue) }));
}

/** Pesan galat langkah untuk pengguna (masalah yang tersimpan di metadata tabel). */
export function describeIssue(issue: StepIssue): string {
  return describeTransformIssue(issue, t);
}

/**
 * Menyimpan langkah transformasi tabel lalu membangun ulang tabel ini dan dependennya.
 * Data mentah dipisahkan dari tabel hasil saat langkah pertama ditambahkan.
 */
export async function applySteps(tableId: string, steps: TransformStep[]): Promise<MaterializeOutcome | null> {
  const meta = getTables().find((x) => x.id === tableId);
  if (!meta) return null;
  const ui = useUiStore.getState();
  ui.setBusy(t('transform.applying'));
  try {
    const before = meta.columns.map((c) => c.name);
    const patch = steps.length ? await separateRaw(engine, meta, getTables()) : {};
    updateTable(tableId, { ...patch, steps });
    const outcomes = await materializeWithDependents(engine, tableId, getTables, updateTable);
    const own = outcomes[0] ?? null;
    if (own?.patch.stepIssues?.length) reportIssues(tableId, own.patch.stepIssues);
    else toast('success', t('transform.applied', { name: meta.name }));
    followColumnRenames(tableId, before, steps);
    return own;
  } catch (e) {
    toast('error', tr(e));
    return null;
  } finally {
    ui.setBusy(null);
  }
}

/**
 * T19: kolom yang diganti nama lewat langkah transformasi diikuti oleh relasi, measure, visual, dan
 * kartu filter. Relasi yang kolom kuncinya hilang tanpa jejak ganti nama dilaporkan.
 */
function followColumnRenames(tableId: string, before: string[], steps: TransformStep[]): void {
  const table = getTables().find((x) => x.id === tableId);
  if (!table) return;
  const after = table.columns.map((c) => c.name);
  const map = renamedColumns(before, after, steps);
  if (map.size) {
    useModelStore.getState().renameColumnRefs(tableId, map);
    useReportStore.getState().renameColumnRefs(tableId, map);
    const list = [...map].map(([a, b]) => `${a} → ${b}`).join(', ');
    toast('info', t('transform.renameFollowed', { table: table.name, columns: list }));
  }
  const { tables, relationships } = modelSnapshot();
  const name = (id: string) => tables.find((x) => x.id === id)?.name ?? id;
  const has = (id: string, col: string) => tables.find((x) => x.id === id)?.columns.some((c) => c.name === col) ?? false;
  for (const r of relationships) {
    if (r.fromTableId !== tableId && r.toTableId !== tableId) continue;
    const missing = !has(r.fromTableId, r.fromColumn) ? [name(r.fromTableId), r.fromColumn] : !has(r.toTableId, r.toColumn) ? [name(r.toTableId), r.toColumn] : null;
    if (missing) {
      toast('warning', t('rel.broken', { rel: `${name(r.fromTableId)}[${r.fromColumn}] → ${name(r.toTableId)}[${r.toColumn}]`, table: missing[0]!, column: missing[1]! }));
    }
  }
}

/**
 * Membangun ulang tabel yang langkah transformasinya dipulihkan oleh undo/redo, beserta tabel yang
 * bergantung padanya. Data mentah dipakai apa adanya (tidak ada impor ulang).
 */
export async function rematerializeTables(tableIds: string[]): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('transform.applying'));
  try {
    for (const id of tableIds) {
      const meta = getTables().find((x) => x.id === id);
      if (!meta) continue;
      const patch = meta.steps?.length ? await separateRaw(engine, meta, getTables()) : {};
      if (Object.keys(patch).length) updateTable(id, patch);
      const outcomes = await materializeWithDependents(engine, id, getTables, updateTable);
      const own = outcomes[0];
      if (own?.patch.stepIssues?.length) reportIssues(id, own.patch.stepIssues);
    }
  } catch (e) {
    toast('error', tr(e));
  } finally {
    ui.setBusy(null);
  }
}

/** Membuat tabel turunan yang dimulai dari hasil akhir tabel lain (seperti "Reference" di Power Query). */
export async function createDerivedTable(baseTableId: string, name: string): Promise<TableMeta | null> {
  const base = getTables().find((x) => x.id === baseTableId);
  if (!base) return null;
  const meta: TableMeta = {
    id: newId('tbl'),
    name,
    sqlName: makeSqlTableName(name, physicalNames(getTables())),
    columns: [],
    rowCount: 0,
    source: { format: 'derived', fileName: '', baseTableId },
    steps: [],
  };
  try {
    const outcome = await materializeTable(engine, meta, getTables());
    useModelStore.getState().addTable({ ...meta, ...outcome.patch });
    useUiStore.getState().selectTable(meta.id);
    toast('success', t('transform.derivedCreated', { name, base: base.name }));
    return meta;
  } catch (e) {
    toast('error', tr(e));
    return null;
  }
}

/**
 * Membuat tabel tanggal dari rentang kolom tanggal tabel lain, menandainya sebagai tabel tanggal,
 * dan (opsional) membuat relasi kolom sumber → kolom tanggal tabel baru.
 */
export async function createCalendarTable(spec: CalendarSpec, name: string, relate: boolean): Promise<TableMeta | null> {
  const source = getTables().find((x) => x.id === spec.tableId);
  if (!source) return null;
  const dateColumn = CALENDAR_TEXT[spec.locale].columns.date;
  const meta: TableMeta = {
    id: newId('tbl'),
    name,
    sqlName: makeSqlTableName(name, physicalNames(getTables())),
    columns: [],
    rowCount: 0,
    source: { format: 'calendar', fileName: '', calendar: spec },
    steps: [],
    dateTable: { column: dateColumn },
  };
  const ui = useUiStore.getState();
  ui.setBusy(t('common.loading'));
  try {
    const outcome = await materializeTable(engine, meta, getTables());
    if (outcome.sourceError) {
      await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(meta.sqlName)}`);
      toast('error', tr(outcome.sourceError));
      return null;
    }
    const created = { ...meta, ...outcome.patch };
    useModelStore.getState().addTable(created);
    ui.selectTable(meta.id);
    toast('success', t('calendar.created', { name, rows: (outcome.patch.rowCount ?? 0).toLocaleString(localeOf(useLangStore.getState().lang)) }));
    const sourceColumn = source.columns.find((c) => c.name === spec.column);
    if (relate && sourceColumn?.dataType === 'date') {
      await createRelationship({ fromTableId: source.id, fromColumn: spec.column, toTableId: meta.id, toColumn: dateColumn });
    }
    return created;
  } catch (e) {
    toast('error', tr(e));
    return null;
  } finally {
    ui.setBusy(null);
  }
}

/** Memeriksa apakah kolom sebuah tabel memenuhi syarat tabel tanggal. */
export function inspectDateTable(tableId: string, column: string): Promise<DateTableCheck> {
  const table = getTables().find((x) => x.id === tableId);
  if (!table) return Promise.resolve({ ok: false, problems: [{ kind: 'notDate' }], start: null, end: null, rows: 0, partialYears: false });
  return checkDateTable(engine, table, column);
}

/** Menandai (atau menghapus penanda, `column = null`) tabel tanggal setelah kolomnya diperiksa. */
export async function markDateTable(tableId: string, column: string | null): Promise<DateTableCheck | null> {
  const table = getTables().find((x) => x.id === tableId);
  if (!table) return null;
  if (column === null) {
    updateTable(tableId, { dateTable: undefined });
    toast('info', t('dateTable.unmarked', { name: table.name }));
    return null;
  }
  const check = await checkDateTable(engine, table, column);
  if (check.ok) {
    updateTable(tableId, { dateTable: { column } });
    toast('success', t('dateTable.marked', { name: table.name, column }));
  }
  return check;
}

export async function deleteTable(id: string): Promise<void> {
  const table = getTables().find((x) => x.id === id);
  if (!table) return;
  if (!(await confirmAction(t('data.confirmDelete', { name: table.name }), true))) return;
  const dependents = dependentsOf(id, getTables());
  await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(table.sqlName)}`);
  if (table.rawSqlName) await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(table.rawSqlName)}`);
  useModelStore.getState().removeTable(id);
  useReportStore.getState().pruneFields((ref) => ref.kind !== 'measure' && ref.tableId === id);
  // Tabel yang merujuk tabel terhapus dibangun ulang; langkah perujuknya ditandai galat.
  for (const depId of dependents) {
    const meta = getTables().find((x) => x.id === depId);
    if (meta) updateTable(depId, (await materializeTable(engine, meta, getTables())).patch);
  }
  const ui = useUiStore.getState();
  if (ui.selectedTableId === id) ui.selectTable(getTables()[0]?.id ?? null);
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

/**
 * Mengubah tipe kolom hasil akhir sebagai langkah transformasi "Ubah tipe". Bila langkah
 * terakhir sudah berupa ubah tipe, perubahan digabung ke langkah itu (seperti Power Query).
 */
export async function changeType(tableId: string, column: string, to: DataType, dateFormat?: string, number?: NumberParse): Promise<void> {
  const table = getTables().find((x) => x.id === tableId);
  if (!table) return;
  const steps = [...(table.steps ?? [])];
  const change: TypeChange = { column, to, ...(dateFormat ? { dateFormat } : {}), ...(number ? { number } : {}) };
  const last = steps[steps.length - 1];
  if (last && last.kind === 'changeType' && last.enabled) {
    steps[steps.length - 1] = { ...last, changes: [...last.changes.filter((c) => c.column !== column), change] };
  } else {
    steps.push({ id: newId('step'), enabled: true, kind: 'changeType', changes: [change] });
  }
  await applySteps(tableId, steps);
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
    const { suggestions, rejected } = await suggestRelationshipsChecked(engine, tables, relationships);
    let created = 0;
    const orphanNotes: string[] = [];
    const label = (r: Omit<Relationship, 'id' | 'active'>) => {
      const name = (id: string) => tables.find((x) => x.id === id)?.name ?? id;
      return `${name(r.fromTableId)}[${r.fromColumn}] → ${name(r.toTableId)}[${r.toColumn}]`;
    };
    for (const s of suggestions) {
      const result = await createRelationshipQuiet(s);
      if (!result) continue;
      created++;
      // T20: relasi yang dibuat tetapi punya baris tanpa pasangan disebut di ringkasan.
      if (result.orphanRows > 0) {
        orphanNotes.push(t('rel.autoOrphans', { rel: label(s), n: result.orphanRows.toLocaleString(localeOf(useLangStore.getState().lang)), sample: result.orphanSample.map(String).join(', ') }));
      }
    }
    if (created || !rejected.length) toast(created ? 'success' : 'info', created ? t('rel.suggestions', { n: created }) : t('rel.noSuggestions'));
    for (const note of orphanNotes) toast('warning', note);
    for (const r of rejected) {
      toast('warning', t('rel.autoRejected', { rel: label(r), matched: r.matchedRows.toLocaleString(localeOf(useLangStore.getState().lang)), n: r.manyRows.toLocaleString(localeOf(useLangStore.getState().lang)) }));
    }
  } catch (e) {
    toast('error', tr(e));
  } finally {
    ui.setBusy(null);
  }
}

async function createRelationshipQuiet(candidate: Omit<Relationship, 'id' | 'active'>): Promise<RelationshipCheck | null> {
  const { verdict, check } = await evaluateRelationship(candidate);
  if (!verdict.ok) return null;
  useModelStore.getState().addRelationship({ ...candidate, id: newId('rel'), active: verdict.active });
  return check;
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
  for (const name of physicalNames(useModelStore.getState().tables)) {
    await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
  }
  queryCache.clear();
}

export async function newReport(): Promise<void> {
  if (isDirty() && !(await confirmAction(t('file.confirmNew')))) return;
  await resetReport();
}

/** Mengosongkan model dan laporan tanpa konfirmasi (pemanggil sudah memastikan). */
export async function resetReport(): Promise<void> {
  useUiStore.setState({ project: null });
  await dropAllTables();
  useModelStore.getState().reset();
  useReportStore.getState().reset(t('report.page', { n: 1 }));
  useUiStore.getState().selectTable(null);
  useUiStore.getState().editMeasure(null);
  clearHistory();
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

export async function buildReportFile(name: string, embed: boolean, embedGeo = true, without: (t: TableMeta) => boolean = () => false): Promise<ReportFile> {
  const model = modelSnapshot();
  const { pages, theme, bookmarks, geo, filters, glossary } = useReportStore.getState();
  const file: ReportFile = {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    app: `NusaBI ${__APP_VERSION__}`,
    savedAt: new Date().toISOString(),
    name,
    // Status galat langkah dihitung ulang saat laporan dibuka, jadi tidak disimpan.
    model: structuredClone({ ...model, tables: model.tables.map(({ stepIssues: _issues, ...rest }) => rest) }),
    report: { ...structuredClone({ pages, theme, bookmarks }), geo: geoForFile(geo, embedGeo), ...(filters.length ? { filters: structuredClone(filters) } : {}), ...(Object.keys(glossary).length ? { glossary: { ...glossary } } : {}) },
  };
  if (embed) {
    file.data = {};
    for (const table of model.tables) {
      // Yang disimpan adalah data mentah, sehingga langkah transformasi tetap dapat diubah.
      // Tabel turunan dan tabel tanggal dibangun ulang dari tabel lain, jadi tidak disimpan.
      if (isGeneratedTable(table) || without(table)) continue;
      const raw = rawTableName(table);
      const ipc = await browserEngine.exportIPC(`SELECT * FROM ${quoteIdent(raw)}`);
      file.data[table.id] = await encodeEmbedded(ipc, await tableRowCount(engine, raw));
    }
  }
  return file;
}

/** Tabel baru dari database lewat server NusaBI. Yang disimpan di laporan adalah asalnya, bukan alamat atau kata sandinya. */
export async function importFromDatabase(name: string, source: DatabaseSource): Promise<TableMeta | null> {
  const ui = useUiStore.getState();
  ui.setBusy(t('team.db.importing'));
  const model = useModelStore.getState();
  const sqlName = makeSqlTableName(name, physicalNames(model.tables));
  try {
    await browserEngine.importIPC(await readDatabase(source), sqlName);
    const columns = await tableColumns(engine, sqlName);
    const rowCount = await tableRowCount(engine, sqlName);
    const meta: TableMeta = { id: newId('tbl'), name, sqlName, columns, rowCount, source: { format: 'database', fileName: sourceLabel(source), database: source } };
    model.addTable(meta);
    ui.selectTable(meta.id);
    toast('success', t('import.done', { name, rows: rowCount.toLocaleString(localeOf(useLangStore.getState().lang)), cols: columns.length }));
    return meta;
  } catch (e) {
    toast('error', t('import.failed', { message: tr(e) }));
    return null;
  } finally {
    ui.setBusy(null);
  }
}

/** Membaca ulang satu atau semua tabel yang berasal dari database. */
export async function rereadTables(ids?: string[]): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('team.db.importing'));
  try {
    for (const meta of getTables().filter((x) => x.source.format === 'database' && (!ids || ids.includes(x.id)))) {
      try {
        const { missing, issues, typeChanges } = await rereadTable(meta);
        if (missing.length) toast('warning', t('relink.columnsMissing', { file: meta.source.fileName, columns: missing.join(', ') }));
        if (typeChanges.length) toast('warning', typeChangeText(meta.source.fileName, typeChanges));
        reportIssues(meta.id, issues);
        if (!missing.length && !issues.length && !typeChanges.length && ids) {
          const n = getTables().find((x) => x.id === meta.id)?.rowCount ?? 0;
          toast('success', t('team.db.rereadDone', { name: meta.name, n: n.toLocaleString(localeOf(useLangStore.getState().lang)) }));
        }
      } catch (e) {
        toast('error', `${meta.name}: ${tr(e)}`);
      }
    }
  } finally {
    ui.setBusy(null);
  }
}

/**
 * Menerbitkan laporan ke server. Tabel dari database dikirim tanpa isinya, karena server membacanya sendiri secara lengkap;
 * tabel dari berkas ikut dengan isinya yang sekarang.
 */
export async function publishToTeam(title: string, schedule: Schedule | null, live: number | null, id: string | undefined, readers: Record<string, string | null>): Promise<string | null> {
  const ui = useUiStore.getState();
  ui.setBusy(t('team.publish.busy'));
  try {
    const file = await buildReportFile(title, true, true, (x) => x.source.format === 'database');
    const info = await publishReport(reportFileBlob(file), title, schedule, live, id);
    if (Object.keys(readers).length) await team('PUT', `/api/reports/${encodeURIComponent(info.id)}/readers`, readers);
    markSaved();
    useTeamStore.setState({ editing: { id: info.id, title, schedule, live } });
    toast('success', t('team.publish.done', { title }));
    return info.id;
  } catch (e) {
    toast('error', t('team.publish.failed', { message: tr(e) }));
    return null;
  } finally {
    ui.setBusy(null);
  }
}

/** Hasil query pembaca menjadi tabel model yang baru, tanpa hubungan dengan query-nya. */
export async function addQueryTable(name: string, sql: string): Promise<void> {
  const model = useModelStore.getState();
  let title = name;
  for (let i = 2; model.tables.some((x) => x.name.toLowerCase() === title.toLowerCase()); i++) title = `${name} ${i}`;
  const sqlName = makeSqlTableName(title, physicalNames(model.tables));
  await engine.exec(`CREATE TABLE ${quoteIdent(sqlName)} AS ${sql}`);
  model.addTable({ id: newId('tbl'), name: title, sqlName, columns: await tableColumns(engine, sqlName), rowCount: await tableRowCount(engine, sqlName), source: { format: 'parquet', fileName: `${title}.parquet` } });
  toast('success', t('lab.tableAdded', { name: title }));
}

/** Menyimpan berkas yang hanya berisi baris sebuah peran. */
export async function saveRoleFile(role: AccessRole): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('common.loading'));
  try {
    const base = await buildReportFile(t('nav.report'), false);
    const file = await fileForRole(base, role, async (sql, count) => encodeEmbedded(await browserEngine.exportIPC(sql), Number((await engine.query(count)).rows[0]?.[0] ?? 0)));
    const fileName = safeFileName(file.name);
    download(reportFileBlob(file), fileName);
    toast('success', t('save.done', { name: fileName }));
  } catch (e) {
    toast('error', t('save.failed', { message: tr(e) }));
  } finally {
    ui.setBusy(null);
  }
}

export async function saveReport(name: string, embed: boolean, embedGeo = true): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('common.loading'));
  try {
    const file = await buildReportFile(name, embed, embedGeo);
    const fileName = safeFileName(name);
    download(reportFileBlob(file), fileName);
    markSaved();
    toast('success', t('save.done', { name: fileName }));
    const skipped = embedGeo ? geoTooLargeToEmbed(useReportStore.getState().geo) : [];
    if (skipped.length) toast('warning', t('save.geoSkipped', { names: skipped.map((g) => g.fileName).join(', ') }));
  } catch (e) {
    toast('error', t('save.failed', { message: tr(e) }));
  } finally {
    ui.setBusy(null);
  }
}

/** Membuat tabel mentah kosong sesuai skema agar visual tetap dapat dirender sebelum data dihubungkan. */
async function createEmptyRaw(table: TableMeta): Promise<void> {
  const schema = table.rawColumns ?? table.columns;
  const cols = schema.map((c) => `${quoteIdent(c.name)} ${c.dataType === 'other' ? c.sqlType : sqlTypeForDataType(c.dataType)}`);
  await engine.exec(`CREATE OR REPLACE TABLE ${quoteIdent(rawTableName(table))} (${cols.join(', ') || '"Kolom 1" VARCHAR'})`);
}

/**
 * Memuat isi ReportFile ke engine dan store: data mentah tiap tabel (tertanam atau kosong),
 * lalu seluruh tabel dibangun ulang dalam urutan dependensi. Mengembalikan tabel yang
 * masih membutuhkan file sumber.
 */
export async function applyReportFile(file: ReportFile): Promise<TableMeta[]> {
  useUiStore.setState({ project: null });
  await dropAllTables();
  const pending: TableMeta[] = [];
  for (const table of file.model.tables) {
    if (isGeneratedTable(table)) continue;
    const embedded = file.data?.[table.id];
    if (embedded) {
      await browserEngine.importIPC(await decodeTableData(embedded), rawTableName(table));
    } else {
      await createEmptyRaw(table);
      pending.push(table);
    }
  }
  useModelStore.getState().replaceAll({ ...file.model, tables: file.model.tables.map((x) => ({ ...x, rowCount: 0, stepIssues: [] })) });
  useReportStore.getState().replaceAll(file.report);
  await materializeAll(engine, getTables, updateTable);
  useUiStore.getState().selectTable(getTables()[0]?.id ?? null);
  useUiStore.getState().editMeasure(null);
  clearHistory();
  return pending;
}

/**
 * Membuka sebuah laporan. `confirmed`: pemanggil sudah menanyakan perubahan yang belum disimpan; `quiet`: tanpa pemberitahuan
 * bahwa laporannya terbuka. Mengembalikan false bila dibatalkan atau berkasnya tidak dapat dibaca.
 */
export async function openReportFile(fileOrText: File | { name: string; text: string }, { confirmed = false, quiet = false }: { confirmed?: boolean; quiet?: boolean } = {}): Promise<boolean> {
  if (!confirmed && isDirty() && !(await confirmAction(t('file.confirmNew')))) return false;
  const ui = useUiStore.getState();
  ui.setBusy(t('open.loadingData'));
  try {
    const text = fileOrText instanceof File ? await fileOrText.text() : fileOrText.text;
    const report = parseReportText(text);
    let pending = await applyReportFile(report);
    // Tabel dari database dibaca lewat server; tanpa server, orangnya diminta memilih berkas seperti biasa.
    if (useTeamStore.getState().me) {
      await rereadTables();
      ui.setBusy(t('open.loadingData'));
      pending = pending.filter((x) => x.source.format !== 'database');
    }
    markSaved();
    ui.setView('report');
    const withIssues = getTables().filter((x) => x.stepIssues?.length);
    if (!pending.length) withIssues.forEach((x) => reportIssues(x.id, x.stepIssues!));
    warnMissingGeo();
    if (pending.length) {
      ui.setRelink({
        tables: pending.map((x) => ({ tableId: x.id, name: x.name, fileName: x.source.fileName, format: x.source.format })),
      });
    } else if (!quiet) {
      toast('success', t('open.loaded', { name: report.name }));
    }
    return true;
  } catch (e) {
    if (e instanceof ReportFormatError) {
      toast('error', e.newerVersion ? t('open.newerVersion', { version: e.newerVersion }) : t('open.invalid', { reason: describeReportReason(e.reason, t) }));
    } else toast('error', t('open.invalid', { reason: describeReportReason(e instanceof Error ? e.message : String(e), t) }));
    return false;
  } finally {
    ui.setBusy(null);
  }
}

/** Membandingkan laporan yang terbuka dengan versi lain di berkas; laporan yang terbuka tidak berubah. */
export async function compareWithFile(file: File): Promise<void> {
  const ui = useUiStore.getState();
  ui.setBusy(t('common.loading'));
  try {
    const old = parseReportText(await file.text());
    const now = await buildReportFile(old.name, false);
    ui.setComparison({ name: file.name, savedAt: old.savedAt, changes: compareVersions(old, now, t, localeOf(useLangStore.getState().lang)) });
  } catch (e) {
    toast('error', t('open.invalid', { reason: describeReportReason(e instanceof ReportFormatError ? e.reason : e instanceof Error ? e.message : String(e), t) }));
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
        const { missing, issues, typeChanges } = await reloadTableFromFile(meta, file);
        if (missing.length) problems.push(t('relink.columnsMissing', { file: file.name, columns: missing.join(', ') }));
        if (typeChanges.length) problems.push(typeChangeText(file.name, typeChanges));
        for (const issue of issues) problems.push(`${meta.name}: ${describeIssue(issue)}`);
      } catch (e) {
        problems.push(`${file.name}: ${tr(e)}`);
      }
    }
    markSaved();
    clearHistory();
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
    const { sampleReport, sampleFiles } = await code(() => import('./sample'));
    const pending = await applyReportFile(sampleReport());
    const files = await sampleFiles();
    for (const table of pending) {
      const file = files.find((f) => f.name === table.source.fileName);
      if (file) await reloadTableFromFile(table, file);
    }
    markSaved();
    clearHistory();
    ui.setView('report');
    toast('success', t('open.loaded', { name: sampleReport().name }));
  } catch (e) {
    toast('error', tr(e));
  } finally {
    ui.setBusy(null);
  }
}

// -----------------------------------------------------------------------------
// GeoJSON untuk peta choropleth

/** GeoJSON yang dipakai visual peta tetapi isinya tidak tersimpan di laporan. */
function warnMissingGeo(): void {
  const { pages, geo } = useReportStore.getState();
  const used = new Set(pages.flatMap((p) => p.visuals.map((v) => (v.type === 'map' ? v.options.map?.geoId : undefined))).filter(Boolean));
  const missing = geo.filter((g) => used.has(g.id) && !g.data);
  if (missing.length) toast('warning', t('open.geoMissing', { names: missing.map((g) => g.fileName).join(', ') }));
}

function describeGeoError(e: unknown): string {
  if (!(e instanceof GeoError)) return tr(e);
  const locale = localeOf(useLangStore.getState().lang);
  const p = { ...e.params };
  for (const k of ['size', 'limit'] as const) if (typeof p[k] === 'number' && e.code === 'tooLarge') p[k] = formatBytes(p[k] as number, locale);
  return t(`geo.error.${e.code}`, p);
}

/**
 * Mengimpor berkas GeoJSON sebagai aset laporan. Dengan `assetId`, isi aset yang sudah ada
 * diganti (impor ulang berkas yang tidak tersimpan). Dengan `visualId`, visual peta itu langsung
 * memakai aset tersebut; properti yang dicocokkan dipilih otomatis dari data.
 */
export async function importGeoFile(file: File, opts: { assetId?: string; visualId?: string } = {}): Promise<GeoAsset | null> {
  const locale = localeOf(useLangStore.getState().lang);
  try {
    const parsed = parseGeoJson(await file.text(), file.size);
    const store = useReportStore.getState();
    const existing = opts.assetId ? store.geo.find((g) => g.id === opts.assetId) : undefined;
    const asset: GeoAsset = {
      id: existing?.id ?? newId('geo'),
      name: existing?.name ?? file.name.replace(/\.(geo)?json$/i, ''),
      fileName: file.name,
      bytes: parsed.bytes,
      featureCount: parsed.collection.features.length,
      properties: parsed.properties,
      data: parsed.collection,
    };
    store.upsertGeo(asset);
    if (opts.visualId) {
      const found = store.pages.flatMap((p) => p.visuals).find((v) => v.id === opts.visualId);
      const keep = found?.options.map?.geoId === asset.id && found.options.map.property && asset.properties.includes(found.options.map.property);
      store.updateOptions(opts.visualId, { map: { geoId: asset.id, ...(keep ? { property: found!.options.map!.property } : {}) } });
    }
    toast('success', existing ? t('geo.reattached', { name: asset.name }) : t('geo.imported', { name: asset.name, n: asset.featureCount }));
    const skipped = parsed.skipped.nonPolygon + parsed.skipped.noGeometry + parsed.skipped.invalidGeometry;
    if (skipped) toast('info', t('geo.skipped', { n: skipped }));
    if (asset.bytes > GEO_EMBED_LIMIT) {
      toast('warning', t('geo.tooLargeToEmbed', { name: asset.name, size: formatBytes(asset.bytes, locale), limit: formatBytes(GEO_EMBED_LIMIT, locale) }));
    }
    return asset;
  } catch (e) {
    toast('error', t('geo.failed', { file: file.name, message: describeGeoError(e) }));
    return null;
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
  // T27: bingkai visual terpilih dan batang gulir tidak ikut terekspor.
  const selected = useReportStore.getState().selectedVisualId;
  if (selected) useReportStore.getState().select(null);
  el.classList.add('exporting');
  try {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const { toPng } = await code(() => import('html-to-image'));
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
      const { jsPDF } = await code(() => import('jspdf'));
      const w = el.scrollWidth;
      const h = el.scrollHeight;
      const pdf = new jsPDF({ orientation: w >= h ? 'landscape' : 'portrait', unit: 'px', format: [w, h], hotfixes: ['px_scaling'] });
      pdf.setProperties({ title: page.name, creator: 'NusaBI' });
      // T26: gambar dikompresi (sebelumnya piksel mentah, ±37 kali ukuran PNG) dan teks kanvas ditulis
      // ulang sebagai lapisan tak terlihat agar angka dapat dicari dan dipilih.
      pdf.addImage(dataUrl, 'PNG', 0, 0, w, h, undefined, 'FAST');
      pdf.setFont('helvetica', 'normal');
      for (const run of collectTextRuns(el, (node) => !!node.closest('[data-export-ignore="true"]'))) {
        pdf.setFontSize(run.size * 0.75);
        pdf.text(run.text, run.x, run.y, { renderingMode: 'invisible', baseline: 'alphabetic' });
      }
      pdf.save(`${base}.pdf`);
      toast('success', t('export.done', { name: `${base}.pdf` }));
    }
  } catch (e) {
    toast('error', t('export.failed', { message: tr(e) }));
  } finally {
    el.classList.remove('exporting');
    if (selected && !useReportStore.getState().selectedVisualId) useReportStore.getState().select(selected);
    ui.setBusy(null);
  }
}

/** Notifikasi untuk berkas yang formatnya tidak dapat diimpor (termasuk .xls lama). */
export function rejectUnsupported(file: File): void {
  let legacy = false;
  try {
    detectFormat(file.name);
  } catch (e) {
    legacy = e instanceof ImportError && e.code === 'legacyExcel';
  }
  toast('error', legacy ? t('import.legacyExcel') : t('import.unsupported', { file: file.name }));
}

/**
 * Memilah file yang dijatuhkan atau dipilih lewat "Impor data": laporan dibuka, GeoJSON menjadi aset peta,
 * data yang didukung dimasukkan antrean impor, dan sisanya ditolak dengan notifikasi.
 */
export function handleDroppedFiles(files: File[]): void {
  const reports = files.filter((f) => f.name.toLowerCase().endsWith('.nusabi.json'));
  // Berkas .geojson menjadi aset peta (dipilih di panel Format visual peta), bukan tabel data.
  for (const f of files.filter((x) => x.name.toLowerCase().endsWith('.geojson'))) void importGeoFile(f);
  const data = files.filter((f) => !f.name.toLowerCase().endsWith('.nusabi.json') && !f.name.toLowerCase().endsWith('.geojson'));
  if (reports[0]) void openReportFile(reports[0]);
  const supported: File[] = [];
  for (const f of data) {
    try {
      formatOf(f);
      supported.push(f);
    } catch {
      rejectUnsupported(f);
    }
  }
  if (supported.length) {
    useUiStore.getState().enqueueImports(supported);
    useUiStore.getState().setView('data');
  }
}
