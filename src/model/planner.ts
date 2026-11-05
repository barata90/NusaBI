import {
  CANONICAL,
  aggregateSql,
  type Atom,
  type ColRef,
  type CompiledMeasure,
  type ContextLayer,
  type Resolver,
} from '../engine/measure/compiler';
import { quoteIdent } from '../engine/sql';
import {
  isEmptyPredicate,
  renderPredicate,
  targetDataType,
  targetExpr,
  type ColumnFilter,
  type FieldTarget,
} from './filters';
import type { ModelGraph } from './graph';
import type { DataType, TableMeta } from './types';

/**
 * Query planner: menerjemahkan permintaan visual (kunci pengelompokan + measure + filter)
 * menjadi satu query SQL DuckDB.
 *
 * Strategi:
 * 1. Setiap atom agregasi diberi konteks efektif: kunci dan filter visual dikurangi/ditimpa
 *    oleh lapisan CALCULATE, lalu dibatasi pada tabel yang dapat dicapai dari tabel rumah
 *    atom (filter mengalir dari sisi one ke sisi many saja).
 * 2. Atom dengan tabel rumah dan konteks efektif sama dihitung dalam satu CTE (g0, g1, …).
 * 3. Himpunan kunci baris adalah gabungan (UNION) kunci tiap CTE; kunci yang tidak relevan bagi
 *    suatu CTE diisi dari domain nilai kolomnya sendiri.
 * 4. Ekspresi skalar measure dievaluasi per baris kunci; baris yang semua measure-nya BLANK dibuang.
 */

export interface SortSpec {
  kind: 'key' | 'measure';
  index: number;
  dir: 'asc' | 'desc';
}

export interface PlanRequest {
  keys: FieldTarget[];
  measures: CompiledMeasure[];
  filters: ColumnFilter[];
  sort?: SortSpec[];
  limit?: number;
  offset?: number;
  /** Pertahankan baris yang seluruh measure-nya BLANK. */
  includeEmpty?: boolean;
}

export interface PlannedQuery {
  sql: string;
  keyColumns: string[];
  measureColumns: string[];
  keyTypes: DataType[];
}

export type PlanErrorCode = 'noCommonTable' | 'unknownTable' | 'unknownColumn';

export class PlanError extends Error {
  constructor(
    readonly code: PlanErrorCode,
    readonly params: Record<string, string> = {},
  ) {
    super(`${code} ${JSON.stringify(params)}`);
    this.name = 'PlanError';
  }
}

interface CtxKey {
  index: number;
  target: FieldTarget;
}

interface CtxFilter {
  tableId: string;
  columns: string[];
  cols: ColRef[];
  render: (r: Resolver) => string;
  signature: string;
}

interface AtomGroup {
  name: string;
  homeTableId: string;
  keys: CtxKey[];
  filters: CtxFilter[];
  atoms: Atom[];
}

export class QueryPlanner {
  constructor(private readonly graph: ModelGraph) {}

  private table(id: string): TableMeta {
    const t = this.graph.table(id);
    if (!t) throw new PlanError('unknownTable', { table: id });
    return t;
  }

  private checkTarget(target: FieldTarget): void {
    const t = this.table(target.tableId);
    if (!t.columns.some((c) => c.name === target.column)) {
      throw new PlanError('unknownColumn', { table: t.name, column: target.column });
    }
  }

  private outerFilters(filters: ColumnFilter[]): CtxFilter[] {
    return filters
      .filter((f) => !isEmptyPredicate(f.predicate))
      .map((f) => {
        this.checkTarget(f.target);
        const ref: ColRef = { tableId: f.target.tableId, column: f.target.column };
        const dataType = targetDataType(f.target, this.graph.tables);
        const render = (r: Resolver): string => renderPredicate(f.predicate, targetExpr(f.target, r.col(ref)), dataType);
        return {
          tableId: f.target.tableId,
          columns: [f.target.column],
          cols: [ref],
          render,
          signature: render(CANONICAL),
        };
      });
  }

