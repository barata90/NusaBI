import type { Scalar } from '../model/filters';
import { selectionKey } from './common';

/**
 * Pembentukan data treemap (murni).
 *
 * Baris query berisi kunci level 0..d-1 dan nilai. Luas persegi sebanding dengan nilai, sehingga
 * hanya nilai positif yang dapat digambar; nol, negatif, dan BLANK dikeluarkan dan dilaporkan.
 * Luas induk = jumlah luas anak yang digambar (syarat geometri treemap), sedangkan angka induk
 * di tooltip adalah nilai measure dari engine pada level itu (benar untuk measure non-aditif).
 */

export interface TreemapNode {
  path: Scalar[];
  key: Scalar;
  /** Nilai untuk luas (daun: nilai measure; induk: jumlah anak yang digambar). */
  value: number;
  /** Nilai measure dari engine (daun: sama dengan `value`; induk: query level induk). */
  engineValue: number | null;
  children?: TreemapNode[];
  /** Urutan warna: induk level teratas berdasarkan nilai kunci (warna mengikuti entitas). */
  colorIndex: number;
  /** Indeks baris hasil query (daun). */
  row?: number;
}

export interface TreemapModel {
  nodes: TreemapNode[];
  excluded: Array<{ path: Scalar[]; value: Scalar; reason: 'blank' | 'zero' | 'negative' }>;
  /** Jumlah daun yang digambar. */
  leafCount: number;
}

const cmp = (a: Scalar, b: Scalar) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);

export function buildTreemap(
  rows: Array<{ keys: Scalar[]; value: Scalar }>,
  depth: number,
  /** Nilai engine per prefiks kunci; indeks = panjang prefiks (1..depth-1). */
  parentTotals: Array<Map<string, number | null> | undefined> = [],
): TreemapModel {
  const excluded: TreemapModel['excluded'] = [];
  const roots: TreemapNode[] = [];
  const index = new Map<string, TreemapNode>();
  let leafCount = 0;

  rows.forEach((r, row) => {
    const v = r.value;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      excluded.push({ path: r.keys.slice(0, depth), value: v, reason: typeof v !== 'number' || !Number.isFinite(v) ? 'blank' : v === 0 ? 'zero' : 'negative' });
      return;
    }
    let siblings = roots;
    for (let level = 0; level < depth; level++) {
      const path = r.keys.slice(0, level + 1);
      const k = selectionKey(path);
      let node = index.get(k);
      if (!node) {
        const leaf = level === depth - 1;
        const engine = leaf ? v : parentTotals[level + 1]?.get(k);
        node = { path, key: r.keys[level] ?? null, value: 0, engineValue: typeof engine === 'number' ? engine : null, colorIndex: 0, ...(leaf ? { row } : { children: [] }) };
        index.set(k, node);
        siblings.push(node);
      }
      node.value += v;
      if (level === depth - 1) leafCount++;
      siblings = node.children ?? [];
    }
  });

  const order = [...roots].sort((a, b) => cmp(a.key, b.key));
  const colorOf = new Map(order.map((n, i) => [n, i]));
  const paint = (n: TreemapNode, color: number) => {
    n.colorIndex = color;
    n.children?.forEach((c) => paint(c, color));
  };
  roots.forEach((n) => paint(n, colorOf.get(n)!));
  return { nodes: roots, excluded, leafCount };
}

/**
 * Level hierarki yang ditampilkan treemap pada keadaan drill tertentu: dari level setelah nilai
 * induk terakhir yang difilter sampai level aktif. "Tampilkan level berikutnya" (jalur tanpa
 * filter) membuat treemap bertingkat: persegi induk berisi persegi anak.
 */
export function treemapLevels(level: number, path: Array<{ value: Scalar } | null>): number[] {
  let start = 0;
  for (let i = 0; i < level; i++) if (path[i]) start = i + 1;
  const out: number[] = [];
  for (let i = start; i <= level; i++) out.push(i);
  return out;
}
