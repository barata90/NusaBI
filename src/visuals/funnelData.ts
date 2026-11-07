import type { Scalar } from '../model/filters';

/**
 * Pembentukan data funnel (murni). Urutan tahap mengikuti urutan baris query (opsi urutan
 * visual); lebar setiap tahap sebanding dengan nilainya. Nilai negatif dan BLANK tidak dapat
 * digambar sebagai lebar, sehingga dikeluarkan dan dilaporkan. Nol tetap menjadi tahap.
 */

export interface FunnelStage {
  key: Scalar;
  value: number;
  /** Nilai ÷ nilai tahap pertama yang digambar (null bila tahap pertama bernilai 0). */
  pctFirst: number | null;
  /** Nilai ÷ nilai tahap sebelumnya (null untuk tahap pertama atau bila tahap sebelumnya 0). */
  pctPrev: number | null;
  /** Indeks baris hasil query. */
  row: number;
}

export interface FunnelModel {
  stages: FunnelStage[];
  excluded: Array<{ key: Scalar; value: Scalar; reason: 'blank' | 'negative'; row: number }>;
  max: number;
}

export function buildFunnel(rows: Array<{ key: Scalar; value: Scalar }>): FunnelModel {
  const stages: FunnelStage[] = [];
  const excluded: FunnelModel['excluded'] = [];
  rows.forEach((r, row) => {
    if (typeof r.value !== 'number' || !Number.isFinite(r.value)) {
      excluded.push({ key: r.key, value: r.value, reason: 'blank', row });
      return;
    }
    if (r.value < 0) {
      excluded.push({ key: r.key, value: r.value, reason: 'negative', row });
      return;
    }
    const first = stages[0]?.value ?? r.value;
    const prev = stages[stages.length - 1]?.value;
    stages.push({
      key: r.key,
      value: r.value,
      pctFirst: first === 0 ? null : r.value / first,
      pctPrev: prev === undefined || prev === 0 ? null : r.value / prev,
      row,
    });
  });
  return { stages, excluded, max: Math.max(0, ...stages.map((s) => s.value)) };
}
