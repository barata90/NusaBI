import { STEP_KINDS } from '../engine/transform/types';
import type { ModelSnapshot } from '../model/types';
import { VISUALS } from '../visuals/registry';
import { LATEST_REPORT_VERSION, migrateReport } from './migrate';
import type { Page, ThemeSettings, VisualType } from './types';

/**
 * Format file laporan `.nusabi.json`. Berisi model (tabel + sumber + tipe kolom), relasi,
 * measure, halaman/visual, tema, dan opsional data tertanam (Arrow IPC → gzip → base64).
 */
export const REPORT_FORMAT = 'nusabi-report';
export const REPORT_VERSION = LATEST_REPORT_VERSION;
export const REPORT_EXTENSION = '.nusabi.json';

export interface EmbeddedTable {
  encoding: 'arrow-ipc-stream+gzip+base64';
  rows: number;
  payload: string;
}

export interface ReportFile {
  format: typeof REPORT_FORMAT;
  version: number;
  app: string;
  savedAt: string;
  name: string;
  model: ModelSnapshot;
  report: { pages: Page[]; theme: ThemeSettings };
  data?: Record<string, EmbeddedTable>;
}

export class ReportFormatError extends Error {
  constructor(
    readonly reason: string,
    readonly newerVersion?: number,
  ) {
    super(reason);
    this.name = 'ReportFormatError';
  }
}

type Json = unknown;

function isObj(v: Json): v is Record<string, Json> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function expect(cond: boolean, path: string, what: string): void {
  if (!cond) throw new ReportFormatError(`${path}: ${what}`);
}

const str = (v: Json, path: string) => expect(typeof v === 'string', path, 'expected string');
const num = (v: Json, path: string) => expect(typeof v === 'number' && Number.isFinite(v), path, 'expected number');
const arr = (v: Json, path: string) => expect(Array.isArray(v), path, 'expected array');
const obj = (v: Json, path: string) => expect(isObj(v), path, 'expected object');

const SQL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const DATA_TYPES = ['integer', 'decimal', 'text', 'boolean', 'date', 'datetime', 'time', 'other'];

