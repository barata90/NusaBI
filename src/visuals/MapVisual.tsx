import { useMemo, useRef } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import { importGeoFile } from '../app/actions';
import { useReportStore } from '../report/store';
import type { ColorScaleId, GeoFeatureCollection } from '../report/types';
import { scaleColor, scaleDomain } from './colorScale';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts, registerGeoMap } from './EChart';
import { compactLabel } from './format';
import { mixColors } from './theme';
import { textWidth } from './fit';
import { featureName, focusBox, geoAspectScale, placeMapLabels } from './geo';
import { useArea } from './SvgTip';
import { mapNotes } from './labels2c2';
import { mapView } from './models2c2';
import { Notes, ScaleLegend, stripeFill } from './VisualNotes';
import { MapChart } from 'echarts/charts';

registerCharts(MapChart);

/** Nama peta ECharts per isi GeoJSON. Fitur didaftarkan dengan kunci `f{indeks}` agar pencocokan sepenuhnya di tangan NusaBI. */
const registered = new WeakMap<GeoFeatureCollection, string>();
let counter = 0;
function mapNameFor(data: GeoFeatureCollection): string {
  let name = registered.get(data);
  if (!name) {
    name = `nusabi-geo-${++counter}`;
    registerGeoMap(name, {
      type: 'FeatureCollection',
      features: data.features.map((f, i) => ({ type: 'Feature', properties: { __nkey: `f${i}` }, geometry: f.geometry })),
    });
    registered.set(data, name);
  }
  return name;
}


/**
 * Peta choropleth dari GeoJSON yang diimpor pengguna. Wilayah diwarnai menurut skala gradasi;
 * wilayah tanpa data berpola garis. Lokasi data yang tidak cocok dan wilayah tanpa data selalu
 * dilaporkan di bawah peta dan di tampilan tabel.
 */
