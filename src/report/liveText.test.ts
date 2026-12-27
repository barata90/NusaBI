import { beforeAll, describe, expect, it } from 'vitest';
import { useModelStore } from '../model/store';
import type { Measure, ModelSnapshot } from '../model/types';
import { saveMeasure } from '../app/measures';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { VisualQueryBuilder } from '../visuals/query';
import { fillLive, liveMeasures, renameLive, withNames } from './liveText';
import { useReportStore } from './store';

const measure = (id: string, name: string, expression: string): Measure => ({ id, name, tableId: 't', expression, format: { kind: 'number', decimals: 0 } });
const measures = [measure('a', 'Orang keluar', 'SUM(Data[n])'), measure('b', 'Total', 'COUNTROWS(Data)')];
const model: ModelSnapshot = { tables: [{ id: 't', name: 'Data', sqlName: 't_live', rowCount: 0, source: { format: 'csv', fileName: 'd.csv' }, columns: [{ name: 'kota', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'n', sqlType: 'INTEGER', dataType: 'integer' }] }], relationships: [], measures };

describe('angka hidup di dalam teks', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
    db.run("CREATE TABLE t_live AS SELECT * FROM (VALUES ('A', 3), ('A', 4), ('B', 10)) x(kota, n)");
  });

  it('menemukan measure yang disebut, tanpa membedakan huruf besar, masing-masing sekali', () => {
    expect(liveMeasures(['{total} dan { Orang Keluar }', undefined, '{Total}'], measures).map((m) => m.id)).toEqual(['b', 'a']);
    expect(liveMeasures(['{Tidak ada}', 'tanpa kurung'], measures)).toEqual([]);
  });

  it('mengisi nilainya dan membiarkan nama yang tidak dikenal', () => {
    expect(fillLive('{Orang keluar} dari {Total}, {lainnya}', [{ name: 'Orang keluar', text: '7' }, { name: 'Total', text: '2' }])).toBe('7 dari 2, {lainnya}');
  });

  it('daftar grafik menyebut nama measure-nya, bukan tanda kurungnya', () => {
    expect(withNames('Upah, {Bulan yang tampil}')).toBe('Upah, [Bulan yang tampil]');
    expect(withNames('Tanpa angka')).toBe('Tanpa angka');
  });

  it('nilainya mengikuti filter', () => {
    const ask = (filters: Parameters<VisualQueryBuilder['numbers']>[1]) => db.run(new VisualQueryBuilder(model).numbers(['a', 'b'], filters).plan.sql).rows[0];
    expect(ask([])).toEqual([17, 3]);
    expect(ask([{ target: { tableId: 't', column: 'kota' }, predicate: { kind: 'in', values: ['A'] } }])).toEqual([7, 2]);
  });

  it('measure yang diganti nama ikut berubah di judul dan teks; visual lain tidak disentuh', () => {
    const v = { title: 'Ada {Total}', options: { subtitle: 'x', text: { heading: '{total}!', body: 'y' } } };
    expect(renameLive(v, 'Total', 'Jumlah')).toEqual({ title: 'Ada {Jumlah}', options: { subtitle: 'x', text: { heading: '{Jumlah}!', body: 'y' } } });
    expect(renameLive(v, 'Lain', 'Jumlah')).toBe(v);
  });

  it('menyimpan measure dengan nama baru mengubah laporan juga', () => {
    useModelStore.setState({ tables: model.tables, relationships: [], measures });
    useReportStore.setState({ pages: [{ id: 'p', name: 'P', visuals: [{ id: 'v', type: 'text', layout: { x: 0, y: 0, w: 1, h: 1 }, fields: {}, options: { text: { heading: '{Orang keluar} orang' } } }] }] });
    saveMeasure({ ...measures[0]!, name: 'Pegawai keluar' });
    expect(useReportStore.getState().pages[0]!.visuals[0]!.options.text!.heading).toBe('{Pegawai keluar} orang');
  });
});
