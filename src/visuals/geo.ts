import type { Scalar } from '../model/filters';
import type { GeoAsset, GeoFeature, GeoFeatureCollection, GeoGeometry, GeoProperty } from '../report/types';

/**
 * GeoJSON untuk peta choropleth (murni): validasi dan perapian berkas impor, pencocokan lokasi
 * data dengan properti fitur (tidak peka huruf besar/kecil), dan laporan ketidakcocokan.
 *
 * Hanya fitur Polygon/MultiPolygon yang dapat diwarnai; fitur lain dilewati dan jumlahnya
 * dilaporkan. Koordinat tidak diubah (tanpa pembulatan atau penyederhanaan).
 */

/** Batas ukuran berkas GeoJSON yang dapat diimpor. */
export const GEO_IMPORT_LIMIT = 20 * 1024 * 1024;
/** Batas ukuran GeoJSON (setelah dirapikan) yang dapat disimpan di dalam laporan. */
export const GEO_EMBED_LIMIT = 5 * 1024 * 1024;
export const GEO_MAX_FEATURES = 20_000;

export type GeoErrorCode = 'invalidJson' | 'notGeoJson' | 'noPolygons' | 'tooLarge' | 'tooManyFeatures';

export class GeoError extends Error {
  constructor(
    readonly code: GeoErrorCode,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
    this.name = 'GeoError';
  }
}

export interface ParsedGeo {
  collection: GeoFeatureCollection;
  properties: string[];
  bytes: number;
  skipped: { nonPolygon: number; noGeometry: number; invalidGeometry: number };
}

type Json = unknown;
const isObj = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isPosition(p: Json): boolean {
  return Array.isArray(p) && p.length >= 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x));
}
function isRing(r: Json): boolean {
  return Array.isArray(r) && r.length >= 3 && r.every(isPosition);
}
function isPolygonCoords(c: Json): boolean {
  return Array.isArray(c) && c.length >= 1 && c.every(isRing);
}

function geometryOf(g: Json): GeoGeometry | 'nonPolygon' | 'invalid' | null {
  if (g === null || g === undefined) return null;
  if (!isObj(g)) return 'invalid';
  if (g.type === 'Polygon') return isPolygonCoords(g.coordinates) ? { type: 'Polygon', coordinates: g.coordinates as number[][][] } : 'invalid';
  if (g.type === 'MultiPolygon') {
    const c = g.coordinates;
    return Array.isArray(c) && c.length >= 1 && c.every(isPolygonCoords) ? { type: 'MultiPolygon', coordinates: c as number[][][][] } : 'invalid';
  }
  return 'nonPolygon';
}

function cleanProperties(raw: Json, id: Json): Record<string, GeoProperty> {
  const out: Record<string, GeoProperty> = {};
  if (isObj(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      out[k] = v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? (v as GeoProperty) : JSON.stringify(v);
    }
  }
  // `id` tingkat fitur (RFC 7946) sering berisi kode wilayah; dijadikan properti agar dapat dicocokkan.
  if ((typeof id === 'string' || typeof id === 'number') && !('id' in out)) out.id = id;
  return out;
}

export function geoBytes(collection: GeoFeatureCollection): number {
  return new TextEncoder().encode(JSON.stringify(collection)).length;
}

