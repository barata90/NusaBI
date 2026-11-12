import { quoteIdent } from '../engine/sql';
import type { QueryEngine } from '../engine/result';
import type { Scalar } from './filters';
import { findAmbiguity, type AmbiguityProblem } from './graph';
import { isNumericType, isTemporalType, type DataType, type Relationship, type TableMeta } from './types';

export interface RelationshipCheck {
  /** Tipe kolom kedua sisi dapat dibandingkan. */
  typesCompatible: boolean;
  oneSideRows: number;
  oneSideDistinct: number;
  oneSideNulls: number;
  /** Contoh nilai kunci duplikat di sisi one (maks. 5). */
  duplicateSample: Scalar[];
  manyRows: number;
  /** Baris sisi many yang kuncinya tidak ditemukan di sisi one (tidak termasuk NULL). */
  orphanRows: number;
  orphanSample: Scalar[];
  /**
   * Baris yatim yang kuncinya akan cocok bila spasi di tepi dan huruf besar/kecil diabaikan (kunci teks;
   * T18). Pencocokan tetap persis, seperti DuckDB; angka ini hanya petunjuk perbaikan.
   */
  orphanLooseMatches: number;
  manyNulls: number;
  /** Semua nilai kunci sisi many juga unik → sebenarnya one-to-one. */
  manySideUnique: boolean;
}

export function typesCompatible(a: DataType, b: DataType): boolean {
  if (a === b) return true;
  if (isNumericType(a) && isNumericType(b)) return true;
  if (isTemporalType(a) && isTemporalType(b)) return true;
  return false;
}

/** Memeriksa kualitas data sebuah relasi sebelum dibuat (keunikan kunci & integritas referensial). */
export async function checkRelationship(
  engine: QueryEngine,
  tables: TableMeta[],
  rel: Pick<Relationship, 'fromTableId' | 'fromColumn' | 'toTableId' | 'toColumn'>,
): Promise<RelationshipCheck> {
  const many = tables.find((t) => t.id === rel.fromTableId)!;
  const one = tables.find((t) => t.id === rel.toTableId)!;
  const manyCol = many.columns.find((c) => c.name === rel.fromColumn)!;
  const oneCol = one.columns.find((c) => c.name === rel.toColumn)!;
  const compatible = typesCompatible(manyCol.dataType, oneCol.dataType);

  const M = quoteIdent(many.sqlName);
  const O = quoteIdent(one.sqlName);
  const mc = quoteIdent(rel.fromColumn);
  const oc = quoteIdent(rel.toColumn);

  const oneStats = await engine.query(
    `SELECT COUNT(*), COUNT(DISTINCT ${oc}), COUNT(*) - COUNT(${oc}) FROM ${O}`,
  );
  const [oneRows, oneDistinct, oneNulls] = oneStats.rows[0] as number[];
  const dup = await engine.query(
    `SELECT ${oc} FROM ${O} WHERE ${oc} IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1 ORDER BY 1 LIMIT 5`,
  );
  const manyStats = await engine.query(
    `SELECT COUNT(*), COUNT(*) - COUNT(${mc}), COUNT(DISTINCT ${mc}) = COUNT(${mc}) FROM ${M}`,
  );
  const [manyRows, manyNulls, manyUnique] = manyStats.rows[0] as [number, number, boolean];

  let orphanRows = 0;
  let orphanSample: Scalar[] = [];
  let orphanLooseMatches = 0;
  if (compatible) {
    const orphan = await engine.query(
      `SELECT COUNT(*) FROM ${M} AS m WHERE m.${mc} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${O} AS o WHERE o.${oc} = m.${mc})`,
    );
    orphanRows = (orphan.rows[0]?.[0] as number) ?? 0;
    if (orphanRows > 0) {
      const sample = await engine.query(
        `SELECT DISTINCT m.${mc} FROM ${M} AS m WHERE m.${mc} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${O} AS o WHERE o.${oc} = m.${mc}) ORDER BY 1 LIMIT 5`,
      );
      orphanSample = sample.rows.map((r) => r[0]!);
      if (manyCol.dataType === 'text' && oneCol.dataType === 'text') {
        const loose = await engine.query(
          `SELECT COUNT(*) FROM ${M} AS m WHERE m.${mc} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${O} AS o WHERE o.${oc} = m.${mc}) AND EXISTS (SELECT 1 FROM ${O} AS o WHERE lower(trim(o.${oc})) = lower(trim(m.${mc})))`,
        );
        orphanLooseMatches = Number(loose.rows[0]?.[0] ?? 0);
      }
    }
  }

  return {
    typesCompatible: compatible,
    oneSideRows: oneRows!,
    oneSideDistinct: oneDistinct!,
    oneSideNulls: oneNulls!,
    duplicateSample: dup.rows.map((r) => r[0]!),
    manyRows,
    orphanRows,
    orphanSample,
    orphanLooseMatches,
    manyNulls,
    manySideUnique: Boolean(manyUnique),
  };
}

