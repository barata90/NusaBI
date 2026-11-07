import { columnRefText, measureRefText } from '../engine/measure/compiler';
import type { FormatSpec, Measure, ModelSnapshot } from './types';

/**
 * Galeri measure siap pakai: setiap pola menghasilkan ekspresi biasa (dapat diedit setelah dibuat)
 * dari measure dasar dan kolom tanggal. Pola time intelligence memakai fungsi DAX standar sehingga
 * hasilnya sama dengan menulis ekspresinya sendiri.
 */
export type QuickKind = 'ytd' | 'mtd' | 'previous' | 'yoy' | 'mom' | 'moving' | 'share';

export const QUICK_KINDS: QuickKind[] = ['ytd', 'mtd', 'previous', 'yoy', 'mom', 'moving', 'share'];

/** Pola yang membutuhkan kolom tanggal. */
export const NEEDS_DATE: Record<QuickKind, boolean> = { ytd: true, mtd: true, previous: true, yoy: true, mom: true, moving: true, share: false };

export type QuickBase = { kind: 'measure'; measureId: string } | { kind: 'column'; tableId: string; column: string };

export interface QuickOptions {
  base: QuickBase;
  /** Kolom tanggal (tabel + kolom), wajib untuk pola time intelligence. */
  date?: { tableId: string; column: string };
  period?: 'month' | 'quarter' | 'year';
  /** Jumlah bulan jendela rata-rata bergerak. */
  months?: number;
  /** Penyebut kontribusi: total visual (ALLSELECTED) atau total keseluruhan (ALL). */
  scope?: 'selected' | 'all';
}

export interface QuickMeasure {
  expression: string;
  format: FormatSpec;
  tableId: string;
  /** Nama measure/kolom dasar (untuk membentuk nama default). */
  baseName: string;
}

const PERCENT: FormatSpec = { kind: 'percent', decimals: 1 };

export function buildQuickMeasure(kind: QuickKind, opts: QuickOptions, model: ModelSnapshot): QuickMeasure {
  let base: string;
  let baseName: string;
  let tableId: string;
  let format: FormatSpec;
  if (opts.base.kind === 'measure') {
    const id = opts.base.measureId;
    const m = model.measures.find((x) => x.id === id);
    if (!m) throw new Error('measure dasar tidak ditemukan');
    base = measureRefText(m.name);
    baseName = m.name;
    tableId = m.tableId;
    format = m.format;
  } else {
    const { tableId: tid, column } = opts.base;
    const table = model.tables.find((x) => x.id === tid);
    if (!table) throw new Error('tabel dasar tidak ditemukan');
    base = `SUM(${columnRefText(table.name, column)})`;
    baseName = column;
    tableId = table.id;
    format = { kind: 'auto' };
  }

  let date = '';
  if (NEEDS_DATE[kind]) {
    const d = opts.date;
    const table = d ? model.tables.find((x) => x.id === d.tableId) : undefined;
    if (!d || !table) throw new Error('kolom tanggal belum dipilih');
    date = columnRefText(table.name, d.column);
  }

  const previousYear = `CALCULATE(${base}, SAMEPERIODLASTYEAR(${date}))`;
  const previousMonth = `CALCULATE(${base}, DATEADD(${date}, -1, MONTH))`;
  // Pertumbuhan hanya dihitung bila periode berjalan memiliki nilai, agar baris tanpa data
  // (mis. bulan mendatang di tabel tanggal) tidak tampil sebagai -100%.
  const growth = (previous: string) => `IF(ISBLANK(${base}), BLANK(), DIVIDE(${base} - ${previous}, ${previous}))`;

  switch (kind) {
    case 'ytd':
      return { expression: `TOTALYTD(${base}, ${date})`, format, tableId, baseName };
    case 'mtd':
      return { expression: `TOTALMTD(${base}, ${date})`, format, tableId, baseName };
    case 'previous': {
      const period = opts.period ?? 'year';
      const expression = period === 'year' ? previousYear : period === 'quarter' ? `CALCULATE(${base}, DATEADD(${date}, -1, QUARTER))` : previousMonth;
      return { expression, format, tableId, baseName };
    }
    case 'yoy':
      return { expression: growth(previousYear), format: PERCENT, tableId, baseName };
    case 'mom':
      return { expression: growth(previousMonth), format: PERCENT, tableId, baseName };
    case 'moving': {
      const n = Math.max(1, Math.min(60, Math.round(opts.months ?? 3)));
      // Jendela N bulan kalender penuh yang berakhir di bulan tanggal terakhir yang terlihat.
      // Penyebut = jumlah bulan dalam jendela yang ada di kolom tanggal, sehingga awal data
      // (jendela belum penuh) dirata-rata atas bulan yang tersedia saja.
      const window = `DATESBETWEEN(${date}, EOMONTH(MAX(${date}), ${-n}) + 1, EOMONTH(MAX(${date}), 0))`;
      const months = `CALCULATE(DATEDIFF(MIN(${date}), MAX(${date}), MONTH) + 1, ${window})`;
      return { expression: `DIVIDE(CALCULATE(${base}, ${window}), ${months})`, format, tableId, baseName };
    }
    case 'share': {
      const scope = opts.scope === 'all' ? 'ALL()' : 'ALLSELECTED()';
      return { expression: `DIVIDE(${base}, CALCULATE(${base}, ${scope}))`, format: PERCENT, tableId, baseName };
    }
  }
}

/** Nama unik: tambahkan angka bila nama sudah dipakai (tidak peka huruf besar/kecil). */
export function uniqueMeasureName(name: string, measures: Pick<Measure, 'name'>[]): string {
  const taken = new Set(measures.map((m) => m.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
}

/** Kolom tanggal bawaan: kolom tabel tanggal yang ditandai, lalu kunci relasi bertipe tanggal, lalu kolom tanggal pertama. */
export function defaultDateColumn(model: ModelSnapshot): { tableId: string; column: string } | undefined {
  const marked = model.tables.find((t) => t.dateTable && t.columns.some((c) => c.name === t.dateTable!.column));
  if (marked) return { tableId: marked.id, column: marked.dateTable!.column };
  for (const r of model.relationships) {
    if (!r.active) continue;
    const table = model.tables.find((t) => t.id === r.toTableId);
    const col = table?.columns.find((c) => c.name === r.toColumn);
    if (table && col && (col.dataType === 'date' || col.dataType === 'datetime')) return { tableId: table.id, column: col.name };
  }
  for (const t of model.tables) {
    const col = t.columns.find((c) => c.dataType === 'date' || c.dataType === 'datetime');
    if (col) return { tableId: t.id, column: col.name };
  }
  return undefined;
}