  /** Menerapkan lapisan CALCULATE (luar → dalam) pada kunci dan filter visual. */
  private applyLayers(keys: CtxKey[], filters: CtxFilter[], layers: ContextLayer[]): { keys: CtxKey[]; filters: CtxFilter[] } {
    let k = keys;
    let f = filters;
    const touches = (tableId: string, columns: string[]) => (tId: string, cols: string[]) =>
      tId === tableId && cols.some((c) => columns.includes(c));
    for (const layer of layers) {
      for (const removal of layer.removals) {
        if (removal.kind === 'all') {
          k = [];
          f = [];
        } else if (removal.kind === 'table') {
          const expanded = this.graph.expanded(removal.tableId);
          k = k.filter((x) => !expanded.has(x.target.tableId));
          f = f.filter((x) => !expanded.has(x.tableId));
        } else {
          const hit = (tId: string, cols: string[]) =>
            removal.cols.some((rc) => rc.tableId === tId && cols.includes(rc.column));
          k = k.filter((x) => !hit(x.target.tableId, [x.target.column]));
          f = f.filter((x) => !hit(x.tableId, x.columns));
        }
      }
      for (const spec of layer.filters) {
        if (!spec.keep) {
          const hit = touches(spec.tableId, spec.columns);
          k = k.filter((x) => !hit(x.target.tableId, [x.target.column]));
          f = f.filter((x) => !hit(x.tableId, x.columns));
        }
        f = [
          ...f,
          {
            tableId: spec.tableId,
            columns: spec.columns,
            cols: spec.predicate.cols,
            render: spec.predicate.render,
            signature: spec.signature,
          },
        ];
      }
    }
    return { keys: k, filters: f };
  }

  /**
   * Membangun klausa FROM dengan LEFT JOIN dari tabel rumah ke setiap tabel yang dibutuhkan
   * mengikuti jalur relasi many → one. Mengembalikan resolver kolom → alias.
   */
  private fromClause(homeTableId: string, needed: Iterable<string>): { from: string; resolver: Resolver } {
    const home = this.table(homeTableId);
    const alias = new Map<string, string>([[homeTableId, 't0']]);
    const joins: string[] = [];
    for (const tableId of needed) {
      const path = this.graph.pathTo(homeTableId, tableId);
      if (!path) continue;
      for (const rel of path) {
        if (alias.has(rel.toTableId)) continue;
        const a = `t${alias.size}`;
        alias.set(rel.toTableId, a);
        const parent = alias.get(rel.fromTableId)!;
        const target = this.table(rel.toTableId);
        joins.push(
          `LEFT JOIN ${quoteIdent(target.sqlName)} AS ${a} ON ${parent}.${quoteIdent(rel.fromColumn)} = ${a}.${quoteIdent(rel.toColumn)}`,
        );
      }
    }
    const resolver: Resolver = {
      col: (c) => {
        const a = alias.get(c.tableId);
        if (!a) throw new Error(`Tabel ${c.tableId} tidak terjangkau dari ${homeTableId}`);
        return `${a}.${quoteIdent(c.column)}`;
      },
      atom: () => {
        throw new Error('atom tidak valid di tingkat baris');
      },
    };
    return { from: [`${quoteIdent(home.sqlName)} AS t0`, ...joins].join('\n  '), resolver };
  }

