import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { VisualConfig } from '../report/types';
import { selectionKey } from './common';
import {
  bindFormats,
  groupDomains,
  styleCell,
  type CellKind,
  type CfBinding,
  type CfCellStyle,
  type CfIssue,
  type CfLayout,
  type Domain,
  type Mode,
} from './conditionalFormat';
import type { MatrixData } from './matrixData';
import { CF_PLAN_PREFIX, type ResolvedField, type VisualQueries } from './query';

/**
 * Menyusun vektor nilai sel (nilai measure + nilai dasar format kondisional) untuk tabel,
 * matriks, kartu, dan KPI, lalu menghitung gaya setiap sel. Rentang otomatis dihitung per
 * kelompok sel yang setara (lihat `matrixCf`).
 */

export interface CfRuntime {
  bindings: CfBinding[];
  issues: CfIssue[];
  /** Format per indeks target dalam vektor nilai. */
  byTarget: Map<number, CfBinding[]>;
  /** Semua field vektor nilai: [...kunci, ...measure, ...dasar]. */
  fields: ResolvedField[];
}

export function prepareCf(visual: VisualConfig, layout: CfLayout): CfRuntime | null {
  if (!visual.conditionalFormats?.length) return null;
  const { bindings, issues } = bindFormats(visual.conditionalFormats, layout);
  const byTarget = new Map<number, CfBinding[]>();
  for (const b of bindings) {
    if (!byTarget.has(b.target)) byTarget.set(b.target, []);
    byTarget.get(b.target)!.push(b);
  }
  return { bindings, issues, byTarget, fields: [...layout.keys, ...layout.measures, ...layout.basis] };
}

/** Nilai dasar format dari query `cf:<plan>` per kunci; kunci yang tidak ada memberi BLANK. */
export function basisLookup(results: Record<string, QueryResult>, plan: string, nKeys: number, nBasis: number): (keys: Scalar[]) => Scalar[] {
  const blank = new Array<Scalar>(nBasis).fill(null);
  if (!nBasis) return () => [];
  const res = results[`${CF_PLAN_PREFIX}${plan}`];
  const map = new Map<string, Scalar[]>();
  res?.rows.forEach((r) => map.set(selectionKey(r.slice(0, nKeys)), r.slice(nKeys, nKeys + nBasis)));
  return (keys) => map.get(selectionKey(keys)) ?? blank;
}

/** Kumpulan vektor per kelompok sel, dengan rentang per format yang dihitung sekali. */
export class CfGroups {
  private readonly vectors = new Map<string, Scalar[][]>();
  private readonly domains = new Map<string, Map<string, Domain | null>>();

  constructor(private readonly bindings: CfBinding[]) {}

  add(group: string, vec: Scalar[]): void {
    if (!this.vectors.has(group)) this.vectors.set(group, []);
    this.vectors.get(group)!.push(vec);
  }

  domain(group: string, b: CfBinding): Domain | null {
    let d = this.domains.get(group);
    if (!d) {
      d = groupDomains(this.bindings, this.vectors.get(group) ?? []);
      this.domains.set(group, d);
    }
    return d.get(b.format.id) ?? null;
  }
}

function padBasis(row: Scalar[], length: number): Scalar[] {
  return row.length >= length ? row.slice(0, length) : [...row, ...new Array<Scalar>(length - row.length).fill(null)];
}

export interface CfCell {
  style: CfCellStyle | null;
  vec: Scalar[];
  /** Format yang terikat pada kolom ini (untuk teks pendamping). */
  bindings: CfBinding[];
}

// -----------------------------------------------------------------------------
// Tabel

export interface TableCf {
  runtime: CfRuntime;
  cell(rowIndex: number, column: number): CfCell | null;
  total(column: number): CfCell | null;
}

/** Tabel: kelompok "nilai" = baris data, kelompok "total" = baris total. */
export function tableCf(visual: VisualConfig, queries: VisualQueries, results: Record<string, QueryResult>, mode: Mode, limit: number): TableCf | null {
  const keys = queries.mainKeys;
  const measures = queries.mainMeasures;
  const runtime = prepareCf(visual, { keys, measures, basis: queries.cfBasis });
  if (!runtime || !runtime.bindings.length) return runtime ? { runtime, cell: () => null, total: () => null } : null;
  const nk = keys.length;
  const nm = measures.length;
  const nb = queries.cfBasis.length;
  const lookMain = basisLookup(results, 'main', nk, nb);
  const lookTotal = basisLookup(results, 'total', 0, nb);
  const rows = (results.main?.rows ?? []).slice(0, limit).map((r) => [...padBasis(r, nk + nm), ...lookMain(r.slice(0, nk))]);
  const groups = new CfGroups(runtime.bindings);
  rows.forEach((v) => groups.add('v', v));
  const totalRow = results.total?.rows[0];
  const totalVec = totalRow ? [...new Array<Scalar>(nk).fill(null), ...padBasis(totalRow, nm), ...lookTotal([])] : null;
  if (totalVec) groups.add('t', totalVec);
  const cellOf = (vec: Scalar[], column: number, kind: CellKind, group: string): CfCell | null => {
    const bindings = runtime.byTarget.get(column);
    if (!bindings) return null;
    return { style: styleCell(bindings, vec, kind, (b) => groups.domain(group, b), mode), vec, bindings };
  };
  return {
    runtime,
    cell: (rowIndex, column) => (rows[rowIndex] ? cellOf(rows[rowIndex]!, column, 'value', 'v') : null),
    total: (column) => (totalVec ? cellOf(totalVec, column, 'total', 't') : null),
  };
}

