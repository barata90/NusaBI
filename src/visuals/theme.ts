import type { CfColor, PaletteId } from '../report/types';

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
  // Warna pensil koreksi naskah. Merah sengaja tidak ada: di visual "Perubahan" merah berarti berubah.
  cetak: {
    light: ['#1d5fbf', '#0e8f7e', '#9a3f97', '#b8820a', '#3f8fb5', '#5f6f1c', '#7a5bd0', '#9a5a2c'],
    dark: ['#4f8fe6', '#23a893', '#c06abd', '#c48f1f', '#4fa3c9', '#8a9c37', '#9a80e6', '#c07a48'],
  },
  // Satu biru tenang di depan. Merah tidak ada, karena di Peta jalur merah berarti perlu dilihat.
  // Empat keadaan pemeriksaan: dihentikan, dijelaskan, tidak dapat diperiksa, terbuka. Semua pasangan lolos uji buta warna (ΔE ≥ 8).
  // Warna kelima sengaja pucat: baris yang wajar menjadi latar, bukan berita.
  periksa: {
    light: ['#086b47', '#4a8fd0', '#bf8210', '#de2a78', '#a9d3b9', '#6d5bb0', '#7b8a1f', '#5c6b64'],
    dark: ['#2fa576', '#6aa9e4', '#d59a2e', '#f0609c', '#35574a', '#9d8be0', '#a3b340', '#93a39b'],
  },
  // Empat hal yang terjadi pada orang: masuk, keluar, pindah, dan belum jelas. Semua pasangan lolos uji buta warna (ΔE ≥ 9,9).
  lencana: {
    light: ['#09a198', '#553cac', '#ce7c11', '#dd1b51', '#8d86a3', '#2f7fc1', '#7d8f1d', '#a2542f'],
    dark: ['#2cc0b5', '#9a86e6', '#e0983a', '#ff5f8a', '#a49dbb', '#69aee6', '#a5b843', '#cf8159'],
  },
  jalur: {
    light: ['#23709c', '#cf7a00', '#7a5bd0', '#12a37a', '#a0562a', '#c2478f', '#6f7f1c', '#4a9cc9'],
    dark: ['#4a9ccb', '#c98a1a', '#9a80e6', '#23a883', '#c07a48', '#d06ab0', '#93a03a', '#4ab0c0'],
  },
  // Marun di depan, dengan biru sebagai pembandingnya. Dipakai laporan survei dan laporan pekanan.
  doha: {
    light: ['#a31f4b', '#0081a7', '#b9780c', '#5f6b6d', '#7a4fa3', '#2f7d5b', '#c4573a', '#3f5f8a'],
    dark: ['#d4537a', '#2c9cc4', '#c98e2e', '#8d999b', '#a884cc', '#4fa77f', '#de7b5f', '#7d9cc7'],
  },
};

export const PALETTE_IDS: PaletteId[] = ['standar', 'laut', 'senja', 'hutan', 'cetak', 'jalur', 'periksa', 'lencana', 'doha'];

/** Token "tinta" grafik: teks tidak pernah memakai warna seri. */
export interface ChartTokens {
  surface: string;
  textPrimary: string;
  textSecondary: string;
  muted: string;
  grid: string;
  axis: string;
  other: string;
  /** Tinta untuk satu deret netral (mis. banyaknya orang), bila warna akan menyiratkan arti yang tidak ada. */
  ink: string;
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
    ink: '#5c5a55',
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
    ink: '#b7b5ac',
    good: '#3fbf3f',
    critical: '#f07272',
    tooltipBg: '#26272b',
    tooltipBorder: 'rgba(255,255,255,0.14)',
  },
};

/** Nomor warna untuk tinta netral, sesudah delapan warna palet. */
export const INK_SLOT = 8;

/** Situs yang memuat laporan dapat menyesuaikan tinta grafik dengan warnanya sendiri (lihat papan baca). */
export function chartTokens(mode: 'light' | 'dark'): ChartTokens {
  const base = CHART_TOKENS[mode];
  if (mode === 'dark' || typeof document === 'undefined') return base;
  const css = getComputedStyle(document.documentElement);
  const own = (name: string, fallback: string) => css.getPropertyValue(`--chart-${name}`).trim() || fallback;
  return { ...base, textPrimary: own('text', base.textPrimary), textSecondary: own('text-2', base.textSecondary), muted: own('muted', base.muted), grid: own('grid', base.grid), axis: own('axis', base.axis), ink: own('ink', base.ink) };
}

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

// -----------------------------------------------------------------------------
// Warna format kondisional (Sub-fase 2C-1)

