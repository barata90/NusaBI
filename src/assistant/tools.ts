import { evaluateRelationship } from '../app/actions';
import { composeDashboard, drawOnWorldMap } from '../app/composer';
import { saveMeasure } from '../app/measures';
import type { Node } from '../engine/measure/ast';
import { columnRefText, MeasureCompiler, measureRefText } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { parseMeasure } from '../engine/measure/parser';
import type { MessageKey, Params, TFunction } from '../i18n';
import type { Scalar } from '../model/filters';
import { modelSnapshot, useModelStore } from '../model/store';
import type { DataType, DatePart, FormatSpec, Measure, ModelSnapshot, TableMeta } from '../model/types';
import { allowedKinds, isIsoDate } from '../report/filterPane';
import { findVisual, GRID_COLS, useReportStore, type FilterScope } from '../report/store';
import type { FieldRef, FilterCard, FilterSpec, GridLayout, Page, VisualConfig, VisualOptions, WellId } from '../report/types';
import { VisualQueryBuilder } from '../visuals/query';
import { VISUALS } from '../visuals/registry';
import { formatSpec, homeTable, literalUses, referencedMeasures, resolveColumnRef } from './check';
import { buildModelContext } from './context';
import type { AgentPermissions, AgentToolCall } from './contract';
import { findValue, measureTotal, type Query } from './data';
import type { PaletteId, VisualType } from '../report/types';
import { AGENT_TOOLS, AGENT_VISUALS, isAgentToolName, TOOL_LIMITS, type AgentToolName, type AgentVisualType, type DatePartChoice, type MeasureFormatChoice } from './toolSchemas';
import { schemaProblem } from './validate';

/**
 * Alat agen (Sub-fase 3E), dijalankan di browser terhadap laporan yang sedang terbuka. Alat baca hanya
 * mengembalikan struktur (laporan, model) atau nilai yang ditanyakan model sendiri; hasil agregat hanya
 * dikirim bila pengguna mengizinkannya. Alat tulis memeriksa semua argumen lebih dulu (kompilasi measure,
 * nama field, sumur visual, literal teks terhadap data) dan tidak mengubah apa pun bila ada masalah.
 *
 * Teks hasil memakai bahasa antarmuka (dikirim ke model dan ditampilkan di log aksi), kecuali daftar
 * struktur dan tabel hasil yang berformat tetap.
 */

export interface ToolContext {
  permissions: AgentPermissions;
  query: Query;
  newId(prefix: string): string;
  /** Id measure, visual, halaman, dan kartu filter yang dibuat dalam percakapan ini (tanpa persetujuan untuk diubah). */
  created: Set<string>;
  t: TFunction;
  describeError(e: unknown): string;
}

/** Nilai total measure untuk log aksi (selalu dihitung di browser, dikirim ke model hanya atas izin). */
export interface ToolPreview {
  name: string;
  value: Scalar;
  type: string;
  format: FormatSpec;
}

export interface ToolOutcome {
  ok: boolean;
  /** Teks yang dikirim ke model sebagai hasil alat. */
  content: string;
  /** Ringkasan satu baris untuk log aksi. */
  summary: string;
  preview?: ToolPreview;
  /** Hasil alat `query` untuk log aksi. */
  table?: { columns: string[]; rows: Scalar[][] };
}

const lower = (s: string) => s.trim().toLowerCase();
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const isDateType = (t: DataType) => t === 'date' || t === 'datetime';
const isNumberType = (t: DataType) => t === 'integer' || t === 'decimal';

/** Galat alat: tidak ada yang diubah. */
class ToolProblem extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('\n'));
    this.name = 'ToolProblem';
  }
}

const problem = (t: TFunction, key: MessageKey, params?: Params) => new ToolProblem([t(key, params)]);

function stripBrackets(name: string): string {
  const s = name.trim();
  return s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1).replace(/]]/g, ']') : s;
}

function findMeasure(model: ModelSnapshot, name: string): Measure | undefined {
  const wanted = lower(stripBrackets(name));
  return model.measures.find((m) => lower(m.name) === wanted);
}

function tableName(model: ModelSnapshot, id: string): string {
  return model.tables.find((t) => t.id === id)?.name ?? id;
}

/** Teks field untuk get_report dan log aksi. */
export function fieldText(model: ModelSnapshot, ref: FieldRef): string {
  if (ref.kind === 'measure') return measureRefText(model.measures.find((m) => m.id === ref.measureId)?.name ?? ref.measureId);
  const col = columnRefText(tableName(model, ref.tableId), ref.column);
  if (ref.kind === 'aggregate') return `${ref.agg.toUpperCase()}(${col})`;
  return ref.datePart ? `${col} (${ref.datePart})` : col;
}

function valueText(v: Scalar): string {
  return typeof v === 'string' ? JSON.stringify(v) : String(v);
}

function filterText(model: ModelSnapshot, card: FilterCard): string {
  const target = `${columnRefText(tableName(model, card.field.tableId), card.field.column)}${card.field.datePart ? ` (${card.field.datePart})` : ''}`;
  const f = card.filter;
  let cond: string;
  switch (f.kind) {
    case 'basic':
      cond = f.values.length ? `${f.mode} {${f.values.map(valueText).join(', ')}}` : 'no selection (inactive)';
      break;
    case 'advanced':
      cond = `advanced, ${f.conditions.length} condition(s) joined by ${f.join}`;
      break;
    case 'range':
      cond = `range ${f.min ?? '-inf'} .. ${f.max ?? '+inf'}`;
      break;
    case 'topN':
      cond = `${f.direction} ${f.n} by ${f.by ? fieldText(model, f.by) : '(no measure, inactive)'}`;
      break;
    case 'relativeDate':
      cond = `relative date: ${f.period} ${f.n} ${f.unit}`;
      break;
  }
  const marks = [card.locked ? 'locked' : '', card.hidden ? 'hidden' : ''].filter(Boolean);
  return `${card.id}: ${target} ${cond}${marks.length ? ` [${marks.join(', ')}]` : ''}`;
}

