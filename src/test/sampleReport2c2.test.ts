import { LATEST_REPORT_VERSION } from '../report/migrate';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import { translate, type MessageKey, type Params } from '../i18n';
import type { Scalar } from '../model/filters';
import { filtersForVisual } from '../report/filterContext';
import { toggleCrossFilter } from '../report/interactions';
import { parseReportText } from '../report/serialize';
import type { CrossFilter, DrillState, GeoFeatureCollection } from '../report/types';
import { fieldLabel, type ChartEnv } from '../visuals/chartEnv';
import { tableSpec2c2 } from '../visuals/dataTables2c2';
import { formatKey, formatValue } from '../visuals/format';
import { featureName, parseGeoJson } from '../visuals/geo';
import { funnelView, gaugeView, heatmapView, mapView, treemapView, waterfallView } from '../visuals/models2c2';
import { VisualQueryBuilder } from '../visuals/query';
import { CHART_TOKENS, PALETTES } from '../visuals/theme';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';

/**
 * Halaman "Visual Lanjutan" laporan contoh (Sub-fase 2C-2): setiap visual baru dijalankan di
 * DuckDB seperti di aplikasi, lalu model visual (total berjalan waterfall, urutan funnel, rentang
 * gauge, treemap, kisi heatmap, pencocokan peta) dibandingkan dengan agregasi SQL langsung.
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
const page = report.report.pages.find((p) => p.id === 'pg_lanjutan')!;
let db: TestDb;
let builder: VisualQueryBuilder;

const t = (key: MessageKey, params?: Params) => translate('id', key, params);
const env: ChartEnv = {
  t,
  locale: 'id-ID',
  mode: 'light',
  tokens: CHART_TOKENS.light,
  palette: PALETTES.standar.light,
  fieldLabel: (f) => fieldLabel(f, t),
  keyText: (f, v) => formatKey(v, f.dataType, f.datePart, 'id-ID', { blank: t('visual.blank'), quarter: (n) => t('datePart.quarterValue', { n }) }),
  valueText: (f, v) => formatValue(v, f.dataType, 'id-ID', f.format, t('visual.blank')),
};

function run(id: string, opts: { drill?: DrillState; crossFilter?: CrossFilter | null } = {}) {
  const visual = page.visuals.find((v) => v.id === id)!;
  const queries = builder.build(visual, filtersForVisual(page, visual, opts.crossFilter ?? null, opts.drill), opts.drill);
  const results: Record<string, QueryResult> = {};
  for (const [name, plan] of Object.entries(queries.plans)) results[name] = db.run(plan.sql);
  return { visual, queries, results };
}

const num = (v: unknown) => Number(v);
const SALES_BY_STORE = `(SELECT id_toko, SUM(nilai_penjualan) AS total FROM tbl_penjualan GROUP BY 1)`;
const TARGET_BY_STORE = `(SELECT id_toko, SUM(target_penjualan) AS target FROM tbl_target GROUP BY 1)`;

beforeAll(async () => {
  db = await createTestDb();
  const tables = await loadReportIntoDb(db, report);
  builder = new VisualQueryBuilder({ ...report.model, tables });
});

describe('laporan contoh: halaman Visual Lanjutan', () => {
  it('memuat keenam visual baru dan GeoJSON contoh tertanam', () => {
    expect(page.visuals.map((v) => v.type).sort()).toEqual(['funnel', 'gauge', 'heatmap', 'map', 'treemap', 'waterfall']);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    const geo = report.report.geo!;
    expect(geo).toHaveLength(1);
    // Berkas contoh di /samples identik dengan isi yang tertanam di laporan.
    const parsed = parseGeoJson(readFileSync(join(SAMPLES_DIR, 'wilayah-sederhana.geojson'), 'utf8'));
    expect(parsed.collection).toEqual(geo[0]!.data);
    expect(parsed.bytes).toBe(geo[0]!.bytes);
    expect(parsed.properties).toEqual(geo[0]!.properties);
  });

  it('waterfall: langkah per toko = penjualan − target, total berjalan, subtotal per pulau, dan total', () => {
    const r = run('wf_selisih');
    const v = waterfallView(r.visual, r.queries, r.results);
    const manual = db
      .run(`SELECT t.pulau, t.nama_toko, s.total - g.target FROM tbl_toko t JOIN ${SALES_BY_STORE} s USING (id_toko) JOIN ${TARGET_BY_STORE} g USING (id_toko) ORDER BY 1, 2`)
      .rows.map((x) => [x[0], x[1], num(x[2])]);
    const steps = v.model.bars.filter((b) => b.kind === 'increase' || b.kind === 'decrease');
    expect(steps.map((b) => [b.group, b.key, b.value])).toEqual(manual);
    // Ada kenaikan dan penurunan pada data contoh.
    expect(steps.some((b) => b.kind === 'increase') && steps.some((b) => b.kind === 'decrease')).toBe(true);

    let running = 0;
    const groupRunning = new Map<Scalar, number>();
    for (const b of v.model.bars) {
      if (b.kind === 'increase' || b.kind === 'decrease') {
        expect(b.start).toBe(running);
        running += b.value;
        expect(b.end).toBe(running);
        groupRunning.set(b.group ?? null, running);
      } else if (b.kind === 'subtotal') {
        expect([b.start, b.end, b.value]).toEqual([0, running, running]);
        expect(b.end).toBe(groupRunning.get(b.key));
      }
    }
    // Subtotal setiap pulau mengikuti grup (lima pulau), nilai grup dari engine = selisih pulau itu.
    const subtotals = v.model.bars.filter((b) => b.kind === 'subtotal');
    expect(subtotals.map((b) => b.key)).toEqual(['Bali & Nusa Tenggara', 'Jawa', 'Kalimantan', 'Sulawesi', 'Sumatera']);
    const perIsland = new Map(manual.reduce((m, [g, , d]) => m.set(g, (m.get(g) ?? 0) + (d as number)), new Map<unknown, number>()));
    for (const b of subtotals) expect(b.groupValue).toBe(perIsland.get(b.key));

    const [sales, target] = db.run(`SELECT (SELECT SUM(nilai_penjualan) FROM tbl_penjualan), (SELECT SUM(target_penjualan) FROM tbl_target)`).rows[0]!.map(num);
    const total = v.model.bars.at(-1)!;
    expect(total).toMatchObject({ kind: 'total', start: 0, value: sales! - target!, end: sales! - target! });
    expect(running).toBe(sales! - target!);
    expect(v.model.mismatch).toBeNull();
    expect(v.model.groupMismatches).toEqual([]);
    expect(v.model.skipped).toEqual([]);
  });

  it('funnel: tahap urut nilai terbesar, persen terhadap tahap pertama dan sebelumnya', () => {
    const r = run('fn_bayar');
    const v = funnelView(r.queries, r.results);
    const manual = db.run(`SELECT metode_bayar, COUNT(*) FROM tbl_penjualan GROUP BY 1 ORDER BY 2 DESC`).rows.map((x) => [x[0], num(x[1])] as const);
    expect(v.model.stages.map((s) => [s.key, s.value])).toEqual(manual);
    expect(v.model.stages.map((s) => s.key)).toEqual(['QRIS', 'Tunai', 'Kartu', 'Transfer']);
    v.model.stages.forEach((s, i) => {
      expect(s.pctFirst).toBeCloseTo(manual[i]![1] / manual[0]![1], 12);
      if (i > 0) expect(s.pctPrev).toBeCloseTo(manual[i]![1] / manual[i - 1]![1], 12);
    });
    expect(v.model.excluded).toEqual([]);
  });

  it('gauge: nilai, maksimum dari measure, target, dan capaian sama dengan agregasi langsung', () => {
    const r = run('g_capaian');
    const g = gaugeView(r.visual, r.queries, r.results).model;
    const [sales, target] = db.run(`SELECT (SELECT SUM(nilai_penjualan) FROM tbl_penjualan), (SELECT SUM(target_penjualan) FROM tbl_target)`).rows[0]!.map(num);
    expect(g).toMatchObject({ value: sales, target, min: 0, minSource: 'auto', maxSource: 'well', invalidRange: false, valueOutOfRange: null });
    expect(g.max).toBeCloseTo(target! * 1.25, 6);
    expect(g.ofTarget).toBeCloseTo(sales! / target!, 12);
    expect(g.valueFraction).toBeCloseTo(sales! / (target! * 1.25), 12);
  });

  it('treemap: level kategori, tampilan bertingkat, dan drill ke Elektronik sama dengan agregasi langsung', () => {
    const perKategori = new Map(
      db.run(`SELECT p.kategori, SUM(s.nilai_penjualan) FROM tbl_penjualan s LEFT JOIN tbl_produk p USING (id_produk) GROUP BY 1`).rows.map((x) => [x[0], num(x[1])]),
    );
    const flat = treemapView(run('tm_produk').queries, run('tm_produk').results);
    expect(new Map(flat.model.nodes.map((n) => [n.key, n.value]))).toEqual(perKategori);
    // Produk yatim (P099) tampil sebagai kategori kosong, tidak hilang.
    expect(flat.model.nodes.find((n) => n.key === null)?.value).toBe(450000);
    expect(flat.model.excluded).toEqual([]);

    // "Tampilkan level berikutnya": kategori berisi subkategori.
    const nested = run('tm_produk', { drill: { level: 1, path: [null] } });
    const tv = treemapView(nested.queries, nested.results);
    expect(tv.levels.map((f) => f.name)).toEqual(['kategori', 'subkategori']);
    const perSub = db.run(`SELECT p.kategori, p.subkategori, SUM(s.nilai_penjualan) FROM tbl_penjualan s LEFT JOIN tbl_produk p USING (id_produk) GROUP BY 1, 2`).rows;
    for (const parent of tv.model.nodes) {
      expect(parent.engineValue).toBe(perKategori.get(parent.key));
      expect(parent.value).toBe(parent.children!.reduce((s, c) => s + c.value, 0));
      for (const c of parent.children!) expect(c.value).toBe(num(perSub.find((x) => x[0] === parent.key && x[1] === c.key)![2]));
    }

    // Drill ke Elektronik: hanya subkategori Elektronik, jumlahnya = total Elektronik.
    const drilled = run('tm_produk', { drill: { level: 1, path: [{ value: 'Elektronik' }] } });
    const dv = treemapView(drilled.queries, drilled.results);
    expect(dv.model.nodes.map((n) => n.key).sort()).toEqual(['Aksesori', 'Laptop', 'Ponsel']);
    expect(dv.model.nodes.reduce((s, n) => s + n.value, 0)).toBe(perKategori.get('Elektronik'));
  });

  it('heatmap: setiap sel bulan × kategori sama dengan agregasi langsung; kombinasi tanpa data tetap tampil kosong', () => {
    const r = run('hm_bulan');
    const v = heatmapView(r.queries, r.results);
    expect(v.model.rows).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(v.model.cols).toEqual(['Elektronik', 'Makanan & Minuman', 'Pakaian', 'Rumah Tangga', null]);
    const manual = new Map(
      db
        .run(`SELECT month(s.tanggal), p.kategori, SUM(s.nilai_penjualan) FROM tbl_penjualan s LEFT JOIN tbl_produk p USING (id_produk) GROUP BY 1, 2`)
        .rows.map((x) => [JSON.stringify([x[0], x[1]]), num(x[2])]),
    );
    for (const c of v.model.cells) {
      const k = JSON.stringify([v.model.rows[c.ri], v.model.cols[c.ci]]);
      expect(c.value, k).toBe(manual.get(k) ?? null);
    }
    expect(v.model.blankCells).toBe(12 * 5 - manual.size);
    expect(v.model.blankCells).toBe(9);
    expect(v.model.domain!.max).toBe(Math.max(...manual.values()));
  });

  it('peta: semua lokasi data cocok (tidak peka huruf besar/kecil), Maluku dan Papua tanpa data', () => {
    const r = run('map_pulau');
    const v = mapView(r.visual, r.queries, r.results, report.report.geo!);
    expect(v.state).toBe('ready');
    expect(v.property).toBe('nama');
    const m = v.match!;
    expect(m.unmatchedRows).toEqual([]);
    expect(m.matchedRows).toBe(5);
    const data = v.asset!.data!;
    const noData = m.featureState.flatMap((s, i) => (s === 'noData' ? [featureName(data.features[i]!, 'nama', i)] : []));
    expect(noData).toEqual(['Maluku', 'Papua']);
    const perIsland = new Map(
      db.run(`SELECT t.pulau, SUM(s.nilai_penjualan) FROM tbl_penjualan s JOIN tbl_toko t USING (id_toko) GROUP BY 1`).rows.map((x) => [String(x[0]).toLowerCase(), num(x[1])]),
    );
    data.features.forEach((f, i) => {
      const row = m.featureRow[i];
      if (row === null || row === undefined) return;
      // "JAWA" dan "kalimantan" di GeoJSON cocok dengan "Jawa" dan "Kalimantan" di data.
      expect(v.rows[row]![1], String(f.properties.nama)).toBe(perIsland.get(String(f.properties.nama).toLowerCase()));
    });
  });

  it('peta: lokasi yang tidak cocok dan wilayah tanpa data dilaporkan di tampilan tabel', () => {
    const r = run('map_pulau');
    const geo = structuredClone(report.report.geo!);
    const data = geo[0]!.data as GeoFeatureCollection;
    data.features.find((f) => f.properties.nama === 'Sulawesi')!.properties.nama = 'Celebes';
    const v = mapView(r.visual, r.queries, r.results, geo);
    expect(v.match!.unmatchedRows.map((i) => v.rows[i]![0])).toEqual(['Sulawesi']);
    const spec = tableSpec2c2(r.visual, r.queries, r.results, env, geo)!;
    expect(spec.columns.map((c) => c.label)).toEqual(['pulau', 'Total Penjualan', 'Status', 'Wilayah peta']);
    const status = new Map(spec.rows.map((row) => [row[0] || row[3], row[2]]));
    expect(status.get('Sulawesi')).toBe('Tidak cocok dengan peta');
    expect(status.get('Jawa')).toBe('Cocok');
    expect(status.get('Celebes')).toBe('Wilayah tanpa data');
    expect(status.get('Maluku')).toBe('Wilayah tanpa data');
    // Nama wilayah yang cocok ditampilkan apa adanya dari GeoJSON.
    expect(spec.rows.find((row) => row[0] === 'Jawa')![3]).toBe('JAWA');
  });

  it('tampilan tabel alternatif memuat angka yang sama dengan model visual', () => {
    const wf = run('wf_selisih');
    const wfSpec = tableSpec2c2(wf.visual, wf.queries, wf.results, env, [])!;
    const wfModel = waterfallView(wf.visual, wf.queries, wf.results).model;
    expect(wfSpec.rows).toHaveLength(wfModel.bars.length);
    expect(wfSpec.rows.at(-1)!.slice(0, 2)).toEqual(['Total', 'Total']);
    expect(wfSpec.rows.at(-1)![3]).toBe(env.valueText(wf.queries.mainMeasures[0]!, wfModel.bars.at(-1)!.value));
    const fn = run('fn_bayar');
    expect(tableSpec2c2(fn.visual, fn.queries, fn.results, env, [])!.rows.map((row) => [row[0], row[2], row[4]])).toEqual([
      ['QRIS', '100,0%', 'Digambar'],
      ['Tunai', funnelView(fn.queries, fn.results).model.stages[1]!.pctFirst!.toLocaleString('id-ID', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }), 'Digambar'],
      ['Kartu', expect.any(String), 'Digambar'],
      ['Transfer', expect.any(String), 'Digambar'],
    ]);
    const hm = run('hm_bulan');
    expect(tableSpec2c2(hm.visual, hm.queries, hm.results, env, [])!.rows).toHaveLength(60);
    const g = run('g_capaian');
    expect(tableSpec2c2(g.visual, g.queries, g.results, env, [])!.rows.map((row) => row[0])).toEqual(['Total Penjualan', 'Minimum', 'Maksimum', 'Target', 'Target']);
  });

  it('cross-filter dari funnel dan treemap memfilter gauge dan peta', () => {
    const fn = run('fn_bayar');
    const metode = fn.queries.mainKeys[0]!.target!;
    const cfQris = toggleCrossFilter(null, 'fn_bayar', [metode], ['QRIS'], false);
    const gauge = run('g_capaian', { crossFilter: cfQris });
    const g = gaugeView(gauge.visual, gauge.queries, gauge.results).model;
    expect(g.value).toBe(num(db.run(`SELECT SUM(nilai_penjualan) FROM tbl_penjualan WHERE metode_bayar = 'QRIS'`).rows[0]![0]));

    const tm = run('tm_produk');
    const cfElek = toggleCrossFilter(null, 'tm_produk', [tm.queries.mainKeys[0]!.target!], ['Elektronik'], false);
    const map = run('map_pulau', { crossFilter: cfElek });
    const v = mapView(map.visual, map.queries, map.results, report.report.geo!);
    const manual = new Map(
      db
        .run(`SELECT t.pulau, SUM(s.nilai_penjualan) FROM tbl_penjualan s JOIN tbl_toko t USING (id_toko) JOIN tbl_produk p USING (id_produk) WHERE p.kategori = 'Elektronik' GROUP BY 1`)
        .rows.map((x) => [x[0], num(x[1])]),
    );
    expect(new Map(v.rows.map((row) => [row[0], row[1]]))).toEqual(manual);
  });
});