/**
 * Warna bernama untuk format kondisional. Nilai disimpan di laporan sebagai nama (bukan hex)
 * sehingga mengikuti tema terang/gelap. Setiap warna punya empat varian:
 * - `ink`: teks dan ikon di atas permukaan (kontras ≥ 4,5:1),
 * - `soft`: latar sel aturan; teks utama di atasnya tetap ≥ 4,5:1,
 * - `bar`: isian data bar; teks utama di atasnya tetap ≥ 4,5:1,
 * - `scale`: ujung skala gradasi latar; warna teks di atasnya dipilih dengan `readableInk`.
 * Kontras diuji di `conditionalFormat.test.ts`. Makna warna aturan selalu didampingi
 * bentuk ikon yang berbeda, sehingga tidak bergantung pada pembedaan warna saja.
 */
export const CF_COLOR_NAMES: CfColor[] = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'purple', 'gray'];

interface CfShades {
  ink: string;
  soft: string;
  bar: string;
  scale: string;
}

export const CF_COLORS: Record<'light' | 'dark', Record<CfColor, CfShades>> = {
  light: {
    blue: { ink: '#1d4ed8', soft: '#dbeafe', bar: '#93c5fd', scale: '#1d4ed8' },
    teal: { ink: '#0f766e', soft: '#ccfbf1', bar: '#5eead4', scale: '#0f766e' },
    green: { ink: '#15803d', soft: '#dcfce7', bar: '#86efac', scale: '#15803d' },
    yellow: { ink: '#a16207', soft: '#fef3c7', bar: '#fde047', scale: '#ca8a04' },
    orange: { ink: '#c2410c', soft: '#ffedd5', bar: '#fdba74', scale: '#c2410c' },
    red: { ink: '#b91c1c', soft: '#fee2e2', bar: '#fca5a5', scale: '#b91c1c' },
    purple: { ink: '#7e22ce', soft: '#f3e8ff', bar: '#d8b4fe', scale: '#7e22ce' },
    gray: { ink: '#52525b', soft: '#e4e4e7', bar: '#d4d4d8', scale: '#52525b' },
  },
  dark: {
    blue: { ink: '#60a5fa', soft: '#1e3a8a', bar: '#1d4ed8', scale: '#2563eb' },
    teal: { ink: '#2dd4bf', soft: '#134e4a', bar: '#115e59', scale: '#0d9488' },
    green: { ink: '#4ade80', soft: '#14532d', bar: '#166534', scale: '#16a34a' },
    yellow: { ink: '#facc15', soft: '#713f12', bar: '#854d0e', scale: '#ca8a04' },
    orange: { ink: '#fb923c', soft: '#7c2d12', bar: '#9a3412', scale: '#ea580c' },
    red: { ink: '#f87171', soft: '#7f1d1d', bar: '#b91c1c', scale: '#dc2626' },
    purple: { ink: '#c084fc', soft: '#581c87', bar: '#7e22ce', scale: '#9333ea' },
    gray: { ink: '#a1a1aa', soft: '#3f3f46', bar: '#52525b', scale: '#71717a' },
  },
};

/** Titik netral skala gradasi: `scale` untuk latar, `ink` untuk warna teks. */
export const CF_NEUTRAL: Record<'light' | 'dark', { scale: string; ink: string }> = {
  light: { scale: '#f4f4f2', ink: '#52514e' },
  dark: { scale: '#2a2b30', ink: '#c3c2b7' },
};

/** Luminans relatif WCAG 2.x. */
export function relativeLuminance(hex: string): number {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/**
 * Teks di atas latar sembarang: hitam atau putih, dipilih dengan ambang luminans 0,179
 * (titik ketika kontras keduanya sama, 4,58:1), sehingga kontras selalu ≥ 4,5:1.
 * Hitam murni dipakai karena hitam yang dilunakkan (#0b0b0b) turun ke 4,44:1 di titik itu.
 */
export function readableInk(hex: string): string {
  return relativeLuminance(hex) > 0.179 ? '#000000' : '#ffffff';
}

// Interpolasi warna di ruang OKLab agar gradasi tampak merata dan tidak keruh di tengah.
function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function fromLinear(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}
function hexToOklab(hex: string): [number, number, number] {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => toLinear(parseInt(v.slice(i, i + 2), 16) / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function oklabToHex([L, a, b]: [number, number, number]): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${rgb
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, fromLinear(c))) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** Warna pada posisi `t` (0..1) di antara dua warna, diinterpolasi di OKLab. */
export function mixColors(a: string, b: string, t: number): string {
  if (t <= 0) return a.toLowerCase();
  if (t >= 1) return b.toLowerCase();
  const x = hexToOklab(a);
  const y = hexToOklab(b);
  return oklabToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/** Warna pada posisi `t` (0..1) sepanjang daftar titik warna yang berjarak sama. */
export function colorAlong(stops: string[], t: number): string {
  if (stops.length === 1) return stops[0]!;
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mixColors(stops[i]!, stops[i + 1]!, x - i);
}
