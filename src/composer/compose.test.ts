import { describe, expect, it } from 'vitest';
import { charts, faults, make, types } from '../test/composeCheck';
import { MORE_PROMPTS } from '../test/prompts';
import { STARTERS } from './starters';
import type { Lang } from './words';

/**
 * Mesin perancang atas data toko, dengan prompt contoh di Beranda dan prompt tambahan (src/test/prompts.ts), dalam dua bahasa.
 * Setiap dashboard harus sah sebagai berkas laporan, tertata tanpa tumpang tindih, dan setiap grafiknya berisi data.
 */
describe.each(['en', 'id'] as Lang[])('dashboard dari prompt: retail (%s)', (lang) => {
  it.each([...STARTERS.find((s) => s.id === 'retail')!.prompts.map((p) => p[lang]), ...MORE_PROMPTS.retail![lang]])('%s', async (prompt) => {
    expect(await faults('retail', lang, prompt)).toEqual([]);
  });
});

describe('isi yang diminta memang ada', () => {
  it('ringkasan untuk direksi: KPI dengan pembanding, tren, sepuluh teratas, relasi, dan tabel tanggal', async () => {
    const { made, model, done } = await make('retail', 'en', STARTERS[0]!.prompts[0]!.en);
    expect(types(made).filter((t) => t === 'kpi')).toHaveLength(3);
    expect(types(made)).toEqual(expect.arrayContaining(['line', 'bar']));
    const top = charts(made).find((v) => v.type === 'bar')!;
    expect(top.filters?.[0]?.filter).toMatchObject({ kind: 'topN', n: 10 });
    expect(model.tables.some((t) => t.dateTable)).toBe(true);
    expect(made.relationships.length).toBeGreaterThanOrEqual(5);
    expect(made.measures.map((m) => m.name)).toEqual(expect.arrayContaining(['Sales', 'Profit margin', 'Orders', 'Sales, year before']));
    done();
  });

  it('"Just one bar chart" menghasilkan satu grafik batang berisi lima toko', async () => {
    const { made, done } = await make('retail', 'en', 'Just one bar chart: top 5 stores by profit margin');
    expect(types(made)).toEqual(['bar']);
    expect(charts(made)[0]!.filters?.[0]?.filter).toMatchObject({ kind: 'topN', direction: 'top', n: 5 });
    done();
  });

  it('warna, mode gelap, dan halaman mengikuti permintaannya', async () => {
    const dark = await make('retail', 'id', '5 toko dengan penjualan terendah dan 10 produk terlaris, mode gelap warna hijau');
    dark.done();
    expect(dark.made.theme).toMatchObject({ mode: 'dark', paletteId: 'hutan' });
    const pages = await make('retail', 'en', MORE_PROMPTS.retail!.en[6]!);
    pages.done();
    expect(pages.made.pages).toHaveLength(3);
    expect(pages.made.pages[1]!.visuals.map((v) => v.type)).toContain('treemap');
  });

  it('yang tidak ada di data dicatat, bukan dikarang', async () => {
    const { made, done } = await make('retail', 'en', 'Sales by category, and employee turnover by department');
    expect(made.notes.some((n) => n.kind === 'unknown')).toBe(true);
    expect(types(made).length).toBeGreaterThan(0);
    done();
  });

  it('relasi yang disebut di prompt dibuat dengan kolom itu', async () => {
    const { made, model, done } = await make('retail', 'en', MORE_PROMPTS.retail!.en[5]!);
    const name = (t: string) => model.tables.find((x) => x.id === t)!.name;
    const pairs = made.relationships.map((r) => `${name(r.fromTableId)}[${r.fromColumn}] -> ${name(r.toTableId)}[${r.toColumn}]`);
    expect(pairs).toEqual(expect.arrayContaining(['Sales[product_id] -> Products[product_id]', 'Sales[store_id] -> Stores[store_id]']));
    done();
  });
});
