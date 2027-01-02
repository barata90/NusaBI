import { columnRefText } from '../engine/measure/compiler';
import { makeSqlTableName, quoteIdent, quoteString } from '../engine/sql';
import { CALENDAR_TEXT } from '../engine/transform/calendar';
import { materializeTable, physicalNames, separateRaw, type MaterializeEngine } from '../engine/transform/materialize';
import type { TransformStep } from '../engine/transform/types';
import { findAmbiguity } from '../model/graph';
import type { Measure, ModelSnapshot, Relationship, TableMeta } from '../model/types';
import type { Scalar } from '../model/filters';
import { filtersForVisual } from '../report/filterContext';
import type { Page, ThemeSettings, VisualOptions } from '../report/types';
import { formatValue } from '../visuals/format';
import { VisualQueryBuilder } from '../visuals/query';
import { buildCatalog, dimensionsFor, humanName, type Catalog, type DimensionCandidate } from './catalog';
import { design, factsOf, type DateColumns, type Design, type Note } from './design';
import { low } from './phrases';
import { naturalOrder, orderExpression } from './orders';
import { findLinks, profileData, reachable, type DataProfile, type Link } from './profile';
import { readPrompt, type Reading } from './read';
import type { Lang } from './words';

/**
 * Dari prompt menjadi dashboard: membaca datanya, menghubungkan tabelnya, membuat tabel tanggal, membaca promptnya, lalu
 * merancang halamannya. Semuanya berjalan di browser tanpa model bahasa dan tanpa mengirim apa pun. Modul ini tidak menyentuh
 * laporan yang terbuka; hasilnya diterapkan oleh src/app/composer.ts.
 */

export interface ComposeInput {
  engine: MaterializeEngine;
  model: ModelSnapshot;
  prompt: string;
  /** Bahasa antarmuka; prompt yang bahasanya jelas memakai bahasanya sendiri. */
  lang: Lang;
  currency?: string;
  newId(prefix: string): string;
  /** Menambah ke halaman yang sedang terbuka, bukan membuat dashboard baru. */
  addTo?: { yearSlicer?: string };
  /** Setiap tabel yang dibuat atau diubah, supaya dapat dibuang bila langkah sesudahnya gagal. */
  onTable?(sqlName: string): void;
  /** Peta bawaan: mencari yang cocok dengan isi sebuah kolom. */
  findMap?(values: string[]): Promise<{ geoId: string; property: string } | null>;
}

export interface Composition {
  reading: Reading;
  /** Seluruh tabel model sesudahnya: yang lama (kolomnya dapat bertambah) dan yang baru. */
  tables: TableMeta[];
  created: string[];
  relationships: Relationship[];
  measures: Measure[];
  pages: Page[];
  theme: Partial<ThemeSettings>;
  notes: Note[];
  /** Angka di kalimat pembuka dihitung dari seluruh data pada saat dashboard dibuat. */
  geoId?: string;
  design: Design;
}

const say = (lang: Lang, en: string, id: string) => (lang === 'id' ? id : en);