/** Validasi struktural; pesan galat menunjuk jalur properti yang bermasalah. */
export function validateReport(raw: Json): ReportFile {
  obj(raw, '$');
  const r = raw as Record<string, Json>;
  expect(r.format === REPORT_FORMAT, '$.format', `expected "${REPORT_FORMAT}"`);
  num(r.version, '$.version');
  if ((r.version as number) > REPORT_VERSION) throw new ReportFormatError('newer', r.version as number);
  obj(r.model, '$.model');
  const model = r.model as Record<string, Json>;
  arr(model.tables, '$.model.tables');
  arr(model.relationships, '$.model.relationships');
  arr(model.measures, '$.model.measures');
  const tableIds = new Set<string>();
  const physical = new Set<string>();
  const checkColumns = (list: Json, p: string) => {
    arr(list, p);
    (list as Json[]).forEach((c, j) => {
      obj(c, `${p}[${j}]`);
      const cc = c as Record<string, Json>;
      str(cc.name, `${p}[${j}].name`);
      str(cc.sqlType, `${p}[${j}].sqlType`);
      expect(DATA_TYPES.includes(cc.dataType as string), `${p}[${j}].dataType`, 'unknown data type');
    });
  };
  const physicalName = (v: Json, p: string) => {
    str(v, p);
    expect(SQL_NAME.test(v as string), p, 'invalid identifier');
    expect(!physical.has((v as string).toLowerCase()), p, 'duplicate physical table name');
    physical.add((v as string).toLowerCase());
  };
  (model.tables as Json[]).forEach((t, i) => {
    const p = `$.model.tables[${i}]`;
    obj(t, p);
    const tt = t as Record<string, Json>;
    str(tt.id, `${p}.id`);
    str(tt.name, `${p}.name`);
    physicalName(tt.sqlName, `${p}.sqlName`);
    if (tt.rawSqlName !== undefined) physicalName(tt.rawSqlName, `${p}.rawSqlName`);
    num(tt.rowCount, `${p}.rowCount`);
    obj(tt.source, `${p}.source`);
    const source = tt.source as Record<string, Json>;
    str(source.fileName, `${p}.source.fileName`);
    expect(['csv', 'excel', 'parquet', 'json', 'derived', 'calendar'].includes(source.format as string), `${p}.source.format`, 'unknown format');
    if (source.format === 'derived') str(source.baseTableId, `${p}.source.baseTableId`);
    if (source.format === 'calendar') {
      obj(source.calendar, `${p}.source.calendar`);
      const cal = source.calendar as Record<string, Json>;
      str(cal.tableId, `${p}.source.calendar.tableId`);
      str(cal.column, `${p}.source.calendar.column`);
      expect(typeof cal.fullYears === 'boolean', `${p}.source.calendar.fullYears`, 'expected boolean');
      expect(cal.locale === 'id' || cal.locale === 'en', `${p}.source.calendar.locale`, 'expected "id" or "en"');
    }
    if (tt.dateTable !== undefined) {
      obj(tt.dateTable, `${p}.dateTable`);
      str((tt.dateTable as Record<string, Json>).column, `${p}.dateTable.column`);
    }
    checkColumns(tt.columns, `${p}.columns`);
    if (tt.rawColumns !== undefined) checkColumns(tt.rawColumns, `${p}.rawColumns`);
    if (tt.steps !== undefined) {
      arr(tt.steps, `${p}.steps`);
      (tt.steps as Json[]).forEach((s, j) => {
        const sp = `${p}.steps[${j}]`;
        obj(s, sp);
        const ss = s as Record<string, Json>;
        str(ss.id, `${sp}.id`);
        expect(typeof ss.enabled === 'boolean', `${sp}.enabled`, 'expected boolean');
        expect(STEP_KINDS.includes(ss.kind as never), `${sp}.kind`, 'unknown step kind');
      });
      // Parameter langkah divalidasi saat pipeline dijalankan; langkah yang salah ditandai, bukan menggagalkan pembukaan.
    }
    expect(!tableIds.has(tt.id as string), `${p}.id`, 'duplicate id');
    tableIds.add(tt.id as string);
  });
  (model.relationships as Json[]).forEach((rel, i) => {
    const p = `$.model.relationships[${i}]`;
    obj(rel, p);
    const rr = rel as Record<string, Json>;
    for (const k of ['id', 'fromTableId', 'fromColumn', 'toTableId', 'toColumn']) str(rr[k], `${p}.${k}`);
    expect(tableIds.has(rr.fromTableId as string) && tableIds.has(rr.toTableId as string), p, 'unknown table');
    expect(typeof rr.active === 'boolean', `${p}.active`, 'expected boolean');
  });
  (model.measures as Json[]).forEach((m, i) => {
    const p = `$.model.measures[${i}]`;
    obj(m, p);
    const mm = m as Record<string, Json>;
    for (const k of ['id', 'name', 'tableId', 'expression']) str(mm[k], `${p}.${k}`);
    obj(mm.format, `${p}.format`);
  });
  obj(r.report, '$.report');
  const report = r.report as Record<string, Json>;
  arr(report.pages, '$.report.pages');
  (report.pages as Json[]).forEach((pg, i) => {
    const p = `$.report.pages[${i}]`;
    obj(pg, p);
    const pp = pg as Record<string, Json>;
    str(pp.id, `${p}.id`);
    str(pp.name, `${p}.name`);
    arr(pp.visuals, `${p}.visuals`);
    (pp.visuals as Json[]).forEach((v, j) => {
      const vp = `${p}.visuals[${j}]`;
      obj(v, vp);
      const vv = v as Record<string, Json>;
      str(vv.id, `${vp}.id`);
      expect(typeof vv.type === 'string' && (vv.type as string) in VISUALS, `${vp}.type`, 'unknown visual type');
      obj(vv.layout, `${vp}.layout`);
      for (const k of ['x', 'y', 'w', 'h']) num((vv.layout as Record<string, Json>)[k], `${vp}.layout.${k}`);
      obj(vv.fields, `${vp}.fields`);
      if (vv.options === undefined) vv.options = {};
      obj(vv.options, `${vp}.options`);
      (vv as { type: VisualType }).type = vv.type as VisualType;
    });
  });
  obj(report.theme, '$.report.theme');
  if (r.data !== undefined) {
    obj(r.data, '$.data');
    for (const [id, d] of Object.entries(r.data as Record<string, Json>)) {
      obj(d, `$.data.${id}`);
      const dd = d as Record<string, Json>;
      expect(dd.encoding === 'arrow-ipc-stream+gzip+base64', `$.data.${id}.encoding`, 'unknown encoding');
      str(dd.payload, `$.data.${id}.payload`);
    }
  }
  return raw as unknown as ReportFile;
}

export function parseReportText(text: string): ReportFile {
  let raw: Json;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ReportFormatError(`JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return validateReport(migrateReport(raw));
}

// -----------------------------------------------------------------------------
// Kompresi data tertanam

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function encodeTableData(ipc: Uint8Array, rows: number): Promise<EmbeddedTable> {
  const gz = await pipe(ipc, new CompressionStream('gzip'));
  return { encoding: 'arrow-ipc-stream+gzip+base64', rows, payload: bytesToBase64(gz) };
}

export async function decodeTableData(data: EmbeddedTable): Promise<Uint8Array> {
  return pipe(base64ToBytes(data.payload), new DecompressionStream('gzip'));
}

export function safeFileName(name: string): string {
  const base = name.replace(/\.nusabi\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'laporan';
  return `${base}${REPORT_EXTENSION}`;
}
