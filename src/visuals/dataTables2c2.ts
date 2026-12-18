import type { QueryResult } from '../engine/result';
import type { GeoAsset, VisualConfig } from '../report/types';
import type { ChartEnv } from './chartEnv';
import { featureName } from './geo';
import { pctText, rowRegion, rowStatus, waterfallBarLabel, waterfallKindLabel } from './labels2c2';
import { funnelView, gaugeView, heatmapView, mapView, pieView, treemapView, waterfallView } from './models2c2';
import type { VisualQueries } from './query';
import { anomalyView } from './anomalyData';
import { formatNumber } from './format';
import { forecastView, modelLabel, paramsText, type VisualDerived } from './forecastData';

/**
 * Tampilan tabel alternatif visual Sub-fase 2C-2: angka yang sama dengan grafik (dibentuk oleh
 * model yang sama) ditambah status baris yang tidak digambar, untuk aksesibilitas dan verifikasi.
 */
export interface TableSpec {
  columns: Array<{ label: string; numeric?: boolean }>;
  rows: string[][];
  /** Tabel tambahan di bawah tabel utama (mis. perbandingan model peramalan). */
  sections?: Array<{ caption: string; columns: TableSpec['columns']; rows: string[][]; testId?: string }>;
}

export function tableSpec2c2(
  visual: VisualConfig,
  queries: VisualQueries,
  results: Record<string, QueryResult>,
  env: ChartEnv,
  geo: GeoAsset[],
  derived?: VisualDerived,
): TableSpec | null {
  const t = env.t;
  const drawn = t('visual.drawn');
  const notDrawn = (reason: 'blank' | 'zero' | 'negative') => t('visual.notDrawn', { reason: t(`visual.reason.${reason}`) });
  switch (visual.type) {
    case 'waterfall': {
      const v = waterfallView(visual, queries, results);
      const columns = [
        { label: t('wf.kind') },
        { label: env.fieldLabel(v.category) },
        ...(v.group ? [{ label: env.fieldLabel(v.group) }] : []),
        { label: env.fieldLabel(v.value), numeric: true },
        { label: t('wf.start'), numeric: true },
        { label: t('wf.end'), numeric: true },
      ];
      const rows = v.model.bars.map((b) => [
        waterfallKindLabel(b, t),
        waterfallBarLabel(b, v, env),
        ...(v.group ? [b.group !== undefined && b.kind !== 'subtotal' ? env.keyText(v.group, b.group) : ''] : []),
        env.valueText(v.value, b.value),
        env.valueText(v.value, b.start),
        env.valueText(v.value, b.end),
      ]);
      for (const s of v.model.skipped) {
        rows.push([notDrawn('blank'), env.keyText(v.category, s.category), ...(v.group ? [env.keyText(v.group, s.group ?? null)] : []), env.valueText(v.value, null), '', '']);
      }
      return { columns, rows };
    }
    case 'funnel': {
      const v = funnelView(queries, results);
      return {
        columns: [
          { label: env.fieldLabel(v.category) },
          { label: env.fieldLabel(v.value), numeric: true },
          { label: t('fn.pctFirst'), numeric: true },
          { label: t('fn.pctPrev'), numeric: true },
          { label: t('visual.status') },
        ],
        rows: v.rows.map((r, i) => {
          const s = v.model.stages.find((x) => x.row === i);
          const x = v.model.excluded.find((e) => e.row === i);
          return [
            env.keyText(v.category, r[0] ?? null),
            env.valueText(v.value, r[1] ?? null),
            s ? pctText(s.pctFirst, env.locale) : '',
            s ? pctText(s.pctPrev, env.locale) : '',
            s ? drawn : notDrawn(x?.reason ?? 'blank'),
          ];
        }),
      };
    }
    case 'gauge': {
      const v = gaugeView(visual, queries, results);
      const g = v.model;
      const auto = (src: string) => (src === 'auto' ? ` ${t('gauge.auto')}` : '');
      const rows = [
        [env.fieldLabel(v.value), env.valueText(v.value, g.value)],
        [t('gauge.min'), env.valueText(v.min ?? v.value, g.min) + auto(g.minSource)],
        [t('gauge.max'), env.valueText(v.max ?? v.value, g.max) + auto(g.maxSource)],
      ];
      if (v.target) {
        rows.push([env.fieldLabel(v.target), env.valueText(v.target, g.target)]);
        rows.push([t('gauge.target'), g.ofTarget === null ? env.valueText(v.target, null) : t('gauge.ofTarget', { pct: pctText(g.ofTarget, env.locale) })]);
      }
      return { columns: [{ label: '' }, { label: env.fieldLabel(v.value), numeric: true }], rows };
    }
    case 'pie': {
      // Tanpa "Lainnya", tampilan tabel umum (baris query apa adanya) tetap dipakai.
      if (!queries.others) return null;
      const v = pieView(visual, queries, results);
      const key = queries.mainKeys[0]!;
      const value = queries.mainMeasures[0]!;
      const othersOk = !!v.others && v.others.value !== null && v.others.value > 0;
      const total = v.rows.reduce((s, r) => s + (typeof r[1] === 'number' && r[1] > 0 ? r[1] : 0), 0) + (othersOk ? v.others!.value! : 0);
      const share = (x: unknown) => (typeof x === 'number' && x > 0 && total > 0 ? pctText(x / total, env.locale) : '');
      const rows = v.rows.map((r) => [env.keyText(key, r[0] ?? null), env.valueText(value, r[1] ?? null), share(r[1])]);
      if (v.others) {
        const count = t(v.others.atLeast ? 'others.countAtLeast' : 'others.count', { n: v.others.count });
        rows.push([`${t('others.label')} (${count})`, env.valueText(value, v.others.value), share(v.others.value)]);
      }
      return { columns: [{ label: env.fieldLabel(key) }, { label: env.fieldLabel(value), numeric: true }, { label: t('visual.share'), numeric: true }], rows };
    }
    case 'treemap': {
      const v = treemapView(queries, results);
      const depth = v.levels.length;
      const othersOk = !!v.others && v.others.value !== null && v.others.value > 0;
      const total = v.model.nodes.reduce((s, n) => s + n.value, 0) + (othersOk ? v.others!.value! : 0);
      const othersRow = v.others
        ? [
            [
              `${t('others.label')} (${t(v.others.atLeast ? 'others.countAtLeast' : 'others.count', { n: v.others.count })})`,
              ...v.levels.slice(1).map(() => ''),
              env.valueText(v.value, v.others.value),
              othersOk && total > 0 ? pctText(v.others.value! / total, env.locale) : '',
              othersOk ? drawn : notDrawn(v.others.value === null ? 'blank' : v.others.value === 0 ? 'zero' : 'negative'),
            ],
          ]
        : [];
      return {
        columns: [...v.levels.map((f) => ({ label: env.fieldLabel(f) })), { label: env.fieldLabel(v.value), numeric: true }, { label: t('visual.share'), numeric: true }, { label: t('visual.status') }],
        rows: [...v.rows.map((r) => {
          const value = r[depth] ?? null;
          const ok = typeof value === 'number' && value > 0;
          const x = v.model.excluded.find((e) => JSON.stringify(e.path) === JSON.stringify(r.slice(0, depth)));
          return [
            ...v.levels.map((f, i) => env.keyText(f, r[i] ?? null)),
            env.valueText(v.value, value),
            ok && total > 0 ? pctText((value as number) / total, env.locale) : '',
            ok ? drawn : notDrawn(x?.reason ?? 'blank'),
          ];
        }), ...othersRow],
      };
    }
    case 'heatmap': {
      const v = heatmapView(queries, results);
      return {
        columns: [{ label: env.fieldLabel(v.row) }, { label: env.fieldLabel(v.column) }, { label: env.fieldLabel(v.value), numeric: true }],
        rows: v.model.cells.map((c) => [env.keyText(v.row, v.model.rows[c.ri]!), env.keyText(v.column, v.model.cols[c.ci]!), env.valueText(v.value, c.value)]),
      };
    }
    case 'map': {
      const v = mapView(visual, queries, results, geo);
      const rows = v.rows.map((r, i) => [
        env.keyText(v.location, r[0] ?? null),
        env.valueText(v.value, r[1] ?? null),
        v.state === 'ready' ? t(`map.status.${rowStatus(v, i)}`) : '',
        v.state === 'ready' ? rowRegion(v, i) : '',
      ]);
      const data = v.asset?.data;
      if (v.match && data) {
        v.match.featureState.forEach((s, i) => {
          if (s === 'noData') rows.push(['', '', t('map.status.noData'), featureName(data.features[i]!, v.property, i)]);
        });
      }
      return {
        columns: [{ label: env.fieldLabel(v.location) }, { label: env.fieldLabel(v.value), numeric: true }, { label: t('visual.status') }, { label: t('map.region') }],
        rows,
      };
    }
    case 'line':
    case 'area': {
      // Deteksi anomali (Sub-fase 3A) dan peramalan (Sub-fase 3D): angka grafik ditambah nilai harapan,
      // rentang, skor-z, dan status; lalu ramalan dan batas interval untuk periode uji balik dan masa depan.
      const legend = !!queries.mainKeys[1];
      const view = !legend ? anomalyView(queries, results, visual.options.stacking) : null;
      const fc = !legend ? forecastView(queries, results, derived) : null;
      const showAnomaly = view?.status === 'ok';
      const showForecast = fc?.status === 'ok';
      if (!showAnomaly && !showForecast) return null;
      const axis = queries.mainKeys[0]!;
      const measures = queries.mainMeasures;
      const first = measures[0]!;
      const main = results.main!;
      const rows = (showForecast ? main.rows : view!.byCategory.map((_, i) => main.rows[i]!)).slice(0, queries.limit ?? 100);
      const level = fc?.result?.settings.level ?? 0;
      const columns: TableSpec['columns'] = [{ label: env.fieldLabel(axis) }, ...measures.map((m) => ({ label: env.fieldLabel(m), numeric: true }))];
      if (showAnomaly) {
        columns.push(
          { label: t('anomaly.col.expected'), numeric: true },
          { label: t('anomaly.col.lower'), numeric: true },
          { label: t('anomaly.col.upper'), numeric: true },
          { label: t('anomaly.col.z'), numeric: true },
          { label: t('anomaly.col.status') },
        );
      }
      if (showForecast) {
        columns.push({ label: t('forecast.col.forecast'), numeric: true });
        if (level) columns.push({ label: t('forecast.col.lower', { level }), numeric: true }, { label: t('forecast.col.upper', { level }), numeric: true });
      }
      // Kolom ramalan hanya untuk titik uji balik dan masa depan (titik sambung tidak ditulis ulang).
      const fcCells = (i: number) => {
        if (!showForecast) return [];
        const has = i > fc!.trainEnd && fc!.mean[i] !== null;
        const cells = [has ? env.valueText(first, fc!.mean[i]!) : ''];
        if (level) cells.push(has && fc!.lower[i] !== null ? env.valueText(first, fc!.lower[i]!) : '', has && fc!.upper[i] !== null ? env.valueText(first, fc!.upper[i]!) : '');
        return cells;
      };
      const out = rows.map((r, i) => {
        const p = showAnomaly ? view!.byCategory[i] : null;
        return [
          env.keyText(axis, r[0] ?? null),
          ...measures.map((m, j) => env.valueText(m, r[1 + j] ?? null)),
          ...(showAnomaly
            ? [
                p ? env.valueText(first, p.expected) : '',
                p ? env.valueText(first, p.lower) : '',
                p ? env.valueText(first, p.upper) : '',
                p ? formatNumber(p.z, env.locale, { kind: 'number', decimals: 2 }) : '',
                p?.anomaly ? t(p.anomaly === 1 ? 'anomaly.status.high' : 'anomaly.status.low') : '',
              ]
            : []),
          ...fcCells(i),
        ];
      });
      if (showForecast) {
        fc!.futureKeys.forEach((k, j) => {
          const i = rows.length + j;
          out.push([env.keyText(axis, k), ...measures.map(() => ''), ...(showAnomaly ? ['', '', '', '', ''] : []), ...fcCells(i)]);
        });
      }
      const spec: TableSpec = { columns, rows: out };
      if (showForecast) {
        const r = fc!.result!;
        const num = (v: number | null | undefined, decimals = 2) => (v === null || v === undefined ? '' : formatNumber(v, env.locale, { kind: 'number', decimals }));
        spec.sections = [
          {
            caption: t('forecast.compare.caption', { folds: r.folds, hcv: r.cvHorizon }),
            testId: 'forecast-compare',
            columns: [
              { label: t('forecast.compare.model') },
              { label: t('forecast.compare.status') },
              { label: 'MASE', numeric: true },
              { label: 'MAE', numeric: true },
              { label: 'RMSE', numeric: true },
              { label: 'MAPE (%)', numeric: true },
              { label: t('forecast.compare.params') },
            ],
            rows: r.candidates.map((c) => [
              modelLabel(c, t),
              c === r.chosen ? t('forecast.compare.chosen') : t(`forecast.status.${c.status}`, { min: c.minPoints }),
              num(c.cv?.mase),
              c.cv ? env.valueText(first, c.cv.mae) : '',
              c.cv ? env.valueText(first, c.cv.rmse) : '',
              num(c.cv?.mape),
              paramsText(c, env.locale),
            ]),
          },
        ];
      }
      return spec;
    }
    default:
      return null;
  }
}
