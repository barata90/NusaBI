import type { Scalar } from '../../model/filters';
import type { StarterMeta } from './list';
import type { Lang } from '../words';

/**
 * Data contoh karangan, dibuat di browser dari benih yang tetap: setiap orang mendapat angka yang sama, dan tidak ada yang
 * diunduh. Polanya ditanam dengan sengaja (musim, satu mesin yang lebih buruk, satu faktor yang paling berpengaruh), sehingga
 * analisisnya menemukan sesuatu.
 */

export interface StarterTable {
  /** Nama tabel di model dan nama berkasnya. */
  name: string;
  columns: string[];
  rows: Scalar[][];
}

export interface Starter extends StarterMeta {
  build(lang: Lang): StarterTable[];
}

export interface Random {
  /** Angka acak 0–1. */
  next(): number;
  between(min: number, max: number): number;
  int(min: number, max: number): number;
  /** Sebaran normal dengan rata-rata dan simpangan baku. */
  normal(mean: number, sd: number): number;
  /** Banyaknya kejadian untuk rata-rata tertentu. */
  poisson(mean: number): number;
  pick<T>(items: readonly T[]): T;
  /** Memilih menurut bobot. */
  weighted<T>(items: ReadonlyArray<readonly [T, number]>): T;
  chance(p: number): boolean;
}

export function random(seed: number): Random {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (mean: number, sd: number) => mean + sd * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return {
    next,
    between: (min, max) => min + (max - min) * next(),
    int: (min, max) => Math.floor(min + (max - min + 1) * next()),
    normal,
    poisson: (mean) => {
      if (mean <= 0) return 0;
      if (mean > 40) return Math.max(0, Math.round(normal(mean, Math.sqrt(mean))));
      const limit = Math.exp(-mean);
      let k = 0;
      for (let p = next(); p > limit; p *= next()) k++;
      return k;
    },
    pick: (items) => items[Math.floor(next() * items.length)]!,
    weighted: (items) => {
      let left = next() * items.reduce((n, x) => n + x[1], 0);
      for (const [value, w] of items) {
        left -= w;
        if (left <= 0) return value;
      }
      return items[items.length - 1]![0];
    },
    chance: (p) => next() < p,
  };
}

const DAY = 86_400_000;
export const START = Date.UTC(2024, 0, 1);
export const DAYS = Math.round((Date.UTC(2026, 11, 31) - START) / DAY) + 1;

export const isoDay = (index: number): string => new Date(START + index * DAY).toISOString().slice(0, 10);

export interface DayInfo {
  iso: string;
  year: number;
  /** 0–11 */
  month: number;
  /** 0 = Minggu … 6 = Sabtu */
  weekday: number;
  /** Bagian dari seluruh rentang, 0–1. */
  along: number;
}

export function dayInfo(index: number): DayInfo {
  const d = new Date(START + index * DAY);
  return { iso: d.toISOString().slice(0, 10), year: d.getUTCFullYear(), month: d.getUTCMonth(), weekday: d.getUTCDay(), along: index / (DAYS - 1) };
}

export const round = (v: number, digits = 0): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

/** Kata menurut bahasa; dipakai untuk nama tabel, kolom, dan isinya. */
export const words =
  (lang: Lang) =>
  (en: string, id: string): string =>
    lang === 'en' ? en : id;

/** Uang: dolar di versi Inggris, rupiah (dibulatkan ke ratusan) di versi Indonesia. */
export const money =
  (lang: Lang) =>
  (usd: number, digits = 2): number =>
    lang === 'en' ? round(usd, digits) : round((usd * 15_000) / 100) * 100;

export function csvOf(table: StarterTable): string {
  const cell = (v: Scalar) => {
    if (v === null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${[table.columns, ...table.rows].map((r) => r.map(cell).join(',')).join('\n')}\n`;
}

export const pad = (n: number, width: number): string => String(n).padStart(width, '0');