function visualLine(model: ModelSnapshot, v: VisualConfig): string {
  const l = v.layout;
  const head = `- ${v.id} ${v.type}${v.title ? ` ${JSON.stringify(v.title)}` : ''} at x=${l.x} y=${l.y} w=${l.w} h=${l.h}`;
  const fields = (Object.entries(v.fields) as Array<[WellId, FieldRef[] | undefined]>)
    .filter(([, refs]) => refs?.length)
    .map(([well, refs]) => `${well}: ${refs!.map((r) => fieldText(model, r)).join(', ')}`);
  const filters = (v.filters ?? []).map((c) => filterText(model, c));
  return [head, ...fields.map((f) => `    ${f}`), ...filters.map((f) => `    filter ${f}`)].join('\n');
}

/** Struktur laporan untuk get_report: halaman, visual, field, dan kartu filter, tanpa nilai data. */
export function reportText(): string {
  const r = useReportStore.getState();
  const model = modelSnapshot();
  const active = r.pages.find((p) => p.id === r.activePageId);
  const lines = [`Grid: ${GRID_COLS} columns. Active page: ${active ? `${JSON.stringify(active.name)} (id ${active.id})` : 'none'}.`];
  for (const p of r.pages) {
    lines.push('', `## Page ${JSON.stringify(p.name)} (id ${p.id})${p.id === r.activePageId ? ' active' : ''}`);
    for (const c of p.filters ?? []) lines.push(`page filter ${filterText(model, c)}`);
    if (!p.visuals.length) lines.push('(no visuals)');
    for (const v of p.visuals) lines.push(visualLine(model, v));
  }
  lines.push('', '## Report filters (all pages)');
  if (!r.filters.length) lines.push('(none)');
  for (const c of r.filters) lines.push(`report filter ${filterText(model, c)}`);
  return lines.join('\n');
}

/** Referensi field berbentuk teks: `Tabel[kolom]`, `[Measure]`, atau nama measure tanpa kurung. */
function parseFieldRef(model: ModelSnapshot, text: string): FieldRef | null {
  let node: Node | null;
  try {
    node = parseMeasure(text);
  } catch {
    node = null;
  }
  if (node?.type === 'column') {
    const resolved = resolveColumnRef(model, text);
    return resolved ? { kind: 'column', tableId: resolved.table.id, column: resolved.column } : null;
  }
  const m = findMeasure(model, node?.type === 'bracketRef' ? node.name : text);
  return m ? { kind: 'measure', measureId: m.id } : null;
}

function columnMeta(model: ModelSnapshot, tableId: string, column: string) {
  return model.tables.find((t) => t.id === tableId)?.columns.find((c) => c.name === column);
}

interface FieldInput {
  well: string;
  field: string;
  date_part: DatePartChoice;
}

/** Field visual dari argumen agen, diperiksa terhadap sumur jenis visual (kolom/measure, batas, wajib). */
function resolveFields(model: ModelSnapshot, type: AgentVisualType, items: FieldInput[], t: TFunction): Partial<Record<WellId, FieldRef[]>> {
  const def = VISUALS[type];
  const problems: string[] = [];
  const fields: Partial<Record<WellId, FieldRef[]>> = {};
  if (items.length > TOOL_LIMITS.fields) throw problem(t, 'agent.problem.tooMany', { what: 'fields', max: TOOL_LIMITS.fields });
  for (const item of items) {
    const well = def.wells.find((w) => w.id === item.well);
    if (!well) {
      problems.push(t('agent.problem.wellNotInVisual', { well: item.well, visual: type, wells: def.wells.map((w) => w.id).join(', ') }));
      continue;
    }
    let ref = parseFieldRef(model, item.field);
    if (!ref) {
      problems.push(t('agent.problem.fieldUnknown', { field: item.field }));
      continue;
    }
    if (well.accepts === 'measure' && ref.kind !== 'measure') {
      problems.push(t('agent.problem.needsMeasure', { well: well.id, field: item.field }));
      continue;
    }
    if (well.accepts === 'column' && ref.kind !== 'column') {
      problems.push(t('agent.problem.needsColumn', { well: well.id, field: item.field }));
      continue;
    }
    if (ref.kind === 'column' && item.date_part !== 'none') {
      const col = columnMeta(model, ref.tableId, ref.column);
      if (!col || !isDateType(col.dataType)) {
        problems.push(t('agent.problem.datePart', { field: item.field, part: item.date_part }));
        continue;
      }
      ref = { ...ref, datePart: item.date_part as DatePart };
    }
    (fields[well.id] ??= []).push(ref);
  }
  for (const well of def.wells) {
    const n = fields[well.id]?.length ?? 0;
    if (well.max !== undefined && n > well.max) problems.push(t('agent.problem.wellMax', { well: well.id, visual: type, max: well.max }));
    if (well.required && n === 0) problems.push(t('agent.problem.wellRequired', { well: well.id, visual: type }));
  }
  if (problems.length) throw new ToolProblem(problems);
  return fields;
}

async function literalProblems(model: ModelSnapshot, expressions: string[], ctx: ToolContext): Promise<string[]> {
  const out: string[] = [];
  for (const use of literalUses(model, expressions)) {
    const match = await findValue(model, use.table, use.column, use.value, ctx.query);
    if (match.kind === 'exact') continue;
    const column = columnRefText(use.table.name, use.column);
    if (match.kind === 'case') out.push(ctx.t('agent.problem.literalCase', { value: use.value, column, spelled: match.spelled }));
    else if (match.kind === 'elsewhere') out.push(ctx.t('agent.problem.literalElsewhere', { value: use.value, column, found: match.column, spelled: match.spelled }));
    else out.push(ctx.t('agent.problem.literalNotFound', { value: use.value, column }));
  }
  return out;
}