  plan(req: PlanRequest): PlannedQuery {
    req.keys.forEach((k) => this.checkTarget(k));
    const keyColumns = req.keys.map((_, i) => `k${i}`);
    const measureColumns = req.measures.map((_, i) => `m${i}`);
    const keyTypes = req.keys.map((k) => targetDataType(k, this.graph.tables));
    const outer = this.outerFilters(req.filters);
    const visualKeys: CtxKey[] = req.keys.map((target, index) => ({ index, target }));

    if (req.measures.length === 0) {
      return { sql: this.keysOnly(visualKeys, outer, req), keyColumns, measureColumns, keyTypes };
    }

    // 1–2. Kelompokkan atom berdasarkan tabel rumah dan konteks efektif.
    const groups = new Map<string, AtomGroup>();
    const atomLocation = new Map<string, { group: AtomGroup; column: string }>();
    const allAtoms = new Map<string, Atom>();
    for (const m of req.measures) for (const a of m.atoms) allAtoms.set(a.id, a);

    for (const atom of allAtoms.values()) {
      const eff = this.applyLayers(visualKeys, outer, atom.layers);
      const reach = this.graph.reachable(atom.homeTableId);
      const keys = eff.keys.filter((k) => reach.has(k.target.tableId));
      const filters = eff.filters.filter((f) => reach.has(f.tableId));
      const signature = JSON.stringify([
        atom.homeTableId,
        keys.map((k) => k.index),
        filters.map((f) => f.signature).sort(),
      ]);
      let group = groups.get(signature);
      if (!group) {
        group = { name: `g${groups.size}`, homeTableId: atom.homeTableId, keys, filters, atoms: [] };
        groups.set(signature, group);
      }
      group.atoms.push(atom);
      atomLocation.set(atom.id, { group, column: `a${group.atoms.length - 1}` });
    }

    const ctes: string[] = [];
    for (const group of groups.values()) ctes.push(`${group.name} AS (\n${this.groupSql(group)}\n)`);

    const finalResolver: Resolver = {
      col: () => {
        throw new Error('kolom telanjang tidak valid pada tingkat measure');
      },
      atom: (id) => {
        const loc = atomLocation.get(id)!;
        return `${loc.group.name}.${quoteIdent(loc.column)}`;
      },
    };

    const measureSelect = req.measures.map((m, i) => {
      const expr = m.frag.render(finalResolver);
      const casted = m.type === 'number' ? `CAST(${expr} AS DOUBLE)` : expr;
      return `${casted} AS ${quoteIdent(measureColumns[i]!)}`;
    });

    let body: string;
    const groupList = [...groups.values()];
    if (visualKeys.length === 0) {
      // Tanpa kunci: setiap CTE agregat menghasilkan tepat satu baris.
      const from = groupList.length ? groupList.map((g) => g.name).join(', ') : '(SELECT 1) AS dummy';
      body = `SELECT ${measureSelect.join(', ')}\nFROM ${from}`;
    } else {
      // 3. Himpunan kunci baris.
      const keyParts: string[] = [];
      const domainCache = new Map<string, string>();
      // Measure tanpa atom (mis. konstanta) memakai domain seluruh kunci.
      const sourcesForKeys: Array<AtomGroup | null> = groupList.length ? groupList : [null];
      for (const group of sourcesForKeys) {
        const present = new Set((group?.keys ?? []).map((k) => k.index));
        const missing = visualKeys.filter((k) => !present.has(k.index));
        const sources: string[] = group ? [group.name] : [];
        const columnSource = new Map<number, string>();
        for (const k of group?.keys ?? []) columnSource.set(k.index, group!.name);
        // Domain kunci yang hilang dikelompokkan per tabel asal kolomnya.
        const byTable = new Map<string, CtxKey[]>();
        for (const k of missing) {
          const list = byTable.get(k.target.tableId) ?? [];
          list.push(k);
          byTable.set(k.target.tableId, list);
        }
        for (const [tableId, keys] of byTable) {
          const domainSig = JSON.stringify([tableId, keys.map((k) => k.index)]);
          let domainName = domainCache.get(domainSig);
          if (!domainName) {
            domainName = `d${domainCache.size}`;
            domainCache.set(domainSig, domainName);
            ctes.push(`${domainName} AS (\n${this.domainSql(tableId, keys, outer)}\n)`);
          }
          sources.push(domainName);
          for (const k of keys) columnSource.set(k.index, domainName);
        }
        const cols = visualKeys.map((k) => `${columnSource.get(k.index)}.${quoteIdent(keyColumns[k.index]!)}`);
        keyParts.push(`SELECT ${cols.join(', ')} FROM ${sources.join(' CROSS JOIN ')}`);
      }
      ctes.push(`keys AS (\n${keyParts.join('\nUNION\n')}\n)`);

      const joins = groupList.map((g) => {
        if (g.keys.length === 0) return `LEFT JOIN ${g.name} ON TRUE`;
        const on = g.keys
          .map((k) => `keys.${quoteIdent(keyColumns[k.index]!)} IS NOT DISTINCT FROM ${g.name}.${quoteIdent(keyColumns[k.index]!)}`)
          .join(' AND ');
        return `LEFT JOIN ${g.name} ON ${on}`;
      });
      const keySelect = keyColumns.map((c) => `keys.${quoteIdent(c)}`);
      body = `SELECT ${[...keySelect, ...measureSelect].join(', ')}\nFROM keys\n${joins.join('\n')}`;
    }

    let sql = `${ctes.length ? `WITH ${ctes.join(',\n')}\n` : ''}SELECT * FROM (\n${body}\n) AS q`;
    // Visual tanpa kunci (card) selalu menampilkan satu baris, walaupun nilainya BLANK.
    if (!req.includeEmpty && measureColumns.length && visualKeys.length) {
      sql += `\nWHERE ${measureColumns.map((c) => `${quoteIdent(c)} IS NOT NULL`).join(' OR ')}`;
    }
    sql += this.orderAndLimit(req, keyColumns, measureColumns);
    return { sql, keyColumns, measureColumns, keyTypes };
  }