export function MapVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const geo = useReportStore((s) => s.geo);
  const view = useMemo(() => mapView(visual, queries, results, geo), [visual, queries, results, geo]);
  const scale: ColorScaleId = visual.options.colorScale ?? 'blue';
  const fileRef = useRef<HTMLInputElement>(null);
  const noDataFill = useMemo(() => stripeFill(env.tokens.axis, env.tokens.surface), [env.tokens]);

  const domain = useMemo(() => {
    if (view.state !== 'ready' || !view.match) return null;
    return scaleDomain(view.match.featureRow.map((r) => (r === null ? null : (view.rows[r]?.[1] as number | null) ?? null)));
  }, [view]);

  const [box, area] = useArea();
  const option = useMemo((): EChartsCoreOption | null => {
    if (view.state !== 'ready' || !view.asset?.data || !view.match) return null;
    const data = view.asset.data;
    const match = view.match;
    const tokens = env.tokens;
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const showLabels = visual.options.dataLabels ?? true;
    const focus = visual.options.map?.focus ? focusBox(data, match.featureRow.flatMap((r, i) => (r === null ? [] : [i]))) : null;
    const quiet = mixColors(tokens.surface, tokens.other, 0.22);
    const names = data.features.map((f, i) => featureName(f, view.property, i));
    const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
    const valueOf = (i: number) => {
      const row = match.featureRow[i];
      const raw = row === null || row === undefined ? null : view.rows[row]?.[1];
      return typeof raw === 'number' ? raw : null;
    };
    const labelText = (i: number) => {
      const raw = valueOf(i);
      return raw !== null && !narrow ? [names[i] ?? '', compactLabel(raw, env.locale, view.value.format)] : [names[i] ?? ''];
    };
    // Peta yang hanya menampilkan daerah datanya menulis nama yang muat saja, tanpa saling menutupi.
    const placed = focus && showLabels && area.w > 0 ? new Map(placeMapLabels(data, data.features.map((_, i) => i).filter((i) => valueOf(i) !== null).sort((a, b) => valueOf(b)! - valueOf(a)!).map((i) => ({ feature: i, width: Math.max(...labelText(i).map((s) => textWidth(s, 12, 600))) + 6, height: 15 * labelText(i).length })), focus, { w: area.w - 16, h: area.h - 16 }, geoAspectScale(data, focus)).map((l) => [l.feature, l.offset])) : null;
    const items = data.features.map((_, i) => {
      const row = match.featureRow[i];
      const raw = row === null || row === undefined ? null : view.rows[row]?.[1];
      const value = typeof raw === 'number' ? raw : null;
      const selected = !hasSelection || (row != null && selectedKeys!.has(selectionKey([view.rows[row]?.[0] ?? null])));
      if ((value === null || !domain) && focus && row === null) {
        // Negara tetangga hanya latar: tanpa pola, tanpa nama, dan tidak menanggapi tetikus.
        return { name: `f${i}`, value: NaN, silent: true, itemStyle: { areaColor: quiet, borderColor: tokens.surface }, label: { show: false }, emphasis: { disabled: true }, tooltip: { show: false } };
      }
      if (value === null || !domain) {
        return {
          name: `f${i}`,
          value: NaN,
          itemStyle: { areaColor: noDataFill, opacity: selected ? 1 : 0.35 },
          emphasis: { itemStyle: { areaColor: noDataFill } },
        };
      }
      const { fill } = scaleColor(value, domain, scale, env.mode, env.palette[0]);
      return {
        name: `f${i}`,
        value,
        ...(placed ? { label: placed.has(i) ? { show: true, offset: placed.get(i) } : { show: false } } : {}),
        itemStyle: { areaColor: fill, opacity: selected ? 1 : 0.35 },
        emphasis: { itemStyle: { areaColor: fill } },
      };
    });
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: (p: { dataIndex: number }) => {
          const i = p.dataIndex;
          const row = match.featureRow[i];
          let html = tooltipHeader(names[i] ?? '');
          if (row === null || row === undefined) {
            html += tooltipRow(null, env.t('visual.status'), match.featureState[i] === 'conflict' ? env.t('map.status.conflict') : env.t('map.status.noData'), env);
            return html;
          }
          const r = view.rows[row] ?? [];
          html += tooltipRow(null, env.fieldLabel(view.location), env.keyText(view.location, r[0] ?? null), env);
          html += tooltipRow(null, env.fieldLabel(view.value), env.valueText(view.value, r[1] ?? null), env);
          view.tooltips.forEach((f, k) => {
            html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, r[2 + k] ?? null), env);
          });
          return html;
        },
      },
      series: [
        {
          type: 'map',
          map: mapNameFor(data),
          nameProperty: '__nkey',
          roam: false,
          selectedMode: false,
          left: 8,
          right: 8,
          top: 8,
          bottom: 8,
          // Bentuk wilayah tidak ditarik mengikuti kotak visual.
          preserveAspect: 'contain',
          aspectScale: geoAspectScale(data, focus),
          ...(focus ? { boundingCoords: [[focus[0], focus[3]], [focus[2], focus[1]]] } : {}),
          labelLayout: { hideOverlap: true },
          itemStyle: { borderColor: tokens.axis, borderWidth: 1 },
          emphasis: { label: { show: true }, itemStyle: { borderColor: tokens.textPrimary, borderWidth: 2 } },
          // Label bisa keluar dari wilayahnya, jadi memakai teks utama dengan halo warna permukaan
          // (terbaca di atas warna apa pun), bukan tinta yang dipilih dari warna wilayah.
          label: {
            show: showLabels,
            fontSize: 12,
            color: tokens.textPrimary,
            textBorderColor: tokens.surface,
            textBorderWidth: 3,
            // Layar sempit: hanya nama wilayah, karena angkanya akan bertumpuk (angka tetap ada di tooltip dan tabel).
            formatter: (p: { dataIndex: number }) => labelText(p.dataIndex).join('\n'),
          },
          data: items,
        },
      ],
    };
  }, [view, domain, env, scale, noDataFill, visual.options.dataLabels, visual.options.map?.focus, selectedKeys, area.w, area.h]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const row = view.match?.featureRow[e.dataIndex];
    if (row === null || row === undefined) return;
    onPoint([{ field: view.location, value: view.rows[row]?.[0] ?? null }], Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  if (view.state !== 'ready') {
    const message =
      view.state === 'missingData'
        ? env.t('map.missingData', { name: view.asset!.name, file: view.asset!.fileName })
        : view.state === 'missingGeo'
          ? env.t('map.missingGeo')
          : env.t('map.noGeo');
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-sm text-[var(--text-muted)]" data-testid="map-message">
        <p>{message}</p>
        {view.state === 'missingData' && (
          <>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              {env.t('map.importAgain', { file: view.asset!.fileName })}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".geojson,.json,application/geo+json,application/json"
              className="hidden"
              aria-label={env.t('map.importAgain', { file: view.asset!.fileName })}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importGeoFile(f, { assetId: view.asset!.id });
                e.target.value = '';
              }}
            />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div ref={box} className="min-h-0 flex-1">
        <EChart option={option!} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.map')} />
      </div>
      {domain && (
        <ScaleLegend
          scale={scale}
          own={env.palette[0]}
          mode={env.mode}
          minText={env.valueText(view.value, domain.min)}
          maxText={env.valueText(view.value, domain.max)}
          blank={!visual.options.map?.focus && view.match!.featureState.some((s) => s !== 'matched') ? { label: env.t('map.noDataLegend'), fg: env.tokens.axis, bg: env.tokens.surface } : null}
          t={env.t}
        />
      )}
      <Notes items={[view.truncated && env.t('visual.rowsTruncated', { n: view.limit }), ...mapNotes(view, env, visual.options.map?.focus)]} />
    </div>
  );
}

