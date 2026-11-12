import { describe, expect, it } from 'vitest';
import type { TransformStep } from '../engine/transform/types';
import type { Page } from '../report/types';
import { MeasureCompiler } from '../engine/measure/compiler';
import { renamedColumns, renameInMeasures, renameInPages, renameInRelationships } from './columnRename';
import { PlanError, QueryPlanner } from './planner';
import { renameColumnInExpression } from './rename';
import type { ModelSnapshot } from './types';

const rename = (renames: Array<[string, string]>, enabled = true): TransformStep => ({ id: `s${renames[0]![0]}`, enabled, kind: 'renameColumns', renames: renames.map(([from, to]) => ({ from, to })) });

describe('kolom kunci diganti nama lewat transformasi (T19)', () => {
  it('peta ganti nama mengikuti rantai dan hanya untuk kolom yang hilang', () => {
    expect([...renamedColumns(['kode_produk', 'nama'], ['kode', 'nama'], [rename([['kode_produk', 'kode']])])]).toEqual([['kode_produk', 'kode']]);
    expect([...renamedColumns(['a', 'x'], ['c', 'x'], [rename([['a', 'b']]), rename([['b', 'c']])])]).toEqual([['a', 'c']]);
    // Langkah nonaktif dan kolom yang dihapus (tanpa jejak ganti nama) tidak dipetakan.
    expect(renamedColumns(['a'], ['b'], [rename([['a', 'b']], false)]).size).toBe(0);
    expect(renamedColumns(['a', 'b'], ['b'], [rename([['x', 'y']])]).size).toBe(0);
  });

  it('ekspresi: hanya Tabel[kolom] tabel itu yang diganti; measure, string, dan tabel lain tidak', () => {
    const expr = `SUM(Produk[kode_produk]) + COUNTROWS('Produk') + [kode_produk] + LEN("Produk[kode_produk]") + Lain[kode_produk] + 'Produk'[KODE_PRODUK]`;
    expect(renameColumnInExpression(expr, 'Produk', 'kode_produk', 'kode')).toBe(`SUM(Produk[kode]) + COUNTROWS('Produk') + [kode_produk] + LEN("Produk[kode_produk]") + Lain[kode_produk] + 'Produk'[kode]`);
  });

  it('relasi, measure, field visual, dan kartu filter ikut', () => {
    const map = new Map([['kode_produk', 'kode']]);
    const rels = renameInRelationships([{ id: 'r', fromTableId: 't', fromColumn: 'kode_produk', toTableId: 'p', toColumn: 'kode_produk', active: true }], 'p', map);
    expect(rels[0]).toMatchObject({ fromColumn: 'kode_produk', toColumn: 'kode' });
    const ms = renameInMeasures([{ id: 'm', name: 'M', tableId: 'p', expression: 'DISTINCTCOUNT(Produk[kode_produk])', format: { kind: 'auto' } }], 'Produk', map);
    expect(ms[0]!.expression).toBe('DISTINCTCOUNT(Produk[kode])');
    const pages = [
      {
        id: 'pg',
        name: 'H',
        filters: [{ id: 'f', field: { tableId: 'p', column: 'kode_produk' }, filter: { kind: 'basic', mode: 'include', values: ['P1'] } }],
        visuals: [{ id: 'v', type: 'table', layout: { x: 0, y: 0, w: 1, h: 1 }, options: {}, fields: { values: [{ kind: 'column', tableId: 'p', column: 'kode_produk' }, { kind: 'column', tableId: 't', column: 'kode_produk' }] } }],
      },
    ] as unknown as Page[];
    const out = renameInPages(pages, 'p', map);
    expect(out[0]!.visuals[0]!.fields.values).toEqual([
      { kind: 'column', tableId: 'p', column: 'kode' },
      { kind: 'column', tableId: 't', column: 'kode_produk' },
    ]);
    expect(out[0]!.filters![0]!.field.column).toBe('kode');
  });

  it('relasi yang kolomnya hilang memberi galat yang menyebut relasinya, bukan galat SQL', () => {
    const model: ModelSnapshot = {
      tables: [
        { id: 't', name: 'Transaksi', sqlName: 'x_t', rowCount: 1, source: { format: 'csv', fileName: 't.csv' }, columns: [{ name: 'kode_produk', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'nilai', sqlType: 'DOUBLE', dataType: 'decimal' }] },
        { id: 'p', name: 'Produk', sqlName: 'x_p', rowCount: 1, source: { format: 'csv', fileName: 'p.csv' }, columns: [{ name: 'kode', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'kategori', sqlType: 'VARCHAR', dataType: 'text' }] },
      ],
      relationships: [{ id: 'r', fromTableId: 't', fromColumn: 'kode_produk', toTableId: 'p', toColumn: 'kode_produk', active: true }],
      measures: [{ id: 'm', name: 'Total', tableId: 't', expression: 'SUM(Transaksi[nilai])', format: { kind: 'auto' } }],
    };
    const compiler = new MeasureCompiler(model);
    const planner = new QueryPlanner(compiler.graph);
    let error: unknown = null;
    try {
      planner.plan({ keys: [{ tableId: 'p', column: 'kategori' }], measures: [compiler.compile('[Total]')], filters: [] });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(PlanError);
    expect((error as PlanError).code).toBe('brokenRelationship');
    expect((error as PlanError).params).toEqual({ from: 'Transaksi[kode_produk]', to: 'Produk[kode_produk]', table: 'Produk', column: 'kode_produk' });
  });
});
