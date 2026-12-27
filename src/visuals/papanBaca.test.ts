import { describe, expect, it } from 'vitest';
import { isPublication } from '../app/publication';
import { parseReportText } from '../report/serialize';
import { LATEST_REPORT_VERSION } from '../report/migrate';
import type { FieldRef, VisualConfig } from '../report/types';
import { phoneHeight, phoneSpan } from '../ui/reader/phone';
import { colorRank, VisualQueryBuilder, TIMELINE_WELLS } from './query';
import { dayText, monthTicks, toDay, wellColumns } from './rowReader';

const col = (column: string): FieldRef => ({ kind: 'column', tableId: 'c', column });
const TABLE = {
  id: 'c',
  name: 'Kampanye',
  sqlName: 'tbl_c',
  rowCount: 0,
  source: { format: 'csv', fileName: 'c.csv' },
  columns: ['Nama', 'Mulai', 'Selesai', 'Bank', 'Tujuan'].map((name) => ({ name, sqlType: name === 'Mulai' || name === 'Selesai' ? 'DATE' : 'VARCHAR', dataType: name === 'Mulai' || name === 'Selesai' ? 'date' : 'text' })),
};
const timeline = (fields: VisualConfig['fields']): VisualConfig => ({ id: 'v', type: 'timeline', layout: { x: 0, y: 0, w: 24, h: 10 }, fields, options: {} });

describe('pembaca baris Linimasa dan Perubahan', () => {
  it('menghitung hari dari teks ISO, tanggal, dan epoch', () => {
    expect(toDay('1970-01-02')).toBe(1);
    expect(toDay('2026-12-25T10:00:00Z')).toBe(toDay('2026-12-25'));
    expect(toDay(new Date('1970-01-03T00:00:00Z'))).toBe(2);
    expect(toDay(86_400_000 * 20_000)).toBe(20_000);
    expect(toDay(null)).toBeNull();
    expect(toDay('besok')).toBeNull();
  });

  it('melebarkan langkah bulan bila ruangnya sempit dan menulis tahun di Januari', () => {
    const from = toDay('2025-11-10')!;
    const to = toDay('2026-12-31')!;
    const wide = monthTicks(from, to, 1200, 'en');
    const narrow = monthTicks(from, to, 300, 'en');
    expect(wide.map((x) => x.label)).toContain('Feb');
    expect(narrow.length).toBeLessThan(wide.length);
    expect(wide.find((x) => x.label === 'Jan')!.year).toBe('2026');
    for (const list of [wide, narrow]) for (const x of list) expect(x.day >= from && x.day <= to).toBe(true);
    expect(dayText(to, 'en')).toBe('Dec 31, 2026');
  });

  it('kolom hasil mengikuti urutan sumur walaupun sumur opsional kosong', () => {
    const builder = new VisualQueryBuilder({ tables: [TABLE], relationships: [], measures: [] } as never);
    const q = builder.build(timeline({ details: [col('Nama')], start: [col('Mulai')], end: [col('Selesai')], legend: [col('Tujuan')] }), [], undefined);
    expect(q.mainKeys.map((k) => k.name)).toEqual(['Nama', 'Mulai', 'Selesai', 'Tujuan']);
    expect(wellColumns(q, TIMELINE_WELLS)).toEqual({ details: [0], start: [1], end: [2], legend: [3] });
    expect(() => builder.build(timeline({ details: [col('Nama')], start: [col('Mulai')] }), [], undefined)).toThrow();
  });
});

describe('laporan terbitan', () => {
  it('hanya menerima berkas di situs yang sama', () => {
    expect(isPublication({ title: 'A', report: 'data/a.nusabi.json' })).toBe(true);
    expect(isPublication({ title: 'A', report: 'https://contoh.org/a.json' })).toBe(false);
    expect(isPublication({ title: 'A', report: '//contoh.org/a.json' })).toBe(false);
    expect(isPublication({ report: 'a.json' })).toBe(false);
    expect(isPublication(null)).toBe(false);
  });
});

describe('format v12', () => {
  const file = (visual: object, version = 12) =>
    JSON.stringify({
      format: 'nusabi-report', version, app: 'uji', savedAt: '', name: 'Uji', model: { tables: [], relationships: [], measures: [] },
      report: { pages: [{ id: 'p', name: 'P', visuals: [{ id: 'v', layout: { x: 0, y: 0, w: 4, h: 4 }, fields: {}, ...visual }] }], theme: { mode: 'light', paletteId: 'cetak' } },
    });

  it('memuat visual dan opsi baru, dan laporan v10 naik tanpa berubah', () => {
    const r = parseReportText(file({ type: 'text', options: { text: { heading: 'A', body: 'B' }, subtitle: 's', step: true, endLabels: true, today: '2026-12-25' } }));
    expect(r.report.pages[0]!.visuals[0]!.options.text).toEqual({ heading: 'A', body: 'B' });
    expect(parseReportText(file({ type: 'line', options: {} }, 10)).version).toBe(LATEST_REPORT_VERSION);
  });

  it('menolak isi yang salah tipe', () => {
    expect(() => parseReportText(file({ type: 'text', options: { text: { heading: 5 } } }))).toThrow();
    expect(() => parseReportText(file({ type: 'line', options: { step: 'ya' } }))).toThrow();
    expect(() => parseReportText(file({ type: 'linimasa', options: {} }))).toThrow();
  });
});

describe('warna dan tata letak', () => {
  it('warna mengikuti posisi nilai pada urutan lengkap, bukan urutan di visual', () => {
    const results = { 'order:1': { columns: [], rows: [['GXBank'], ['Ryt Bank'], ['AEON Bank']] } } as unknown as Parameters<typeof colorRank>[0];
    expect(colorRank(results, 1)('AEON Bank', 0)).toBe(2);
    expect(colorRank(results, 1)('Baru', 7)).toBe(7);
    expect(colorRank({}, 1)('AEON Bank', 0)).toBe(0);
  });

  it('kartu angka berbagi baris di ponsel', () => {
    const row = (n: number) => Array.from({ length: n }, () => ({ type: 'card' as const }));
    const spans = (n: number) => row(n).map((_, i) => phoneSpan(row(n), i));
    expect(spans(1)).toEqual([6]);
    expect(spans(2)).toEqual([3, 3]);
    expect(spans(3)).toEqual([2, 2, 2]);
    expect(spans(4)).toEqual([3, 3, 3, 3]);
    expect(spans(5)).toEqual([2, 2, 2, 3, 3]);
    expect(phoneHeight({ type: 'text', layout: { x: 0, y: 0, w: 1, h: 1 }, options: {} })).toBeUndefined();
  });

  it('tombol berbagi baris berdua dan setinggi jari, bukan setinggi tata letaknya', () => {
    const row = [...Array.from({ length: 5 }, () => ({ type: 'button' as const })), { type: 'card' as const }, { type: 'table' as const }];
    expect(row.map((_, i) => phoneSpan(row, i))).toEqual([3, 3, 3, 3, 6, 6, 6]);
    expect(phoneHeight({ type: 'button', layout: { x: 0, y: 0, w: 4, h: 14 }, options: {} })).toBeLessThan(60);
  });
});
