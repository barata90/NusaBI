import type { Node } from '../engine/measure/ast';
import { MeasureCompiler } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { parseMeasure } from '../engine/measure/parser';
import type { FormatSpec, Measure, ModelSnapshot, TableMeta } from '../model/types';
import type { FieldRef, VisualType, WellId } from '../report/types';
import { VISUALS } from '../visuals/registry';
import type { Proposal, ProposalField, ProposalFormat, ProposalMeasure } from './contract';

/**
 * Pemeriksaan usulan asisten di browser (Sub-fase 3C). Usulan diubah menjadi rencana konkret: measure
 * baru (dengan id), measure jawaban, dan visual dengan referensi field yang sudah diselesaikan. Setiap
 * ekspresi dikompilasi terhadap model + measure baru, sehingga hanya usulan yang lolos kompilator
 * NusaBI yang dapat ditambahkan. Masalah dikembalikan sebagai kode + parameter (dijelaskan lewat i18n,
 * dan dikirim ke asisten pada putaran perbaikan).
 */

export type ProblemCode =
  | 'measureNameEmpty'
  | 'measureNameTaken'
  | 'measureNameDuplicate'
  | 'measureError'
  | 'answerMissing'
  | 'visualColumn'
  | 'visualMeasure'
  | 'visualDatePart'
  | 'visualRequired'
  | 'literalNotFound';

export interface Problem {
  code: ProblemCode;
  params: Record<string, string | number>;
  /** Galat kompilator untuk `measureError` (dijelaskan dengan describeMeasureError). */
  error?: MeasureError;
}

export interface PlannedVisual {
  type: VisualType;
  title: string;
  fields: Partial<Record<WellId, FieldRef[]>>;
}

export interface AssistantPlan {
  /** Measure baru yang akan ditambahkan (urutan usulan). */
  measures: Measure[];
  /** Id measure yang menjawab pertanyaan (baru atau yang sudah ada). */
  answerId: string | null;
  visual: PlannedVisual | null;
  /** Model draf: model saat ini ditambah measure baru (untuk pratinjau). */
  model: ModelSnapshot;
}

export interface CheckResult {
  plan: AssistantPlan | null;
  problems: Problem[];
}

const lower = (s: string) => s.trim().toLowerCase();

function findTable(model: ModelSnapshot, name: string): TableMeta | undefined {
  return model.tables.find((t) => lower(t.name) === lower(name));
}

/** Menyelesaikan teks `Tabel[kolom]` menjadi tabel dan nama kolom sebagaimana tertulis di model. */
export function resolveColumnRef(model: ModelSnapshot, text: string): { table: TableMeta; column: string } | null {
  let node: Node;
  try {
    node = parseMeasure(text);
  } catch {
    return null;
  }
  if (node.type !== 'column') return null;
  const table = findTable(model, node.table);
  const column = table?.columns.find((c) => lower(c.name) === lower(node.column));
  return table && column ? { table, column: column.name } : null;
}

/** Nama measure yang dirujuk ekspresi (`[Nama]` di luar konteks kolom). */
function referencedMeasures(expression: string): string[] {
  const out: string[] = [];
  const visit = (n: Node): void => {
    switch (n.type) {
      case 'bracketRef':
        out.push(n.name);
        return;
      case 'call':
        return n.args.forEach(visit);
      case 'binary':
        visit(n.left);
        return visit(n.right);
      case 'unary':
        return visit(n.operand);
      case 'in':
        visit(n.operand);
        return n.list.forEach(visit);
      case 'list':
        return n.items.forEach(visit);
      case 'var':
        n.vars.forEach((v) => visit(v.value));
        return visit(n.body);
      default:
    }
  };
  try {
    visit(parseMeasure(expression));
  } catch {
    // galat sintaks dilaporkan oleh kompilator
  }
  return out;
}