function compileOrThrow(model: ModelSnapshot, measures: Measure[], ctx: ToolContext): void {
  const compiler = new MeasureCompiler(model);
  for (const m of measures) {
    try {
      compiler.compileMeasure(m);
    } catch (e) {
      if (!(e instanceof MeasureError)) throw e;
      throw problem(ctx.t, 'agent.problem.measureError', { name: m.name, message: ctx.describeError(e) });
    }
  }
}

/** Nilai total untuk log aksi; teks untuk model hanya bila hasil agregat diizinkan. */
async function totalFor(model: ModelSnapshot, m: Measure, ctx: ToolContext): Promise<{ preview?: ToolPreview; note: string }> {
  try {
    const total = await measureTotal(model, m.id, ctx.query);
    const preview: ToolPreview = { name: m.name, value: total.value, type: total.type, format: m.format };
    const note = ctx.permissions.aggregates ? ctx.t('agent.result.total', { value: total.value === null ? 'BLANK' : String(total.value) }) : ctx.t('agent.result.valueHidden');
    return { preview, note };
  } catch (e) {
    return { note: ctx.t('agent.result.totalFailed', { message: ctx.describeError(e) }) };
  }
}

function measuresUsing(model: ModelSnapshot, m: Measure): Measure[] {
  return model.measures.filter((x) => x.id !== m.id && referencedMeasures(x.expression).some((n) => lower(n) === lower(m.name)));
}

function pageById(id: string): Page {
  const page = useReportStore.getState().pages.find((p) => p.id === id);
  if (!page) throw new ToolProblem([`Page ${JSON.stringify(id)} does not exist. Call get_report for page ids.`]);
  return page;
}

function visualById(id: string): { page: Page; visual: VisualConfig } {
  const found = findVisual(useReportStore.getState().pages, id);
  if (!found) throw new ToolProblem([`Visual ${JSON.stringify(id)} does not exist. Call get_report for visual ids.`]);
  return found;
}

/** Kartu filter beserta cakupannya. */
function findFilter(id: string): { scope: FilterScope; cards: FilterCard[]; card: FilterCard } | null {
  const r = useReportStore.getState();
  const inReport = r.filters.find((c) => c.id === id);
  if (inReport) return { scope: { level: 'report' }, cards: r.filters, card: inReport };
  for (const p of r.pages) {
    const card = p.filters?.find((c) => c.id === id);
    if (card) return { scope: { level: 'page', pageId: p.id }, cards: p.filters!, card };
    for (const v of p.visuals) {
      const vc = v.filters?.find((c) => c.id === id);
      if (vc) return { scope: { level: 'visual', visualId: v.id }, cards: v.filters!, card: vc };
    }
  }
  return null;
}

// -----------------------------------------------------------------------------
// Alat

type Input = Record<string, unknown>;
type Runner = (input: Input, ctx: ToolContext) => Promise<ToolOutcome> | ToolOutcome;

const ok = (content: string, summary: string, extra: Partial<ToolOutcome> = {}): ToolOutcome => ({ ok: true, content, summary, ...extra });

function getReport(_input: Input, ctx: ToolContext): ToolOutcome {
  const r = useReportStore.getState();
  const visuals = r.pages.reduce((n, p) => n + p.visuals.length, 0);
  return ok(reportText(), ctx.t('agent.tool.get_report', { pages: r.pages.length, visuals }));
}

function getModel(_input: Input, ctx: ToolContext): ToolOutcome {
  const model = modelSnapshot();
  return ok(buildModelContext(model), ctx.t('agent.tool.get_model', { tables: model.tables.length, measures: model.measures.length }));
}

async function checkMeasure(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const expression = String(input.expression).trim();
  if (!expression) throw problem(ctx.t, 'agent.problem.emptyExpression');
  const model = modelSnapshot();
  const temp: Measure = { id: '__agent_check', name: '__agent_check', tableId: homeTable(model, String(input.table), expression), expression, format: { kind: 'auto' } };
  const draft: ModelSnapshot = { ...model, measures: [...model.measures, temp] };
  let type: string;
  try {
    type = new MeasureCompiler(draft).compileMeasure(temp).type;
  } catch (e) {
    if (!(e instanceof MeasureError)) throw e;
    throw problem(ctx.t, 'agent.problem.expressionError', { message: ctx.describeError(e) });
  }
  const warnings = await literalProblems(draft, [expression], ctx);
  const lines = [ctx.t('agent.result.valid', { type }), ...warnings];
  if (ctx.permissions.aggregates && !warnings.length) {
    const { note } = await totalFor(draft, temp, ctx);
    lines.push(note);
  }
  return { ok: warnings.length === 0, content: lines.join('\n'), summary: ctx.t('agent.tool.check_measure', { expression }) };
}

async function findValues(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const values = (input.values as string[]).slice(0, TOOL_LIMITS.findValues);
  const model = modelSnapshot();
  const resolved = resolveColumnRef(model, String(input.column));
  if (!resolved) throw problem(ctx.t, 'agent.problem.columnUnknown', { column: String(input.column) });
  const meta = resolved.table.columns.find((c) => c.name === resolved.column)!;
  const column = columnRefText(resolved.table.name, resolved.column);
  if (meta.dataType !== 'text') throw problem(ctx.t, 'agent.problem.notText', { column });
  const lines: string[] = [];
  for (const value of values) {
    const match = await findValue(model, resolved.table, resolved.column, value, ctx.query);
    if (match.kind === 'exact') lines.push(ctx.t('agent.result.valueFound', { value, column }));
    else if (match.kind === 'case') lines.push(ctx.t('agent.problem.literalCase', { value, column, spelled: match.spelled }));
    else if (match.kind === 'elsewhere') lines.push(ctx.t('agent.problem.literalElsewhere', { value, column, found: match.column, spelled: match.spelled }));
    else lines.push(ctx.t('agent.problem.literalNotFound', { value, column }));
  }
  return ok(lines.join('\n'), ctx.t('agent.tool.find_values', { column, n: values.length }));
}

