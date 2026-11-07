import { describe, expect, it } from 'vitest';
import type { CfDataBar, CfGradient, CfRule, ConditionalFormat, FieldRef } from '../report/types';
import {
  bindFormats,
  computeDomain,
  dataBarGeometry,
  describeRule,
  firstMatchingRule,
  gradientColor,
  gradientPosition,
  groupDomains,
  iconSetRules,
  ruleMatches,
  styleCell,
  thresholdNumber,
  type CfLayout,
} from './conditionalFormat';
import type { ResolvedField } from './query';
import { CF_COLOR_NAMES, CF_COLORS, CF_NEUTRAL, colorAlong, contrastRatio, mixColors, readableInk } from './theme';

const rule = (r: Partial<CfRule> & Pick<CfRule, 'op'>): CfRule => ({ color: 'blue', icon: 'circle', ...r });

describe('aturan: batas inklusif dan eksklusif', () => {
  it('lebih besar dari tidak memuat batas, lebih besar atau sama dengan memuatnya', () => {
    expect(ruleMatches(rule({ op: 'gt', value: 100 }), 100, 'number', null)).toBe(false);
    expect(ruleMatches(rule({ op: 'gt', value: 100 }), 100.0001, 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'gte', value: 100 }), 100, 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'lt', value: 100 }), 100, 'number', null)).toBe(false);
    expect(ruleMatches(rule({ op: 'lte', value: 100 }), 100, 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'lt', value: 0 }), -0.5, 'number', null)).toBe(true);
  });

  it('antara: bawaan inklusif di kedua sisi, dapat dibuat eksklusif per sisi', () => {
    const r = rule({ op: 'between', value: 10, value2: 20 });
    expect([9.99, 10, 15, 20, 20.01].map((v) => ruleMatches(r, v, 'number', null))).toEqual([false, true, true, true, false]);
    const half = rule({ op: 'between', value: 10, value2: 20, lowerInclusive: true, upperInclusive: false });
    expect([10, 19.99, 20].map((v) => ruleMatches(half, v, 'number', null))).toEqual([true, true, false]);
    const open = rule({ op: 'between', value: 10, value2: 20, lowerInclusive: false, upperInclusive: false });
    expect([10, 10.5, 20].map((v) => ruleMatches(open, v, 'number', null))).toEqual([false, true, false]);
    // Batas tertukar diurutkan ulang.
    expect(ruleMatches(rule({ op: 'between', value: 20, value2: 10 }), 15, 'number', null)).toBe(true);
  });

  it('sama dengan / tidak sama dengan untuk angka dan teks (tidak peka huruf besar/kecil)', () => {
    expect(ruleMatches(rule({ op: 'eq', value: 5 }), 5, 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'eq', value: '5' }), 5, 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'eq', value: 5 }), 5.0001, 'number', null)).toBe(false);
    expect(ruleMatches(rule({ op: 'eq', value: 'jawa' }), 'Jawa', 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'neq', value: 'jawa' }), 'Sumatra', 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'neq', value: 'jawa' }), 'JAWA', 'number', null)).toBe(false);
  });

  it('teks berisi / tidak berisi; teks pembanding kosong tidak pernah cocok', () => {
    expect(ruleMatches(rule({ op: 'contains', value: 'nusa' }), 'Ponsel Nusa A5', 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'contains', value: 'X9' }), 'Ponsel Nusa A5', 'number', null)).toBe(false);
    expect(ruleMatches(rule({ op: 'notContains', value: 'x9' }), 'Ponsel Nusa A5', 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'contains', value: '' }), 'apa saja', 'number', null)).toBe(false);
    expect(ruleMatches(rule({ op: 'contains', value: '12' }), 1234, 'number', null)).toBe(true);
  });

  it('BLANK hanya cocok dengan kondisi kosong; nol dan teks kosong dibedakan', () => {
    const ops: CfRule['op'][] = ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'between', 'contains', 'notContains'];
    for (const op of ops) expect(ruleMatches(rule({ op, value: 0, value2: 10 }), null, 'number', null), op).toBe(false);
    expect(ruleMatches(rule({ op: 'blank' }), null, 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'blank' }), '', 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'blank' }), 0, 'number', null)).toBe(false);
    expect(ruleMatches(rule({ op: 'notBlank' }), 0, 'number', null)).toBe(true);
    expect(ruleMatches(rule({ op: 'notBlank' }), null, 'number', null)).toBe(false);
    expect(ruleMatches(rule({ op: 'eq', value: 0 }), 0, 'number', null)).toBe(true);
  });

  it('ambang persen dihitung dari rentang min..maks kelompok sel', () => {
    const domain = { min: 20, max: 120 };
    expect(thresholdNumber(50, 'percent', domain)).toBe(70);
    expect(thresholdNumber(0, 'percent', domain)).toBe(20);
    expect(thresholdNumber(100, 'percent', domain)).toBe(120);
    expect(thresholdNumber(50, 'percent', null)).toBeNull();
    expect(ruleMatches(rule({ op: 'gte', value: 50 }), 70, 'percent', domain)).toBe(true);
    expect(ruleMatches(rule({ op: 'gte', value: 50 }), 69.9, 'percent', domain)).toBe(false);
  });

  it('aturan pertama yang cocok dipakai; ikon bawaan membagi rentang menjadi tiga', () => {
    const rules = iconSetRules('arrows');
    const domain = computeDomain([0, 50, 100]);
    // Ambang 67% dan 33% dari 0..100 → 67 dan 33.
    expect([100, 67, 66.9, 33, 32.9, 0, null].map((v) => firstMatchingRule(rules, v, 'percent', domain))).toEqual([0, 0, 1, 1, 2, 2, -1]);
  });
});

