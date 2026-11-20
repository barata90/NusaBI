import {
  CANONICAL,
  aggregateSql,
  effectiveRelationships,
  relationshipKey,
  type Atom,
  type ColRef,
  type CompiledMeasure,
  type ContextLayer,
  type DynamicFilter,
  type Removal,
  type Resolver,
  type Scope,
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
import { renderSet } from './dateSets';
import { sortColumnFor, sortMapSql } from './sortBy';
import { ModelGraph } from './graph';
import type { DataType, TableMeta, Relationship } from './types';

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
  /**
   * Tambahkan kolom urutan `ORDINAL_COLUMN` (1, 2, …) mengikuti ORDER BY hasil akhir, termasuk
   * urutan *sort by column*. Dipakai query lanjutan (mis. statistik deret waktu) yang membungkus
   * hasil ini sebagai subquery, karena urutan baris subquery tidak dijamin SQL.
   */
  ordinal?: boolean;
}

/** Nama kolom urutan hasil bila `PlanRequest.ordinal` aktif. */
export const ORDINAL_COLUMN = '__nusabi_ord';

export interface PlannedQuery {
  sql: string;
  keyColumns: string[];
  measureColumns: string[];
  keyTypes: DataType[];
  /** Kolom urutan hasil (`ORDINAL_COLUMN`) bila diminta lewat `PlanRequest.ordinal`. */
  ordinalColumn?: string;
}

export type PlanErrorCode = 'noCommonTable' | 'unknownTable' | 'unknownColumn' | 'brokenRelationship';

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

/**
 * Filter dinamis yang aktif: kolom `spec.col` dibatasi pada himpunan yang dihitung dari
 * konteks `base` (konteks di luar lapisan CALCULATE yang menambahkannya).
 */
interface CtxDyn {
  spec: DynamicFilter;
  base: CtxState;
  signature: string;
}

/** Konteks filter efektif sebuah atom: kunci visual, filter statis, dan filter dinamis. */
interface CtxState {
  keys: CtxKey[];
  filters: CtxFilter[];
  dyns: CtxDyn[];
}

interface AtomGroup {
  name: string;
  homeTableId: string;
  state: CtxState;
  atoms: Atom[];
  /** Indeks kunci visual yang dihasilkan CTE grup (langsung + dibawa himpunan dinamis). */
  outKeys: number[];
  /** Planner dengan graf relasi efektif grup (berbeda dari model bila memakai USERELATIONSHIP). */
  planner: QueryPlanner;
}

/** Status per pemanggilan plan(): CTE himpunan dinamis yang sudah dibuat. */
interface PlanCtx {
  ctes: string[];
  sets: Map<string, { name: string; anchor: number[] }>;
}

/** Hasil penyusunan FROM … JOIN … WHERE untuk tabel rumah dalam sebuah konteks. */
interface Relation {
  from: string;
  where: string[];
  /** Ekspresi SQL per indeks kunci visual yang dihasilkan relasi ini. */
  keyExprs: Map<number, string>;
  resolver: Resolver;
}

/** Indeks kunci *context transition* dimulai dari sini agar tidak bertabrakan dengan kunci visual. */
const TRANSITION_BASE = 1000;

export class QueryPlanner {
  /** Planner turunan per himpunan relasi aktif (USERELATIONSHIP). */
  private readonly variants = new Map<string, QueryPlanner>();

  constructor(
    private readonly graph: ModelGraph,
    /** Kunci himpunan relasi aktif bila planner ini turunan USERELATIONSHIP (kosong untuk model). */
    private readonly relKey = '',
    /** Indeks kunci per kolom context transition (dibagi dengan planner turunan). */
    private readonly transitionIndex = new Map<string, number>(),
  ) {}

  /** Indeks kunci tambahan untuk kolom yang difilter oleh context transition. */
  private transitionKey(col: ColRef): number {
    const id = `${col.tableId}\u0000${col.column}`;
    let index = this.transitionIndex.get(id);
    if (index === undefined) {
      index = TRANSITION_BASE + this.transitionIndex.size;
      this.transitionIndex.set(id, index);
    }
    return index;
  }

  /**
   * Planner untuk sebuah atom: atom yang lapisannya memuat USERELATIONSHIP dihitung dengan graf
   * relasi efektifnya (propagasi filter, perluasan tabel untuk ALL, dan JOIN mengikuti relasi itu).
   */
  private plannerFor(atom: Atom): QueryPlanner {
    const rels = effectiveRelationships(this.graph.relationships, atom.layers);
    if (!rels) return this;
    const key = relationshipKey(rels);
    if (key === relationshipKey(this.graph.relationships)) return this;
    let variant = this.variants.get(key);
    if (!variant) {
      variant = new QueryPlanner(new ModelGraph(this.graph.tables, rels), key, this.transitionIndex);
      this.variants.set(key, variant);
    }
    return variant;
  }

