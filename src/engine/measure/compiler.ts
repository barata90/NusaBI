import { ModelGraph } from '../../model/graph';
import type { DataType, Measure, ModelSnapshot, TableMeta } from '../../model/types';
import { quoteString, sqlNumber } from '../sql';
import type { Node, NodeOf } from './ast';
import { MeasureError, isMeasureError, type Span } from './errors';
import { parseMeasure } from './parser';

/**
 * Kompilator measure → SQL DuckDB.
 *
 * Setiap fungsi agregasi (SUM, COUNTROWS, SUMX, …) dikompilasi menjadi sebuah *atom*:
 * agregasi atas tabel "rumah" dengan konteks filter tertentu (lapisan CALCULATE).
 * Ekspresi measure sendiri menjadi ekspresi skalar SQL yang merujuk kolom-kolom atom.
 * Query planner (src/model/planner.ts) lalu menghitung tiap kelompok atom pada tabel
 * rumahnya masing-masing dan menggabungkannya menurut kunci pengelompokan visual.
 */

export type ValueType = 'number' | 'text' | 'boolean' | 'date' | 'blank' | 'any';

export interface ColRef {
  tableId: string;
  column: string;
}

export interface Resolver {
  col(ref: ColRef): string;
  atom(id: string): string;
}

export interface Frag {
  render(r: Resolver): string;
  type: ValueType;
  cols: ColRef[];
  /** true bila nilai pasti tidak BLANK (literal). */
  nonNull?: boolean;
}

export type AggKind =
  | 'sum'
  | 'avg'
  | 'min'
  | 'max'
  | 'count'
  | 'countrows'
  | 'distinctcount'
  | 'distinctcountnoblank';

export interface FilterSpec {
  tableId: string;
  columns: string[];
  predicate: Frag;
  /** KEEPFILTERS: tidak menimpa filter yang sudah ada pada kolom yang sama. */
  keep: boolean;
  signature: string;
}

export type Removal = { kind: 'all' } | { kind: 'table'; tableId: string } | { kind: 'columns'; cols: ColRef[] };

export interface ContextLayer {
  removals: Removal[];
  filters: FilterSpec[];
}

export interface Atom {
  id: string;
  homeTableId: string;
  agg: AggKind;
  /** Ekspresi tingkat baris atas tabel rumah (dan dimensi lewat RELATED). Null untuk COUNTROWS. */
  value: Frag | null;
  layers: ContextLayer[];
  type: ValueType;
  signature: string;
}

export interface CompiledMeasure {
  frag: Frag;
  atoms: Atom[];
  type: ValueType;
}

/** Resolver kanonis untuk membentuk tanda tangan (signature) yang dapat dibandingkan. */
export const CANONICAL: Resolver = {
  col: (c) => `C${JSON.stringify([c.tableId, c.column])}`,
  atom: (id) => `A(${id})`,
};

export function layersSignature(layers: ContextLayer[]): string {
  return JSON.stringify(
    layers.map((l) => ({
      r: l.removals.map((r) =>
        r.kind === 'all' ? 'all' : r.kind === 'table' ? `t:${r.tableId}` : `c:${JSON.stringify(r.cols)}`,
      ),
      f: l.filters.map((f) => f.signature),
    })),
  );
}

type Env =
  | { mode: 'scalar'; layers: ContextLayer[]; stack: string[] }
  | { mode: 'row'; tableId: string; allowRelated: boolean };

const NULL_FRAG: Frag = { render: () => 'NULL', type: 'blank', cols: [] };

function constFrag(sql: string, type: ValueType): Frag {
  return { render: () => sql, type, cols: [], nonNull: true };
}

function valueTypeOf(dt: DataType): ValueType {
  switch (dt) {
    case 'integer':
    case 'decimal':
      return 'number';
    case 'text':
      return 'text';
    case 'boolean':
      return 'boolean';
    case 'date':
    case 'datetime':
      return 'date';
    default:
      return 'any';
  }
}

