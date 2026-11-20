import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { quoteIdent } from '../engine/sql';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import type { VisualConfig } from '../report/types';
import { keyComparator, VisualQueryBuilder } from '../visuals/query';
import type { FieldTarget, Scalar } from './filters';
import { ORDINAL_COLUMN, QueryPlanner, type SortSpec } from './planner';
import { compareScalar, orderComparator, readSortByCheck, sortByCheckSql, sortColumnFor } from './sortBy';
import type { ModelSnapshot, TableMeta } from './types';

/**
 * *Sort by column*: nama bulan diurutkan menurut nomor bulan. Data (angka manual):
 * Bulan: 1 Januari K1, 2 Februari K1, 3 Maret K1, 4 April K2.
 * Jual:  bulan 1 → 10, bulan 2 → 20 + 5, bulan 3 → 30, bulan 4 → 40, bulan 99 (yatim) → 9.
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  db.run(`CREATE TABLE sb_bulan (bulan INTEGER, nama VARCHAR, kuartal VARCHAR)`);
  db.run(`INSERT INTO sb_bulan VALUES (1, 'Januari', 'K1'), (2, 'Februari', 'K1'), (3, 'Maret', 'K1'), (4, 'April', 'K2')`);
  db.run(`CREATE TABLE sb_jual (bulan INTEGER, nilai DOUBLE)`);
  db.run(`INSERT INTO sb_jual VALUES (1, 10), (2, 20), (2, 5), (3, 30), (4, 40), (99, 9)`);
  db.run(`CREATE TABLE sb_ganda (nama VARCHAR, urut INTEGER)`);
  db.run(`INSERT INTO sb_ganda VALUES ('A', 1), ('A', 2), ('B', 3), ('C', NULL), ('C', 4), ('D', NULL), ('D', NULL)`);
});

const col = (name: string, sqlType: string, dataType: TableMeta['columns'][number]['dataType']) => ({ name, sqlType, dataType });

function model(sortBy?: Record<string, string>): ModelSnapshot {
  return {
    tables: [
      {
        id: 'bln',
        name: 'Bulan',
        sqlName: 'sb_bulan',
        rowCount: 4,
        source: { format: 'csv', fileName: 'bulan.csv' },
        columns: [col('bulan', 'INTEGER', 'integer'), col('nama', 'VARCHAR', 'text'), col('kuartal', 'VARCHAR', 'text')],
        ...(sortBy ? { sortBy } : {}),
      },
      {
        id: 'jual',
        name: 'Jual',
        sqlName: 'sb_jual',
        rowCount: 6,
        source: { format: 'csv', fileName: 'jual.csv' },
        columns: [col('bulan', 'INTEGER', 'integer'), col('nilai', 'DOUBLE', 'decimal')],
      },
    ],
    relationships: [{ id: 'r', fromTableId: 'jual', fromColumn: 'bulan', toTableId: 'bln', toColumn: 'bulan', active: true }],
    measures: [{ id: 'm', name: 'Nilai', tableId: 'jual', expression: 'SUM(Jual[nilai])', format: { kind: 'auto' } }],
  };
}

const NAMA: FieldTarget = { tableId: 'bln', column: 'nama' };
const KUARTAL: FieldTarget = { tableId: 'bln', column: 'kuartal' };

function run(m: ModelSnapshot, keys: FieldTarget[], measures: string[], sort?: SortSpec[]): Scalar[][] {
  const compiler = new MeasureCompiler(m);
  const plan = new QueryPlanner(compiler.graph).plan({ keys, measures: measures.map((x) => compiler.compile(x)), filters: [], ...(sort ? { sort } : {}) });
  return db.run(plan.sql).rows;
}

describe('sort by column: planner', () => {
  const sorted = model({ nama: 'bulan' });

  it('tanpa kolom pengurut: urutan abjad', () => {
    expect(run(model(), [NAMA], ['[Nilai]']).map((r) => r[0])).toEqual(['April', 'Februari', 'Januari', 'Maret', null]);
  });

  it('nama bulan menurut nomor bulan, naik dan turun; BLANK (kunci yatim) tetap di akhir', () => {
    const asc = run(sorted, [NAMA], ['[Nilai]'], [{ kind: 'key', index: 0, dir: 'asc' }]);
    expect(asc).toEqual([
      ['Januari', 10],
      ['Februari', 25],
      ['Maret', 30],
      ['April', 40],
      [null, 9],
    ]);
    const desc = run(sorted, [NAMA], ['[Nilai]'], [{ kind: 'key', index: 0, dir: 'desc' }]);
    expect(desc.map((r) => r[0])).toEqual(['April', 'Maret', 'Februari', 'Januari', null]);
  });

  it('urutan bawaan (pemutus seri) dan urutan menurut nilai tidak menambah baris atau kolom', () => {
    expect(run(sorted, [NAMA], ['[Nilai]']).map((r) => r[0])).toEqual(['Januari', 'Februari', 'Maret', 'April', null]);
    const byValue = run(sorted, [NAMA], ['[Nilai]'], [{ kind: 'measure', index: 0, dir: 'asc' }]);
    expect(byValue).toEqual([
      [null, 9],
      ['Januari', 10],
      ['Februari', 25],
      ['Maret', 30],
      ['April', 40],
    ]);
  });

  it('kunci kedua: urutan nama di dalam kuartal', () => {
    const rows = run(sorted, [KUARTAL, NAMA], ['[Nilai]']);
    expect(rows.map((r) => `${r[0]}/${r[1]}`)).toEqual(['K1/Januari', 'K1/Februari', 'K1/Maret', 'K2/April', 'null/null']);
  });

  it('kolom ordinal mengikuti ORDER BY akhir (sort by column, arah, nilai) dan dihitung sebelum LIMIT', () => {
    const ordinal = (sort: SortSpec[], limit?: number) => {
      const compiler = new MeasureCompiler(sorted);
      const plan = new QueryPlanner(compiler.graph).plan({ keys: [NAMA], measures: [compiler.compile('[Nilai]')], filters: [], sort, ordinal: true, ...(limit ? { limit } : {}) });
      expect(plan.ordinalColumn).toBe(ORDINAL_COLUMN);
      // Dibungkus sebagai subquery dan diurutkan menurut ordinal: urutan sama dengan hasil asli.
      const ord = quoteIdent(ORDINAL_COLUMN);
      const wrapped = db.run(`SELECT ${ord}, * EXCLUDE (${ord}) FROM (${plan.sql}) AS s ORDER BY 1 DESC`).rows.reverse();
      const direct = db.run(plan.sql).rows;
      expect(wrapped.map((r) => r.slice(1))).toEqual(direct.map((r) => r.slice(0, 2)));
      return wrapped.map((r) => [r[0], r[1]]);
    };
    expect(ordinal([{ kind: 'key', index: 0, dir: 'asc' }])).toEqual([
      [1, 'Januari'],
      [2, 'Februari'],
      [3, 'Maret'],
      [4, 'April'],
      [5, null],
    ]);
    expect(ordinal([{ kind: 'key', index: 0, dir: 'desc' }]).map((r) => r[1])).toEqual(['April', 'Maret', 'Februari', 'Januari', null]);
    expect(ordinal([{ kind: 'measure', index: 0, dir: 'desc' }]).map((r) => r[1])).toEqual(['April', 'Maret', 'Februari', 'Januari', null]);
    expect(ordinal([{ kind: 'key', index: 0, dir: 'asc' }], 2)).toEqual([
      [1, 'Januari'],
      [2, 'Februari'],
    ]);
  });

  it('query tanpa measure (daftar slicer) ikut terurut', () => {
    expect(run(sorted, [NAMA], [], [{ kind: 'key', index: 0, dir: 'asc' }]).map((r) => r[0])).toEqual(['Januari', 'Februari', 'Maret', 'April']);
  });

  it('kolom pengurut yang tidak ada diabaikan (urutan abjad)', () => {
    const broken = model({ nama: 'tidak_ada' });
    expect(sortColumnFor(broken.tables[0], 'nama')).toBeNull();
    expect(run(broken, [NAMA], ['[Nilai]']).map((r) => r[0])).toEqual(['April', 'Februari', 'Januari', 'Maret', null]);
    expect(sortColumnFor(model({ nama: 'nama' }).tables[0], 'nama')).toBeNull();
  });
});

describe('sort by column: syarat satu nilai pengurut per nilai', () => {
  it('nilai dengan lebih dari satu nilai pengurut (BLANK dihitung) dilaporkan beserta contoh', () => {
    const { violations, samples } = readSortByCheck(db.run(sortByCheckSql('sb_ganda', 'nama', 'urut')).rows);
    // A: 1 dan 2; C: NULL dan 4. B satu nilai; D hanya NULL (satu nilai).
    expect(violations).toBe(2);
    expect(samples).toEqual(['A', 'C']);
  });

  it('data yang memenuhi syarat', () => {
    expect(readSortByCheck(db.run(sortByCheckSql('sb_bulan', 'nama', 'bulan')).rows)).toEqual({ violations: 0, samples: [] });
    // Satu kuartal memiliki banyak bulan: kuartal tidak dapat diurutkan menurut bulan.
    expect(readSortByCheck(db.run(sortByCheckSql('sb_bulan', 'kuartal', 'bulan')).rows)).toEqual({ violations: 1, samples: ['K1'] });
  });
});

describe('sort by column: urutan di klien', () => {
  it('pembanding dari daftar terurut; nilai lain sesudahnya', () => {
    const cmp = orderComparator(['Januari', 'Februari', 'Maret']);
    expect(['Maret', 'Zeta', 'Januari', null, 'Februari'].sort(cmp)).toEqual(['Januari', 'Februari', 'Maret', 'Zeta', null]);
    expect([3, null, 1].sort(compareScalar)).toEqual([1, 3, null]);
  });

  it('legenda grafik kolom memakai query urutan kunci', () => {
    const m = model({ nama: 'bulan' });
    const visual: VisualConfig = {
      id: 'v',
      type: 'column',
      layout: { x: 0, y: 0, w: 4, h: 4 },
      fields: {
        axis: [{ kind: 'column', tableId: 'bln', column: 'kuartal' }],
        legend: [{ kind: 'column', tableId: 'bln', column: 'nama' }],
        values: [{ kind: 'measure', measureId: 'm' }],
      },
      options: { sort: 'axisAsc' },
    };
    const q = new VisualQueryBuilder(m).build(visual, [], undefined);
    expect(Object.keys(q.plans)).toContain('order:1');
    const results = Object.fromEntries(Object.entries(q.plans).map(([k, p]) => [k, db.run(p.sql)]));
    const legend = [...new Set(results.main!.rows.map((r) => r[1] ?? null))].sort(keyComparator(results, 1));
    expect(legend).toEqual(['Januari', 'Februari', 'Maret', 'April', null]);
    // Tanpa kolom pengurut tidak ada query tambahan.
    expect(Object.keys(new VisualQueryBuilder(model()).build(visual, [], undefined).plans)).not.toContain('order:1');
  });
});
