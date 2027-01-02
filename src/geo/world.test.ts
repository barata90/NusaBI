import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GeoFeatureCollection } from '../report/types';
import { countryIndex, countryMap } from './world';

const world = JSON.parse(readFileSync(join(__dirname, '..', '..', 'public', 'geo', 'world.json'), 'utf8')) as GeoFeatureCollection;
const load = async () => world;

describe('peta negara bawaan', () => {
  it('mengenali nama Inggris dan Indonesia, kode ISO, dan sebutan yang lazim', () => {
    const find = countryIndex(world);
    const iso = (v: string) => world.features[find(v) ?? -1]?.properties.iso2;
    for (const [value, code] of [['Indonesia', 'ID'], ['Saudi Arabia', 'SA'], ['Arab Saudi', 'SA'], ['UAE', 'AE'], ['Uni Emirat Arab', 'AE'], ['US', 'US'], ['USA', 'US'], ['IDN', 'ID'], ['viet nam', 'VN'], ['Jepang', 'JP'], ['Jerman', 'DE'], ['Czechia', 'CZ'], ['Türkiye', 'TR']] as const)
      expect(iso(value), value).toBe(code);
    expect(find('Jakarta')).toBeUndefined();
    expect(world.features.every((f) => typeof f.properties.iso2 === 'string' && typeof f.properties.nama === 'string')).toBe(true);
  });

  it('menyiapkan peta di sekitar datanya dengan sebutan negara dari data itu sendiri', async () => {
    const made = await countryMap(['Indonesia', 'Malaysia', 'UAE', 'Saudi Arabia'], { id: 'geo_1', lang: 'en' }, load);
    expect(made!.property).toBe('place');
    const places = made!.asset.data!.features.map((f) => f.properties.place);
    expect(places).toEqual(expect.arrayContaining(['Indonesia', 'Malaysia', 'UAE', 'Saudi Arabia']));
    expect(made!.asset.data!.features.length).toBeLessThan(world.features.length);
  });

  it('kolom yang bukan negara tidak digambar sebagai peta', async () => {
    expect(await countryMap(['Online', 'In store'], { id: 'g', lang: 'en' }, load)).toBeNull();
    expect(await countryMap(['Jakarta', 'Bandung', 'Singapore', 'Dubai'], { id: 'g', lang: 'en' }, load)).toBeNull();
  });
});