function cellText(v: Scalar): string {
  if (v === null) return 'BLANK';
  if (typeof v === 'number' && !Number.isInteger(v)) return String(Math.round(v * 1e6) / 1e6);
  return String(v);
}

async function runQueryTool(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  if (!ctx.permissions.aggregates) throw problem(ctx.t, 'agent.problem.notPermitted');
  const texts = input.measures as string[];
  const groups = input.group_by as Array<{ column: string; date_part: DatePartChoice }>;
  if (!texts.length) throw problem(ctx.t, 'agent.problem.noMeasures');
  if (texts.length > TOOL_LIMITS.queryMeasures) throw problem(ctx.t, 'agent.problem.tooMany', { what: 'measures', max: TOOL_LIMITS.queryMeasures });
  if (groups.length > TOOL_LIMITS.queryGroups) throw problem(ctx.t, 'agent.problem.tooMany', { what: 'group_by', max: TOOL_LIMITS.queryGroups });
  const model = modelSnapshot();
  const temps: Measure[] = [];
  const measureIds = texts.map((text, i) => {
    const existing = /^\s*\[[^\]]*(?:]][^\]]*)*\]\s*$/.test(text) || !/[[(]/.test(text) ? findMeasure(model, text) : undefined;
    if (existing) return existing.id;
    const temp: Measure = { id: `__agent_q${i}`, name: `__agent_q${i}`, tableId: homeTable(model, '', text), expression: text.trim(), format: { kind: 'auto' } };
    temps.push(temp);
    return temp.id;
  });
  const draft: ModelSnapshot = { ...model, measures: [...model.measures, ...temps] };
  compileOrThrow(draft, temps, ctx);
  const builder = new VisualQueryBuilder(draft);
  const keyRefs: FieldRef[] = groups.map((g) => {
    const resolved = resolveColumnRef(draft, g.column);
    if (!resolved) throw problem(ctx.t, 'agent.problem.columnUnknown', { column: g.column });
    const meta = resolved.table.columns.find((c) => c.name === resolved.column)!;
    if (g.date_part !== 'none' && !isDateType(meta.dataType)) throw problem(ctx.t, 'agent.problem.datePart', { field: g.column, part: g.date_part });
    return { kind: 'column', tableId: resolved.table.id, column: resolved.column, ...(g.date_part !== 'none' ? { datePart: g.date_part as DatePart } : {}) };
  });
  const keys = keyRefs.map((r) => builder.resolve(r));
  const compiled = measureIds.map((id) => builder.compile(builder.resolve({ kind: 'measure', measureId: id })));
  const sort = input.sort === 'group_asc' ? (keys.length ? [{ kind: 'key' as const, index: 0, dir: 'asc' as const }] : undefined) : [{ kind: 'measure' as const, index: 0, dir: input.sort === 'value_asc' ? ('asc' as const) : ('desc' as const) }];
  const limit = clamp(Number(input.limit) || 20, 1, TOOL_LIMITS.queryRows);
  const res = await ctx.query(builder.plan(keys, compiled, [], { sort, limit }).sql);
  const columns = [...keyRefs.map((r) => fieldText(draft, r)), ...texts.map((t) => t.trim())];
  const rows = res.rows.map((r) => r.slice(0, columns.length) as Scalar[]);
  const content = [ctx.t('agent.result.queryNote', { rows: rows.length }), columns.join('\t'), ...rows.map((r) => r.map(cellText).join('\t'))].join('\n');
  return ok(content, ctx.t('agent.tool.query', { measures: texts.length, rows: rows.length }), { table: { columns, rows } });
}

/** Dashboard lengkap dari satu permintaan, dengan mesin perancang yang sama seperti di Beranda. */
async function buildDashboard(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const request = String(input.request).trim();
  if (!request) throw problem(ctx.t, 'agent.problem.nameEmpty');
  const made = await composeDashboard(request, { add: input.placement === 'below_active_page' });
  if (!made) throw problem(ctx.t, 'agent.problem.dashboard');
  const model = modelSnapshot();
  const notes = made.notes.map((n) => `- ${n.text}`);
  if (!made.pages.length) throw new ToolProblem([ctx.t('agent.problem.dashboard'), ...notes]);
  const pages = useReportStore.getState().pages.filter((p) => made.pages.some((x) => x.id === p.id) || (input.placement === 'below_active_page' && p.id === useReportStore.getState().activePageId));
  const measures = model.measures.filter((m) => made.measureIds.includes(m.id));
  for (const m of measures) ctx.created.add(m.id);
  for (const p of pages) {
    if (made.pages.some((x) => x.id === p.id)) ctx.created.add(p.id);
    for (const v of p.visuals) if (input.placement !== 'below_active_page' || made.visualIds.includes(v.id)) ctx.created.add(v.id);
  }
  const lines = pages.flatMap((p) => [`## Page ${JSON.stringify(p.name)} (id ${p.id})`, ...p.visuals.map((v) => visualLine(model, v))]);
  const content = [ctx.t('agent.result.dashboard', { pages: made.pages.length, measures: measures.length, relationships: made.relationships }), ...lines, ...(measures.length ? ['', 'Measures:', ...measures.map((m) => `${measureRefText(m.name)} = ${m.expression}`)] : []), ...(notes.length ? ['', 'Notes:', ...notes] : [])].join('\n');
  return ok(content, ctx.t('agent.tool.build_dashboard', { visuals: made.pages.reduce((n, p) => n + p.visuals, 0), pages: made.pages.length }));
}

