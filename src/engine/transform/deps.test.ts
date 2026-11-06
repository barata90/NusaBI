import { describe, expect, it } from 'vitest';
import type { TableMeta } from '../../model/types';
import { dependencyOrder, dependentsOf, tableDependencies, wouldCreateCycle } from './deps';
import type { TransformStep } from './types';

const table = (id: string, extra: Partial<TableMeta> = {}): TableMeta => ({
  id,
  name: id,
  sqlName: `tbl_${id}`,
  rowCount: 0,
  columns: [],
  source: { format: 'csv', fileName: `${id}.csv` },
  ...extra,
});
const merge = (tableId: string, enabled = true): TransformStep => ({
  id: `m_${tableId}`,
  enabled,
  kind: 'merge',
  tableId,
  joinKind: 'left',
  leftKeys: ['k'],
  rightKeys: ['k'],
});

describe('dependensi antartabel', () => {
  // ringkasan ← (turunan dari) jual; jual merge produk; laporan append ringkasan
  const tables = [
    table('laporan', { steps: [{ id: 'a', enabled: true, kind: 'append', tableIds: ['ringkasan'] }] }),
    table('ringkasan', { source: { format: 'derived', fileName: '', baseTableId: 'jual' } }),
    table('jual', { steps: [merge('produk'), merge('toko', false)] }),
    table('produk'),
    table('toko'),
  ];

  it('mengumpulkan tabel dasar dan rujukan langkah aktif saja', () => {
    expect(tableDependencies(tables[2]!)).toEqual(['produk']);
    expect(tableDependencies(tables[1]!)).toEqual(['jual']);
  });

  it('urutan materialisasi menaruh dependensi lebih dulu', () => {
    const { order, cyclic } = dependencyOrder(tables);
    expect(cyclic).toEqual([]);
    expect(order.indexOf('produk')).toBeLessThan(order.indexOf('jual'));
    expect(order.indexOf('jual')).toBeLessThan(order.indexOf('ringkasan'));
    expect(order.indexOf('ringkasan')).toBeLessThan(order.indexOf('laporan'));
  });

  it('tabel yang terdampak perubahan, dalam urutan materialisasi', () => {
    expect(dependentsOf('produk', tables)).toEqual(['jual', 'ringkasan', 'laporan']);
    expect(dependentsOf('toko', tables)).toEqual([]);
  });

  it('siklus terdeteksi dan tabel di dalamnya dikeluarkan dari urutan', () => {
    const cyc = [table('a', { steps: [merge('b')] }), table('b', { steps: [merge('a')] }), table('c')];
    const { order, cyclic } = dependencyOrder(cyc);
    expect(cyclic.sort()).toEqual(['a', 'b']);
    expect(order).toEqual(['c']);
    expect(wouldCreateCycle('produk', 'jual', tables)).toBe(true);
    expect(wouldCreateCycle('produk', 'toko', tables)).toBe(false);
  });
});