  /**
   * T19: relasi yang kolom kuncinya sudah tidak ada (mis. dihapus atau diganti nama lewat langkah
   * transformasi) menghasilkan galat yang menyebut relasinya, bukan galat SQL mentah.
   */
  private checkRelationshipColumns(rel: Relationship): void {
    const source = this.table(rel.fromTableId);
    const target = this.table(rel.toTableId);
    for (const [t, column] of [[source, rel.fromColumn], [target, rel.toColumn]] as const) {
      if (!t.columns.some((c) => c.name === column)) {
        throw new PlanError('brokenRelationship', { from: `${source.name}[${rel.fromColumn}]`, to: `${target.name}[${rel.toColumn}]`, table: t.name, column });
      }
    }
  }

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

  private stateSignature(s: CtxState): string {
    return JSON.stringify([s.keys.map((k) => k.index), s.filters.map((f) => f.signature).sort(), s.dyns.map((d) => d.signature).sort()]);
  }

  /** Predikat "terkena" sebuah penghapusan filter untuk kunci, filter statis, dan filter dinamis. */
  private hitOf(removal: Removal | Scope): {
    key: (k: CtxKey) => boolean;
    filter: (f: CtxFilter) => boolean;
    dyn: (d: CtxDyn) => boolean;
  } {
    const colMatch = (cols: ColRef[]) => (tableId: string, column: string) => cols.some((c) => c.tableId === tableId && c.column === column);
    switch (removal.kind) {
      case 'all':
        return { key: () => true, filter: () => true, dyn: () => true };
      case 'table': {
        const exp = this.graph.expanded(removal.tableId);
        return { key: (k) => exp.has(k.target.tableId), filter: (f) => exp.has(f.tableId), dyn: (d) => exp.has(d.spec.col.tableId) };
      }
      case 'columns': {
        const m = colMatch(removal.cols);
        return {
          key: (k) => m(k.target.tableId, k.target.column),
          filter: (f) => f.columns.some((c) => m(f.tableId, c)),
          dyn: (d) => m(d.spec.col.tableId, d.spec.col.column),
        };
      }
      case 'allExcept': {
        const exp = this.graph.expanded(removal.tableId);
        const kept = colMatch(removal.keep);
        return {
          key: (k) => exp.has(k.target.tableId) && !kept(k.target.tableId, k.target.column),
          filter: (f) => exp.has(f.tableId) && !(f.columns.length > 0 && f.columns.every((c) => kept(f.tableId, c))),
          dyn: (d) => exp.has(d.spec.col.tableId) && !kept(d.spec.col.tableId, d.spec.col.column),
        };
      }
      case 'selected':
        return this.hitOf(removal.scope);
    }
  }

  private remove(s: CtxState, removal: Removal | Scope): CtxState {
    const hit = this.hitOf(removal);
    return { keys: s.keys.filter((k) => !hit.key(k)), filters: s.filters.filter((f) => !hit.filter(f)), dyns: s.dyns.filter((d) => !hit.dyn(d)) };
  }

  /**
   * Menerapkan lapisan CALCULATE (luar → dalam). Dalam satu lapisan, semua argumen filter
   * dievaluasi di konteks luar lapisan: penghapusan (ALL, ALLEXCEPT, ALLSELECTED, dan penghapusan
   * implisit filter yang ditimpa) diterapkan lebih dulu, lalu konteks yang dipertahankan FILTER(T, …)
   * dipulihkan, lalu semua filter lapisan ditambahkan (diiriskan satu sama lain).
   */
  private applyLayers(initial: CtxState, layers: ContextLayer[], outer: CtxFilter[]): CtxState {
    let s = initial;
    for (const layer of layers) {
      const pre = s;
      for (const removal of layer.removals) {
        s = this.remove(s, removal);
        if (removal.kind === 'selected') {
          // Pulihkan filter tingkat laporan (slicer, cross-filter, drill) di dalam cakupan.
          const hit = this.hitOf(removal.scope);
          const restore = outer.filter((f) => hit.filter(f) && !s.filters.some((x) => x.signature === f.signature));
          s = { ...s, filters: [...s.filters, ...restore] };
        }
      }
      for (const spec of layer.filters) {
        if (!spec.keep) s = this.remove(s, { kind: 'columns', cols: spec.columns.map((column) => ({ tableId: spec.tableId, column })) });
      }
      for (const dyn of layer.dynamics ?? []) s = this.remove(s, { kind: 'columns', cols: [dyn.col] });
      for (const tableId of layer.retains ?? []) {
        const hit = this.hitOf({ kind: 'table', tableId });
        s = {
          keys: [...s.keys, ...pre.keys.filter((k) => hit.key(k) && !s.keys.includes(k))],
          filters: [...s.filters, ...pre.filters.filter((f) => hit.filter(f) && !s.filters.includes(f))],
          dyns: [...s.dyns, ...pre.dyns.filter((d) => hit.dyn(d) && !s.dyns.includes(d))],
        };
      }
      const added: CtxFilter[] = layer.filters.map((spec) => ({
        tableId: spec.tableId,
        columns: spec.columns,
        cols: spec.predicate.cols,
        render: spec.predicate.render,
        signature: spec.signature,
      }));
      const dyns: CtxDyn[] = (layer.dynamics ?? []).map((spec) => {
        // CALCULATETABLE sebagai filter: himpunan dihitung di konteks luar yang diubah filternya.
        const base = spec.baseLayers ? this.applyLayers(pre, spec.baseLayers, outer) : pre;
        return { spec, base, signature: JSON.stringify([spec.signature, this.stateSignature(base)]) };
      });
      s = { keys: s.keys, filters: [...s.filters, ...added], dyns: [...s.dyns, ...dyns] };
      if (layer.transition) {
        // Context transition: kolom difilter pada nilai baris iterasi (filter lain pada kolom itu
        // ditimpa), dinyatakan sebagai kunci tambahan yang dicocokkan dengan domain iterasi.
        const col = layer.transition;
        s = this.remove(s, { kind: 'columns', cols: [col] });
        s = { ...s, keys: [...s.keys, { index: this.transitionKey(col), target: { tableId: col.tableId, column: col.column } }] };
      }
    }
    return s;
  }

