import { describe, expect, it } from 'vitest';
import { featureName, geoAspectScale, GEO_EMBED_LIMIT, geoForFile, GEO_IMPORT_LIMIT, GeoError, geoKey, geoTooLargeToEmbed, isGeoCollection, matchGeo, parseGeoJson, propertyMatchCounts, suggestProperty } from './geo';

const square = (x: number, y: number) => [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]];
const fc = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });
const feat = (properties: Record<string, unknown>, x = 0, extra: Record<string, unknown> = {}) => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Polygon', coordinates: square(x, 0) },
  ...extra,
});

describe('impor GeoJSON', () => {
  it('FeatureCollection: fitur poligon dipertahankan, fitur lain dilewati dan dihitung', () => {
    const text = fc([
      feat({ nama: 'Jawa', kode: 'JW', luas: 1 }),
      { type: 'Feature', properties: { nama: 'Titik' }, geometry: { type: 'Point', coordinates: [1, 2] } },
      { type: 'Feature', properties: { nama: 'Tanpa' }, geometry: null },
      { type: 'Feature', properties: { nama: 'Rusak' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], ['a', 1]]] } },
      { type: 'Feature', properties: { nama: 'Multi', info: { a: 1 } }, geometry: { type: 'MultiPolygon', coordinates: [square(2, 0), square(4, 0)] } },
    ]);
    const g = parseGeoJson(text);
    expect(g.collection.features).toHaveLength(2);
    expect(g.skipped).toEqual({ nonPolygon: 1, noGeometry: 1, invalidGeometry: 1 });
    expect(g.properties).toEqual(['nama', 'kode', 'luas', 'info']);
    // Properti bersarang disimpan sebagai teks JSON; koordinat tidak diubah.
    expect(g.collection.features[1]!.properties.info).toBe('{"a":1}');
    expect(g.collection.features[0]!.geometry.coordinates).toEqual(square(0, 0));
    expect(g.bytes).toBe(new TextEncoder().encode(JSON.stringify(g.collection)).length);
    expect(isGeoCollection(g.collection)).toBe(true);
  });

  it('Feature tunggal, geometri polos, dan id fitur sebagai properti', () => {
    expect(parseGeoJson(JSON.stringify(feat({ a: 1 }, 0, { id: 'K01' }))).collection.features[0]!.properties).toEqual({ a: 1, id: 'K01' });
    expect(parseGeoJson(JSON.stringify({ type: 'Polygon', coordinates: square(0, 0) })).collection.features).toHaveLength(1);
  });

  it('galat yang jelas', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return e instanceof GeoError ? e.code : 'lain';
      }
      return null;
    };
    expect(code(() => parseGeoJson('{bukan json'))).toBe('invalidJson');
    expect(code(() => parseGeoJson('{"type":"Topology"}'))).toBe('notGeoJson');
    expect(code(() => parseGeoJson(fc([{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }])))).toBe('noPolygons');
    expect(code(() => parseGeoJson('{}', GEO_IMPORT_LIMIT + 1))).toBe('tooLarge');
  });
});

