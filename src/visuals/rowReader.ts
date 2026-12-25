import type { Scalar } from '../model/filters';
import type { WellId } from '../report/types';
import type { VisualQueries } from './query';

/** Letak kolom setiap sumur di hasil query Linimasa dan Perubahan (urutan sumur = urutan kolom). */
export function wellColumns(queries: Pick<VisualQueries, 'fields'>, order: ReadonlyArray<{ id: WellId }>): Partial<Record<WellId, number[]>> {
  const out: Partial<Record<WellId, number[]>> = {};
  let at = 0;
  for (const { id } of order) {
    const n = queries.fields[id]?.length ?? 0;
    if (n) out[id] = Array.from({ length: n }, (_, i) => at + i);
    at += n;
  }
  return out;
}

const DAY = 86_400_000;

/** Hari sejak 1970 dari tanggal ISO, objek Date, atau angka epoch; null bila bukan tanggal. */
export function toDay(v: Scalar | Date): number | null {
  if (v === null || v === '') return null;
  if (v instanceof Date) return Math.floor(v.getTime() / DAY);
  if (typeof v === 'number') return Math.abs(v) > 1e6 ? Math.floor(v / DAY) : v;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  return m ? Math.floor(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!) / DAY) : null;
}

export interface MonthTick {
  day: number;
  label: string;
  /** Januari atau bulan pertama: tahun ditulis. */
  year: string | null;
}

/** Garis bulan antara dua hari; langkahnya melebar bila bulan terlalu rapat. */
export function monthTicks(from: number, to: number, width: number, locale: string): MonthTick[] {
  const start = new Date(from * DAY);
  const months = (to - from) / 30.44;
  const step = [1, 2, 3, 6, 12, 24].find((s) => (width / Math.max(1, months)) * s >= 46) ?? 24;
  const out: MonthTick[] = [];
  let y = start.getUTCFullYear();
  let m = Math.floor(start.getUTCMonth() / Math.min(step, 12)) * Math.min(step, 12);
  for (let i = 0; i < 400; i++) {
    const day = Date.UTC(y, m, 1) / DAY;
    if (day > to) break;
    if (day >= from) {
      const label = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(day * DAY);
      out.push({ day, label, year: m === 0 || !out.length ? String(y) : null });
    }
    m += step;
    y += Math.floor(m / 12);
    m %= 12;
  }
  return out;
}

export function dayText(day: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(day * DAY);
}
