import { describe, expect, it } from 'vitest';
import { roundTicks, tickText } from './analysisText';
import type { ChartEnv } from './chartEnv';
import { formatNumber } from './format';
import type { ResolvedField } from './query';
import { axisTicks, inSequence, legendRows, looksOrdered, namesFit, shortMonths, textWidth, wordWidth, wrapText } from './fit';

describe('menata tulisan di ruang sempit', () => {
  it('membagi nama menjadi beberapa baris dan hanya memotong yang tetap tidak muat', () => {
    expect(wrapText('Safety and Occupational Health Management', 150, 13, 2)).toEqual(['Safety and Occupational', 'Health Management']);
    expect(wrapText('Safety and Occupational Health Management', 110, 13, 2)[1]).toMatch(/…$/);
    expect(wrapText('Date of birth', 150, 13, 2)).toEqual(['Date of birth']);
    expect(wrapText('Oct 2026', 40, 12, 2)).toEqual(['Oct', '2026']);
    for (const line of wrapText('Miscellaneous Clerk and Assistant', 90, 12, 3)) expect(textWidth(line, 12)).toBeLessThanOrEqual(90);
  });

  it('nama tanpa spasi dipotong, bukan dibiarkan keluar dari tempatnya', () => {
    const [line] = wrapText('Transformationsabteilung', 60, 12, 2);
    expect(line).toMatch(/…$/);
    expect(textWidth(line!, 12)).toBeLessThanOrEqual(60);
  });

  it('sumbu waktu menyebut titik pertama dan terakhir pada jarak yang sama', () => {
    expect([...axisTicks(184, 50, 260)]).toEqual([0, 61, 122, 183]);
    expect([...axisTicks(16, 50, 250)]).toEqual([0, 5, 10, 15]);
    expect([...axisTicks(15, 26, 330)]).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect([...axisTicks(12, 50, 320)].sort((a, b) => a - b)).toEqual([2, 5, 8, 11]);
    expect([...axisTicks(1, 50, 320)]).toEqual([0]);
    expect([...axisTicks(5, 50, 20)]).toEqual([0, 4]);
  });

  it('sumbu angka selalu memuat sedikitnya dua angka bulat', () => {
    expect(roundTicks(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(roundTicks(2.1, 18.2, 3)).toEqual([5, 10, 15]);
    expect(roundTicks(0.07, 0.34, 3)).toEqual([0.1, 0.2, 0.3].map((v) => expect.closeTo(v, 9)));
    for (const [a, b] of [[11, 19], [1, 1.9], [-3, 8], [990, 1010], [0.021, 0.029]] as const) for (const most of [2, 3, 5]) expect(roundTicks(a, b, most).length, `${a} sampai ${b}`).toBeGreaterThanOrEqual(2);
  });

  it('menghitung baris legenda', () => {
    expect(legendRows(['Quit', 'Retired'], 300)).toBe(1);
    expect(legendRows(['Quit', 'Retired', 'Moved to another agency', 'Contract ended or dismissed', 'Job cuts', 'Other'], 300)).toBe(3);
  });

  it('kolom hanya tetap tegak bila setiap namanya muat di bawahnya', () => {
    expect(namesFit(['Never', 'Once', 'Twice', '3 times', '4 times', '5 or more'], 52)).toBe(true);
    expect(namesFit(['Under 1 year', '1 to 2 years', '10 to 14 years', '30 years or more'], 30)).toBe(false);
    expect(wordWidth('5, outstanding')).toBeGreaterThan(50);
  });

  it('tahun dan bulan tetap dibaca dari kiri ke kanan', () => {
    expect(looksOrdered(['2024', '2025', '2026'])).toBe(true);
    expect(looksOrdered(['Okt 2025', 'Nov 2025'])).toBe(true);
    expect(looksOrdered(['3 times', '4 times'])).toBe(false);
    expect(looksOrdered(['Under 1 year', '1 to 2 years'])).toBe(false);
    // Diurutkan menurut nilainya: bukan urutan waktu lagi.
    expect(looksOrdered(['2025', '2023', '2024'])).toBe(false);
    expect(inSequence([3, 2, 1])).toBe(true);
    expect(inSequence(['2023-02-01', '2023-01-01', '2023-03-01'])).toBe(false);
  });

  it('nama bulan disingkat bila semuanya bulan yang berurutan, juga melewati akhir tahun', () => {
    expect(shortMonths(['Januari', 'Februari', 'Maret'])).toEqual(['Jan', 'Feb', 'Mar']);
    expect(shortMonths(['November', 'December', 'January'])).toEqual(['Nov', 'Dec', 'Jan']);
    expect(shortMonths(['Maret', 'Januari', 'Februari', 'Desember', 'April'])).toBeNull();
    expect(shortMonths(['Januari', 'Lainnya'])).toBeNull();
    expect(looksOrdered(['Januari', 'Februari', 'Maret'])).toBe(true);
  });

  it('angka di sumbu selalu berbeda satu dengan yang lain', () => {
    const env = { locale: 'id', valueText: (f: ResolvedField, v: number) => formatNumber(v, 'id', f.format) } as unknown as ChartEnv;
    const field = { format: { kind: 'currency', currency: 'IDR' } } as unknown as ResolvedField;
    const ticks = [1_060_000, 1_080_000, 1_100_000];
    expect(new Set(ticks.map(tickText(env, field, ticks))).size).toBe(3);
    expect([1_000_000, 2_000_000].map(tickText(env, field, [1_000_000, 2_000_000]))[0]).toMatch(/^Rp\s1\sjt$/);
  });
});