/** Membaca teks GeoJSON (FeatureCollection, Feature, atau geometri Polygon/MultiPolygon). */
export function parseGeoJson(text: string, fileBytes = new TextEncoder().encode(text).length): ParsedGeo {
  if (fileBytes > GEO_IMPORT_LIMIT) throw new GeoError('tooLarge', { size: fileBytes, limit: GEO_IMPORT_LIMIT });
  let raw: Json;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new GeoError('invalidJson', { message: e instanceof Error ? e.message : String(e) });
  }
  if (!isObj(raw)) throw new GeoError('notGeoJson');
  let features: Json[];
  if (raw.type === 'FeatureCollection' && Array.isArray(raw.features)) features = raw.features;
  else if (raw.type === 'Feature') features = [raw];
  else if (raw.type === 'Polygon' || raw.type === 'MultiPolygon') features = [{ type: 'Feature', properties: {}, geometry: raw }];
  else throw new GeoError('notGeoJson');
  if (features.length > GEO_MAX_FEATURES) throw new GeoError('tooManyFeatures', { count: features.length, limit: GEO_MAX_FEATURES });

  const skipped = { nonPolygon: 0, noGeometry: 0, invalidGeometry: 0 };
  const out: GeoFeature[] = [];
  const props: string[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    if (!isObj(f) || f.type !== 'Feature') {
      skipped.invalidGeometry++;
      continue;
    }
    const geometry = geometryOf(f.geometry);
    if (geometry === null) skipped.noGeometry++;
    else if (geometry === 'nonPolygon') skipped.nonPolygon++;
    else if (geometry === 'invalid') skipped.invalidGeometry++;
    else {
      const properties = cleanProperties(f.properties, f.id);
      for (const k of Object.keys(properties)) {
        if (!seen.has(k)) {
          seen.add(k);
          props.push(k);
        }
      }
      out.push({ type: 'Feature', properties, geometry });
    }
  }
  if (!out.length) throw new GeoError('noPolygons', { ...skipped });
  const collection: GeoFeatureCollection = { type: 'FeatureCollection', features: out };
  return { collection, properties: props, bytes: geoBytes(collection), skipped };
}

/** Validasi struktural GeoJSON yang tersimpan di laporan (sudah dirapikan saat impor). */
export function isGeoCollection(v: Json): v is GeoFeatureCollection {
  if (!isObj(v) || v.type !== 'FeatureCollection' || !Array.isArray(v.features)) return false;
  return v.features.every((f) => {
    if (!isObj(f) || f.type !== 'Feature' || !isObj(f.properties)) return false;
    const g = geometryOf(f.geometry);
    return g !== null && g !== 'nonPolygon' && g !== 'invalid';
  });
}

// -----------------------------------------------------------------------------
// Pencocokan lokasi

/**
 * Kunci pencocokan: teks dinormalisasi (NFKC), spasi di tepi dibuang dan spasi ganda dirapatkan,
 * tidak peka huruf besar/kecil. Angka dicocokkan lewat bentuk teksnya (11 = "11", tetapi
 * "011" ≠ 11 karena kode berawalan nol berbeda). BLANK dan teks kosong tidak pernah cocok.
 */
export function geoKey(v: Scalar | GeoProperty | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  return s === '' ? null : s;
}

export interface GeoMatch {
  /** Indeks baris data per fitur (null bila fitur tanpa data atau konflik). */
  featureRow: Array<number | null>;
  featureState: Array<'matched' | 'noData' | 'conflict'>;
  /** Baris data yang lokasinya tidak ada di peta. */
  unmatchedRows: number[];
  /** Beberapa baris data yang sama setelah dinormalisasi (mis. "Bali" dan "BALI"): tidak diwarnai. */
  conflicts: Array<{ key: string; rows: number[] }>;
  /** Kunci yang dipakai lebih dari satu fitur (semua fitur itu memakai nilai yang sama). */
  sharedFeatureKeys: Array<{ key: string; features: number[] }>;
  matchedRows: number;
}

export function matchGeo(collection: GeoFeatureCollection, property: string, dataKeys: Scalar[]): GeoMatch {
  const byKey = new Map<string, number[]>();
  dataKeys.forEach((v, i) => {
    const k = geoKey(v);
    if (k === null) return;
    const list = byKey.get(k);
    if (list) list.push(i);
    else byKey.set(k, [i]);
  });
  const featuresByKey = new Map<string, number[]>();
  const featureRow: Array<number | null> = [];
  const featureState: GeoMatch['featureState'] = [];
  const usedRows = new Set<number>();
  collection.features.forEach((f, fi) => {
    const k = geoKey(f.properties[property]);
    const rows = k === null ? undefined : byKey.get(k);
    if (k !== null) featuresByKey.set(k, [...(featuresByKey.get(k) ?? []), fi]);
    if (!rows) {
      featureRow.push(null);
      featureState.push('noData');
    } else if (rows.length > 1) {
      featureRow.push(null);
      featureState.push('conflict');
      rows.forEach((r) => usedRows.add(r));
    } else {
      featureRow.push(rows[0]!);
      featureState.push('matched');
      usedRows.add(rows[0]!);
    }
  });
  const unmatchedRows = dataKeys.map((_, i) => i).filter((i) => !usedRows.has(i));
  const conflicts = [...byKey.entries()].filter(([k, rows]) => rows.length > 1 && featuresByKey.has(k)).map(([key, rows]) => ({ key, rows }));
  const sharedFeatureKeys = [...featuresByKey.entries()].filter(([, fs]) => fs.length > 1).map(([key, features]) => ({ key, features }));
  const matchedRows = new Set(featureRow.filter((r): r is number => r !== null)).size;
  return { featureRow, featureState, unmatchedRows, conflicts, sharedFeatureKeys, matchedRows };
}

