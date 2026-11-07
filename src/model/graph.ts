import type { Relationship, TableMeta } from './types';

/**
 * Graf relasi model. Arah tepi: sisi many → sisi one (fakta → dimensi).
 * Filter pada tabel dimensi mengalir ke tabel fakta yang dapat "mencapai" dimensi
 * tersebut lewat tepi many → one (perilaku cross-filter satu arah ala Power BI).
 */
export class ModelGraph {
  private readonly outgoing = new Map<string, Relationship[]>();
  private readonly reachCache = new Map<string, Map<string, Relationship[]>>();

  constructor(
    readonly tables: TableMeta[],
    readonly relationships: Relationship[],
  ) {
    for (const t of tables) this.outgoing.set(t.id, []);
    for (const r of relationships) {
      if (!r.active) continue;
      this.outgoing.get(r.fromTableId)?.push(r);
    }
  }

  table(id: string): TableMeta | undefined {
    return this.tables.find((t) => t.id === id);
  }

  /**
   * Peta tabel yang dapat dicapai dari `tableId` (termasuk dirinya) beserta jalur relasinya.
   * Model yang valid tidak memiliki jalur ganda, sehingga jalurnya unik.
   */
  reachable(tableId: string): Map<string, Relationship[]> {
    const cached = this.reachCache.get(tableId);
    if (cached) return cached;
    const result = new Map<string, Relationship[]>([[tableId, []]]);
    const queue = [tableId];
    while (queue.length) {
      const current = queue.shift()!;
      const path = result.get(current)!;
      for (const rel of this.outgoing.get(current) ?? []) {
        if (result.has(rel.toTableId)) continue;
        result.set(rel.toTableId, [...path, rel]);
        queue.push(rel.toTableId);
      }
    }
    this.reachCache.set(tableId, result);
    return result;
  }

  canReach(fromTableId: string, toTableId: string): boolean {
    return this.reachable(fromTableId).has(toTableId);
  }

  pathTo(fromTableId: string, toTableId: string): Relationship[] | undefined {
    return this.reachable(fromTableId).get(toTableId);
  }

  /** Tabel yang diperluas (expanded table) ala DAX: tabel itu sendiri + dimensi yang dicapainya. */
  expanded(tableId: string): Set<string> {
    return new Set(this.reachable(tableId).keys());
  }
}

/**
 * Tabel yang dapat dicapai dari `fromTableId` lewat lebih dari satu jalur relasi aktif (null bila
 * jalurnya unik). Dipakai saat USERELATIONSHIP mengaktifkan relasi yang menimbulkan jalur ganda.
 */
export function ambiguousTarget(fromTableId: string, relationships: Relationship[]): string | null {
  const out = new Map<string, string[]>();
  for (const r of relationships) if (r.active) out.set(r.fromTableId, [...(out.get(r.fromTableId) ?? []), r.toTableId]);
  const count = new Map<string, number>();
  const seen = new Set<string>();
  const walk = (id: string, depth: number): void => {
    if (depth > relationships.length) return; // siklus: dihentikan, jalur tidak dihitung ulang
    for (const next of out.get(id) ?? []) {
      count.set(next, (count.get(next) ?? 0) + 1);
      if (!seen.has(`${id}>${next}>${depth}`)) {
        seen.add(`${id}>${next}>${depth}`);
        walk(next, depth + 1);
      }
    }
  };
  walk(fromTableId, 0);
  for (const [target, n] of count) if (n > 1 || target === fromTableId) return target;
  return null;
}

export type AmbiguityProblem =
  | { kind: 'selfRelationship'; relationshipId: string }
  | { kind: 'cycle'; tableIds: string[] }
  | { kind: 'multiplePaths'; fromTableId: string; toTableId: string };

/**
 * Memeriksa apakah himpunan relasi aktif menimbulkan ambiguitas: siklus berarah
 * atau lebih dari satu jalur dari satu tabel ke tabel lain. Model multi-fakta
 * (dua fakta berbagi dimensi) tetap valid karena jalurnya berbeda arah.
 */
export function findAmbiguity(tables: TableMeta[], relationships: Relationship[]): AmbiguityProblem | null {
  const active = relationships.filter((r) => r.active);
  for (const r of active) {
    if (r.fromTableId === r.toTableId) return { kind: 'selfRelationship', relationshipId: r.id };
  }
  const out = new Map<string, string[]>();
  for (const t of tables) out.set(t.id, []);
  for (const r of active) out.get(r.fromTableId)?.push(r.toTableId);

  // Deteksi siklus berarah dengan DFS tiga warna.
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  let cycle: string[] | null = null;
  const visit = (id: string): void => {
    if (cycle) return;
    color.set(id, 1);
    stack.push(id);
    for (const next of out.get(id) ?? []) {
      const c = color.get(next) ?? 0;
      if (c === 1) {
        cycle = stack.slice(stack.indexOf(next));
        return;
      }
      if (c === 0) visit(next);
      if (cycle) return;
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const t of tables) if ((color.get(t.id) ?? 0) === 0) visit(t.id);
  if (cycle) return { kind: 'cycle', tableIds: cycle };

  // Hitung banyaknya jalur dari setiap tabel ke tabel lain (graf sudah DAG).
  for (const t of tables) {
    const count = new Map<string, number>();
    const walk = (id: string): void => {
      for (const next of out.get(id) ?? []) {
        count.set(next, (count.get(next) ?? 0) + 1);
        walk(next);
      }
    };
    walk(t.id);
    for (const [target, n] of count) {
      if (n > 1) return { kind: 'multiplePaths', fromTableId: t.id, toTableId: target };
    }
  }
  return null;
}
