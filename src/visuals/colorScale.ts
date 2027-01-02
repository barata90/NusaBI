import type { ColorScaleId } from '../report/types';
import { CF_COLORS, CF_NEUTRAL, colorAlong, readableInk } from './theme';

/**
 * Skala warna heatmap dan peta choropleth. Memakai warna ujung skala format kondisional
 * (`CF_COLORS[mode][warna].scale` dan `CF_NEUTRAL`), sehingga mengikuti tema terang/gelap dan
 * diinterpolasi di OKLab. Skala berurutan berjalan dari netral ke satu warna (perbedaan
 * kecerahan terbaca oleh semua jenis buta warna); skala divergen memakai pasangan oranye–biru
 * yang aman untuk buta warna, dengan titik tengah di nol bila rentang melewati nol.
 * Angka selalu ditampilkan di label/tooltip, jadi informasi tidak hanya lewat warna.
 */

export interface ScaleDomain {
  min: number;
  max: number;
  /** Titik tengah skala divergen. */
  mid: number;
}

export function scaleDomain(values: Array<number | null>): ScaleDomain | null {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return null;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const mid = min < 0 && max > 0 ? 0 : (min + max) / 2;
  return { min, max, mid };
}

/** `own`: warna pertama palet laporan, untuk skala `palette`. */
export function scaleStops(scale: ColorScaleId, mode: 'light' | 'dark', own?: string): string[] {
  const neutral = CF_NEUTRAL[mode].scale;
  if (scale === 'palette') return [neutral, own ?? CF_COLORS[mode].blue.scale];
  if (scale === 'diverging') return [CF_COLORS[mode].orange.scale, neutral, CF_COLORS[mode].blue.scale];
  if (scale === 'pink') return [neutral, mode === 'light' ? '#de2a78' : '#f0609c'];
  return [neutral, CF_COLORS[mode][scale].scale];
}

/** Posisi 0..1 nilai pada skala. Rentang satu nilai memakai posisi tengah. */
export function scalePosition(value: number, domain: ScaleDomain, scale: ColorScaleId): number {
  const { min, max, mid } = domain;
  if (max === min) return 0.5;
  if (scale !== 'diverging') return Math.min(1, Math.max(0, (value - min) / (max - min)));
  if (value <= mid) return mid === min ? 0.5 : 0.5 * Math.max(0, (value - min) / (mid - min));
  return max === mid ? 0.5 : 0.5 + 0.5 * Math.min(1, (value - mid) / (max - mid));
}

export function scaleColor(value: number, domain: ScaleDomain, scale: ColorScaleId, mode: 'light' | 'dark', own?: string): { fill: string; ink: string } {
  const fill = colorAlong(scaleStops(scale, mode, own), scalePosition(value, domain, scale));
  return { fill, ink: readableInk(fill) };
}

/** Gradasi CSS untuk legenda skala (kiri = minimum). */
export function scaleGradientCss(scale: ColorScaleId, mode: 'light' | 'dark', own?: string): string {
  const stops = scaleStops(scale, mode, own);
  const steps = 8;
  const colors: string[] = [];
  for (let i = 0; i <= steps; i++) colors.push(colorAlong(stops, i / steps));
  return `linear-gradient(to right, ${colors.join(', ')})`;
}
