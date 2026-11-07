import type { Scalar } from '../model/filters';
import { selectionKey } from './common';

/**
 * Pembentukan data waterfall (murni, diuji dengan angka manual).
 *
 * Setiap kategori adalah langkah kenaikan/penurunan dari total berjalan. Batang subtotal
 * (opsional, per grup) dan total dimulai dari nol. Nilai total diambil dari engine (query tanpa
 * kunci), bukan dari penjumlahan di klien; bila jumlah langkah berbeda dari total engine
 * (measure tidak aditif), perbedaannya dilaporkan, bukan disembunyikan.
 */

export type WaterfallKind = 'increase' | 'decrease' | 'subtotal' | 'total' | 'other';

export interface WaterfallBar {
  kind: WaterfallKind;
  /** Nilai kategori (langkah) atau nilai grup (subtotal). */
  key: Scalar;
  group?: Scalar;
  /** Perubahan (langkah) atau nilai batang (subtotal/total). */
  value: number;
  start: number;
  end: number;
  /** Subtotal: nilai measure grup dari engine (bila ada) untuk tooltip. */
  groupValue?: number | null;
  /** Baris hasil query (langkah) untuk tooltip dan cross-filter. */
  row?: number;
}

export interface WaterfallInputRow {
  category: Scalar;
  group?: Scalar;
  value: Scalar;
}

export interface WaterfallInput {
  rows: WaterfallInputRow[];
  hasGroup: boolean;
  /** Total measure dari engine (seluruh kategori). `undefined` = tidak dihitung. */
  total?: number | null;
  /** Nilai measure per grup dari engine, dikunci `selectionKey([grup])`. */
  groupTotals?: Map<string, number | null>;
  showTotal: boolean;
  subtotals: boolean;
  /** Hasil query dipotong sesuai batas kategori. */
  truncated: boolean;
}

export interface WaterfallModel {
  bars: WaterfallBar[];
  /** Kategori bernilai BLANK atau bukan angka: tidak digambar dan dilaporkan. */
  skipped: Array<{ category: Scalar; group?: Scalar }>;
  /** Jumlah langkah tidak sama dengan total engine padahal seluruh kategori tampil. */
  mismatch: { stepsSum: number; total: number } | null;
  /** Grup yang jumlah langkahnya berbeda dari nilai grup engine. */
  groupMismatches: Array<{ group: Scalar; stepsSum: number; total: number }>;
}

const EPS = 1e-9;
export function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));
}

export function buildWaterfall(input: WaterfallInput): WaterfallModel {
  const bars: WaterfallBar[] = [];
  const skipped: WaterfallModel['skipped'] = [];
  const groupMismatches: WaterfallModel['groupMismatches'] = [];
  let running = 0;
  let groupSum = 0;
  let currentGroup: string | null = null;
  let currentGroupValue: Scalar = null;

  const closeGroup = (isLast: boolean) => {
    if (!input.hasGroup || currentGroup === null) return;
    const engine = input.groupTotals?.get(currentGroup);
    // Grup terakhir pada hasil yang dipotong bisa tidak lengkap, jadi tidak dibandingkan.
    if (typeof engine === 'number' && !(isLast && input.truncated) && !nearlyEqual(engine, groupSum)) {
      groupMismatches.push({ group: currentGroupValue, stepsSum: groupSum, total: engine });
    }
    if (input.subtotals) {
      bars.push({ kind: 'subtotal', key: currentGroupValue, group: currentGroupValue, value: running, start: 0, end: running, groupValue: engine ?? null });
    }
  };

  input.rows.forEach((r, i) => {
    if (input.hasGroup) {
      const g = selectionKey([r.group ?? null]);
      if (g !== currentGroup) {
        closeGroup(false);
        currentGroup = g;
        currentGroupValue = r.group ?? null;
        groupSum = 0;
      }
    }
    if (typeof r.value !== 'number' || !Number.isFinite(r.value)) {
      skipped.push(input.hasGroup ? { category: r.category, group: r.group ?? null } : { category: r.category });
      return;
    }
    const start = running;
    running += r.value;
    groupSum += r.value;
    bars.push({
      kind: r.value < 0 ? 'decrease' : 'increase',
      key: r.category,
      ...(input.hasGroup ? { group: r.group ?? null } : {}),
      value: r.value,
      start,
      end: running,
      row: i,
    });
  });
  closeGroup(true);

  const stepsSum = running;
  let mismatch: WaterfallModel['mismatch'] = null;
  const total = input.total;
  if (typeof total === 'number') {
    if (input.truncated) {
      // Kategori yang tidak tampil digabung menjadi satu langkah "Lainnya" agar rantai tertutup.
      const rest = total - stepsSum;
      if (!nearlyEqual(rest, 0)) {
        bars.push({ kind: 'other', key: null, value: rest, start: running, end: total });
        running = total;
      }
    } else if (!nearlyEqual(total, stepsSum)) {
      mismatch = { stepsSum, total };
    }
  }
  if (input.showTotal) {
    const value = typeof total === 'number' ? total : running;
    bars.push({ kind: 'total', key: null, value, start: 0, end: value });
  }
  return { bars, skipped, mismatch, groupMismatches };
}
