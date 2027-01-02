/**
 * Proyek Power BI (.pbip) dari sebuah laporan NusaBI: model semantik dalam TMDL, halaman dalam PBIR, dan data sebagai CSV.
 * Semuanya teks biasa, sehingga dapat dibaca, dibandingkan di Git, dan dibuka di Power BI Desktop.
 *
 * Rumus ditulis apa adanya, karena bahasa measure NusaBI mengikuti DAX (perbedaannya ada di docs/MEASURES.md). Visual
 * yang tidak dimiliki Power BI menjadi visual terdekatnya, dan yang tidak punya padanan dicatat di README.txt.
 */
import type { TFunction } from '../i18n';
import type { Scalar } from '../model/filters';
import type { DataType, DatePart, FormatSpec, ModelSnapshot, TableMeta } from '../model/types';
import { marksSelection } from '../report/filterContext';
import { liveMeasures } from '../report/liveText';
import type { FieldRef, FilterCard, Page, VisualConfig } from '../report/types';
import { filtersOthers } from '../ui/reader/clickHint';

export interface PowerBiInput {
  name: string;
  model: ModelSnapshot;
  pages: Page[];
  /** Filter tingkat laporan. */
  filters: FilterCard[];
  /** Isi setiap tabel (kunci: id tabel) sebagai CSV berkepala nama kolom. */
  data: Record<string, string>;
  palette: string[];
  ink: string;
  t: TFunction;
}

type Json = string | number | boolean | null | Json[] | { [k: string]: Json | undefined };

const SCHEMA = 'https://developer.microsoft.com/json-schemas/fabric/';
const TYPES: Record<DataType, string> = { integer: 'int64', decimal: 'double', text: 'string', boolean: 'boolean', date: 'dateTime', datetime: 'dateTime', time: 'dateTime', other: 'string' };
const M_TYPES: Record<DataType, string> = { integer: 'Int64.Type', decimal: 'type number', text: 'type text', boolean: 'type logical', date: 'type date', datetime: 'type datetime', time: 'type time', other: 'type text' };
const SIGNS: Record<string, string> = { USD: '"$"', EUR: '"€"', IDR: '"Rp"', GBP: '"£"', JPY: '"¥"', MYR: '"RM"' };
const PART: Record<DatePart, string> = { year: 'YEAR', quarter: 'QUARTER', month: 'MONTH', day: 'DAY' };
const AGG: Record<string, [string, number]> = { sum: ['Sum', 0], avg: ['Average', 1], distinctcount: ['Count', 2], min: ['Min', 3], max: ['Max', 4], count: ['CountNonNull', 5] };

/** FNV-1a dua jalur: tanda pengenal yang selalu sama untuk masukan yang sama, sehingga ekspor ulang tidak mengubah berkas. */
function hash(text: string): string {
  let [a, b, c, d] = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < text.length; i++) {
    const x = text.charCodeAt(i);
    a = Math.imul(a ^ x, 0x01000193);
    b = Math.imul(b ^ (x + i), 0x01000197);
    c = Math.imul(c ^ (x * 31), 0x0100019b);
    d = Math.imul(d ^ (x ^ a), 0x0100019d);
  }
  return [a, b, c, d].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}
const guid = (name: string) => {
  const h = hash(`nusabi/${name}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const short = (name: string) => hash(name).slice(0, 20);

/** Nama di dalam TMDL; yang memuat spasi atau tanda baca diapit kutip tunggal. */
const quoted = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
/** Nama berkas yang sah di Windows. */
export const fileName = (name: string) => name.replace(/[<>:"/\\|?*]+/g, '_').replace(/[. ]+$/, '') || '_';
const daxText = (s: string) => `"${s.replace(/"/g, '""')}"`;
const mText = (s: string) => `"${s.replace(/"/g, '""')}"`;

export function formatString(f: FormatSpec): string {
  const decimals = f.decimals ?? (f.kind === 'percent' ? 1 : 0);
  const tail = decimals ? `.${'0'.repeat(decimals)}` : '';
  if (f.kind === 'percent') return `0${tail}%`;
  if (f.kind === 'currency') return `${SIGNS[f.currency ?? 'IDR'] ?? `"${f.currency} "`}#,0${tail}`;
  return f.kind === 'auto' ? '#,0.##' : `#,0${tail}`;
}

/** Kalimat dengan angka hidup sebagai DAX: teksnya tetap, dan setiap `{Nama measure}` menjadi FORMAT([Nama measure], …). */
export function liveDax(text: string, model: ModelSnapshot): string {
  const parts: string[] = [];
  let from = 0;
  for (const hit of text.matchAll(/\{([^{}]+)\}/g)) {
    const m = liveMeasures([hit[0]], model.measures)[0];
    if (!m) continue;
    if (hit.index > from) parts.push(daxText(text.slice(from, hit.index)));
    // Angka yang tidak ada ditulis dengan tulisannya sendiri, dan measure berisi teks tidak perlu diformat.
    const written = m.format.kind === 'text' ? `[${m.name}]` : `FORMAT([${m.name}], ${daxText(formatString(m.format))})`;
    parts.push(m.format.blank ? `IF(ISBLANK([${m.name}]), ${daxText(m.format.blank)}, ${written})` : written);
    from = hit.index + hit[0].length;
  }
  if (from < text.length) parts.push(daxText(text.slice(from)));
  return parts.join(' & ') || '""';
}