  /**
   * Kondisi SQL keberadaan baris BLANK virtual sebuah tabel (DAX menambahkannya bila ada baris di sisi
   * many yang kuncinya BLANK atau tidak cocok, termasuk lewat baris BLANK tabel perantara).
   */
  private blankRowSql(tableId: string, depth = 0): string | null {
    if (depth > this.graph.relationships.length) return null;
    const target = this.table(tableId);
    const parts: string[] = [];
    for (const r of this.graph.relationships) {
      if (!r.active || r.toTableId !== tableId) continue;
      const from = this.table(r.fromTableId);
      this.checkRelationshipColumns(r);
      const direct = `EXISTS (SELECT 1 FROM ${quoteIdent(from.sqlName)} AS f WHERE NOT EXISTS (SELECT 1 FROM ${quoteIdent(target.sqlName)} AS d WHERE d.${quoteIdent(r.toColumn)} = f.${quoteIdent(r.fromColumn)}))`;
      const via = this.blankRowSql(r.fromTableId, depth + 1);
      parts.push(via ? `(${direct} OR ${via})` : direct);
    }
    return parts.length ? `(${parts.join(' OR ')})` : null;
  }

  /**
   * Domain iterasi context transition (k…, v): nilai kolom yang terlihat di konteks `state`
   * (VALUES) atau semua nilai kolom (ALL), ditambah baris BLANK virtual bila ada dan lolos filter
   * (semua kolom tabel itu bernilai BLANK), sama dengan DAX.
   */
  private iterDomainSql(col: ColRef, domain: 'visible' | 'all', state: CtxState, pc: PlanCtx): { sql: string; anchor: number[] } {
    const base: CtxState = domain === 'all' ? { keys: [], filters: [], dyns: [] } : this.restrict(state, col.tableId);
    const rel = this.relation(col.tableId, base, pc);
    const anchor = [...rel.keyExprs.keys()];
    const select = [...anchor.map((i) => `${rel.keyExprs.get(i)} AS k${i}`), `${rel.resolver.col(col)} AS v`];
    let sql = `SELECT DISTINCT ${select.join(', ')}\n  FROM ${rel.from}${rel.where.length ? `\n  WHERE ${rel.where.join('\n    AND ')}` : ''}`;
    const blank = this.blankRowSql(col.tableId);
    if (blank && base.dyns.length === 0) {
      const typed = (c: ColRef) => `CAST(NULL AS ${this.table(c.tableId).columns.find((x) => x.name === c.column)?.sqlType ?? 'VARCHAR'})`;
      const nulls: Resolver = {
        col: typed,
        atom: () => {
          throw new Error('atom tidak valid pada baris BLANK');
        },
      };
      const keySelect = anchor.map((i) => {
        const k = base.keys.find((x) => x.index === i)!;
        return `${targetExpr(k.target, typed({ tableId: k.target.tableId, column: k.target.column }))} AS k${i}`;
      });
      const where = [blank, ...base.filters.map((f) => f.render(nulls))];
      sql += `\nUNION\nSELECT ${[...keySelect, `${typed(col)} AS v`].join(', ')} WHERE ${where.join(' AND ')}`;
    }
    return { sql, anchor };
  }

  /** Konteks yang relevan bagi tabel rumah: hanya yang dapat dicapai (filter mengalir one → many). */
  private restrict(s: CtxState, homeTableId: string): CtxState {
    const reach = this.graph.reachable(homeTableId);
    return {
      keys: s.keys.filter((k) => reach.has(k.target.tableId)),
      filters: s.filters.filter((f) => reach.has(f.tableId)),
      dyns: s.dyns.filter((d) => reach.has(d.spec.col.tableId)),
    };
  }

  /**
   * Membangun klausa FROM dengan LEFT JOIN dari tabel rumah ke setiap tabel yang dibutuhkan
   * mengikuti jalur relasi many → one. Mengembalikan resolver kolom → alias.
   */
  private fromClause(homeTableId: string, needed: Iterable<string>, homeSource?: string): { from: string; resolver: Resolver } {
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
        this.checkRelationshipColumns(rel);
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
    return { from: [`${homeSource ?? quoteIdent(home.sqlName)} AS t0`, ...joins].join('\n  '), resolver };
  }