export type RelationshipVerdict =
  | { ok: true; active: boolean; warnings: RelationshipWarning[]; ambiguity: AmbiguityProblem | null }
  | { ok: false; reason: 'typesIncompatible' | 'duplicateKeys' | 'sameTable' | 'duplicateRelationship' };

export type RelationshipWarning = 'orphans' | 'oneSideNulls' | 'oneToOne' | 'inactiveAmbiguity';

/**
 * Menentukan apakah relasi boleh dibuat. Kunci duplikat di sisi one ditolak; relasi yang
 * menimbulkan jalur ganda tetap dibuat tetapi nonaktif (seperti Power BI).
 */
export function judgeRelationship(
  tables: TableMeta[],
  existing: Relationship[],
  candidate: Relationship,
  check: RelationshipCheck,
): RelationshipVerdict {
  if (candidate.fromTableId === candidate.toTableId) return { ok: false, reason: 'sameTable' };
  const dupRel = existing.some(
    (r) =>
      r.fromTableId === candidate.fromTableId &&
      r.fromColumn === candidate.fromColumn &&
      r.toTableId === candidate.toTableId &&
      r.toColumn === candidate.toColumn,
  );
  if (dupRel) return { ok: false, reason: 'duplicateRelationship' };
  if (!check.typesCompatible) return { ok: false, reason: 'typesIncompatible' };
  if (check.duplicateSample.length > 0) return { ok: false, reason: 'duplicateKeys' };

  const warnings: RelationshipWarning[] = [];
  if (check.orphanRows > 0) warnings.push('orphans');
  if (check.oneSideNulls > 0) warnings.push('oneSideNulls');
  if (check.manySideUnique) warnings.push('oneToOne');

  const ambiguity = findAmbiguity(tables, [...existing, { ...candidate, active: true }]);
  const active = ambiguity === null;
  if (!active) warnings.push('inactiveAmbiguity');
  return { ok: true, active, warnings, ambiguity };
}

export interface RelationshipSuggestion {
  fromTableId: string;
  fromColumn: string;
  toTableId: string;
  toColumn: string;
}

/**
 * Deteksi otomatis: pasangan kolom bernama sama (tidak peka huruf besar/kecil) dengan tipe
 * kompatibel, di mana tepat satu sisi unik. Sisi unik menjadi sisi one.
 */
/** Kandidat relasi dengan kecocokan nilai terlalu rendah, tidak dibuat otomatis (T17). */
export interface RejectedSuggestion extends RelationshipSuggestion {
  /** Baris sisi many yang kuncinya tidak kosong. */
  manyRows: number;
  /** Baris sisi many yang kuncinya ditemukan di sisi one. */
  matchedRows: number;
}

/** Batas kecocokan: kandidat dibuat otomatis bila sedikitnya separuh baris sisi many punya pasangan. */
export const MIN_AUTO_MATCH = 0.5;