async function createRelationship(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const model = modelSnapshot();
  const [many, one] = [input.many, input.one].map((text) => {
    const found = resolveColumnRef(model, String(text));
    if (!found) throw problem(ctx.t, 'agent.problem.columnUnknown', { column: String(text) });
    return found;
  }) as [NonNullable<ReturnType<typeof resolveColumnRef>>, NonNullable<ReturnType<typeof resolveColumnRef>>];
  const name = `${columnRefText(many.table.name, many.column)} -> ${columnRefText(one.table.name, one.column)}`;
  const candidate = { fromTableId: many.table.id, fromColumn: many.column, toTableId: one.table.id, toColumn: one.column };
  const { verdict, check } = await evaluateRelationship(candidate);
  if (!verdict.ok) throw problem(ctx.t, 'agent.problem.relationship', { name, reason: ctx.t(`agent.problem.relationship.${verdict.reason}`) });
  const id = ctx.newId('rel');
  useModelStore.getState().addRelationship({ ...candidate, id, active: verdict.active });
  ctx.created.add(id);
  const matched = check.manyRows - check.manyNulls - check.orphanRows;
  return ok(ctx.t(verdict.active ? 'agent.result.relationship' : 'agent.result.relationshipInactive', { name, matched, rows: check.manyRows }), ctx.t('agent.tool.create_relationship', { name }));
}

function setTheme(input: Input, ctx: ToolContext): ToolOutcome {
  const { mode, palette } = input as { mode: 'keep' | 'light' | 'dark'; palette: 'keep' | PaletteId };
  if (mode === 'keep' && palette === 'keep') throw problem(ctx.t, 'agent.problem.noChange');
  useReportStore.getState().setTheme({ ...(mode !== 'keep' ? { mode } : {}), ...(palette !== 'keep' ? { paletteId: palette } : {}) });
  return ok(ctx.t('agent.result.theme'), ctx.t('agent.tool.set_theme'));
}

async function createMeasure(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const name = String(input.name).trim();
  const expression = String(input.expression).trim();
  if (!name) throw problem(ctx.t, 'agent.problem.nameEmpty');
  if (!expression) throw problem(ctx.t, 'agent.problem.emptyExpression');
  const model = modelSnapshot();
  if (findMeasure(model, measureRefText(name))) throw problem(ctx.t, 'agent.problem.nameTaken', { name });
  const description = String(input.description).trim();
  const measure: Measure = {
    id: ctx.newId('msr'),
    name,
    tableId: homeTable(model, String(input.table), expression),
    expression,
    format: formatSpec(input.format as MeasureFormatChoice, model, expression),
    ...(description ? { description } : {}),
  };
  const draft: ModelSnapshot = { ...model, measures: [...model.measures, measure] };
  compileOrThrow(draft, [measure], ctx);
  const literals = await literalProblems(draft, [expression], ctx);
  if (literals.length) throw new ToolProblem(literals);
  useModelStore.getState().upsertMeasure(measure);
  ctx.created.add(measure.id);
  const { preview, note } = await totalFor(draft, measure, ctx);
  return ok(`${ctx.t('agent.result.measureCreated', { name, table: tableName(model, measure.tableId) })}\n${note}`, ctx.t('agent.tool.create_measure', { name }), { preview });
}

async function updateMeasure(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const model = modelSnapshot();
  const current = findMeasure(model, String(input.name));
  if (!current) throw problem(ctx.t, 'agent.problem.measureUnknown', { name: String(input.name) });
  const newName = String(input.new_name).trim();
  const expression = String(input.expression).trim();
  const description = String(input.description).trim();
  const format = input.format as MeasureFormatChoice | 'keep';
  if (!newName && !expression && !description && format === 'keep') throw problem(ctx.t, 'agent.problem.noChange');
  if (newName && lower(newName) !== lower(current.name)) {
    if (findMeasure(model, measureRefText(newName))) throw problem(ctx.t, 'agent.problem.nameTaken', { name: newName });
    const users = measuresUsing(model, current);
    if (users.length) throw problem(ctx.t, 'agent.problem.renameUsed', { name: current.name, users: users.map((m) => m.name).join(', ') });
  }
  const next: Measure = {
    ...current,
    ...(newName ? { name: newName } : {}),
    ...(expression ? { expression } : {}),
    ...(format !== 'keep' ? { format: formatSpec(format, model, expression || current.expression) } : {}),
    ...(description ? { description } : {}),
  };
  const draft: ModelSnapshot = { ...model, measures: model.measures.map((m) => (m.id === next.id ? next : m)) };
  // Measure yang merujuknya harus tetap lolos kompilasi.
  compileOrThrow(draft, [next, ...measuresUsing(draft, next)], ctx);
  if (expression) {
    const literals = await literalProblems(draft, [expression], ctx);
    if (literals.length) throw new ToolProblem(literals);
  }
  saveMeasure(next);
  const { preview, note } = await totalFor(draft, next, ctx);
  return ok(`${ctx.t('agent.result.measureUpdated', { name: next.name })}\n${note}`, ctx.t('agent.tool.update_measure', { name: next.name }), { preview });
}

function deleteMeasure(input: Input, ctx: ToolContext): ToolOutcome {
  const model = modelSnapshot();
  const m = findMeasure(model, String(input.name));
  if (!m) throw problem(ctx.t, 'agent.problem.measureUnknown', { name: String(input.name) });
  const users = measuresUsing(model, m);
  if (users.length) throw problem(ctx.t, 'agent.problem.deleteUsed', { name: m.name, users: users.map((x) => x.name).join(', ') });
  useModelStore.getState().removeMeasure(m.id);
  useReportStore.getState().pruneFields((ref) => ref.kind === 'measure' && ref.measureId === m.id);
  return ok(ctx.t('agent.result.measureDeleted', { name: m.name }), ctx.t('agent.tool.delete_measure', { name: m.name }));
}

function addPage(input: Input, ctx: ToolContext): ToolOutcome {
  const name = String(input.name).trim();
  if (!name) throw problem(ctx.t, 'agent.problem.nameEmpty');
  const id = useReportStore.getState().addPage(name);
  ctx.created.add(id);
  return ok(ctx.t('agent.result.pageAdded', { name, id }), ctx.t('agent.tool.add_page', { name }));
}