  /**
   * FROM … JOIN … WHERE untuk tabel rumah dalam konteks `state` (sudah dibatasi pada tabel yang
   * terjangkau). Setiap filter dinamis di-JOIN sebagai relasi (k…, v): kolomnya harus bernilai v,
   * dan kunci yang ikut menentukan himpunan dicocokkan atau dibawa sebagai kunci keluaran.
   */
  private relation(homeTableId: string, state: CtxState, pc: PlanCtx, extraCols: ColRef[] = [], homeSource?: string): Relation {
    const needed = new Set<string>();
    for (const k of state.keys) needed.add(k.target.tableId);
    for (const f of state.filters) f.cols.forEach((c) => needed.add(c.tableId));
    for (const d of state.dyns) needed.add(d.spec.col.tableId);
    for (const c of extraCols) needed.add(c.tableId);
    const { from, resolver } = this.fromClause(homeTableId, needed, homeSource);
    const keyExprs = new Map<number, string>();
    const direct = new Set<number>();
    for (const k of state.keys) {
      keyExprs.set(k.index, targetExpr(k.target, resolver.col({ tableId: k.target.tableId, column: k.target.column })));
      direct.add(k.index);
    }
    const joins: string[] = [];
    state.dyns.forEach((d, i) => {
      const set = this.setCte(d, pc);
      const x = `x${i}`;
      const colSql = resolver.col(d.spec.col);
      const on = [d.spec.isDate ? `CAST(${colSql} AS DATE) = ${x}.v` : `${colSql} IS NOT DISTINCT FROM ${x}.v`];
      for (const index of set.anchor) {
        const known = keyExprs.get(index);
        if (known !== undefined) on.push(`${x}.k${index} IS NOT DISTINCT FROM ${known}`);
        else keyExprs.set(index, `${x}.k${index}`);
      }
      joins.push(`JOIN ${set.name} AS ${x} ON ${on.join(' AND ')}`);
    });
    return {
      from: [from, ...joins].join('\n  '),
      where: state.filters.map((f) => f.render(resolver)),
      keyExprs: new Map([...keyExprs].sort((a, b) => a[0] - b[0])),
      resolver,
    };
  }

