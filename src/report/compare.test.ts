import { describe, expect, it } from 'vitest';
import { translate } from '../i18n';
import { EMPTY_GOVERNANCE } from '../govern/types';
import { changesMarkdown, compareVersions, type VersionContent } from './compare';
import type { VisualConfig } from './types';

const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('id', k, p);
const visual = (id: string, more: Partial<VisualConfig> = {}): VisualConfig => ({ id, type: 'bar', title: 'Jualan', layout: { x: 0, y: 0, w: 6, h: 6 }, fields: { axis: [{ kind: 'column', tableId: 't', column: 'kota' }], values: [{ kind: 'measure', measureId: 'm' }] }, options: {}, ...more });
const base = (): VersionContent => ({
  model: {
    tables: [{ id: 't', name: 'Data', sqlName: 't', rowCount: 100, source: { format: 'csv', fileName: 'd.csv' }, columns: [{ name: 'kota', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'nilai', sqlType: 'INTEGER', dataType: 'integer' }] }],
    relationships: [],
    measures: [{ id: 'm', name: 'Total', tableId: 't', expression: 'SUM(Data[nilai])', format: { kind: 'auto' } }],
    govern: EMPTY_GOVERNANCE,
  },
  report: { pages: [{ id: 'p', name: 'Satu', visuals: [visual('a'), visual('b', { title: 'Kedua' })] }], filters: [] },
});
const compare = (change: (v: VersionContent) => void) => {
  const after = structuredClone(base());
  change(after);
  return compareVersions(base(), after, t, 'id-ID');
};

describe('membandingkan dua versi laporan', () => {
  it('versi yang sama tidak menghasilkan perubahan', () => {
    expect(compare(() => undefined)).toEqual([]);
  });

  it('rumus yang diubah ditampilkan sebelum dan sesudahnya', () => {
    expect(compare((v) => (v.model.measures[0]!.expression = 'SUM(Data[nilai]) * 2'))).toEqual([{ area: 'measure', kind: 'changed', name: 'Total', details: [{ what: 'Rumus', from: 'SUM(Data[nilai])', to: 'SUM(Data[nilai]) * 2' }] }]);
  });

  it('jenis, isi, dan letak visual disebut satu per satu beserta halamannya', () => {
    const [c] = compare((v) => {
      const x = v.report.pages[0]!.visuals[0]!;
      x.type = 'column';
      x.layout.x = 3;
      x.fields.axis = [{ kind: 'column', tableId: 't', column: 'nilai' }];
    });
    expect(c).toMatchObject({ area: 'visual', kind: 'changed', name: 'Jualan', page: 'Satu' });
    expect(c!.details).toEqual([
      { what: 'Jenis visual', from: t('vt.bar'), to: t('vt.column') },
      { what: 'Isi', from: 'Data[kota]', to: 'Data[nilai]' },
      { what: 'Letak atau ukuran' },
    ]);
  });

  it('halaman baru dicatat sekali, tanpa mengulang setiap visualnya', () => {
    expect(compare((v) => v.report.pages.push({ id: 'q', name: 'Dua', visuals: [visual('c'), visual('d')] }))).toEqual([{ area: 'page', kind: 'added', name: 'Dua', details: [] }]);
  });

  it('visual yang dihapus, kolom yang ditambah, dan jumlah baris yang berubah', () => {
    const list = compare((v) => {
      v.report.pages[0]!.visuals.pop();
      v.model.tables[0]!.columns.push({ name: 'bulan', sqlType: 'DATE', dataType: 'date' });
      v.model.tables[0]!.rowCount = 1200;
    });
    expect(list.map((c) => [c.area, c.kind, c.name])).toEqual([['table', 'changed', 'Data'], ['visual', 'removed', 'Kedua']]);
    expect(list[0]!.details).toEqual([{ what: 'Jumlah baris', from: '100', to: '1.200' }, { what: 'Kolom baru', to: 'bulan' }]);
  });

  it('yang id-nya berganti tetap dikenali dari namanya', () => {
    expect(
      compare((v) => {
        v.model.measures[0]!.id = 'lain';
        v.report.pages[0]!.visuals.forEach((x) => (x.fields.values = [{ kind: 'measure', measureId: 'lain' }]));
        v.report.pages[0]!.id = 'halaman-lain';
      }),
    ).toEqual([]);
  });

  it('catatan perubahan ditulis sebagai Markdown', () => {
    const md = changesMarkdown(compare((v) => (v.model.measures[0]!.name = 'Jumlah')), 'Catatan', t);
    expect(md).toContain('## Measure\n\n- ~ **Jumlah**\n  - Nama: Total → Jumlah');
  });
});
