import { describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ChartEnv } from './chartEnv';
import { boardCells, flowLayout, pyramidBands, walkSteps } from './peopleData';
import type { ResolvedField, VisualQueries } from './query';

const field = (name: string): ResolvedField => ({ name, dataType: 'text' }) as ResolvedField;
const result = (rows: Scalar[][]): QueryResult => ({ columns: [], rows }) as unknown as QueryResult;
const env = { keyText: (_: ResolvedField, v: Scalar) => String(v) } as unknown as ChartEnv;
const q = (keys: number, measures: number) => ({ mainKeys: Array.from({ length: keys }, (_, i) => field(`K${i}`)), mainMeasures: Array.from({ length: measures }, (_, i) => field(`M${i}`)), fields: {} }) as unknown as VisualQueries;

describe('visual data karyawan', () => {
  it('neraca orang: setiap perubahan dimulai dari hasil langkah sebelumnya', () => {
    const order = result([['Aug'], ['Joined'], ['Left'], ['Sep']]);
    const kinds = result([['Headcount'], ['In'], ['Out']]);
    const { steps, low } = walkSteps(q(2, 1), { main: result([['Sep', 'Headcount', 1005], ['Left', 'Out', -15], ['Aug', 'Headcount', 1000], ['Joined', 'In', 20]]), 'order:0': order, 'order:1': kinds }, env);
    expect(steps.map((s) => [s.label, s.from, s.to])).toEqual([['Aug', 0, 1000], ['Joined', 1000, 1020], ['Left', 1020, 1005], ['Sep', 0, 1005]]);
    expect(low).toBeGreaterThan(900);
    expect(low).toBeLessThan(1000);
  });
  it('piramida: kelompok mengikuti kolom pengurut', () => {
    const bands = pyramidBands(q(1, 2), { main: result([['30-34', 5, 7], ['20-24', 1, 2]]), 'order:0': result([['20-24'], ['30-34']]) }, env);
    expect(bands.map((b) => [b.label, b.left, b.right])).toEqual([['20-24', 1, 2], ['30-34', 5, 7]]);
  });
  it('perpindahan: tinggi pita sebanding dan yang kecil disebut jumlahnya', () => {
    const { left, right, links, rest } = flowLayout(q(2, 1), { main: result([['A', 'X', 90], ['B', 'X', 30], ['C', 'Y', 2]]) }, env, 300, 2);
    expect(left.map((n) => [n.label, n.amount])).toEqual([['A', 90], ['B', 30]]);
    expect(right.map((n) => [n.label, n.amount])).toEqual([['X', 120]]);
    expect(links).toHaveLength(2);
    expect(rest).toEqual({ n: 1, amount: 2 });
    expect(right[0]!.y + right[0]!.h).toBeLessThanOrEqual(300.01);
  });
  it('perpindahan: tebal garis sebanding, dan hanya sebanyak nama yang muat', () => {
    const many = Array.from({ length: 20 }, (_, i): [string, string, number] => [`A${i}`, `B${i}`, 1000 / (i + 1)]);
    const { left, links, rest } = flowLayout(q(2, 1), { main: result(many) }, env, 320, 14);
    expect(left).toHaveLength(10);
    expect(rest.n).toBe(10);
    expect(links[0]!.h / links[1]!.h).toBeCloseTo(2, 5);
    expect(left.at(-1)!.y + left.at(-1)!.h).toBeLessThanOrEqual(320.01);
  });
  it('papan status: nomor status mengikuti urutan model', () => {
    const { rows, cols, cells } = boardCells(q(3, 1), { main: result([['Army', '2026-09', 'Hold', 12], ['Navy', '2026-09', 'Fine', 0]]), 'order:0': result([['Navy'], ['Army']]), 'order:1': result([['2026-09']]), 'order:2': result([['Fine'], ['Note'], ['Hold']]) }, env);
    expect(rows.map((r) => r.label)).toEqual(['Navy', 'Army']);
    expect(cols).toHaveLength(1);
    expect(cells.get('["Army","2026-09"]')!.state).toBe(2);
  });
});