  private groupSql(group: AtomGroup): string {
    const needed = new Set<string>();
    for (const k of group.keys) needed.add(k.target.tableId);
    for (const f of group.filters) f.cols.forEach((c) => needed.add(c.tableId));
    for (const a of group.atoms) a.value?.cols.forEach((c) => needed.add(c.tableId));
    const { from, resolver } = this.fromClause(group.homeTableId, needed);
    const select: string[] = group.keys.map(
      (k) => `${targetExpr(k.target, resolver.col({ tableId: k.target.tableId, column: k.target.column }))} AS ${quoteIdent(`k${k.index}`)}`,
    );
    group.atoms.forEach((a, i) => {
      select.push(`${aggregateSql(a.agg, a.value ? a.value.render(resolver) : null)} AS ${quoteIdent(`a${i}`)}`);
    });
    let sql = `  SELECT ${select.join(', ')}\n  FROM ${from}`;
    if (group.filters.length) sql += `\n  WHERE ${group.filters.map((f) => f.render(resolver)).join('\n    AND ')}`;
    if (group.keys.length) sql += `\n  GROUP BY ${group.keys.map((_, i) => i + 1).join(', ')}`;
    return sql;
  }

  /** Nilai unik kolom kunci dari tabelnya sendiri, dengan filter luar yang mencapai tabel tersebut. */
  private domainSql(tableId: string, keys: CtxKey[], outer: CtxFilter[]): string {
    const reach = this.graph.reachable(tableId);
    const filters = outer.filter((f) => reach.has(f.tableId));
    const needed = new Set<string>([tableId]);
    filters.forEach((f) => f.cols.forEach((c) => needed.add(c.tableId)));
    const { from, resolver } = this.fromClause(tableId, needed);
    const select = keys.map(
      (k) => `${targetExpr(k.target, resolver.col({ tableId, column: k.target.column }))} AS ${quoteIdent(`k${k.index}`)}`,
    );
    let sql = `  SELECT DISTINCT ${select.join(', ')}\n  FROM ${from}`;
    if (filters.length) sql += `\n  WHERE ${filters.map((f) => f.render(resolver)).join('\n    AND ')}`;
    return sql;
  }

  /** Visual tanpa measure (mis. tabel berisi kolom saja atau daftar nilai slicer). */
  private keysOnly(keys: CtxKey[], outer: CtxFilter[], req: PlanRequest): string {
    const keyTables = new Set(keys.map((k) => k.target.tableId));
    const base = this.findBaseTable(keyTables);
    const reach = this.graph.reachable(base);
    const filters = outer.filter((f) => reach.has(f.tableId));
    const needed = new Set<string>(keyTables);
    filters.forEach((f) => f.cols.forEach((c) => needed.add(c.tableId)));
    const { from, resolver } = this.fromClause(base, needed);
    const keyColumns = keys.map((k) => `k${k.index}`);
    const select = keys.map(
      (k) =>
        `${targetExpr(k.target, resolver.col({ tableId: k.target.tableId, column: k.target.column }))} AS ${quoteIdent(`k${k.index}`)}`,
    );
    let sql = `SELECT DISTINCT ${select.join(', ')}\nFROM ${from}`;
    if (filters.length) sql += `\nWHERE ${filters.map((f) => f.render(resolver)).join('\n  AND ')}`;
    sql = `SELECT * FROM (\n${sql}\n) AS q`;
    return sql + this.orderAndLimit(req, keyColumns, []);
  }

  /** Mencari tabel dasar yang dapat mencapai seluruh tabel kunci (utamakan salah satu tabel kunci). */
  findBaseTable(tableIds: Set<string>): string {
    const candidates = [...tableIds, ...this.graph.tables.map((t) => t.id).filter((id) => !tableIds.has(id))];
    for (const id of candidates) {
      const reach = this.graph.reachable(id);
      if ([...tableIds].every((t) => reach.has(t))) return id;
    }
    const names = [...tableIds].map((id) => this.graph.table(id)?.name ?? id);
    throw new PlanError('noCommonTable', { tables: names.join(', ') });
  }

  private orderAndLimit(req: PlanRequest, keyColumns: string[], measureColumns: string[]): string {
    const order: string[] = [];
    for (const s of req.sort ?? []) {
      const col = s.kind === 'key' ? keyColumns[s.index] : measureColumns[s.index];
      if (col) order.push(`${quoteIdent(col)} ${s.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST`);
    }
    // Urutan deterministik: tambahkan semua kunci sebagai pemutus seri.
    for (const c of keyColumns) {
      const clause = `${quoteIdent(c)} ASC NULLS LAST`;
      if (!order.some((o) => o.startsWith(quoteIdent(c) + ' '))) order.push(clause);
    }
    let sql = order.length ? `\nORDER BY ${order.join(', ')}` : '';
    if (req.limit != null) sql += `\nLIMIT ${Math.max(0, Math.floor(req.limit))}`;
    if (req.offset) sql += ` OFFSET ${Math.max(0, Math.floor(req.offset))}`;
    return sql;
  }
}