  /** CTE relasi himpunan (k…, v) untuk filter dinamis; dibuat sekali per tanda tangan. */
  private setCte(d: CtxDyn, pc: PlanCtx): { name: string; anchor: number[] } {
    const cacheKey = `${this.relKey}|${d.signature}`;
    const existing = pc.sets.get(cacheKey);
    if (existing) return existing;
    const col = d.spec.col;
    const table = this.table(col.tableId);
    // Nilai yang terlihat: kolom pada tabelnya sendiri di konteks luar lapisan.
    const base = this.relation(col.tableId, this.restrict(d.base, col.tableId), pc);
    const anchor = [...base.keyExprs.keys()];
    const colSql = base.resolver.col(col);
    const value = d.spec.isDate ? `CAST(${colSql} AS DATE)` : colSql;
    const where = [...base.where, ...(d.spec.isDate ? [`${colSql} IS NOT NULL`] : [])];
    const keySelect = anchor.map((i) => `${base.keyExprs.get(i)} AS k${i}`);
    const visible = `SELECT DISTINCT ${[...keySelect, `${value} AS v`].join(', ')}\n  FROM ${base.from}${where.length ? `\n  WHERE ${where.join('\n    AND ')}` : ''}`;
    const all = `SELECT DISTINCT CAST(${quoteIdent(col.column)} AS DATE) AS v FROM ${quoteIdent(table.sqlName)} WHERE ${quoteIdent(col.column)} IS NOT NULL`;
    const sql = d.spec.isDate ? renderSet(d.spec.set, { visible, all, keys: anchor.map((i) => `k${i}`) }) : visible;
    const name = `s${pc.sets.size}`;
    pc.ctes.push(`${name} AS (\n${sql}\n)`);
    const entry = { name, anchor };
    pc.sets.set(cacheKey, entry);
    return entry;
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

    // 1–2. Kelompokkan atom berdasarkan tabel rumah dan konteks efektif. Atom iterasi dengan
    // context transition dihitung terpisah (langkah 3b); atom di dalamnya menjadi grup dalam yang
    // membawa kunci transition dan tidak ikut membentuk baris kunci.
    const groups = new Map<string, AtomGroup>();
    const innerGroups = new Map<string, AtomGroup>();
    const atomLocation = new Map<string, { name: string; column: string }>();
    const allAtoms = new Map<string, Atom>();
    // Atom iterasi dapat merujuk atom konteks luar (variabel); semua dihitung sebagai atom tingkat atas.
    const collect = (a: Atom): void => {
      if (allAtoms.has(a.id)) return;
      allAtoms.set(a.id, a);
      a.iter?.outer.forEach(collect);
    };
    for (const m of req.measures) m.atoms.forEach(collect);
    const initial: CtxState = { keys: visualKeys, filters: outer, dyns: [] };
    // Urutan CTE iterasi: atom luar yang dirujuk iterasi lain dihitung lebih dulu.
    const iters: Atom[] = [];
    const orderIter = (a: Atom): void => {
      if (!a.iter || iters.includes(a)) return;
      a.iter.outer.forEach(orderIter);
      iters.push(a);
    };
    allAtoms.forEach(orderIter);

    const place = (atom: Atom, target: Map<string, AtomGroup>, prefix: string): void => {
      const planner = this.plannerFor(atom);
      const state = planner.restrict(planner.applyLayers(initial, atom.layers, outer), atom.homeTableId);
      const signature = JSON.stringify([atom.homeTableId, planner.relKey, this.stateSignature(state)]);
      let group = target.get(signature);
      if (!group) {
        group = { name: `${prefix}${target.size}`, homeTableId: atom.homeTableId, state, atoms: [], outKeys: [], planner };
        target.set(signature, group);
      }
      if (!group.atoms.includes(atom)) group.atoms.push(atom);
      atomLocation.set(`${prefix}:${atom.id}`, { name: group.name, column: `a${group.atoms.indexOf(atom)}` });
    };
    for (const atom of allAtoms.values()) if (!atom.iter) place(atom, groups, 'g');
    for (const it of iters) for (const a of it.iter!.atoms) place(a, innerGroups, 'gi');

    const pc: PlanCtx = { ctes: [], sets: new Map() };
    for (const group of [...groups.values(), ...innerGroups.values()]) {
      const sql = group.planner.groupSql(group, pc);
      pc.ctes.push(`${group.name} AS (\n${sql}\n)`);
    }
    const ctes = pc.ctes;

    // 3b. Atom iterasi: per baris kunci visual, ekspresi dievaluasi untuk setiap nilai domain
    // (kolom iterasi = nilai itu), lalu diagregasi. Dihitung sesudah CTE kunci bila ada kunci.
    const iterCte = (it: Atom, index: number): string => {
      const spec = it.iter!;
      const planner = this.plannerFor(it);
      const domain = planner.iterDomainSql(spec.col, spec.domain, planner.applyLayers(initial, it.layers, outer), pc);
      const t = this.transitionKey(spec.col);
      const name = `it${index}`;
      const x = `x${index}`;
      const used = new Map<string, AtomGroup>();
      for (const a of spec.atoms) {
        const loc = atomLocation.get(`gi:${a.id}`)!;
        const group = [...innerGroups.values()].find((g) => g.name === loc.name)!;
        used.set(group.name, group);
      }
      const joins = [...used.values()].map((g) => {
        const on = g.outKeys.map((k) => {
          if (k === t) return `${g.name}.${quoteIdent(`k${k}`)} IS NOT DISTINCT FROM ${x}.v`;
          if (k >= TRANSITION_BASE) throw new Error('kunci transition tidak dikenal');
          return `${g.name}.${quoteIdent(`k${k}`)} IS NOT DISTINCT FROM keys.${quoteIdent(keyColumns[k]!)}`;
        });
        return `LEFT JOIN ${g.name} ON ${on.length ? on.join(' AND ') : 'TRUE'}`;
      });
      // Atom konteks luar: CTE grup tingkat atas (kunci visual) atau CTE iterasi lain (semua kunci).
      const outerNames = new Set<string>();
      for (const a of spec.outer) {
        const loc = atomLocation.get(`g:${a.id}`)!;
        if (outerNames.has(loc.name)) continue;
        outerNames.add(loc.name);
        const group = groups.get([...groups.keys()].find((k) => groups.get(k)!.name === loc.name) ?? '');
        const outKeys = group ? group.outKeys : visualKeys.map((k) => k.index);
        const on = outKeys.map((k) => `${loc.name}.${quoteIdent(`k${k}`)} IS NOT DISTINCT FROM keys.${quoteIdent(keyColumns[k]!)}`);
        joins.push(`LEFT JOIN ${loc.name} ON ${on.length ? on.join(' AND ') : 'TRUE'}`);
      }
      const resolver: Resolver = {
        col: (c) => {
          if (c.tableId === spec.col.tableId && c.column === spec.col.column) return `${x}.v`;
          throw new Error('kolom tidak valid pada iterasi');
        },
        atom: (id) => {
          const loc = atomLocation.get(`gi:${id}`) ?? atomLocation.get(`g:${id}`)!;
          return `${loc.name}.${quoteIdent(loc.column)}`;
        },
      };
      const value = aggregateSql(it.agg, spec.frag.render(resolver));
      atomLocation.set(`g:${it.id}`, { name, column: 'a0' });
      if (visualKeys.length === 0) {
        return `${name} AS (\n  SELECT ${value} AS "a0"\n  FROM (${domain.sql}) AS ${x}\n  ${joins.join('\n  ')}\n)`;
      }
      const anchorOn = domain.anchor.map((k) => `${x}.k${k} IS NOT DISTINCT FROM keys.${quoteIdent(keyColumns[k]!)}`);
      const keyCols = keyColumns.map((c) => `keys.${quoteIdent(c)}`);
      return `${name} AS (\n  SELECT ${[...keyCols, `${value} AS "a0"`].join(', ')}\n  FROM keys\n  JOIN (${domain.sql}) AS ${x} ON ${anchorOn.length ? anchorOn.join(' AND ') : 'TRUE'}\n  ${joins.join('\n  ')}\n  GROUP BY ${keyCols.join(', ')}\n)`;
    };

    const finalResolver: Resolver = {
      col: () => {
        throw new Error('kolom telanjang tidak valid pada tingkat measure');
      },
      atom: (id) => {
        const loc = atomLocation.get(`g:${id}`)!;
        return `${loc.name}.${quoteIdent(loc.column)}`;
      },
    };

    const measureSelect = (): string[] =>
      req.measures.map((m, i) => {
        const expr = m.frag.render(finalResolver);
        const casted = m.type === 'number' ? `CAST(${expr} AS DOUBLE)` : expr;
        return `${casted} AS ${quoteIdent(measureColumns[i]!)}`;
      });

    let body: string;
    const groupList = [...groups.values()];
    if (visualKeys.length === 0) {
      // Tanpa kunci: setiap CTE agregat (dan CTE iterasi) menghasilkan tepat satu baris.
      iters.forEach((it, i) => ctes.push(iterCte(it, i)));
      const names = [...groupList.map((g) => g.name), ...iters.map((_, i) => `it${i}`)];
      const from = names.length ? names.join(', ') : '(SELECT 1) AS dummy';
      body = `SELECT ${measureSelect().join(', ')}\nFROM ${from}`;
    } else {
      // 3. Himpunan kunci baris.
      const keyParts: string[] = [];
      const domainCache = new Map<string, string>();
      // Measure tanpa atom (mis. konstanta) memakai domain seluruh kunci. Iterasi dengan context
      // transition dapat bernilai di luar baris data (mis. [M] + 0), sehingga domain seluruh kunci
      // ikut membentuk baris (baris yang semua measure-nya BLANK tetap dibuang).
      const sourcesForKeys: Array<AtomGroup | null> = groupList.length ? [...groupList, ...(iters.length ? [null] : [])] : [null];
      for (const group of sourcesForKeys) {
        const withBlank = group === null && iters.length > 0;
        const present = new Set(group?.outKeys ?? []);
        const missing = visualKeys.filter((k) => !present.has(k.index));
        const columnSource = new Map<number, string>();
        for (const index of group?.outKeys ?? []) columnSource.set(index, group!.name);
        const from: string[] = group ? [group.name] : [];
        // Domain kunci yang hilang dikelompokkan per tabel asal kolomnya. Bila grup sudah membawa
        // kunci lain dari tabel yang sama, domain disusun dari kombinasi yang ada di tabel itu dan
        // dicocokkan pada kunci tersebut (auto-exist), sehingga tidak muncul kombinasi fiktif.
        const byTable = new Map<string, CtxKey[]>();
        for (const k of missing) {
          const list = byTable.get(k.target.tableId) ?? [];
          list.push(k);
          byTable.set(k.target.tableId, list);
        }
        for (const [tableId, keys] of byTable) {
          const linked = group ? visualKeys.filter((k) => present.has(k.index) && k.target.tableId === tableId) : [];
          const domainKeys = [...linked, ...keys].sort((a, b) => a.index - b.index);
          const domainSig = JSON.stringify([tableId, domainKeys.map((k) => k.index), withBlank]);
          let domainName = domainCache.get(domainSig);
          if (!domainName) {
            domainName = `d${domainCache.size}`;
            domainCache.set(domainSig, domainName);
            ctes.push(`${domainName} AS (\n${this.domainSql(tableId, domainKeys, outer, withBlank)}\n)`);
          }
          for (const k of keys) columnSource.set(k.index, domainName);
          if (!from.length) from.push(domainName);
          else if (linked.length) {
            const on = linked.map((k) => `${domainName}.${quoteIdent(keyColumns[k.index]!)} IS NOT DISTINCT FROM ${group!.name}.${quoteIdent(keyColumns[k.index]!)}`);
            from.push(`LEFT JOIN ${domainName} ON ${on.join(' AND ')}`);
          } else from.push(`CROSS JOIN ${domainName}`);
        }
        const cols = visualKeys.map((k) => `${columnSource.get(k.index)}.${quoteIdent(keyColumns[k.index]!)}`);
        keyParts.push(`SELECT ${cols.join(', ')} FROM ${from.join(' ')}`);
      }
      ctes.push(`keys AS (\n${keyParts.join('\nUNION\n')}\n)`);
      iters.forEach((it, i) => ctes.push(iterCte(it, i)));

      const joins = groupList.map((g) => {
        if (g.outKeys.length === 0) return `LEFT JOIN ${g.name} ON TRUE`;
        const on = g.outKeys
          .map((index) => `keys.${quoteIdent(keyColumns[index]!)} IS NOT DISTINCT FROM ${g.name}.${quoteIdent(keyColumns[index]!)}`)
          .join(' AND ');
        return `LEFT JOIN ${g.name} ON ${on}`;
      });
      iters.forEach((_, i) => {
        const on = keyColumns.map((c) => `keys.${quoteIdent(c)} IS NOT DISTINCT FROM it${i}.${quoteIdent(c)}`).join(' AND ');
        joins.push(`LEFT JOIN it${i} ON ${on}`);
      });
      const keySelect = keyColumns.map((c) => `keys.${quoteIdent(c)}`);
      body = `SELECT ${[...keySelect, ...measureSelect()].join(', ')}\nFROM keys\n${joins.join('\n')}`;
    }

    const order = this.orderAndLimit(req, keyColumns, measureColumns);
    // Nomor urut dihitung sesudah WHERE dan sebelum LIMIT, dengan urutan yang sama dengan ORDER BY akhir.
    const ordinal = req.ordinal ? `, row_number() OVER (${order.orderBy ? `ORDER BY ${order.orderBy}` : ''}) AS ${quoteIdent(ORDINAL_COLUMN)}` : '';
    let sql = `${ctes.length ? `WITH ${ctes.join(',\n')}\n` : ''}SELECT q.*${ordinal} FROM (\n${body}\n) AS q${order.joins}`;
    // Visual tanpa kunci (card) selalu menampilkan satu baris, walaupun nilainya BLANK.
    if (!req.includeEmpty && measureColumns.length && visualKeys.length) {
      sql += `\nWHERE ${measureColumns.map((c) => `q.${quoteIdent(c)} IS NOT NULL`).join(' OR ')}`;
    }
    sql += order.tail;
    return { sql, keyColumns, measureColumns, keyTypes, ...(req.ordinal ? { ordinalColumn: ORDINAL_COLUMN } : {}) };
  }

