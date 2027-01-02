import type { ChartEnv } from './chartEnv';
import { formatNumber } from './format';
import { featureName, geoKey } from './geo';
import type { MapView, WaterfallView } from './models2c2';
import { nameList } from './nameList';
import type { WaterfallBar } from './waterfallData';

/**
 * Teks visual Sub-fase 2C-2 yang dipakai bersama oleh renderer dan tampilan tabel (murni, tanpa
 * React/ECharts, sehingga juga dapat dipakai test Node).
 */

/** Persentase satu desimal; tidak terdefinisi ditulis "–". */
export function pctText(v: number | null, locale: string): string {
  return v === null ? '–' : formatNumber(v, locale, { kind: 'percent', decimals: 1 });
}

/** Teks sumbu dan tooltip untuk satu batang. */
export function waterfallBarLabel(bar: WaterfallBar, view: WaterfallView, env: ChartEnv): string {
  switch (bar.kind) {
    case 'total':
      return env.t('wf.total');
    case 'other':
      return env.t('wf.other');
    case 'subtotal':
      return env.t('wf.subtotalOf', { name: env.keyText(view.group!, bar.key) });
    default:
      return env.keyText(view.category, bar.key);
  }
}

export function waterfallKindLabel(bar: WaterfallBar, t: ChartEnv['t']): string {
  if (bar.kind === 'other') return bar.value < 0 ? t('wf.decrease') : t('wf.increase');
  return t(`wf.${bar.kind}`);
}

/** Catatan pencocokan: lokasi data tidak cocok, wilayah tanpa data, lokasi ganda, nama wilayah dipakai bersama. */
export function mapNotes(view: MapView, env: ChartEnv, focus = false): string[] {
  const out: string[] = [];
  const m = view.match;
  const data = view.asset?.data;
  if (!m || !data) return out;
  const keyText = (row: number) => env.keyText(view.location, view.rows[row]?.[0] ?? null);
  if (!focus || m.unmatchedRows.length) out.push(env.t('map.summary', { matched: m.matchedRows, total: view.rows.length }));
  if (m.unmatchedRows.length) out.push(env.t('map.unmatched', { n: m.unmatchedRows.length, names: nameList(m.unmatchedRows.map(keyText), env.t) }));
  const noData = m.featureState.map((s, i) => (s === 'noData' ? featureName(data.features[i]!, view.property, i) : null)).filter((x): x is string => x !== null);
  if (noData.length && !focus) out.push(env.t('map.noDataFeatures', { n: noData.length, names: nameList(noData, env.t) }));
  if (m.conflicts.length) out.push(env.t('map.conflicts', { n: m.conflicts.length, names: nameList(m.conflicts.map((c) => c.rows.map(keyText).join(' / ')), env.t) }));
  if (m.sharedFeatureKeys.length) {
    out.push(env.t('map.shared', { n: m.sharedFeatureKeys.length, names: nameList(m.sharedFeatureKeys.map((s) => featureName(data.features[s.features[0]!]!, view.property, s.features[0]!)), env.t) }));
  }
  return out;
}

/** Teks status lokasi data untuk tampilan tabel. */
export function rowStatus(view: MapView, row: number): 'matched' | 'unmatched' | 'conflict' {
  const m = view.match;
  if (!m) return 'unmatched';
  if (m.conflicts.some((c) => c.rows.includes(row))) return 'conflict';
  return m.featureRow.includes(row) ? 'matched' : 'unmatched';
}

/** Nama wilayah yang cocok untuk baris data (tampilan tabel). */
export function rowRegion(view: MapView, row: number): string {
  const data = view.asset?.data;
  if (!data || !view.match || !view.property) return '';
  const k = geoKey(view.rows[row]?.[0] ?? null);
  const names = data.features.flatMap((f, i) => (k !== null && geoKey(f.properties[view.property!]) === k ? [featureName(f, view.property, i)] : []));
  return [...new Set(names)].join(', ');
}