describe('pencocokan lokasi', () => {
  const geo = parseGeoJson(
    fc([
      feat({ nama: 'Jawa', kode: 'JW' }, 0),
      feat({ nama: 'SUMATERA', kode: 'SM' }, 2),
      feat({ nama: 'Bali & Nusa Tenggara', kode: 11 }, 4),
      feat({ nama: 'Papua', kode: 'PP' }, 6),
      feat({ nama: 'Papua', kode: 'PB' }, 8),
    ]),
  ).collection;

  it('kunci: tidak peka huruf besar/kecil, spasi dirapikan, angka lewat bentuk teks', () => {
    expect(geoKey('  Bali   &  NUSA Tenggara ')).toBe('bali & nusa tenggara');
    expect(geoKey(11)).toBe(geoKey('11'));
    expect(geoKey('011')).not.toBe(geoKey(11));
    expect(geoKey(null)).toBeNull();
    expect(geoKey('  ')).toBeNull();
  });

  it('lokasi cocok, lokasi data tidak cocok, dan fitur tanpa data', () => {
    const data = ['jawa', 'Sumatera', 'Kalimantan', null, 'bali & nusa tenggara'];
    const m = matchGeo(geo, 'nama', data);
    expect(m.featureRow).toEqual([0, 1, 4, null, null]);
    expect(m.featureState).toEqual(['matched', 'matched', 'matched', 'noData', 'noData']);
    expect(m.unmatchedRows).toEqual([2, 3]);
    expect(m.matchedRows).toBe(3);
    expect(m.sharedFeatureKeys).toEqual([{ key: 'papua', features: [3, 4] }]);
  });

  it('lokasi data ganda setelah normalisasi menjadi konflik (tidak diwarnai)', () => {
    const m = matchGeo(geo, 'nama', ['Jawa', 'JAWA', 'Papua']);
    expect(m.featureState).toEqual(['conflict', 'noData', 'noData', 'matched', 'matched']);
    expect(m.conflicts).toEqual([{ key: 'jawa', rows: [0, 1] }]);
    expect(m.unmatchedRows).toEqual([]);
    // Dua fitur bernama sama memakai baris data yang sama.
    expect(m.featureRow).toEqual([null, null, null, 2, 2]);
  });

  it('kode angka cocok dengan properti angka; saran properti memilih kecocokan terbanyak', () => {
    expect(matchGeo(geo, 'kode', [11, 'jw']).featureRow).toEqual([1, null, 0, null, null]);
    const props = ['nama', 'kode'];
    expect([...propertyMatchCounts(geo, props, ['JW', 'SM', 'Jawa'])]).toEqual([
      ['nama', 1],
      ['kode', 2],
    ]);
    expect(suggestProperty(geo, props, ['JW', 'SM', 'Jawa'])).toBe('kode');
    expect(suggestProperty(geo, props, [])).toBe('nama');
    expect(featureName(geo.features[2]!, 'nama', 2)).toBe('Bali & Nusa Tenggara');
    expect(featureName(geo.features[2]!, 'tidakada', 2)).toBe('#3');
  });
});

describe('aspek peta', () => {
  it('cos(lintang tengah) untuk koordinat derajat; 1 untuk koordinat terproyeksi', () => {
    const at = (lat: number) =>
      parseGeoJson(JSON.stringify({ type: 'Polygon', coordinates: [[[10, lat - 1], [12, lat - 1], [12, lat + 1], [10, lat + 1], [10, lat - 1]]] })).collection;
    expect(geoAspectScale(at(0))).toBeCloseTo(1, 6);
    expect(geoAspectScale(at(60))).toBeCloseTo(0.5, 6);
    const projected = parseGeoJson(JSON.stringify({ type: 'Polygon', coordinates: [[[500000, 9000000], [600000, 9000000], [600000, 9100000], [500000, 9000000]]] })).collection;
    expect(geoAspectScale(projected)).toBe(1);
  });
});

describe('GeoJSON di berkas laporan', () => {
  const data = parseGeoJson(fc([feat({ nama: 'A' })])).collection;
  const small = { id: 'a', name: 'A', fileName: 'a.geojson', bytes: 100, featureCount: 1, properties: ['nama'], data };
  const big = { ...small, id: 'b', fileName: 'b.geojson', bytes: GEO_EMBED_LIMIT + 1 };
  const atLimit = { ...small, id: 'c', bytes: GEO_EMBED_LIMIT };
  const missing = { id: 'd', name: 'D', fileName: 'd.geojson', bytes: 10, featureCount: 1, properties: [] };

  it('isi disimpan sampai batas (inklusif); yang melebihi batas hanya metadata', () => {
    const out = geoForFile([small, big, atLimit, missing], true);
    expect(out.map((g) => 'data' in g)).toEqual([true, false, true, false]);
    expect(out[1]).toEqual({ id: 'b', name: 'A', fileName: 'b.geojson', bytes: GEO_EMBED_LIMIT + 1, featureCount: 1, properties: ['nama'] });
    expect(geoTooLargeToEmbed([small, big, atLimit, missing]).map((g) => g.id)).toEqual(['b']);
  });

  it('tanpa opsi simpan GeoJSON: hanya metadata', () => {
    expect(geoForFile([small], false)).toEqual([{ id: 'a', name: 'A', fileName: 'a.geojson', bytes: 100, featureCount: 1, properties: ['nama'] }]);
  });
});