describe('rentang otomatis', () => {
  it('BLANK dan teks dilewati; BLANK sebagai nol bila diminta', () => {
    expect(computeDomain([3, null, -2, 'x', 7])).toEqual({ min: -2, max: 7 });
    expect(computeDomain([3, null, 7], true)).toEqual({ min: 0, max: 7 });
    expect(computeDomain([null, null])).toBeNull();
  });
});

describe('skala gradasi', () => {
  const two: CfGradient = { min: { kind: 'auto' }, max: { kind: 'auto' }, colors: ['neutral', 'blue'], blank: 'none' };

  it('posisi linear antara min dan maks otomatis', () => {
    const d = { min: 10, max: 30 };
    expect(gradientPosition(two, 10, d)).toBe(0);
    expect(gradientPosition(two, 15, d)).toBe(0.25);
    expect(gradientPosition(two, 30, d)).toBe(1);
  });

  it('min/maks manual: nilai di luar rentang memakai warna ujung', () => {
    const g: CfGradient = { ...two, min: { kind: 'number', value: 0 }, max: { kind: 'number', value: 200 } };
    expect(gradientPosition(g, 50, { min: 40, max: 60 })).toBe(0.25);
    expect(gradientPosition(g, -10, null)).toBe(0);
    expect(gradientPosition(g, 500, null)).toBe(1);
  });

  it('tiga warna: titik tengah otomatis (min+maks)/2 atau manual', () => {
    const g: CfGradient = { ...two, colors: ['orange', 'neutral', 'blue'] };
    const d = { min: -100, max: 300 };
    expect(gradientPosition(g, -100, d)).toBe(0);
    expect(gradientPosition(g, 100, d)).toBe(0.5); // tengah otomatis = 100
    expect(gradientPosition(g, 0, d)).toBe(0.25);
    expect(gradientPosition(g, 200, d)).toBe(0.75);
    const manualMid = { ...g, mid: { kind: 'number' as const, value: 0 } };
    expect(gradientPosition(manualMid, 0, d)).toBe(0.5);
    expect(gradientPosition(manualMid, -50, d)).toBe(0.25);
    expect(gradientPosition(manualMid, 150, d)).toBe(0.75);
  });

  it('BLANK tidak diformat, atau sebagai nol; rentang satu nilai memberi posisi tengah', () => {
    expect(gradientPosition(two, null, { min: 0, max: 10 })).toBeNull();
    expect(gradientPosition({ ...two, blank: 'zero' }, null, { min: 0, max: 10 })).toBe(0);
    expect(gradientPosition(two, 5, { min: 5, max: 5 })).toBe(0.5);
    expect(gradientPosition(two, 5, null)).toBeNull();
  });

  it('warna ujung sama dengan titik warna palet, tengah diinterpolasi', () => {
    const d = { min: 0, max: 10 };
    expect(gradientColor(two, 0, d, 'light')).toBe(CF_NEUTRAL.light.scale);
    expect(gradientColor(two, 10, d, 'light')).toBe(CF_COLORS.light.blue.scale);
    expect(gradientColor(two, 10, d, 'dark')).toBe(CF_COLORS.dark.blue.scale);
    expect(gradientColor(two, 5, d, 'light')).toBe(mixColors(CF_NEUTRAL.light.scale, CF_COLORS.light.blue.scale, 0.5));
    expect(mixColors('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixColors('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(colorAlong(['#ff0000', '#00ff00', '#0000ff'], 0.5)).toBe('#00ff00');
  });
});

describe('data bar', () => {
  const bar: CfDataBar = { min: { kind: 'auto' }, max: { kind: 'auto' }, positive: 'blue', negative: 'orange' };

  it('semua positif: batang dari nol, panjang sebanding nilai', () => {
    const d = { min: 20, max: 80 };
    expect(dataBarGeometry(bar, 80, d)).toEqual({ start: 0, end: 100, axis: 0, negative: false });
    expect(dataBarGeometry(bar, 20, d)).toEqual({ start: 0, end: 25, axis: 0, negative: false });
  });

  it('nilai negatif tumbuh ke kiri dari sumbu nol', () => {
    const d = { min: -25, max: 75 };
    expect(dataBarGeometry(bar, -25, d)).toEqual({ start: 0, end: 25, axis: 25, negative: true });
    expect(dataBarGeometry(bar, 75, d)).toEqual({ start: 25, end: 100, axis: 25, negative: false });
    expect(dataBarGeometry(bar, 0, d)).toEqual({ start: 25, end: 25, axis: 25, negative: false });
  });

  it('batas manual dan BLANK', () => {
    const manual: CfDataBar = { ...bar, min: { kind: 'number', value: 50 }, max: { kind: 'number', value: 150 } };
    expect(dataBarGeometry(manual, 100, null)).toEqual({ start: 0, end: 50, axis: 0, negative: false });
    expect(dataBarGeometry(manual, 400, null)?.end).toBe(100);
    expect(dataBarGeometry(bar, null, { min: 0, max: 1 })).toBeNull();
    expect(dataBarGeometry(bar, 0, { min: 0, max: 0 })).toEqual({ start: 0, end: 0, axis: 0, negative: false });
  });
});

const field = (ref: FieldRef, role: 'key' | 'measure', dataType: ResolvedField['dataType'] = 'decimal'): ResolvedField => ({ ref, name: 'x', role, dataType });
const mSales: FieldRef = { kind: 'measure', measureId: 'm_sales' };
const mTarget: FieldRef = { kind: 'measure', measureId: 'm_target' };
const kKota: FieldRef = { kind: 'column', tableId: 'toko', column: 'kota' };

describe('pengikatan format ke kolom dan gaya sel', () => {
  const layout: CfLayout = {
    keys: [field(kKota, 'key', 'text')],
    measures: [field(mSales, 'measure')],
    basis: [field(mTarget, 'measure')],
  };

  it('target dan dasar dicari berdasarkan field; yang hilang dilaporkan, tidak diterapkan', () => {
    const formats: ConditionalFormat[] = [
      { id: 'a', target: mSales, kind: 'dataBar', bar: { min: { kind: 'auto' }, max: { kind: 'auto' }, positive: 'blue', negative: 'orange' } },
      { id: 'b', target: mSales, basis: mTarget, kind: 'rules', rules: [rule({ op: 'gt', value: 0 })] },
      { id: 'c', target: { kind: 'measure', measureId: 'hilang' }, kind: 'rules', rules: [] },
      { id: 'd', target: mSales, basis: { kind: 'measure', measureId: 'hilang' }, kind: 'rules', rules: [] },
      { id: 'e', target: kKota, kind: 'gradient', gradient: { min: { kind: 'auto' }, max: { kind: 'auto' }, colors: ['neutral', 'blue'], blank: 'none' } },
      { id: 'f', target: kKota, kind: 'rules', enabled: false, rules: [] },
    ];
    const { bindings, issues } = bindFormats(formats, layout);
    expect(bindings.map((b) => [b.format.id, b.target, b.basis])).toEqual([
      ['a', 1, 1],
      ['b', 1, 2],
    ]);
    expect(issues.map((i) => [i.format.id, i.code])).toEqual([
      ['c', 'targetMissing'],
      ['d', 'basisMissing'],
      ['e', 'notNumeric'],
    ]);
  });

  it('gaya sel: latar aturan, ikon, data bar, dan cakupan total', () => {
    const formats: ConditionalFormat[] = [
      { id: 'r', target: mSales, kind: 'rules', apply: 'background', rules: [rule({ op: 'lt', value: 10, color: 'orange', icon: 'diamond' })] },
      { id: 'i', target: mSales, basis: mTarget, kind: 'icons', thresholds: 'number', rules: [rule({ op: 'gte', value: 25, icon: 'up' }), rule({ op: 'notBlank', icon: 'down', color: 'orange' })] },
      { id: 'b', target: mSales, kind: 'dataBar', scope: { values: true, subtotals: false, totals: true }, bar: { min: { kind: 'auto' }, max: { kind: 'auto' }, positive: 'blue', negative: 'orange' } },
    ];
    const { bindings } = bindFormats(formats, layout);
    const rows = [
      ['Jakarta', 25, 30],
      ['Medan', 5, 10],
      ['Palu', null, null],
    ];
    const domains = groupDomains(bindings, rows);
    expect(domains.get('b')).toEqual({ min: 5, max: 25 });
    const jkt = styleCell(bindings, rows[0]!, 'value', (b) => domains.get(b.format.id) ?? null, 'light')!;
    expect(jkt.background).toBeUndefined();
    expect(jkt.marks.map((m) => m.icon)).toEqual(['up']);
    expect(jkt.bar).toMatchObject({ start: 0, end: 100, negative: false, color: CF_COLORS.light.blue.bar });
    const mdn = styleCell(bindings, rows[1]!, 'value', (b) => domains.get(b.format.id) ?? null, 'light')!;
    expect(mdn.background).toBe(CF_COLORS.light.orange.soft);
    expect(mdn.marks.map((m) => [m.formatId, m.icon])).toEqual([
      ['r', 'diamond'],
      ['i', 'down'],
    ]);
    expect(mdn.bar?.end).toBe(20);
    expect(styleCell(bindings, rows[2]!, 'value', () => null, 'light')).toBeNull();
    // Baris total: hanya data bar yang cakupannya memuat total.
    const total = styleCell(bindings, ['', 30, 40], 'total', () => ({ min: 30, max: 30 }), 'light')!;
    expect(total.marks).toEqual([]);
    expect(total.bar?.end).toBe(100);
  });

  it('teks pendamping aturan dibentuk dari kondisi bila label kosong', () => {
    const t = ((k: string) => ({ 'cf.and': 'dan', 'cf.op.blank': 'kosong', 'cf.op.contains': 'berisi' })[k] ?? k) as never;
    const num = (n: number) => String(n);
    expect(describeRule(rule({ op: 'gte', value: 100 }), 'number', t, num)).toBe('≥ 100');
    expect(describeRule(rule({ op: 'gte', value: 50 }), 'percent', t, num)).toBe('≥ 50%');
    expect(describeRule(rule({ op: 'between', value: 1, value2: 2, upperInclusive: false }), 'number', t, num)).toBe('≥ 1 dan < 2');
    expect(describeRule(rule({ op: 'blank' }), 'number', t, num)).toBe('kosong');
    expect(describeRule(rule({ op: 'contains', value: 'Nusa' }), 'number', t, num)).toBe('berisi "Nusa"');
    expect(describeRule(rule({ op: 'lt', value: 0, label: 'Rugi' }), 'number', t, num)).toBe('Rugi');
  });
});

describe('palet format kondisional ramah buta warna dan terbaca', () => {
  it('teks/ikon, latar aturan, dan data bar memenuhi kontras WCAG di tema terang dan gelap', () => {
    const text = { light: '#141413', dark: '#f0efec' };
    const surface = { light: '#ffffff', dark: '#1c1d21' };
    for (const mode of ['light', 'dark'] as const) {
      for (const c of CF_COLOR_NAMES) {
        const shades = CF_COLORS[mode][c];
        expect(contrastRatio(shades.ink, surface[mode]), `${mode} ${c} ink`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(text[mode], shades.soft), `${mode} ${c} soft`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(text[mode], shades.bar), `${mode} ${c} bar`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(CF_NEUTRAL[mode].ink, surface[mode])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('teks di atas setiap titik skala gradasi tetap ≥ 4,5:1', () => {
    for (const mode of ['light', 'dark'] as const) {
      for (const c of CF_COLOR_NAMES) {
        for (let i = 0; i <= 20; i++) {
          const bg = mixColors(CF_NEUTRAL[mode].scale, CF_COLORS[mode][c].scale, i / 20);
          expect(contrastRatio(readableInk(bg), bg), `${mode} ${c} ${i}`).toBeGreaterThanOrEqual(4.5);
          const fg = mixColors(CF_NEUTRAL[mode].ink, CF_COLORS[mode][c].ink, i / 20);
          expect(contrastRatio(fg, mode === 'light' ? '#ffffff' : '#1c1d21'), `${mode} ${c} font ${i}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