function mergeCols(...frags: Frag[]): ColRef[] {
  const seen = new Set<string>();
  const out: ColRef[] = [];
  for (const f of frags) {
    for (const c of f.cols) {
      const key = `${c.tableId}\u0000${c.column}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(c);
      }
    }
  }
  return out;
}

export function quoteTableName(name: string): string {
  return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/** Teks referensi kolom untuk ekspresi, mis. 'Data Penjualan'[Nilai]. */
export function columnRefText(tableName: string, column: string): string {
  return `${quoteTableName(tableName)}[${column.replace(/]/g, ']]')}]`;
}

export function measureRefText(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}

/** Ringkasan fungsi yang didukung (untuk bantuan dan pelengkapan otomatis di editor). */
export const FUNCTION_SIGNATURES: Record<string, string> = {
  SUM: 'SUM(Tabel[Kolom])',
  AVERAGE: 'AVERAGE(Tabel[Kolom])',
  MIN: 'MIN(Tabel[Kolom]) | MIN(a, b)',
  MAX: 'MAX(Tabel[Kolom]) | MAX(a, b)',
  COUNT: 'COUNT(Tabel[Kolom])',
  COUNTA: 'COUNTA(Tabel[Kolom])',
  COUNTROWS: 'COUNTROWS(Tabel)',
  DISTINCTCOUNT: 'DISTINCTCOUNT(Tabel[Kolom])',
  DISTINCTCOUNTNOBLANK: 'DISTINCTCOUNTNOBLANK(Tabel[Kolom])',
  SUMX: 'SUMX(Tabel, ekspresi)',
  AVERAGEX: 'AVERAGEX(Tabel, ekspresi)',
  MINX: 'MINX(Tabel, ekspresi)',
  MAXX: 'MAXX(Tabel, ekspresi)',
  COUNTX: 'COUNTX(Tabel, ekspresi)',
  RELATED: 'RELATED(Dimensi[Kolom])',
  CALCULATE: 'CALCULATE(ekspresi, filter1, filter2, …)',
  ALL: 'ALL(Tabel | Tabel[Kolom], …)',
  REMOVEFILTERS: 'REMOVEFILTERS(Tabel | Tabel[Kolom], …)',
  KEEPFILTERS: 'KEEPFILTERS(Tabel[Kolom] = nilai)',
  DIVIDE: 'DIVIDE(pembilang, penyebut, [alternatif])',
  IF: 'IF(kondisi, jika_benar, [jika_salah])',
  SWITCH: 'SWITCH(ekspresi, nilai1, hasil1, …, [lainnya])',
  BLANK: 'BLANK()',
  ISBLANK: 'ISBLANK(nilai)',
  COALESCE: 'COALESCE(a, b, …)',
  AND: 'AND(a, b)',
  OR: 'OR(a, b)',
  NOT: 'NOT(kondisi)',
  TRUE: 'TRUE()',
  FALSE: 'FALSE()',
  ABS: 'ABS(angka)',
  ROUND: 'ROUND(angka, [desimal])',
  ROUNDUP: 'ROUNDUP(angka, [desimal])',
  ROUNDDOWN: 'ROUNDDOWN(angka, [desimal])',
  INT: 'INT(angka)',
  SQRT: 'SQRT(angka)',
  POWER: 'POWER(angka, pangkat)',
  MOD: 'MOD(angka, pembagi)',
  YEAR: 'YEAR(tanggal)',
  QUARTER: 'QUARTER(tanggal)',
  MONTH: 'MONTH(tanggal)',
  DAY: 'DAY(tanggal)',
  DATE: 'DATE(tahun, bulan, hari)',
  CONCATENATE: 'CONCATENATE(teks1, teks2)',
  UPPER: 'UPPER(teks)',
  LOWER: 'LOWER(teks)',
  LEN: 'LEN(teks)',
  LEFT: 'LEFT(teks, [jumlah])',
  RIGHT: 'RIGHT(teks, [jumlah])',
  MID: 'MID(teks, mulai, jumlah)',
  TRIM: 'TRIM(teks)',
  SUBSTITUTE: 'SUBSTITUTE(teks, lama, baru)',
  VALUE: 'VALUE(teks)',
};

const SIMPLE_AGGS: Record<string, AggKind> = {
  SUM: 'sum',
  AVERAGE: 'avg',
  MIN: 'min',
  MAX: 'max',
  COUNT: 'count',
  COUNTA: 'count',
  DISTINCTCOUNT: 'distinctcount',
  DISTINCTCOUNTNOBLANK: 'distinctcountnoblank',
};

const ITERATORS: Record<string, AggKind> = {
  SUMX: 'sum',
  AVERAGEX: 'avg',
  MINX: 'min',
  MAXX: 'max',
  COUNTX: 'count',
};

export class MeasureCompiler {
  readonly graph: ModelGraph;
  private readonly atomsBySignature = new Map<string, Atom>();
  private readonly astCache = new Map<string, Node>();

  constructor(
    readonly model: ModelSnapshot,
    graph?: ModelGraph,
  ) {
    this.graph = graph ?? new ModelGraph(model.tables, model.relationships);
  }

  /** Mengompilasi teks ekspresi. `selfMeasureId` dipakai untuk deteksi referensi melingkar. */
  compile(expression: string, selfMeasureId?: string): CompiledMeasure {
    const ast = parseMeasure(expression);
    return this.compileAst(ast, selfMeasureId ? [selfMeasureId] : []);
  }

  compileMeasure(measure: Measure): CompiledMeasure {
    return this.compile(measure.expression, measure.id);
  }

  /**
   * Mengompilasi ekspresi tingkat baris atas satu tabel, mis. kolom kalkulasi pada langkah
   * transformasi: `[Harga] * [Jumlah]`. Agregasi dan referensi measure tidak diizinkan.
   */
  compileRowExpression(expression: string, tableId: string): Frag {
    const ast = parseMeasure(expression);
    return this.node(ast, { mode: 'row', tableId, allowRelated: false });
  }

  private compileAst(ast: Node, stack: string[]): CompiledMeasure {
    const used = new Set<string>();
    const env: Env = { mode: 'scalar', layers: [], stack };
    this.usedAtoms = used;
    const frag = this.node(ast, env);
    this.usedAtoms = null;
    const atoms = [...this.atomsBySignature.values()].filter((a) => used.has(a.id));
    return { frag, atoms, type: frag.type };
  }

  private usedAtoms: Set<string> | null = null;

  // ---------------------------------------------------------------------------
  // Resolusi nama

  findTable(name: string): TableMeta | undefined {
    const lower = name.toLowerCase();
    return this.model.tables.find((t) => t.name.toLowerCase() === lower);
  }

  findMeasure(name: string): Measure | undefined {
    const lower = name.toLowerCase();
    return this.model.measures.find((m) => m.name.toLowerCase() === lower);
  }

  private resolveTable(name: string, span: Span): TableMeta {
    const table = this.findTable(name);
    if (!table) throw new MeasureError('unknownTable', span, { table: name });
    return table;
  }

  private resolveColumn(node: NodeOf<'column'>): { table: TableMeta; column: string; type: ValueType } {
    const table = this.resolveTable(node.table, node.span);
    const lower = node.column.toLowerCase();
    const col = table.columns.find((c) => c.name.toLowerCase() === lower);
    if (!col) throw new MeasureError('unknownColumn', node.span, { table: table.name, column: node.column });
    return { table, column: col.name, type: valueTypeOf(col.dataType) };
  }

  private colFrag(tableId: string, column: string, type: ValueType): Frag {
    const ref: ColRef = { tableId, column };
    return { render: (r) => r.col(ref), type, cols: [ref] };
  }

  // ---------------------------------------------------------------------------
  // Kompilasi node

  private node(node: Node, env: Env): Frag {
    switch (node.type) {
      case 'number':
        return constFrag(sqlNumber(node.value), 'number');
      case 'string':
        return constFrag(quoteString(node.value), 'text');
      case 'boolean':
        return constFrag(node.value ? 'TRUE' : 'FALSE', 'boolean');
      case 'column':
        return this.columnNode(node, env);
      case 'bracketRef':
        return this.bracketRef(node, env);
      case 'table':
        throw new MeasureError('tableAsValue', node.span, { table: node.table });
      case 'list':
        throw new MeasureError('listOutsideIn', node.span);
      case 'unary':
        return this.unary(node, env);
      case 'binary':
        return this.binary(node, env);
      case 'in':
        return this.inNode(node, env);
      case 'call':
        return this.call(node, env);
    }
  }

  private columnNode(node: NodeOf<'column'>, env: Env): Frag {
    const { table, column, type } = this.resolveColumn(node);
    if (env.mode === 'scalar') {
      throw new MeasureError('columnOutsideRowContext', node.span, { column: columnRefText(table.name, column) });
    }
    if (table.id !== env.tableId) {
      const rowTable = this.graph.table(env.tableId);
      throw new MeasureError('columnNotInRowContext', node.span, {
        column: columnRefText(table.name, column),
        table: rowTable?.name ?? '',
      });
    }
    return this.colFrag(table.id, column, type);
  }

  private bracketRef(node: NodeOf<'bracketRef'>, env: Env): Frag {
    if (env.mode === 'row') {
      const table = this.graph.table(env.tableId)!;
      const lower = node.name.toLowerCase();
      const col = table.columns.find((c) => c.name.toLowerCase() === lower);
      if (col) return this.colFrag(table.id, col.name, valueTypeOf(col.dataType));
      if (this.findMeasure(node.name)) throw new MeasureError('measureInRowContext', node.span, { name: node.name });
      throw new MeasureError('unknownColumn', node.span, { table: table.name, column: node.name });
    }
    const measure = this.findMeasure(node.name);
    if (!measure) throw new MeasureError('unknownMeasure', node.span, { name: node.name });
    if (env.stack.includes(measure.id)) {
      throw new MeasureError('circularReference', node.span, { name: measure.name });
    }
    let ast = this.astCache.get(measure.id);
    try {
      if (!ast) {
        ast = parseMeasure(measure.expression);
        this.astCache.set(measure.id, ast);
      }
      return this.node(ast, { ...env, stack: [...env.stack, measure.id] });
    } catch (e) {
      if (isMeasureError(e) && e.code === 'circularReference') {
        throw new MeasureError('circularReference', node.span, e.params);
      }
      if (isMeasureError(e)) {
        throw new MeasureError('referencedMeasureInvalid', node.span, { name: measure.name });
      }
      throw e;
    }
  }

  private toNumber(frag: Frag, span: Span): Frag {
    if (frag.type === 'text' || frag.type === 'date') throw new MeasureError('expectedNumeric', span);
    if (frag.type === 'boolean') {
      return { ...frag, type: 'number', render: (r) => `CAST(${frag.render(r)} AS INTEGER)` };
    }
    return frag;
  }

  private toBoolean(frag: Frag, span: Span): Frag {
    if (frag.type === 'text' || frag.type === 'date') throw new MeasureError('expectedBoolean', span);
    if (frag.type === 'number') return { ...frag, type: 'boolean', render: (r) => `(${frag.render(r)} <> 0)` };
    return frag;
  }

  /** Menyamakan tipe cabang (IF, SWITCH, COALESCE) agar CASE di SQL valid. */
  private unify(frags: Frag[]): { frags: Frag[]; type: ValueType } {
    const types = new Set(frags.map((f) => f.type).filter((t) => t !== 'blank' && t !== 'any'));
    if (types.size <= 1) {
      const type = types.size === 1 ? [...types][0]! : frags.some((f) => f.type === 'any') ? 'any' : 'blank';
      return { frags, type };
    }
    if (types.size === 2 && types.has('number') && types.has('boolean')) {
      return {
        frags: frags.map((f) =>
          f.type === 'boolean' ? { ...f, type: 'number', render: (r) => `CAST(${f.render(r)} AS INTEGER)` } : f,
        ),
        type: 'number',
      };
    }
    return {
      frags: frags.map((f) =>
        f.type === 'text' || f.type === 'blank' ? f : { ...f, type: 'text', render: (r) => `CAST(${f.render(r)} AS VARCHAR)` },
      ),
      type: 'text',
    };
  }

  private unary(node: NodeOf<'unary'>, env: Env): Frag {
    const operand = this.node(node.operand, env);
    if (node.op === 'NOT') {
      const b = this.toBoolean(operand, node.operand.span);
      return { type: 'boolean', cols: b.cols, render: (r) => `(NOT COALESCE(${b.render(r)}, FALSE))` };
    }
    const n = this.toNumber(operand, node.operand.span);
    if (node.op === '+') return n;
    return { type: 'number', cols: n.cols, nonNull: n.nonNull, render: (r) => `(-(${n.render(r)}))` };
  }

  private binary(node: NodeOf<'binary'>, env: Env): Frag {
    const left = this.node(node.left, env);
    const right = this.node(node.right, env);
    const cols = mergeCols(left, right);
    switch (node.op) {
      case '+':
      case '-': {
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        if (a.type === 'blank' && b.type === 'blank') return NULL_FRAG;
        if (a.nonNull && b.nonNull) {
          return { type: 'number', cols, nonNull: true, render: (r) => `(${a.render(r)} ${node.op} ${b.render(r)})` };
        }
        // Semantik DAX: BLANK diperlakukan 0 bila operand lain tidak BLANK; BLANK ± BLANK = BLANK.
        return {
          type: 'number',
          cols,
          render: (r) => {
            const A = a.render(r);
            const B = b.render(r);
            return `(CASE WHEN ${A} IS NULL AND ${B} IS NULL THEN NULL ELSE COALESCE(${A}, 0) ${node.op} COALESCE(${B}, 0) END)`;
          },
        };
      }
      case '*': {
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        return {
          type: 'number',
          cols,
          nonNull: a.nonNull && b.nonNull,
          render: (r) => `(${a.render(r)} * ${b.render(r)})`,
        };
      }
      case '/': {
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        // Pembagian dengan 0/BLANK menghasilkan BLANK (DuckDB sendiri mengembalikan Infinity).
        return {
          type: 'number',
          cols,
          render: (r) => `(CAST(${a.render(r)} AS DOUBLE) / NULLIF(${b.render(r)}, 0))`,
        };
      }
      case '^': {
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        return { type: 'number', cols, render: (r) => `power(${a.render(r)}, ${b.render(r)})` };
      }
      case '&':
        return {
          type: 'text',
          cols,
          nonNull: true,
          render: (r) => `concat(CAST(${left.render(r)} AS VARCHAR), CAST(${right.render(r)} AS VARCHAR))`,
        };
      case '&&':
      case '||': {
        const a = this.toBoolean(left, node.left.span);
        const b = this.toBoolean(right, node.right.span);
        const op = node.op === '&&' ? 'AND' : 'OR';
        return {
          type: 'boolean',
          cols,
          render: (r) => `(COALESCE(${a.render(r)}, FALSE) ${op} COALESCE(${b.render(r)}, FALSE))`,
        };
      }
      default:
        return this.comparison(node, left, right, cols);
    }
  }

  private comparison(node: NodeOf<'binary'>, left: Frag, right: Frag, cols: ColRef[]): Frag {
    const op = node.op === '==' ? '=' : node.op;
    // Perbandingan dengan BLANK() → IS NULL / IS NOT NULL.
    if (left.type === 'blank' || right.type === 'blank') {
      const other = left.type === 'blank' ? right : left;
      if (op === '=') return { type: 'boolean', cols, render: (r) => `(${other.render(r)} IS NULL)` };
      if (op === '<>') return { type: 'boolean', cols, render: (r) => `(${other.render(r)} IS NOT NULL)` };
    }
    const lt = left.type;
    const rt = right.type;
    const compatible =
      lt === rt ||
      lt === 'any' ||
      rt === 'any' ||
      lt === 'blank' ||
      rt === 'blank' ||
      (lt === 'date' && rt === 'text' && right.nonNull) ||
      (rt === 'date' && lt === 'text' && left.nonNull) ||
      ((lt === 'boolean' || lt === 'number') && (rt === 'boolean' || rt === 'number'));
    if (!compatible) {
      throw new MeasureError('incompatibleTypes', node.span, { left: lt, right: rt });
    }
    const castBool = (f: Frag, other: Frag): Frag =>
      f.type === 'boolean' && other.type === 'number'
        ? { ...f, render: (r) => `CAST(${f.render(r)} AS INTEGER)` }
        : f;
    const a = castBool(left, right);
    const b = castBool(right, left);
    return { type: 'boolean', cols, render: (r) => `(${a.render(r)} ${op} ${b.render(r)})` };
  }

  private inNode(node: NodeOf<'in'>, env: Env): Frag {
    const operand = this.node(node.operand, env);
    if (node.list.length === 0) return constFrag('FALSE', 'boolean');
    const items = node.list.map((item) => this.node(item, env));
    const hasBlank = items.some((i) => i.type === 'blank');
    const values = items.filter((i) => i.type !== 'blank');
    const cols = mergeCols(operand, ...items);
    return {
      type: 'boolean',
      cols,
      render: (r) => {
        const x = operand.render(r);
        const parts: string[] = [];
        if (values.length) parts.push(`${x} IN (${values.map((v) => v.render(r)).join(', ')})`);
        if (hasBlank) parts.push(`${x} IS NULL`);
        return `(${parts.join(' OR ')})`;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Fungsi

  private arity(node: NodeOf<'call'>, min: number, max: number): void {
    const n = node.args.length;
    if (n < min || n > max) {
      throw new MeasureError('wrongArgCount', node.span, {
        name: node.name,
        min,
        max: Number.isFinite(max) ? max : -1,
        found: n,
      });
    }
  }

  private requireScalar(node: NodeOf<'call'>, env: Env): asserts env is Extract<Env, { mode: 'scalar' }> {
    if (env.mode !== 'scalar') throw new MeasureError('aggregateInRowContext', node.nameSpan, { name: node.name });
  }

  private columnArg(node: NodeOf<'call'>, index: number): { table: TableMeta; column: string; type: ValueType } {
    const arg = node.args[index]!;
    if (arg.type !== 'column') throw new MeasureError('expectedColumn', arg.span, { name: node.name });
    return this.resolveColumn(arg);
  }

  private tableArg(node: NodeOf<'call'>, index: number): TableMeta {
    const arg = node.args[index]!;
    if (arg.type !== 'table') throw new MeasureError('expectedTable', arg.span, { name: node.name });
    return this.resolveTable(arg.table, arg.span);
  }

  private makeAtom(homeTableId: string, agg: AggKind, value: Frag | null, env: Env, type: ValueType): Frag {
    if (env.mode !== 'scalar') throw new Error('atom di luar konteks skalar');
    const signature = JSON.stringify([homeTableId, agg, value ? value.render(CANONICAL) : null, layersSignature(env.layers)]);
    let atom = this.atomsBySignature.get(signature);
    if (!atom) {
      atom = {
        id: `a${this.atomsBySignature.size}`,
        homeTableId,
        agg,
        value,
        layers: env.layers,
        type,
        signature,
      };
      this.atomsBySignature.set(signature, atom);
    }
    this.usedAtoms?.add(atom.id);
    const id = atom.id;
    return { type, cols: [], render: (r) => r.atom(id) };
  }

  private call(node: NodeOf<'call'>, env: Env): Frag {
    const name = node.name;

    if (name in SIMPLE_AGGS) {
      if ((name === 'MIN' || name === 'MAX') && node.args.length === 2) {
        return this.scalarFunction(node, env);
      }
      this.requireScalar(node, env);
      this.arity(node, 1, 1);
      const { table, column, type } = this.columnArg(node, 0);
      const agg = SIMPLE_AGGS[name]!;
      if ((agg === 'sum' || agg === 'avg') && type !== 'number' && type !== 'any') {
        throw new MeasureError('expectedNumeric', node.args[0]!.span, { name });
      }
      const value = this.colFrag(table.id, column, type);
      const resultType: ValueType = agg === 'min' || agg === 'max' ? type : 'number';
      return this.makeAtom(table.id, agg, value, env, resultType);
    }

    if (name === 'COUNTROWS') {
      this.requireScalar(node, env);
      this.arity(node, 1, 1);
      const table = this.tableArg(node, 0);
      return this.makeAtom(table.id, 'countrows', null, env, 'number');
    }

    if (name in ITERATORS) {
      this.requireScalar(node, env);
      this.arity(node, 2, 2);
      const table = this.tableArg(node, 0);
      const agg = ITERATORS[name]!;
      let value = this.node(node.args[1]!, { mode: 'row', tableId: table.id, allowRelated: true });
      if (agg === 'sum' || agg === 'avg') value = this.toNumber(value, node.args[1]!.span);
      const resultType: ValueType = agg === 'min' || agg === 'max' ? value.type : 'number';
      return this.makeAtom(table.id, agg, value, env, resultType);
    }

    if (name === 'RELATED') {
      this.arity(node, 1, 1);
      if (env.mode !== 'row' || !env.allowRelated) {
        throw new MeasureError('columnOutsideRowContext', node.span, { column: 'RELATED' });
      }
      const { table, column, type } = this.columnArg(node, 0);
      if (!this.graph.canReach(env.tableId, table.id)) {
        throw new MeasureError('relatedNotReachable', node.span, {
          table: table.name,
          from: this.graph.table(env.tableId)?.name ?? '',
        });
      }
      return this.colFrag(table.id, column, type);
    }

    if (name === 'CALCULATE') {
      this.requireScalar(node, env);
      this.arity(node, 1, Infinity);
      const layer: ContextLayer = { removals: [], filters: [] };
      for (const arg of node.args.slice(1)) this.filterArgument(arg, layer);
      return this.node(node.args[0]!, { ...env, layers: [...env.layers, layer] });
    }

    if (name === 'ALL' || name === 'REMOVEFILTERS' || name === 'KEEPFILTERS') {
      throw new MeasureError('invalidFilterArgument', node.nameSpan, { name });
    }

    return this.scalarFunction(node, env);
  }

  /** Menerjemahkan argumen filter CALCULATE ke lapisan konteks. */
  private filterArgument(arg: Node, layer: ContextLayer): void {
    if (arg.type === 'call' && (arg.name === 'ALL' || arg.name === 'REMOVEFILTERS')) {
      if (arg.args.length === 0) {
        layer.removals.push({ kind: 'all' });
        return;
      }
      const first = arg.args[0]!;
      if (first.type === 'table') {
        if (arg.args.length > 1) throw new MeasureError('invalidFilterArgument', arg.span, { name: arg.name });
        const table = this.resolveTable(first.table, first.span);
        layer.removals.push({ kind: 'table', tableId: table.id });
        return;
      }
      const cols: ColRef[] = [];
      let tableId: string | null = null;
      for (const a of arg.args) {
        if (a.type !== 'column') throw new MeasureError('expectedColumn', a.span, { name: arg.name });
        const { table, column } = this.resolveColumn(a);
        if (tableId && tableId !== table.id) throw new MeasureError('filterMultipleTables', arg.span);
        tableId = table.id;
        cols.push({ tableId: table.id, column });
      }
      layer.removals.push({ kind: 'columns', cols });
      return;
    }
    if (arg.type === 'call' && arg.name === 'KEEPFILTERS') {
      if (arg.args.length !== 1) {
        throw new MeasureError('wrongArgCount', arg.span, { name: arg.name, min: 1, max: 1, found: arg.args.length });
      }
      layer.filters.push(this.booleanFilter(arg.args[0]!, true));
      return;
    }
    layer.filters.push(this.booleanFilter(arg, false));
  }

  private booleanFilter(arg: Node, keep: boolean): FilterSpec {
    const columnNodes: NodeOf<'column'>[] = [];
    const walk = (n: Node): void => {
      switch (n.type) {
        case 'column':
          columnNodes.push(n);
          break;
        case 'binary':
          walk(n.left);
          walk(n.right);
          break;
        case 'unary':
          walk(n.operand);
          break;
        case 'in':
          walk(n.operand);
          n.list.forEach(walk);
          break;
        case 'call':
          n.args.forEach(walk);
          break;
        case 'list':
          n.items.forEach(walk);
          break;
        default:
          break;
      }
    };
    walk(arg);
    if (columnNodes.length === 0) throw new MeasureError('filterNeedsColumn', arg.span);
    const tables = new Set(columnNodes.map((c) => this.resolveColumn(c).table.id));
    if (tables.size > 1) throw new MeasureError('filterMultipleTables', arg.span);
    const tableId = [...tables][0]!;
    const predicate = this.toBoolean(this.node(arg, { mode: 'row', tableId, allowRelated: false }), arg.span);
    const columns = [...new Set(predicate.cols.map((c) => c.column))];
    return {
      tableId,
      columns,
      predicate,
      keep,
      signature: JSON.stringify([tableId, keep, predicate.render(CANONICAL)]),
    };
  }

  private scalarFunction(node: NodeOf<'call'>, env: Env): Frag {
    const name = node.name;
    const args = (): Frag[] => node.args.map((a) => this.node(a, env));
    const num = (i: number, frags: Frag[]): Frag => this.toNumber(frags[i]!, node.args[i]!.span);

    switch (name) {
      case 'BLANK':
        this.arity(node, 0, 0);
        return NULL_FRAG;
      case 'TRUE':
      case 'FALSE':
        this.arity(node, 0, 0);
        return constFrag(name, 'boolean');
      case 'IF': {
        this.arity(node, 2, 3);
        const f = args();
        const cond = this.toBoolean(f[0]!, node.args[0]!.span);
        const { frags, type } = this.unify([f[1]!, f[2] ?? NULL_FRAG]);
        const [t, e] = frags as [Frag, Frag];
        return {
          type,
          cols: mergeCols(...f),
          render: (r) => `(CASE WHEN ${cond.render(r)} THEN ${t.render(r)} ELSE ${e.render(r)} END)`,
        };
      }
      case 'SWITCH': {
        this.arity(node, 3, Infinity);
        const f = args();
        const subject = f[0]!;
        const rest = f.slice(1);
        const elseFrag = rest.length % 2 === 1 ? rest.pop()! : NULL_FRAG;
        const conds: Frag[] = [];
        const results: Frag[] = [];
        for (let i = 0; i < rest.length; i += 2) {
          conds.push(rest[i]!);
          results.push(rest[i + 1]!);
        }
        const { frags, type } = this.unify([...results, elseFrag]);
        const elseU = frags.pop()!;
        const isTrueSwitch = node.args[0]!.type === 'boolean' || (node.args[0]!.type === 'call' && node.args[0]!.name === 'TRUE');
        return {
          type,
          cols: mergeCols(...f),
          render: (r) => {
            const whens = conds
              .map((c, i) => {
                const when = isTrueSwitch ? c.render(r) : `${subject.render(r)} = ${c.render(r)}`;
                return `WHEN ${when} THEN ${frags[i]!.render(r)}`;
              })
              .join(' ');
            return `(CASE ${whens} ELSE ${elseU.render(r)} END)`;
          },
        };
      }
      case 'DIVIDE': {
        this.arity(node, 2, 3);
        const f = args();
        const a = num(0, f);
        const b = num(1, f);
        const alt = f[2] ? num(2, f) : NULL_FRAG;
        return {
          type: 'number',
          cols: mergeCols(...f),
          render: (r) => {
            const B = b.render(r);
            return `(CASE WHEN ${B} IS NULL OR ${B} = 0 THEN ${alt.render(r)} ELSE CAST(${a.render(r)} AS DOUBLE) / ${B} END)`;
          },
        };
      }
      case 'NOT': {
        this.arity(node, 1, 1);
        const b = this.toBoolean(args()[0]!, node.args[0]!.span);
        return { type: 'boolean', cols: b.cols, render: (r) => `(NOT COALESCE(${b.render(r)}, FALSE))` };
      }
      case 'AND':
      case 'OR': {
        this.arity(node, 2, 2);
        const f = args();
        const a = this.toBoolean(f[0]!, node.args[0]!.span);
        const b = this.toBoolean(f[1]!, node.args[1]!.span);
        return {
          type: 'boolean',
          cols: mergeCols(a, b),
          render: (r) => `(COALESCE(${a.render(r)}, FALSE) ${name} COALESCE(${b.render(r)}, FALSE))`,
        };
      }
      case 'ISBLANK': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'boolean', cols: a.cols, render: (r) => `(${a.render(r)} IS NULL)` };
      }
      case 'COALESCE': {
        this.arity(node, 2, Infinity);
        const { frags, type } = this.unify(args());
        return { type, cols: mergeCols(...frags), render: (r) => `COALESCE(${frags.map((x) => x.render(r)).join(', ')})` };
      }
      case 'MIN':
      case 'MAX': {
        const f = args();
        const { frags, type } = this.unify(f);
        const fn = name === 'MIN' ? 'least' : 'greatest';
        return { type, cols: mergeCols(...f), render: (r) => `${fn}(${frags.map((x) => x.render(r)).join(', ')})` };
      }
      case 'ABS':
      case 'SQRT':
      case 'INT': {
        this.arity(node, 1, 1);
        const a = num(0, args());
        const fn = name === 'ABS' ? 'abs' : name === 'SQRT' ? 'sqrt' : 'floor';
        return { type: 'number', cols: a.cols, render: (r) => `${fn}(${a.render(r)})` };
      }
      case 'ROUND':
      case 'ROUNDUP':
      case 'ROUNDDOWN': {
        this.arity(node, 1, 2);
        const f = args();
        const a = num(0, f);
        const d = f[1] ? num(1, f) : constFrag('0', 'number');
        return {
          type: 'number',
          cols: mergeCols(...f),
          render: (r) => {
            const A = a.render(r);
            const D = d.render(r);
            // Pembulatan menjauhi nol (DAX/Excel). round(…, 9) membersihkan galat representasi
            // floating point, mis. 2.345 * 100 = 234.49999999999997.
            const scaled = `round(abs(CAST(${A} AS DOUBLE)) * power(10, ${D}), 9)`;
            const inner = name === 'ROUND' ? `floor(${scaled} + 0.5)` : name === 'ROUNDUP' ? `ceil(${scaled})` : `floor(${scaled})`;
            return `(sign(${A}) * ${inner} / power(10, ${D}))`;
          },
        };
      }
      case 'POWER': {
        this.arity(node, 2, 2);
        const f = args();
        const a = num(0, f);
        const b = num(1, f);
        return { type: 'number', cols: mergeCols(a, b), render: (r) => `power(${a.render(r)}, ${b.render(r)})` };
      }
      case 'MOD': {
        this.arity(node, 2, 2);
        const f = args();
        const a = num(0, f);
        const b = num(1, f);
        // Tanda hasil mengikuti pembagi (perilaku DAX/Excel).
        return {
          type: 'number',
          cols: mergeCols(a, b),
          render: (r) => {
            const A = a.render(r);
            const B = b.render(r);
            return `(${A} - ${B} * floor(CAST(${A} AS DOUBLE) / NULLIF(${B}, 0)))`;
          },
        };
      }
      case 'YEAR':
      case 'QUARTER':
      case 'MONTH':
      case 'DAY': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        if (a.type !== 'date' && a.type !== 'any' && a.type !== 'blank' && !(a.type === 'text' && a.nonNull)) {
          throw new MeasureError('incompatibleTypes', node.args[0]!.span, { left: 'date', right: a.type });
        }
        const fn = name.toLowerCase();
        return { type: 'number', cols: a.cols, render: (r) => `${fn}(CAST(${a.render(r)} AS DATE))` };
      }
      case 'DATE': {
        this.arity(node, 3, 3);
        const f = args();
        const [y, m, d] = [num(0, f), num(1, f), num(2, f)];
        return {
          type: 'date',
          cols: mergeCols(y, m, d),
          render: (r) => `make_date(CAST(${y.render(r)} AS BIGINT), CAST(${m.render(r)} AS BIGINT), CAST(${d.render(r)} AS BIGINT))`,
        };
      }
      case 'CONCATENATE': {
        this.arity(node, 2, 2);
        const f = args();
        return {
          type: 'text',
          cols: mergeCols(...f),
          nonNull: true,
          render: (r) => `concat(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${f[1]!.render(r)} AS VARCHAR))`,
        };
      }
      case 'UPPER':
      case 'LOWER': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'text', cols: a.cols, render: (r) => `${name.toLowerCase()}(CAST(${a.render(r)} AS VARCHAR))` };
      }
      case 'LEN': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'number', cols: a.cols, render: (r) => `length(CAST(${a.render(r)} AS VARCHAR))` };
      }
      case 'LEFT':
      case 'RIGHT': {
        this.arity(node, 1, 2);
        const f = args();
        const n = f[1] ? num(1, f) : constFrag('1', 'number');
        const fn = name.toLowerCase();
        return {
          type: 'text',
          cols: mergeCols(...f),
          render: (r) => `${fn}(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${n.render(r)} AS BIGINT))`,
        };
      }
      case 'MID': {
        this.arity(node, 3, 3);
        const f = args();
        const start = num(1, f);
        const len = num(2, f);
        return {
          type: 'text',
          cols: mergeCols(...f),
          render: (r) => `substr(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${start.render(r)} AS BIGINT), CAST(${len.render(r)} AS BIGINT))`,
        };
      }
      case 'TRIM': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        // Seperti DAX: spasi di awal/akhir dibuang dan spasi ganda di tengah dirapatkan.
        return { type: 'text', cols: a.cols, render: (r) => `trim(regexp_replace(CAST(${a.render(r)} AS VARCHAR), ' +', ' ', 'g'))` };
      }
      case 'SUBSTITUTE': {
        this.arity(node, 3, 3);
        const f = args();
        return {
          type: 'text',
          cols: mergeCols(...f),
          render: (r) =>
            `replace(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${f[1]!.render(r)} AS VARCHAR), CAST(${f[2]!.render(r)} AS VARCHAR))`,
        };
      }
      case 'VALUE': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'number', cols: a.cols, render: (r) => `TRY_CAST(${a.render(r)} AS DOUBLE)` };
      }
      default:
        throw new MeasureError('unknownFunction', node.nameSpan, { name });
    }
  }
}

/** SQL agregasi untuk sebuah atom dengan ekspresi nilai yang sudah dirender. */
export function aggregateSql(agg: AggKind, value: string | null): string {
  switch (agg) {
    case 'sum':
      return `SUM(${value})`;
    case 'avg':
      return `AVG(${value})`;
    case 'min':
      return `MIN(${value})`;
    case 'max':
      return `MAX(${value})`;
    // Hitungan nol diperlakukan sebagai BLANK, sama seperti DAX.
    case 'count':
      return `NULLIF(COUNT(${value}), 0)`;
    case 'countrows':
      return 'NULLIF(COUNT(*), 0)';
    case 'distinctcount':
      // DISTINCTCOUNT di DAX menghitung BLANK sebagai satu nilai tersendiri.
      return `NULLIF(COUNT(DISTINCT ${value}) + MAX(CASE WHEN ${value} IS NULL THEN 1 ELSE 0 END), 0)`;
    case 'distinctcountnoblank':
      return `NULLIF(COUNT(DISTINCT ${value}), 0)`;
  }
}