  /**
   * Agregasi awal tabel rumah sebelum JOIN himpunan tanggal (DECISIONS.md butir 18 dan 55). Grup
   * dengan filter dinamis menggandakan setiap baris fakta untuk setiap baris konteks yang himpunannya
   * memuat tanggal baris itu (YTD harian: sampai 366 kali). Bila semua atom dapat diuraikan (SUM,
   * COUNT, COUNTROWS, MIN, MAX atas kolom tabel rumah), baris rumah lebih dulu dikelompokkan menurut
   * kolom yang dibutuhkan konteks (kunci, filter, kolom tanggal, dan kunci relasi ke tabel yang
   * di-JOIN), lalu hasil parsial digabung lagi. Hasilnya identik; tanpa syarat itu, query biasa dipakai.
   */
  private preAggregate(group: AtomGroup): { source: string; outer: string[] } | null {
    const state = group.state;
    if (!state.dyns.length) return null;
    const home = group.homeTableId;
    const homeOnly = (f: { cols: ColRef[] } | null | undefined) => !f || f.cols.every((c) => c.tableId === home);
    const decomposable = new Set(['sum', 'count', 'countrows', 'min', 'max']);
    if (!group.atoms.every((a) => !a.iter && decomposable.has(a.agg) && homeOnly(a.value) && homeOnly(a.rowFilter))) return null;
    const cols = new Set<string>();
    const needed = new Set<string>();
    for (const k of state.keys) needed.add(k.target.tableId);
    for (const f of state.filters) f.cols.forEach((c) => needed.add(c.tableId));
    for (const d of state.dyns) needed.add(d.spec.col.tableId);
    for (const tableId of needed) {
      if (tableId === home) continue;
      const first = this.graph.pathTo(home, tableId)?.[0];
      if (first) cols.add(first.fromColumn);
    }
    for (const k of state.keys) if (k.target.tableId === home) cols.add(k.target.column);
    for (const f of state.filters) for (const c of f.cols) if (c.tableId === home) cols.add(c.column);
    for (const d of state.dyns) if (d.spec.col.tableId === home) cols.add(d.spec.col.column);
    const src: Resolver = {
      col: (c) => `s.${quoteIdent(c.column)}`,
      atom: () => {
        throw new Error('atom tidak valid di tingkat baris');
      },
    };
    const partials = group.atoms.map((a, i) => {
      const fn = a.agg === 'countrows' || a.agg === 'count' ? 'COUNT' : a.agg.toUpperCase();
      const value = a.value ? a.value.render(src) : '*';
      const filter = a.rowFilter ? ` FILTER (WHERE ${a.rowFilter.render(src)})` : '';
      return `${fn}(${value})${filter} AS ${quoteIdent(`__p${i}`)}`;
    });
    const keep = [...cols].map((c) => `s.${quoteIdent(c)}`);
    const table = this.table(home);
    const source = `(SELECT ${[...keep, ...partials].join(', ')} FROM ${quoteIdent(table.sqlName)} AS s${keep.length ? ` GROUP BY ${keep.join(', ')}` : ''})`;
    const outer = group.atoms.map((a, i) => {
      const p = `t0.${quoteIdent(`__p${i}`)}`;
      switch (a.agg) {
        case 'sum':
          return `SUM(${p})`;
        case 'min':
          return `MIN(${p})`;
        case 'max':
          return `MAX(${p})`;
        default:
          // COUNT/COUNTROWS: jumlah hitungan parsial; nol menjadi BLANK seperti hitungan biasa.
          return `NULLIF(SUM(${p}), 0)`;
      }
    });
    return { source, outer };
  }

