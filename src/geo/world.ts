import { fetchAgain } from '../engine/again';
import type { GeoAsset, GeoFeature, GeoFeatureCollection } from '../report/types';
import { focusBox, geoKey } from '../visuals/geo';

/**
 * Peta negara bawaan (public/geo/world.json, dari Natural Earth, domain publik). Nilai sebuah kolom dicocokkan dengan nama
 * negara dalam bahasa Inggris atau Indonesia, kode ISO dua dan tiga huruf, serta sebutan yang lazim.
 */
export const WORLD_URL = '/geo/world.json';

const ALIASES: Record<string, string> = {
  uae: 'AE', emirates: 'AE', usa: 'US', 'united states of america': 'US', amerika: 'US', uk: 'GB', 'great britain': 'GB', britain: 'GB', england: 'GB', 'britania raya': 'GB', ksa: 'SA',
  'south korea': 'KR', 'republic of korea': 'KR', korea: 'KR', 'korea, south': 'KR', 'north korea': 'KP', 'viet nam': 'VN', russia: 'RU', 'russian federation': 'RU', 'czech republic': 'CZ', czechia: 'CZ',
  'ivory coast': 'CI', "cote d'ivoire": 'CI', burma: 'MM', 'brunei darussalam': 'BN', laos: 'LA', 'lao pdr': 'LA', syria: 'SY', 'iran, islamic republic of': 'IR', 'timor leste': 'TL', 'east timor': 'TL', turkey: 'TR', turkiye: 'TR',
  'dr congo': 'CD', 'democratic republic of the congo': 'CD', 'republic of the congo': 'CG', 'hong kong': 'HK', macau: 'MO', macao: 'MO', tiongkok: 'CN', china: 'CN', cina: 'CN', taiwan: 'TW', palestine: 'PS', palestina: 'PS', 'cape verde': 'CV', swaziland: 'SZ', macedonia: 'MK',
};

let loading: Promise<GeoFeatureCollection> | null = null;

export function worldMap(): Promise<GeoFeatureCollection> {
  loading ??= fetchAgain(WORLD_URL).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json() as Promise<GeoFeatureCollection>;
  });
  loading.catch(() => (loading = null));
  return loading;
}

/** Negara yang dimaksud sebuah nilai: urutan fiturnya di peta, atau undefined. */
export function countryIndex(world: GeoFeatureCollection): (value: string) => number | undefined {
  const index = new Map<string, number>();
  const put = (name: unknown, i: number) => {
    const k = typeof name === 'string' ? geoKey(name) : null;
    if (k && !index.has(k)) index.set(k, i);
  };
  world.features.forEach((f, i) => {
    for (const p of ['name', 'nama', 'iso3', 'iso2']) put(f.properties[p], i);
  });
  for (const [name, iso] of Object.entries(ALIASES)) put(name, world.features.findIndex((f) => f.properties.iso2 === iso));
  return (value) => index.get(geoKey(value) ?? '');
}

const box = (f: GeoFeature): [number, number, number, number] => {
  const out: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates)
    for (const p of poly[0] ?? []) {
      out[0] = Math.min(out[0], p[0]!);
      out[1] = Math.min(out[1], p[1]!);
      out[2] = Math.max(out[2], p[0]!);
      out[3] = Math.max(out[3], p[1]!);
    }
  return out;
};

export interface PreparedMap {
  asset: GeoAsset;
  property: string;
}

/**
 * Peta yang siap dipakai untuk sebuah kolom: hanya negara di sekitar datanya, dengan sifat `place` berisi sebutan negara itu di
 * datanya sendiri ("UAE"). Null bila kurang dari tiga nilainya, atau kurang dari 60 persennya, adalah negara.
 */
export async function countryMap(values: string[], options: { id: string; lang: 'id' | 'en' }, load: () => Promise<GeoFeatureCollection> = worldMap): Promise<PreparedMap | null> {
  // Nama seperti "Online" atau "Store 12" tidak perlu memuat petanya.
  if (values.length < 3) return null;
  const world = await load();
  const find = countryIndex(world);
  const place = new Map<number, string>();
  let hits = 0;
  for (const v of values) {
    const i = find(v);
    if (i === undefined) continue;
    hits++;
    if (!place.has(i)) place.set(i, v);
  }
  if (place.size < 3 || hits / values.length < 0.6) return null;
  const view = focusBox(world, [...place.keys()]);
  const wide = !view || view[2] - view[0] > 200;
  const features = world.features.flatMap((f, i): GeoFeature[] => {
    if (!place.has(i) && !wide) {
      const [a, b, c, d] = box(f);
      if (c < view![0] || a > view![2] || d < view![1] || b > view![3]) return [];
    }
    return [{ ...f, properties: { ...f.properties, place: place.get(i) ?? (f.properties[options.lang === 'id' ? 'nama' : 'name'] ?? '') } }];
  });
  const data: GeoFeatureCollection = { type: 'FeatureCollection', features };
  return {
    asset: { id: options.id, name: options.lang === 'id' ? 'Negara di dunia' : 'Countries of the world', fileName: 'world.json', bytes: JSON.stringify(data).length, featureCount: features.length, properties: ['place', 'name', 'nama', 'iso2', 'iso3'], data },
    property: 'place',
  };
}