/** Jumlah nilai data (unik) yang cocok dengan setiap properti. */
export function propertyMatchCounts(collection: GeoFeatureCollection, properties: string[], dataKeys: Scalar[]): Map<string, number> {
  const keys = new Set(dataKeys.map(geoKey).filter((k): k is string => k !== null));
  const out = new Map<string, number>();
  for (const p of properties) {
    const featureKeys = new Set(collection.features.map((f) => geoKey(f.properties[p])).filter((k): k is string => k !== null));
    let n = 0;
    for (const k of keys) if (featureKeys.has(k)) n++;
    out.set(p, n);
  }
  return out;
}

const NAME_HINTS = ['nama', 'name', 'nm', 'wilayah', 'region', 'provinsi', 'province'];

/**
 * Properti bawaan: yang paling banyak cocok dengan lokasi data; bila tidak ada yang cocok (atau
 * data belum ada), properti bernama seperti "nama"/"name", lalu properti teks pertama.
 */
export function suggestProperty(collection: GeoFeatureCollection, properties: string[], dataKeys: Scalar[]): string | undefined {
  const counts = propertyMatchCounts(collection, properties, dataKeys);
  let best: string | undefined;
  let bestN = 0;
  for (const p of properties) {
    const n = counts.get(p) ?? 0;
    if (n > bestN) [best, bestN] = [p, n];
  }
  if (best) return best;
  const hinted = properties.find((p) => NAME_HINTS.includes(p.toLowerCase()));
  if (hinted) return hinted;
  return properties.find((p) => collection.features.some((f) => typeof f.properties[p] === 'string')) ?? properties[0];
}

/** Nama tampilan fitur: nilai properti yang dicocokkan, atau nomor fitur. */
export function featureName(f: GeoFeature, property: string | undefined, index: number): string {
  const v = property ? f.properties[property] : undefined;
  return v === null || v === undefined || v === '' ? `#${index + 1}` : String(v);
}

/**
 * Skala aspek proyeksi lon/lat sederhana (equirectangular): cos(lintang tengah), sehingga bentuk
 * wilayah tidak gepeng atau memanjang. Koordinat di luar rentang derajat (mis. sudah
 * diproyeksikan) memakai 1.
 */
export function geoAspectScale(collection: GeoFeatureCollection, view?: [number, number, number, number] | null): number {
  if (view) return Math.max(0.2, Math.cos((((view[1] + view[3]) / 2) * Math.PI) / 180));
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const visit = (p: number[]) => {
    const [x, y] = p as [number, number];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const f of collection.features) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) for (const r of poly) for (const p of r) visit(p);
  }
  if (!(minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90)) return 1;
  return Math.max(0.2, Math.cos((((minY + maxY) / 2) * Math.PI) / 180));
}

/**
 * Kotak [barat, selatan, timur, utara] yang memuat wilayah-wilayah tertentu, dengan sedikit ruang di sekelilingnya. Pulau yang jauh
 * dan kecil (Hawaii, Réunion) tidak ikut menentukan, supaya petanya tidak menjadi seluruh dunia. Null bila tidak ada wilayahnya.
 */