  private groupSql(group: AtomGroup, pc: PlanCtx): string {
    const pre = this.preAggregate(group);
    if (pre) {
      const rel = this.relation(group.homeTableId, group.state, pc, [], pre.source);
      group.outKeys = [...rel.keyExprs.keys()];
      const select = [...[...rel.keyExprs].map(([index, expr]) => `${expr} AS ${quoteIdent(`k${index}`)}`), ...pre.outer.map((o, i) => `${o} AS ${quoteIdent(`a${i}`)}`)];
      let sql = `  SELECT ${select.join(', ')}\n  FROM ${rel.from}`;
      if (rel.where.length) sql += `\n  WHERE ${rel.where.join('\n    AND ')}`;
      if (group.outKeys.length) sql += `\n  GROUP BY ${group.outKeys.map((_, i) => i + 1).join(', ')}`;
      return sql;
    }
    const extra: ColRef[] = [];
    for (const a of group.atoms) {
      a.value?.cols.forEach((c) => extra.push(c));
      a.rowFilter?.cols.forEach((c) => extra.push(c));
    }
    const rel = this.relation(group.homeTableId, group.state, pc, extra);
    group.outKeys = [...rel.keyExprs.keys()];
    const select: string[] = [...rel.keyExprs].map(([index, expr]) => `${expr} AS ${quoteIdent(`k${index}`)}`);
    group.atoms.forEach((a, i) => {
      const value = a.value ? a.value.render(rel.resolver) : null;
      const filter = a.rowFilter ? a.rowFilter.render(rel.resolver) : undefined;
      select.push(`${aggregateSql(a.agg, value, filter)} AS ${quoteIdent(`a${i}`)}`);
    });
    let sql = `  SELECT ${select.join(', ')}\n  FROM ${rel.from}`;
    if (rel.where.length) sql += `\n  WHERE ${rel.where.join('\n    AND ')}`;
    if (group.outKeys.length) sql += `\n  GROUP BY ${group.outKeys.map((_, i) => i + 1).join(', ')}`;
    return sql;
  }