export async function compose(input: ComposeInput): Promise<Composition> {
  const { engine, newId } = input;
  let tables = [...input.model.tables];
  const created: string[] = [];
  const notes: Note[] = [];
  let relationships = [...input.model.relationships];
  const added: Relationship[] = [];
  const name = (id: string) => tables.find((t) => t.id === id)?.name ?? id;

  const link = (l: Pick<Link, 'fromTableId' | 'fromColumn' | 'toTableId' | 'toColumn'>): boolean => {
    if (relationships.some((r) => r.fromTableId === l.fromTableId && r.toTableId === l.toTableId && r.active)) return false;
    const r: Relationship = { id: newId('rel'), fromTableId: l.fromTableId, fromColumn: l.fromColumn, toTableId: l.toTableId, toColumn: l.toColumn, active: true };
    if (findAmbiguity(tables, [...relationships, r])) return false;
    relationships = [...relationships, r];
    added.push(r);
    return true;
  };
  const addTable = async (meta: Omit<TableMeta, 'id' | 'sqlName' | 'columns' | 'rowCount'>): Promise<TableMeta | null> => {
    const draft: TableMeta = { ...meta, id: newId('tbl'), name: uniqueTable(meta.name, tables), sqlName: '', columns: [], rowCount: 0 };
    draft.sqlName = makeSqlTableName(draft.name, physicalNames(tables));
    const outcome = await materializeTable(engine, draft, tables);
    if (outcome.sourceError || outcome.patch.stepIssues?.length) {
      await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(draft.sqlName)}`);
      return null;
    }
    const table = { ...draft, ...outcome.patch };
    input.onTable?.(table.sqlName);
    tables = [...tables, table];
    created.push(table.id);
    return table;
  };

  // 1. Tahun dan bulan tanpa tanggal: dibuatkan kolom tanggalnya.
  let profile = await profileData(engine, { tables, relationships });
  for (const t of profile.tables) {
    if (t.kind !== 'fact' || t.columns.some((c) => c.role === 'date')) continue;
    const year = t.columns.find((c) => c.role === 'year');
    if (!year || t.columns.some((c) => c.role === 'period') || year.distinct < 2) continue;
    const month = t.columns.find((c) => c.role === 'month');
    const column = say(input.lang, 'Period', 'Periode');
    if (t.columns.some((c) => c.name.toLowerCase() === column.toLowerCase())) continue;
    tables = await withStep(engine, tables, t.id, { id: newId('step'), enabled: true, kind: 'addColumn', name: column, expression: `DATE([${year.name}], ${month ? `[${month.name}]` : '1'}, 1)` });
  }
  if (tables.some((t, i) => t !== input.model.tables[i])) profile = await profileData(engine, { tables, relationships });

  // 2. Hubungan yang terlihat dari nama dan isi kolomnya.
  const first = buildCatalog(profile, { lang: input.lang, currency: input.currency, existing: input.model.measures });
  const draft = readPrompt(input.prompt, first, input.lang);
  const lang = draft.lang;
  for (const wish of draft.links) {
    const made = await linkAsked(engine, tables, profile, wish.tables, wish.via);
    if (made && link(made)) continue;
    const [a, b] = wish.tables;
    if (!relationships.some((r) => (r.fromTableId === a && r.toTableId === b) || (r.fromTableId === b && r.toTableId === a)))
      notes.push({ kind: 'skipped', text: say(lang, `${name(a)} and ${name(b)} could not be connected: one of the two columns must have a different value in every row.`, `${name(a)} dan ${name(b)} tidak dapat dihubungkan: salah satu dari kedua kolomnya harus berisi nilai yang berbeda di setiap baris.`) });
  }
  for (const l of await findLinks(engine, { tables, relationships }, profile)) link(l);

  // 3. Tabel tanggal, dan hubungannya dengan setiap tabel kejadian.
  profile = await profileData(engine, { tables, relationships });
  let catalog = buildCatalog(profile, { lang, currency: input.currency, existing: input.model.measures });
  let reading = readPrompt(input.prompt, catalog, input.lang);
  let dates = datesOf(tables, profile);
  const used = usedFacts(reading, catalog);
  if (!dates) {
    const time = [...used, ...catalog.facts.map((f) => f.id)].map((id) => catalog.times.get(id)).find((x) => x && x.days >= 20);
    if (time) {
      const made = await addCalendar(addTable, time, lang, newId);
      if (made) {
        dates = calendarOf(made, lang, time.min, time.max);
        notes.push({ kind: 'table', text: say(lang, `A date table was made from ${columnRefText(name(time.tableId), time.column)}, so that years and months can be compared.`, `Tabel tanggal dibuat dari ${columnRefText(name(time.tableId), time.column)}, supaya tahun dan bulan dapat dibandingkan.`) });
      }
    }
  }
  if (dates) {
    for (const f of catalog.facts) {
      const time = catalog.times.get(f.id);
      const column = tables.find((t) => t.id === f.id)?.columns.find((c) => c.name === time?.column);
      if (time && column?.dataType === 'date' && f.id !== dates.tableId) link({ fromTableId: f.id, fromColumn: time.column, toTableId: dates.tableId, toColumn: dates.date });
    }
  }

  // 4. Kelompok yang dipakai bersama oleh dua tabel kejadian tetapi belum punya tabelnya sendiri.
  profile = await profileData(engine, { tables, relationships });
  catalog = buildCatalog(profile, { lang, currency: input.currency, existing: input.model.measures });
  reading = readPrompt(input.prompt, catalog, input.lang);
  for (const need of sharedNeeds(reading, catalog, relationships)) {
    const base = need.holders.map((h) => profile.tables.find((t) => t.id === h.tableId)!.columns.find((c) => c.name === h.column)!).sort((a, b) => b.distinct - a.distinct)[0]!;
    const title = lang === 'id' ? need.dimension.name.id : need.dimension.plural.en.charAt(0).toUpperCase() + need.dimension.plural.en.slice(1);
    const table = await addTable({
      name: title,
      source: { format: 'derived', fileName: '', baseTableId: base.tableId },
      steps: [
        { id: newId('step'), enabled: true, kind: 'selectColumns', columns: [base.name] },
        { id: newId('step'), enabled: true, kind: 'removeRows', mode: 'blankInColumns', columns: [base.name] },
        { id: newId('step'), enabled: true, kind: 'removeDuplicates', columns: [base.name] },
      ] as TransformStep[],
    });
    if (!table) continue;
    for (const h of need.holders) link({ fromTableId: h.tableId, fromColumn: h.column, toTableId: table.id, toColumn: base.name });
    notes.push({ kind: 'table', text: say(lang, `A table of ${need.dimension.plural.en} was made, because ${need.holders.map((h) => name(h.tableId)).join(' and ')} both use them.`, `Tabel ${low(need.dimension.name.id)} dibuat, karena dipakai bersama oleh ${need.holders.map((h) => name(h.tableId)).join(' dan ')}.`) });
  }
  if (created.length || added.length) {
    profile = await profileData(engine, { tables, relationships });
    catalog = buildCatalog(profile, { lang, currency: input.currency, existing: input.model.measures });
    reading = readPrompt(input.prompt, catalog, input.lang);
  }
  adjust(reading, catalog, relationships);

  // Nilai yang punya urutan alami (pagi, siang, malam; rendah, sedang, tinggi) diurutkan menurut urutannya, bukan abjad.
  const ordered = new Set<string>();
  for (const d of catalog.dimensions) {
    if (d.column.role !== 'category' || d.column.distinct < 3 || d.column.distinct > 12 || d.column.values.length < d.column.distinct) continue;
    const order = naturalOrder(d.column.values.map((v) => String(v.value)));
    const table = tables.find((t) => t.id === d.tableId)!;
    if (!order || table.sortBy?.[d.column.name] || !(reading.asks.some((a) => a.by.includes(d.key)) || !reading.grounded || d.weight > 50)) continue;
    const column = say(lang, `${d.column.name}_order`, `urutan_${d.column.name}`);
    if (table.columns.some((c) => c.name.toLowerCase() === column.toLowerCase())) continue;
    tables = await withStep(engine, tables, d.tableId, { id: newId('step'), enabled: true, kind: 'addColumn', name: column, expression: orderExpression(d.column.name, order) });
    if (!tables.find((t) => t.id === d.tableId)!.columns.some((c) => c.name === column)) continue;
    tables = tables.map((t) => (t.id === d.tableId ? { ...t, sortBy: { ...t.sortBy, [d.column.name]: column }, hiddenColumns: [...new Set([...(t.hiddenColumns ?? []), column])] } : t));
    ordered.add(d.key);
  }

  // 5. Bahan khusus: tahapan corong, kolom sebaran, dan peta bawaan.
  const stages = await stagesFor(reading, catalog, lang, async (title, rows, columns) => {
    const sqlName = makeSqlTableName(title, physicalNames(tables));
    await engine.exec(`CREATE TABLE ${quoteIdent(sqlName)} AS SELECT * FROM (VALUES ${rows.map((r) => `(${quoteString(r)}, ${rows.indexOf(r) + 1})`).join(', ')}) AS v(${columns.map(quoteIdent).join(', ')})`);
    const table: TableMeta = {
      id: newId('tbl'),
      name: uniqueTable(title, tables),
      sqlName,
      columns: [
        { name: columns[0]!, sqlType: 'VARCHAR', dataType: 'text' },
        { name: columns[1]!, sqlType: 'INTEGER', dataType: 'integer' },
      ],
      rowCount: rows.length,
      source: { format: 'parquet', fileName: `${title}.parquet` },
      sortBy: { [columns[0]!]: columns[1]! },
    };
    input.onTable?.(sqlName);
    tables = [...tables, table];
    created.push(table.id);
    return table;
  });
  const bins = new Map<string, { tableId: string; column: string }>();
  for (const ask of reading.asks) {
    const c = ask.aims.includes('spread') ? catalog.measures.get(ask.measures[0] ?? '')?.column : undefined;
    if (!c || c.distinct <= 40 || typeof c.min !== 'number' || typeof c.max !== 'number') continue;
    const step = niceStep((c.max - c.min) / 24);
    const column = say(lang, `${c.name} (from)`, `${c.name} (mulai)`);
    tables = await withStep(engine, tables, c.tableId, { id: newId('step'), enabled: true, kind: 'addColumn', name: column, expression: `ROUNDDOWN([${c.name}] / ${step}, 0) * ${step}` });
    if (tables.find((t) => t.id === c.tableId)?.columns.some((x) => x.name === column)) bins.set(`${c.tableId}|${c.name}`, { tableId: c.tableId, column });
  }
  const levels = await levelsFor(engine, tables, reading, catalog, lang, async (tableId, column, expression) => {
    tables = await withStep(engine, tables, tableId, { id: newId('step'), enabled: true, kind: 'addColumn', name: column, expression });
    return tables.find((t) => t.id === tableId)!.columns.some((c) => c.name === column);
  });
  let geo: { dimension: string; geoId: string; property: string } | undefined;
  if (input.findMap) {
    const places = catalog.dimensions.filter((d) => ['country', 'province'].includes(d.concept ?? '') || /country|negara|provin|state|market/i.test(d.column.name)).filter((d) => d.column.distinct >= 3 && d.column.values.length);
    for (const d of places) {
      const found = await input.findMap(d.column.values.map((v) => String(v.value)));
      if (!found) continue;
      geo = { dimension: d.key, ...found };
      break;
    }
  }

  // Nama kolom yang enak dibaca di grafik dan tabel; rumusnya tetap memakai nama aslinya.
  tables = tables.map((t) => withLabels(t, catalog, lang, levels.labels.get(t.id)));

  // 6. Halaman dan measure.
  const model: ModelSnapshot = { ...input.model, tables, relationships };
  const out = design({ reading, catalog, model, relationships, dates, newId, stages, bins, geo, ordered, levels: levels.columns, addTo: input.addTo });
  const full: ModelSnapshot = { ...model, measures: [...model.measures, ...out.measures] };

  for (const r of added) notes.unshift({ kind: 'link', text: `${columnRefText(name(r.fromTableId), r.fromColumn)} → ${columnRefText(name(r.toTableId), r.toColumn)}` });
  if (reading.corrected.length) notes.push({ kind: 'typo', text: say(lang, `Read ${reading.corrected.map((c) => `“${c.from}” as “${c.to}”`).join(', ')}.`, `Dibaca: ${reading.corrected.map((c) => `“${c.from}” sebagai “${c.to}”`).join(', ')}.`) });
  const missed = reading.unknown.filter((w) => !reading.asks.some((a) => a.missing?.includes(w)));
  if (missed.length) notes.push({ kind: 'unknown', text: say(lang, `Not understood, and left out: ${missed.join(', ')}.`, `Tidak dimengerti dan dilewati: ${missed.join(', ')}.`) });
  if (!reading.grounded && !input.addTo) notes.push({ kind: 'hint', text: say(lang, 'The prompt names nothing that this data contains, so this is an overview of the most important numbers.', 'Prompt ini tidak menyebut apa pun yang ada di datanya, jadi ini ringkasan angka yang terpenting.') });

  await openSteps(engine, full, out);

  // 7. Kalimat pembuka dari temuan di datanya.
  if (out.headingId && out.main) {
    const body = await findings(engine, full, catalog, reading, out, dates, lang);
    const text = out.pages[0]!.visuals.find((v) => v.id === out.headingId)!;
    text.options = { text: { ...text.options.text, body } };
  }
  return {
    reading,
    tables,
    created,
    relationships: added,
    measures: out.measures,
    pages: out.pages,
    theme: { ...(reading.dark !== undefined ? { mode: reading.dark ? 'dark' : 'light' } : {}), ...(reading.palette ? { paletteId: reading.palette } : {}) },
    notes: [...notes, ...out.notes],
    ...(geo && out.pages.some((p) => p.visuals.some((v) => v.type === 'map')) ? { geoId: geo.geoId } : {}),
    design: out,
  };
}

function uniqueTable(name: string, tables: TableMeta[]): string {
  const taken = new Set(tables.map((t) => t.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
}

/** Menambah satu langkah ke sebuah tabel; bila langkahnya gagal, tabelnya tetap seperti semula. */
async function withStep(engine: MaterializeEngine, tables: TableMeta[], id: string, step: TransformStep): Promise<TableMeta[]> {
  const meta = tables.find((t) => t.id === id)!;
  const patch = await separateRaw(engine, meta, tables);
  const next: TableMeta = { ...meta, ...patch, steps: [...(meta.steps ?? []), step] };
  const list = tables.map((t) => (t.id === id ? next : t));
  const outcome = await materializeTable(engine, next, list);
  if (!outcome.sourceError && !outcome.patch.stepIssues?.length) return list.map((t) => (t.id === id ? { ...next, ...outcome.patch } : t));
  const back: TableMeta = { ...next, steps: meta.steps ?? [] };
  const undone = await materializeTable(engine, back, list);
  return tables.map((t) => (t.id === id ? { ...back, ...undone.patch } : t));
}

/** "claim_status" tampil sebagai "Claim status"; nama yang sudah diberi orang tidak diubah. */
function withLabels(t: TableMeta, catalog: Catalog, lang: Lang, more?: Map<string, string>): TableMeta {
  if (!catalog.profile.tables.some((p) => p.id === t.id && p.kind !== 'dates')) return t;
  const labels: Record<string, string> = { ...t.labels };
  for (const c of t.columns) {
    if (labels[c.name] || (t.hiddenColumns ?? []).includes(c.name)) continue;
    const d = catalog.dimensions.find((x) => x.tableId === t.id && x.column.name === c.name);
    const label = more?.get(c.name) ?? d?.name[lang] ?? humanName(c.name);
    if (label !== c.name) labels[c.name] = label;
  }
  return Object.keys(labels).length === Object.keys(t.labels ?? {}).length ? t : { ...t, labels };
}

/**
 * Angka di sekitar hasil yang ditanyakan (getaran, suhu, umur mesin) dibagi menjadi empat kelompok sama banyak, supaya "apa yang
 * membedakannya" juga menguji angka, bukan hanya kategori.
 */
async function levelsFor(engine: MaterializeEngine, tables: TableMeta[], reading: Reading, catalog: Catalog, lang: Lang, add: (tableId: string, column: string, expression: string) => Promise<boolean>): Promise<{ columns: Map<string, string[]>; labels: Map<string, Map<string, string>> }> {
  const columns = new Map<string, string[]>();
  const labels = new Map<string, Map<string, string>>();
  const names = lang === 'id' ? ['Seperempat terendah', 'Menengah bawah', 'Menengah atas', 'Seperempat tertinggi'] : ['Lowest quarter', 'Lower middle', 'Upper middle', 'Highest quarter'];
  for (const ask of reading.asks.filter((a) => a.aims.includes('why'))) {
    const outcome = catalog.measures.get(ask.measures[0] ?? '')?.column;
    if (!outcome || !['flag', 'average'].includes(outcome.role) || columns.has(outcome.tableId)) continue;
    const table = catalog.profile.tables.find((t) => t.id === outcome.tableId)!;
    const numbers = table.columns.filter((c) => c !== outcome && (c.role === 'average' || c.role === 'sum') && c.distinct > 11).slice(0, 6);
    for (const c of numbers) {
      const q = await engine.query(`SELECT ${[0.25, 0.5, 0.75].map((p) => `CAST(quantile_cont(${quoteIdent(c.name)}, ${p}) AS DOUBLE)`).join(', ')} FROM ${quoteIdent(tables.find((t) => t.id === table.id)!.sqlName)}`);
      const [a, b, d] = (q.rows[0] ?? []).map((v) => Number(Number(v).toPrecision(6)));
      if (![a, b, d].every(Number.isFinite) || !(a! < b! && b! < d!)) continue;
      const column = say(lang, `${c.name}_level`, `tingkat_${c.name}`);
      if (table.columns.some((x) => x.name === column)) continue;
      const ref = `[${c.name.replace(/]/g, ']]')}]`;
      if (!(await add(table.id, column, `IF(ISBLANK(${ref}), BLANK(), IF(${ref} <= ${a}, "${names[0]}", IF(${ref} <= ${b}, "${names[1]}", IF(${ref} <= ${d}, "${names[2]}", "${names[3]}"))))`))) continue;
      columns.set(table.id, [...(columns.get(table.id) ?? []), column]);
      labels.set(table.id, (labels.get(table.id) ?? new Map<string, string>()).set(column, humanName(c.name)));
    }
  }
  return { columns, labels };
}

const niceStep = (raw: number): number => {
  const k = 10 ** Math.floor(Math.log10(raw));
  const f = raw / k;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * k;
  return Number(step.toPrecision(3));
};

// -----------------------------------------------------------------------------
// Hubungan dan tanggal

/** Hubungan yang diminta di prompt; kolomnya dicari dari kata yang disebut, lalu dari nama yang paling mirip. */
async function linkAsked(engine: MaterializeEngine, tables: TableMeta[], profile: DataProfile, pair: [string, string], via: string[]): Promise<Link | null> {
  const [a, b] = pair.map((id) => profile.tables.find((t) => t.id === id)!);
  const score = (words: string[]) => (via.length ? words.filter((w) => via.includes(w)).length / Math.max(1, words.length) : 0);
  const candidates = [
    [a!, b!],
    [b!, a!],
  ].flatMap(([many, one]) =>
    one!.columns
      .filter((c) => c.unique)
      .flatMap((to) => many!.columns.filter((from) => from.dataType === to.dataType).map((from) => ({ from, to, score: score(from.words) + score(to.words) + (from.name.toLowerCase() === to.name.toLowerCase() ? 1 : 0) + (from.dimension && from.dimension === to.dimension ? 0.5 : 0) }))),
  );
  candidates.sort((x, y) => y.score - x.score);
  for (const c of candidates.filter((x) => x.score > 0).slice(0, 4)) {
    const sql = (id: string) => quoteIdent(tables.find((t) => t.id === id)!.sqlName);
    const [f, t] = [quoteIdent(c.from.name), quoteIdent(c.to.name)];
    const res = await engine.query(`SELECT count(f.${f}), count(o.k) FROM ${sql(c.from.tableId)} AS f LEFT JOIN (SELECT DISTINCT ${t} AS k FROM ${sql(c.to.tableId)}) AS o ON f.${f} = o.k`);
    const [filled, hit] = [Number(res.rows[0]?.[0] ?? 0), Number(res.rows[0]?.[1] ?? 0)];
    if (filled && hit) return { fromTableId: c.from.tableId, fromColumn: c.from.name, toTableId: c.to.tableId, toColumn: c.to.name, matched: hit / filled };
  }
  return null;
}

const EXTRA = {
  en: { monthStart: 'Month start', weekStart: 'Week start', yearQuarter: 'Year and quarter' },
  id: { monthStart: 'Awal bulan', weekStart: 'Awal minggu', yearQuarter: 'Tahun dan kuartal' },
} as const;

async function addCalendar(addTable: (m: Omit<TableMeta, 'id' | 'sqlName' | 'columns' | 'rowCount'>) => Promise<TableMeta | null>, time: { tableId: string; column: string }, lang: Lang, newId: (p: string) => string): Promise<TableMeta | null> {
  const c = CALENDAR_TEXT[lang].columns;
  const x = EXTRA[lang];
  const step = (name: string, expression: string) => ({ id: newId('step'), enabled: true, kind: 'addColumn', name, expression }) as TransformStep;
  return addTable({
    name: lang === 'id' ? 'Kalender' : 'Calendar',
    source: { format: 'calendar', fileName: '', calendar: { tableId: time.tableId, column: time.column, fullYears: false, locale: lang } },
    steps: [step(x.monthStart, `DATE([${c.year}], [${c.month}], 1)`), step(x.weekStart, `[${c.date}] - [${c.dayOfWeek}] + 1`), step(x.yearQuarter, `[${c.year}] & " Q" & [${c.quarter}]`)],
    dateTable: { column: c.date },
    sortBy: { [c.monthName]: c.month, [c.dayName]: c.dayOfWeek },
  });
}

function calendarOf(table: TableMeta, lang: Lang, start: string, end: string): DateColumns {
  const c = CALENDAR_TEXT[lang].columns;
  const x = EXTRA[lang];
  const has = (name: string) => (table.columns.some((y) => y.name === name) ? name : undefined);
  return { tableId: table.id, table: table.name, date: c.date, year: c.year, quarter: c.quarter, month: c.month, monthName: c.monthName, dayName: c.dayName, monthStart: has(x.monthStart), weekStart: has(x.weekStart), yearQuarter: has(x.yearQuarter), start, end };
}

/** Tabel tanggal yang sudah ada di model. */
export function datesOf(tables: TableMeta[], profile: DataProfile): DateColumns | undefined {
  const table = tables.find((t) => t.dateTable);
  if (!table) return undefined;
  const p = profile.tables.find((t) => t.id === table.id)!;
  const date = table.dateTable!.column;
  for (const lang of ['en', 'id'] as const) {
    const c = CALENDAR_TEXT[lang].columns;
    if (c.date === date && table.columns.some((x) => x.name === c.year)) {
      const own = p.columns.find((x) => x.name === date)!;
      return calendarOf(table, lang, String(own.min).slice(0, 10), String(own.max).slice(0, 10));
    }
  }
  const own = p.columns.find((x) => x.name === date)!;
  const text = (d: number) => p.columns.find((x) => x.dataType === 'text' && x.distinct === d);
  const sorted = (x: string | undefined) => (x && table.sortBy?.[x] ? x : undefined);
  return { tableId: table.id, table: table.name, date, year: p.columns.find((x) => x.role === 'year')?.name, month: p.columns.find((x) => x.role === 'month')?.name, monthName: sorted(text(12)?.name), dayName: sorted(text(7)?.name), start: String(own.min).slice(0, 10), end: String(own.max).slice(0, 10) };
}

// -----------------------------------------------------------------------------
// Mencocokkan permintaan dengan modelnya

function usedFacts(reading: Reading, catalog: Catalog): string[] {
  return [...new Set(reading.asks.flatMap((a) => a.measures).flatMap((k) => [...factsOf(catalog, k)]))];
}

/** Kelompok yang dapat membagi sebuah angka: terjangkau dari semua tabel kejadian di rumusnya. */
function allowed(catalog: Catalog, key: string, relationships: Relationship[]): DimensionCandidate[] {
  const facts = [...factsOf(catalog, key)];
  const reach = facts.map((f) => reachable(relationships, f));
  return catalog.dimensions.filter((d) => reach.every((r) => r.has(d.tableId)));
}

const likeness = (a: DimensionCandidate, b: DimensionCandidate): boolean => a.column.name.toLowerCase() === b.column.name.toLowerCase() || a.name.en.toLowerCase() === b.name.en.toLowerCase() || (!!a.concept && a.concept === b.concept && !['type', 'status', 'site', 'port'].includes(a.concept));

/**
 * Kelompok atau angka diganti padanannya bila yang disebut tidak terjangkau: kota toko, bukan kota gudang; waktu henti dari
 * tabel henti mesin, bukan dari tabel produksi, bila dibagi menurut penyebab.
 */
function adjust(reading: Reading, catalog: Catalog, relationships: Relationship[]): void {
  for (const ask of reading.asks) {
    const key = ask.measures[0];
    if (!key) continue;
    const can = allowed(catalog, key, relationships);
    ask.by = [...new Set(ask.by.map((k) => {
      if (can.some((d) => d.key === k)) return k;
      const wanted = catalog.dimensions.find((d) => d.key === k)!;
      return can.find((d) => likeness(d, wanted))?.key ?? k;
    }))];
    const lost = ask.by.find((k) => !can.some((d) => d.key === k));
    if (!lost) continue;
    // Angkanya tidak disebut di permintaan ini: dipilih yang dapat dibagi menurut kelompoknya.
    if (ask.inherited || !ask.measures.length) {
      const fit = [...catalog.measures.values()].filter((m) => m.key !== 'target' && ask.by.every((k) => allowed(catalog, m.key, relationships).some((d) => d.key === k))).sort((a, b) => b.weight + (b.additive ? 15 : 0) - a.weight - (a.additive ? 15 : 0))[0];
      if (fit) {
        ask.measures = [fit.key];
        continue;
      }
    }
    const base = key.split(/[@:]/)[0]!;
    const twin = [...catalog.measures.values()].find((m) => m.key !== key && (m.key.startsWith(`${base}@`) || m.key.startsWith(`${base}:`) || m.key === base) && allowed(catalog, m.key, relationships).some((d) => d.key === lost));
    if (twin) ask.measures = [twin.key, ...ask.measures.slice(1)];
  }
}

interface SharedNeed {
  dimension: DimensionCandidate;
  holders: Array<{ tableId: string; column: string }>;
}

/** Rasio dari dua tabel kejadian yang dibagi menurut kelompok yang ada di keduanya, tetapi belum punya tabel bersama. */
function sharedNeeds(reading: Reading, catalog: Catalog, relationships: Relationship[]): SharedNeed[] {
  const out: SharedNeed[] = [];
  const asks: Array<{ key: string; by: string[] }> = reading.asks.map((a) => ({ key: a.measures[0] ?? '', by: a.by }));
  // Rasio yang disebut juga perlu saringan bersama, walaupun tidak dibagi menurut kelompoknya.
  for (const ask of asks) {
    const facts = [...factsOf(catalog, ask.key)];
    if (facts.length < 2) continue;
    const can = allowed(catalog, ask.key, relationships);
    const wanted = ask.by.map((k) => catalog.dimensions.find((d) => d.key === k)).filter((d): d is DimensionCandidate => !!d);
    for (const d of wanted) {
      if (can.some((x) => likeness(x, d)) || out.some((x) => likeness(x.dimension, d))) continue;
      const holders = facts.map((f) => dimensionsFor(catalog, f).find((x) => likeness(x, d) && ['category', 'name'].includes(x.column.role)));
      if (holders.some((h) => !h)) continue;
      const unique = [...new Map(holders.map((h) => [h!.tableId, { tableId: h!.tableId, column: h!.column.name }])).values()];
      if (unique.length >= 2) out.push({ dimension: d, holders: unique });
    }
  }
  return out;
}

async function stagesFor(reading: Reading, catalog: Catalog, lang: Lang, make: (title: string, rows: string[], columns: [string, string]) => Promise<TableMeta>) {
  const ask = reading.asks.find((a) => (a.aims.includes('funnel') || a.shape === 'funnel') && a.measures.length > 1);
  if (!ask) return undefined;
  const columns: [string, string] = lang === 'id' ? ['Tahap', 'Urutan'] : ['Step', 'Order'];
  const table = await make(lang === 'id' ? 'Tahapan' : 'Steps', ask.measures.map((k) => catalog.measures.get(k)!.name[lang]), columns);
  return { tableId: table.id, table: table.name, name: columns[0], order: columns[1], keys: ask.measures };
}

/** Membuka uraian bertahap sampai langkah ketiga, mengikuti nilai terbesar di setiap langkah. */
async function openSteps(engine: MaterializeEngine, model: ModelSnapshot, out: Design): Promise<void> {
  const builder = new VisualQueryBuilder(model);
  for (const [page, v] of out.pages.flatMap((p) => p.visuals.map((x) => [p, x] as const))) {
    if (v.type !== 'breakdown') continue;
    const value = v.fields.values?.[0];
    const factors = (v.fields.category ?? []).slice(0, 3);
    if (value?.kind !== 'measure' || factors.length < 2) continue;
    try {
      const measure = builder.compile(builder.resolve(value));
      const steps: NonNullable<VisualOptions['breakdown']> = [];
      const picked = filtersForVisual(page, v, null, undefined, { reportFilters: out.filters });
      for (const [i, f] of factors.entries()) {
        if (f.kind !== 'column') break;
        if (i === factors.length - 1) {
          steps.push({ by: i });
          break;
        }
        const top = (await engine.query(builder.plan([builder.resolve(f)], [measure], picked, { sort: [{ kind: 'measure', index: 0, dir: 'desc' }], limit: 5 }).sql)).rows.find((r) => r[0] !== null && r[1] !== null);
        if (!top) break;
        steps.push({ by: i, value: top[0] as Scalar });
        picked.push({ target: { tableId: f.tableId, column: f.column }, predicate: { kind: 'in' as const, values: [top[0] as Scalar] } });
      }
      if (steps.length > 1) v.options = { ...v.options, breakdown: steps };
    } catch {
      // Uraiannya tetap dapat dibuka sendiri dari langkah pertama.
    }
  }
}

// -----------------------------------------------------------------------------
// Temuan untuk kalimat pembuka

/** Dua atau tiga kalimat yang benar untuk seluruh data: yang terbesar, yang paling berubah, dan bulan puncaknya. */
async function findings(engine: MaterializeEngine, model: ModelSnapshot, catalog: Catalog, reading: Reading, out: Design, dates: DateColumns | undefined, lang: Lang): Promise<string> {
  const { key, measure, dimensions } = out.main!;
  const c = catalog.measures.get(key)!;
  const builder = new VisualQueryBuilder(model);
  const locale = lang === 'id' ? 'id-ID' : 'en-US';
  const value = (v: unknown) => formatValue(typeof v === 'number' ? v : Number(v ?? 0), 'decimal', locale, measure.format);
  const compiled = builder.compile(builder.resolve({ kind: 'measure', measureId: measure.id }));
  const before = model.measures.find((m) => m.expression === `CALCULATE([${measure.name.replace(/]/g, ']]')}], SAMEPERIODLASTYEAR(${dates ? columnRefText(dates.table, dates.date) : ''}))`);
  // Kalimatnya memakai saringan yang sama dengan halamannya, termasuk tahun yang terpilih di tombolnya.
  const page = out.pages[0]!;
  const inPage = filtersForVisual(page, { id: '', type: 'card', layout: { x: 0, y: 0, w: 1, h: 1 }, fields: {}, options: {} }, null, undefined, { reportFilters: out.filters });
  const when = out.year ? (lang === 'id' ? ` pada ${out.year}` : ` in ${out.year}`) : reading.time?.kind === 'last' ? lastPhrase(reading.time.n, reading.time.unit, lang) : '';
  const lines: string[] = [];
  const rows = async (d: DimensionCandidate, measures = [compiled]) =>
    (await engine.query(builder.plan([builder.resolve({ kind: 'column', tableId: d.tableId, column: d.column.name })], measures, inPage, { sort: [{ kind: 'measure', index: 0, dir: 'desc' }], limit: 400 }).sql)).rows.filter((r) => r[0] !== null && r[1] !== null);
  try {
    const d = dimensions.find((x) => x.column.distinct >= 3 && x.column.distinct <= 60);
    if (d && c.additive) {
      const list = await rows(d);
      const total = list.reduce((n, r) => n + Number(r[1]), 0);
      const top = list[0];
      if (top && total > 0) {
        const share = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(Number(top[1]) / total);
        lines.push(lang === 'id' ? `${String(top[0])} menyumbang paling banyak${when}: ${value(top[1])}, atau ${share} dari ${low(measure.name)}.` : `${String(top[0])} contributed the most${when}: ${value(top[1])}, or ${share} of ${low(measure.name)}.`);
      }
    } else if (d) {
      const list = await rows(d);
      const [high, least] = [list[0], list[list.length - 1]];
      if (high && least && high !== least) lines.push(lang === 'id' ? `${measure.name}${when} tertinggi di ${String(high[0])} (${value(high[1])}) dan terendah di ${String(least[0])} (${value(least[1])}).` : `${measure.name}${when} was highest for ${String(high[0])} (${value(high[1])}) and lowest for ${String(least[0])} (${value(least[1])}).`);
    }
    if (before && out.year) {
      const past = builder.compile(builder.resolve({ kind: 'measure', measureId: before.id }));
      const e = dimensions.find((x) => x !== d && x.column.distinct >= 3 && x.column.distinct <= 60) ?? d;
      const list = e && c.additive ? (await rows(e, [compiled, past])).filter((r) => r[2] !== null && r[2] !== undefined).map((r) => ({ name: String(r[0]), change: Number(r[1]) - Number(r[2]) })) : [];
      list.sort((a, b) => b.change - a.change);
      const [best, worst] = [list[0], list[list.length - 1]];
      if (best && worst && best !== worst) {
        if (best.change > 0 && worst.change < 0) lines.push(lang === 'id' ? `Kenaikan terbesar dari tahun sebelumnya ada di ${best.name} (${value(best.change)}), dan penurunan terbesar di ${worst.name} (${value(-worst.change)}).` : `${best.name} gained the most on the year before (${value(best.change)}), and ${worst.name} lost the most (${value(-worst.change)}).`);
        else if (best.change > 0) lines.push(lang === 'id' ? `Kenaikan terbesar dari tahun sebelumnya ada di ${best.name} (${value(best.change)}).` : `${best.name} gained the most on the year before (${value(best.change)}).`);
        else if (worst.change < 0) lines.push(lang === 'id' ? `Semuanya turun dari tahun sebelumnya; yang terbesar di ${worst.name} (${value(-worst.change)}).` : `Everything fell on the year before; ${worst.name} fell the most (${value(-worst.change)}).`);
      }
    }
  } catch {
    // Kalimat pembuka hanyalah pelengkap; dashboardnya tetap jadi tanpa kalimat ini.
  }
  if (!lines.length && dates) lines.push(lang === 'id' ? `Data dari ${dateText(dates.start, locale)} sampai ${dateText(dates.end, locale)}.` : `Data from ${dateText(dates.start, locale)} to ${dateText(dates.end, locale)}.`);
  lines.push(lang === 'id' ? 'Klik bagian mana pun untuk menyaring halaman ini.' : 'Click any bar or point to filter this page.');
  return lines.join(' ');
}

const UNIT_NAMES = { day: ['hari', 'day', 'days'], week: ['minggu', 'week', 'weeks'], month: ['bulan', 'month', 'months'], quarter: ['kuartal', 'quarter', 'quarters'], year: ['tahun', 'year', 'years'] } as const;
const lastPhrase = (n: number, unit: keyof typeof UNIT_NAMES, lang: Lang) => (lang === 'id' ? ` dalam ${n} ${UNIT_NAMES[unit][0]} terakhir` : n === 1 ? ` in the last ${UNIT_NAMES[unit][1]}` : ` in the last ${n} ${UNIT_NAMES[unit][2]}`);

const dateText = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