const note = (text: string | undefined, indent: string) => (text?.trim() ? `${text.trim().split(/\r?\n/).map((l) => `${indent}/// ${l}`).join('\n')}\n` : '');

/** Kolom turunan untuk bagian tanggal yang dipakai visual (NusaBI menghitungnya langsung, Power BI memerlukan kolom). */
const partName = (column: string, part: DatePart) => `${column} (${part})`;

/** Measure yang hanya diperlukan di Power BI: kalimat berangka, dan bagian untuk uji beda. */
interface ExtraMeasure {
  name: string;
  tableId: string;
  expression: string;
  format?: FormatSpec;
}

class Book {
  readonly names: Map<string, string>;
  readonly parts = new Map<string, Set<string>>();
  readonly extras: ExtraMeasure[] = [];
  readonly skipped: string[] = [];

  constructor(readonly input: PowerBiInput) {
    this.names = new Map(input.model.tables.map((t) => [t.id, t.name]));
  }

  type(tableId: string, column: string): DataType {
    return this.input.model.tables.find((t) => t.id === tableId)?.columns.find((c) => c.name === column)?.dataType ?? 'text';
  }

  column(tableId: string, column: string, part?: DatePart): [string, string] {
    if (!part) return [this.names.get(tableId) ?? tableId, column];
    (this.parts.get(tableId) ?? this.parts.set(tableId, new Set()).get(tableId)!).add(`${part}|${column}`);
    return [this.names.get(tableId) ?? tableId, partName(column, part)];
  }

  /** Field PBIR beserta rujukannya. */
  field(f: FieldRef): { field: Json; ref: string; name: string } {
    const source = (entity: string): Json => ({ SourceRef: { Entity: entity } });
    if (f.kind === 'measure') {
      const m = this.extras.find((x) => `extra:${x.name}` === f.measureId) ?? this.input.model.measures.find((x) => x.id === f.measureId)!;
      const entity = this.names.get(m.tableId) ?? [...this.names.values()][0]!;
      return { field: { Measure: { Expression: source(entity), Property: m.name } }, ref: `${entity}.${m.name}`, name: m.name };
    }
    if (f.kind === 'aggregate') {
      const [entity, column] = this.column(f.tableId, f.column);
      const [word, code] = AGG[f.agg]!;
      return { field: { Aggregation: { Expression: { Column: { Expression: source(entity), Property: column } }, Function: code } }, ref: `${word}(${entity}.${column})`, name: `${word} of ${column}` };
    }
    const [entity, column] = this.column(f.tableId, f.column, f.datePart);
    return { field: { Column: { Expression: source(entity), Property: column } }, ref: `${entity}.${column}`, name: column };
  }

  role(fields: FieldRef[] = []): Json {
    return { projections: fields.map((f, i) => ({ field: this.field(f).field, queryRef: this.field(f).ref, nativeQueryRef: this.field(f).name, ...(i === 0 && f.kind === 'column' ? { active: true } : {}) })) };
  }

  /** Menambah measure dengan nama yang belum dipakai measure atau kolom mana pun di tabelnya. */
  extra(label: string, tableId: string, expression: string, format?: FormatSpec): FieldRef {
    const base = label.replace(/[{}[\]]/g, '').slice(0, 60).trim() || 'Text';
    const own = this.input.model.tables.find((t) => t.id === tableId)?.columns ?? [];
    const taken = new Set([...this.input.model.measures, ...this.extras, ...own].map((m) => m.name.toLowerCase()));
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    this.extras.push({ name, tableId, expression, ...(format ? { format } : {}) });
    return { kind: 'measure', measureId: `extra:${name}` };
  }

  /** Kalimat dengan angka hidup; `null` bila teksnya tidak memuatnya. */
  text(label: string, content: string): FieldRef | null {
    const used = liveMeasures([content], this.input.model.measures);
    return used.length ? this.extra(label, used[0]!.tableId, liveDax(content, this.input.model)) : null;
  }

  /** Bagian `x` dari `n` sebagai satu measure; tanpa `n`, field-nya sendiri. */
  share(x: FieldRef[] = [], n: FieldRef[] = []): FieldRef[] {
    const [a, b] = [x[0], n[0]];
    if (a?.kind !== 'measure' || b?.kind !== 'measure') return x;
    const { measures } = this.input.model;
    const [p, q] = [measures.find((m) => m.id === a.measureId)!, measures.find((m) => m.id === b.measureId)!];
    return [this.extra(`${p.name}, share`, p.tableId, `DIVIDE([${p.name}], [${q.name}])`, { kind: 'percent', decimals: 1 })];
  }
}

// ---------------------------------------------------------------- model, dalam TMDL

const parameterTable = (name: string) => `${name} values`;

function tableTmdl(book: Book, table: TableMeta): string {
  const { model } = book.input;
  const entries = model.govern?.entries ?? {};
  const out = [`${note(entries[`table:${table.id}`]?.description, '')}table ${quoted(table.name)}\n${table.hidden ? '\tisHidden\n' : ''}\tlineageTag: ${guid(`table/${table.id}`)}\n${table.dateTable ? '\tdataCategory: Time\n' : ''}`];
  const measure = (name: string, expression: string, id: string, more: { description?: string; format?: string; hidden?: boolean }) => {
    const body = expression.trim().includes('\n') ? `\n\t\t\t${expression.trim().replace(/\r?\n/g, '\n\t\t\t')}` : ` ${expression.trim()}`;
    out.push(`${note(more.description, '\t')}\tmeasure ${quoted(name)} =${body}\n${more.format ? `\t\tformatString: ${more.format}\n` : ''}${more.hidden ? '\t\tisHidden\n' : ''}\t\tlineageTag: ${guid(`measure/${id}`)}\n`);
  };
  for (const m of model.measures.filter((x) => x.tableId === table.id)) {
    const people = m.smallest && model.measures.find((x) => x.id === m.smallest!.of);
    const own = m.parameter ? `SELECTEDVALUE(${quoted(parameterTable(m.name))}[Value], ${m.expression})` : m.expression;
    measure(m.name, people ? `IF([${people.name}] >= ${m.smallest!.min}, ${own})` : own, m.id, { description: m.description ?? entries[`measure:${m.id}`]?.description, format: m.format.kind === 'text' ? undefined : formatString(m.format), hidden: m.hidden });
  }
  for (const m of book.extras.filter((x) => x.tableId === table.id)) measure(m.name, m.expression, `extra/${m.name}`, { hidden: true, ...(m.format ? { format: formatString(m.format) } : {}) });
  const hidden = new Set(table.hiddenColumns ?? []);
  for (const c of table.columns) {
    const lines = [`\tcolumn ${quoted(c.name)}`, `\t\tdataType: ${TYPES[c.dataType]}`];
    if (hidden.has(c.name) || c.hidden) lines.push('\t\tisHidden');
    if (table.dateTable?.column === c.name) lines.push('\t\tisKey');
    if (c.dataType === 'date') lines.push('\t\tformatString: d mmm yyyy');
    if (c.dataType === 'integer') lines.push('\t\tformatString: 0');
    lines.push(`\t\tlineageTag: ${guid(`column/${table.id}/${c.name}`)}`, '\t\tsummarizeBy: none', `\t\tsourceColumn: ${c.name}`);
    if (table.sortBy?.[c.name]) lines.push(`\t\tsortByColumn: ${quoted(table.sortBy[c.name]!)}`);
    out.push(`${note(entries[`column:${table.id}:${c.name}`]?.description, '\t')}${lines.join('\n')}\n`);
  }
  for (const key of book.parts.get(table.id) ?? []) {
    const [part, column] = [key.slice(0, key.indexOf('|')) as DatePart, key.slice(key.indexOf('|') + 1)];
    out.push(`\tcolumn ${quoted(partName(column, part))} = ${PART[part]}(${quoted(table.name)}[${column}])\n\t\tdataType: int64\n\t\tformatString: 0\n\t\tlineageTag: ${guid(`column/${table.id}/${key}`)}\n\t\tsummarizeBy: none\n`);
  }
  const typed = table.columns.map((c) => `{${mText(c.name)}, ${M_TYPES[c.dataType]}}`).join(', ');
  out.push(
    `\tpartition ${quoted(table.name)} = m\n\t\tmode: import\n\t\tsource =\n` +
      [
        'let',
        `    Source = Csv.Document(File.Contents(DataFolder & ${mText(`\\${fileName(table.name)}.csv`)}), [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),`,
        '    Header = Table.PromoteHeaders(Source, [PromoteAllScalars = true]),',
        '    Blank = Table.ReplaceValue(Header, "", null, Replacer.ReplaceValue, Table.ColumnNames(Header)),',
        `    Typed = Table.TransformColumnTypes(Blank, {${typed}}, "en-US")`,
        'in',
        '    Typed',
      ]
        .map((l) => `\t\t\t\t${l}\n`)
        .join(''),
  );
  return out.join('\n');
}

function modelFiles(book: Book, folder: string): Record<string, string> {
  const { model, name } = book.input;
  const d = `${folder}/definition`;
  const files: Record<string, string> = {};
  const sliders = model.measures.filter((m) => m.parameter);
  const roles = model.govern?.roles ?? [];
  for (const t of model.tables) files[`${d}/tables/${fileName(t.name)}.tmdl`] = tableTmdl(book, t);
  for (const m of sliders) {
    const p = m.parameter!;
    const table = parameterTable(m.name);
    files[`${d}/tables/${fileName(table)}.tmdl`] =
      `table ${quoted(table)}\n\tlineageTag: ${guid(`slider/${m.id}`)}\n\n\tcolumn Value\n\t\tdataType: double\n\t\tformatString: ${formatString(m.format)}\n\t\tlineageTag: ${guid(`slider/${m.id}/value`)}\n\t\tsummarizeBy: none\n\t\tsourceColumn: [Value]\n\n` +
      `\tpartition ${quoted(table)} = calculated\n\t\tmode: import\n\t\tsource = GENERATESERIES(${p.min}, ${p.max}, ${p.step})\n`;
  }
  files[`${d}/database.tmdl`] = 'database\n\tcompatibilityLevel: 1604\n';
  files[`${d}/model.tmdl`] =
    'model Model\n\tculture: en-US\n\tdefaultPowerBIDataSourceVersion: powerBI_V3\n\tdiscourageImplicitMeasures\n\tsourceQueryCulture: en-US\n\nannotation __PBI_TimeIntelligenceEnabled = 0\n\n' +
    [...model.tables.map((t) => t.name), ...sliders.map((m) => parameterTable(m.name))].map((n) => `ref table ${quoted(n)}\n`).join('') +
    (roles.length ? `\n${roles.map((r) => `ref role ${quoted(r.name)}\n`).join('')}` : '');
  files[`${d}/expressions.tmdl`] =
    '/// The folder with the CSV files of this project. Change it to where you unpacked the project.\n' +
    `expression DataFolder = "C:\\NusaBI\\${fileName(name)}\\data" meta [IsParameterQuery = true, IsParameterQueryRequired = true, Type = "Text"]\n\tlineageTag: ${guid('expression/DataFolder')}\n`;
  if (model.relationships.length) {
    files[`${d}/relationships.tmdl`] = model.relationships
      .map((r) => `relationship ${guid(`relationship/${r.id}`)}\n${r.active ? '' : '\tisActive: false\n'}\tfromColumn: ${quoted(book.names.get(r.fromTableId)!)}.${quoted(r.fromColumn)}\n\ttoColumn: ${quoted(book.names.get(r.toTableId)!)}.${quoted(r.toColumn)}\n`)
      .join('\n');
  }
  for (const r of roles) {
    const byTable = new Map<string, string[]>();
    for (const x of r.rules) {
      const table = book.names.get(x.tableId);
      if (!table) continue;
      const literal = (v: Scalar) => (typeof v === 'number' || typeof v === 'boolean' ? String(v).toUpperCase() : ['date', 'datetime'].includes(book.type(x.tableId, x.column)) ? `DATEVALUE(${daxText(String(v).slice(0, 10))})` : daxText(String(v ?? '')));
      const rule = x.values.length ? `[${x.column}] IN {${x.values.map(literal).join(', ')}}` : 'FALSE()';
      (byTable.get(table) ?? byTable.set(table, []).get(table)!).push(rule);
    }
    files[`${d}/roles/${fileName(r.name)}.tmdl`] = `role ${quoted(r.name)}\n\tmodelPermission: read\n\n${[...byTable].map(([t, rules]) => `\ttablePermission ${quoted(t)} = ${rules.join(' && ')}\n`).join('\n')}`;
  }
  files[`${folder}/definition.pbism`] = json({ $schema: `${SCHEMA}item/semanticModel/definitionProperties/1.0.0/schema.json`, version: '4.2', settings: {} });
  files[`${folder}/.platform`] = platform(name, 'SemanticModel');
  return files;
}

// ---------------------------------------------------------------- halaman, dalam PBIR

const json = (v: Json) => `${JSON.stringify(v, null, 2)}\n`;
const platform = (name: string, kind: string) =>
  json({ $schema: `${SCHEMA}gitIntegration/platformProperties/2.0.0/schema.json`, metadata: { type: kind, displayName: name }, config: { version: '2.0', logicalId: guid(`platform/${kind}/${name}`) } });
const lit = (v: string | number | boolean): Json => ({ expr: { Literal: { Value: typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : typeof v === 'number' ? `${v}D` : String(v) } } });
const color = (hex: string): Json => ({ solid: { color: lit(hex.toUpperCase()) } });
const props = (properties: Record<string, Json>, selector?: Json): Json => ({ properties, ...(selector ? { selector } : {}) });

/** Kartu filter; `null` bila Power BI menyimpannya dengan cara yang belum didukung ekspor ini. */
function filterOf(book: Book, card: FilterCard): Json | null {
  const { tableId, column, datePart } = card.field;
  const [entity, name] = book.column(tableId, column, datePart);
  const type = datePart ? 'integer' : book.type(tableId, column);
  const here: Json = { Column: { Expression: { SourceRef: { Source: 't' } }, Property: name } };
  const literal = (v: Scalar): Json => {
    if (v === null) return { Literal: { Value: 'null' } };
    if (type === 'integer') return { Literal: { Value: `${v}L` } };
    if (type === 'date' || type === 'datetime') return { Literal: { Value: `datetime'${String(v).slice(0, 19).replace(' ', 'T')}${String(v).length <= 10 ? 'T00:00:00' : ''}'` } };
    return (lit(v as string | number | boolean) as { expr: Json }).expr;
  };
  const rule = card.filter;
  let where: Json;
  let kind = 'Advanced';
  if (rule.kind === 'basic') {
    const inside: Json = { In: { Expressions: [here], Values: rule.values.map((v) => [literal(v)]) } };
    if (!rule.values.length) return null;
    kind = 'Categorical';
    where = rule.mode === 'exclude' ? { Not: { Expression: inside } } : inside;
  } else if (rule.kind === 'range') {
    const side = (v: Scalar | undefined, code: number): Json[] => (v === undefined || v === null || v === '' ? [] : [{ Comparison: { ComparisonKind: code, Left: here, Right: literal(v) } }]);
    const both = [...side(rule.min, rule.minExclusive ? 1 : 2), ...side(rule.max, rule.maxExclusive ? 3 : 4)];
    if (!both.length) return null;
    where = both.length === 2 ? { And: { Left: both[0]!, Right: both[1]! } } : both[0]!;
  } else return null;
  return {
    name: short(`filter/${card.id}`),
    field: { Column: { Expression: { SourceRef: { Entity: entity } }, Property: name } },
    type: kind,
    filter: { Version: 2, From: [{ Name: 't', Entity: entity, Type: 0 }], Where: [{ Condition: where }] },
    howCreated: 'User',
    ...(card.hidden ? { isHiddenInViewMode: true } : {}),
    ...(card.locked ? { isLockedInViewMode: true } : {}),
  };
}

const NATIVE: Partial<Record<VisualConfig['type'], string>> = { line: 'lineChart', area: 'areaChart', pie: 'pieChart', funnel: 'funnel', treemap: 'treemap', waterfall: 'waterfallChart', scatter: 'scatterChart', gauge: 'gauge' };

/** Satu visual NusaBI sebagai visual Power BI yang paling dekat. `null` bila tidak ada padanannya. */
function chartOf(book: Book, page: Page, v: VisualConfig): { [k: string]: Json | undefined } | null {
  const { palette, ink } = book.input;
  const f = v.fields;
  const o = v.options;
  const plain = { showAxisTitle: lit(false), labelColor: color('#4A4A4A') };
  const axes = { categoryAxis: [props(plain)], valueAxis: [props({ ...plain, gridlineColor: color('#E3E3E3') })] };
  const one = (id: string) => color((id === 'ink' ? ink : palette[Number(id)]) ?? palette[0]!);
  const slot = (i: number) => String((o.slots?.[i] === 8 ? 'ink' : o.slots?.[i]) ?? i);
  const card = (shown: { field: Json; ref: string; name: string }, size: number): { [k: string]: Json } => ({
    visualType: 'cardVisual',
    query: { queryState: { Data: { projections: [{ field: shown.field, queryRef: shown.ref, nativeQueryRef: shown.name }] } } },
    objects: {
      value: [props({ fontSize: lit(size), fontColor: color(ink), horizontalAlignment: lit('left'), textWrap: lit(true) }, { id: 'default' })],
      label: [props({ show: lit(false) }, { id: 'default' })],
      outline: [props({ show: lit(false) }, { id: 'default' })],
    },
  });
  const table = (fields: FieldRef[]): { [k: string]: Json } => ({ visualType: 'tableEx', query: { queryState: { Values: book.role(fields) } }, objects: { total: [props({ totals: lit(!!o.totals) })], values: [props({ wordWrap: lit(true) })] } });
  switch (v.type) {
    case 'text': {
      const live = book.text(`${page.name}, ${book.input.t('text.heading').toLowerCase()}`, o.text?.heading ?? '');
      if (live) return card(book.field(live), 18);
      const runs = ([['heading', '18pt', 'bold'], ['body', '11pt', 'normal']] as const).filter(([k]) => o.text?.[k]);
      return { visualType: 'textbox', objects: { general: [{ properties: { paragraphs: runs.map(([k, size, weight]) => ({ textRuns: [{ value: o.text![k]!, textStyle: { fontSize: size, fontWeight: weight, color: ink } }] })) } }] } };
    }
    case 'card':
    case 'kpi':
      return f.values?.[0] ? card(book.field(f.values[0]), 26) : null;
    case 'slicer': {
      if (!f.field?.[0]) return null;
      const objects: { [k: string]: Json } = { data: [props({ mode: lit(o.slicerMode === 'list' || o.slicerMode === 'buttons' ? 'Basic' : o.slicerMode === 'dateRange' || o.slicerMode === 'numberRange' ? 'Between' : 'Dropdown') })], selection: [props({ singleSelect: lit(!!o.singleSelect) })], header: [props({ show: lit(false) })] };
      const ref = f.field[0];
      if (v.selection?.kind === 'in' && v.selection.values.length && ref.kind === 'column') {
        const chosen = filterOf(book, { id: v.id, field: ref, filter: { kind: 'basic', mode: 'include', values: v.selection.values } }) as { filter: Json } | null;
        if (chosen) objects.general = [{ properties: { filter: { filter: chosen.filter } } }];
      }
      return { visualType: 'slicer', query: { queryState: { Values: book.role([ref]) } }, objects };
    }
    case 'parameter': {
      const ref = f.values?.[0];
      const m = ref?.kind === 'measure' ? book.input.model.measures.find((x) => x.id === ref.measureId) : undefined;
      if (!m?.parameter) return null;
      const entity = parameterTable(m.name);
      return { visualType: 'slicer', query: { queryState: { Values: { projections: [{ field: { Column: { Expression: { SourceRef: { Entity: entity } }, Property: 'Value' } }, queryRef: `${entity}.Value`, nativeQueryRef: 'Value', active: true }] } } }, objects: { data: [props({ mode: lit('Single') })], header: [props({ show: lit(false) })] } };
    }
    case 'table':
      return table([...(f.columns ?? []), ...(f.values ?? [])]);
    case 'flow':
      return table([...(f.start ?? []), ...(f.end ?? []), ...(f.values ?? [])]);
    case 'reading':
      return table([...(f.axis ?? []), ...(f.values ?? [])]);
    case 'compare':
      return { visualType: 'clusteredBarChart', query: { queryState: { Category: book.role(f.group), Y: book.role(book.share(f.values, f.size)) } }, objects: { ...axes, labels: [props({ show: lit(true) })], dataPoint: [props({ fill: one(slot(0)) })] } };
    case 'matrix':
    case 'heatmap':
    case 'board': {
      const shown = f.values?.[0];
      if (!shown) return null;
      const objects: { [k: string]: Json } = { subTotals: [props({ rowSubtotals: lit(v.type === 'matrix' && o.totals !== false), columnSubtotals: lit(v.type === 'matrix' && o.totals !== false) })] };
      if (v.type !== 'matrix') {
        const { field, ref } = book.field(shown);
        const fill: Json = { solid: { color: { expr: { FillRule: { Input: field, FillRule: { linearGradient2: { min: { color: { Literal: { Value: "'#FFFFFF'" } } }, max: { color: { Literal: { Value: `'${palette[0]!.toUpperCase()}'` } } }, nullColoringStrategy: { strategy: { Literal: { Value: "'noColor'" } } } } } } } } } };
        objects.values = [props({ backColor: fill }, { data: [{ dataViewWildcard: { matchingOption: 1 } }], metadata: ref })];
      }
      return { visualType: 'pivotTable', query: { queryState: { Rows: book.role(f.rows), Columns: book.role(f.columns), Values: book.role(v.type === 'matrix' ? f.values : [shown]) } }, objects };
    }
    case 'drivers':
      return { visualType: 'keyDriversVisual', query: { queryState: { Target: book.role(book.share(f.values, f.size)), ExplainBy: book.role(f.category) } } };
    case 'breakdown':
      return { visualType: 'decompositionTreeVisual', query: { queryState: { Analyze: book.role(f.values), ExplainBy: book.role(f.category) } } };
    case 'pie':
      return { visualType: o.donut === false ? 'pieChart' : 'donutChart', query: { queryState: { Category: book.role(f.category?.slice(0, 1)), Y: book.role(f.values) } } };
    case 'treemap':
      return { visualType: 'treemap', query: { queryState: { Group: book.role(f.category?.slice(0, 1)), ...(f.category && f.category.length > 1 ? { Details: book.role(f.category.slice(1, 2)) } : {}), Values: book.role(f.values) } } };
    case 'gauge':
      return { visualType: 'gauge', query: { queryState: { Y: book.role(f.values), ...(f.min ? { MinValue: book.role(f.min) } : {}), ...(f.max ? { MaxValue: book.role(f.max) } : {}), ...(f.target ? { TargetValue: book.role(f.target) } : {}) } } };
    case 'scatter':
    case 'groups': {
      const [x, y] = v.type === 'groups' ? [f.values?.slice(0, 1), f.values?.slice(1, 2)] : [f.x, f.y];
      if (!x?.length || !y?.length) return null;
      return { visualType: 'scatterChart', query: { queryState: { Category: book.role(v.type === 'groups' ? f.category ?? f.details : f.details), X: book.role(x), Y: book.role(y), ...(f.size?.length ? { Size: book.role(f.size) } : {}), ...(f.legend?.length ? { Series: book.role(f.legend) } : {}) } } };
    }
    case 'bar':
    case 'column':
    case 'line':
    case 'area':
    case 'funnel':
    case 'waterfall':
    case 'walk':
    case 'pyramid':
    case 'multiples':
      break;
    default:
      return null;
  }
  const values = v.type === 'pyramid' ? [...(f.values ?? []), ...(f.y ?? [])] : (f.values ?? []);
  const category = (f.axis ?? f.category ?? [])[0];
  if (!values.length || !category) return null;
  const series = v.type === 'multiples' || v.type === 'waterfall' ? f.group : f.legend;
  const flat = o.stacking === 'stacked' ? '' : o.stacking === 'percent' ? 'hundredPercentStacked' : 'clustered';
  const name = v.type === 'walk' ? 'barChart' : v.type === 'pyramid' ? 'clusteredBarChart' : v.type === 'multiples' ? 'lineChart' : v.type === 'bar' ? (flat ? `${flat}BarChart` : 'barChart') : v.type === 'column' ? (flat ? `${flat}ColumnChart` : 'columnChart') : NATIVE[v.type]!;
  const byValue = o.sort?.startsWith('value');
  const down = byValue ? o.sort === 'valueDesc' : o.sort === 'axisDesc';
  const colors = series?.length ? null : values.length > 1 ? values.map((x, i) => props({ fill: one(slot(i)) }, { metadata: book.field(x).ref })) : [props({ fill: one(slot(0)) })];
  return {
    visualType: name,
    query: {
      queryState: { Category: book.role([category]), Y: book.role(values), ...(series?.length ? { [v.type === 'waterfall' ? 'Breakdown' : 'Series']: book.role(series.slice(0, 1)) } : {}) },
      sortDefinition: { sort: [{ field: book.field(byValue ? values[0]! : category).field, direction: down ? 'Descending' : 'Ascending' }], isDefaultSort: false },
    },
    objects: { ...axes, labels: [props({ show: lit(!!o.dataLabels) })], legend: [props({ show: lit(!!series?.length || values.length > 1), position: lit('Top') })], ...(colors ? { dataPoint: colors } : {}) },
  };
}

function visualFile(book: Book, page: Page, v: VisualConfig, order: number): Json | null {
  const body = chartOf(book, page, v);
  const label = v.title?.trim() || book.input.t(`vt.${v.type}`);
  if (!body) {
    if (v.type !== 'button') book.skipped.push(`${page.name}: ${label} (${book.input.t(`vt.${v.type}`)})`);
    return null;
  }
  const { ink, palette } = book.input;
  const chrome: { [k: string]: Json } = { background: [props({ show: lit(false) })], border: [props({ show: lit(false) })] };
  if (v.type !== 'text' && v.title?.trim()) {
    const live = book.text(`${page.name}, ${book.input.t('opt.title').toLowerCase()}`, v.title);
    chrome.title = [props({ show: lit(true), text: live ? { expr: book.field(live).field } : lit(v.title), fontSize: lit(12), fontColor: color(ink), bold: lit(true) })];
    if (v.options.subtitle) chrome.subTitle = [props({ show: lit(true), text: lit(v.options.subtitle), fontSize: lit(10), fontColor: color(palette[4] ?? '#6E6179') })];
  }
  chrome.general = [props({ altText: lit([label, v.options.subtitle].filter(Boolean).join('. ')) })];
  const b = v.layout;
  const cards = (v.filters ?? []).map((c) => ({ c, f: filterOf(book, c) }));
  for (const { c, f } of cards) if (!f) book.skipped.push(`${page.name}: ${label}, filter ${c.field.column}`);
  const kept = cards.flatMap((x) => (x.f ? [x.f] : []));
  return {
    $schema: `${SCHEMA}item/report/definition/visualContainer/2.5.0/schema.json`,
    name: short(`${page.id}/${v.id}`),
    position: { x: b.x * 59 + 12, y: b.y * 34 + 8, z: order * 1000, width: b.w * 59 - 12, height: b.h * 34 - 12, tabOrder: order * 1000 },
    visual: { ...body, visualContainerObjects: chrome, drillFilterOtherVisuals: true },
    ...(kept.length ? { filterConfig: { filters: kept } } : {}),
  };
}

function reportFiles(book: Book, folder: string): Record<string, string> {
  const { name, pages, palette, ink } = book.input;
  const d = `${folder}/definition`;
  const at = { visual: '1.8.95', report: '2.0.95', page: '1.3.95' };
  const files: Record<string, string> = {
    [`${folder}/definition.pbir`]: json({ $schema: `${SCHEMA}item/report/definitionProperties/1.0.0/schema.json`, version: '4.0', datasetReference: { byPath: { path: `../${fileName(name)}.SemanticModel` } } }),
    [`${folder}/.platform`]: platform(name, 'Report'),
    [`${d}/version.json`]: json({ $schema: `${SCHEMA}item/report/definition/versionMetadata/1.0.0/schema.json`, version: '2.0.0' }),
    [`${folder}/StaticResources/RegisteredResources/nusabi.json`]: json({ name: 'NusaBI', dataColors: palette.map((c) => c.toUpperCase()), background: '#FFFFFF', foreground: ink, tableAccent: palette[0]! }),
  };
  const onReport = book.input.filters.map((c) => filterOf(book, c)).filter((x): x is Json => x !== null);
  files[`${d}/report.json`] = json({
    $schema: `${SCHEMA}item/report/definition/report/3.0.0/schema.json`,
    themeCollection: { baseTheme: { name: 'CY24SU10', reportVersionAtImport: at, type: 'SharedResources' }, customTheme: { name: 'nusabi.json', reportVersionAtImport: at, type: 'RegisteredResources' } },
    ...(onReport.length ? { filterConfig: { filters: onReport } } : {}),
    resourcePackages: [{ name: 'RegisteredResources', type: 'RegisteredResources', items: [{ name: 'nusabi.json', path: 'nusabi.json', type: 'CustomTheme' }] }],
    settings: { useStylableVisualContainerHeader: true, exportDataMode: 'AllowSummarized', defaultDrillFilterOtherVisuals: true, defaultFilterActionIsDataFilter: true, useEnhancedTooltips: true },
  });
  const order = pages.map((p) => short(p.id));
  files[`${d}/pages/pages.json`] = json({ $schema: `${SCHEMA}item/report/definition/pagesMetadata/1.0.0/schema.json`, pageOrder: order, activePageName: order[0]! });
  for (const p of pages) {
    const here = `${d}/pages/${short(p.id)}`;
    const height = Math.max(720, ...p.visuals.map((v) => (v.layout.y + v.layout.h) * 34 + 16));
    const cards = (p.filters ?? []).map((c) => filterOf(book, c)).filter((x): x is Json => x !== null);
    const written = new Set<string>();
    const nameOf = (id: string) => short(`${p.id}/${id}`);
    p.visuals.forEach((v, i) => {
      const file = visualFile(book, p, v, i);
      if (!file) return;
      written.add(v.id);
      files[`${here}/visuals/${nameOf(v.id)}/visual.json`] = json(file);
    });
    // Yang berbeda dari bawaannya: grafik yang mengabaikan pilihan di grafik lain (di Power BI "Edit interactions", None), dan yang menandainya (Highlight).
    const special = p.visuals.flatMap((v) =>
      !written.has(v.id) ? [] : p.visuals.filter((o) => o.id !== v.id && written.has(o.id)).flatMap((o) => {
        const type = v.options.ignores?.includes(o.id) ? 'NoFilter' : marksSelection(v) && o.type !== 'slicer' && filtersOthers(o.type) ? 'HighlightFilter' : null;
        return type ? [{ source: nameOf(o.id), target: nameOf(v.id), type }] : [];
      }),
    );
    files[`${here}/page.json`] = json({ $schema: `${SCHEMA}item/report/definition/page/2.0.0/schema.json`, name: short(p.id), displayName: p.name, displayOption: 'FitToWidth', height, width: 1440, ...(cards.length ? { filterConfig: { filters: cards } } : {}), ...(special.length ? { visualInteractions: special } : {}) });
  }
  return files;
}

/** Semua berkas proyek: jalur → isi. Hasilnya sama persis untuk laporan yang sama. */
export function powerBiProject(input: PowerBiInput): Record<string, string> {
  const book = new Book(input);
  const base = fileName(input.name);
  // Halaman dulu: di sana terkumpul kolom bagian tanggal dan kalimat berangka yang harus dibuat di model.
  const report = reportFiles(book, `${base}.Report`);
  const model = modelFiles(book, `${base}.SemanticModel`);
  const files: Record<string, string> = {
    [`${base}.pbip`]: json({ $schema: `${SCHEMA}pbip/pbipProperties/1.0.0/schema.json`, version: '1.0', artifacts: [{ report: { path: `${base}.Report` } }], settings: { enableAutoRecovery: true } }),
    ...model,
    ...report,
  };
  for (const t of input.model.tables) files[`data/${fileName(t.name)}.csv`] = input.data[t.id] ?? '';
  const { t } = input;
  files['README.txt'] = [
    input.name,
    '',
    t('pbi.readme.open', { file: `${base}.pbip` }),
    t('pbi.readme.folder', { folder: `C:\\NusaBI\\${base}\\data` }),
    t('pbi.readme.refresh'),
    '',
    ...(book.skipped.length ? [t('pbi.readme.skipped'), ...book.skipped.map((s) => `- ${s}`)] : [t('pbi.readme.all')]),
    '',
  ].join('\r\n');
  return files;
}
