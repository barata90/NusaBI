import type { Node } from '../engine/measure/ast';
import { parseMeasure } from '../engine/measure/parser';
import type { FormatSpec, ModelSnapshot, TableMeta } from '../model/types';
import type { MeasureFormatChoice } from './toolSchemas';

/**
 * Pembantu pemeriksaan argumen agen di browser (Sub-fase 3C, dipakai alat agen sejak 3E): referensi
 * kolom dan measure berbentuk teks, format dan tabel rumah measure baru, serta literal teks di ekspresi
 * yang perlu dicocokkan dengan data.
 */

const lower = (s: string) => s.trim().toLowerCase();

export function findTable(model: ModelSnapshot, name: string): TableMeta | undefined {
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
export function referencedMeasures(expression: string): string[] {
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

export function formatSpec(kind: MeasureFormatChoice, model: ModelSnapshot, expression: string): FormatSpec {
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

/** Tabel rumah: nama yang diberikan bila ada di model; selain itu tabel kolom pertama di ekspresi. */
export function homeTable(model: ModelSnapshot, tableName: string, expression: string): string {
  const named = findTable(model, tableName);
  if (named) return named.id;
  const match = /('(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_]*)\[/u.exec(expression);
  const fromExpr = match ? findTable(model, match[1]!.replace(/^'|'$/g, '').replace(/''/g, "'")) : undefined;
  return fromExpr?.id ?? model.tables[0]?.id ?? '';
}

/** Perbandingan kolom teks dengan literal di ekspresi: `T[c] = "x"`, `T[c] <> "x"`, `T[c] IN {"x", …}`. */
export interface LiteralUse {
  table: TableMeta;
  column: string;
  value: string;
}

export function literalUses(model: ModelSnapshot, expressions: string[]): LiteralUse[] {
  const out = new Map<string, LiteralUse>();
  const add = (col: Node, value: Node) => {
    if (col.type !== 'column' || value.type !== 'string') return;
    const resolved = resolveColumnRef(model, `'${col.table.replace(/'/g, "''")}'[${col.column.replace(/]/g, ']]')}]`);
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
  for (const expression of expressions) {
    try {
      visit(parseMeasure(expression));
    } catch {
      // galat sintaks dilaporkan oleh kompilator
    }
  }
  return [...out.values()];
}