// -----------------------------------------------------------------------------
// Matriks

/** Sel matriks: `combo` null = kolom Total; `grand` = baris Total. */
export interface MatrixCellRef {
  level: number;
  prefix: Scalar[];
  combo: Scalar[] | null;
  grand: boolean;
}

export interface MatrixCf {
  runtime: CfRuntime;
  cell(ref: MatrixCellRef, measureIndex: number): CfCell | null;
}

/**
 * Matriks: target hanya measure di sumur Nilai. Jenis sel:
 * - nilai: baris level terdalam × kombinasi kolom,
 * - subtotal: baris induk (level < terdalam) × kombinasi kolom, serta kolom Total per baris,
 * - total: baris Total.
 * Kelompok rentang otomatis: sel nilai; subtotal per level; kolom Total per level; baris Total
 * (kombinasi kolom) dan sel total keseluruhan.
 */
export function matrixCf(visual: VisualConfig, queries: VisualQueries, results: Record<string, QueryResult>, data: MatrixData, mode: Mode): MatrixCf | null {
  const measures = queries.mainMeasures;
  const runtime = prepareCf(visual, { keys: [], measures, basis: queries.cfBasis });
  if (!runtime) return null;
  if (!runtime.bindings.length) return { runtime, cell: () => null };
  const n = (queries.fields.rows ?? []).length;
  const m = (queries.fields.columns ?? []).length;
  const nm = measures.length;
  const nb = queries.cfBasis.length;
  const look = new Map<string, (k: Scalar[]) => Scalar[]>();
  const lookup = (plan: string, nKeys: number) => {
    if (!look.has(plan)) look.set(plan, basisLookup(results, plan, nKeys, nb));
    return look.get(plan)!;
  };

  const kindOf = (ref: MatrixCellRef): CellKind => (ref.grand ? 'total' : ref.level === n && ref.combo ? 'value' : 'subtotal');
  const groupOf = (ref: MatrixCellRef): string => (ref.grand ? (ref.combo ? 'g' : 'gt') : ref.combo ? (ref.level === n ? 'v' : `s${ref.level}`) : `t${ref.level}`);
  const vecOf = (ref: MatrixCellRef): Scalar[] => {
    let vals: Scalar[] | undefined;
    let basis: Scalar[];
    if (ref.grand) {
      if (ref.combo && m > 0) {
        vals = data.colTotals.get(selectionKey(ref.combo)) ?? undefined;
        basis = lookup('c', m)(ref.combo);
      } else {
        vals = data.grand ?? undefined;
        basis = lookup('g', 0)([]);
      }
    } else if (ref.combo) {
      vals = data.cells[ref.level]?.get(selectionKey(ref.prefix))?.get(selectionKey(ref.combo));
      basis = lookup(`r${ref.level}`, ref.level + m)([...ref.prefix, ...ref.combo]);
    } else {
      vals = data.rowTotals[ref.level]?.get(selectionKey(ref.prefix));
      basis = lookup(`r${ref.level}t`, ref.level)(ref.prefix);
    }
    return [...padBasis(vals ?? [], nm), ...basis];
  };

  // Seluruh sel dimasukkan ke kelompoknya (termasuk baris yang sedang diciutkan) agar rentang stabil.
  const groups = new CfGroups(runtime.bindings);
  const totalCol = m > 0;
  for (let p = 1; p <= n; p++) {
    for (const node of data.levelNodes[p] ?? []) {
      for (const combo of data.combos) {
        const ref = { level: p, prefix: node.prefix, combo, grand: false };
        groups.add(groupOf(ref), vecOf(ref));
      }
      if (totalCol) {
        const ref = { level: p, prefix: node.prefix, combo: null, grand: false };
        groups.add(groupOf(ref), vecOf(ref));
      }
    }
  }
  for (const combo of data.combos) {
    const ref = { level: 0, prefix: [], combo, grand: true };
    groups.add(groupOf(ref), vecOf(ref));
  }
  if (totalCol) {
    const ref = { level: 0, prefix: [], combo: null, grand: true };
    groups.add(groupOf(ref), vecOf(ref));
  }

  return {
    runtime,
    cell: (ref, measureIndex) => {
      const bindings = runtime.byTarget.get(measureIndex);
      if (!bindings) return null;
      const vec = vecOf(ref);
      const group = groupOf(ref);
      return { style: styleCell(bindings, vec, kindOf(ref), (b) => groups.domain(group, b), mode), vec, bindings };
    },
  };
}

// -----------------------------------------------------------------------------
// Kartu dan KPI

/** Kartu/KPI: satu vektor [measure..., dasar...]; target = measure pertama. */
export function singleValueCf(visual: VisualConfig, queries: VisualQueries, results: Record<string, QueryResult>, mode: Mode): { runtime: CfRuntime; cell: CfCell | null } | null {
  const measures = queries.mainMeasures;
  const runtime = prepareCf(visual, { keys: [], measures, basis: queries.cfBasis });
  if (!runtime) return null;
  const row = results.main?.rows[0] ?? [];
  const vec = [...padBasis(row, measures.length), ...basisLookup(results, 'main', 0, queries.cfBasis.length)([])];
  const bindings = runtime.byTarget.get(0);
  if (!bindings) return { runtime, cell: null };
  const groups = new CfGroups(runtime.bindings);
  groups.add('v', vec);
  return { runtime, cell: { style: styleCell(bindings, vec, 'value', (b) => groups.domain('v', b), mode), vec, bindings } };
}
