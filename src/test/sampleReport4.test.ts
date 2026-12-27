import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import { modelForRole } from '../govern/access';
import { readRule, ruleSql } from '../govern/quality';
import { foundText, stateOf, summaryText } from '../govern/words';
import { translate } from '../i18n';
import type { CrossFilter, VisualConfig } from '../report/types';
import { filtersForVisual } from '../report/filterContext';
import { fillLive, liveMeasures } from '../report/liveText';
import { withScenario } from '../report/scenario';
import { parseReportText } from '../report/serialize';
import { visualContent } from '../output/content';
import { compareView, driversView, groupsView } from '../visuals/analysisData';
import { makeChartEnv } from '../visuals/chartEnv';
import { VisualQueryBuilder } from '../visuals/query';
import { verdictOf } from '../visuals/verdicts';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';

/**
 * Halaman "Analisis" laporan contoh, aturan kualitas, dan peran (Fase 4). Angka acuan dihitung terpisah dengan pandas dan
 * SciPy atas CSV mentah: 830 dari 6.211 transaksi bernilai di atas 1 juta; Elektronik 632 dari 1.006 (62,8%), yang lain
 * 198 dari 5.205 (3,8%); QRIS dibanding Kartu p = 0,325; penjualan Jawa 3.102.610.050 dari 3.365 transaksi. Tiga transaksi
 * memakai kode produk yang tidak ada di tabel Produk, dan aturan kualitas menemukannya.
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
const page = report.report.pages.find((p) => p.id === 'pg_analisis')!;
const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('id', k, p);
const env = makeChartEnv(t, 'id-ID', 'light', 'standar');
let db: TestDb;
let model = report.model;
beforeAll(async () => {
  db = await createTestDb();
  model = { ...report.model, tables: await loadReportIntoDb(db, report) };
}, 60_000);

function run(id: string, click: CrossFilter | null = null, using = model) {
  const visual = page.visuals.find((v) => v.id === id)!;
  const queries = new VisualQueryBuilder(using).build(visual, filtersForVisual(page, visual, click, undefined, { reportFilters: report.report.filters }), undefined, {});
  let results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, plan]) => [k, db.run(plan.sql)]));
  const more = queries.followUp?.(results) ?? {};
  results = { ...results, ...Object.fromEntries(Object.entries(more).map(([k, plan]) => [k, db.run(plan.sql)])) };
  return { visual, queries, results, verdict: verdictOf(visual, queries, results, env) };
}
const live = (visual: VisualConfig, click: CrossFilter | null, using = model) => {
  const text = visual.options.text!.heading!;
  const { plan, fields } = new VisualQueryBuilder(using).numbers(liveMeasures([text], using.measures).map((m) => m.id), filtersForVisual(page, visual, click, undefined, { reportFilters: report.report.filters }));
  const row = db.run(plan.sql).rows[0]!;
  return fillLive(text, fields.map((f, i) => ({ name: f.name, text: env.valueText(f, row[i] ?? null) })));
};
const jawa: CrossFilter = { sourceVisualId: 'an_urai', tuples: [['Jawa']], filters: [{ target: { tableId: 'toko', column: 'pulau' }, values: ['Jawa'] }] };

describe('halaman Analisis', () => {
  it('faktor yang membedakan: Elektronik jauh lebih sering di atas 1 juta', () => {
    const { queries, results, verdict } = run('an_faktor');
    const view = driversView(queries, results, env)!;
    expect([view.all.rate, view.up[0]!.label, view.up[0]!.n]).toEqual([830 / 6211, 'Elektronik', 1006]);
    expect(view.up[0]!.rate).toBeCloseTo(632 / 1006, 10);
    expect(view.up[0]!.rest).toBeCloseTo(198 / 5205, 10);
    expect(verdict).toBe('Elektronik (kategori) paling menonjol: 62,8%, yaitu 17 kali dari yang lain (3,8%). Keseluruhan 13,4%.');
  });

  it('uji beda: metode bayar tidak menunjukkan beda yang jelas, dan dikatakan demikian', () => {
    const { visual, queries, results, verdict } = run('an_beda');
    const view = compareView(queries, results, env, visual.options);
    expect(view.groups.map((g) => [g.label, g.n]).sort()).toEqual([['Kartu', 1219], ['QRIS', 2519], ['Transfer', 647], ['Tunai', 1826]]);
    expect(view.groups.every((g) => !g.versus?.sure)).toBe(true);
    expect(verdict).toMatch(/^Tidak ada dari 3 kelompok yang jelas berbeda dari /);
  });

  it('kelompok yang mirip: semua 12 toko mendapat tepat satu kelompok', () => {
    const { visual, queries, results } = run('an_kelompok');
    const view = groupsView(queries, results, env, visual.options)!;
    expect(view.points).toHaveLength(12);
    expect(view.sizes.reduce((a, b) => a + b, 0)).toBe(12);
  });

  it('penggeser: harga naik 5% menaikkan penjualan dalam skenario 5%', () => {
    const tried = { ...model, measures: withScenario(model.measures, { m_x_harga: 0.05 }) };
    const total = (m: typeof model) => Number(run('an_skenario', null, m).results.main!.rows[0]![0]);
    expect(total(model)).toBe(6_098_091_350);
    expect(total(tried)).toBeCloseTo(6_402_995_917.5, 2);
  });

  it('angka di dalam teks mengikuti klik dan peran', () => {
    const text = page.visuals.find((v) => v.id === 'an_teks')!;
    expect(live(text, null)).toBe('Rp\u00a06,1\u00a0M dari 6.211 transaksi');
    expect(live(text, jawa)).toBe('Rp\u00a03,1\u00a0M dari 3.365 transaksi');
  });

  it('setiap grafik di halaman ini punya kesimpulan dan isi yang dapat dibawa ke PowerPoint dan Excel', () => {
    for (const id of ['an_faktor', 'an_beda', 'an_urai', 'an_kelompok', 'an_kecil']) {
      const { visual, queries, results, verdict } = run(id);
      expect(verdict, id).toBeTruthy();
      const c = visualContent(visual, queries, results, env)!;
      expect(c.rows.length, id).toBeGreaterThan(0);
      expect(c.rows.every((r) => r.length === c.columns.length), id).toBe(true);
    }
  });
});

describe('aturan kualitas dan peran laporan contoh', () => {
  it('empat aturan dipenuhi, dan tiga kode produk yang tidak dikenal ditemukan', () => {
    const rules = model.govern!.rules;
    const results = new Map(rules.map((r) => [r.id, readRule(r, db.run(ruleSql(r, model, '2026-12-27')!))]));
    expect(rules.map((r) => stateOf(r, results.get(r.id)!))).toEqual(['ok', 'note', 'ok', 'ok', 'ok']);
    expect(foundText(rules[0]!, results.get('q_id')!, model, t, 'id-ID')).toBe('Tidak ada yang melanggar dari 6.211 baris');
    expect(foundText(rules[1]!, results.get('q_produk')!, model, t, 'id-ID')).toMatch(/^3 dari 6\.211 baris/);
    expect(summaryText(rules, results, model, t).text).toBe('4 dari 5 aturan dipenuhi. Beri catatan pada angkanya: Penjualan[id_produk].');
  });

  it('selama belum ada aturan yang selesai diperiksa, belum ada kesimpulan', () => {
    expect(summaryText(model.govern!.rules, new Map(), model, t)).toEqual({ level: 'none', text: t('common.loading') });
  });

  it('peran Kepala wilayah Jawa hanya melihat transaksi Jawa', () => {
    const { model: limited, views } = modelForRole(model, model.govern!.roles[0]!);
    for (const v of views) db.run(`CREATE OR REPLACE VIEW "${v.name}" AS ${v.sql}`);
    expect(live(page.visuals.find((v) => v.id === 'an_teks')!, null, limited)).toBe('Rp\u00a03,1\u00a0M dari 3.365 transaksi');
    expect(run('an_kelompok', null, limited).results.main!.rows).toHaveLength(5);
    // Tabel yang tidak terhubung dengan toko tetap utuh; layar memberi tahu hal itu.
    expect(views.map((v) => v.name).sort()).toEqual(['tbl_penjualan__peran', 'tbl_target__peran', 'tbl_toko__peran']);
  });
});