export function focusBox(collection: GeoFeatureCollection, indexes: number[]): [number, number, number, number] | null {
  const out: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const i of indexes) {
    const g = collection.features[i]?.geometry;
    if (!g) continue;
    const parts = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((poly) => {
      const ring = poly[0] ?? [];
      const xs = ring.map((p) => p[0]!);
      const ys = ring.map((p) => p[1]!);
      const edge = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number];
      return { edge, size: (edge[2] - edge[0]) * (edge[3] - edge[1]) };
    });
    const largest = Math.max(...parts.map((p) => p.size));
    for (const { edge, size } of parts) {
      if (size < largest * 0.12) continue;
      out[0] = Math.min(out[0], edge[0]);
      out[1] = Math.min(out[1], edge[1]);
      out[2] = Math.max(out[2], edge[2]);
      out[3] = Math.max(out[3], edge[3]);
    }
  }
  if (!Number.isFinite(out[0])) return null;
  const [dx, dy] = [Math.max(3, (out[2] - out[0]) * 0.06), Math.max(3, (out[3] - out[1]) * 0.1)];
  return [Math.max(-180, out[0] - dx), Math.max(-90, out[1] - dy), Math.min(180, out[2] + dx), Math.min(90, out[3] + dy)];
}

export interface MapLabel {
  feature: number;
  /** Geseran dari tengah wilayahnya, dalam piksel. */
  offset: [number, number];
}

/**
 * Nama wilayah yang muat tanpa saling menutupi: yang nilainya terbesar lebih dulu, di tengah wilayahnya, lalu di atas, bawah,
 * kanan, atau kirinya. Yang tidak mendapat tempat tidak ditulis; namanya tetap ada di tooltip dan tabel.
 */
export function placeMapLabels(collection: GeoFeatureCollection, items: Array<{ feature: number; width: number; height: number }>, view: [number, number, number, number], area: { w: number; h: number }, aspect: number): MapLabel[] {
  const scale = Math.min(area.w / ((view[2] - view[0]) * aspect), area.h / (view[3] - view[1]));
  const taken: Array<[number, number, number, number]> = [];
  const out: MapLabel[] = [];
  for (const { feature, width, height } of items) {
    const box = focusBoxOf(collection, feature);
    if (!box) continue;
    const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    const at = [(cx - view[0]) * aspect * scale, (view[3] - cy) * scale];
    const half = [((box[2] - box[0]) * aspect * scale) / 2, ((box[3] - box[1]) * scale) / 2];
    const tries: Array<[number, number]> = [[0, 0], [0, -half[1]! - height / 2 - 2], [0, half[1]! + height / 2 + 2], [half[0]! + width / 2 + 4, 0], [-half[0]! - width / 2 - 4, 0]];
    for (const [dx, dy] of tries) {
      const rect: [number, number, number, number] = [at[0]! + dx - width / 2, at[1]! + dy - height / 2, at[0]! + dx + width / 2, at[1]! + dy + height / 2];
      if (rect[0] < 0 || rect[1] < 0 || rect[2] > area.w || rect[3] > area.h) continue;
      if (taken.some((o) => rect[0] < o[2] && rect[2] > o[0] && rect[1] < o[3] && rect[3] > o[1])) continue;
      taken.push(rect);
      out.push({ feature, offset: [dx, dy] });
      break;
    }
  }
  return out;
}

/** Kotak bagian utama satu wilayah, tanpa ruang di sekelilingnya. */
function focusBoxOf(collection: GeoFeatureCollection, index: number): [number, number, number, number] | null {
  const g = collection.features[index]?.geometry;
  if (!g) return null;
  let best: [number, number, number, number] | null = null;
  let size = -1;
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
    const ring = poly[0] ?? [];
    const edge: [number, number, number, number] = [Math.min(...ring.map((p) => p[0]!)), Math.min(...ring.map((p) => p[1]!)), Math.max(...ring.map((p) => p[0]!)), Math.max(...ring.map((p) => p[1]!))];
    const own = (edge[2] - edge[0]) * (edge[3] - edge[1]);
    if (own > size) [best, size] = [edge, own];
  }
  return best;
}

// -----------------------------------------------------------------------------
// Penyimpanan di laporan

/** GeoJSON yang isinya tidak dapat disimpan di laporan karena melebihi batas simpan. */
export function geoTooLargeToEmbed(geo: GeoAsset[]): GeoAsset[] {
  return geo.filter((g) => g.data && g.bytes > GEO_EMBED_LIMIT);
}

/** Metadata GeoJSON selalu disimpan; isinya hanya bila diminta dan tidak melebihi batas simpan. */
export function geoForFile(geo: GeoAsset[], embedGeo: boolean): GeoAsset[] {
  return geo.map(({ data, ...meta }) => (embedGeo && data && meta.bytes <= GEO_EMBED_LIMIT ? { ...meta, data } : meta));
}
