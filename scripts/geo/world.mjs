// Membuat public/geo/world.json: batas negara dari Natural Earth 1:50 juta (domain publik), lewat paket world-atlas.
// Paketnya hanya dibutuhkan saat membuat berkasnya, jadi tidak ada di package.json:
//   npm i --no-save world-atlas topojson-client topojson-simplify i18n-iso-countries
//   node scripts/geo/world.mjs [folder node_modules]
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.argv[2] ?? 'node_modules', 'x.js'));
const { feature } = require('topojson-client');
const { presimplify, simplify } = require('topojson-simplify');
const iso = require('i18n-iso-countries');
const names = Object.fromEntries(['en', 'id'].map((l) => [l, new Intl.DisplayNames([l], { type: 'region' })]));

const source = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
const full = feature(source, source.objects.countries).features;
const light = feature(simplify(presimplify(source), 0.035), source.objects.countries).features;

const round = (c) => (typeof c[0] === 'number' ? [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100] : c.map(round));
const area = (ring) => Math.abs(ring.reduce((n, p, i) => n + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0)) / 2;
const rings = (g) => (g ? (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) : []);
const dedupe = (ring) => ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1][0] || p[1] !== ring[i - 1][1]);

const features = [];
const used = new Set();
full.forEach((f, i) => {
  if (f.properties.name === 'Antarctica') return;
  const whole = rings(f.geometry);
  const size = whole.reduce((n, p) => n + area(p[0]), 0);
  // Negara kecil (Singapura, Bahrain, Malta) memakai bentuk aslinya; menyederhanakannya akan menghapusnya.
  const polygons = (size < 1.5 ? whole : rings(light[i].geometry))
    .map((p) => p.map((r) => dedupe(round(r))).filter((r) => r.length >= 4))
    .filter((p) => p.length && (size < 1.5 || area(p[0]) > 0.02 || p === whole[0]));
  if (!polygons.length) return console.warn('dilewati:', f.properties.name);
  // Wilayah luar yang memakai kode negara induknya tetap punya namanya sendiri.
  const code = f.id ? iso.numericToAlpha2(f.id) : f.properties.name === 'Kosovo' ? 'XK' : undefined;
  const iso2 = code && !used.has(code) ? code : undefined;
  if (iso2) used.add(iso2);
  features.push({
    type: 'Feature',
    properties: { ...(iso2 ? { iso2, iso3: iso.alpha2ToAlpha3(iso2) ?? 'XKX', name: names.en.of(iso2), nama: names.id.of(iso2) } : { iso2: '', iso3: '', name: f.properties.name, nama: f.properties.name }) },
    geometry: polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons },
  });
});
const text = JSON.stringify({ type: 'FeatureCollection', features });
writeFileSync(new URL('../../public/geo/world.json', import.meta.url), text);
console.log(`${features.length} negara, ${Math.round(text.length / 1024)} KB`);
