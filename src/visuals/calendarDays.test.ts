import { describe, expect, it } from 'vitest';
import { emptyDays, placeDay } from './calendarData';
import { axisNumber } from './format';

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

describe('kisi kalender', () => {
  it('menaruh hari di baris Senin sampai Minggu dan kolom minggunya', () => {
    expect(placeDay(day('2026-01-01'))).toMatchObject({ year: 2026, weekday: 3, week: 0 });
    expect(placeDay(day('2026-01-05'))).toMatchObject({ weekday: 0, week: 1 });
    expect(placeDay(day('2026-12-31'))).toMatchObject({ weekday: 3, week: 52 });
  });

  it('hari tanpa baris di antara hari pertama dan terakhir tetap punya kotak', () => {
    const seen = [{ day: day('2026-03-01') }, { day: day('2026-03-04') }] as Parameters<typeof emptyDays>[0];
    expect(emptyDays(seen, day('2026-03-01'), day('2026-03-04')).map((d) => d.date.toISOString().slice(0, 10))).toEqual(['2026-03-02', '2026-03-03']);
  });
});

describe('angka sumbu', () => {
  it('ribuan ditulis ringkas di seluruh sumbu: 9K di bawah 21K', () => {
    const k = axisNumber(0, 21_000, 'en-US');
    expect([0, 3000, 9000, 21_000].map(k)).toEqual(['0', '3K', '9K', '21K']);
    const m = axisNumber(0, 2_500_000, 'en-US');
    expect([500_000, 2_500_000].map(m)).toEqual(['500K', '2.5M']);
    expect(axisNumber(0, 40, 'en-US')(20)).toBe('20');
  });
});
