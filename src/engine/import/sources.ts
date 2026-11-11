import type { DataType, ExcelOptions } from '../../model/types';
import { cleanColumnNames, inferColumnType, type InferredColumn } from './infer';
import { ImportError, rowsToParsed, type ParsedTable } from './importer';

// -----------------------------------------------------------------------------
// Excel (.xlsx) — read-excel-file, dimuat malas agar tidak membebani bundle awal.

interface Sheet {
  sheet: string;
  data: unknown[][];
}

const excelCache = new WeakMap<Blob, Promise<Sheet[]>>();

async function readSheets(file: Blob): Promise<Sheet[]> {
  let cached = excelCache.get(file);
  if (!cached) {
    cached = import('read-excel-file/browser').then(async (mod) => {
      try {
        return (await mod.default(file)) as unknown as Sheet[];
      } catch (e) {
        throw new ImportError('parseFailed', e instanceof Error ? e.message : String(e));
      }
    });
    excelCache.set(file, cached);
  }
  return cached;
}

/**
 * `read-excel-file` mengubah serial tanggal Excel ke milidetik dengan `Math.floor`, sehingga galat
 * *floating point* sekecil apa pun di bawah nilai sebenarnya memotong satu milidetik (14:30:00 menjadi
 * 14:29:59,999; T10). Nilai sebenarnya berada dalam 1 ms di atas hasil itu; waktu yang tepat pada detik
 * utuh dipulihkan dengan menaikkan nilai berakhiran ,999 ke detik berikutnya.
 */
export function fixExcelTimes(rows: unknown[][]): number {
  let fixed = 0;
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const v = row[i];
      if (v instanceof Date && ((v.getTime() % 1000) + 1000) % 1000 === 999) {
        row[i] = new Date(v.getTime() + 1);
        fixed++;
      }
    }
  }
  return fixed;
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (XML_ENTITIES[e.toLowerCase()] ?? _),
  );
}

/** Nama sheet yang tersembunyi (`state="hidden"` atau `"veryHidden"`) dari `xl/workbook.xml` (T14). */
export function hiddenSheetsFromWorkbookXml(xml: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<(?:\w+:)?sheet\s([^>]*?)\/?>/g)) {
    const attrs = m[1]!;
    const name = /\bname="([^"]*)"/.exec(attrs)?.[1];
    const state = /\bstate="([^"]*)"/.exec(attrs)?.[1];
    if (name !== undefined && (state === 'hidden' || state === 'veryHidden')) out.push(decodeXml(name));
  }
  return out;
}

async function hiddenSheets(file: Blob): Promise<string[]> {
  try {
    const { unzipSync, strFromU8 } = await import('fflate');
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => f.name === 'xl/workbook.xml' });
    const xml = files['xl/workbook.xml'];
    return xml ? hiddenSheetsFromWorkbookXml(strFromU8(xml)) : [];
  } catch {
    return [];
  }
}

export async function parseExcel(file: Blob, sheet?: string, header = true, rules = 1, layout: Pick<ExcelOptions, 'headerRow' | 'skipTotalRow'> = {}): Promise<ParsedTable> {
  const sheets = await readSheets(file);
  if (!sheets.length) throw new ImportError('noSheets');
  const chosen = sheets.find((s) => s.sheet === sheet) ?? sheets[0]!;
  // Hasil baca disimpan di cache per berkas; salin baris sebelum dikoreksi agar aturan lama tetap utuh.
  const data = rules >= 2 ? chosen.data.map((r) => [...r]) : chosen.data;
  if (rules >= 2) fixExcelTimes(data);
  const hidden = await hiddenSheets(file);
  return { ...rowsToParsed(data, header, { ...layout, detect: rules >= 2 }), sheets: sheets.map((s) => s.sheet), ...(hidden.length ? { hiddenSheets: hidden } : {}) };
}

// -----------------------------------------------------------------------------
// JSON: array of objects, NDJSON/JSON Lines, objek berorientasi kolom, atau {"data": [...]}.

function flatten(record: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    out[prefix || 'Nilai'] = Array.isArray(record) ? JSON.stringify(record) : record;
    return out;
  }
  for (const [k, v] of Object.entries(record as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    // Objek bersarang diratakan satu tingkat (a.b); tingkat lebih dalam disimpan sebagai teks JSON.
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && !prefix) flatten(v, key, out);
    else out[key] = v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
  }
  return out;
}

/**
 * Membungkus literal bilangan bulat JSON yang tidak dapat diwakili persis oleh angka JavaScript
 * (|n| > 2^53 − 1, mis. NIK atau nomor resi) dengan tanda kutip sebelum `JSON.parse`, agar digitnya
 * tetap (T05). Mengembalikan teks baru dan nama kunci tempat literal itu ditemukan.
 */
const NUMBER_TOKEN = /-?\d+(\.\d+)?([eE][+-]?\d+)?/y;

export function quoteBigIntegers(text: string): { text: string; keys: string[] } {
  const keys = new Set<string>();
  let out = '';
  let last = 0;
  let lastKey = '';
  let lastString = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      // Lewati string utuh (dengan escape) dan ingat isinya; string yang diikuti ":" adalah nama kunci.
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      lastString = text.slice(i + 1, j);
      i = j;
      continue;
    }
    if (ch === ':') {
      lastKey = lastString;
      continue;
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      NUMBER_TOKEN.lastIndex = i;
      const m = NUMBER_TOKEN.exec(text);
      if (!m) continue;
      const token = m[0];
      if (!m[1] && !m[2] && !Number.isSafeInteger(Number(token))) {
        out += `${text.slice(last, i)}"${token}"`;
        last = i + token.length;
        keys.add(lastKey);
      }
      i += token.length - 1;
    }
  }
  return { text: last === 0 ? text : out + text.slice(last), keys: [...keys] };
}

