import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestDb } from '../test/duckdbNode';
import type { ModelSnapshot } from '../model/types';

/**
 * Dashboard dari prompt di lapisan aplikasi: hasilnya masuk ke model dan laporan, percakapan mengubah halaman yang terbuka, dan
 * alat agen memakai mesin yang sama. DuckDB Node menggantikan DuckDB browser.
 */

const db = vi.hoisted(() => ({ current: null as TestDb | null }));
vi.mock('../engine/duckdb', async (original) => ({
  ...(await original<object>()),
  browserEngine: { query: async (sql: string) => db.current!.run(sql), exec: async (sql: string) => void db.current!.run(sql) },
}));

const { loadStarter } = await import('../test/loadStarter');
const { useModelStore, modelSnapshot } = await import('../model/store');
const { useReportStore } = await import('../report/store');
const { useLangStore } = await import('../i18n');
const { composeDashboard, useComposerStore } = await import('./composer');
const { initHistory, useHistoryStore, undo, beginHistoryGroup, endHistoryGroup, topHistoryGroup } = await import('./history');
const { talk, undoTalk, useTalkStore, clearTalk } = await import('./talk');
const { suggestions } = await import('./talkIdeas');
const { runTool } = await import('../assistant/tools');
const { translate } = await import('../i18n');

let model: ModelSnapshot;
const page = () => {
  const r = useReportStore.getState();
  return r.pages.find((p) => p.id === r.activePageId)!;
};
const kinds = () => page().visuals.map((v) => v.type);
const last = () => useTalkStore.getState().entries.at(-1)!;

beforeAll(async () => {
  const world = readFileSync(join(__dirname, '..', '..', 'public', 'geo', 'world.json'));
  vi.stubGlobal('fetch', async (url: string) => (String(url).endsWith('geo/world.json') ? new Response(world, { headers: { 'content-type': 'application/json' } }) : new Response('', { status: 404 })));
});
afterAll(() => void vi.unstubAllGlobals());

beforeEach(async () => {
  const loaded = await loadStarter('retail', 'en');
  db.current = loaded.db;
  model = loaded.model;
  useLangStore.setState({ lang: 'en' });
  useModelStore.getState().replaceAll(structuredClone(model));
  useReportStore.getState().reset('Page 1');
  clearTalk();
  initHistory();
});

describe('composeDashboard', () => {
  it('mengisi laporan kosong: tabel tanggal, relasi, measure, halaman, dan keterangannya', async () => {
    const made = await composeDashboard('Sales, profit margin and orders against last year, monthly trend, top 10 products');
    expect(made).not.toBeNull();
    const now = modelSnapshot();
    expect(now.tables.some((t) => t.dateTable)).toBe(true);
    expect(now.relationships).toHaveLength(made!.relationships);
    expect(now.measures.map((m) => m.id)).toEqual(made!.measureIds);
    expect(useReportStore.getState().pages.map((p) => p.id)).toEqual(made!.pages.map((p) => p.id));
    expect(useReportStore.getState().activePageId).toBe(made!.pages[0]!.id);
    expect(kinds()).toEqual(expect.arrayContaining(['text', 'slicer', 'kpi', 'line', 'bar']));
    // Tabel tanggal yang baru tidak dapat diurungkan, jadi riwayatnya mulai dari sini.
    expect(made!.group).toBeNull();
    expect(useHistoryStore.getState().past).toHaveLength(0);
    expect(useComposerStore.getState()).toMatchObject({ step: null, last: made });
  });

  it('permintaan kedua menambah halaman dengan nama lain dan menjadi satu langkah undo', async () => {
    await composeDashboard('Overview of sales');
    const before = useReportStore.getState().pages;
    const made = await composeDashboard('Sales by region and category');
    expect(useReportStore.getState().pages.length).toBe(before.length + made!.pages.length);
    expect(new Set(useReportStore.getState().pages.map((p) => p.name)).size).toBe(useReportStore.getState().pages.length);
    expect(topHistoryGroup()).toBe(made!.group);
    await undo();
    expect(useReportStore.getState().pages.map((p) => p.id)).toEqual(before.map((p) => p.id));
  });

  it('tanpa tabel tidak ada yang dibuat', async () => {
    useModelStore.getState().replaceAll({ tables: [], relationships: [], measures: [] });
    expect(await composeDashboard('Sales by month')).toBeNull();
    expect(useReportStore.getState().pages.every((p) => !p.visuals.length)).toBe(true);
  });
});