async function addVisual(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const page = pageById(String(input.page_id));
  const type = input.type as AgentVisualType;
  const fields = resolveFields(modelSnapshot(), type, input.fields as FieldInput[], ctx.t);
  const def = VISUALS[type];
  const w = Number(input.width) > 0 ? clamp(Number(input.width), 1, GRID_COLS) : def.defaultSize.w;
  const h = Number(input.height) > 0 ? clamp(Number(input.height), 2, 40) : def.defaultSize.h;
  const report = useReportStore.getState();
  report.setActivePage(page.id);
  const id = report.addVisual(type, { w, h });
  const title = String(input.title).trim();
  report.updateVisual(id, { ...(title ? { title } : {}), fields });
  ctx.created.add(id);
  const layout = findVisual(useReportStore.getState().pages, id)!.visual.layout;
  const drawn = type !== 'map' || (await drawOnWorldMap(id));
  return ok([ctx.t('agent.result.visualAdded', { id, type, x: layout.x, y: layout.y, w: layout.w, h: layout.h }), ...(drawn ? [] : [ctx.t('agent.result.noMap')])].join('\n'), ctx.t('agent.tool.add_visual', { type: ctx.t(`vt.${type}` as MessageKey), title: title || ctx.t(`vt.${type}` as MessageKey) }));
}

const LEGEND_TYPES = new Set(['bar', 'column', 'line', 'area', 'pie', 'scatter']);
const LABEL_TYPES = new Set(['bar', 'column', 'line', 'area', 'pie', 'waterfall', 'funnel', 'treemap']);
const SORT_TYPES = new Set(['bar', 'column', 'line', 'area', 'pie']);
const STACK_TYPES = new Set(['bar', 'column', 'area']);
const SERIES_TYPES = new Set(['line', 'area']);
const AGENT_VISUAL_SET: ReadonlySet<string> = new Set(AGENT_VISUALS);

async function updateVisual(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const found = visualById(String(input.visual_id)).visual;
  const shape = input.type === 'keep' || input.type === found.type ? null : (await import('../composer/convert')).convertVisual(found, input.type as VisualType);
  if (input.type !== 'keep' && input.type !== found.type && !shape) throw problem(ctx.t, 'agent.problem.cannotShape', { from: found.type, to: String(input.type) });
  const visual = shape ?? found;
  const type = visual.type;
  const problems: string[] = [];
  const options: Partial<VisualOptions> = {};
  const option = (name: string, value: unknown, allowed: Set<string>, apply: () => void) => {
    if (value === 'keep') return;
    if (!allowed.has(type)) problems.push(ctx.t('agent.problem.optionNotApplicable', { option: name, visual: type }));
    else apply();
  };
  option('legend', input.legend, LEGEND_TYPES, () => (options.showLegend = input.legend === 'on'));
  option('data_labels', input.data_labels, LABEL_TYPES, () => (options.dataLabels = input.data_labels === 'on'));
  option('sort', input.sort, SORT_TYPES, () => (options.sort = input.sort as VisualOptions['sort']));
  option('stacking', input.stacking, STACK_TYPES, () => (options.stacking = input.stacking as VisualOptions['stacking']));
  option('forecast', input.forecast, SERIES_TYPES, () => (options.forecast = { ...(visual.options.forecast ?? {}), enabled: input.forecast === 'on' }));
  option('anomaly', input.anomaly, SERIES_TYPES, () => (options.anomaly = { ...(visual.options.anomaly ?? {}), enabled: input.anomaly === 'on' }));
  if (problems.length) throw new ToolProblem(problems);
  const title = String(input.title).trim();
  let fields: VisualConfig['fields'] | undefined;
  if (input.replace_fields === true) {
    if (!AGENT_VISUAL_SET.has(type)) throw problem(ctx.t, 'agent.problem.fieldsNotSupported', { visual: type });
    fields = resolveFields(modelSnapshot(), type as AgentVisualType, input.fields as FieldInput[], ctx.t);
  }
  if (!title && !fields && !shape && !Object.keys(options).length) throw problem(ctx.t, 'agent.problem.noChange');
  const report = useReportStore.getState();
  if (shape) {
    report.replaceVisual(shape);
    if (type === 'map') await drawOnWorldMap(shape.id);
  }
  if (title || fields) report.updateVisual(visual.id, { ...(title ? { title } : {}), ...(fields ? { fields } : {}) });
  if (Object.keys(options).length) report.updateOptions(visual.id, options);
  const label = title || visual.title || ctx.t(`vt.${type}` as MessageKey);
  return ok(ctx.t('agent.result.visualUpdated', { id: visual.id }), ctx.t('agent.tool.update_visual', { title: label }));
}

function deleteVisual(input: Input, ctx: ToolContext): ToolOutcome {
  const { visual } = visualById(String(input.visual_id));
  useReportStore.getState().removeVisual(visual.id);
  const label = visual.title || ctx.t(`vt.${visual.type}` as MessageKey);
  return ok(ctx.t('agent.result.visualDeleted', { id: visual.id }), ctx.t('agent.tool.delete_visual', { title: label }));
}

