import type { PaletteId } from '../report/types';

/**
 * Palet kategoris. Setiap palet memiliki varian terang dan gelap; urutan slot adalah
 * mekanisme keamanan buta warna (lihat docs/DECISIONS.md, hasil validator palet).
 * Warna diberikan berurutan per entitas dan tidak pernah diputar ulang: seri ke-9 dan
 * seterusnya memakai abu-abu netral "Lainnya".
 */
export const PALETTES: Record<PaletteId, { light: string[]; dark: string[] }> = {
  standar: {
    light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
  },
  laut: {
    light: ['#0d9488', '#2563eb', '#b45309', '#6366f1', '#db2777', '#65a30d', '#0284c7', '#dc2626'],
    dark: ['#0d9488', '#2563eb', '#b45309', '#6366f1', '#db2777', '#4d7c0f', '#0284c7', '#dc2626'],
  },
  senja: {
    light: ['#ea580c', '#8b5cf6', '#059669', '#a16207', '#3b82f6', '#e11d48', '#c026d3', '#0891b2'],
    dark: ['#c2410c', '#8b5cf6', '#059669', '#a16207', '#2563eb', '#e11d48', '#c026d3', '#0891b2'],
  },
  hutan: {
    light: ['#16a34a', '#b45309', '#3b82f6', '#65a30d', '#c026d3', '#dc2626', '#6366f1', '#a16207'],
    dark: ['#15803d', '#b45309', '#2563eb', '#4d7c0f', '#c026d3', '#dc2626', '#6366f1', '#a16207'],
  },
};

export const PALETTE_IDS: PaletteId[] = ['standar', 'laut', 'senja', 'hutan'];

/** Token "tinta" grafik: teks tidak pernah memakai warna seri. */
export interface ChartTokens {
  surface: string;
  textPrimary: string;
  textSecondary: string;
  muted: string;
  grid: string;
  axis: string;
  other: string;
  good: string;
  critical: string;
  tooltipBg: string;
  tooltipBorder: string;
}

export const CHART_TOKENS: Record<'light' | 'dark', ChartTokens> = {
  light: {
    surface: '#ffffff',
    textPrimary: '#0b0b0b',
    textSecondary: '#52514e',
    muted: '#6b6a65',
    grid: '#e1e0d9',
    axis: '#c3c2b7',
    other: '#9a9890',
    good: '#006300',
    critical: '#c02f2f',
    tooltipBg: '#ffffff',
    tooltipBorder: 'rgba(11,11,11,0.12)',
  },
  dark: {
    surface: '#1c1d21',
    textPrimary: '#f0efec',
    textSecondary: '#c3c2b7',
    muted: '#a3a29b',
    grid: '#2c2c2a',
    axis: '#45453f',
    other: '#6f6e68',
    good: '#3fbf3f',
    critical: '#f07272',
    tooltipBg: '#26272b',
    tooltipBorder: 'rgba(255,255,255,0.14)',
  },
};

export function seriesColor(palette: string[], index: number, tokens: ChartTokens): string {
  return index < palette.length ? palette[index]! : tokens.other;
}

/** Warna teks di atas isian berwarna: putih, kecuali isian terang (mis. kuning) memakai hampir hitam. */
export function inkOn(hex: string): string {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return lum > 0.35 ? '#0b0b0b' : '#ffffff';
}