  /** Nilai unik kolom kunci dari tabelnya sendiri, dengan filter luar yang mencapai tabel tersebut. */
  private domainSql(tableId: string, keys: CtxKey[], outer: CtxFilter[], withBlank = false): string {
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
    // Baris BLANK virtual (hanya untuk kunci yang dibentuk iterasi context transition, agar visual
    // lama tidak berubah): semua kolom tabel dan dimensinya BLANK, lalu diuji dengan filter luar.
    const blank = withBlank ? this.blankRowSql(tableId) : null;
    if (blank) {
      const typed = (c: ColRef) => `CAST(NULL AS ${this.table(c.tableId).columns.find((x) => x.name === c.column)?.sqlType ?? 'VARCHAR'})`;
      const nulls: Resolver = {
        col: typed,
        atom: () => {
          throw new Error('atom tidak valid pada baris BLANK');
        },
      };
      const nullSelect = keys.map((k) => `${targetExpr(k.target, typed({ tableId, column: k.target.column }))} AS ${quoteIdent(`k${k.index}`)}`);
      sql += `\n  UNION\n  SELECT ${nullSelect.join(', ')} WHERE ${[blank, ...filters.map((f) => f.render(nulls))].join(' AND ')}`;
    }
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
    const order = this.orderAndLimit(req, keyColumns, []);
    return `SELECT q.* FROM (\n${sql}\n) AS q${order.joins}${order.tail}`;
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

  /**
   * ORDER BY/LIMIT hasil akhir. Kunci yang kolomnya diurutkan menurut kolom lain (*sort by column*)
   * diurutkan lewat LEFT JOIN ke peta urutan (nilai unik per kunci, sehingga baris tidak bertambah)
   * lalu nilai kunci itu sendiri sebagai pemutus seri; kolom hasil tidak berubah.
   */
  private orderAndLimit(req: PlanRequest, keyColumns: string[], measureColumns: string[]): { joins: string; tail: string; orderBy: string } {
    const joins: string[] = [];
    const sortKey = new Map<number, string>();
    req.keys.forEach((k, i) => {
      if (k.datePart) return;
      const table = this.graph.table(k.tableId);
      const sortColumn = sortColumnFor(table, k.column);
      if (!table || !sortColumn) return;
      joins.push(`\nLEFT JOIN (${sortMapSql(table.sqlName, k.column, sortColumn)}) AS o${i} ON q.${quoteIdent(keyColumns[i]!)} IS NOT DISTINCT FROM o${i}.v`);
      sortKey.set(i, `o${i}.s`);
    });
    const order: string[] = [];
    const used = new Set<string>();
    const keyOrder = (i: number, dir: 'ASC' | 'DESC') => {
      const col = `q.${quoteIdent(keyColumns[i]!)}`;
      if (used.has(col)) return;
      used.add(col);
      const s = sortKey.get(i);
      if (s) order.push(`${s} ${dir} NULLS LAST`);
      order.push(`${col} ${dir} NULLS LAST`);
    };
    for (const s of req.sort ?? []) {
      if (s.kind === 'key') {
        if (keyColumns[s.index]) keyOrder(s.index, s.dir === 'desc' ? 'DESC' : 'ASC');
      } else if (measureColumns[s.index]) {
        order.push(`q.${quoteIdent(measureColumns[s.index]!)} ${s.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST`);
      }
    }
    // Urutan deterministik: tambahkan semua kunci sebagai pemutus seri.
    keyColumns.forEach((_, i) => keyOrder(i, 'ASC'));
    let tail = order.length ? `\nORDER BY ${order.join(', ')}` : '';
    if (req.limit != null) tail += `\nLIMIT ${Math.max(0, Math.floor(req.limit))}`;
    if (req.offset) tail += ` OFFSET ${Math.max(0, Math.floor(req.offset))}`;
    return { joins: joins.join(''), tail, orderBy: order.join(', ') };
  }
}