async function filterSpec(input: Input, dataType: DataType, table: TableMeta, column: string, datePart: boolean, ctx: ToolContext): Promise<FilterSpec> {
  const kind = String(input.kind);
  const convert = (raw: string): Scalar => {
    const s = raw.trim();
    if (datePart || isNumberType(dataType)) {
      const n = Number(s);
      if (!s || !Number.isFinite(n)) throw problem(ctx.t, 'agent.problem.notNumber', { value: raw });
      return n;
    }
    if (dataType === 'boolean') {
      if (lower(s) === 'true') return true;
      if (lower(s) === 'false') return false;
      throw problem(ctx.t, 'agent.problem.notBoolean', { value: raw });
    }
    if (isDateType(dataType) && !isIsoDate(s.slice(0, 10))) throw problem(ctx.t, 'agent.problem.notDate', { value: raw });
    return raw;
  };
  if (kind === 'include' || kind === 'exclude') {
    const raw = input.values as string[];
    if (!raw.length) throw problem(ctx.t, 'agent.problem.noValues');
    if (raw.length > TOOL_LIMITS.filterValues) throw problem(ctx.t, 'agent.problem.tooMany', { what: 'values', max: TOOL_LIMITS.filterValues });
    const values = raw.map(convert);
    if (dataType === 'text' && !datePart) {
      const model = modelSnapshot();
      const problems: string[] = [];
      const ref = columnRefText(table.name, column);
      for (const v of values as string[]) {
        const match = await findValue(model, table, column, v, ctx.query);
        if (match.kind === 'case') problems.push(ctx.t('agent.problem.literalCase', { value: v, column: ref, spelled: match.spelled }));
        else if (match.kind === 'elsewhere') problems.push(ctx.t('agent.problem.literalElsewhere', { value: v, column: ref, found: match.column, spelled: match.spelled }));
        else if (match.kind === 'missing') problems.push(ctx.t('agent.problem.literalNotFound', { value: v, column: ref }));
      }
      if (problems.length) throw new ToolProblem(problems);
    }
    return { kind: 'basic', mode: kind, values };
  }
  if (kind === 'range') {
    const bound = (raw: unknown): number | string | null => {
      const s = String(raw).trim();
      if (!s) return null;
      const v = convert(s);
      return typeof v === 'boolean' ? null : v;
    };
    const min = bound(input.min);
    const max = bound(input.max);
    if (min === null && max === null) throw problem(ctx.t, 'agent.problem.noBounds');
    return { kind: 'range', min, max };
  }
  const n = Number(input.n);
  if (!Number.isInteger(n) || n < 1) throw problem(ctx.t, 'agent.problem.topN');
  const m = findMeasure(modelSnapshot(), String(input.by_measure));
  if (!m) throw problem(ctx.t, 'agent.problem.measureUnknown', { name: String(input.by_measure) });
  return { kind: 'topN', direction: kind === 'bottom' ? 'bottom' : 'top', n, by: { kind: 'measure', measureId: m.id } };
}

const KIND_OF: Record<string, FilterSpec['kind']> = { include: 'basic', exclude: 'basic', range: 'range', top: 'topN', bottom: 'topN' };

async function addFilter(input: Input, ctx: ToolContext): Promise<ToolOutcome> {
  const scopeName = String(input.scope);
  const report = useReportStore.getState();
  let scope: FilterScope;
  let cards: FilterCard[];
  if (scopeName === 'report') {
    scope = { level: 'report' };
    cards = report.filters;
  } else if (scopeName === 'page') {
    const page = pageById(String(input.target_id));
    scope = { level: 'page', pageId: page.id };
    cards = page.filters ?? [];
  } else {
    const { visual } = visualById(String(input.target_id));
    scope = { level: 'visual', visualId: visual.id };
    cards = visual.filters ?? [];
  }
  const model = modelSnapshot();
  const resolved = resolveColumnRef(model, String(input.column));
  if (!resolved) throw problem(ctx.t, 'agent.problem.columnUnknown', { column: String(input.column) });
  const meta = resolved.table.columns.find((c) => c.name === resolved.column)!;
  const part = input.date_part as DatePartChoice;
  if (part !== 'none' && !isDateType(meta.dataType)) throw problem(ctx.t, 'agent.problem.datePart', { field: String(input.column), part });
  const datePart = part !== 'none';
  const allowed = allowedKinds(datePart ? 'integer' : meta.dataType, datePart, scope.level);
  const kind = KIND_OF[String(input.kind)]!;
  if (!allowed.includes(kind)) throw problem(ctx.t, 'agent.problem.filterKind', { kind: String(input.kind), column: String(input.column) });
  const filter = await filterSpec(input, meta.dataType, resolved.table, resolved.column, datePart, ctx);
  const card: FilterCard = { id: ctx.newId('flt'), field: { tableId: resolved.table.id, column: resolved.column, ...(datePart ? { datePart: part as DatePart } : {}) }, filter };
  report.setFilters(scope, [...cards, card]);
  ctx.created.add(card.id);
  const column = columnRefText(resolved.table.name, resolved.column);
  return ok(ctx.t('agent.result.filterAdded', { id: card.id }), ctx.t('agent.tool.add_filter', { column, scope: ctx.t(`agent.scope.${scope.level}` as MessageKey) }));
}

function removeFilter(input: Input, ctx: ToolContext): ToolOutcome {
  const found = findFilter(String(input.filter_id));
  if (!found) throw new ToolProblem([`Filter ${JSON.stringify(String(input.filter_id))} does not exist. Call get_report for filter ids.`]);
  useReportStore.getState().setFilters(
    found.scope,
    found.cards.filter((c) => c.id !== found.card.id),
  );
  const model = modelSnapshot();
  const column = columnRefText(tableName(model, found.card.field.tableId), found.card.field.column);
  return ok(ctx.t('agent.result.filterRemoved', { id: found.card.id }), ctx.t('agent.tool.remove_filter', { column }));
}