describe('percakapan dengan mesin bawaan', () => {
  beforeEach(async () => {
    await talk('Sales dashboard: sales and orders, monthly trend, share of sales by country');
  });

  it('pesan pertama membuat dashboard, peta ditambahkan di bawahnya, dan jawabannya dapat diurungkan', async () => {
    expect(last()).toMatchObject({ kind: 'reply' });
    const before = page().visuals.length;
    await talk('Add a map of sales by country');
    expect(page().visuals).toHaveLength(before + 1);
    const map = page().visuals.at(-1)!;
    expect(map.type).toBe('map');
    expect(useReportStore.getState().geo.some((g) => g.id === map.options.map?.geoId)).toBe(true);
    expect(map.layout.y).toBeGreaterThanOrEqual(Math.max(...page().visuals.slice(0, -1).map((v) => v.layout.y + v.layout.h)));
    await undoTalk((last() as { group: string }).group);
    expect(page().visuals).toHaveLength(before);
  });

  it('mengubah bentuk, jumlah, warna, saringan, dan menghapus dengan kalimat', async () => {
    expect(kinds()).toContain('pie');
    // Ada dua donat, jadi mesinnya bertanya yang mana.
    await talk('turn the donut into a treemap');
    const asked = last() as { choices?: Array<{ label: string; run(): void }> };
    expect(asked.choices!.map((c) => c.label)).toContain('Share of sales by country');
    asked.choices!.find((c) => c.label === 'Share of sales by country')!.run();
    await vi.waitFor(() => expect(kinds()).toContain('treemap'));
    await talk('turn "Share of sales by category" into a bar chart');
    expect(kinds()).not.toContain('pie');
    await talk('dark mode');
    expect(useReportStore.getState().theme.mode).toBe('dark');
    await talk('only Online');
    expect(page().filters?.at(-1)).toMatchObject({ field: { column: 'channel' }, filter: { kind: 'basic', mode: 'include', values: ['Online'] } });
    await talk('clear the filters');
    expect(page().filters ?? []).toHaveLength(0);
    await talk('remove the treemap');
    expect(kinds()).not.toContain('treemap');
    await talk('undo');
    expect(kinds()).toContain('treemap');
  });

  it('saran kalimat memakai nama yang ada di data', async () => {
    const list = await suggestions();
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.join(' ')).not.toMatch(/\(Sales\)|\{/);
    expect(list[0]).toMatch(/^Add sales by /);
  });
});

describe('alat agen yang memakai mesin perancang', () => {
  let n = 0;
  const created = new Set<string>();
  const call = (name: string, input: unknown) =>
    runTool({ id: `c${++n}`, name, input }, { permissions: { aggregates: false }, query: async (sql) => db.current!.run(sql), newId: (p) => `${p}_a${++n}`, created, t: (key, params) => translate('en', key, params), describeError: String }, 30_000);

  it('build_dashboard mengembalikan struktur beserta id-nya, dan tetap satu langkah undo dalam giliran agen', async () => {
    const out = await call('build_dashboard', { request: 'Sales by region and month with the top 5 products', placement: 'new_pages' });
    expect(out.ok, out.content).toBe(true);
    expect(out.content).toMatch(/^Built the dashboard: \d pages?, \d+ new measures?, \d+ new relationships?\./);
    for (const v of page().visuals) {
      expect(out.content).toContain(v.id);
      expect(created.has(v.id)).toBe(true);
    }
    beginHistoryGroup('agen');
    const more = await call('build_dashboard', { request: 'orders by channel as a donut', placement: 'below_active_page' });
    expect(more.ok, more.content).toBe(true);
    const themed = await call('set_theme', { mode: 'dark', palette: 'laut' });
    expect(themed.ok).toBe(true);
    endHistoryGroup();
    expect(topHistoryGroup()).toBe('agen');
    expect(useHistoryStore.getState().past).toHaveLength(1);
    expect(useReportStore.getState().theme).toMatchObject({ mode: 'dark', paletteId: 'laut' });
  });

  it('create_relationship memeriksa kuncinya terhadap data', async () => {
    const good = await call('create_relationship', { many: 'Sales[store_id]', one: 'Stores[store_id]' });
    expect(good.ok, good.content).toBe(true);
    expect(good.content).toMatch(/^Created the relationship Sales\[store_id\] -> Stores\[store_id\]\. (\d+) of \1 rows found their match\.$/);
    expect(modelSnapshot().relationships).toHaveLength(1);
    expect((await call('create_relationship', { many: 'Stores[store_id]', one: 'Sales[store_id]' })).content).toMatch(/repeated values/);
    expect((await call('create_relationship', { many: 'Sales[store_id]', one: 'Stores[store_id]' })).content).toMatch(/exists already/);
    expect((await call('create_relationship', { many: 'Sales[nope]', one: 'Stores[store_id]' })).ok).toBe(false);
  });

  it('update_visual mengganti jenis visual, add_visual menggambar peta negara', async () => {
    await call('build_dashboard', { request: 'Share of sales by country as a donut', placement: 'new_pages' });
    const pie = page().visuals.find((v) => v.type === 'pie')!;
    const keep = { title: '', replace_fields: false, fields: [], legend: 'keep', data_labels: 'keep', sort: 'keep', stacking: 'keep', forecast: 'keep', anomaly: 'keep' };
    const shaped = await call('update_visual', { ...keep, visual_id: pie.id, type: 'bar' });
    expect(shaped.ok, shaped.content).toBe(true);
    expect(page().visuals.find((v) => v.id === pie.id)!.type).toBe('bar');
    const field = (well: string, f: string) => ({ well, field: f, date_part: 'none' });
    const map = await call('add_visual', { page_id: page().id, type: 'map', title: 'Sales by country', fields: [field('location', 'Stores[country]'), field('values', '[Sales]')], width: 0, height: 0 });
    expect(map.ok, map.content).toBe(true);
    expect(page().visuals.at(-1)!.options.map?.geoId).toBeTruthy();
    const lost = await call('add_visual', { page_id: page().id, type: 'map', title: '', fields: [field('location', 'Products[category]'), field('values', '[Sales]')], width: 0, height: 0 });
    expect(lost.content).toMatch(/only knows countries/);
  });
});
