import { strToU8, zipSync } from 'fflate';
import type { DataType, FormatSpec } from '../model/types';

/** Penulis berkas Excel tanpa pustaka tambahan: satu lembar per tabel, angka tetap angka, tanggal tetap tanggal. */
export type CellValue = string | number | boolean | null;

export interface SheetColumn {
  label: string;
  dataType: DataType;
  format?: FormatSpec;
}

export interface Sheet {
  name: string;
  columns: SheetColumn[];
  rows: CellValue[][];
  /** Kalimat di atas tabel (judul dan kesimpulan). */
  notes?: string[];
}

export const xml = (s: string) =>
  s
    // Karakter kendali tidak sah di XML dan membuat Excel menolak seluruh berkas.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export function columnName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Nama lembar: paling panjang 31 karakter, tanpa tanda yang dilarang Excel, dan tidak berulang. */
export function sheetNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((raw, i) => {
    const base = raw.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 31).trim() || `Sheet ${i + 1}`;
    let name = base;
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
    seen.add(name.toLowerCase());
    return name;
  });
}

const DAY = 86_400_000;
/** Nomor hari Excel (sistem 1900). */
export function excelDate(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso);
  if (!m) return null;
  const ms = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return ms / DAY + 25569;
}

function numberFormat(c: SheetColumn): string {
  if (c.dataType === 'date') return 'yyyy\\-mm\\-dd';
  if (c.dataType === 'datetime') return 'yyyy\\-mm\\-dd hh:mm';
  const f = c.format;
  const decimals = f?.decimals ?? (f?.kind === 'percent' ? 1 : c.dataType === 'integer' ? 0 : null);
  const tail = decimals === null ? '.##' : decimals > 0 ? `.${'0'.repeat(decimals)}` : '';
  if (f?.kind === 'percent') return `0${tail}%`;
  if (f?.kind === 'currency') return f.currency === 'USD' ? `"$"#,##0${tail}` : `"${f.currency ?? 'IDR'}" #,##0${tail}`;
  return `#,##0${tail}`;
}

export function xlsxFile(sheets: Sheet[]): Uint8Array {
  const names = sheetNames(sheets.map((s) => s.name));
  const formats: string[] = [];
  const styleOf = (c: SheetColumn) => {
    const code = numberFormat(c);
    let i = formats.indexOf(code);
    if (i < 0) i = formats.push(code) - 1;
    return i + 3;
  };
  const bodies = sheets.map((s) => {
    const notes = s.notes ?? [];
    const top = notes.length ? notes.length + 2 : 1;
    const text = (ref: string, v: string, style = 0) => `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    const styles = s.columns.map(styleOf);
    const width = s.columns.map((c, j) => Math.max(9, Math.min(60, Math.max(c.label.length + 3, ...s.rows.slice(0, 400).map((r) => (typeof r[j] === 'number' ? 12 : String(r[j] ?? '').length + 2))))));
    const lines = [
      ...notes.map((n, i) => `<row r="${i + 1}">${text(`A${i + 1}`, n, i === 0 ? 2 : 0)}</row>`),
      `<row r="${top}">${s.columns.map((c, j) => text(`${columnName(j)}${top}`, c.label, 1)).join('')}</row>`,
      ...s.rows.map(
        (r, i) =>
          `<row r="${top + 1 + i}">${s.columns
            .map((c, j) => {
              const v = r[j] ?? null;
              const ref = `${columnName(j)}${top + 1 + i}`;
              if (v === null || v === '') return '';
              if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}" s="${styles[j]}"><v>${v}</v></c>` : '';
              if (typeof v === 'boolean') return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
              const day = c.dataType === 'date' || c.dataType === 'datetime' ? excelDate(v) : null;
              return day === null ? text(ref, v) : `<c r="${ref}" s="${styles[j]}"><v>${day}</v></c>`;
            })
            .join('')}</row>`,
      ),
    ];
    const last = `${columnName(Math.max(0, s.columns.length - 1))}${top + s.rows.length}`;
    return `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${top}" topLeftCell="A${top + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${width.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${lines.join('')}</sheetData>${s.rows.length ? `<autoFilter ref="A${top}:${last}"/>` : ''}</worksheet>`;
  });
  const styles = `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`).join('')}</numFmts>` : ''}<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFEFEB"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${formats.length + 3}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>${formats.map((_, i) => `<xf numFmtId="${164 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${bodies.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${bodies.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${bodies.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(styles),
  };
  bodies.forEach((b, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(b)));
  return zipSync(files, { level: 6 });
}