/** Tata letak baris: lebar penuh dibagi rata, sisa pembagian ke visual paling kiri; visual lain di bawahnya. */
export function rowLayouts(page: Page, rows: Array<{ visual_ids: string[]; height: number }>): Array<GridLayout & { i: string }> {
  const byId = new Map(page.visuals.map((v) => [v.id, v]));
  const out: Array<GridLayout & { i: string }> = [];
  let y = 0;
  for (const row of rows) {
    const visuals = row.visual_ids.map((id) => byId.get(id)!);
    const n = visuals.length;
    const base = Math.floor(GRID_COLS / n);
    const rest = GRID_COLS - base * n;
    const h = row.height > 0 ? clamp(row.height, 2, 40) : Math.max(...visuals.map((v) => VISUALS[v.type].defaultSize.h));
    let x = 0;
    visuals.forEach((v, i) => {
      const w = base + (i < rest ? 1 : 0);
      out.push({ i: v.id, x, y, w, h });
      x += w;
    });
    y += h;
  }
  const listed = new Set(out.map((l) => l.i));
  let x = 0;
  let rowH = 0;
  for (const v of page.visuals) {
    if (listed.has(v.id)) continue;
    const w = Math.min(v.layout.w, GRID_COLS);
    if (x + w > GRID_COLS) {
      x = 0;
      y += rowH;
      rowH = 0;
    }
    out.push({ i: v.id, x, y, w, h: v.layout.h });
    x += w;
    rowH = Math.max(rowH, v.layout.h);
  }
  return out;
}

function arrangePage(input: Input, ctx: ToolContext): ToolOutcome {
  const page = pageById(String(input.page_id));
  const rows = input.rows as Array<{ visual_ids: string[]; height: number }>;
  if (!rows.length) throw problem(ctx.t, 'agent.problem.noRows');
  if (rows.length > TOOL_LIMITS.rows) throw problem(ctx.t, 'agent.problem.tooMany', { what: 'rows', max: TOOL_LIMITS.rows });
  const onPage = new Set(page.visuals.map((v) => v.id));
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.visual_ids.length || row.visual_ids.length > 6) throw problem(ctx.t, 'agent.problem.rowSize');
    for (const id of row.visual_ids) {
      if (!onPage.has(id)) throw problem(ctx.t, 'agent.problem.notOnPage', { id, page: page.name });
      if (seen.has(id)) throw problem(ctx.t, 'agent.problem.duplicateVisual', { id });
      seen.add(id);
    }
  }
  const report = useReportStore.getState();
  report.setActivePage(page.id);
  report.setLayouts(page.id, rowLayouts(page, rows));
  return ok(ctx.t('agent.result.arranged', { rows: rows.length }), ctx.t('agent.tool.arrange_page', { page: page.name }));
}

const RUNNERS: Record<AgentToolName, Runner> = {
  get_report: getReport,
  get_model: getModel,
  check_measure: checkMeasure,
  find_values: findValues,
  query: runQueryTool,
  build_dashboard: buildDashboard,
  create_relationship: createRelationship,
  create_measure: createMeasure,
  update_measure: updateMeasure,
  delete_measure: deleteMeasure,
  add_page: addPage,
  add_visual: addVisual,
  update_visual: updateVisual,
  delete_visual: deleteVisual,
  add_filter: addFilter,
  remove_filter: removeFilter,
  arrange_page: arrangePage,
  set_theme: setTheme,
};

/** Alat yang hanya membaca (tidak mengubah laporan atau model). */
export const READ_TOOLS: ReadonlySet<AgentToolName> = new Set(['get_report', 'get_model', 'check_measure', 'find_values', 'query']);

/**
 * Persetujuan pengguna yang dibutuhkan sebelum alat dijalankan: menghapus atau mengubah sesuatu yang
 * sudah ada sebelum percakapan ini. Mengembalikan teks permintaan persetujuan, atau null.
 */
export function approvalNeeded(call: AgentToolCall, ctx: Pick<ToolContext, 'created' | 't'>): string | null {
  const input = (call.input ?? {}) as Input;
  switch (call.name) {
    case 'update_measure':
    case 'delete_measure': {
      const m = findMeasure(modelSnapshot(), String(input.name ?? ''));
      if (!m || ctx.created.has(m.id)) return null;
      return ctx.t(call.name === 'delete_measure' ? 'agent.approve.deleteMeasure' : 'agent.approve.updateMeasure', { name: m.name });
    }
    case 'delete_visual': {
      const found = findVisual(useReportStore.getState().pages, String(input.visual_id ?? ''));
      if (!found || ctx.created.has(found.visual.id)) return null;
      return ctx.t('agent.approve.deleteVisual', { title: found.visual.title || ctx.t(`vt.${found.visual.type}` as MessageKey), page: found.page.name });
    }
    case 'remove_filter': {
      const found = findFilter(String(input.filter_id ?? ''));
      if (!found || ctx.created.has(found.card.id)) return null;
      const model = modelSnapshot();
      return ctx.t('agent.approve.removeFilter', { column: columnRefText(tableName(model, found.card.field.tableId), found.card.field.column) });
    }
    default:
      return null;
  }
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 40)}\n… (truncated, ${text.length - max + 40} characters omitted)`;
}

/** Menjalankan satu pemanggilan alat. Argumen diperiksa terhadap skema lebih dulu; galat dikembalikan sebagai hasil. */
export async function runTool(call: AgentToolCall, ctx: ToolContext, maxContent: number): Promise<ToolOutcome> {
  const def = AGENT_TOOLS.find((d) => d.name === call.name);
  const label = isAgentToolName(call.name) ? ctx.t(`agent.label.${call.name}` as MessageKey) : call.name;
  const fail = (content: string): ToolOutcome => ({ ok: false, content: truncate(content, maxContent), summary: ctx.t('agent.tool.failed', { tool: label }) });
  if (!def) return fail(`Unknown tool ${JSON.stringify(call.name)}.`);
  const name = def.name;
  if (def.requires && !ctx.permissions[def.requires]) return fail(ctx.t('agent.problem.notPermitted'));
  if (call.input === null) return fail('The tool arguments were not valid JSON. Call the tool again with a JSON object.');
  const invalid = schemaProblem(def.input_schema, call.input);
  if (invalid) return fail(`Invalid arguments: ${invalid}.`);
  try {
    const out = await RUNNERS[name](call.input as Input, ctx);
    return { ...out, content: truncate(out.content, maxContent) };
  } catch (e) {
    return fail(e instanceof ToolProblem ? e.problems.join('\n') : ctx.describeError(e));
  }
}