function recordsFromJson(text: string): unknown[] {
  const trimmed = text.trim();
  if (!trimmed) throw new ImportError('emptyFile');
  try {
    const value: unknown = JSON.parse(trimmed);
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      const entries = Object.entries(obj);
      const arrays = entries.filter(([, v]) => Array.isArray(v)) as Array<[string, unknown[]]>;
      // Berorientasi kolom: {"a": [..], "b": [..]} dengan panjang sama.
      if (arrays.length === entries.length && arrays.length > 0 && arrays.every(([, v]) => v.length === arrays[0]![1].length)) {
        const allScalar = arrays.every(([, v]) => v.every((x) => x === null || typeof x !== 'object'));
        if (allScalar && arrays.length > 1) {
          return arrays[0]![1].map((_, i) => Object.fromEntries(arrays.map(([k, v]) => [k, v[i]])));
        }
      }
      // Pembungkus umum: {"data": [ {...}, ... ]}
      if (arrays.length === 1 && arrays[0]![1].every((x) => x && typeof x === 'object')) return arrays[0]![1];
      return [obj];
    }
    return [value];
  } catch (e) {
    if (e instanceof ImportError) throw e;
    // NDJSON / JSON Lines.
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    try {
      return lines.map((l) => JSON.parse(l) as unknown);
    } catch (inner) {
      throw new ImportError('parseFailed', inner instanceof Error ? inner.message : String(inner));
    }
  }
}

export function parseJsonText(text: string, rules = 1): ParsedTable {
  const quoted = rules >= 2 ? quoteBigIntegers(text) : { text, keys: [] };
  const records = recordsFromJson(quoted.text).map((r) => flatten(r));
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  const names = cleanColumnNames(keys);
  const rows = records.map((r) => keys.map((k) => r[k] ?? null));
  const columns: InferredColumn[] = names.map((name, i) => ({ name, dataType: inferColumnType(rows.map((r) => r[i])) }));
  // Kolom yang memuat bilangan bulat besar menjadi teks agar semua nilainya (besar maupun kecil) persis.
  const big = new Set(quoted.keys.flatMap((k) => keys.map((key, i) => (key === k || key.endsWith(`.${k}`) ? names[i]! : ''))).filter(Boolean));
  for (const c of columns) if (big.has(c.name)) c.dataType = 'text';
  return { columns, rows, warnings: big.size ? [`bigIntText:${[...big].join(', ')}`] : undefined };
}

export async function parseJson(file: Blob, rules = 1): Promise<ParsedTable> {
  return parseJsonText(await file.text(), rules);
}

// -----------------------------------------------------------------------------
// Parquet — hyparquet (JavaScript murni) karena ekstensi parquet DuckDB-WASM
// harus diunduh dari internet.

interface SchemaElementLike {
  name: string;
  type?: string;
  converted_type?: string;
  logical_type?: { type: string };
}

export function parquetColumnType(el: SchemaElementLike): DataType | null {
  const logical = el.logical_type?.type;
  const converted = el.converted_type;
  if (logical === 'DATE' || converted === 'DATE') return 'date';
  if (logical === 'TIMESTAMP' || converted === 'TIMESTAMP_MILLIS' || converted === 'TIMESTAMP_MICROS' || el.type === 'INT96') {
    return 'datetime';
  }
  if (logical === 'DECIMAL' || converted === 'DECIMAL') return 'decimal';
  if (logical === 'STRING' || logical === 'ENUM' || logical === 'UUID' || logical === 'JSON' || converted === 'UTF8') return 'text';
  switch (el.type) {
    case 'BOOLEAN':
      return 'boolean';
    case 'INT32':
    case 'INT64':
      return 'integer';
    case 'FLOAT':
    case 'DOUBLE':
      return 'decimal';
    case 'BYTE_ARRAY':
    case 'FIXED_LEN_BYTE_ARRAY':
      return 'text';
    default:
      return null;
  }
}

export async function parseParquet(file: Blob): Promise<ParsedTable> {
  const [{ parquetMetadata, parquetReadObjects, parquetSchema }, { compressors }] = await Promise.all([
    import('hyparquet'),
    import('hyparquet-compressors'),
  ]);
  const buffer = await file.arrayBuffer();
  let metadata;
  try {
    metadata = parquetMetadata(buffer);
  } catch (e) {
    throw new ImportError('parseFailed', e instanceof Error ? e.message : String(e));
  }
  const schema = parquetSchema(metadata) as { children: Array<{ element: SchemaElementLike; children: unknown[] }> };
  const top = schema.children.map((c) => c.element);
  const records = (await parquetReadObjects({ file: buffer, compressors })) as Array<Record<string, unknown>>;
  const keys = top.map((e) => e.name);
  const names = cleanColumnNames(keys);
  const rows = records.map((r) =>
    keys.map((k) => {
      const v = r[k];
      if (v instanceof Uint8Array) return Array.from(v, (b) => b.toString(16).padStart(2, '0')).join('');
      return v ?? null;
    }),
  );
  const columns: InferredColumn[] = names.map((name, i) => {
    const el = top[i]!;
    const nested = (schema.children[i]?.children.length ?? 0) > 0;
    const fromSchema = nested ? 'text' : parquetColumnType(el);
    return { name, dataType: fromSchema ?? inferColumnType(rows.map((r) => r[i])) };
  });
  return { columns, rows };
}

export { rowsToParsed };
