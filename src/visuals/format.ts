import type { Scalar } from '../model/filters';
import type { DataType, DatePart, FormatSpec } from '../model/types';

/**
 * Pemformatan angka, tanggal, dan nilai kunci sesuai lokal (id-ID: 1.234.567,89).
 * Instans Intl di-cache karena pembuatannya relatif mahal.
 */

interface Writer {
  format(v: number): string;
}

const nfCache = new Map<string, Writer>();
function nf(locale: string, opts: Intl.NumberFormatOptions): Writer {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = nfCache.get(key);
  if (!f) {
    // Tanda minus hanya untuk nilai yang benar-benar negatif: −0,04% ditulis 0,0%, bukan −0,0%.
    const plain = new Intl.NumberFormat(locale, { signDisplay: 'negative', ...opts });
    // Tanda minus yang benar (U+2212) selebar angka, sehingga kolom angka tetap lurus.
    f = { format: (v) => plain.format(v).replace(/^-/, '−') };
    nfCache.set(key, f);
  }
  return f;
}

const dfCache = new Map<string, Intl.DateTimeFormat>();
function df(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = dfCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...opts });
    dfCache.set(key, f);
  }
  return f;
}

function parseIso(value: string): Date | null {
  const s = value.length === 10 ? `${value}T00:00:00Z` : `${value.replace(' ', 'T')}Z`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDate(value: string, locale: string, withTime = false): string {
  const d = parseIso(value);
  if (!d) return value;
  return df(locale, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d);
}

export function monthName(month: number, locale: string, style: 'long' | 'short' = 'long'): string {
  return df(locale, { month: style }).format(new Date(Date.UTC(2000, month - 1, 1)));
}

/** Format otomatis: hingga 2 desimal, ringkas bila diminta. */
export function formatNumber(value: number, locale: string, spec: FormatSpec = { kind: 'auto' }): string {
  if (!Number.isFinite(value)) return String(value);
  const decimals = spec.decimals;
  const compact = spec.compact;
  switch (spec.kind) {
    case 'percent':
      return nf(locale, {
        style: 'percent',
        minimumFractionDigits: decimals ?? 1,
        maximumFractionDigits: decimals ?? 1,
      }).format(value);
    case 'currency':
      return nf(locale, {
        style: 'currency',
        currency: spec.currency ?? 'IDR',
        minimumFractionDigits: decimals ?? 0,
        maximumFractionDigits: decimals ?? 0,
        ...(compact ? { notation: 'compact', maximumFractionDigits: 1, minimumFractionDigits: 0 } : {}),
      }).format(value);
    case 'number':
      return nf(locale, {
        minimumFractionDigits: decimals ?? 0,
        maximumFractionDigits: decimals ?? 2,
        ...(compact ? { notation: 'compact', maximumFractionDigits: 1, minimumFractionDigits: 0 } : {}),
      }).format(value);
    default: {
      if (compact) return nf(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
      const abs = Math.abs(value);
      // T23: nilai bukan nol di bawah 0,0001 tidak boleh tampil "0": empat digit bermakna, atau notasi
      // ilmiah di bawah 0,000001.
      if (abs !== 0 && abs < 1e-6) return nf(locale, { notation: 'scientific', maximumFractionDigits: 3 }).format(value);
      if (abs !== 0 && abs < 1e-4) return nf(locale, { maximumSignificantDigits: 4 }).format(value);
      const maxFrac = abs !== 0 && abs < 1 ? 4 : 2;
      return nf(locale, { maximumFractionDigits: maxFrac }).format(value);
    }
  }
}

/** Angka ringkas dengan jumlah desimal tertentu ("Rp 1,06 jt"), untuk garis sumbu yang berdekatan. */
export function formatShort(value: number, locale: string, digits: number, spec?: FormatSpec): string {
  return nf(locale, { ...(spec?.kind === 'currency' ? { style: 'currency', currency: spec.currency ?? 'IDR' } : {}), notation: 'compact', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

export function formatCompact(value: number, locale: string): string {
  if (Math.abs(value) < 10_000) return nf(locale, { maximumFractionDigits: 2 }).format(value);
  return nf(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

/**
 * Penulis label sumbu. Pada sumbu yang sempit (mis. 2,0 sampai 2,4 juta) satu desimal membuat dua garis bernama sama,
 * jadi jumlah desimalnya mengikuti jarak antargaris.
 */
export function axisNumber(low: number, high: number, locale: string, steps = 6): (v: number) => string {
  const top = Math.max(Math.abs(low), Math.abs(high));
  const unit = top >= 1e9 ? 1e9 : top >= 1e6 ? 1e6 : top >= 1e4 ? 1e3 : 0;
  const step = (high - low) / steps;
  if (!unit || !(step > 0)) return (v) => formatCompact(v, locale);
  const digits = Math.min(3, Math.max(0, Math.ceil(-Math.log10(step / unit) - 0.02)));
  // Satu satuan di seluruh sumbu: "9K" di bawah "12K", bukan "9,000".
  if (digits <= 1) {
    const short = nf(locale, { notation: 'compact', maximumFractionDigits: 1 });
    return (v) => (v === 0 ? '0' : short.format(v));
  }
  const write = nf(locale, { notation: 'compact', minimumFractionDigits: digits, maximumFractionDigits: digits });
  return (v) => (v === 0 ? '0' : write.format(v));
}

/** Label ringkas di dalam grafik: persen dan format ringkas milik measure dipertahankan. */
export function compactLabel(value: number, locale: string, spec?: FormatSpec): string {
  return spec?.kind === 'percent' || spec?.compact ? formatNumber(value, locale, spec) : formatCompact(value, locale);
}

/** Nilai measure atau sel tabel. */
export function formatValue(value: Scalar, dataType: DataType, locale: string, spec?: FormatSpec, blank = ''): string {
  if (value === null) return spec?.blank ?? blank;
  if (typeof value === 'number') return formatNumber(value, locale, spec);
  if (typeof value === 'boolean') return value ? '✓' : '✗';
  if (dataType === 'date') return formatDate(value, locale);
  if (dataType === 'datetime') return formatDate(value, locale, true);
  return value;
}

/** Label nilai kunci (kategori sumbu, legenda, baris matriks). */
export function formatKey(
  value: Scalar,
  dataType: DataType,
  datePart: DatePart | undefined,
  locale: string,
  labels: { blank: string; quarter: (n: number) => string },
): string {
  if (value === null || value === '') return labels.blank;
  if (datePart === 'month' && typeof value === 'number') return monthName(value, locale);
  if (datePart === 'quarter' && typeof value === 'number') return labels.quarter(value);
  if (datePart === 'year' && typeof value === 'number') return String(value);
  if (datePart === 'day' && typeof value === 'number') return String(value);
  if (typeof value === 'number') {
    // Kunci numerik (mis. kode) ditampilkan tanpa pemisah ribuan bila bilangan bulat.
    return Number.isInteger(value) && dataType === 'integer' ? String(value) : formatNumber(value, locale);
  }
  return formatValue(value, dataType, locale);
}

/** Ukuran berkas ringkas (basis 1024): "5 MB", "812 KB". */
export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${nf(locale, { maximumFractionDigits: i === 0 ? 0 : 1 }).format(v)} ${units[i]}`;
}
