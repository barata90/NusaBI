import type { CsvOptions } from '../../model/types';
import { quoteString } from '../sql';

/** Pilihan format tanggal umum (strptime DuckDB). */
export const DATE_FORMATS = ['%d/%m/%Y', '%m/%d/%Y', '%Y-%m-%d', '%d-%m-%Y', '%d.%m.%Y', '%Y/%m/%d'] as const;

export interface CsvReadExtra {
  /** Pindai seluruh file untuk deteksi tipe (lebih akurat, lebih lambat). */
  sampleAll?: boolean;
  /** Baca semua kolom sebagai teks (jalan terakhir bila deteksi gagal). */
  allVarchar?: boolean;
  /** Tipe paksa per kolom (mis. VARCHAR untuk bilangan bulat di luar BIGINT). */
  types?: Record<string, string>;
}

/** Ekspresi read_csv DuckDB untuk file terdaftar `path` dengan opsi impor. */
export function csvReadSql(path: string, opts: CsvOptions, extra: CsvReadExtra = {}): string {
  const args = [quoteString(path), 'auto_detect = true'];
  if (opts.delimiter) args.push(`delim = ${quoteString(opts.delimiter)}`);
  if (opts.header !== undefined) args.push(`header = ${opts.header ? 'true' : 'false'}`);
  if (opts.decimalSeparator === ',') {
    args.push(`decimal_separator = ','`);
    args.push(`thousands = '.'`);
  }
  if (opts.dateFormat) {
    args.push(`dateformat = ${quoteString(opts.dateFormat)}`);
  }
  if (opts.encoding && opts.encoding !== 'utf-8') args.push(`encoding = ${quoteString(opts.encoding)}`);
  if (opts.skipRows) args.push(`skip = ${Math.max(0, Math.floor(opts.skipRows))}`);
  if (extra.sampleAll) args.push('sample_size = -1');
  if (extra.allVarchar) args.push('all_varchar = true');
  else if (extra.types && Object.keys(extra.types).length) {
    args.push(`types = {${Object.entries(extra.types).map(([k, v]) => `${quoteString(k)}: ${quoteString(v)}`).join(', ')}}`);
  }
  return `read_csv(${args.join(', ')})`;
}

/**
 * Heuristik desimal koma: file berpemisah titik koma yang berisi angka seperti
 * "1.234,56" atau "12,5" hampir pasti memakai format angka Indonesia/Eropa.
 */
export function guessDecimalSeparator(sample: string, delimiter: string | undefined): '.' | ',' {
  if (delimiter !== ';' && delimiter !== '\t' && delimiter !== '|') return '.';
  const d = delimiter === '\t' ? '\\t' : delimiter === '|' ? '\\|' : ';';
  const re = new RegExp(`(^|${d})\\s*-?\\d{1,3}(\\.\\d{3})*,\\d+\\s*(?=${d}|$)`, 'm');
  return re.test(sample) ? ',' : '.';
}

/** Menebak delimiter dari baris pertama (fallback bila sniffer DuckDB ragu). */
export function guessDelimiter(sample: string): string {
  const firstLine = sample.split(/\r?\n/, 1)[0] ?? '';
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = 0;
  for (const c of candidates) {
    const count = firstLine.split(c).length - 1;
    if (count > bestCount) {
      best = c;
      bestCount = count;
    }
  }
  return best;
}
