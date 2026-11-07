import type { Scalar } from '../model/filters';
import type { OthersOptions } from '../report/types';
import { selectionKey } from './common';

/**
 * Kategori "Lainnya" untuk pai/donat dan treemap (Sub-fase 2D-1), murni dan diuji.
 *
 * Kategori diperingkat menurut nilai measure (terbesar dulu, seri diurutkan menurut kunci).
 * - `topN`: N kategori bernilai positif teratas tampil; sisanya digabung.
 * - `percent`: kategori dengan porsi ≥ p% dari total engine tampil (paling banyak
 *   `OTHERS_PERCENT_CAP`); sisanya digabung.
 * Nilai "Lainnya" BUKAN total dikurangi jumlah yang tampil, melainkan measure yang dihitung engine
 * dengan filter "kategori bukan salah satu yang tampil" (BLANK ikut tergabung bila tidak tampil).
 * Dengan begitu nilainya benar untuk measure tidak aditif (DISTINCTCOUNT, rata-rata), dan untuk
 * measure aditif jumlah irisan sama dengan total.
 */

export const OTHERS_PERCENT_CAP = 100;

export interface OthersConfig {
  mode: 'topN' | 'percent';
  n: number;
  percent: number;
}

/** Pengaturan "Lainnya" yang aktif, atau null bila dimatikan. */
export function othersConfig(o: OthersOptions | undefined): OthersConfig | null {
  if (!o || o.mode === 'off') return null;
  const n = Math.max(1, Math.min(100, Math.floor(o.n ?? 5)));
  const percent = Math.max(0.1, Math.min(50, o.percent ?? 5));
  return { mode: o.mode, n, percent };
}

/** Jumlah baris peringkat yang diambil pai (ditambah satu untuk mengetahui apakah ada sisa). */
export function othersFetch(c: OthersConfig): number {
  return c.mode === 'topN' ? c.n : OTHERS_PERCENT_CAP;
}

export interface OthersSelection {
  /** Kunci kategori yang tampil, sesuai urutan peringkat. */
  shown: Scalar[];
  /** Ada kategori yang digabung menjadi "Lainnya". */
  grouped: boolean;
  /** Jumlah kategori yang digabung di antara baris yang diambil. */
  groupedFetched: number;
  /** Ada kategori lain di luar baris yang diambil (jumlah pasti dihitung terpisah). */
  more: boolean;
}

const cmpKey = (a: Scalar, b: Scalar) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);

/** Urutan peringkat: nilai menurun (BLANK/bukan angka di akhir), seri menurut kunci naik. */
export function rankRows(rows: Array<{ key: Scalar; value: Scalar }>): Array<{ key: Scalar; value: Scalar }> {
  const num = (v: Scalar) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.NEGATIVE_INFINITY);
  return [...rows].sort((a, b) => num(b.value) - num(a.value) || cmpKey(a.key, b.key));
}

/**
 * Memilih kategori yang tampil dari baris peringkat (urut nilai menurun, lihat `rankRows`).
 * `total` = nilai measure tanpa kategori dari engine (dasar porsi untuk mode persen);
 * `truncated` = query peringkat terpotong sehingga ada kategori lain yang tidak diambil.
 */
export function selectOthers(rows: Array<{ key: Scalar; value: Scalar }>, c: OthersConfig, total: Scalar, truncated: boolean): OthersSelection {
  const more = truncated;
  const positive = (v: Scalar): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  let shown: Scalar[];
  if (c.mode === 'topN') {
    shown = rows.filter((r) => positive(r.value)).slice(0, c.n).map((r) => r.key);
  } else {
    const base = typeof total === 'number' && total > 0 ? total : null;
    const eligible = base === null ? rows.filter((r) => positive(r.value)) : rows.filter((r) => positive(r.value) && r.value / base >= c.percent / 100);
    shown = eligible.slice(0, OTHERS_PERCENT_CAP).map((r) => r.key);
  }
  const shownSet = new Set(shown.map((k) => selectionKey([k])));
  const groupedFetched = rows.filter((r) => !shownSet.has(selectionKey([r.key]))).length;
  return { shown, grouped: groupedFetched > 0 || more, groupedFetched, more };
}

export interface OthersSlice {
  /** Nilai measure dari engine atas kategori yang digabung (null = BLANK). */
  value: number | null;
  /** Jumlah kategori yang digabung; `atLeast` bila melewati batas hitung. */
  count: number;
  atLeast: boolean;
}

/** Batas hitung kategori yang digabung saat sebagian di luar baris yang diambil. */
export const OTHERS_COUNT_LIMIT = 10_000;

/** Irisan "Lainnya" dari hasil query lanjutan (`others`, dan `othersCount` bila ada sisa). */
export function othersSlice(sel: OthersSelection, othersRows: Scalar[][] | undefined, countRows: Scalar[][] | undefined): OthersSlice | null {
  if (!sel.grouped) return null;
  const raw = othersRows?.[0]?.[0];
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  if (sel.more && countRows) {
    return { value, count: Math.min(countRows.length, OTHERS_COUNT_LIMIT), atLeast: countRows.length > OTHERS_COUNT_LIMIT };
  }
  return { value, count: sel.groupedFetched, atLeast: sel.more };
}

/** Sumber peringkat "Lainnya" pada hasil query visual. */
export interface OthersInfo {
  config: OthersConfig;
  /** `main`: baris utama (satu level kunci); `parent1`: nilai engine level teratas treemap bertingkat. */
  source: 'main' | 'parent1';
  /** Jumlah baris peringkat yang dipakai dari `main` (query mengambil satu lebih). */
  fetch: number;
  /** Batas baris query `parent1`. */
  parentLimit?: number;
}

/** Pemilihan "Lainnya" dari hasil query visual (dipakai query lanjutan, renderer, dan tampilan tabel). */
export function othersSelectionFor(info: OthersInfo, results: Record<string, { rows: Scalar[][] } | undefined>): OthersSelection {
  const total = results.total?.rows[0]?.[0] ?? null;
  if (info.source === 'parent1') {
    const rows = results.parent1?.rows ?? [];
    return selectOthers(rankRows(rows.map((r) => ({ key: r[0] ?? null, value: r[1] ?? null }))), info.config, total, rows.length >= (info.parentLimit ?? Infinity));
  }
  // Baris utama: kunci di kolom 0, measure peringkat di kolom 1 (pai dan treemap satu level).
  const rows = results.main?.rows ?? [];
  const ranking = rankRows(rows.slice(0, info.fetch).map((r) => ({ key: r[0] ?? null, value: r[1] ?? null })));
  return selectOthers(ranking, info.config, total, rows.length > info.fetch);
}