/** Mata uang measure baru: dari measure yang dirujuk, lalu mata uang yang paling sering dipakai model. */
function pickCurrency(model: ModelSnapshot, expression: string): string {
  const byName = new Map(model.measures.map((m) => [lower(m.name), m]));
  for (const name of referencedMeasures(expression)) {
    const m = byName.get(lower(name));
    if (m?.format.kind === 'currency') return m.format.currency ?? 'IDR';
  }
  const counts = new Map<string, number>();
  for (const m of model.measures) if (m.format.kind === 'currency') counts.set(m.format.currency ?? 'IDR', (counts.get(m.format.currency ?? 'IDR') ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'IDR';
}

function formatSpec(kind: ProposalFormat, model: ModelSnapshot, expression: string): FormatSpec {
  switch (kind) {
    case 'currency':
      return { kind: 'currency', currency: pickCurrency(model, expression), compact: true };
    case 'percent':
      return { kind: 'percent', decimals: 1 };
    case 'number':
      return { kind: 'number' };
    default:
      return { kind: 'auto' };
  }
}

/** Tabel rumah: nama dari usulan bila ada di model; selain itu tabel kolom pertama di ekspresi. */
function homeTable(model: ModelSnapshot, m: ProposalMeasure): string {
  const named = findTable(model, m.table);
  if (named) return named.id;
  const match = /('(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_]*)\[/u.exec(m.expression);
  const fromExpr = match ? findTable(model, match[1]!.replace(/^'|'$/g, '').replace(/''/g, "'")) : undefined;
  return fromExpr?.id ?? model.tables[0]?.id ?? '';
}

export function checkProposal(proposal: Proposal, model: ModelSnapshot, newId: (prefix: string) => string): CheckResult {
  if (proposal.status !== 'ok') return { plan: null, problems: [] };
  const problems: Problem[] = [];
  const existing = new Map(model.measures.map((m) => [lower(m.name), m]));
  const seen = new Set<string>();
  const measures: Measure[] = [];
  for (const [i, pm] of proposal.measures.entries()) {
    const name = pm.name.trim();
    if (!name) {
      problems.push({ code: 'measureNameEmpty', params: { index: i + 1 } });
      continue;
    }
    if (existing.has(lower(name))) {
      problems.push({ code: 'measureNameTaken', params: { name } });
      continue;
    }
    if (seen.has(lower(name))) {
      problems.push({ code: 'measureNameDuplicate', params: { name } });
      continue;
    }
    seen.add(lower(name));
    measures.push({
      id: newId('msr'),
      name,
      tableId: homeTable(model, pm),
      expression: pm.expression.trim(),
      format: formatSpec(pm.format, model, pm.expression),
      ...(pm.description.trim() ? { description: pm.description.trim() } : {}),
    });
  }
  const draft: ModelSnapshot = { ...model, measures: [...model.measures, ...measures] };
  const compiler = new MeasureCompiler(draft);
  for (const m of measures) {
    try {
      compiler.compileMeasure(m);
    } catch (e) {
      if (!(e instanceof MeasureError)) throw e;
      problems.push({ code: 'measureError', params: { name: m.name, expression: m.expression }, error: e });
    }
  }

  const byName = new Map(draft.measures.map((m) => [lower(m.name), m]));
  const answer = proposal.answer.trim() ? byName.get(lower(proposal.answer.replace(/^\[|\]$/g, ''))) : undefined;
  if (!answer) problems.push({ code: 'answerMissing', params: { name: proposal.answer } });

  let visual: PlannedVisual | null = null;
  if (proposal.visual) {
    const v = proposal.visual;
    const columnRefs = (fields: ProposalField[]): FieldRef[] => {
      const out: FieldRef[] = [];
      for (const f of fields) {
        const resolved = resolveColumnRef(draft, f.column);
        if (!resolved) {
          problems.push({ code: 'visualColumn', params: { ref: f.column } });
          continue;
        }
        const col = resolved.table.columns.find((c) => c.name === resolved.column)!;
        if (f.date_part !== 'none' && col.dataType !== 'date' && col.dataType !== 'datetime') {
          problems.push({ code: 'visualDatePart', params: { ref: f.column, part: f.date_part } });
          continue;
        }
        out.push({ kind: 'column', tableId: resolved.table.id, column: resolved.column, ...(f.date_part !== 'none' ? { datePart: f.date_part } : {}) });
      }
      return out;
    };
    const values: FieldRef[] = [];
    for (const name of v.values) {
      const m = byName.get(lower(name.replace(/^\[|\]$/g, '')));
      if (m) values.push({ kind: 'measure', measureId: m.id });
      else problems.push({ code: 'visualMeasure', params: { name } });
    }
    const category = columnRefs(v.category);
    const series = columnRefs(v.series);
    const fields: Partial<Record<WellId, FieldRef[]>> = {};
    switch (v.type) {
      case 'card':
        fields.values = values;
        break;
      case 'pie':
        fields.category = category;
        fields.values = values;
        break;
      case 'table':
        fields.columns = [...category, ...series];
        fields.values = values;
        break;
      case 'matrix':
        fields.rows = category;
        fields.columns = series;
        fields.values = values;
        break;
      default:
        fields.axis = category;
        fields.legend = series;
        fields.values = values;
    }
    // Batas jumlah field per sumur mengikuti definisi visual; kelebihan dipotong.
    for (const well of VISUALS[v.type].wells) {
      const list = fields[well.id];
      if (list && well.max !== undefined && list.length > well.max) fields[well.id] = list.slice(0, well.max);
      if (well.required && !fields[well.id]?.length) problems.push({ code: 'visualRequired', params: { visual: v.type, well: well.id } });
    }
    for (const key of Object.keys(fields) as WellId[]) if (!fields[key]?.length) delete fields[key];
    visual = { type: v.type, title: v.title.trim(), fields };
  }
  return { plan: { measures, answerId: answer?.id ?? null, visual, model: draft }, problems };
}

/** Perbandingan kolom teks dengan literal di measure baru: `T[c] = "x"`, `T[c] <> "x"`, `T[c] IN {"x", …}`. */
export interface LiteralUse {
  table: TableMeta;
  column: string;
  value: string;
}

export function literalUses(plan: AssistantPlan): LiteralUse[] {
  const out = new Map<string, LiteralUse>();
  const add = (col: Node, value: Node) => {
    if (col.type !== 'column' || value.type !== 'string') return;
    const resolved = resolveColumnRef(plan.model, `'${col.table.replace(/'/g, "''")}'[${col.column.replace(/]/g, ']]')}]`);
    if (!resolved) return;
    const meta = resolved.table.columns.find((c) => c.name === resolved.column);
    if (meta?.dataType !== 'text') return;
    out.set(JSON.stringify([resolved.table.id, resolved.column, value.value]), { ...resolved, value: value.value });
  };
  const visit = (n: Node): void => {
    switch (n.type) {
      case 'binary':
        if (n.op === '=' || n.op === '==' || n.op === '<>') {
          add(n.left, n.right);
          add(n.right, n.left);
        }
        visit(n.left);
        return visit(n.right);
      case 'in':
        n.list.forEach((item) => add(n.operand, item));
        visit(n.operand);
        return n.list.forEach(visit);
      case 'call':
        return n.args.forEach(visit);
      case 'unary':
        return visit(n.operand);
      case 'list':
        return n.items.forEach(visit);
      case 'var':
        n.vars.forEach((v) => visit(v.value));
        return visit(n.body);
      default:
    }
  };
  for (const m of plan.measures) {
    try {
      visit(parseMeasure(m.expression));
    } catch {
      // galat sintaks sudah dilaporkan sebagai measureError
    }
  }
  return [...out.values()];
}
