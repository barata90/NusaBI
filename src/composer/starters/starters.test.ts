import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { csvOf, STARTERS, starterById } from '.';
import type { StarterTable } from './kit';
import { STARTER_LIST } from './list';

/** Data contoh: selalu sama setiap kali dibuat, dan angka di keterangannya memang angka di datanya. */

const build = (id: string, lang: 'en' | 'id' = 'en') => starterById(id)!.build(lang);
const table = (tables: StarterTable[], name: string) => tables.find((t) => t.name === name)!;
const count = (t: StarterTable, column: string) => new Set(t.rows.map((r) => r[t.columns.indexOf(column)])).size;

describe('data contoh', () => {
  it.each(STARTERS.map((s) => s.id))('%s: dua bahasa, baris sama banyak, dan hasilnya selalu sama', (id) => {
    const [en, again, indo] = [build(id), build(id), build(id, 'id')];
    expect(en.map(csvOf)).toEqual(again.map(csvOf));
    expect(indo.map((t) => t.rows.length)).toEqual(en.map((t) => t.rows.length));
    expect(indo.map((t) => t.columns.length)).toEqual(en.map((t) => t.columns.length));
    expect(indo.map((t) => t.name)).not.toEqual(en.map((t) => t.name));
    for (const t of [...en, ...indo]) {
      expect(new Set(t.columns).size).toBe(t.columns.length);
      expect(t.rows.every((r) => r.length === t.columns.length)).toBe(true);
      expect(t.rows.length).toBeGreaterThan(0);
    }
  });

  it('angka di keterangannya cocok dengan datanya', () => {
    const retail = build('retail');
    expect(table(retail, 'Stores').rows).toHaveLength(10);
    expect(new Set(table(retail, 'Sales').rows.map((r) => String(r[table(retail, 'Sales').columns.indexOf('sale_date')]).slice(0, 4))).size).toBe(3);
    const campaigns = build('marketing').find((t) => t.columns.includes('campaign_id') && t.columns.includes('objective'))!;
    expect(campaigns.rows).toHaveLength(36);
    expect(count(campaigns, 'market')).toBe(6);
    const factory = build('factory');
    expect(table(factory, 'Machines').rows).toHaveLength(8);
    expect(count(table(factory, 'Production'), 'line')).toBe(3);
    const pumps = table(build('equipment'), 'Equipment');
    expect(pumps.rows).toHaveLength(60);
    expect(count(pumps, 'plant')).toBe(4);
    const voyages = table(build('shipping'), 'Voyages');
    expect(voyages.rows).toHaveLength(2819);
    expect(count(voyages, 'vessel')).toBe(14);
    expect(count(voyages, 'route')).toBe(9);
    expect(table(build('safety'), 'Sites').rows).toHaveLength(6);
    const claims = build('claims');
    expect(table(claims, 'Claims').rows).toHaveLength(14_617);
    expect(table(claims, 'Policies').rows).toHaveLength(3500);
    const survey = build('survey')[0]!;
    expect(survey.rows).toHaveLength(4800);
    expect(count(survey, 'country')).toBe(4);
  });

  it('setiap data contoh punya pratinjau dalam dua bahasa di public/starters', () => {
    const files = new Set(readdirSync(join(__dirname, '..', '..', '..', 'public', 'starters')));
    for (const s of STARTER_LIST) for (const lang of ['en', 'id']) expect(files.has(`${s.id}-${lang}.webp`), `${s.id}-${lang}`).toBe(true);
    expect(files.size).toBe(STARTER_LIST.length * 2);
  });

  it('keterangan dan pembuat datanya memakai daftar yang sama', () => {
    expect(STARTERS.map((s) => s.id)).toEqual(STARTER_LIST.map((s) => s.id));
    const source = readFileSync(join(__dirname, 'list.ts'), 'utf8');
    expect(source).not.toMatch(/—/);
  });
});