/**
 * Kandidat relasi dari nama kolom yang sama, tipe yang cocok, dan keunikan satu sisi. Kandidat yang
 * kurang dari separuh baris sisi many-nya punya pasangan di sisi one ditolak dan dikembalikan di
 * `rejected` (T17); kolom berikutnya dengan nama sama tetap dicoba.
 */
export async function suggestRelationshipsChecked(
  engine: QueryEngine,
  tables: TableMeta[],
  existing: Relationship[],
): Promise<{ suggestions: RelationshipSuggestion[]; rejected: RejectedSuggestion[] }> {
  const rejected: RejectedSuggestion[] = [];
  const suggestions = await suggestRelationships(engine, tables, existing, async (s) => {
    const many = tables.find((t) => t.id === s.fromTableId)!;
    const one = tables.find((t) => t.id === s.toTableId)!;
    const mc = quoteIdent(s.fromColumn);
    const r = await engine.query(
      `SELECT COUNT(m.${mc}), COUNT(o.k) FROM ${quoteIdent(many.sqlName)} AS m LEFT JOIN (SELECT DISTINCT ${quoteIdent(s.toColumn)} AS k FROM ${quoteIdent(one.sqlName)}) AS o ON m.${mc} = o.k`,
    );
    const manyRows = Number(r.rows[0]?.[0] ?? 0);
    const matchedRows = Number(r.rows[0]?.[1] ?? 0);
    if (manyRows > 0 && matchedRows / manyRows >= MIN_AUTO_MATCH) return true;
    rejected.push({ ...s, manyRows, matchedRows });
    return false;
  });
  return { suggestions, rejected };
}

export async function suggestRelationships(
  engine: QueryEngine,
  tables: TableMeta[],
  existing: Relationship[],
  accept: (s: RelationshipSuggestion) => Promise<boolean> = async () => true,
): Promise<RelationshipSuggestion[]> {
  const uniqueCache = new Map<string, boolean>();
  const isUnique = async (t: TableMeta, column: string): Promise<boolean> => {
    const key = `${t.id}::${column}`;
    const cached = uniqueCache.get(key);
    if (cached !== undefined) return cached;
    const c = quoteIdent(column);
    const r = await engine.query(
      `SELECT COUNT(${c}) = COUNT(DISTINCT ${c}) AND COUNT(${c}) > 0 FROM ${quoteIdent(t.sqlName)}`,
    );
    const v = Boolean(r.rows[0]?.[0]);
    uniqueCache.set(key, v);
    return v;
  };

  const out: RelationshipSuggestion[] = [];
  const linked = (a: string, b: string) =>
    existing.some((r) => (r.fromTableId === a && r.toTableId === b) || (r.fromTableId === b && r.toTableId === a)) ||
    out.some((r) => (r.fromTableId === a && r.toTableId === b) || (r.fromTableId === b && r.toTableId === a));

  for (let i = 0; i < tables.length; i++) {
    for (let j = i + 1; j < tables.length; j++) {
      const a = tables[i]!;
      const b = tables[j]!;
      if (linked(a.id, b.id)) continue;
      for (const ca of a.columns) {
        const cb = b.columns.find((c) => c.name.toLowerCase() === ca.name.toLowerCase());
        if (!cb || !typesCompatible(ca.dataType, cb.dataType)) continue;
        if (ca.dataType === 'boolean' || ca.dataType === 'decimal') continue;
        const ua = await isUnique(a, ca.name);
        const ub = await isUnique(b, cb.name);
        if (ua === ub) continue;
        const candidate = ub
          ? { fromTableId: a.id, fromColumn: ca.name, toTableId: b.id, toColumn: cb.name }
          : { fromTableId: b.id, fromColumn: cb.name, toTableId: a.id, toColumn: ca.name };
        if (!(await accept(candidate))) continue;
        out.push(candidate);
        break;
      }
    }
  }
  return out;
}
